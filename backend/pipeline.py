"""
MRMS data pipeline: fetch all 33 reflectivity levels per frame, store sparse grids.

Source: ``CONUS/MergedReflectivityQC_{XX.XX}`` — 33 constant-altitude levels
(``XX.XX`` is the height in km MSL, 0.5 … 19 km).

Per frame we fetch all 33 levels and store:

* the 8 display levels (``TILT_LEVELS``) as sparse CSR grids — 3D / volume;
* the composite (fmax over all 33 levels) as one sparse CSR grid — 2D mode;
* for the newest frames, all 33 levels in a chunked file (``volume.py``) —
  cross-sections.

A frame is only built once all 33 levels are in the bucket, or once
``COMPLETE_TIMEOUT_S`` has passed since its stamp; if more levels appear later
the frame is rebuilt with a new ``rev`` (tile URLs carry the rev, so immutable
HTTP caches never serve a superseded frame).

MRMS products (MESH, VIL, echo tops, rotation, QPE, precip type; ``products.py``) are
attached to published frames afterwards by :func:`sync_products`, which never
runs inside the frame build lock, so products never delay a frame.
"""

from __future__ import annotations

import contextlib
import gzip
import logging
import re
import threading
import time
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Callable, Iterable

import numpy as np
import scipy.sparse as sp

from . import disk_cache
from . import products as products_mod
from . import volume as volume_mod
from .cache import tilt_cache
from .grib2.decoder import decode_grib2
from .mrms import S3KeyNotFound, fetch_raw, list_keys_since, mask_sentinel_values

logger = logging.getLogger(__name__)

# All 33 MergedReflectivityQC levels, named by altitude in km MSL.
ALL_LEVELS = [
    "00.50", "00.75", "01.00", "01.25", "01.50", "01.75", "02.00", "02.25",
    "02.50", "02.75", "03.00", "03.50", "04.00", "04.50", "05.00", "05.50",
    "06.00", "06.50", "07.00", "07.50", "08.00", "08.50", "09.00", "10.00",
    "11.00", "12.00", "13.00", "14.00", "15.00", "16.00", "17.00", "18.00",
    "19.00",
]
# The 8 display levels stored per frame for 3D / volume rendering (atlas bands).
TILT_LEVELS = ["00.50", "01.00", "01.50", "02.50", "04.00", "07.00", "10.00", "19.00"]

MAX_CARRY_FORWARD_S = 600   # 10 minutes — don't use level data older than this
COMPLETE_TIMEOUT_S = 240    # build with whatever exists this long after the stamp
STAMP_CLUSTER_S = 30        # level stamps of one volume jitter by a few seconds
REFRESH_LOOKBACK_S = 30 * 60  # how far back refresh looks for new / late levels
LEVEL_WORKERS = 8           # concurrent level downloads (I/O bound)
DECODE_CONCURRENCY = 3      # concurrent GRIB2 decodes: each peaks at ~450 MB RSS
VOLUME_KEEP_FRAMES = 32     # 33-level volumes kept: the 30 served frames + those just rolled off
RAW_MAX_AGE_H = 1.0         # raw GRIB2 retention (late rebuilds + carry-forward)

VOLUME_PRODUCT_TEMPLATE = "CONUS/MergedReflectivityQC_{tilt}"

_TS_RE = re.compile(r"_(\d{8})-(\d{6})\.grib2")
_LEVEL_RE = re.compile(r"MergedReflectivityQC_(\d{2}\.\d{2})")

# Serialises seed / refresh / warm so two threads never build the same frame.
_build_lock = threading.Lock()
# Bounds concurrent decodes (memory), independently of download concurrency.
_decode_sem = threading.BoundedSemaphore(DECODE_CONCURRENCY)
# Serialises "take every decode slot" so two exclusive decoders can't deadlock.
_exclusive_decode_lock = threading.Lock()
# Serialises product syncs (independent of _build_lock: products never block frames).
_products_lock = threading.Lock()
PRODUCT_WORKERS = 6         # concurrent product jobs (download I/O; decodes bounded by the semaphore)


# ── S3 key helpers ────────────────────────────────────────────────────────────


def _stamp_from_key(s3_key: str) -> str | None:
    """Return the ``YYYYMMDD-HHMMSS`` stamp of an MRMS key."""
    m = _TS_RE.search(s3_key)
    return f"{m.group(1)}-{m.group(2)}" if m else None


def _level_from_key(s3_key: str) -> str | None:
    m = _LEVEL_RE.search(s3_key)
    return m.group(1) if m else None


def _iso_from_stamp(stamp: str) -> str:
    d, t = stamp.split("-")
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}T{t[:2]}:{t[2:4]}:{t[4:6]}Z"


def _stamp_dt(stamp: str) -> datetime:
    return datetime.strptime(stamp, "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)


def _timestamp_from_key(s3_key: str) -> str | None:
    """Parse an ISO timestamp from an MRMS S3 key filename."""
    stamp = _stamp_from_key(s3_key)
    return _iso_from_stamp(stamp) if stamp else None


# ── Composite ────────────────────────────────────────────────────────────────


def composite_accumulate(acc: np.ndarray | None, grid: np.ndarray) -> np.ndarray:
    """Fold one level into a running composite: ``acc = fmax(acc, grid)``.

    NaN = no data; ``fmax`` ignores NaN so a level without echo at a pixel never
    masks another level's echo. Mutates and returns *acc* (or a copy of *grid*
    when *acc* is None).
    """
    if acc is None:
        return np.array(grid, dtype=np.float32, copy=True)
    np.fmax(acc, grid, out=acc)
    return acc


def composite_of(grids: Iterable[np.ndarray]) -> np.ndarray | None:
    """Composite reflectivity = per-pixel fmax over level grids (NaN = no data).

    This is the exact reduction the pipeline applies to the 33 levels of a frame
    (via :func:`composite_accumulate`), and it reproduces NOAA's
    ``MergedReflectivityQCComposite`` far better than the 8 display levels do.
    """
    acc: np.ndarray | None = None
    for g in grids:
        acc = composite_accumulate(acc, g)
    return acc


def _dense_with_nan(matrix: sp.csr_matrix) -> np.ndarray:
    dense = matrix.toarray().astype(np.float32, copy=False)
    dense[dense == 0] = np.nan
    return dense


# ── Frame discovery (S3 listing → per-frame level keys) ───────────────────────


@dataclass
class FrameGroup:
    """One radar volume: the level keys NOAA published for it."""

    stamp: str                                   # YYYYMMDD-HHMMSS (frame id)
    level_keys: dict[str, str] = field(default_factory=dict)
    first_dt: datetime | None = None             # earliest level stamp in the group

    @property
    def timestamp(self) -> str:
        return _iso_from_stamp(self.stamp)


def group_level_keys(
    keys: Iterable[str],
    existing_stamps: set[str] | None = None,
    tolerance_s: float = STAMP_CLUSTER_S,
) -> list[FrameGroup]:
    """Cluster level keys into frames, oldest-first.

    NOAA stamps the levels of one volume a few seconds apart (e.g. 14 levels at
    ``…230634`` and 19 at ``…230635``), so keys are grouped by time proximity
    (``tolerance_s`` from the first stamp in the group) rather than by exact
    stamp. The frame's stamp is, in order of preference: a stamp that already
    has a frame on disk (keeps ids stable across rebuilds), the 00.50 level's
    stamp (matches pre-clustering frame ids), else the most common stamp.
    """
    existing_stamps = existing_stamps or set()
    items: list[tuple[datetime, str, str, str]] = []
    for key in keys:
        stamp = _stamp_from_key(key)
        level = _level_from_key(key)
        if stamp is None or level is None or level not in ALL_LEVELS:
            continue
        items.append((_stamp_dt(stamp), stamp, level, key))
    items.sort()

    clusters: list[list[tuple[datetime, str, str, str]]] = []
    for item in items:
        if clusters and (item[0] - clusters[-1][0][0]).total_seconds() <= tolerance_s:
            clusters[-1].append(item)
        else:
            clusters.append([item])

    groups: list[FrameGroup] = []
    for cluster in clusters:
        stamps = [c[1] for c in cluster]
        on_disk = [s for s in stamps if s in existing_stamps]
        ref = [c[1] for c in cluster if c[2] == "00.50"]
        if on_disk:
            stamp = on_disk[0]
        elif ref:
            stamp = ref[0]
        else:
            counts = Counter(stamps)
            stamp = min(counts, key=lambda s: (-counts[s], s))
        group = FrameGroup(stamp=stamp, first_dt=cluster[0][0])
        for _, _, level, key in cluster:  # later duplicates win
            group.level_keys[level] = key
        groups.append(group)
    return groups


def _existing_stamps() -> set[str]:
    return {
        disk_cache._ts_to_stem(e["timestamp"])
        for e in disk_cache.list_tilt_grid_timestamps()
        if e.get("timestamp")
    }


def discover_frames(lookback_s: float, offline: bool = False) -> list[FrameGroup]:
    """List every level's keys in the last *lookback_s* and group them into frames.

    One ``list_objects_v2`` (with ``StartAfter``) per level, run concurrently.
    With *offline*, scans the raw disk cache instead of S3. Groups that may be
    truncated by the window start are dropped.
    """
    from concurrent.futures import ThreadPoolExecutor

    since = datetime.now(timezone.utc) - timedelta(seconds=lookback_s)
    if offline:
        keys = [k for lvl in ALL_LEVELS for k in disk_cache.list_raw_keys(lvl)]
        keys = [k for k in keys if _stamp_dt(_stamp_from_key(k)) > since]
    else:
        products = [VOLUME_PRODUCT_TEMPLATE.format(tilt=lvl) for lvl in ALL_LEVELS]
        with ThreadPoolExecutor(max_workers=8) as ex:
            listed = list(ex.map(lambda p: list_keys_since(p, since), products))
        keys = [k for ks in listed for k in ks]

    groups = group_level_keys(keys, _existing_stamps())
    edge = since + timedelta(seconds=STAMP_CLUSTER_S)
    return [g for g in groups if g.first_dt and g.first_dt > edge]


def decide_frame_action(
    meta: dict | None,
    available_keys: dict[str, str],
    age_s: float,
    timeout_s: float = COMPLETE_TIMEOUT_S,
) -> str:
    """Decide what to do with a discovered frame.

    Returns ``"build"`` (not on disk / legacy frame without composite),
    ``"rebuild"`` (NOAA has published levels we didn't use), ``"wait"``
    (incomplete and still inside the completeness window) or ``"skip"``.
    """
    complete = all(lvl in available_keys for lvl in ALL_LEVELS)
    if meta is None or not meta.get("has_composite"):
        return "build" if complete or age_s >= timeout_s else "wait"
    used = set((meta.get("level_keys") or {}).values())
    failed = set(meta.get("level_failed") or [])
    late = set(available_keys.values()) - used - failed
    return "rebuild" if late else "skip"


# ── Per-level fetch + decode ──────────────────────────────────────────────────


def _decode_level(
    s3_key: str, retries: int = 1, offline: bool = False, limit: bool = True,
    on_grid: Callable[[np.ndarray], None] | None = None,
) -> tuple[np.ndarray, dict] | None:
    """Fetch + decode one level to the full CONUS grid. Returns (grid, metadata) or None.

    Retries once on S3KeyNotFound to handle files still propagating in S3.
    The decode runs under ``_decode_sem`` unless *limit* is False (caller
    already holds it). *on_grid* sees the grid before its sentinels are masked
    (no echo and no coverage are still distinct); it must not modify it.
    """
    import contextlib
    for attempt in range(1 + retries):
        try:
            raw_gz = fetch_raw(s3_key, allow_download=not offline)
            with _decode_sem if limit else contextlib.nullcontext():
                raw = gzip.decompress(raw_gz)
                metadata, grid = decode_grib2(raw)
                if on_grid is not None:
                    on_grid(grid)
                grid = mask_sentinel_values(grid)
            return grid, metadata
        except S3KeyNotFound:
            if offline:
                return None
            if attempt < retries:
                time.sleep(3)
                continue
            logger.warning("Not yet available in S3: %s", s3_key)
            return None
        except Exception:
            logger.exception("Failed to decode %s", s3_key)
            return None
    return None


# ── Virtual volume: carry forward missing tilts ──────────────────────────────


def _parse_iso(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def _fill_from_recent(
    timestamp: str,
    sparse_grids: dict[str, sp.csr_matrix],
) -> dict[str, dict]:
    """Fill missing tilts from the most recent prior frame (virtual volume).

    Walks backward through the disk cache, copying sparse grids for any tilts
    not present in *sparse_grids*.  When motion data is available for the source
    frame, the copied grid is advection-corrected (warped forward in time) so
    storm features slide to their estimated current position.

    Tracks the true origin through carry-forward chains and enforces a
    staleness cap of MAX_CARRY_FORWARD_S.

    Modifies *sparse_grids* in-place.  Returns a ``tilt_sources`` dict mapping
    each tilt to its provenance (native, advected, carried_forward, or missing).
    """
    from .motion import advect_tilt

    tilt_sources: dict[str, dict] = {
        t: {"origin": "native"} for t in sparse_grids
    }

    missing = [t for t in TILT_LEVELS if t not in sparse_grids]
    if not missing:
        return tilt_sources

    current_dt = _parse_iso(timestamp)
    entries = disk_cache.list_tilt_grid_timestamps()
    candidates = [
        e for e in entries
        if e.get("timestamp") and e["timestamp"] < timestamp
    ]

    # Build a quick lookup for frame intervals (needed for motion time scaling)
    all_ts = [e["timestamp"] for e in entries if e.get("timestamp")]

    for prior_entry in reversed(candidates):
        if not missing:
            break
        prior_ts = prior_entry["timestamp"]
        prior_dt = _parse_iso(prior_ts)
        age_s = (current_dt - prior_dt).total_seconds()
        if age_s > MAX_CARRY_FORWARD_S:
            break

        available = set(disk_cache.list_available_tilts(prior_ts))
        fills = [t for t in missing if t in available]
        if not fills:
            continue

        prior_meta = disk_cache.get_meta(prior_ts)
        prior_sources = (prior_meta or {}).get("tilt_sources", {})

        # Try to load motion data once for this candidate frame
        motion_data = None
        frame_interval_s = None
        if disk_cache.has_motion(prior_ts):
            motion_data = disk_cache.get_motion_arrays(prior_ts)
            if motion_data is not None:
                try:
                    idx = all_ts.index(prior_ts)
                    if idx + 1 < len(all_ts):
                        next_dt = _parse_iso(all_ts[idx + 1])
                        frame_interval_s = (next_dt - prior_dt).total_seconds()
                except ValueError:
                    pass
                if not frame_interval_s or frame_interval_s <= 0:
                    frame_interval_s = 120.0

        for tilt in fills:
            tilt_info = prior_sources.get(tilt, {})
            if tilt_info.get("origin") in ("carried_forward", "advected"):
                original_from = tilt_info.get("from", prior_ts)
                true_age_s = (current_dt - _parse_iso(original_from)).total_seconds()
            else:
                original_from = prior_ts
                true_age_s = age_s

            if true_age_s > MAX_CARRY_FORWARD_S:
                continue

            grid = disk_cache.get_single_tilt(prior_ts, tilt)
            if grid is None:
                continue

            # Attempt advection correction
            advected = False
            if motion_data is not None and true_age_s > 0:
                u, v, conf = motion_data
                time_scale = true_age_s / frame_interval_s
                try:
                    grid = advect_tilt(grid, u, v, conf, time_scale)
                    advected = True
                except Exception:
                    logger.warning("Advection failed for %s tilt %s, using raw carry-forward",
                                   prior_ts, tilt, exc_info=True)

            sparse_grids[tilt] = grid
            tilt_sources[tilt] = {
                "origin": "advected" if advected else "carried_forward",
                "from": original_from,
                "age_s": true_age_s,
            }
            missing.remove(tilt)

    for tilt in missing:
        tilt_sources[tilt] = {"origin": "missing"}

    return tilt_sources


# ── Composite carry-forward for levels NOAA didn't publish ───────────────────


def _frame_interval_after(ts: str, all_ts: list[str]) -> float:
    try:
        idx = all_ts.index(ts)
        if idx + 1 < len(all_ts):
            dt = (_parse_iso(all_ts[idx + 1]) - _parse_iso(ts)).total_seconds()
            if dt > 0:
                return dt
    except ValueError:
        pass
    return 120.0


def _carry_forward_composite(
    timestamp: str,
    composite: np.ndarray,
    missing_levels: list[str],
    display_grids: dict[str, sp.csr_matrix],
    tilt_sources: dict[str, dict],
) -> dict[str, dict]:
    """Fold carried-forward data for *missing_levels* into *composite* (in place).

    Carry-forward uses the same rules as the 3D virtual volume: a level missing
    from this frame takes the most recent prior frame's data for that level, no
    older than ``MAX_CARRY_FORWARD_S``, advected along that frame's motion field
    when available. So a frame where NOAA genuinely skipped levels doesn't lose
    echoes that only those levels see.

    * Display levels already filled by :func:`_fill_from_recent` are reused.
    * Other levels are decoded from the raw disk cache of the most recent prior
      frame where the level was native (never downloaded); levels from the same
      source frame are fmax-merged and advected once.

    Returns provenance per missing level (``advected`` / ``carried_forward`` /
    ``missing``).
    """
    from .motion import advect_tilt

    sources: dict[str, dict] = {}
    remaining: list[str] = []
    for level in missing_levels:
        src = tilt_sources.get(level, {})
        if level in display_grids and src.get("origin") in ("advected", "carried_forward"):
            composite_accumulate(composite, _dense_with_nan(display_grids[level]))
            sources[level] = dict(src)
        else:
            remaining.append(level)
    if not remaining:
        return sources

    current_dt = _parse_iso(timestamp)
    entries = disk_cache.list_tilt_grid_timestamps()
    all_ts = [e["timestamp"] for e in entries if e.get("timestamp")]
    prior = [t for t in all_ts if t < timestamp]

    by_source: dict[str, list[tuple[str, str]]] = {}
    for prior_ts in reversed(prior):
        if not remaining:
            break
        age_s = (current_dt - _parse_iso(prior_ts)).total_seconds()
        if age_s > MAX_CARRY_FORWARD_S:
            break
        keys = (disk_cache.get_meta(prior_ts) or {}).get("level_keys") or {}
        for level in list(remaining):
            key = keys.get(level)
            if key and disk_cache.get(key) is not None:
                by_source.setdefault(prior_ts, []).append((level, key))
                remaining.remove(level)

    for prior_ts, pairs in by_source.items():
        partial: np.ndarray | None = None
        used: list[str] = []
        for level, key in pairs:
            res = _decode_level(key, offline=True)
            if res is None:
                remaining.append(level)
                continue
            partial = composite_accumulate(partial, res[0])
            used.append(level)
        if partial is None:
            continue

        age_s = (current_dt - _parse_iso(prior_ts)).total_seconds()
        origin = "carried_forward"
        motion = disk_cache.get_motion_arrays(prior_ts) if disk_cache.has_motion(prior_ts) else None
        if motion is not None and age_s > 0:
            u, v, conf = motion
            try:
                warped = advect_tilt(
                    sp.csr_matrix(np.nan_to_num(partial, nan=0.0)), u, v, conf,
                    age_s / _frame_interval_after(prior_ts, all_ts),
                )
                partial = _dense_with_nan(warped)
                origin = "advected"
            except Exception:
                logger.warning("Composite advection failed for %s, using raw carry-forward",
                               prior_ts, exc_info=True)
        composite_accumulate(composite, partial)
        for level in used:
            sources[level] = {"origin": origin, "from": prior_ts, "age_s": age_s}

    for level in remaining:
        sources[level] = {"origin": "missing"}
    return sources


# ── Per-frame builder ─────────────────────────────────────────────────────────


def _build_frame(
    group: FrameGroup, pool=None, offline: bool = False, with_volume: bool = True,
) -> tuple[str, dict[str, sp.csr_matrix], dict, sp.csr_matrix] | None:
    """Fetch + decode every available level of *group* and store the frame.

    Levels are decoded concurrently and folded into a running composite as each
    finishes, so at most ``LEVEL_WORKERS`` dense grids are alive at once (all 33
    would be ~3.2 GB). Only the 8 display levels are kept as sparse grids. With
    *with_volume*, every level also goes into the frame's chunked volume,
    compressed as it is decoded; levels NOAA didn't publish are left out of it.

    Returns (timestamp, display_grids, meta, composite) or None.
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed

    timestamp = group.timestamp
    comp_lock = threading.Lock()
    state: dict[str, np.ndarray | None] = {"comp": None}

    encoded: dict[str, volume_mod.EncodedLevel] = {}

    def _encode(level: str, grid: np.ndarray) -> None:
        try:
            encoded[level] = volume_mod.encode_level(grid)
        except Exception:  # the volume is an extra: never lose the frame over it
            logger.exception("Could not encode level %s of %s", level, timestamp)

    def _do_level(level: str, key: str):
        if not offline:
            try:  # download concurrently (I/O); decoding is bounded below
                fetch_raw(key)
            except Exception:
                pass  # _decode_level retries / logs
        # Hold the decode slot until the dense grid is folded in and dropped,
        # so at most DECODE_CONCURRENCY dense grids are ever alive.
        with _decode_sem:
            res = _decode_level(
                key, offline=offline, limit=False,
                on_grid=(lambda g: _encode(level, g)) if with_volume else None,
            )
            if res is None:
                return level, key, None, None
            grid, md = res
            with comp_lock:
                comp = state["comp"]
                if comp is not None and comp.shape != grid.shape:
                    logger.warning("Shape mismatch for %s: %s vs %s", key, grid.shape, comp.shape)
                    return level, key, None, None
                state["comp"] = composite_accumulate(comp, grid)
            sparse = sp.csr_matrix(np.nan_to_num(grid, nan=0.0)) if level in TILT_LEVELS else None
            del grid
        return level, key, sparse, md

    executor = pool or ThreadPoolExecutor(max_workers=LEVEL_WORKERS)
    own_pool = pool is None
    native_keys: dict[str, str] = {}
    failed: list[str] = []
    display: dict[str, sp.csr_matrix] = {}
    metas: dict[str, dict] = {}
    try:
        futures = [executor.submit(_do_level, lvl, key) for lvl, key in group.level_keys.items()]
        for f in as_completed(futures):
            level, key, sparse, md = f.result()
            if md is None:
                failed.append(key)
                continue
            native_keys[level] = key
            metas[level] = md
            if sparse is not None:
                display[level] = sparse
    finally:
        if own_pool:
            executor.shutdown(wait=False)

    composite = state["comp"]
    if composite is None or not native_keys:
        return None

    meta = dict(metas.get("00.50") or next(iter(metas.values())))
    for k in ("level_type", "level_value"):
        meta.pop(k, None)

    tilt_sources = _fill_from_recent(timestamp, display)
    missing = [lvl for lvl in ALL_LEVELS if lvl not in native_keys]
    composite_sources = _carry_forward_composite(
        timestamp, composite, missing, display, tilt_sources,
    )

    meta["tilt_sources"] = tilt_sources
    meta["level_keys"] = {lvl: native_keys[lvl] for lvl in ALL_LEVELS if lvl in native_keys}
    meta["level_failed"] = sorted(failed)
    meta["total_levels"] = len(ALL_LEVELS)
    meta["composite_sources"] = composite_sources
    meta["rev"] = time.time_ns() // 1_000_000

    composite_sparse = sp.csr_matrix(np.nan_to_num(composite, nan=0.0))
    del composite, state["comp"]

    written = disk_cache.put_tilt_grids(
        timestamp, display, meta, composite=composite_sparse,
        volume={lvl: enc for lvl, enc in encoded.items() if lvl in native_keys},
    )
    if isinstance(written, dict) and "products" in written:
        meta["products"] = written["products"]  # a rebuild keeps its products
    return timestamp, display, meta, composite_sparse


def _invalidate_frame(timestamp: str) -> None:
    """Drop derived data for a (re)built frame: tile caches and affected motion.

    Motion for the previous frame (prev → this) and for this frame
    (this → next) was computed against the old grids, so both are deleted and
    recomputed by :func:`compute_all_motion`.
    """
    from .tiles import composite_tile_cache, overview_cache, raw_tile_cache

    # Products come from other files and keep their revs: only reflectivity's
    # 2D tiles/overviews are dropped.
    raw_tile_cache.drop_timestamp(timestamp)
    composite_tile_cache.drop(timestamp, products_mod.REFLECTIVITY.id)
    overview_cache.drop(timestamp, products_mod.REFLECTIVITY.id)
    published = [e["timestamp"] for e in _published_entries()]
    if timestamp in published:
        i = published.index(timestamp)
        disk_cache.delete_motion(timestamp)
        if i > 0:
            disk_cache.delete_motion(published[i - 1])


def _sync_frames(groups: list[FrameGroup], pool, offline: bool = False) -> list[str]:
    """Build / rebuild discovered frames, oldest-first. Returns built timestamps.

    Stops at the first frame that is still waiting for levels, so frames are
    always published in time order (motion fields and carry-forward assume
    no later insertions).
    """
    now = datetime.now(timezone.utc)
    built: list[str] = []
    for i, group in enumerate(groups):
        ts = group.timestamp
        meta = disk_cache.get_meta(ts)
        age_s = (now - _stamp_dt(group.stamp)).total_seconds()
        action = decide_frame_action(meta, group.level_keys, age_s)
        if action == "wait":
            break
        if action == "skip":
            continue

        is_new = meta is None
        later_exists = any(e["timestamp"] > ts for e in _published_entries())
        t0 = time.monotonic()
        # A long seed skips the volumes that would be pruned right away.
        with_volume = i >= len(groups) - VOLUME_KEEP_FRAMES
        result = _build_frame(group, pool=pool, offline=offline, with_volume=with_volume)
        if result is None:
            logger.warning("Could not build frame %s", ts)
            continue
        _, _, new_meta, composite = result
        tilt_cache.put(ts, None, new_meta, composite)  # display grids: atlas-raw loads them
        if action == "rebuild" or not is_new or later_exists:
            _invalidate_frame(ts)
        built.append(ts)
        n_native = len(new_meta["level_keys"])
        n_carried = sum(
            1 for v in new_meta["composite_sources"].values() if v.get("origin") != "missing"
        )
        logger.info(
            "  %s %s: %d/%d levels native, %d carried, composite nnz=%d (%.1fs)",
            "Rebuilt" if action == "rebuild" else "Built", ts, n_native, len(ALL_LEVELS),
            n_carried, composite.nnz, time.monotonic() - t0,
        )
    return built


# ── MRMS products attached to frames ──────────────────────────────────────────


@contextlib.contextmanager
def _all_decode_slots():
    """Hold every decode slot (for 0.005° products: ~1.5 GB peak per decode)."""
    with _exclusive_decode_lock:
        for _ in range(DECODE_CONCURRENCY):
            _decode_sem.acquire()
    try:
        yield
    finally:
        for _ in range(DECODE_CONCURRENCY):
            _decode_sem.release()


def decide_product_action(
    state: dict | None, candidate: str | None, age_s: float,
    timeout_s: float = COMPLETE_TIMEOUT_S,
) -> str:
    """Decide what to do with one product of one frame.

    *state* is ``meta.products[id]`` (None if never attempted), *candidate* the
    best-matching S3 key currently listed. Returns ``"fetch"`` (new or better
    key), ``"skip"``, ``"wait"`` (no key yet, frame still young) or ``"fail"``
    (no key and the frame is past the completeness timeout: record it so the
    frame isn't retried forever). Keys that failed to decode are never retried.
    """
    if candidate is None:
        if state is not None:
            return "skip"   # attached, or already given up
        return "wait" if age_s < timeout_s else "fail"
    if state is not None:
        if state.get("key") == candidate or candidate in (state.get("failed") or []):
            return "skip"
    return "fetch"


def _decode_product(
    product: products_mod.Product, key: str, frame_meta: dict, offline: bool = False,
) -> sp.csr_matrix | None:
    """Fetch + decode one product key onto the frame's 0.01° grid (sparse, 0 = no data).

    Decodes under the shared decode semaphore; 0.005° products hold every slot
    and are max-pooled 2×2 before the slot is released. Returns None when the
    key is unavailable or doesn't decode onto the frame grid.
    """
    try:
        raw_gz = fetch_raw(key, allow_download=not offline)
    except S3KeyNotFound:
        return None
    except Exception:
        logger.exception("Failed to fetch %s", key)
        return None
    fine = product.resolution_deg < 0.01 - 1e-9
    try:
        with _all_decode_slots() if fine else _decode_sem:
            raw = gzip.decompress(raw_gz)
            del raw_gz
            md, grid = decode_grib2(raw)
            del raw
            product.mask_nodata(grid)
            if fine:
                grid = products_mod.pool_to_grid(grid, md, frame_meta)
            elif not products_mod.same_grid(md, frame_meta):
                logger.warning("%s: grid %sx%s N%s W%s does not match the frame grid",
                               key, md.get("Nj"), md.get("Ni"), md.get("north"), md.get("west"))
                return None
            if product.categories:
                grid = grid.astype(np.uint8)  # codes: 5 bytes per cell instead of 8
            csr = sp.csr_matrix(grid)
            del grid
        return csr
    except Exception:
        logger.exception("Failed to decode product %s", key)
        return None


def _next_rev(prev: int | None) -> int:
    rev = time.time_ns() // 1_000_000
    return max(rev, int(prev or 0) + 1)


def _attach_product(ts: str, product_id: str, key: str, grid: sp.csr_matrix, prev_rev: int | None) -> int | None:
    """Store a product on its frame, bump only that product's rev and drop only
    that product's cached tiles/overviews."""
    from .tiles import composite_tile_cache, overview_cache

    rev = _next_rev(prev_rev)
    if disk_cache.put_product(ts, product_id, grid, key, rev) is None:
        return None  # frame purged meanwhile
    tilt_cache.set_product(ts, product_id, grid, rev)
    composite_tile_cache.drop(ts, product_id)
    overview_cache.drop(ts, product_id)
    return rev


def _list_product_keys(
    product: products_mod.Product, since: datetime, offline: bool,
) -> list[tuple[datetime, str]]:
    if offline:
        keys = disk_cache.list_raw_product_keys(product.s3_product)
    else:
        keys = list_keys_since(product.s3_product, since)
    out = []
    for k in keys:
        stamp = _stamp_from_key(k)
        if stamp is None:
            continue
        dt = _stamp_dt(stamp)
        if dt > since:
            out.append((dt, k))
    return out


def sync_products(
    lookback_s: float = REFRESH_LOOKBACK_S,
    offline: bool = False,
    blocking: bool = True,
    timestamps: list[str] | None = None,
) -> int:
    """Attach MRMS products to the published frames of the last *lookback_s*.

    For each frame × product: pick the matching key (exact ±15 s / nearest
    ±60 s), fetch it if it's new or better than the attached one, decode it
    (shared decode semaphore) and store it with a fresh per-product rev.
    Products that never appear are recorded as failed once the frame is
    ``COMPLETE_TIMEOUT_S`` old. With *offline*, only the raw disk cache is used.
    Frames are processed newest-first. Returns the number of products attached.

    Runs under its own lock, never ``_build_lock``: frames are published
    first and product work never delays them (it only shares decode slots).
    """
    from concurrent.futures import ThreadPoolExecutor

    if not _products_lock.acquire(blocking=blocking):
        return 0
    try:
        now = datetime.now(timezone.utc)
        since = now - timedelta(seconds=lookback_s)
        list_since = since - timedelta(seconds=products_mod.NEAREST_MATCH_S + 60)
        plist = products_mod.mrms_products()
        with ThreadPoolExecutor(max_workers=len(plist)) as ex:
            listed = dict(zip(
                [p.id for p in plist],
                ex.map(lambda p: _list_product_keys(p, list_since, offline), plist),
            ))

        entries = _published_entries()
        if timestamps is not None:
            wanted = set(timestamps)
            entries = [e for e in entries if e["timestamp"] in wanted]
        jobs: list[tuple[str, dict, products_mod.Product, str, dict | None, float]] = []
        for e in reversed(entries):
            ts = e["timestamp"]
            frame_dt = _parse_iso(ts)
            if frame_dt <= since:
                continue
            meta = disk_cache.get_meta(ts)
            if not meta or not meta.get("has_composite"):
                continue
            age_s = (now - frame_dt).total_seconds()
            pstates = meta.get("products") or {}
            for p in plist:
                cand = products_mod.match_key(frame_dt, listed[p.id], p.align)
                state = pstates.get(p.id)
                action = decide_product_action(state, cand, age_s)
                if action == "fail":
                    disk_cache.record_product_failure(ts, p.id, None)
                elif action == "fetch":
                    jobs.append((ts, meta, p, cand, state, age_s))

        if not jobs:
            return 0

        def _run(job) -> bool:
            ts, meta, p, key, state, age_s = job
            t0 = time.monotonic()
            grid = _decode_product(p, key, meta, offline=offline)
            if grid is None:
                if age_s >= COMPLETE_TIMEOUT_S:
                    disk_cache.record_product_failure(ts, p.id, key)
                return False
            rev = _attach_product(ts, p.id, key, grid, (state or {}).get("rev"))
            logger.info("  Product %s %s: nnz=%d (%.2fs)%s", p.id, ts, grid.nnz,
                        time.monotonic() - t0, " [refetch]" if state and state.get("key") else "")
            return rev is not None

        t0 = time.monotonic()
        with ThreadPoolExecutor(max_workers=PRODUCT_WORKERS) as ex:
            attached = sum(1 for ok in ex.map(_run, jobs) if ok)
        logger.info("Products: attached %d/%d in %.1fs", attached, len(jobs), time.monotonic() - t0)
        return attached
    finally:
        _products_lock.release()


def start_product_sync(lookback_s: float = REFRESH_LOOKBACK_S) -> bool:
    """Run :func:`sync_products` in a background thread unless one is running."""
    if _products_lock.locked():
        return False

    def _bg():
        try:
            sync_products(lookback_s, blocking=False)
        except Exception:
            logger.exception("Product sync failed")

    threading.Thread(target=_bg, daemon=True, name="product-sync").start()
    return True


# ── Public API ────────────────────────────────────────────────────────────────


def _published_entries() -> list[dict]:
    """Frames that are servable: built by the 33-level pipeline (have a composite)."""
    return [
        e for e in disk_cache.list_tilt_grid_timestamps()
        if e.get("timestamp") and e.get("has_composite")
    ]


def _conus_tile_coords(z: int = 4) -> list[tuple[int, int, int]]:
    """Return (z, x, y) tile coords covering CONUS at the given zoom level."""
    import math
    n = 2 ** z
    lon_min, lon_max = -130.0, -60.0
    lat_min, lat_max = 22.0, 52.0
    x_min = max(0, int((lon_min + 180) / 360 * n))
    x_max = min(n - 1, int((lon_max + 180) / 360 * n))
    rad_max = math.radians(lat_max)
    rad_min = math.radians(lat_min)
    y_min = max(0, int((1 - math.log(math.tan(rad_max) + 1 / math.cos(rad_max)) / math.pi) / 2 * n))
    y_max = min(n - 1, int((1 - math.log(math.tan(rad_min) + 1 / math.cos(rad_min)) / math.pi) / 2 * n))
    return [(z, x, y) for x in range(x_min, x_max + 1) for y in range(y_min, y_max + 1)]


def _prerender_composite_tiles(timestamps: list[str], z: int = 4) -> int:
    """Pre-render composite-raw tiles for the default CONUS viewport."""
    from .tiles import composite_tile_cache, render_composite_raw

    coords = _conus_tile_coords(z=z)
    count = 0
    for ts in timestamps:
        entry = tilt_cache.get(ts)
        if entry is None or entry.get("composite") is None:
            continue
        rev = entry["meta"].get("rev")
        for tz, tx, ty in coords:
            key = (ts, products_mod.REFLECTIVITY.id, rev, tz, tx, ty)
            if composite_tile_cache.get(key) is None:
                composite_tile_cache.put(
                    key, render_composite_raw(entry["composite"], entry["meta"], tz, tx, ty),
                )
                count += 1
    return count


def _prerender_overviews(timestamps: list[str]) -> int:
    """Pre-render the reflectivity overviews (both factors) that clients fetch on open."""
    from .tiles import overview_cache, overview_lock, render_overview

    refl = products_mod.REFLECTIVITY
    count = 0
    for ts in timestamps:
        for factor in (8, 4):
            with overview_lock(ts, refl.id, factor):
                entry = tilt_cache.get(ts)
                if entry is None or entry.get("composite") is None:
                    break
                key = (ts, refl.id, entry["meta"].get("rev"), factor)
                if overview_cache.get(key) is None:
                    overview_cache.put(
                        key, render_overview(entry["composite"], entry["meta"], refl.codec, factor),
                    )
                    count += 1
    return count


def _prerender_frames(timestamps: list[str]) -> tuple[int, int]:
    """Pre-render overviews and z=4 composite tiles of *timestamps* (oldest first),
    newest frame first. Returns (overviews, tiles) rendered."""
    overviews = tiles = 0
    for ts in reversed(timestamps):
        overviews += _prerender_overviews([ts])
        tiles += _prerender_composite_tiles([ts])
    # The pass used the frames newest first; restore the LRU order (oldest evicted first).
    for ts in timestamps:
        tilt_cache.touch(ts)
    return overviews, tiles


def warm_from_disk(limit: int = 30) -> int:
    """DEV_MODE: load recent frames from disk without touching S3.

    Frames written before composites existed (and frames whose grids are
    missing) are rebuilt offline from the raw GRIB2 cache — using only the
    levels present on disk, recorded in the frame's provenance.
    """
    from concurrent.futures import ThreadPoolExecutor

    with _build_lock:
        groups = discover_frames(lookback_s=10 * 365 * 86400, offline=True)[-limit:]
        if groups:
            with ThreadPoolExecutor(max_workers=LEVEL_WORKERS) as pool:
                built = _sync_frames(groups, pool, offline=True)
            if built:
                logger.info("Rebuilt %d frames offline from raw GRIB2", len(built))

    recent = _published_entries()[-limit:]
    loaded = sum(1 for e in recent if tilt_cache.get(e["timestamp"]) is not None)
    logger.info("Warmed %d/%d frames from disk into memory", loaded, len(recent))
    if not recent:
        logger.warning("No servable frames on disk (and no raw files to rebuild from)")

    n_ov, n = _prerender_frames([e["timestamp"] for e in recent])
    logger.info("Pre-rendered %d overviews, %d composite tiles (z=4)", n_ov, n)
    compute_all_motion()
    # Products from the raw cache only (offline: never downloads).
    sync_products(10 * 365 * 86400, offline=True, timestamps=[e["timestamp"] for e in recent])
    return loaded


def _log_gap_stats() -> None:
    """Log frame gap statistics for diagnostics."""
    entries = _published_entries()
    timestamps = [e["timestamp"] for e in entries if e.get("timestamp")]
    if len(timestamps) < 2:
        return
    deltas = []
    for i in range(len(timestamps) - 1):
        t0 = datetime.fromisoformat(timestamps[i].replace("Z", "+00:00"))
        t1 = datetime.fromisoformat(timestamps[i + 1].replace("Z", "+00:00"))
        deltas.append((t1 - t0).total_seconds())
    median = sorted(deltas)[len(deltas) // 2]
    large_gaps = [d for d in deltas if d > median * 1.5]
    logger.info(
        "Frame gaps: %d/%d transitions >%.0fs (median=%.0fs, max=%.0fs)",
        len(large_gaps), len(deltas), median * 1.5, median, max(deltas),
    )


def seed_frames(count: int = 60) -> int:
    """Build (or upgrade) the most recent *count* frames from S3.

    Frames already on disk with a composite and no late levels are skipped,
    so a restart only fetches what is new. Returns the number of frames in memory.
    """
    from concurrent.futures import ThreadPoolExecutor

    from . import nowcast

    logger.info("Seeding frame cache (%d frames × %d levels)…", count, len(ALL_LEVELS))
    lookback = count * 120 + 600
    with _build_lock:
        groups = discover_frames(lookback)[-count:]
        if not groups:
            logger.warning("No MRMS level files found — seeding skipped")
            return 0
        with ThreadPoolExecutor(max_workers=LEVEL_WORKERS) as pool:
            built = _sync_frames(groups, pool)

    total = tilt_cache.count()
    logger.info("Frame cache seeded: %d built, %d in memory, %d servable on disk",
                len(built), total, len(_published_entries()))
    _log_gap_stats()

    nowcast.start_warm()

    recent = [e["timestamp"] for e in _published_entries()[-30:]]
    n_ov, n = _prerender_frames(recent)
    logger.info("Pre-rendered %d overviews, %d composite tiles for default viewport (z=4)", n_ov, n)

    compute_all_motion()

    # Frames are published; now attach products (own lock, so refreshes keep
    # building new frames meanwhile).
    sync_products(lookback)
    return total


def compute_all_motion() -> int:
    """Compute motion fields for all consecutive servable frame pairs.

    Uses the stored 33-level composites. Skips pairs that already have motion
    data on disk computed by the current algorithm; a field from an older
    ``MOTION_ALGO_VERSION`` (or none recorded) is recomputed once, which bumps
    the frame's ``motion_rev`` so clients refetch it. Until then the old field
    stays servable. Returns the number of pairs computed.
    """
    import time as _time
    from .motion import MOTION_ALGO_VERSION, compute_motion_field, encode_motion_png

    entries = _published_entries()
    if len(entries) < 2:
        return 0

    computed = 0
    t0 = _time.monotonic()

    for i in range(len(entries) - 1):
        ts_a = entries[i]["timestamp"]
        ts_b = entries[i + 1]["timestamp"]
        if (disk_cache.has_motion(ts_a)
                and disk_cache.get_motion_algo(ts_a) == MOTION_ALGO_VERSION):
            continue

        entry_a = tilt_cache.get(ts_a)
        entry_b = tilt_cache.get(ts_b)
        if entry_a is None or entry_b is None:
            continue
        if entry_a.get("composite") is None or entry_b.get("composite") is None:
            continue

        try:
            # Sparse zero == no echo, exactly what compute_motion_field's
            # nan_to_num(…, 0) produced from the old NaN composite.
            comp_a = entry_a["composite"].toarray()
            comp_b = entry_b["composite"].toarray()
            u, v, conf = compute_motion_field(comp_a, comp_b)
            png = encode_motion_png(u, v, conf)
            disk_cache.put_motion(ts_a, u, v, conf, png, algo_version=MOTION_ALGO_VERSION)
            computed += 1
        except Exception:
            logger.exception("Motion computation failed for %s → %s", ts_a, ts_b)

    elapsed = _time.monotonic() - t0
    if computed:
        logger.info("Computed %d motion fields in %.1fs (%.2fs/pair)",
                     computed, elapsed, elapsed / computed)
    return computed


def refresh_new_frames(lookback_s: float = REFRESH_LOOKBACK_S) -> int:
    """Incremental refresh: build complete / timed-out frames, rebuild late ones.

    Lists every level for the last *lookback_s* (cheap ``StartAfter`` listings),
    builds frames once all 33 levels exist or ``COMPLETE_TIMEOUT_S`` passed,
    rebuilds frames for which NOAA published more levels after they were built,
    pre-renders overviews and z=4 composite tiles, warms the nowcast (own
    thread) and computes new motion fields.

    Returns the number of frames built or rebuilt. Skips (returns 0) while a
    seed is running.
    """
    from concurrent.futures import ThreadPoolExecutor

    from . import nowcast

    if not _build_lock.acquire(blocking=False):
        return 0
    built: list[str] = []
    try:
        groups = discover_frames(lookback_s)
        if groups:
            with ThreadPoolExecutor(max_workers=LEVEL_WORKERS) as pool:
                built = _sync_frames(groups, pool)
    finally:
        _build_lock.release()
        # Products attach in the background (late / missing ones are retried
        # every refresh); never delays the next frame.
        start_product_sync(lookback_s)

    if not built:
        return 0

    nowcast.start_warm()

    n_ov, n = _prerender_frames(built)
    if n_ov or n:
        logger.info("  Refresh: pre-rendered %d overviews, %d composite tiles", n_ov, n)

    motion_count = compute_all_motion()
    if motion_count:
        logger.info("  Refresh: computed %d motion fields", motion_count)

    return len(built)


def purge_stale_data(max_age_hours: float = 3.0, max_frames: int = 60) -> int:
    """Remove frames older than *max_age_hours* from disk (raw GRIB2 after
    ``RAW_MAX_AGE_H``), trim the frame cache to *max_frames* entries and keep
    the 33-level volumes of the newest ``VOLUME_KEEP_FRAMES`` only.

    Returns the total number of entries removed.
    """
    removed = disk_cache.evict_older_than(hours=max_age_hours, raw_hours=RAW_MAX_AGE_H)
    disk_cache.prune_volumes(VOLUME_KEEP_FRAMES)

    entries = disk_cache.list_tilt_grid_timestamps()
    if len(entries) > max_frames:
        excess = entries[: len(entries) - max_frames]
        for entry in excess:
            ts = entry.get("timestamp")
            if ts:
                disk_cache.evict_timestamp(ts)
                tilt_cache.drop(ts)
                removed += 1

    if removed:
        disk_cache.invalidate_ts_list_cache()

    return removed


def invalidate_all() -> None:
    """Clear all in-memory caches."""
    from .tiles import composite_tile_cache, overview_cache, raw_tile_cache

    tilt_cache.clear()
    raw_tile_cache.clear()
    composite_tile_cache.clear()
    overview_cache.clear()
    disk_cache.invalidate_ts_list_cache()

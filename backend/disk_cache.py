"""
On-disk cache with per-tilt-level folder organisation:

1. Raw cache       — stores .grib2.gz bytes from S3 (avoids re-downloading).
2. Frame cache    — per frame: sparse CSR grids for the 8 display levels, the
                     precomputed 33-level composite, metadata and motion field.

Layout:
    data/raw/{level}/MRMS_...grib2.gz                (all 33 levels, short retention)
    data/raw/{S3 product}/MRMS_...grib2.gz           (MRMS products, e.g. MESH_00.50)
    data/tilt_grids/{YYYYMMDD-HHMMSS}/{level}.npz    (8 display levels)
    data/tilt_grids/{YYYYMMDD-HHMMSS}/composite.npz  (33-level composite)
    data/tilt_grids/{YYYYMMDD-HHMMSS}/volume.bin     (all 33 levels, chunked; newest frames only, volume.py)
    data/tilt_grids/{YYYYMMDD-HHMMSS}/meta.json      (+ motion.npz / motion.png)
    data/tilt_grids/{YYYYMMDD-HHMMSS}/products/{id}.npz  (MRMS products, 0.01° grid)

meta.json ``products``: ``{id: {"key": s3_key | None, "rev": ms, "failed": [keys]}}``.
``key`` None means the product never appeared for the frame (given up).
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import scipy.sparse as sp

from . import volume as volume_mod

logger = logging.getLogger(__name__)

_DATA_DIR = Path(os.environ.get("DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
RAW_DIR = _DATA_DIR / "raw"
TILT_GRIDS_DIR = _DATA_DIR / "tilt_grids"

_LEGACY_RAW_DIR = _DATA_DIR / "grib2_cache"
_LEGACY_DECODED_DIR = _DATA_DIR / "decoded_cache"
_LEGACY_DECODED_DIR2 = _DATA_DIR / "decoded"
_LEGACY_COMPOSITES_DIR = _DATA_DIR / "composites"

_TILT_RE = re.compile(r"MergedReflectivityQC(?!Composite)_(\d{2}\.\d{2})")

# .npz stems inside a frame directory that are not display-level grids.
_NON_LEVEL_STEMS = {"motion", "composite"}
PRODUCTS_SUBDIR = "products"
VOLUME_FILE = "volume.bin"

# Serialises meta.json read-modify-write (frame builds, product attaches, motion).
_meta_lock = threading.RLock()


def _key_to_path(s3_key: str) -> Path:
    """Raw-cache path of an S3 key: ``{level}/file`` for reflectivity levels,
    ``{S3 product}/file`` (e.g. ``MESH_00.50/…``) for every other product."""
    parts = s3_key.split("/")
    product = parts[1]
    filename = parts[-1]
    if product.startswith("MergedReflectivityQC_"):
        return Path(product.split("_")[-1]) / filename
    return Path(product) / filename


# ── Raw GRIB2 cache ──────────────────────────────────────────────────────────


def get(s3_key: str) -> bytes | None:
    """Return raw gzipped bytes from disk if cached, else None."""
    path = RAW_DIR / _key_to_path(s3_key)
    if path.exists():
        return path.read_bytes()
    return None


def put(s3_key: str, data: bytes) -> None:
    """Write raw gzipped bytes to disk cache."""
    path = RAW_DIR / _key_to_path(s3_key)
    path.parent.mkdir(parents=True, exist_ok=True)
    # Own temp name per writer: the nowcast and the product sync may fetch the same file at once.
    tmp = path.with_name(f"{path.name}.{threading.get_ident()}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def list_raw_keys(level: str) -> list[str]:
    """Return pseudo S3 keys for every raw file cached on disk for *level*.

    The date folder is reconstructed from the filename so the keys round-trip
    through :func:`get` (used for offline DEV_MODE rebuilds).
    """
    level_dir = RAW_DIR / level
    if not level_dir.exists():
        return []
    keys: list[str] = []
    for path in sorted(level_dir.glob("MRMS_*.grib2.gz")):
        m = re.search(r"_(\d{8})-\d{6}\.grib2\.gz$", path.name)
        if not m:
            continue
        keys.append(f"CONUS/MergedReflectivityQC_{level}/{m.group(1)}/{path.name}")
    return keys


def list_raw_product_keys(s3_product: str) -> list[str]:
    """Pseudo S3 keys of every raw file cached for an MRMS product
    (``CONUS/MESH_00.50`` → ``CONUS/MESH_00.50/{date}/MRMS_MESH_00.50_….grib2.gz``)."""
    name = s3_product.split("/")[-1]
    product_dir = RAW_DIR / name
    if not product_dir.exists():
        return []
    keys: list[str] = []
    for path in sorted(product_dir.glob("MRMS_*.grib2.gz")):
        m = re.search(r"_(\d{8})-\d{6}\.grib2\.gz$", path.name)
        if m:
            keys.append(f"{s3_product}/{m.group(1)}/{path.name}")
    return keys


# ── Tilt grid cache (scipy.sparse CSR) ───────────────────────────────────────


def _ts_to_stem(timestamp: str) -> str:
    """Convert an ISO timestamp to a filesystem-safe stem: ``YYYYMMDD-HHMMSS``."""
    return (
        timestamp
        .replace(":", "")
        .replace("-", "")
        .replace("T", "-")
        .replace(" ", "-")
        .split("+")[0]
        .rstrip("Z")
    )


def _serialise_meta(metadata: dict[str, Any]) -> dict[str, Any]:
    """Convert numpy scalars to Python primitives for JSON serialisation."""
    out: dict[str, Any] = {}
    for k, v in metadata.items():
        if isinstance(v, (np.integer, np.floating)):
            out[k] = v.item()
        elif isinstance(v, np.bool_):
            out[k] = bool(v)
        else:
            out[k] = v
    return out


def _save_npz_atomic(path: Path, matrix: sp.csr_matrix) -> None:
    tmp = path.with_name(path.stem + ".tmp.npz")
    sp.save_npz(tmp, matrix)
    os.replace(tmp, path)


def _write_meta_atomic(ts_dir: Path, meta: dict[str, Any]) -> None:
    tmp = ts_dir / "meta.json.tmp"
    with open(tmp, "w") as f:
        json.dump(meta, f)
    os.replace(tmp, ts_dir / "meta.json")


def put_tilt_grids(
    timestamp: str,
    sparse_grids: dict[str, sp.csr_matrix],
    metadata: dict[str, Any],
    composite: sp.csr_matrix | None = None,
    volume: dict[str, volume_mod.EncodedLevel] | None = None,
) -> dict[str, Any]:
    """Save a frame: display-level grids (+ composite) as sparse .npz, then meta.json.

    Files are written atomically (temp + rename) and meta.json last, so a frame
    being rebuilt in place never exposes a half-written grid. Display-level
    files not present in *sparse_grids* are removed. A rebuild keeps the
    frame's products (they come from other files): the ``products`` field of
    the meta on disk is carried over. Returns the meta written.

    *volume* (all levels, for cross-sections) is optional and never fails the
    frame. Without it a volume from an earlier build is removed: it would no
    longer match the frame.
    """
    stem = _ts_to_stem(timestamp)
    ts_dir = TILT_GRIDS_DIR / stem
    ts_dir.mkdir(parents=True, exist_ok=True)

    for tilt, matrix in sparse_grids.items():
        _save_npz_atomic(ts_dir / f"{tilt}.npz", matrix)
    for path in ts_dir.glob("*.npz"):
        if path.stem not in _NON_LEVEL_STEMS and path.stem not in sparse_grids:
            path.unlink(missing_ok=True)

    meta = _serialise_meta(metadata)
    meta["timestamp"] = timestamp
    if composite is not None:
        _save_npz_atomic(ts_dir / "composite.npz", composite)
        meta["has_composite"] = True
    meta["has_volume"] = _put_volume(ts_dir / VOLUME_FILE, volume, meta)
    with _meta_lock:
        if "products" not in meta:
            old = get_meta(timestamp)
            if old and old.get("products"):
                meta["products"] = old["products"]
        _write_meta_atomic(ts_dir, meta)
        _notify_ts_list(meta)
    return meta


def _put_volume(
    path: Path, volume: dict[str, volume_mod.EncodedLevel] | None, meta: dict[str, Any],
) -> bool:
    if volume:
        try:
            volume_mod.write_volume(path, volume, meta)
            return True
        except Exception:
            logger.exception("Could not write %s", path)
    path.unlink(missing_ok=True)
    return False


def volume_path(timestamp: str) -> Path | None:
    """The frame's volume file, or None when it has none."""
    path = TILT_GRIDS_DIR / _ts_to_stem(timestamp) / VOLUME_FILE
    return path if path.exists() else None


def prune_volumes(keep: int) -> int:
    """Delete the volumes of all but the newest *keep* frames. Returns how many."""
    if not TILT_GRIDS_DIR.exists():
        return 0
    removed = 0
    for ts_dir in sorted(d for d in TILT_GRIDS_DIR.iterdir() if d.is_dir())[:-keep]:
        path = ts_dir / VOLUME_FILE
        if path.exists():
            path.unlink(missing_ok=True)
            removed += 1
    return removed


def _product_path(timestamp: str, product_id: str) -> Path:
    return TILT_GRIDS_DIR / _ts_to_stem(timestamp) / PRODUCTS_SUBDIR / f"{product_id}.npz"


def put_product(
    timestamp: str, product_id: str, grid: sp.csr_matrix, key: str, rev: int,
) -> dict[str, Any] | None:
    """Attach a product grid to a frame and record ``meta.products[id] = {key, rev}``.

    The .npz is written atomically before meta.json. Returns the updated meta,
    or None if the frame is not on disk (e.g. purged meanwhile).
    """
    ts_dir = TILT_GRIDS_DIR / _ts_to_stem(timestamp)
    with _meta_lock:
        meta = get_meta(timestamp)
        if meta is None:
            return None
        path = _product_path(timestamp, product_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        _save_npz_atomic(path, grid)
        products = dict(meta.get("products") or {})
        products[product_id] = {"key": key, "rev": int(rev), "failed": []}
        meta["products"] = products
        _write_meta_atomic(ts_dir, meta)
        _notify_ts_list(meta)
        return meta


def record_product_failure(
    timestamp: str, product_id: str, key: str | None,
) -> dict[str, Any] | None:
    """Record that a product can't be attached so it is not retried forever.

    *key* None: no matching key appeared before the completeness timeout.
    Otherwise *key* failed to download/decode and is added to ``failed``; an
    existing good key/rev is kept.
    """
    ts_dir = TILT_GRIDS_DIR / _ts_to_stem(timestamp)
    with _meta_lock:
        meta = get_meta(timestamp)
        if meta is None:
            return None
        products = dict(meta.get("products") or {})
        state = dict(products.get(product_id) or {"key": None, "rev": 0, "failed": []})
        failed = list(state.get("failed") or [])
        if key is not None and key not in failed:
            failed.append(key)
        state["failed"] = failed
        products[product_id] = state
        meta["products"] = products
        _write_meta_atomic(ts_dir, meta)
        _notify_ts_list(meta)
        return meta


def get_products(timestamp: str) -> tuple[dict[str, sp.csr_matrix], dict[str, int]]:
    """Load a frame's attached products: ``({id: csr}, {id: rev})``."""
    meta = get_meta(timestamp) or {}
    grids: dict[str, sp.csr_matrix] = {}
    revs: dict[str, int] = {}
    for pid, state in (meta.get("products") or {}).items():
        if not state.get("key") or not state.get("rev"):
            continue
        path = _product_path(timestamp, pid)
        if path.exists():
            grids[pid] = sp.load_npz(path)
            revs[pid] = int(state["rev"])
    return grids, revs


def get_composite(timestamp: str) -> sp.csr_matrix | None:
    """Load the precomputed 33-level composite for *timestamp* (None for legacy frames)."""
    path = TILT_GRIDS_DIR / _ts_to_stem(timestamp) / "composite.npz"
    if not path.exists():
        return None
    return sp.load_npz(path)


def update_meta(timestamp: str, **fields: Any) -> dict[str, Any] | None:
    """Merge *fields* into a frame's meta.json (atomic) and refresh the ts list."""
    ts_dir = TILT_GRIDS_DIR / _ts_to_stem(timestamp)
    meta_path = ts_dir / "meta.json"
    with _meta_lock:
        if not meta_path.exists():
            return None
        with open(meta_path) as f:
            meta = json.load(f)
        meta.update(_serialise_meta(fields))
        _write_meta_atomic(ts_dir, meta)
        _notify_ts_list(meta)
        return meta


def get_tilt_grids(timestamp: str) -> tuple[dict[str, sp.csr_matrix], dict[str, Any]] | None:
    """Load all tilt grids for a timestamp. Returns (sparse_dict, metadata) or None."""
    stem = _ts_to_stem(timestamp)
    ts_dir = TILT_GRIDS_DIR / stem
    meta_path = ts_dir / "meta.json"

    if not meta_path.exists():
        return None

    with open(meta_path) as f:
        meta = json.load(f)

    grids: dict[str, sp.csr_matrix] = {}
    for npz_path in sorted(ts_dir.glob("*.npz")):
        if npz_path.stem in _NON_LEVEL_STEMS or ".tmp" in npz_path.name:
            continue
        tilt = npz_path.stem  # e.g. "00.50"
        grids[tilt] = sp.load_npz(npz_path)

    if not grids:
        return None

    return grids, meta


def has_tilt_grids(timestamp: str) -> bool:
    """Check whether tilt grids exist on disk for *timestamp*."""
    stem = _ts_to_stem(timestamp)
    return (TILT_GRIDS_DIR / stem / "meta.json").exists()


def get_meta(timestamp: str) -> dict[str, Any] | None:
    """Load just the metadata (meta.json) for a timestamp, without grids."""
    stem = _ts_to_stem(timestamp)
    meta_path = TILT_GRIDS_DIR / stem / "meta.json"
    if not meta_path.exists():
        return None
    with open(meta_path) as f:
        return json.load(f)


def list_available_tilts(timestamp: str) -> list[str]:
    """Return the tilt level names that have .npz files on disk for *timestamp*."""
    stem = _ts_to_stem(timestamp)
    ts_dir = TILT_GRIDS_DIR / stem
    if not ts_dir.exists():
        return []
    return [
        p.stem for p in ts_dir.glob("*.npz")
        if p.stem not in _NON_LEVEL_STEMS and ".tmp" not in p.name
    ]


def get_single_tilt(timestamp: str, tilt: str) -> sp.csr_matrix | None:
    """Load a single tilt's sparse grid from disk."""
    stem = _ts_to_stem(timestamp)
    path = TILT_GRIDS_DIR / stem / f"{tilt}.npz"
    if not path.exists():
        return None
    return sp.load_npz(path)


# ── Motion field cache ────────────────────────────────────────────────────────


def put_motion(
    timestamp: str,
    u: np.ndarray,
    v: np.ndarray,
    confidence: np.ndarray,
    png_bytes: bytes,
    algo_version: int | None = None,
) -> None:
    """Save motion field for *timestamp* (displacement toward next frame).

    Stamps a fresh ``motion_rev`` into meta.json so clients re-fetch the
    (immutable-cached) motion URL when a motion field is recomputed, and
    records *algo_version* as ``motion_algo`` (see :func:`get_motion_algo`).
    """
    stem = _ts_to_stem(timestamp)
    ts_dir = TILT_GRIDS_DIR / stem
    ts_dir.mkdir(parents=True, exist_ok=True)

    np.savez_compressed(
        ts_dir / "motion.npz", u=u, v=v, confidence=confidence,
    )
    tmp = ts_dir / "motion.png.tmp"
    tmp.write_bytes(png_bytes)
    os.replace(tmp, ts_dir / "motion.png")
    update_meta(timestamp, motion_rev=time.time_ns() // 1_000_000,
                motion_algo=algo_version)


def delete_motion(timestamp: str) -> None:
    """Remove the motion field for *timestamp* (e.g. after a frame rebuild)."""
    ts_dir = TILT_GRIDS_DIR / _ts_to_stem(timestamp)
    (ts_dir / "motion.png").unlink(missing_ok=True)
    (ts_dir / "motion.npz").unlink(missing_ok=True)
    update_meta(timestamp, motion_rev=None, motion_algo=None)


def get_motion_png(timestamp: str) -> bytes | None:
    """Return pre-rendered motion PNG for *timestamp*, or None."""
    stem = _ts_to_stem(timestamp)
    path = TILT_GRIDS_DIR / stem / "motion.png"
    if path.exists():
        return path.read_bytes()
    return None


def get_motion_arrays(
    timestamp: str,
) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    """Load raw motion field arrays (U, V, confidence) for *timestamp*."""
    stem = _ts_to_stem(timestamp)
    path = TILT_GRIDS_DIR / stem / "motion.npz"
    if not path.exists():
        return None
    data = np.load(path)
    return data["u"], data["v"], data["confidence"]


def has_motion(timestamp: str) -> bool:
    """Check whether a motion field exists on disk for *timestamp*."""
    stem = _ts_to_stem(timestamp)
    return (TILT_GRIDS_DIR / stem / "motion.png").exists()


def get_motion_algo(timestamp: str) -> int | None:
    """Algorithm version the stored motion field was computed with (None: unknown/pre-versioning)."""
    meta = get_meta(timestamp)
    algo = meta.get("motion_algo") if meta else None
    return int(algo) if algo is not None else None


_ts_list_cache: list[dict[str, Any]] | None = None
_ts_list_lock = threading.Lock()


def _meta_to_entry(meta: dict[str, Any]) -> dict[str, Any]:
    """Build a timestamps-list entry from a metadata dict."""
    ts = meta.get("timestamp")
    entry: dict[str, Any] = {
        "timestamp": ts,
        "bounds": {
            "north": meta.get("north"),
            "south": meta.get("south"),
            "east": meta.get("east"),
            "west": meta.get("west"),
        },
    }
    if ts:
        entry["has_motion"] = has_motion(ts)

    # Frame revision: bumped every time the frame is (re)built. Tile URLs carry
    # it so immutable browser caches never serve a superseded frame.
    entry["has_composite"] = bool(meta.get("has_composite"))
    entry["has_volume"] = bool(meta.get("has_volume"))
    entry["rev"] = int(meta.get("rev") or 0)
    entry["motion_rev"] = int(meta.get("motion_rev") or 0)
    level_keys = meta.get("level_keys")
    if level_keys is not None:
        entry["native_levels"] = len(level_keys)
        entry["total_levels"] = int(meta.get("total_levels") or 0)
        csrc = meta.get("composite_sources") or {}
        entry["composite_levels"] = len(level_keys) + sum(
            1 for v in csrc.values() if v.get("origin") != "missing"
        )

    # Attached products available for this frame: {id: rev} (missing = not available).
    entry["products"] = {
        pid: int(st["rev"])
        for pid, st in (meta.get("products") or {}).items()
        if st.get("key") and st.get("rev")
    }

    tilt_sources = meta.get("tilt_sources")
    if tilt_sources:
        entry["native_tilts"] = sum(
            1 for v in tilt_sources.values() if v.get("origin") == "native"
        )
        entry["total_tilts"] = sum(
            1 for v in tilt_sources.values() if v.get("origin") != "missing"
        )
    return entry


def _load_ts_list_from_disk() -> list[dict[str, Any]]:
    """One-time disk scan to bootstrap the timestamps list."""
    if not TILT_GRIDS_DIR.exists():
        return []
    entries: list[dict[str, Any]] = []
    for ts_dir in sorted(TILT_GRIDS_DIR.iterdir()):
        meta_path = ts_dir / "meta.json"
        if not meta_path.exists():
            continue
        with open(meta_path) as f:
            meta = json.load(f)
        entries.append(_meta_to_entry(meta))
    return entries


def list_tilt_grid_timestamps() -> list[dict[str, Any]]:
    """Return metadata dicts for all tilt grid sets on disk, oldest-first.

    The list is loaded from disk once, then maintained incrementally
    by put_tilt_grids() as new frames are written.
    """
    global _ts_list_cache
    with _ts_list_lock:
        if _ts_list_cache is None:
            _ts_list_cache = _load_ts_list_from_disk()
        return _ts_list_cache


def _notify_ts_list(metadata: dict[str, Any]) -> None:
    """Insert or update an entry in the cached timestamps list after a disk write.

    Deduplicates by timestamp and maintains sorted order.
    """
    global _ts_list_cache
    entry = _meta_to_entry(metadata)
    ts = entry["timestamp"]
    with _ts_list_lock:
        if _ts_list_cache is None:
            _ts_list_cache = _load_ts_list_from_disk()
            return
        for i, e in enumerate(_ts_list_cache):
            if e["timestamp"] == ts:
                _ts_list_cache[i] = entry
                return
        _ts_list_cache.append(entry)
        _ts_list_cache.sort(key=lambda e: e["timestamp"] or "")


def invalidate_ts_list_cache() -> None:
    """Force the timestamps list to re-scan disk on next call."""
    global _ts_list_cache
    with _ts_list_lock:
        _ts_list_cache = None


# ── Eviction ──────────────────────────────────────────────────────────────────


def evict_timestamp(timestamp: str) -> bool:
    """Remove a single timestamp's tilt grid directory from disk."""
    stem = _ts_to_stem(timestamp)
    ts_dir = TILT_GRIDS_DIR / stem
    if ts_dir.exists():
        shutil.rmtree(ts_dir)
        return True
    return False


def evict_older_than(hours: float = 24.0, raw_hours: float | None = None) -> int:
    """Remove cached files older than `hours` (raw GRIB2 older than `raw_hours`).

    Raw files for all 33 levels are ~11 MB per frame, but are only needed for a
    short while (late-level rebuilds, composite carry-forward), so they can be
    given a shorter retention than the frame grids.
    """
    cutoff = time.time() - hours * 3600
    raw_cutoff = time.time() - (raw_hours if raw_hours is not None else hours) * 3600
    removed = 0

    # Raw cache: walk tilt subdirectories
    if RAW_DIR.exists():
        for path in RAW_DIR.rglob("*"):
            if path.is_file() and path.stat().st_mtime < raw_cutoff:
                path.unlink()
                removed += 1

    # Tilt grid cache: remove entire timestamp directories
    if TILT_GRIDS_DIR.exists():
        for ts_dir in list(TILT_GRIDS_DIR.iterdir()):
            if not ts_dir.is_dir():
                continue
            meta_path = ts_dir / "meta.json"
            check_path = meta_path if meta_path.exists() else ts_dir
            if check_path.stat().st_mtime < cutoff:
                shutil.rmtree(ts_dir)
                removed += 1

    if removed:
        logger.info("Evicted %d stale cache entries (>%.0fh old)", removed, hours)
    return removed


# ── Legacy migration ─────────────────────────────────────────────────────────


def migrate_legacy_cache() -> dict[str, int]:
    """Move files from old flat cache dirs into the per-tilt raw layout.

    Also removes stale legacy directories (decoded, composites).
    """
    stats = {"moved": 0, "deleted": 0, "errors": 0}

    # Migrate old flat raw cache
    if _LEGACY_RAW_DIR.exists():
        for path in list(_LEGACY_RAW_DIR.iterdir()):
            if not path.is_file():
                continue
            if "Composite" in path.name:
                path.unlink()
                stats["deleted"] += 1
                continue
            m = _TILT_RE.search(path.name)
            if not m:
                stats["errors"] += 1
                continue
            tilt = m.group(1)
            parts = path.name.split("_MRMS_", 1)
            short_name = "MRMS_" + parts[1] if len(parts) == 2 else path.name
            dest = RAW_DIR / tilt / short_name
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                shutil.move(str(path), str(dest))
                stats["moved"] += 1
            except OSError:
                logger.exception("Failed to move %s → %s", path, dest)
                stats["errors"] += 1
        try:
            if _LEGACY_RAW_DIR.exists() and not any(_LEGACY_RAW_DIR.iterdir()):
                _LEGACY_RAW_DIR.rmdir()
        except OSError:
            pass

    # Remove legacy decoded and composites directories
    for legacy in (_LEGACY_DECODED_DIR, _LEGACY_DECODED_DIR2, _LEGACY_COMPOSITES_DIR):
        if legacy.exists():
            shutil.rmtree(legacy, ignore_errors=True)
            logger.info("Removed legacy dir: %s", legacy)
            stats["deleted"] += 1

    if stats["moved"] or stats["deleted"]:
        logger.info(
            "Legacy migration: %d moved, %d deleted, %d errors",
            stats["moved"], stats["deleted"], stats["errors"],
        )
    return stats

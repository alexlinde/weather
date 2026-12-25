"""Frame discovery / completeness / revision logic (no S3, no real GRIB2)."""

from __future__ import annotations

from datetime import datetime, timezone

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import disk_cache, pipeline
from backend.pipeline import ALL_LEVELS, decide_frame_action, group_level_keys
from backend.tiles import TileCache


def _key(level: str, stamp: str) -> str:
    return (
        f"CONUS/MergedReflectivityQC_{level}/{stamp[:8]}/"
        f"MRMS_MergedReflectivityQC_{level}_{stamp}.grib2.gz"
    )


# ── group_level_keys ─────────────────────────────────────────────────────────


def test_split_stamps_cluster_into_one_frame():
    # NOAA really does this: one volume stamped …0634 (14 levels) and …0635 (19).
    keys = [_key(lvl, "20261208-230634") for lvl in ALL_LEVELS[:14]]
    keys += [_key(lvl, "20261208-230635") for lvl in ALL_LEVELS[14:]]
    keys += [_key(lvl, "20261208-230836") for lvl in ALL_LEVELS]
    groups = group_level_keys(keys)
    assert [g.stamp for g in groups] == ["20261208-230634", "20261208-230836"]
    assert len(groups[0].level_keys) == 33 and len(groups[1].level_keys) == 33
    assert groups[0].timestamp == "2026-12-08T23:06:34Z"


def test_frame_stamp_prefers_existing_then_0050_then_majority():
    keys = [_key("00.50", "20261208-231043")]
    keys += [_key(lvl, "20261208-231035") for lvl in ALL_LEVELS[1:]]
    # 00.50's stamp wins over the majority stamp…
    assert group_level_keys(keys)[0].stamp == "20261208-231043"
    # …but a frame already on disk keeps its id across rebuilds.
    assert group_level_keys(keys, {"20261208-231035"})[0].stamp == "20261208-231035"
    # Without 00.50, the most common stamp is used.
    no_ref = keys[1:] + [_key("00.75", "20261208-231043")]
    assert group_level_keys(no_ref)[0].stamp == "20261208-231035"


def test_unknown_products_are_ignored():
    keys = [_key("00.50", "20261208-230634"), _key("99.00", "20261208-230634"), "junk"]
    groups = group_level_keys(keys)
    assert len(groups) == 1 and list(groups[0].level_keys) == ["00.50"]


# ── decide_frame_action ──────────────────────────────────────────────────────


ALL_KEYS = {lvl: _key(lvl, "20261208-230836") for lvl in ALL_LEVELS}
SOME_KEYS = {lvl: ALL_KEYS[lvl] for lvl in ALL_LEVELS[:20]}


@pytest.mark.parametrize(
    "meta, avail, age, expected",
    [
        (None, ALL_KEYS, 60, "build"),          # complete → build immediately
        (None, SOME_KEYS, 60, "wait"),          # incomplete, inside window
        (None, SOME_KEYS, 241, "build"),        # timed out → build with what exists
        ({"level_keys": SOME_KEYS}, ALL_KEYS, 9999, "build"),   # legacy (no composite)
        ({"has_composite": True, "level_keys": SOME_KEYS}, SOME_KEYS, 300, "skip"),
        ({"has_composite": True, "level_keys": SOME_KEYS}, ALL_KEYS, 300, "rebuild"),
        # Undecodable keys don't cause a rebuild loop.
        ({"has_composite": True, "level_keys": SOME_KEYS,
          "level_failed": [ALL_KEYS[lvl] for lvl in ALL_LEVELS[20:]]}, ALL_KEYS, 300, "skip"),
    ],
)
def test_decide_frame_action(meta, avail, age, expected):
    assert decide_frame_action(meta, avail, age) == expected


# ── _sync_frames ordering ────────────────────────────────────────────────────


def test_sync_stops_at_first_waiting_frame(monkeypatch):
    now = datetime.now(timezone.utc)
    old = now.replace(microsecond=0)
    stamps = [
        (old.timestamp() - 600, ALL_LEVELS),        # complete
        (old.timestamp() - 120, ALL_LEVELS[:10]),   # incomplete, still in window
        (old.timestamp() - 1, ALL_LEVELS),          # complete but newer → must wait
    ]
    groups = []
    for t, levels in stamps:
        st = datetime.fromtimestamp(t, timezone.utc).strftime("%Y%m%d-%H%M%S")
        groups.append(pipeline.FrameGroup(stamp=st, level_keys={l: _key(l, st) for l in levels}))

    built = []
    monkeypatch.setattr(pipeline.disk_cache, "get_meta", lambda ts: None)
    monkeypatch.setattr(pipeline, "_published_entries", lambda: [])

    def fake_build(group, pool=None, offline=False, with_volume=True):
        built.append(group.timestamp)
        meta = {"level_keys": group.level_keys, "composite_sources": {}}
        return group.timestamp, {}, meta, sp.csr_matrix((1, 1))

    monkeypatch.setattr(pipeline, "_build_frame", fake_build)
    out = pipeline._sync_frames(groups, pool=None)
    assert out == built == [groups[0].timestamp]


# ── TileCache / disk cache / endpoints ───────────────────────────────────────


def test_tile_cache_drop_timestamp():
    c = TileCache(max_size=10)
    c.put(("A", 1, 4, 1, 1), b"a")
    c.put(("A", 2, 4, 1, 1), b"b")
    c.put(("B", 1, 4, 1, 1), b"c")
    assert c.drop_timestamp("A") == 2
    assert c.get(("B", 1, 4, 1, 1)) == b"c" and len(c) == 1


@pytest.fixture()
def tmp_frames(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    disk_cache.invalidate_ts_list_cache()
    yield tmp_path
    disk_cache.invalidate_ts_list_cache()


def test_frame_roundtrip_with_composite_and_revs(tmp_frames):
    ts = "2026-12-08T23:08:36Z"
    g = sp.csr_matrix(np.eye(4, dtype=np.float32) * 30)
    meta = {
        "north": 1, "south": 0, "east": 1, "west": 0, "rev": 111,
        "level_keys": {lvl: _key(lvl, "20261208-230836") for lvl in ALL_LEVELS[:31]},
        "total_levels": 33,
        "composite_sources": {
            ALL_LEVELS[31]: {"origin": "advected", "from": "x", "age_s": 120},
            ALL_LEVELS[32]: {"origin": "missing"},
        },
    }
    disk_cache.put_tilt_grids(ts, {"00.50": g, "01.00": g}, meta, composite=g * 2)

    assert sorted(disk_cache.list_available_tilts(ts)) == ["00.50", "01.00"]
    grids, m = disk_cache.get_tilt_grids(ts)
    assert sorted(grids) == ["00.50", "01.00"]  # composite isn't a display level
    assert disk_cache.get_composite(ts).sum() == pytest.approx(g.sum() * 2)

    [entry] = disk_cache.list_tilt_grid_timestamps()
    assert entry["has_composite"] and entry["rev"] == 111 and entry["motion_rev"] == 0
    assert entry["native_levels"] == 31 and entry["composite_levels"] == 32
    assert entry["total_levels"] == 33

    # Motion write bumps motion_rev; delete clears it.
    disk_cache.put_motion(ts, np.zeros((2, 2)), np.zeros((2, 2)), np.zeros((2, 2)), b"png")
    [entry] = disk_cache.list_tilt_grid_timestamps()
    assert entry["has_motion"] and entry["motion_rev"] > 0
    assert disk_cache.get_motion_algo(ts) is None  # unversioned (pre-versioning write)
    disk_cache.put_motion(ts, np.zeros((2, 2)), np.zeros((2, 2)), np.zeros((2, 2)), b"png",
                          algo_version=7)
    assert disk_cache.get_motion_algo(ts) == 7
    disk_cache.delete_motion(ts)
    [entry] = disk_cache.list_tilt_grid_timestamps()
    assert not entry["has_motion"] and entry["motion_rev"] == 0
    assert disk_cache.get_motion_algo(ts) is None

    # A rebuild with fewer display levels removes the stale level file.
    disk_cache.put_tilt_grids(ts, {"00.50": g}, {**meta, "rev": 222}, composite=g)
    assert disk_cache.list_available_tilts(ts) == ["00.50"]
    assert disk_cache.list_tilt_grid_timestamps()[0]["rev"] == 222


def test_motion_from_older_algorithm_is_recomputed_once(tmp_frames, monkeypatch):
    from backend import motion

    stamps = ["2026-12-08T23:06:34Z", "2026-12-08T23:08:36Z", "2026-12-08T23:10:35Z"]
    comp = sp.csr_matrix(np.full((300, 300), 30.0, dtype=np.float32))
    for i, ts in enumerate(stamps):
        disk_cache.put_tilt_grids(ts, {"00.50": comp}, {"timestamp": ts, "rev": i + 1},
                                  composite=comp)
    entries = {ts: {"composite": comp} for ts in stamps}
    monkeypatch.setattr(pipeline.tilt_cache, "get", lambda ts: entries.get(ts))
    monkeypatch.setattr(pipeline, "_published_entries",
                        lambda: [{"timestamp": ts} for ts in stamps])
    calls = []
    real = motion.compute_motion_field
    monkeypatch.setattr(motion, "compute_motion_field",
                        lambda a, b: calls.append(1) or real(a, b))

    z = np.zeros((2, 2), dtype=np.float32)
    disk_cache.put_motion(stamps[0], z, z, z, b"old")  # deployed before versioning
    disk_cache.put_motion(stamps[1], z, z, z, b"cur", algo_version=motion.MOTION_ALGO_VERSION)
    old_rev = disk_cache.get_meta(stamps[0])["motion_rev"]
    cur_rev = disk_cache.get_meta(stamps[1])["motion_rev"]

    assert pipeline.compute_all_motion() == 1 and len(calls) == 1
    assert disk_cache.get_motion_algo(stamps[0]) == motion.MOTION_ALGO_VERSION
    assert disk_cache.get_meta(stamps[0])["motion_rev"] > old_rev  # clients refetch
    assert disk_cache.get_meta(stamps[1])["motion_rev"] == cur_rev  # current: untouched
    assert disk_cache.get_motion_png(stamps[0]) != b"old"
    # Only once: a second pass finds everything current.
    assert pipeline.compute_all_motion() == 0 and len(calls) == 1


def _client_with_entry(monkeypatch, entry):
    from backend import main
    from backend.cache import tilt_cache

    monkeypatch.setattr(tilt_cache, "get", lambda ts, **kw: entry)
    return TestClient(main.app)


def _conus_entry(composite):
    meta = {
        "north": 55.0, "south": 20.0, "west": -130.0, "east": -60.0,
        "Di": 0.1, "Dj": 0.1, "Ni": 700, "Nj": 350, "rev": 5,
    }
    grid = sp.csr_matrix(np.full((350, 700), 30.0, dtype=np.float32))
    return {"grids": {"00.50": grid}, "meta": meta, "composite": grid if composite else None}


def test_composite_raw_endpoint(monkeypatch):
    c = _client_with_entry(monkeypatch, _conus_entry(True))
    r = c.get("/api/radar/composite-raw/2026-12-08T23:08:36Z/4/3/6.bin?v=5")
    assert r.status_code == 200
    assert len(r.content) == 256 * 256 and any(r.content)
    assert r.headers["cache-control"] == "public, max-age=3600, immutable"
    assert r.headers["content-type"] == "application/octet-stream"
    assert c.get("/api/radar/composite-raw/x/2/0/0.bin").status_code == 400


def test_composite_raw_never_serves_legacy_frames(monkeypatch):
    c = _client_with_entry(monkeypatch, _conus_entry(False))
    assert c.get("/api/radar/composite-raw/x/4/3/6.bin").status_code == 404
    # atlas-raw (3D) still works for the same frame
    r = c.get("/api/radar/atlas-raw/x/4/3/6.bin")
    assert r.status_code == 200 and len(r.content) == 256 * 2048


def test_png_atlas_endpoint_removed(monkeypatch):
    c = _client_with_entry(monkeypatch, _conus_entry(True))
    assert c.get("/api/radar/atlas/x/4/3/6.png").status_code == 404

"""33-level volume store (chunked file) and the cross-section endpoint."""

import gzip
import math
from pathlib import Path

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import disk_cache, pipeline, volume
from backend.pipeline import ALL_LEVELS, FrameGroup
from backend.products import encode_dbz

FIXTURE = Path(__file__).parent / "fixtures" / "MRMS_MergedReflectivityQC_00.50_20261208-174041.grib2.gz"
TS = "2026-12-08T22:48:42Z"
# 250 × 330 cells: not a multiple of CHUNK, so edge chunks are padded.
META = {"north": 45.0, "south": 42.51, "west": -100.0, "east": -96.71,
        "Di": 0.01, "Dj": 0.01, "Nj": 250, "Ni": 330, "rev": 5}


def _grid(seed: int) -> np.ndarray:
    """No coverage in the west, no echo in the middle, echo in the east."""
    rng = np.random.default_rng(seed)
    g = np.full((250, 330), -99.0, dtype=np.float32)
    g[:, :120] = -999.0
    g[:, 210:] = rng.uniform(-29, 70, (250, 120)).round(1)
    return g


@pytest.fixture()
def frames(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    disk_cache.invalidate_ts_list_cache()
    yield tmp_path
    disk_cache.invalidate_ts_list_cache()


def _put(ts=TS, levels=("00.50", "05.00", "10.00"), **kw):
    comp = sp.csr_matrix(np.full((250, 330), 30.0, dtype=np.float32))
    vol = {lvl: volume.encode_level(_grid(i)) for i, lvl in enumerate(levels)} if levels else None
    return disk_cache.put_tilt_grids(ts, {"00.50": comp}, {**META, "timestamp": ts, **kw},
                                     composite=comp, volume=vol)


# ── Encoding ─────────────────────────────────────────────────────────────────


def test_encoding_separates_no_echo_from_no_coverage():
    g = np.array([[-999.0, -99.0, np.nan, -30.0, -29.5, 0.0, 42.5, 99.0, 200.0]], dtype=np.float32)
    assert volume.encode_values(g).tolist() == [[1, 0, 1, 2, 2, 60, 145, 255, 255]]


def test_echo_bytes_match_the_tiles():
    g = np.arange(-28.9, 95, 0.1, dtype=np.float32)[None]
    g = g[:, np.abs(g[0]) > 0.01]  # the sparse grids can't hold exactly 0 dBZ
    assert np.array_equal(volume.encode_values(g), encode_dbz(g))


def test_encode_does_not_modify_the_grid():
    g = _grid(1)
    before = g.copy()
    volume.encode_level(g)
    assert np.array_equal(g, before)


# ── File round trip ──────────────────────────────────────────────────────────


def test_every_cell_survives_the_round_trip(tmp_path):
    grids = {"10.00": _grid(1), "00.50": _grid(2), "05.00": np.full((250, 330), -99.0, np.float32)}
    path = tmp_path / "v.bin"
    volume.write_volume(path, {k: volume.encode_level(g) for k, g in grids.items()}, META)
    jj, ii = np.mgrid[:250, :330]
    lats, lons = 45.0 - jj.ravel() * 0.01, -100.0 + ii.ravel() * 0.01
    with volume.VolumeReader(path) as v:
        assert v.levels == ["00.50", "05.00", "10.00"] and v.heights_m == [500, 5000, 10000]
        out = v.sample(lats, lons)
    for k, name in enumerate(["00.50", "05.00", "10.00"]):
        assert np.array_equal(out[k].reshape(250, 330), volume.encode_values(grids[name]))
    assert list(tmp_path.iterdir()) == [path]  # no temp file left


def test_points_off_the_grid_have_no_coverage(tmp_path):
    path = tmp_path / "v.bin"
    volume.write_volume(path, {"00.50": volume.encode_level(np.full((250, 330), 30.0))}, META)
    with volume.VolumeReader(path) as v:
        out = v.sample(np.array([45.02, 44.0, 44.0, 44.0, 42.4]), np.array([-99, -99, -100.02, -96.70, -99]))
    assert out.tolist() == [[1, 120, 1, 1, 1]]


def test_damaged_files_are_rejected(tmp_path):
    path = tmp_path / "v.bin"
    volume.write_volume(path, {"00.50": volume.encode_level(_grid(1))}, META)
    data = path.read_bytes()
    for bad in (data[:-10], b"x" * len(data)):
        path.write_bytes(bad)
        with pytest.raises(ValueError):
            volume.VolumeReader(path)


@pytest.mark.skipif(not FIXTURE.exists(), reason="run scripts/test_fetch.py")
def test_real_level_matches_its_grib(tmp_path):
    from backend.grib2.decoder import decode_grib2

    meta, grid = decode_grib2(gzip.decompress(FIXTURE.read_bytes()))
    path = tmp_path / "v.bin"
    volume.write_volume(path, {"00.50": volume.encode_level(grid)}, meta)
    rng = np.random.default_rng(0)
    jj, ii = np.nonzero(grid > 5)
    pick = rng.choice(jj.size, 500)
    rows = np.concatenate([jj[pick], rng.integers(0, 3500, 500)])
    cols = np.concatenate([ii[pick], rng.integers(0, 7000, 500)])
    with volume.VolumeReader(path) as v:
        out = v.sample(meta["north"] - rows * meta["Dj"], meta["west"] + cols * meta["Di"])[0]
    raw = grid[rows, cols]
    assert np.array_equal(out == volume.NO_COVERAGE, raw == -999)
    assert np.array_equal(out == volume.NO_ECHO, raw == -99)
    echo = raw > -30
    assert echo.sum() >= 500 and np.abs(out[echo] / 2.0 - 30 - raw[echo]).max() <= 0.2501


# ── Line ─────────────────────────────────────────────────────────────────────


def _haversine(lat1, lon1, lat2, lon2):
    p1, p2 = np.radians(lat1), np.radians(lat2)
    a = np.sin((p2 - p1) / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(np.radians(lon2 - lon1) / 2) ** 2
    return 2 * volume.EARTH_RADIUS_KM * np.arcsin(np.sqrt(a))


@pytest.mark.parametrize("b", [(41.5, -97.0), (40.0, -97.0), (42.0, -100.0), (38.3, -101.0), (40.0000001, -99.0)])
def test_line_is_straight_on_the_map_and_even_in_distance(b):
    a = (40.0, -100.0)
    lats, lons, length = volume.section_line(*a, *b)
    assert (lats[0], lons[0]) == a and (lats[-1], lons[-1]) == pytest.approx(b)
    steps = _haversine(lats[:-1], lons[:-1], lats[1:], lons[1:])
    assert steps.max() <= volume.SAMPLE_KM * 1.001
    assert steps.max() - steps.min() < 1e-3 * steps.mean()
    assert length == pytest.approx(steps.sum(), rel=1e-4)
    # Collinear in Mercator.
    x, y = np.radians(lons - a[1]), volume._merc(lats) - volume._merc(a[0])
    assert np.abs(x * y[-1] - y * x[-1]).max() < 1e-9


def test_equal_ends_are_one_point():
    lats, lons, length = volume.section_line(40, -100, 40, -100)
    assert (lats.tolist(), lons.tolist(), length) == ([40], [-100], 0)


# ── Frame storage ────────────────────────────────────────────────────────────


def test_frame_volume_is_listed_and_a_rebuild_without_one_removes_it(frames):
    assert _put()["has_volume"] and disk_cache.volume_path(TS)
    assert disk_cache.list_tilt_grid_timestamps()[0]["has_volume"] is True
    assert disk_cache.list_available_tilts(TS) == ["00.50"]
    _put(levels=None, rev=6)
    assert disk_cache.volume_path(TS) is None
    assert disk_cache.list_tilt_grid_timestamps()[0]["has_volume"] is False


def test_a_failed_volume_write_keeps_the_frame(frames, monkeypatch):
    def fail(*a):
        raise OSError("disk full")

    monkeypatch.setattr(volume, "write_volume", fail)
    assert _put()["has_volume"] is False
    [entry] = disk_cache.list_tilt_grid_timestamps()
    assert entry["has_composite"] and not entry["has_volume"]


def test_prune_keeps_the_newest_volumes(frames):
    stamps = [f"2026-12-08T22:{m:02d}:00Z" for m in range(5)]
    for ts in stamps:
        _put(ts)
    assert disk_cache.prune_volumes(2) == 3
    assert [disk_cache.volume_path(ts) is not None for ts in stamps] == [False] * 3 + [True] * 2
    assert len(disk_cache.list_tilt_grid_timestamps()) == 5  # the frames stay
    assert disk_cache.prune_volumes(2) == 0


def _build(monkeypatch, levels, **kw):
    """Run the real frame builder on synthetic levels."""
    monkeypatch.setattr(pipeline, "fetch_raw", lambda key, **k: gzip.compress(key.encode()))
    monkeypatch.setattr(pipeline, "decode_grib2", lambda raw: (
        {k: v for k, v in META.items() if k != "rev"}, _grid(ALL_LEVELS.index(raw.decode()))))
    monkeypatch.setattr(pipeline, "TILT_LEVELS", ["00.50"])
    group = FrameGroup("20261208-224842", {lvl: lvl for lvl in levels})
    return pipeline._build_frame(group, **kw)


def test_build_stores_every_published_level_and_leaves_the_grids_masked(frames, monkeypatch):
    levels = ALL_LEVELS[:20]
    _, display, meta, composite = _build(monkeypatch, levels)
    with volume.VolumeReader(disk_cache.volume_path(TS)) as v:
        assert v.levels == levels
        out = v.sample(np.array([44.0, 44.0]), np.array([-99.5, -98.5]))
    assert (out[:, 0] == volume.NO_COVERAGE).all() and (out[:, 1] == volume.NO_ECHO).all()
    want = np.where(_grid(0) < -30, 0, _grid(0))
    assert np.array_equal(display["00.50"].toarray(), want)
    assert np.isfinite(composite.data).all() and composite.data.min() >= -30


def test_build_survives_an_encoder_failure(frames, monkeypatch):
    def fail(grid):
        raise RuntimeError("boom")

    monkeypatch.setattr(volume, "encode_level", fail)
    _, _, meta, composite = _build(monkeypatch, ALL_LEVELS)
    assert composite.nnz and len(meta["level_keys"]) == 33
    assert disk_cache.volume_path(TS) is None


def test_long_seeds_build_volumes_for_the_newest_frames_only(monkeypatch):
    asked = []

    def fake_build(group, pool=None, offline=False, with_volume=True):
        asked.append(with_volume)

    monkeypatch.setattr(pipeline.disk_cache, "get_meta", lambda ts: None)
    monkeypatch.setattr(pipeline, "_published_entries", lambda: [])
    monkeypatch.setattr(pipeline, "_build_frame", fake_build)
    n = pipeline.VOLUME_KEEP_FRAMES
    pipeline._sync_frames([
        FrameGroup(f"20261208-{i // 60:02d}{i % 60:02d}00", dict.fromkeys(ALL_LEVELS, "k"))
        for i in range(n + 3)
    ], pool=None)
    assert asked == [False] * 3 + [True] * n


# ── Endpoint ─────────────────────────────────────────────────────────────────


@pytest.fixture()
def client(frames):
    from backend import main

    return TestClient(main.app)


def _url(lat1=44.0, lon1=-99.5, lat2=44.0, lon2=-97.0, ts=TS):
    return f"/api/radar/cross-section/{ts}.bin?lat1={lat1}&lon1={lon1}&lat2={lat2}&lon2={lon2}&v=5"


def test_cross_section_endpoint(client):
    _put()
    r = client.get(_url())
    assert r.status_code == 200
    w, h = int(r.headers["x-width"]), int(r.headers["x-height"])
    data = np.frombuffer(r.content, np.uint8).reshape(h, w)
    length = float(r.headers["x-length-km"])
    assert h == 3 and r.headers["x-heights-m"] == "500,5000,10000"
    assert length == pytest.approx(2.5 * math.cos(math.radians(44)) * 111.195, rel=1e-3)
    assert w == math.ceil(length / 0.5) + 1
    assert r.headers["cache-control"] == "public, max-age=3600, immutable"
    # West to east: blind, then quiet, then echo.
    assert (data[:, 0] == 1).all() and (data[:, w // 2] == 0).all() and (data[:, -1] >= 2).all()
    # The browser client can read the headers cross-origin.
    exposed = client.get(_url(), headers={"Origin": "http://localhost:8081"}).headers["access-control-expose-headers"]
    assert "X-Heights-M" in exposed and "X-Length-Km" in exposed


def test_cross_section_vertical_profile(client):
    _put()
    r = client.get(_url(lon2=-99.5))
    assert (r.status_code, r.headers["x-width"], r.content) == (200, "1", b"\1\1\1")


def test_cross_section_errors(client):
    _put()
    assert client.get(_url(lat2=30.0)).status_code == 400         # too long
    assert client.get(_url(lat2=95.0)).status_code == 422
    assert client.get(_url(lat2="nan")).status_code == 422
    assert client.get(_url(ts="2026-12-08T00:00:00Z")).status_code == 404
    assert client.get(_url(ts="..")).status_code == 404
    _put(levels=None)
    assert client.get(_url()).status_code == 404                  # frame without a volume

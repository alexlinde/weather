"""What radar can't see above a point, and the freezing level."""

from datetime import datetime, timedelta, timezone

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import coverage, disk_cache, freezing, main, nowcast, terrain, volume

TS = "2026-12-08T17:40:41Z"
META = {"north": 44.995, "west": -99.995, "Di": 0.01, "Dj": 0.01}
REFRESH = freezing._refresh  # before the autouse fixture turns it off


def _level(value: float | None, valid: datetime | None = None) -> freezing.FreezingLevel:
    grid = np.full((50, 66), -1 if value is None else value, dtype=np.int16)
    return freezing.FreezingLevel(valid or datetime.now(timezone.utc), grid, 44.995, -99.995, 0.05)


@pytest.fixture()
def frames(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(terrain, "heights_m", lambda lats, lons: np.full(len(lats), 1800.0))
    monkeypatch.setattr(freezing, "latest", lambda wait=False: _level(2000))
    disk_cache.invalidate_ts_list_cache()
    coverage._lowest_m.cache_clear()
    yield
    disk_cache.invalidate_ts_list_cache()
    coverage._lowest_m.cache_clear()


def _put(ts=TS):
    """West half: covered from 2.75 km up (no echo, then echo); east half: not covered at all."""
    comp = sp.csr_matrix(np.full((250, 330), 30.0, dtype=np.float32))
    levels = {}
    for name, value in (("02.00", -999.0), ("02.75", -99.0), ("05.00", 30.0)):
        g = np.full((250, 330), -999.0, dtype=np.float32)
        g[:, :165] = value
        levels[name] = volume.encode_level(g)
    disk_cache.put_tilt_grids(ts, {"00.50": comp}, {**META, "timestamp": ts}, composite=comp, volume=levels)


def test_coverage_endpoint(frames):
    _put()
    c = TestClient(main.app)
    r = c.get("/api/radar/coverage", params={"lat": 44.0, "lon": -99.5})
    assert r.status_code == 200
    assert r.json() == {"ground_m": 1800, "lowest_m": 2750, "gap_m": 950, "freezing_m": 2000, "may_miss_precip": True}
    r = c.get("/api/radar/coverage", params={"lat": 44.0, "lon": -97.0})
    assert r.json() == {"ground_m": 1800, "lowest_m": None, "gap_m": None, "freezing_m": 2000, "may_miss_precip": True}


def test_no_frame_with_all_levels(frames):
    c = TestClient(main.app)
    assert c.get("/api/radar/coverage", params={"lat": 44.0, "lon": -99.5}).status_code == 503


@pytest.mark.parametrize("lowest, gap, freezing_m, expected", [
    (2750, 950, 2000, True),    # Truckee in winter: radar sees only air below freezing
    (2750, 950, 4400, False),   # the same place in summer
    (2750, 950, None, False),   # freezing level unknown
    (800, 300, 200, False),     # low beam, however cold
    (4000, 2200, 4400, True),   # very deep gap in any season
    (None, None, 4400, True),   # no radar at all
])
def test_may_miss_precip(lowest, gap, freezing_m, expected):
    assert coverage.may_miss_precip(lowest, gap, freezing_m) is expected


def test_nowcast_survives_a_coverage_failure(monkeypatch):
    monkeypatch.setattr(nowcast, "coverage_at", lambda lat, lon: 1 / 0)
    assert nowcast._coverage(44.0, -99.5) is None


# ── Freezing level ───────────────────────────────────────────────────────────


def test_heights_off_the_grid_or_unknown_are_nan():
    h = _level(2032).heights_m([44.0, 60.0], [-99.0, -99.0])
    assert h[0] == 2032 and np.isnan(h[1])
    assert np.isnan(_level(None).heights_m([44.0], [-99.0])[0])


def test_endpoint_matches_the_slice_columns(monkeypatch):
    c = TestClient(main.app)
    line = dict(lat1=44.0, lon1=-99.5, lat2=44.0, lon2=-95.0)  # runs off this small grid
    monkeypatch.setattr(freezing, "latest", lambda wait=False: None)
    assert c.get("/api/radar/freezing-level", params={**line, "lon2": -97.5}).status_code == 503
    monkeypatch.setattr(freezing, "latest", lambda wait=False: _level(2032, datetime(2026, 12, 25, 22, tzinfo=timezone.utc)))
    line["lon2"] = -96.0
    body = c.get("/api/radar/freezing-level", params=line).json()
    lats, _, _ = volume.section_line(*line.values())
    assert body["valid"] == "2026-12-25T22:00:00Z" and len(body["heights_m"]) == len(lats)
    assert body["heights_m"][0] == 2032 and body["heights_m"][-1] is None


@pytest.fixture()
def loader(monkeypatch):
    """The real refresh, with a fake bucket."""
    bucket = {"keys": ["CONUS/x/a"], "loads": []}
    monkeypatch.delenv("DEV_MODE", raising=False)
    monkeypatch.setattr(freezing, "_refresh", REFRESH)
    monkeypatch.setattr("backend.mrms.list_latest_files", lambda product, count: bucket["keys"][-1:])

    def load(key, offline):
        bucket["loads"].append(key)
        if key.endswith("bad"):
            raise ValueError("broken file")
        return _level(1000, bucket.get("valid"))

    monkeypatch.setattr(freezing, "_load", load)
    freezing.clear_cache()
    yield bucket
    freezing.clear_cache()


def _due():
    freezing._state["checked"] = float("-inf")


def test_loads_once_and_keeps_the_grid_when_a_newer_file_is_broken(loader):
    first = freezing.latest(wait=True)
    assert first is not None and freezing.latest(wait=True) is first and loader["loads"] == ["CONUS/x/a"]
    loader["keys"].append("CONUS/x/bad")
    _due()
    freezing._refresh()
    assert loader["loads"] == ["CONUS/x/a", "CONUS/x/bad"] and freezing.latest() is first


def test_an_old_analysis_is_not_shown(loader):
    loader["valid"] = datetime.now(timezone.utc) - timedelta(hours=7)
    assert freezing.latest(wait=True) is None

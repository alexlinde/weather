"""Suggested slice lines: what is offered, what never is, geometry, the endpoint."""

import math

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import disk_cache, freezing, main, nowcast, terrain, volume
from backend.ai import candidates as C
from backend.cache import tilt_cache
from backend.pipeline import ALL_LEVELS

TS = "2026-12-08T22:48:42Z"
NJ, NI = 400, 500  # 40.01..44 N, 100..95.01 W
META = {"north": 44.0, "south": 40.01, "west": -100.0, "east": -95.01, "Di": 0.01, "Dj": 0.01, "rev": 5}
VIEW = dict(west=-99.5, south=40.5, east=-95.5, north=43.5)


def flat(lats, lons):
    return np.full(np.shape(lats), 300.0)


def ridge(lats, lons):
    """A north-south crest at 98 W, 1,500 m above the plain."""
    return 300 + 1500 * np.exp(-((np.asarray(lons, float) + 98) / 0.2) ** 2)


@pytest.fixture()
def world(tmp_path, monkeypatch):
    """put(*echoes) writes the frame; an echo is (lat, lon, dBZ, lowest m, highest m, radius or (lat, lon) radii in km)."""
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(terrain, "heights_m", flat)
    monkeypatch.setattr(freezing, "latest", lambda wait=False: None)
    monkeypatch.setattr(nowcast, "_ready", None)
    monkeypatch.setattr(nowcast, "_model_cache", {})

    def clear():
        disk_cache.invalidate_ts_list_cache()
        tilt_cache.clear()
        C.clear_cache()

    lats, lons = np.meshgrid(44.0 - np.arange(NJ) * 0.01, -100.0 + np.arange(NI) * 0.01, indexing="ij")

    def put(*echoes, with_volume=True):
        clear()
        grids = {name: np.full((NJ, NI), -99.0, np.float32) for name in ALL_LEVELS}
        for lat, lon, dbz, low, high, radius in echoes:
            ry, rx = radius if isinstance(radius, tuple) else (radius, radius)
            d = np.hypot((lats - lat) * 111.2 / ry, (lons - lon) * 111.2 * math.cos(math.radians(lat)) / rx)
            for name, g in grids.items():
                if low <= float(name) * 1000 <= high:
                    g[d <= 1] = np.maximum(g[d <= 1], (dbz - 8 * d[d <= 1]).round(1))
        comp = np.maximum.reduce(list(grids.values()))
        comp = sp.csr_matrix(np.where(comp < -30, 0, comp))
        vol = {k: volume.encode_level(g) for k, g in grids.items()} if with_volume else None
        disk_cache.put_tilt_grids(TS, {"00.50": comp}, {**META, "timestamp": TS}, composite=comp, volume=vol)

    yield put
    clear()


def ask(status=200, **params):
    r = TestClient(main.app).get("/api/radar/slices/suggest", params={"timestamp": TS, **VIEW, **params})
    assert r.status_code == status, r.text
    return r.json()["suggestions"] if status == 200 else r


def through(s: dict, lat: float, lon: float) -> float:
    return C._distance_km(C.Line(s["lat1"], s["lon1"], s["lat2"], s["lon2"], 0), lat, lon)


def bearing(s: dict) -> float:
    east, north = C._offset_km(s["lat1"], s["lon1"], s["lat2"], s["lon2"])
    return math.degrees(math.atan2(east, north)) % 180


STORM = (42.5, -98.5, 58, 500, 11000, 8)
SECOND = (41.2, -96.5, 48, 500, 8000, 8)


def test_the_strongest_storm_is_the_core(world):
    world(STORM, SECOND)
    a, b = ask()
    assert (a["kind"], a["id"], b["kind"], b["id"]) == ("core", "core", "across", "across")
    assert through(a, *STORM[:2]) < 1 and through(b, *SECOND[:2]) < 1
    assert a["max_dbz"] >= 57 and a["top18_m"] == 11000 and a["score"] > b["score"]
    for s in (a, b):
        lats, lons, km = volume.section_line(s["lat1"], s["lon1"], s["lat2"], s["lon2"])
        assert s["lon1"] < s["lon2"] and s["length_km"] == pytest.approx(km, abs=0.1) and 30 <= km <= 150


def test_a_quiet_plain_offers_nothing(world):
    world()
    assert ask(lat=42, lon=-98) == []


def test_terrain_line_on_a_quiet_day(world, monkeypatch):
    world()
    monkeypatch.setattr(terrain, "heights_m", ridge)
    [s] = ask(lat=42, lon=-97.9)
    assert s["kind"] == "place_terrain" and through(s, 42, -97.9) < 0.5 and bearing(s) == pytest.approx(90, abs=2)
    assert s["max_dbz"] is None and s["top18_m"] is None and s["length_km"] == pytest.approx(100, abs=1)
    assert ask(lat=42, lon=-96) == []      # flat within 50 km
    assert ask(lat=39.5, lon=-98) == []    # place outside the view
    assert ask() == []


def test_terrain_returns_and_clutter_are_never_offered(world, monkeypatch):
    monkeypatch.setattr(terrain, "heights_m", ridge)
    summit = (42.0, -98.0, 48, 2000, 2250, 2)
    world(summit, (41.0, -97.0, 45.5, 500, 500, 2), (43.0, -96.5, 60, 500, 1000, 6))
    assert ask() == []
    [s] = ask(lat=42, lon=-98)  # the terrain line runs through the return and doesn't call it echo
    assert s["kind"] == "place_terrain" and s["max_dbz"] is None and s["top18_m"] is None


def test_a_hilltop_inside_real_snow_is_not_a_storm(world):
    world((42, -98, 28, 500, 4000, 60), (42.2, -98.1, 50, 500, 1000, 3))
    assert {s["kind"] for s in ask()} == {"band"}


def test_band_is_crossed_the_short_way(world):
    world((42, -97.5, 28, 500, 4000, (25, 120)))
    [s] = ask()
    assert s["kind"] == "band" and bearing(s) in (pytest.approx(0, abs=2), pytest.approx(180, abs=2))
    assert s["length_km"] == pytest.approx(80, abs=12)
    world((42, -97.5, 28, 500, 4000, 4))  # 50 km²
    assert ask() == []


def test_lines_follow_the_motion_and_a_place_gets_its_own(world, monkeypatch):
    # Toward the east-northeast; 63.4 is rounded to 60.
    model = nowcast.MotionModel.uniform(-0.5, 1.0 / math.cos(math.radians(42)))
    monkeypatch.setattr(nowcast, "_model_cache", {"frame": model})
    world(STORM, (41.5, -97.5, 25, 500, 5000, 40))
    found = {s["kind"]: s for s in ask(lat=41.5, lon=-97.4)}
    assert set(found) == {"core", "place_flow"}  # the band's line would be the same as the place's
    assert bearing(found["core"]) == pytest.approx(60, abs=2)
    assert bearing(found["place_flow"]) == pytest.approx(60, abs=2)
    assert through(found["place_flow"], 41.5, -97.4) < 0.5


def test_one_line_per_storm(world):
    peaks = [(42.0, -98.0, 60, 500, 11000, 8), (42.05, -97.95, 57, 500, 11000, 8), (41.95, -98.05, 56, 500, 11000, 8)]
    world(*peaks)
    assert [s["kind"] for s in ask()] == ["core"]


def test_lines_stay_in_the_view_when_it_is_large_enough(world):
    world(STORM)
    view = dict(west=-98.8, south=42.2, east=-98.2, north=42.8)
    [s] = ask(**view)
    assert all(view["south"] - 0.01 <= s[k] <= view["north"] + 0.01 for k in ("lat1", "lat2"))
    assert all(view["west"] - 0.01 <= s[k] <= view["east"] + 0.01 for k in ("lon1", "lon2"))
    [s] = ask(west=-98.55, south=42.45, east=-98.45, north=42.55)  # 8 km across
    assert 30 <= s["length_km"] <= 31


def test_a_wide_view_is_searched_around_the_place(world):
    world(STORM, SECOND)
    wide = dict(west=-125, south=25, east=-66, north=50)
    assert len(ask(**wide)) == 2  # the grid is about 400 km wide, so both are in it
    half = C.Box(-125, 25, -66, 50).limited((41.0, -100.0))
    assert half.contains(41, -100) and (half.north - half.south) * 111.2 == pytest.approx(400, rel=0.01)
    edge = C.Box(-125, 25, -66, 50).limited((25.5, -124.9))
    assert edge.south == 25 and edge.west == -125


def test_fitted_lines_keep_their_promises():
    rng = np.random.default_rng(0)
    grid = C.Box(-100, 40, -95, 44)
    none = 0
    for _ in range(3000):
        lat, lon = rng.uniform(40.02, 43.98), rng.uniform(-99.98, -95.02)
        w, h = rng.uniform(0.01, 2, 2)
        box = C.Box(lon - w * rng.random(), lat - h * rng.random(), lon + w * rng.random(), lat + h * rng.random()).clip(grid)
        line = C.fit_line(lat, lon, int(rng.integers(0, 12)) * 15, *rng.uniform(15, 75, 2), box, grid)
        if line is None:
            none += 1
            continue
        _, _, km = volume.section_line(line.lat1, line.lon1, line.lat2, line.lon2)
        assert 29.9 <= km <= 151 and C._distance_km(line, lat, lon) < 0.6
        assert grid.contains(line.lat1, line.lon1) and grid.contains(line.lat2, line.lon2)
    assert none < 200  # only across a corner of the grid


def test_the_deadline_returns_what_there_is(world, monkeypatch):
    world(STORM, SECOND)
    monkeypatch.setattr(C, "DEADLINE_S", 0.0)
    assert [s["kind"] for s in ask()] == ["core"]
    # Rejected echo counts too: a view full of clutter can't run on.
    world((43, -99, 60, 500, 1000, 6), (41, -99, 58, 500, 1000, 6), (42, -97, 50, 500, 9000, 8))
    looked_at = []
    monkeypatch.setattr(C, "is_deep", lambda blocks, echo, *a: looked_at.append(echo) or False)
    assert ask() == [] and len(looked_at) == 1


def test_cached_per_frame_and_view(world, monkeypatch):
    world(STORM)
    first = ask()
    monkeypatch.setattr(C, "suggest", lambda *a: 1 / 0)
    assert ask(west=-99.501) == first  # the same to 0.01°


def test_never_starts_a_motion_build(world, monkeypatch):
    monkeypatch.setattr(nowcast, "_latest_inputs", lambda: 1 / 0)
    world(STORM)
    assert ask(lat=42, lon=-98)


def test_requests_it_refuses(world):
    world(STORM)
    r = TestClient(main.app).get("/api/radar/slices/suggest", params={"timestamp": TS, **VIEW})
    assert r.json()["timestamp"] == TS and r.headers["cache-control"] == "public, max-age=600"
    ask(400, west=-95, east=-99)
    ask(400, lat=42)
    ask(422, north=95)
    ask(422, west="nan")
    ask(404, timestamp="2026-12-08T00:00:00Z")
    ask(404, timestamp="..")
    assert ask(west=-140, south=30, east=-135, north=35) == []  # off the grid
    world(STORM, with_volume=False)
    ask(404)

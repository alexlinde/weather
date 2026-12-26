"""Nowcast: trajectories, neighbourhood stats, precip type, summary wording, endpoint.

Synthetic sparse composites on the real 0.01° CONUS grid and synthetic motion
fields; no network, no disk.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import nowcast as N

H, W = 3500, 7000
GEOM = N.GridGeom(north=54.995, west=-129.995, nrows=H, ncols=W)
# A point in Kansas, well inside the grid.
LAT, LON = 38.5, -98.0
ROW, COL = GEOM.to_rc(LAT, LON)


def _grid(cells: dict[tuple[int, int], float]) -> sp.csr_matrix:
    rows = [r for r, _ in cells]
    cols = [c for _, c in cells]
    return sp.csr_matrix((list(cells.values()), (rows, cols)), shape=(H, W), dtype=np.float32)


def _blob(row: float, col: float, radius_px: float, dbz: float) -> dict[tuple[int, int], float]:
    out = {}
    for r in range(int(row - radius_px) - 1, int(row + radius_px) + 2):
        for c in range(int(col - radius_px) - 1, int(col + radius_px) + 2):
            if (r - row) ** 2 + (c - col) ** 2 <= radius_px ** 2:
                out[(r, c)] = dbz
    return out


def _uniform_field(east_deg_per_min: float, north_deg_per_min: float, interval_min: float = 20.0):
    shape = (26, 53)
    return N.MotionField(
        u=np.full(shape, east_deg_per_min * interval_min, np.float32),
        v=np.full(shape, north_deg_per_min * interval_min, np.float32),
        confidence=np.full(shape, 0.9, np.float32),
        interval_s=interval_min * 60,
    )


def _first_wet(fc: N.Forecast) -> int | None:
    return next((s.minutes for s in fc.steps if s.intensity != "none"), None)


# ── Motion model ─────────────────────────────────────────────────────────────


def test_motion_model_converts_by_interval():
    # 0.2° east over 20 min = 0.01°/min = 1 px/min; 0.1° north over 10 min = 1 row/min north.
    m = N.MotionModel.from_fields([_uniform_field(0.01, 0.0, 20.0), _uniform_field(0.0, 0.0, 10.0)])
    dr, dc = m.velocity(np.array([ROW]), np.array([COL]))
    assert dc[0] == pytest.approx(0.5, abs=1e-4)  # mean of 1 and 0 (equal confidence)
    assert dr[0] == pytest.approx(0.0, abs=1e-6)
    m2 = N.MotionModel.from_fields([_uniform_field(0.0, 0.01, 10.0)])
    dr2, _ = m2.velocity(np.array([ROW]), np.array([COL]))
    assert dr2[0] == pytest.approx(-1.0, abs=1e-4)  # northward = decreasing row


def test_motion_model_fills_blocks_without_echo():
    f = _uniform_field(0.01, 0.0)
    conf = np.zeros_like(f.confidence)
    conf[10:14, 20:25] = 0.8           # echo (and motion) only here
    u = np.where(conf > 0, f.u, 0.0)   # empty blocks read as zero displacement
    m = N.MotionModel.from_fields([N.MotionField(u, f.v, conf, f.interval_s)])
    # Far from the echo the field is filled with the echo's motion, not zero.
    assert np.allclose(m.dcol, 1.0, atol=1e-3)


# ── Trajectories ─────────────────────────────────────────────────────────────


def test_backtrack_uniform_flow_is_straight():
    m = N.MotionModel.uniform(0.0, 1.0)  # 1 px/min east
    tr, tc = N.backtrack(m, np.array([ROW]), np.array([COL]), [0, 10, 30, 60])
    assert np.allclose(tc[:, 0], COL - np.array([0, 10, 30, 60]))
    assert np.allclose(tr[:, 0], ROW)


def test_backtrack_follows_curved_flow():
    """Solid-body rotation: the upstream path is an arc around the centre, not a chord."""
    by, bx = np.mgrid[0:26, 0:53]
    rows = 128 * by + 124.0
    cols = 128 * bx + 124.0
    cr, cc = 1500.0, 3500.0
    omega = 2 * math.pi / 120  # one revolution in 2 h (rad/min)
    # Counter-clockwise on the map (north-up): d(col)/dt = -omega*(row-cr)... in (x=col, y=-row).
    x, y = cols - cc, -(rows - cr)
    vx, vy = -omega * y, omega * x
    model = N.MotionModel(drow=(-vy).astype(np.float32), dcol=vx.astype(np.float32))

    r0, c0 = cr, cc + 400.0  # 400 px east of the centre
    leads = [0, 15, 30, 60]
    tr, tc = N.backtrack(model, np.array([r0]), np.array([c0]), leads)
    for i, t in enumerate(leads):
        x_t, y_t = tc[i, 0] - cc, -(tr[i, 0] - cr)
        assert math.hypot(x_t, y_t) == pytest.approx(400.0, rel=0.01)
        # Backward in time = clockwise by omega * t.
        err = (math.atan2(y_t, x_t) + omega * t + math.pi) % (2 * math.pi) - math.pi
        assert abs(err) < 0.01
    # After 30 min upstream is a quarter turn away: due south of the centre.
    assert tc[2, 0] == pytest.approx(cc, abs=5)
    assert tr[2, 0] == pytest.approx(cr + 400, abs=5)


# ── Forecasts ────────────────────────────────────────────────────────────────


def test_blob_moving_east_arrives_at_the_right_lead():
    # A 45 dBZ blob (radius 15 px) 50 px west of the point, moving east at 1 px/min.
    comp = _grid(_blob(ROW, COL - 50, 15, 45.0))
    model = N.MotionModel.from_fields([_uniform_field(0.01, 0.0)])
    fc = N.forecast_point(comp, GEOM, model, LAT, LON)
    assert [s.minutes for s in fc.steps] == list(range(0, 61, 5))
    assert fc.steps[0].intensity == "none"
    # The leading edge is 35 px away: it arrives at 35 min.
    assert _first_wet(fc) == 35
    assert fc.steps[6].probability < 0.25 <= fc.steps[7].probability
    # Probability peaks as the blob centre passes (50 min), then falls.
    peak = max(fc.steps, key=lambda s: s.probability)
    assert peak.minutes in (45, 50) and peak.dbz == 45.0 and peak.intensity == "heavy"
    assert fc.steps[-1].probability < peak.probability
    assert N.summarize(fc.steps, fc.precip_type).startswith("Heavy precipitation")


def test_stationary_field_gives_persistence():
    comp = _grid(_blob(ROW, COL, 20, 33.0))
    model = N.MotionModel.uniform(0.0, 0.0)
    fc = N.forecast_point(comp, GEOM, model, LAT, LON)
    assert all(s.dbz == 33.0 for s in fc.steps)
    assert all(s.intensity == "moderate" for s in fc.steps)
    assert fc.steps[0].probability == 1.0
    # The disc outgrows the 20-px blob, so the probability falls with lead.
    assert fc.steps[-1].probability < 1.0
    assert N.summarize(fc.steps, None) == "Precipitation continuing for the next hour"

    dry = N.forecast_point(comp, GEOM, model, LAT, LON + 3.0)
    assert all(s.dbz is None and s.probability == 0 for s in dry.steps)
    assert N.summarize(dry.steps, None) == "No precipitation expected in the next hour"


def test_threshold_and_probability():
    # Half the neighbourhood at 30 dBZ (west half), half at 15 dBZ (below threshold).
    r, c = int(round(ROW)), int(round(COL))
    cells = {}
    for rr in range(r - 30, r + 31):
        for cc in range(c - 40, c + 41):
            cells[(rr, cc)] = 30.0 if cc < c else 15.0
    comp = _grid(cells)
    vals, total = N.disc_values(comp[r - 30:r + 31, c - 40:c + 41].toarray(), r - 30, c - 40,
                                ROW, COL, 10, 12, H, W)
    st = N.disc_stats(vals, total, N.PRECIP_DBZ)
    assert 0.4 < st.probability < 0.55
    assert st.dbz == 30.0  # 75th percentile lands in the 30 dBZ half
    assert st.inside == 1.0
    weak = N.disc_stats(np.full(50, 15.0, np.float32), 50, N.PRECIP_DBZ)
    assert weak.probability == 0 and weak.dbz == 15.0
    assert N.intensity_of(15.0, None) == "none"
    assert N.intensity_of(17.0, "snow") == "light"
    assert N.intensity_of(25.0, None) == "light"
    assert N.intensity_of(35.0, None) == "moderate"
    assert N.intensity_of(42.0, "rain") == "heavy"
    assert N.intensity_of(None, "rain") == "none"
    # No echo (sparse zero) never counts, even with a negative threshold.
    assert N.disc_stats(np.zeros(10, np.float32), 10, -5.0).probability == 0


def test_snow_type_lowers_the_threshold():
    comp = _grid(_blob(ROW, COL, 40, 17.0))
    flags = _grid({k: 3.0 for k in _blob(ROW, COL, 40, 1.0)})  # PrecipFlag 3 = snow
    fc = N.forecast_point(comp, GEOM, N.MotionModel.uniform(0, 0), LAT, LON, flags=flags)
    assert fc.precip_type == "snow"
    assert fc.steps[0].intensity == "light" and fc.steps[0].probability == 1.0
    no_type = N.forecast_point(comp, GEOM, N.MotionModel.uniform(0, 0), LAT, LON)
    assert no_type.precip_type is None and no_type.steps[0].intensity == "none"


def test_precip_type_from_codes():
    assert N.precip_type_from_codes(np.array([1, 1, 6, 10, 0])) == "rain"
    assert N.precip_type_from_codes(np.array([3, 3, 3, 1])) == "snow"
    assert N.precip_type_from_codes(np.array([3, 3, 1, 1])) == "mix"
    assert N.precip_type_from_codes(np.array([6, 6, 6, 7])) == "hail"
    assert N.precip_type_from_codes(np.array([0, 0])) is None


def test_edge_of_grid_truncates_the_forecast():
    # Near the east edge with echo moving west: upstream leaves the grid.
    lat, lon = 40.0, -60.2
    row, col = GEOM.to_rc(lat, lon)
    comp = _grid(_blob(row, col - 5, 10, 30.0))
    model = N.MotionModel.uniform(0.0, -2.0)  # 2 px/min westward
    fc = N.forecast_point(comp, GEOM, model, lat, lon)
    assert 0 < len(fc.steps) < 13
    assert fc.steps[0].minutes == 0
    assert GEOM.contains(lat, lon)
    assert not GEOM.contains(lat, -59.9)
    assert not GEOM.contains(19.9, -100.0)


def test_pick_baseline_pairs():
    ts = [f"2026-12-09T20:{m:02d}:30Z" for m in range(0, 42, 2)]  # 20:00 .. 20:40
    pairs = N.pick_baseline_pairs(ts, len(ts) - 1, (10, 20, 30))
    assert [p for p, _ in pairs] == ["2026-12-09T20:30:30Z", "2026-12-09T20:20:30Z",
                                     "2026-12-09T20:10:30Z"]
    assert [a for _, a in pairs] == [600, 1200, 1800]
    assert N.pick_baseline_pairs(ts[:3], 2, (10, 20, 30)) == []  # only 4 min of history


# ── Summary wording ──────────────────────────────────────────────────────────


def _steps(spec: list[tuple[float | None, float]], ptype: N.PrecipType | None = None) -> list[N.Step]:
    return [N.Step(i * 5, dbz, p, N.intensity_of(dbz, ptype)) for i, (dbz, p) in enumerate(spec)]


DRY = (None, 0.0)


def test_summary_wording():
    assert N.summarize(_steps([DRY] * 3 + [(28, 0.8)] * 10), "rain") == "Rain starting in ~15 min"
    assert N.summarize(_steps([DRY] * 6 + [(25, 0.7)] * 7, "snow"), "snow") == "Snow likely in ~30 min"
    assert N.summarize(_steps([DRY] * 6 + [(22, 0.3)] * 7), None) == "Precipitation possible in ~30 min"
    # Confidence is judged over the start of the spell, not the marginal onset step.
    assert N.summarize(_steps([DRY] * 2 + [(22, 0.3), (30, 0.7)] + [(30, 0.9)] * 9), "rain") == \
        "Rain starting in ~10 min"
    assert N.summarize(_steps([DRY] * 2 + [(45, 0.9)] * 11), "rain") == "Heavy rain starting in ~10 min"
    assert N.summarize(_steps([(45, 1.0)] * 5 + [DRY] * 8), "rain") == "Heavy rain for the next 25 min"
    assert N.summarize(_steps([(25, 1.0)] * 3 + [DRY] * 10), "rain") == "Rain ending in ~15 min"
    assert N.summarize(_steps([(25, 1.0)] * 2 + [DRY] * 2 + [(25, 0.8)] * 9), "rain") == \
        "Rain stopping in ~10 min, back in ~20 min"
    assert N.summarize(_steps([(25, 1.0)] * 13), "mix") == "Rain and snow continuing for the next hour"
    assert N.summarize(_steps([(None, 0.25)] * 13), "rain") == "Slight chance of rain in the next hour"
    assert N.summarize(_steps([DRY] * 13), None) == "No precipitation expected in the next hour"
    assert N.summarize(_steps([DRY] * 7), None) == "No precipitation expected in the next 30 min"
    assert N.summarize([], None) == "No radar coverage here"


def test_summary_relative_to_now_and_clock_time():
    frame = datetime(2026, 12, 9, 20, 15, tzinfo=timezone.utc)
    heavy = _steps([(45, 1.0)] * 5 + [DRY] * 8)
    s = N.summarize(heavy, "rain", frame, ZoneInfo("America/Los_Angeles"), age_min=3)
    assert s == "Heavy rain for the next 22 min, ending ~12:40"
    start = _steps([DRY] * 3 + [(28, 0.8)] * 10)
    assert N.summarize(start, "rain", frame, None, age_min=3) == "Rain starting in ~12 min"


# ── Endpoint ─────────────────────────────────────────────────────────────────


@pytest.fixture
def client(monkeypatch):
    from backend.main import app

    N.clear_caches()
    yield TestClient(app)
    N.clear_caches()


def _inputs(comp: sp.csr_matrix, model: N.MotionModel) -> N.FrameInputs:
    return N.FrameInputs("2026-12-09T20:14:36Z", 7, comp, GEOM, model, ("k",))


def test_endpoint_shape_and_cache(client, monkeypatch):
    comp = _grid(_blob(ROW, COL - 50, 15, 45.0))
    model = N.MotionModel.from_fields([_uniform_field(0.01, 0.0)])
    flags = _grid({(r, c): 6.0 for r in range(int(ROW) - 20, int(ROW) + 20)
                   for c in range(int(COL) - 70, int(COL) + 5)})  # convective rain
    monkeypatch.setattr(N, "_latest_inputs", lambda: _inputs(comp, model))
    monkeypatch.setattr(N, "get_precipflag", lambda ts: ("flagkey", flags))
    calls = []
    real = N.forecast_point
    monkeypatch.setattr(N, "forecast_point", lambda *a, **k: calls.append(1) or real(*a, **k))

    r = client.get("/api/radar/nowcast", params={"lat": LAT, "lon": LON, "tz": "America/Chicago"})
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"issued", "frame_timestamp", "lat", "lon", "step_min", "horizon_min",
                         "steps", "precip_type", "summary", "coverage"}
    assert body["frame_timestamp"] == "2026-12-09T20:14:36Z"
    assert body["step_min"] == 5 and body["horizon_min"] == 60 and len(body["steps"]) == 13
    assert set(body["steps"][0]) == {"minutes", "dbz", "probability", "intensity"}
    assert body["precip_type"] == "rain"
    assert body["summary"].startswith("Heavy rain")
    # A nearby point rounding to the same 0.01° cell is served from the cache.
    r2 = client.get("/api/radar/nowcast", params={"lat": LAT + 0.001, "lon": LON - 0.001})
    assert r2.status_code == 200 and len(calls) == 1


def test_endpoint_errors(client, monkeypatch):
    def unavailable():
        raise N.NowcastUnavailable("No radar frame yet")

    monkeypatch.setattr(N, "_latest_inputs", unavailable)
    assert client.get("/api/radar/nowcast", params={"lat": LAT, "lon": LON}).status_code == 503

    monkeypatch.setattr(N, "_latest_inputs", lambda: _inputs(_grid({}), N.MotionModel.uniform(0, 0)))
    monkeypatch.setattr(N, "get_precipflag", lambda ts: (None, None))
    assert client.get("/api/radar/nowcast", params={"lat": 51.5, "lon": -0.1}).status_code == 400
    assert client.get("/api/radar/nowcast", params={"lat": 95, "lon": 0}).status_code == 422
    ok = client.get("/api/radar/nowcast", params={"lat": LAT, "lon": LON})
    assert ok.status_code == 200 and ok.json()["precip_type"] is None


# ── Warm-up ──────────────────────────────────────────────────────────────────


@pytest.fixture
def live(monkeypatch):
    """Four published frames 10 min apart in memory; counted motion and PrecipFlag work."""
    from backend import disk_cache, motion
    from backend.cache import tilt_cache

    N.clear_caches()
    stamps = [f"2026-12-09T20:{m:02d}:00Z" for m in (0, 10, 20, 30)]
    comp = _grid(_blob(ROW, COL, 10, 40.0))
    meta = {"north": 54.995, "west": -129.995}
    state = {"stamps": stamps, "motion": 0, "flag_keys": ["key"], "flag": 0}
    monkeypatch.setattr(disk_cache, "list_tilt_grid_timestamps", lambda: [
        {"timestamp": ts, "has_composite": True, "rev": 1} for ts in state["stamps"]])
    monkeypatch.setattr(tilt_cache, "get", lambda ts, **kw: {"composite": comp, "meta": meta})

    def compute(a, b):
        state["motion"] += 1
        z = np.zeros((26, 53), np.float32)
        return z, z, z + 0.9

    def find(ts, offline):
        state["flag"] += 1
        return state["flag_keys"].pop(0) if state["flag_keys"] else None

    monkeypatch.setattr(motion, "compute_motion_field", compute)
    monkeypatch.setattr(N, "_find_precipflag_key", find)
    monkeypatch.setattr(N, "_decode_precipflag", lambda key, offline: _grid({(int(ROW), int(COL)): 1.0}))
    yield state
    N.clear_caches()


def test_warm_leaves_nothing_for_the_first_request(client, live):
    N.start_warm().join(30)
    assert live["motion"] == 3 and live["flag"] == 1
    r = client.get("/api/radar/nowcast", params={"lat": LAT, "lon": LON})
    assert r.status_code == 200 and r.json()["precip_type"] == "rain"
    assert live["motion"] == 3 and live["flag"] == 1  # request reused both


def test_warm_waits_for_the_decode_slots_without_deadlock(client, live):
    """Warm-up and a request while a 0.005° product decode holds every slot."""
    import threading

    from backend import pipeline

    with pipeline._build_lock, pipeline._products_lock:   # held by a refresh / product sync
        with pipeline._all_decode_slots():
            warm = N.start_warm()
            req = threading.Thread(target=N.build_nowcast, args=(LAT, LON), daemon=True)
            req.start()
            warm.join(0.2)
            assert warm.is_alive() and live["motion"] == 0
        warm.join(30)
        req.join(30)
    assert not warm.is_alive() and not req.is_alive()
    assert live["motion"] == 3 and live["flag"] == 1


def _frame(client) -> str:
    r = client.get("/api/radar/nowcast", params={"lat": LAT, "lon": LON})
    assert r.status_code == 200
    return r.json()["frame_timestamp"]


def test_requests_get_the_previous_frame_while_the_next_is_prepared(client, live):
    from backend import pipeline

    N.warm()
    live["stamps"].append("2026-12-09T20:32:00Z")
    live["flag_keys"].append("key2")
    with pipeline._all_decode_slots():                    # the new frame's model can't be built yet
        warm = N.start_warm()
        warm.join(0.2)
        assert warm.is_alive()
        assert _frame(client) == "2026-12-09T20:30:00Z"   # answered at once, nothing computed
        assert live["motion"] == 3
    warm.join(30)
    assert _frame(client) == "2026-12-09T20:32:00Z"
    assert live["flag"] == 2


def test_a_frame_that_is_too_old_is_not_served(client, live):
    N.warm()
    live["stamps"].append("2026-12-09T20:40:00Z")
    assert _frame(client) == "2026-12-09T20:40:00Z"


def test_a_failed_warm_up_sends_requests_back_to_computing(client, live, monkeypatch):
    N.warm()
    live["stamps"].append("2026-12-09T20:32:00Z")
    with monkeypatch.context() as m:
        m.setattr(N, "_latest_inputs", lambda: 1 / 0)
        N.warm()
    assert _frame(client) == "2026-12-09T20:32:00Z"


def test_an_older_warm_up_never_replaces_a_newer_frame(live):
    N.warm()
    newest = N._ready
    old = N.Ready(_inputs(_grid({}), N.MotionModel.uniform(0, 0)), None, None)
    N._set_ready(old)
    N._drop_ready(old.frame)
    assert N._ready is newest


def test_warm_looks_again_for_a_late_precipflag(live, monkeypatch):
    clock = [1000.0]
    slept = []

    def sleep(s):
        slept.append(s)
        clock[0] += s

    monkeypatch.setattr(N.time, "sleep", sleep)
    monkeypatch.setattr(N.time, "monotonic", lambda: clock[0])
    live["flag_keys"] = [None, "late"]
    N.warm()
    assert len(slept) == 1 and slept[0] > N.FLAG_RETRY_S
    assert N.get_precipflag(live["stamps"][-1])[0] == "late" and live["flag"] == 2

    # Never published: gives up after a few tries.
    N.clear_caches()
    slept.clear()
    live["flag_keys"] = []
    N.warm()
    assert len(slept) == N.WARM_FLAG_TRIES - 1

    # A newer frame arrived meanwhile: leave it to that frame's warm-up.
    N.clear_caches()
    live["flag"] = 0
    monkeypatch.setattr(N.time, "sleep", lambda s: live["stamps"].append("2026-12-09T20:32:00Z"))
    N.warm()
    assert live["flag"] == 1


def test_warm_never_raises(live, monkeypatch):
    live["stamps"].clear()
    N.warm()                                              # no frames yet

    def boom():
        raise RuntimeError("bug")

    monkeypatch.setattr(N, "_latest_inputs", boom)
    N.warm()

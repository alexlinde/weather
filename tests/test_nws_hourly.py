"""NWS hourly forecast: ISO periods, hourly expansion, units, station observed
hours, the forecast/observation log, the stale cache and the route.

No network: upstream fetchers are monkeypatched.
"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.weather import forecast_log, nws
from backend.weather.routes import router

T0 = datetime(2026, 12, 12, 5, tzinfo=timezone.utc)
E0 = T0.timestamp()
H = 3600.0


def vt(hour_offset: float, duration: str) -> str:
    start = T0 + timedelta(hours=hour_offset)
    return f"{start.isoformat()}/{duration}"


def make_grid(**overrides):
    grid = {
        "updateTime": "2026-12-12T11:30:41+00:00",
        "validTimes": vt(0, "PT12H"),
        "temperature": {
            "uom": "wmoUnit:degC",
            "values": [
                {"validTime": vt(0, "PT1H"), "value": -5.0},
                {"validTime": vt(1, "PT2H"), "value": 0.0},
                {"validTime": vt(3, "PT9H"), "value": 10.0},
            ],
        },
        "dewpoint": {"uom": "wmoUnit:degC", "values": [{"validTime": vt(0, "PT12H"), "value": -10.0}]},
        "skyCover": {"uom": "wmoUnit:percent", "values": [{"validTime": vt(0, "PT12H"), "value": 50}]},
        "windSpeed": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": vt(0, "PT12H"), "value": 16.09344}]},
        "windGust": {"uom": "wmoUnit:km_h-1", "values": [{"validTime": vt(0, "PT6H"), "value": 32.18688}]},
        "windDirection": {"uom": "wmoUnit:degree_(angle)", "values": [{"validTime": vt(0, "PT12H"), "value": 225}]},
        "probabilityOfPrecipitation": {
            "uom": "wmoUnit:percent",
            "values": [{"validTime": vt(0, "PT6H"), "value": 20}, {"validTime": vt(6, "PT6H"), "value": 80}],
        },
        "quantitativePrecipitation": {
            "uom": "wmoUnit:mm",
            "values": [{"validTime": vt(0, "PT6H"), "value": 0}, {"validTime": vt(6, "PT6H"), "value": 6.0}],
        },
        "snowfallAmount": {
            "uom": "wmoUnit:mm",
            "values": [{"validTime": vt(0, "PT6H"), "value": 0}, {"validTime": vt(6, "PT6H"), "value": 60.0}],
        },
        "weather": {
            "values": [
                {"validTime": vt(0, "PT6H"), "value": [{"coverage": None, "weather": None, "intensity": None}]},
                {
                    "validTime": vt(6, "PT6H"),
                    "value": [{"coverage": "likely", "weather": "snow_showers", "intensity": "light"}],
                },
            ]
        },
    }
    grid.update(overrides)
    return grid


# ── ISO periods ─────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "text,hours",
    [("PT1H", 1), ("PT6H", 6), ("P1D", 24), ("P7DT20H", 188), ("P4DT19H", 115), ("PT30M", 0.5)],
)
def test_parse_duration(text, hours):
    assert nws.parse_duration(text) == timedelta(hours=hours)


@pytest.mark.parametrize("text", ["", "P", "PT", "1H", "PT0H", "garbage"])
def test_parse_duration_invalid(text):
    assert nws.parse_duration(text) is None


def test_parse_valid_time():
    start, dur = nws.parse_valid_time("2026-12-12T05:00:00+00:00/PT2H")
    assert start == T0 and dur == timedelta(hours=2)
    assert nws.parse_valid_time("2026-12-12T05:00:00+00:00") is None
    assert nws.parse_valid_time(None) is None


def test_state_fields_fill_every_hour_of_multi_hour_periods():
    hours = nws.expand_hourly(make_grid(), "m")
    assert len(hours) == 12
    assert [h.temp for h in hours[:4]] == [-5.0, 0.0, 0.0, 10.0]
    assert all(h.temp == 10.0 for h in hours[3:])
    assert hours[0].time == "2026-12-12T05:00:00Z"
    # Gust period ends after 6 h: later hours have no gust.
    assert hours[5].windGust == 32.2 and hours[6].windGust is None
    assert [hours[5].pop, hours[6].pop] == [20, 80]


def test_amounts_spread_evenly_over_their_period():
    hours = nws.expand_hourly(make_grid(), "m")
    assert all(h.precip == 0 for h in hours[:6])
    assert all(h.precip == 1.0 for h in hours[6:])  # 6 mm over 6 h
    assert all(h.snow == 1.0 for h in hours[6:])  # 60 mm = 6 cm over 6 h
    assert sum(h.precip for h in hours) == pytest.approx(6.0)


def test_amount_partial_hour_overlap():
    # A 2 h period starting at :30 splits 25 % / 50 % / 25 % across three hours.
    periods = nws.field_periods(
        {"values": [{"validTime": (T0 + timedelta(minutes=30)).isoformat() + "/PT2H", "value": 4.0}]}
    )
    assert nws.amount_in(periods, E0, E0 + H) == pytest.approx(1.0)
    assert nws.amount_in(periods, E0 + H, E0 + 2 * H) == pytest.approx(2.0)
    assert nws.amount_in(periods, E0 + 2 * H, E0 + 3 * H) == pytest.approx(1.0)
    assert nws.amount_in(periods, E0 + 3 * H, E0 + 4 * H) is None  # no data, not zero


def test_expand_since_and_missing_fields():
    grid = make_grid(windGust=None, dewpoint={"values": []})
    hours = nws.expand_hourly(grid, "e", since=E0 + 10 * H)
    assert len(hours) == 2
    assert hours[0].dewPoint is None and hours[0].windGust is None
    assert hours[0].temp == 50.0


def test_grid_hours_without_valid_times_uses_temperature():
    grid = make_grid(validTimes=None)
    assert len(nws.grid_hours(grid)) == 12


def test_amount_periods_keep_the_issued_periods():
    periods = nws.amount_periods(make_grid()["quantitativePrecipitation"], nws.rain_mm_to, "e", None)
    assert [(p.hours, p.amount) for p in periods] == [(6, 0.0), (6, 0.236)]
    since = nws.amount_periods(make_grid()["snowfallAmount"], nws.snow_mm_to, "m", None, since=E0 + 7 * H)
    assert [(p.start, p.amount) for p in since] == [("2026-12-12T11:00:00Z", 6.0)]


def test_local_times():
    tz = nws.resolve_tz("America/Los_Angeles")
    hours = nws.expand_hourly(make_grid(), "e", tz)
    assert hours[0].time == "2026-12-11T21:00:00-08:00"
    assert nws.resolve_tz("Not/AZone") is None


def test_weather_text():
    assert nws.weather_text([{"coverage": "chance", "weather": "rain", "intensity": "light"}]) == "Chance light rain"
    assert (
        nws.weather_text(
            [
                {"coverage": "likely", "weather": "snow_showers", "intensity": "none"},
                {"coverage": "chance", "weather": "rain_showers", "intensity": "light"},
            ]
        )
        == "Likely snow showers and rain showers"
    )
    assert nws.weather_text([{"coverage": None, "weather": None}]) is None
    assert nws.weather_text(None) is None
    hours = nws.expand_hourly(make_grid(), "e")
    assert hours[0].weather is None and hours[6].weather == "Likely light snow showers"


# ── Units ───────────────────────────────────────────────────────────────────


def test_unit_conversion():
    assert nws.c_to(-5.555555555555555, "e") == 22.0
    assert nws.c_to(-5.555555555555555, "m") == -5.6
    assert nws.kmh_to(16.09344, "e") == 10.0
    assert nws.kmh_to(16.09344, "m") == 16.1
    assert nws.rain_mm_to(25.4, "e") == 1.0
    assert nws.rain_mm_to(1.234, "m") == 1.23
    assert nws.snow_mm_to(254, "e") == 10.0
    assert nws.snow_mm_to(254, "m") == 25.4  # cm
    assert nws.f_to(32, "m") == 0.0 and nws.f_to(14, "e") == 14
    assert nws.mph_to(10, "m") == 16.1
    assert nws.in_to(0.1, "m") == 2.5
    assert nws.c_to(None, "e") is None


def test_unit_conversion_british():
    # British: speed in mph, everything else metric.
    assert nws.c_to(-5.555555555555555, "h") == -5.6
    assert nws.kmh_to(16.09344, "h") == 10.0
    assert nws.rain_mm_to(1.234, "h") == 1.23
    assert nws.snow_mm_to(254, "h") == 25.4  # cm
    assert nws.f_to(32, "h") == 0.0
    assert nws.mph_to(10, "h") == 10
    assert nws.in_to(0.1, "h") == 2.5


def test_expand_british():
    h = nws.expand_hourly(make_grid(), "h")[6]
    assert h.temp == 10.0 and h.dewPoint == -10.0
    assert h.windSpeed == 10.0 and h.windGust is None
    assert h.precip == 1.0  # mm
    assert h.snow == 1.0  # cm
    assert nws.expand_hourly(make_grid(), "h")[0].windGust == 20.0  # mph


def test_expand_imperial():
    hours = nws.expand_hourly(make_grid(), "e")
    h = hours[6]
    assert h.temp == 50.0 and h.dewPoint == 14.0
    assert h.windSpeed == 10.0
    assert h.precip == 0.039  # 1 mm/h in inches
    assert h.snow == 0.39  # 1 cm/h in inches


# ── Station observed hours ──────────────────────────────────────────────────


def obs(local: str, utc: str, temp: float, total: float = 0.0, **imperial):
    epoch = datetime.fromisoformat(utc.replace("Z", "+00:00")).timestamp()
    return {
        "stationID": "KTEST1",
        "obsTimeUtc": utc,
        "obsTimeLocal": local,
        "epoch": int(epoch),
        "winddirAvg": 200,
        "imperial": {"tempAvg": temp, "dewptAvg": temp - 5, "precipTotal": total, **imperial},
    }


def test_hourly_records_dedupe_and_precip():
    records = [
        obs("2026-12-11 22:45:00", "2026-12-12T06:45:00Z", 30, 0.10),
        obs("2026-12-11 23:45:00", "2026-12-12T07:45:00Z", 29, 0.25),
        # Midnight: the station's total restarts.
        obs("2026-12-12 00:45:00", "2026-12-12T08:45:00Z", 28, 0.05),
        # Partial hour, then the fuller record of the same hour replaces it.
        obs("2026-12-12 01:00:13", "2026-12-12T09:00:13Z", 27, 0.05),
        obs("2026-12-12 01:45:00", "2026-12-12T09:45:00Z", 26, 0.07),
        # Gap (no 02 hour): unknown precip for 03.
        obs("2026-12-12 03:45:00", "2026-12-12T11:45:00Z", 25, 0.09),
        # Station reset within the day: unknown.
        obs("2026-12-12 04:45:00", "2026-12-12T12:45:00Z", 25, 0.0),
    ]
    rows = nws.hourly_records(list(reversed(records)))
    assert [r["imperial"]["tempAvg"] for r in rows] == [30, 29, 28, 26, 25, 25]
    assert [r["_precip"] for r in rows] == [None, 0.15, 0.05, 0.02, None, None]
    assert rows[3]["_hour"] == datetime(2026, 12, 12, 9, tzinfo=timezone.utc).timestamp()


def test_observed_hours_units_and_window():
    records = [
        obs("2026-12-11 22:45:00", "2026-12-12T06:45:00Z", 32, 0.0, windspeedAvg=10, windgustHigh=20),
        obs("2026-12-11 23:45:00", "2026-12-12T07:45:00Z", 50, 0.1),
    ]
    tz = nws.resolve_tz("America/Los_Angeles")
    out = nws.observed_hours(records, "m", tz, since=0)
    assert out[0].time == "2026-12-11T22:00:00-08:00"
    assert out[0].obsTime == "2026-12-11T22:45:00-08:00"
    assert out[0].temp == 0.0 and out[0].windSpeed == 16.1 and out[0].windGust == 32.2
    assert out[1].temp == 10.0 and out[1].precip == 2.5
    assert out[0].windDir == 200
    late = nws.observed_hours(records, "e", None, since=datetime(2026, 12, 12, 7, tzinfo=timezone.utc).timestamp())
    assert len(late) == 1 and late[0].temp == 50


def test_observed_hours_british():
    records = [
        obs("2026-12-11 22:45:00", "2026-12-12T06:45:00Z", 32, 0.0, windspeedAvg=10, windgustHigh=20),
        obs("2026-12-11 23:45:00", "2026-12-12T07:45:00Z", 50, 0.1),
    ]
    out = nws.observed_hours(records, "h", None, since=0)
    assert out[0].temp == 0.0 and out[0].dewPoint == -2.8  # 27 °F
    assert out[0].windSpeed == 10 and out[0].windGust == 20  # mph kept
    assert out[1].temp == 10.0 and out[1].precip == 2.5  # mm


def test_valid_station():
    assert nws.valid_station("KCATRUCK306")
    assert not nws.valid_station("../etc")
    assert not nws.valid_station(None)


# ── Stale cache ─────────────────────────────────────────────────────────────


def test_cached_stale_fallback_and_update_time_guard():
    nws.clear_cache()
    calls = {"n": 0}

    async def run():
        async def ok():
            calls["n"] += 1
            return {"updateTime": "2026-12-12T11:00:00+00:00"}

        async def fail():
            raise nws.UpstreamError("down")

        async def older():
            return {"updateTime": "2026-12-12T10:00:00+00:00"}

        keep = lambda old, new: nws._update_time(new) < nws._update_time(old)  # noqa: E731
        v, _, stale = await nws.cached("k", 600, ok)
        assert not stale
        v, _, stale = await nws.cached("k", 600, fail, force=True)
        assert stale and v["updateTime"].startswith("2026-12-12T11")
        v, _, stale = await nws.cached("k", 600, older, keep=keep, force=True)
        assert not stale and v["updateTime"].startswith("2026-12-12T11")
        with pytest.raises(nws.UpstreamError):
            await nws.cached("other", 600, fail)
        # Concurrent callers share one fetch.
        nws.clear_cache()
        await asyncio.gather(*(nws.cached("k", 600, ok) for _ in range(5)))

    asyncio.run(run())
    assert calls["n"] == 2
    nws.clear_cache()


# ── Forecast / observation log ──────────────────────────────────────────────

GP = nws.GridPoint(office="REV", x=32, y=101, time_zone="America/Los_Angeles")


def test_write_issuance_dedupes_on_update_time(tmp_path):
    grid = make_grid()
    assert forecast_log.write_issuance(tmp_path, GP, grid, E0 + 7 * H)
    assert not forecast_log.write_issuance(tmp_path, GP, grid, E0 + 8 * H)
    files = list((tmp_path / "forecastlog" / "REV_32_101").glob("*.json.gz"))
    assert [f.name for f in files] == ["20261212T113041Z.json.gz"]
    data = forecast_log.read_gz(files[0])
    assert data["updateTime"] == "2026-12-12T11:30:41+00:00"
    assert data["fields"]["temperature"]["uom"] == "degC"
    assert data["fields"]["temperature"]["p"][1] == [int(E0 + H), 2.0, 0.0]
    assert data["fields"]["quantitativePrecipitation"]["p"][1] == [int(E0 + 6 * H), 6.0, 6.0]
    assert data["weather"][1][2] == "Likely light snow showers"
    # Lead time is derivable: hour - updateTime.
    issued = datetime.fromisoformat(data["updateTime"]).timestamp()
    assert (data["fields"]["temperature"]["p"][2][0] - issued) / H == pytest.approx(-3.51, abs=0.01)
    # A new issuance is a new file.
    assert forecast_log.write_issuance(tmp_path, GP, make_grid(updateTime="2026-12-12T12:30:00+00:00"), E0)
    assert not forecast_log.write_issuance(tmp_path, GP, make_grid(updateTime=None), E0)


def test_merge_observations_dedupes_by_hour(tmp_path):
    first = [
        obs("2026-12-11 23:45:00", "2026-12-12T07:45:00Z", 29, 0.25),
        obs("2026-12-12 00:00:13", "2026-12-12T08:00:13Z", 28, 0.0),
    ]
    assert forecast_log.merge_observations(tmp_path, "KTEST1", first) == 2
    assert forecast_log.merge_observations(tmp_path, "KTEST1", first) == 0
    later = first + [obs("2026-12-12 00:45:00", "2026-12-12T08:45:00Z", 27, 0.01)]
    assert forecast_log.merge_observations(tmp_path, "KTEST1", later) == 1
    data = forecast_log.read_gz(tmp_path / "obslog" / "KTEST1" / "2026-12.json.gz")
    assert data["units"] == "e"
    assert [r["tempAvg"] for r in data["obs"]] == [29, 27]
    assert data["obs"][1]["t"] == int(datetime(2026, 12, 12, 8, 45, tzinfo=timezone.utc).timestamp())
    assert forecast_log.merge_observations(tmp_path, "../x", first) == 0


def test_merge_observations_splits_months(tmp_path):
    recs = [
        obs("2026-11-30 15:45:00", "2026-11-30T23:45:00Z", 40),
        obs("2026-11-30 16:45:00", "2026-12-01T00:45:00Z", 39),
    ]
    forecast_log.merge_observations(tmp_path, "KTEST1", recs)
    names = sorted(p.name for p in (tmp_path / "obslog" / "KTEST1").iterdir())
    assert names == ["2026-11.json.gz", "2026-12.json.gz"]


def test_prune(tmp_path):
    forecast_log.write_issuance(tmp_path, GP, make_grid(), E0)
    forecast_log.merge_observations(tmp_path, "KTEST1", [obs("2026-12-11 23:45:00", "2026-12-12T07:45:00Z", 29)])
    now = E0 + 30 * 86400
    assert forecast_log.prune(tmp_path, now=now, days=400) == 0
    assert forecast_log.prune(tmp_path, now=now, days=10) == 2
    assert not list(tmp_path.rglob("*.json.gz"))


def test_tracker_touch_active_and_cap(tmp_path, monkeypatch):
    tracker = forecast_log.Tracker(tmp_path)
    now = time.time()
    assert tracker.touch(GP, "KTEST1", now)
    assert not tracker.touch(GP, "KTEST1", now + 60)  # within the hour: no save needed
    tracker.save()
    again = forecast_log.Tracker(tmp_path)
    grids, stations = again.active(now)
    assert grids == [GP] and stations == ["KTEST1"]
    assert again.active(now + 8 * 86400) == ([], [])
    monkeypatch.setattr(forecast_log, "MAX_TRACKED", 2)
    for i in range(3):
        tracker.touch(nws.GridPoint("OKX", i, i, None), None, now + 10 + i)
    assert len(tracker.grids) == 2 and "OKX_2_2" in tracker.grids


def test_tracker_concurrent_saves(tmp_path):
    # Two /hourly requests saving at once once shared tracked.tmp: one rename moved the
    # other's file away (Sentry WX-SERVER-4, FileNotFoundError).
    from concurrent.futures import ThreadPoolExecutor

    tracker = forecast_log.Tracker(tmp_path)
    tracker.touch(GP, "KTEST1", time.time())
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda _: tracker.save(tracker.snapshot()), range(64)))
    folder = tmp_path / "forecastlog"
    assert [p.name for p in folder.iterdir()] == ["tracked.json"]
    assert forecast_log.Tracker(tmp_path).active(time.time())[0] == [GP]


def test_stats(tmp_path):
    forecast_log.write_issuance(tmp_path, GP, make_grid(), E0)
    forecast_log.merge_observations(tmp_path, "KTEST1", [obs("2026-12-11 23:45:00", "2026-12-12T07:45:00Z", 29)])
    s = forecast_log.stats(tmp_path)
    assert s.grids[0].key == "REV_32_101" and s.grids[0].issuances == 1
    assert s.stations[0].stationId == "KTEST1" and s.stations[0].hours == 1
    assert s.totalBytes > 0


# ── Route ───────────────────────────────────────────────────────────────────


@pytest.fixture
def client(monkeypatch, tmp_path):
    nws.clear_cache()
    forecast_log.reset_tracker()
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("WU_API_KEY", "test-key")
    app = FastAPI()
    app.include_router(router)
    yield TestClient(app)
    nws.clear_cache()
    forecast_log.reset_tracker()


def patch_upstream(monkeypatch, *, point=GP, grid=None, records=None):
    state = {"grid_calls": 0, "points_calls": 0}

    async def fetch_point(key):
        state["points_calls"] += 1
        if isinstance(point, Exception):
            raise point
        return point

    async def fetch_grid(gp):
        state["grid_calls"] += 1
        g = state.get("grid", grid)
        if isinstance(g, Exception):
            raise g
        return g

    async def fetch_obs(station_id, api_key):
        if isinstance(records, Exception):
            raise records
        return records or []

    monkeypatch.setattr(nws, "_fetch_point", fetch_point)
    monkeypatch.setattr(nws, "_fetch_grid", fetch_grid)
    monkeypatch.setattr(nws, "_fetch_observations", fetch_obs)
    return state


def recent_grid():
    """A 48 h grid starting 3 h ago (so the hours are inside the response window)."""
    start = datetime.fromtimestamp((time.time() // 3600 - 3) * 3600, timezone.utc)
    g = make_grid(validTimes=f"{start.isoformat()}/PT48H")
    g["temperature"] = {"uom": "wmoUnit:degC", "values": [{"validTime": f"{start.isoformat()}/PT48H", "value": 0}]}
    g["quantitativePrecipitation"] = {
        "uom": "wmoUnit:mm",
        "values": [{"validTime": f"{start.isoformat()}/PT6H", "value": 6}],
    }
    return g


def test_route_outside_coverage(client, monkeypatch):
    state = patch_upstream(monkeypatch, point=None)
    r = client.get("/api/weather/hourly", params={"lat": 51.5, "lon": -0.12})
    assert r.status_code == 200
    assert r.json() == {"covered": False, "data": None}
    client.get("/api/weather/hourly", params={"lat": 51.5, "lon": -0.12})
    assert state["points_calls"] == 1  # the miss is cached


def test_route_forecast_and_observed(client, monkeypatch, tmp_path):
    now = time.time()
    hour = (now // 3600) * 3600
    utc = lambda e: datetime.fromtimestamp(e, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    records = [
        {"obsTimeUtc": utc(hour - 2 * H + 2700), "obsTimeLocal": "2026-12-12 10:45:00", "epoch": int(hour - 2 * H + 2700), "imperial": {"tempAvg": 30, "dewptAvg": 20, "precipTotal": 0}},
        {"obsTimeUtc": utc(hour - H + 2700), "obsTimeLocal": "2026-12-12 11:45:00", "epoch": int(hour - H + 2700), "imperial": {"tempAvg": 31, "dewptAvg": 21, "precipTotal": 0.02}},
    ]
    patch_upstream(monkeypatch, grid=recent_grid(), records=records)
    monkeypatch.setenv("FORECAST_LOG", "1")
    r = client.get("/api/weather/hourly", params={"lat": 39.3655, "lon": -120.1571, "units": "e", "stationId": "KTEST1"})
    assert r.status_code == 200
    body = r.json()
    assert body["covered"] is True
    d = body["data"]
    assert d["source"] == "NWS" and d["office"] == "REV" and d["gridX"] == 32 and d["gridY"] == 101
    assert d["updateTime"] == "2026-12-12T11:30:41+00:00" and d["stale"] is False
    assert d["timeZone"] == "America/Los_Angeles" and d["units"] == "e"
    assert len(d["hours"]) == 48 and d["hours"][0]["temp"] == 32.0
    assert d["hours"][0]["precip"] == 0.039
    assert d["precipPeriods"][0]["hours"] == 6
    assert [o["temp"] for o in d["observed"]] == [30, 31]
    assert d["observed"][1]["precip"] == 0.02
    assert d["stationId"] == "KTEST1"
    # Logged: one issuance, the station's hours, and both tracked.
    assert len(list((tmp_path / "forecastlog" / "REV_32_101").glob("*.json.gz"))) == 1
    assert len(list((tmp_path / "obslog" / "KTEST1").glob("*.json.gz"))) == 1
    stats = client.get("/api/weather/forecastlog/stats").json()
    assert stats["grids"][0]["issuances"] == 1 and stats["stations"][0]["hours"] == 2
    assert stats["grids"][0]["lastRequested"] is not None


def test_route_without_station_and_obs_failure(client, monkeypatch):
    patch_upstream(monkeypatch, grid=recent_grid(), records=nws.UpstreamError("down"))
    d = client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1}).json()["data"]
    assert d["observed"] is None and d["stationId"] is None
    d = client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1, "stationId": "KTEST1"}).json()["data"]
    assert d["observed"] is None and d["hours"]


def test_route_logging_disabled(client, monkeypatch, tmp_path):
    patch_upstream(monkeypatch, grid=recent_grid())
    client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1, "stationId": "KTEST1"})
    assert not (tmp_path / "forecastlog").exists()


def test_route_metric(client, monkeypatch):
    patch_upstream(monkeypatch, grid=recent_grid())
    d = client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1, "units": "m"}).json()["data"]
    assert d["hours"][0]["temp"] == 0.0 and d["hours"][0]["precip"] == 1.0


def test_route_british(client, monkeypatch):
    now = time.time()
    hour = (now // 3600) * 3600
    utc = lambda e: datetime.fromtimestamp(e, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    records = [
        {"obsTimeUtc": utc(hour - 2 * H + 2700), "obsTimeLocal": "2026-12-12 10:45:00", "epoch": int(hour - 2 * H + 2700), "imperial": {"tempAvg": 50, "dewptAvg": 41, "windspeedAvg": 12, "precipTotal": 0}},
        {"obsTimeUtc": utc(hour - H + 2700), "obsTimeLocal": "2026-12-12 11:45:00", "epoch": int(hour - H + 2700), "imperial": {"tempAvg": 50, "dewptAvg": 41, "windspeedAvg": 12, "precipTotal": 0.1}},
    ]
    grid = recent_grid()
    start = grid["validTimes"].split("/")[0]
    grid["windSpeed"] = {"uom": "wmoUnit:km_h-1", "values": [{"validTime": f"{start}/PT48H", "value": 16.09344}]}
    patch_upstream(monkeypatch, grid=grid, records=records)
    d = client.get(
        "/api/weather/hourly", params={"lat": 39.3, "lon": -120.1, "units": "h", "stationId": "KTEST1"}
    ).json()["data"]
    assert d["units"] == "h"
    h0 = d["hours"][0]
    assert h0["temp"] == 0.0 and h0["precip"] == 1.0  # °C, mm
    assert h0["windSpeed"] == 10.0  # 16.09 km/h -> mph
    assert d["precipPeriods"][0]["amount"] == 6.0  # mm
    assert [o["temp"] for o in d["observed"]] == [10.0, 10.0]
    assert [o["windSpeed"] for o in d["observed"]] == [12, 12]
    assert d["observed"][1]["precip"] == 2.5


def age_grid(seconds):
    """Make the cached grid expired and *seconds* old."""
    entry = nws._store["grid:REV_32_101"]
    entry.expires_at = 0
    entry.fetched_at = time.time() - seconds
    return entry


def test_route_stale_and_errors(client, monkeypatch):
    state = patch_upstream(monkeypatch, grid=recent_grid())
    assert client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1}).json()["data"]["stale"] is False
    # Expire the cache (past the revalidate window) and fail upstream: the last
    # good copy is served as stale.
    age_grid(nws.GRID_SWR_S + 1)
    state["grid"] = nws.UpstreamError("HTTP 500")
    assert client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1}).json()["data"]["stale"] is True
    # Nothing cached: 502.
    nws.clear_cache()
    r = client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1})
    assert r.status_code == 502
    r = client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1, "stationId": "../x"})
    assert r.status_code == 422


# ── Stale-while-revalidate (grid) ───────────────────────────────────────────

NEWER = {"updateTime": "2026-12-12T13:00:00+00:00"}
OLDER = {"updateTime": "2026-12-12T09:00:00+00:00"}


@pytest.fixture
def swr(monkeypatch):
    """Grid upstream that blocks on a gate; the cache starts with one good copy."""

    class Upstream:
        calls = 0
        result = recent_grid() | NEWER

        def __init__(self):
            self.gate = asyncio.Event()

    def run(scenario):
        async def main():
            up = Upstream()

            async def fetch_grid(gp):
                up.calls += 1
                await up.gate.wait()
                if isinstance(up.result, Exception):
                    raise up.result
                return up.result

            up.gate.set()
            up.result = recent_grid()
            monkeypatch.setattr(nws, "_fetch_grid", fetch_grid)
            await nws.get_grid(GP)
            up.gate.clear()
            up.calls = 0
            up.result = recent_grid() | NEWER
            await scenario(up)

        nws.clear_cache()
        asyncio.run(asyncio.wait_for(main(), 5))
        nws.clear_cache()

    return run


async def finish_refresh(up):
    [task] = nws._refreshing.values()
    up.gate.set()
    await task
    await asyncio.sleep(0)  # done callbacks
    assert not nws._refreshing


def test_swr_returns_at_once_and_refreshes_once(swr):
    async def scenario(up):
        old = age_grid(44 * 60)
        got = await asyncio.gather(*(nws.get_grid(GP, swr=True) for _ in range(5)))
        got.append(await nws.get_grid(GP, swr=True))
        assert all(g == (old.value, old.fetched_at, False) for g in got)
        assert up.calls == 1                     # one background fetch, still waiting
        await finish_refresh(up)
        grid, fetched_at, stale = await nws.get_grid(GP, swr=True)
        assert grid["updateTime"] == NEWER["updateTime"] and not stale
        assert fetched_at > old.fetched_at and up.calls == 1

    swr(scenario)


@pytest.mark.parametrize("age,kwargs", [
    (45 * 60 + 1, {"swr": True}),                # too old to show unrefreshed
    (11 * 60, {}),                               # the poller doesn't opt in
    (11 * 60, {"swr": True, "force": True}),
])
def test_swr_blocks_when_not_allowed(swr, age, kwargs):
    async def scenario(up):
        age_grid(age)
        task = asyncio.create_task(nws.get_grid(GP, **kwargs))
        await asyncio.sleep(0.01)
        assert not task.done() and up.calls == 1 and not nws._refreshing
        up.gate.set()
        grid, _, stale = await task
        assert grid["updateTime"] == NEWER["updateTime"] and not stale

    swr(scenario)


def test_force_fetches_even_when_fresh(swr):
    async def scenario(up):
        up.gate.set()
        grid, _, _ = await nws.get_grid(GP, force=True)
        assert up.calls == 1 and grid["updateTime"] == NEWER["updateTime"]

    swr(scenario)


@pytest.mark.parametrize("failure", [nws.UpstreamError("HTTP 500"), ValueError("bug")])
def test_swr_failed_refresh_keeps_the_old_grid(swr, failure, caplog):
    async def scenario(up):
        old = age_grid(20 * 60)
        up.result = failure
        assert (await nws.get_grid(GP, swr=True))[0] is old.value
        await finish_refresh(up)                 # doesn't raise
        assert any("grid:REV_32_101" in r.getMessage() for r in caplog.records)
        up.result = recent_grid() | NEWER
        grid, _, stale = await nws.get_grid(GP, swr=True)   # still served, retried
        assert grid is old.value and not stale
        await finish_refresh(up)
        assert up.calls == 2
        assert (await nws.get_grid(GP, swr=True))[0]["updateTime"] == NEWER["updateTime"]

    swr(scenario)


def test_swr_never_goes_back_to_an_older_update_time(swr):
    async def scenario(up):
        old = age_grid(20 * 60)
        up.result = recent_grid() | OLDER
        await nws.get_grid(GP, swr=True)
        await finish_refresh(up)
        assert (await nws.get_grid(GP, swr=True))[0] is old.value and up.calls == 1

    swr(scenario)


# ── Observations load alongside the grid ────────────────────────────────────


def _hourly(**kw):
    from backend.weather.routes import hourly

    return hourly(**{"lat": 39.3, "lon": -120.1, "units": "e", "stationId": "KTEST1", **kw})


def test_observations_are_fetched_concurrently_with_the_grid(client, monkeypatch):
    patch_upstream(monkeypatch)

    async def main():
        grid_started, obs_started = asyncio.Event(), asyncio.Event()

        async def fetch_grid(gp):
            grid_started.set()
            await obs_started.wait()             # deadlocks if fetched in sequence
            return recent_grid()

        async def fetch_obs(station_id, api_key):
            obs_started.set()
            await grid_started.wait()
            return []

        monkeypatch.setattr(nws, "_fetch_grid", fetch_grid)
        monkeypatch.setattr(nws, "_fetch_observations", fetch_obs)
        return await asyncio.wait_for(_hourly(), 5)

    res = asyncio.run(main())
    assert res.covered and res.data.observed == []


@pytest.mark.parametrize("obs", ["hangs", "fails"])
def test_grid_failure_is_502_and_leaves_no_observation_task(client, monkeypatch, obs):
    from fastapi import HTTPException

    patch_upstream(monkeypatch)
    cancelled = []
    unhandled = []

    async def main():
        asyncio.get_running_loop().set_exception_handler(lambda loop, ctx: unhandled.append(ctx))
        obs_started = asyncio.Event()

        async def fetch_grid(gp):
            await obs_started.wait()
            await asyncio.sleep(0)
            raise nws.UpstreamError("HTTP 500")

        async def fetch_obs(station_id, api_key):
            obs_started.set()
            if obs == "fails":
                raise nws.UpstreamError("down")
            try:
                await asyncio.sleep(60)
            except asyncio.CancelledError:
                cancelled.append(1)
                raise

        monkeypatch.setattr(nws, "_fetch_grid", fetch_grid)
        monkeypatch.setattr(nws, "_fetch_observations", fetch_obs)
        with pytest.raises(HTTPException) as exc:
            await asyncio.wait_for(_hourly(), 5)
        assert exc.value.status_code == 502
        assert asyncio.all_tasks() == {asyncio.current_task()}

    asyncio.run(main())
    import gc

    gc.collect()  # "exception was never retrieved" is reported on collection
    assert cancelled == ([1] if obs == "hangs" else []) and not unhandled


def test_outside_coverage_fetches_no_observations(client, monkeypatch):
    patch_upstream(monkeypatch, point=None, records=AssertionError("fetched"))
    r = client.get("/api/weather/hourly", params={"lat": 51.5, "lon": -0.12, "stationId": "KTEST1"})
    assert r.status_code == 200 and r.json()["covered"] is False


def test_poll_once_refreshes_tracked(client, monkeypatch, tmp_path):
    state = patch_upstream(monkeypatch, grid=recent_grid())
    monkeypatch.setenv("FORECAST_LOG", "1")
    client.get("/api/weather/hourly", params={"lat": 39.3, "lon": -120.1, "stationId": "KTEST1"})
    nws._store["grid:REV_32_101"].expires_at = 0
    state["grid"] = recent_grid() | {"updateTime": "2026-12-12T13:00:00+00:00"}
    ok = asyncio.run(forecast_log.poll_once(api_key="k"))
    assert ok == (1, 1)
    assert len(list((tmp_path / "forecastlog" / "REV_32_101").glob("*.json.gz"))) == 2

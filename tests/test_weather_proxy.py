"""Tests for the ported Weather Company proxy (reshaping + cache)."""

import asyncio

from backend.weather import cache
from backend.weather.service import _reshape_forecast
from backend.weather.schemas import ForecastDay


def test_reshape_forecast_basic():
    raw = {
        "dayOfWeek": ["Monday", "Tuesday"],
        "validTimeLocal": ["2026-05-30T07:00:00-0700", "2026-05-31T07:00:00-0700"],
        "calendarDayTemperatureMax": [80, 82],
        "calendarDayTemperatureMin": [55, 57],
        "sunriseTimeLocal": ["2026-05-30T05:40:00-0700", "2026-05-31T05:39:00-0700"],
        "sunsetTimeLocal": ["2026-05-30T20:10:00-0700", "2026-05-31T20:11:00-0700"],
        "moonPhase": ["Waxing", "Full"],
        "daypart": [
            {
                "iconCode": [30, 31, 32, 33],
                "wxPhraseLong": ["Sunny", "Clear", "Partly Cloudy", "Cloudy"],
                "precipChance": [10, 0, 20, 30],
                "temperature": [80, 55, 82, 57],
                "relativeHumidity": [40, 60, 42, 58],
                "windSpeed": [5, 3, 6, 4],
                "windDirectionCardinal": ["NW", "N", "W", "SW"],
            }
        ],
    }
    days = _reshape_forecast(raw)
    assert len(days) == 2
    assert all(isinstance(d, ForecastDay) for d in days)
    d0 = days[0]
    assert d0.dayOfWeek == "Monday"
    assert d0.validDate == "2026-05-30"
    assert d0.dayIcon == 30
    assert d0.nightIcon == 31
    assert d0.dayTemp == 80
    assert d0.nightTemp == 55
    assert d0.tempHigh == 80
    assert d0.tempLow == 55
    assert d0.dayWindDir == "NW"
    # Second day reads daypart offsets 2 (day) and 3 (night).
    assert days[1].dayIcon == 32
    assert days[1].nightIcon == 33


def test_reshape_forecast_moon_times():
    raw = {
        "dayOfWeek": ["Monday", "Tuesday", "Wednesday"],
        "validTimeLocal": ["2026-05-30T07:00:00-0700", "2026-05-31T07:00:00-0700", "2026-06-01T07:00:00-0700"],
        "moonPhase": ["Waxing Gibbous", "Full Moon", "Waning Gibbous"],
        # Day 1 has no moonset, day 2 no moonrise (TWC sends null or "").
        "moonriseTimeLocal": ["2026-05-30T15:02:11-0700", "2026-05-31T16:10:00-0700", ""],
        "moonsetTimeLocal": ["2026-05-30T02:41:03-0700", None, "2026-06-01T03:55:00-0700"],
    }
    days = _reshape_forecast(raw)
    assert days[0].moonrise == "2026-05-30T15:02:11-0700"
    assert days[0].moonset == "2026-05-30T02:41:03-0700"
    assert days[0].moonPhase == "Waxing Gibbous"
    assert days[1].moonrise == "2026-05-31T16:10:00-0700"
    assert days[1].moonset is None
    assert days[2].moonrise is None
    assert days[2].moonset == "2026-06-01T03:55:00-0700"


def test_reshape_forecast_moon_times_missing_arrays():
    # Older payloads (or short arrays) leave the fields null.
    raw = {
        "dayOfWeek": ["Monday", "Tuesday"],
        "validTimeLocal": ["2026-05-30T07:00:00-0700", "2026-05-31T07:00:00-0700"],
        "moonriseTimeLocal": ["2026-05-30T15:02:11-0700"],
    }
    days = _reshape_forecast(raw)
    assert days[0].moonrise == "2026-05-30T15:02:11-0700"
    assert days[0].moonset is None
    assert days[1].moonrise is None and days[1].moonset is None
    dumped = days[1].model_dump()
    assert "moonrise" in dumped and "moonset" in dumped


def test_reshape_forecast_precip_amounts():
    raw = {
        "dayOfWeek": ["Friday", "Saturday"],
        "validTimeLocal": ["2026-12-11T07:00:00-0800", "2026-12-12T07:00:00-0800"],
        "qpfRain": [0.11, 0.0],
        "qpfSnow": [0.0, 2.3],
        "daypart": [
            {
                "qpfRain": [None, 0.11, 0.0, 0.0],
                "qpfSnow": [None, 0.0, 0.9, 1.4],
                "snowRange": [None, "", "~ 1", "1-3"],
            }
        ],
    }
    days = _reshape_forecast(raw)
    assert (days[0].rain, days[0].snow) == (0.11, 0.0)
    assert (days[1].rain, days[1].snow) == (0.0, 2.3)
    assert days[0].dayRain is None and days[0].daySnowRange is None
    assert (days[0].nightRain, days[0].nightSnow, days[0].nightSnowRange) == (0.11, 0.0, None)
    assert (days[1].daySnow, days[1].daySnowRange) == (0.9, "~ 1")
    assert (days[1].nightSnow, days[1].nightSnowRange) == (1.4, "1-3")


def test_reshape_forecast_empty():
    assert _reshape_forecast({}) == []


def test_with_cache_dedups_and_expires():
    cache.clear()
    calls = {"n": 0}

    async def fetcher():
        calls["n"] += 1
        return calls["n"]

    async def run():
        # Same key within TTL → fetched once (deduped).
        a = await cache.with_cache("k", 60, fetcher)
        b = await cache.with_cache("k", 60, fetcher)
        assert a == b == 1
        assert calls["n"] == 1
        # A key cached with an already-expired TTL refetches every time.
        c = await cache.with_cache("k2", -1, fetcher)
        d = await cache.with_cache("k2", -1, fetcher)
        assert c == 2 and d == 3

    asyncio.run(run())
    cache.clear()


# ── Location search + lat/lon current conditions ─────────────────────────────

import time  # noqa: E402

import pytest  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.weather import routes, service  # noqa: E402
from backend.weather.schemas import CurrentObservation  # noqa: E402


def _search_raw(n=12):
    return {
        "location": {
            "displayName": ["Brooklyn"] * n,
            "adminDistrict": ["New York"] * n,
            "country": ["United States"] * n,
            "latitude": [40.65 + i / 100 for i in range(n)],
            "longitude": [-73.95] * n,
            "ianaTimeZone": ["America/New_York"] * n,
            "placeId": [f"p{i}" for i in range(n)],
            "neighborhood": [None] * n,
        }
    }


def test_reshape_locations_fields_and_cap():
    out = service._reshape_locations(_search_raw(12))
    assert len(out) == 10
    r = out[0]
    assert r.name == "Brooklyn"
    assert r.context == "New York, United States"
    assert r.lat == 40.65 and r.lon == -73.95
    assert r.timezone == "America/New_York"
    assert r.placeId == "p0"


def test_reshape_locations_neighborhood_and_empty():
    raw = _search_raw(1)
    raw["location"]["neighborhood"] = ["Park Slope"]
    r = service._reshape_locations(raw)[0]
    assert r.name == "Park Slope"
    assert r.context == "Brooklyn, New York, United States"
    assert service._reshape_locations({}) == []
    assert service._reshape_locations({"location": {}}) == []


def test_search_locations_404_is_empty(monkeypatch):
    async def fake(url, params):
        raise service.WeatherAPIError("HTTP 404", 404)

    monkeypatch.setattr(service, "_weather_fetch", fake)
    assert asyncio.run(service.search_locations("zzqx", "k")) == []

    async def boom(url, params):
        raise service.WeatherAPIError("HTTP 500", 500)

    monkeypatch.setattr(service, "_weather_fetch", boom)
    with pytest.raises(service.WeatherAPIError):
        asyncio.run(service.search_locations("zzqx", "k"))


NOW = 1_800_000_000


def _near(**over):
    base = {
        "stationId": ["A", "B", "C", "D"],
        "qcStatus": [1, 0, 1, 1],
        "updateTimeUtc": [NOW - 60, NOW - 60, NOW - 3600, NOW - 100],
        "distanceMi": [0.5, 0.6, 0.7, 0.8],
    }
    base.update(over)
    return base


def test_select_candidates_filters_and_orders():
    assert service.select_candidate_stations(_near(), NOW) == [("A", 0.5), ("D", 0.8)]


def test_select_candidates_tolerates_bad_arrays():
    assert service.select_candidate_stations({}, NOW) == []
    assert service.select_candidate_stations({"stationId": ["A"]}, NOW) == []
    short = _near(updateTimeUtc=[NOW], distanceMi=[0.5])
    assert service.select_candidate_stations(short, NOW) == [("A", 0.5)]
    nodist = _near(distanceMi=None)
    assert service.select_candidate_stations(nodist, NOW) == [("A", None), ("D", None)]


def _obs(sid, age_s=0):
    return CurrentObservation(
        stationId=sid,
        observationTime="t",
        observationEpoch=int(time.time()) - age_s,
        lat=1.0,
        lon=2.0,
        units="e",
    )


def test_current_by_location_skips_stale_observation(monkeypatch):
    cache.clear()
    near = _near(qcStatus=[1, 1, 1, 1], updateTimeUtc=[0] * 4)  # near-list times ignored

    async def fake_near(lat, lon, key):
        return near

    async def fake_pws(sid, units, key):
        return _obs(sid, age_s=2 * 3600 if sid == "A" else 60)

    monkeypatch.setattr(service, "fetch_near_stations", fake_near)
    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    obs = asyncio.run(service.fetch_current_by_location(5.0, 6.0, "e", "k"))
    assert obs.stationId == "B"
    cache.clear()


def test_current_by_location_falls_through(monkeypatch):
    cache.clear()
    near = _near(qcStatus=[1, 1, 1, 1], updateTimeUtc=[int(time.time())] * 4)

    async def fake_near(lat, lon, key):
        return near

    async def fake_pws(sid, units, key):
        if sid == "A":
            raise service.WeatherAPIError("none", 404)
        return _obs(sid)

    monkeypatch.setattr(service, "fetch_near_stations", fake_near)
    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    obs = asyncio.run(service.fetch_current_by_location(40.67, -73.98, "e", "k"))
    assert obs.stationId == "B" and obs.distanceMi == 0.6
    cache.clear()


def test_current_by_location_404_when_none(monkeypatch):
    cache.clear()

    async def fake_near(lat, lon, key):
        return _near(qcStatus=[0, 0, 0, 0])

    monkeypatch.setattr(service, "fetch_near_stations", fake_near)
    with pytest.raises(service.WeatherAPIError) as ei:
        asyncio.run(service.fetch_current_by_location(1.0, 2.0, "e", "k"))
    assert ei.value.status_code == 404
    cache.clear()


def test_current_by_location_max_three_attempts(monkeypatch):
    cache.clear()
    near = {
        "stationId": list("ABCDE"),
        "qcStatus": [1] * 5,
        "updateTimeUtc": [int(time.time())] * 5,
        "distanceMi": [1, 2, 3, 4, 5],
    }
    tried = []

    async def fake_near(lat, lon, key):
        return near

    async def fake_pws(sid, units, key):
        tried.append(sid)
        raise service.WeatherAPIError("none", 404)

    monkeypatch.setattr(service, "fetch_near_stations", fake_near)
    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    with pytest.raises(service.WeatherAPIError):
        asyncio.run(service.fetch_current_by_location(3.0, 4.0, "e", "k"))
    assert tried == ["A", "B", "C"]
    cache.clear()


def _client():
    app = FastAPI()
    app.include_router(routes.router)
    return TestClient(app)


def test_current_route_validation(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", "test")
    c = _client()
    assert c.get("/api/weather/current").status_code == 422
    assert c.get("/api/weather/current?lat=40.6").status_code == 422
    assert c.get("/api/weather/current?lon=-73").status_code == 422
    assert c.get("/api/weather/current?stationId=X&lat=1&lon=2").status_code == 422
    assert c.get("/api/weather/current?stationId=X&lat=1").status_code == 422
    assert c.get("/api/weather/locations/search?query=a").status_code == 422


def test_current_route_station_path_unchanged(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")

    async def fake_pws(sid, units, key):
        return _obs(sid)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    r = _client().get("/api/weather/current?stationId=KX1")
    assert r.status_code == 200
    assert r.json()["data"]["stationId"] == "KX1"
    assert r.json()["data"]["distanceMi"] is None
    cache.clear()


def test_select_candidates_age_filter_can_be_disabled():
    assert service.select_candidate_stations(_near(), NOW, None) == [
        ("A", 0.5),
        ("C", 0.7),
        ("D", 0.8),
    ]

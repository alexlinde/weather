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
            "city": ["New York City"] * n,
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
    assert r.city == "New York City"


def test_reshape_locations_neighborhood_and_empty():
    raw = _search_raw(1)
    raw["location"]["neighborhood"] = ["Park Slope"]
    r = service._reshape_locations(raw)[0]
    assert r.name == "Park Slope"
    assert r.context == "Brooklyn, New York, United States"
    assert r.city == "New York City"
    del raw["location"]["city"]  # upstream may omit it
    assert service._reshape_locations(raw)[0].city is None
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


def _obs(sid, age_s=0, temp=60.0, neighborhood=None):
    return CurrentObservation(
        stationId=sid,
        neighborhood=neighborhood,
        temp=temp,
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


def test_current_by_location_max_five_attempts(monkeypatch):
    cache.clear()
    near = {
        "stationId": list("ABCDEFG"),
        "qcStatus": [1] * 7,
        "updateTimeUtc": [int(time.time())] * 7,
        "distanceMi": [1, 2, 3, 4, 5, 6, 7],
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
    assert tried == ["A", "B", "C", "D", "E"]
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
    assert c.get("/api/weather/current?stationId=KX1&lat=1").status_code == 422
    assert c.get("/api/weather/current?stationId=KX1&lon=1").status_code == 422
    assert c.get("/api/weather/current?stationId=bad!id").status_code == 422
    assert c.get("/api/weather/current?stationId=bad!id&lat=1&lon=2").status_code == 422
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


# ── British units ("h"): fetched in metric, speeds converted to mph ────────


def _fake_fetch(monkeypatch, payload):
    calls = []

    async def fake(url, params):
        calls.append((url, dict(params)))
        return payload

    monkeypatch.setattr(service, "_weather_fetch", fake)
    return calls


PWS_METRIC = {
    "observations": [
        {
            "stationID": "KX1",
            "obsTimeLocal": "2026-12-12 10:00:00",
            "epoch": 1_800_000_000,
            "lat": 51.5,
            "lon": -0.1,
            "humidity": 80,
            "winddir": 225,
            "metric": {
                "temp": 10,
                "heatIndex": 10,
                "dewpt": 7,
                "windChill": 8,
                "windSpeed": 16,
                "windGust": 32,
                "pressure": 1013.2,
                "precipRate": 1.2,
                "precipTotal": 3.4,
                "elev": 20,
            },
        }
    ]
}


def test_fetch_current_pws_british(monkeypatch):
    calls = _fake_fetch(monkeypatch, PWS_METRIC)
    obs = asyncio.run(service.fetch_current_pws("KX1", "h", "k"))
    assert calls[0][1]["units"] == "m"
    assert obs.units == "h"
    assert obs.temp == 10 and obs.dewPoint == 7  # °C
    assert obs.pressure == 1013.2  # hPa
    assert obs.precipRate == 1.2 and obs.precipTotal == 3.4  # mm
    assert obs.windSpeed == 9.9 and obs.windGust == 19.9  # km/h -> mph


def test_fetch_current_pws_metric_unchanged(monkeypatch):
    calls = _fake_fetch(monkeypatch, PWS_METRIC)
    obs = asyncio.run(service.fetch_current_pws("KX1", "m", "k"))
    assert calls[0][1]["units"] == "m"
    assert obs.units == "m" and obs.windSpeed == 16 and obs.windGust == 32


def test_fetch_forecast_british(monkeypatch):
    raw = {
        "dayOfWeek": ["Monday"],
        "validTimeLocal": ["2026-05-30T07:00:00+0100"],
        "calendarDayTemperatureMax": [20],
        "calendarDayTemperatureMin": [9],
        "qpfRain": [5.1],
        "qpfSnow": [0],
        "daypart": [
            {
                "temperature": [20, 9],
                "windSpeed": [16, 8],
                "windDirectionCardinal": ["SW", "W"],
                "qpfRain": [3.0, 2.1],
                "qpfSnow": [0, 0],
            }
        ],
    }
    calls = _fake_fetch(monkeypatch, raw)
    days = asyncio.run(service.fetch_forecast(51.5, -0.1, "h", "k"))
    assert calls[0][1]["units"] == "m"
    d = days[0]
    assert d.tempHigh == 20 and d.dayTemp == 20 and d.nightTemp == 9  # °C
    assert d.dayRain == 3.0 and d.rain == 5.1  # mm
    assert d.dayWindSpeed == 9.9 and d.nightWindSpeed == 5.0  # mph
    assert d.dayWindDir == "SW"


def test_fetch_history_british(monkeypatch):
    payload = {
        "summaries": [
            {
                "obsTimeLocal": "2026-12-11 23:59:00",
                "humidityHigh": 95,
                "humidityLow": 60,
                "metric": {
                    "tempHigh": 12,
                    "tempLow": 4,
                    "tempAvg": 8,
                    "windspeedAvg": 10,
                    "windspeedHigh": 40,
                    "pressureMax": 1020.1,
                    "pressureMin": 1008.4,
                    "precipTotal": 7.6,
                },
            }
        ]
    }
    calls = _fake_fetch(monkeypatch, payload)
    days = asyncio.run(service.fetch_history("KX1", "h", "k"))
    assert calls[0][1]["units"] == "m"
    d = days[0]
    assert d.date == "2026-12-11"
    assert d.tempHigh == 12 and d.precipTotal == 7.6 and d.pressureMax == 1020.1
    assert d.windSpeedAvg == 6.2 and d.windSpeedHigh == 24.9  # mph


def test_current_route_british(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    calls = _fake_fetch(monkeypatch, PWS_METRIC)
    r = _client().get("/api/weather/current?stationId=KX1&units=h")
    assert r.status_code == 200
    d = r.json()["data"]
    assert d["units"] == "h" and d["temp"] == 10 and d["windSpeed"] == 9.9
    assert calls[0][1]["units"] == "m"
    # Cached per units: an "m" request is a separate entry with km/h.
    r = _client().get("/api/weather/current?stationId=KX1&units=m")
    assert r.json()["data"]["windSpeed"] == 16
    assert _client().get("/api/weather/current?stationId=KX1&units=x").status_code == 422
    cache.clear()


# ── Usable check, exclude, pinned fallback, nearby list ──────────────────────


def test_is_usable():
    now = time.time()
    assert service.is_usable(_obs("A"), now)
    assert not service.is_usable(_obs("A", age_s=31 * 60), now)
    assert not service.is_usable(_obs("A", temp=None), now)
    no_epoch = _obs("A").model_copy(update={"observationEpoch": None})
    assert not service.is_usable(no_epoch, now)


def _patch_near(monkeypatch, ids=tuple("ABCDEFGHIJ"), dists=None):
    n = len(ids)
    near = {
        "stationId": list(ids),
        "qcStatus": [1] * n,
        "updateTimeUtc": [0] * n,
        "distanceMi": dists or [float(i + 1) for i in range(n)],
    }

    async def fake_near(lat, lon, key):
        return near

    monkeypatch.setattr(service, "fetch_near_stations", fake_near)


def test_current_by_location_skips_station_without_temp(monkeypatch):
    cache.clear()
    _patch_near(monkeypatch)

    async def fake_pws(sid, units, key):
        return _obs(sid, temp=None if sid == "A" else 50.0)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    obs = asyncio.run(service.fetch_current_by_location(5.0, 6.0, "e", "k"))
    assert obs.stationId == "B"
    cache.clear()


def test_current_by_location_exclude(monkeypatch):
    cache.clear()
    _patch_near(monkeypatch)
    tried = []

    async def fake_pws(sid, units, key):
        tried.append(sid)
        return _obs(sid)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    obs = asyncio.run(service.fetch_current_by_location(5.0, 6.0, "e", "k", exclude="A"))
    assert obs.stationId == "B" and obs.distanceMi == 2.0
    assert "A" not in tried
    cache.clear()


def test_current_route_modes(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    _patch_near(monkeypatch)

    async def fake_pws(sid, units, key):
        return _obs(sid)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    c = _client()
    r = c.get("/api/weather/current?lat=1&lon=2").json()["data"]
    assert r["stationId"] == "A" and r["distanceMi"] == 1.0 and r["fallbackFrom"] is None
    r = c.get("/api/weather/current?stationId=KX1&lat=1&lon=2").json()["data"]
    assert r["stationId"] == "KX1" and r["fallbackFrom"] is None
    cache.clear()


def test_current_route_station_alone_returns_stale(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")

    async def fake_pws(sid, units, key):
        return _obs(sid, age_s=5 * 3600)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    r = _client().get("/api/weather/current?stationId=KX1")
    assert r.status_code == 200 and r.json()["data"]["stationId"] == "KX1"
    cache.clear()


def test_pinned_falls_back_when_stale(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    _patch_near(monkeypatch, ids=["KX1", "BBB"])

    async def fake_pws(sid, units, key):
        return _obs(sid, age_s=3600 if sid == "KX1" else 0)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    r = _client().get("/api/weather/current?stationId=KX1&lat=1&lon=2")
    d = r.json()["data"]
    assert r.status_code == 200
    assert d["stationId"] == "BBB"
    assert d["fallbackFrom"] == "KX1"
    cache.clear()


def test_pinned_falls_back_when_fetch_errors(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    _patch_near(monkeypatch)

    async def fake_pws(sid, units, key):
        if sid == "KX1":
            raise service.WeatherAPIError("gone", 404)
        return _obs(sid)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    d = _client().get("/api/weather/current?stationId=KX1&lat=1&lon=2").json()["data"]
    assert d["stationId"] == "A" and d["fallbackFrom"] == "KX1"
    cache.clear()


def test_pinned_fallback_failure_returns_pinned_stale(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    _patch_near(monkeypatch)

    async def fake_pws(sid, units, key):
        return _obs(sid, age_s=3600)  # everything stale

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    d = _client().get("/api/weather/current?stationId=KX1&lat=1&lon=2").json()["data"]
    assert d["stationId"] == "KX1" and d["fallbackFrom"] is None
    cache.clear()


def test_pinned_and_fallback_both_fail_raises_fallback_error(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    _patch_near(monkeypatch, ids="")

    async def fake_pws(sid, units, key):
        raise service.WeatherAPIError("gone", 502)

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    r = _client().get("/api/weather/current?stationId=KX1&lat=1&lon=2")
    assert r.status_code == 404  # the fallback's "no station found"
    cache.clear()


def test_stations_near_order_and_failure(monkeypatch):
    cache.clear()
    monkeypatch.setenv("WU_API_KEY", "test")
    _patch_near(monkeypatch)  # 10 stations, only 8 listed
    calls = []

    async def fake_pws(sid, units, key):
        calls.append(sid)
        if sid == "B":
            raise service.WeatherAPIError("gone", 404)
        if sid == "C":
            return _obs(sid, age_s=3600)
        if sid == "D":
            return _obs(sid, temp=None)
        return _obs(sid, neighborhood=f"N{sid}")

    monkeypatch.setattr(service, "fetch_current_pws", fake_pws)
    r = _client().get("/api/weather/stations/near?lat=1&lon=2")
    assert r.status_code == 200
    rows = r.json()["data"]
    assert [x["stationId"] for x in rows] == list("ABCDEFGH")
    assert [x["distanceMi"] for x in rows] == [float(i) for i in range(1, 9)]
    by = {x["stationId"]: x for x in rows}
    assert by["A"]["reporting"] is True and by["A"]["neighborhood"] == "NA"
    assert by["B"]["reporting"] is False and by["B"]["temp"] is None
    assert by["B"]["observationEpoch"] is None
    assert by["C"]["reporting"] is False and by["C"]["temp"] == 60.0
    assert by["D"]["reporting"] is False
    assert sorted(calls) == list("ABCDEFGH")
    assert _client().get("/api/weather/stations/near?lat=95&lon=2").status_code == 422
    cache.clear()


# ── Reverse geocode: /locations/point ────────────────────────────────────────


def _point_raw(**over):
    loc = {
        "latitude": 39.33,
        "longitude": -120.181,
        "displayName": "Historic Truckee",
        "neighborhood": "Church Street",
        "city": "Truckee",
        "adminDistrict": "California",
        "country": "United States",
        "ianaTimeZone": "America/Los_Angeles",
        "placeId": "abc123",
    }
    loc.update(over)
    return {"location": loc}


def test_locations_point_happy_path_uses_requested_coords(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", "test")
    cache.clear()
    seen = {}

    async def fake(url, params):
        seen.update(params, url=url)
        return _point_raw()

    monkeypatch.setattr(service, "_weather_fetch", fake)
    r = _client().get("/api/weather/locations/point?lat=39.331&lon=-120.17")
    assert r.status_code == 200
    data = r.json()["data"]
    assert len(data) == 1
    assert data[0]["name"] == "Church Street"
    assert data[0]["context"] == "Historic Truckee, California, United States"
    assert data[0]["city"] == "Truckee"
    assert data[0]["lat"] == 39.331 and data[0]["lon"] == -120.17
    assert data[0]["timezone"] == "America/Los_Angeles"
    assert data[0]["placeId"] == "abc123"
    assert seen["url"].endswith("/v3/location/point")
    assert seen["geocode"] == "39.331,-120.17"


def test_locations_point_no_neighborhood_uses_display(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", "test")
    cache.clear()

    async def fake(url, params):
        return _point_raw(neighborhood=None, displayName="Truckee", city=None)

    monkeypatch.setattr(service, "_weather_fetch", fake)
    d = _client().get("/api/weather/locations/point?lat=39.33&lon=-120.18").json()["data"]
    assert d[0]["name"] == "Truckee"
    assert d[0]["city"] is None
    assert d[0]["context"] == "California, United States"


def test_locations_point_404_is_empty_other_errors_propagate(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", "test")
    cache.clear()

    async def nf(url, params):
        raise service.WeatherAPIError("HTTP 404", 404)

    monkeypatch.setattr(service, "_weather_fetch", nf)
    r = _client().get("/api/weather/locations/point?lat=0&lon=0")
    assert r.status_code == 200 and r.json() == {"data": []}

    cache.clear()

    async def boom(url, params):
        raise service.WeatherAPIError("HTTP 500", 500)

    monkeypatch.setattr(service, "_weather_fetch", boom)
    assert _client().get("/api/weather/locations/point?lat=1&lon=1").status_code == 500


def test_locations_point_validation(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", "test")
    c = _client()
    for q in ("", "?lat=40", "?lon=40", "?lat=91&lon=0", "?lat=-91&lon=0",
              "?lat=0&lon=181", "?lat=0&lon=-181", "?lat=x&lon=0"):
        assert c.get(f"/api/weather/locations/point{q}").status_code == 422, q


def test_locations_point_cache_hit_rounds_to_2_decimals(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", "test")
    cache.clear()
    calls = []

    async def fake(url, params):
        calls.append(params["geocode"])
        return _point_raw()

    monkeypatch.setattr(service, "_weather_fetch", fake)
    c = _client()
    c.get("/api/weather/locations/point?lat=39.331&lon=-120.171")
    c.get("/api/weather/locations/point?lat=39.334&lon=-120.174")
    assert len(calls) == 1
    c.get("/api/weather/locations/point?lat=39.35&lon=-120.17")
    assert len(calls) == 2


# ── _weather_fetch: empty / non-JSON upstream bodies ─────────────────────────


import httpx  # noqa: E402


class _FakeClient:
    def __init__(self, response):
        self._response = response

    async def get(self, url, params=None):
        return self._response


@pytest.mark.parametrize(
    "response, status",
    [
        (httpx.Response(204), 404),
        (httpx.Response(200, content=b""), 404),
        (httpx.Response(200, content=b"<html>oops</html>"), 502),
    ],
)
def test_weather_fetch_empty_or_invalid_body(monkeypatch, response, status):
    monkeypatch.setattr(service, "_client", _FakeClient(response))
    with pytest.raises(service.WeatherAPIError) as info:
        asyncio.run(service._weather_fetch("https://example.invalid", {}))
    assert info.value.status_code == status

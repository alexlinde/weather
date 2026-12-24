"""Weather Company / Weather Underground upstream client + reshaping.

Port of the original ``weather.service.ts``. Flattens TWC's unit-specific
sub-objects (imperial/metric) into the flat shapes defined in ``schemas.py``.

British units (``"h"``: mph and miles for speed and distance, metric for the
rest) are not requested from upstream (no reliance on TWC's ``uk_hybrid``
payloads): the data is fetched in metric and the speed fields are converted
here (km/h -> mph). None of the fields we return is a distance.
"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from . import cache
from .schemas import (
    CurrentObservation,
    ForecastDay,
    HistoryDay,
    LocationResult,
    NearbyStation,
    Units,
)

BASE_URL = "https://api.weather.com"

_UNIT_KEY_MAP: dict[str, str] = {"e": "imperial", "m": "metric"}
# Sub-objects a PWS payload may carry (dropped before flattening).
_PWS_UNIT_KEYS = ("imperial", "metric", "uk_hybrid", "metric_si")

KMH_PER_MPH = 1.609344


def upstream_units(units: Units) -> str:
    """The units to request from the Weather Company: British comes from metric."""
    return "m" if units == "h" else units


def speed_out(v: Any, units: Units) -> Optional[float]:
    """An upstream speed (in ``upstream_units``) in the request units: km/h -> mph for "h"."""
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        return None
    return round(v / KMH_PER_MPH, 1) if units == "h" else v

# Shared client (connection pooling). gzip is requested for the large payloads.
_client = httpx.AsyncClient(
    timeout=httpx.Timeout(15.0),
    headers={"Accept-Encoding": "gzip"},
)


class WeatherAPIError(Exception):
    def __init__(self, message: str, status_code: int = 500) -> None:
        super().__init__(message)
        self.status_code = status_code


async def _weather_fetch(url: str, params: dict[str, str]) -> Any:
    try:
        res = await _client.get(url, params=params)
    except httpx.HTTPError as exc:  # network/timeout
        raise WeatherAPIError(f"Upstream request failed: {exc}", 502) from exc

    if res.status_code >= 400:
        body = res.text[:200] if res.text else ""
        raise WeatherAPIError(
            f"HTTP {res.status_code} from Weather API: {body}", res.status_code
        )
    # TWC answers 204 with an empty body when there is no data (e.g. a PWS that
    # isn't reporting); treat that, and any non-JSON body, as an API error so
    # callers' per-station fallbacks apply instead of a 500.
    if res.status_code == 204 or not res.content:
        raise WeatherAPIError("No data from Weather API.", 404)
    try:
        return res.json()
    except ValueError as exc:
        raise WeatherAPIError("Invalid JSON from Weather API.", 502) from exc


# ── Current PWS observations ─────────────────────────────────────────────────


async def fetch_current_pws(
    station_id: str, units: Units, api_key: str
) -> CurrentObservation:
    data = await _weather_fetch(
        f"{BASE_URL}/v2/pws/observations/current",
        {
            "stationId": station_id,
            "format": "json",
            "units": upstream_units(units),
            "apiKey": api_key,
        },
    )

    observations = data.get("observations") if isinstance(data, dict) else None
    if not observations:
        raise WeatherAPIError(
            f"No current observations for PWS {station_id}.", 404
        )

    obs: dict[str, Any] = dict(observations[0])
    unit_key = _UNIT_KEY_MAP[upstream_units(units)]
    unit_data = obs.get(unit_key) or {}

    # Drop all unit sub-objects, then merge the relevant one flat.
    for key in _PWS_UNIT_KEYS:
        obs.pop(key, None)
    flat: dict[str, Any] = {**obs, **unit_data}

    feels_like = flat.get("heatIndex")
    if feels_like is None:
        feels_like = flat.get("windChill")

    return CurrentObservation(
        stationId=flat.get("stationID") or station_id,
        neighborhood=flat.get("neighborhood"),
        observationTime=flat.get("obsTimeLocal")
        or datetime.now(timezone.utc).isoformat(),
        observationEpoch=flat.get("epoch"),
        lat=flat.get("lat"),
        lon=flat.get("lon"),
        temp=flat.get("temp"),
        feelsLike=feels_like,
        dewPoint=flat.get("dewpt"),
        humidity=flat.get("humidity"),
        pressure=flat.get("pressure"),
        precipRate=flat.get("precipRate"),
        precipTotal=flat.get("precipTotal"),
        windSpeed=speed_out(flat.get("windSpeed"), units),
        windDir=flat.get("winddir"),
        windGust=speed_out(flat.get("windGust"), units),
        uv=flat.get("uv"),
        solarRadiation=flat.get("solarRadiation"),
        units=units,
    )


# ── Nearby PWS stations (lat/lon → current conditions) ───────────────────────

MAX_STATION_AGE_S = 30 * 60
# Freshness limit applied to /v3/location/near ``updateTimeUtc`` when selecting
# candidates. Disabled (None): verified live that ``updateTimeUtc`` in the near
# list lags hours behind stations whose current observation is seconds old.
# Freshness is instead enforced on the observation's own ``epoch`` (see
# ``fetch_current_by_location``).
NEAR_MAX_AGE_S: Optional[float] = None
MAX_STATION_ATTEMPTS = 5
NEARBY_LIST_SIZE = 8


async def fetch_near_stations(lat: float, lon: float, api_key: str) -> dict[str, Any]:
    """Raw ``location`` object of /v3/location/near (parallel arrays)."""
    raw = await _weather_fetch(
        f"{BASE_URL}/v3/location/near",
        {
            "geocode": f"{lat},{lon}",
            "product": "pws",
            "format": "json",
            "apiKey": api_key,
        },
    )
    loc = raw.get("location") if isinstance(raw, dict) else None
    return loc if isinstance(loc, dict) else {}


def select_candidate_stations(
    near_raw: dict[str, Any],
    now_epoch: float,
    max_age_s: Optional[float] = MAX_STATION_AGE_S,
) -> list[tuple[str, Optional[float]]]:
    """Pick usable stations from a /v3/location/near ``location`` object.

    Keeps upstream (distance) order; requires qcStatus == 1 and, unless
    ``max_age_s`` is None, an update within ``max_age_s``. Tolerates missing or short parallel arrays.
    Returns ``[(stationId, distanceMi)]``.
    """

    def col(field: str) -> list[Any]:
        arr = near_raw.get(field) if isinstance(near_raw, dict) else None
        return arr if isinstance(arr, list) else []

    ids = col("stationId")
    qc = col("qcStatus")
    updated = col("updateTimeUtc")
    dist = col("distanceMi")

    out: list[tuple[str, Optional[float]]] = []
    for i, sid in enumerate(ids):
        if not sid or i >= len(qc) or qc[i] != 1:
            continue
        if max_age_s is not None:
            ts = updated[i] if i < len(updated) else None
            if not isinstance(ts, (int, float)) or now_epoch - ts > max_age_s:
                continue
        d = dist[i] if i < len(dist) else None
        out.append((sid, float(d) if isinstance(d, (int, float)) else None))
    return out


def is_usable(obs: CurrentObservation, now: float) -> bool:
    """A station is usable when its observation is fresh and carries a temperature."""
    epoch = obs.observationEpoch
    if epoch is None or now - epoch > MAX_STATION_AGE_S:
        return False
    return obs.temp is not None


async def get_current_cached(
    station_id: str, units: Units, api_key: str
) -> CurrentObservation:
    """One station's current observation through the shared 300 s cache."""
    return await cache.with_cache(
        f"current:{station_id}:{units}",
        300,
        lambda: fetch_current_pws(station_id, units, api_key),
    )


async def get_near_cached(lat: float, lon: float, api_key: str) -> dict[str, Any]:
    """The raw near list (24 h cache); freshness is evaluated per request."""
    return await cache.with_cache(
        f"near:{lat:.3f}:{lon:.3f}",
        86400,
        lambda: fetch_near_stations(lat, lon, api_key),
    )


async def fetch_current_by_location(
    lat: float,
    lon: float,
    units: Units,
    api_key: str,
    exclude: Optional[str] = None,
) -> CurrentObservation:
    near = await get_near_cached(lat, lon, api_key)
    candidates = [
        c
        for c in select_candidate_stations(near, time.time(), NEAR_MAX_AGE_S)
        if c[0] != exclude
    ][:MAX_STATION_ATTEMPTS]
    for station_id, distance_mi in candidates:
        try:
            obs = await get_current_cached(station_id, units, api_key)
        except WeatherAPIError:
            continue
        if not is_usable(obs, time.time()):
            continue  # stale or no temperature; try the next one
        return obs.model_copy(update={"distanceMi": distance_mi})
    raise WeatherAPIError("No fresh nearby weather station found for this location.", 404)


async def fetch_current_pinned(
    station_id: str, lat: float, lon: float, units: Units, api_key: str
) -> CurrentObservation:
    """The pinned station if usable, else the nearest usable one (``fallbackFrom``)."""
    pinned: Optional[CurrentObservation] = None
    pinned_error: Optional[WeatherAPIError] = None
    try:
        pinned = await get_current_cached(station_id, units, api_key)
    except WeatherAPIError as exc:
        pinned_error = exc
    if pinned is not None and is_usable(pinned, time.time()):
        return pinned
    try:
        obs = await fetch_current_by_location(
            lat, lon, units, api_key, exclude=station_id
        )
    except WeatherAPIError as exc:
        if pinned is not None:
            return pinned
        raise
    return obs.model_copy(update={"fallbackFrom": station_id})


async def fetch_nearby_stations(
    lat: float, lon: float, units: Units, api_key: str
) -> list[NearbyStation]:
    """The nearest QC-passing stations with their current state, in distance order."""
    near = await get_near_cached(lat, lon, api_key)
    candidates = select_candidate_stations(near, time.time(), NEAR_MAX_AGE_S)[
        :NEARBY_LIST_SIZE
    ]

    async def one(sid: str) -> Optional[CurrentObservation]:
        try:
            return await get_current_cached(sid, units, api_key)
        except WeatherAPIError:
            return None

    observations = await asyncio.gather(*(one(sid) for sid, _ in candidates))
    now = time.time()
    out: list[NearbyStation] = []
    for (sid, distance_mi), obs in zip(candidates, observations):
        out.append(
            NearbyStation(
                stationId=sid,
                neighborhood=obs.neighborhood if obs else None,
                distanceMi=distance_mi,
                observationEpoch=obs.observationEpoch if obs else None,
                temp=obs.temp if obs else None,
                reporting=bool(obs and is_usable(obs, now)),
                units=units,
            )
        )
    return out


# ── Location search ──────────────────────────────────────────────────────────

MAX_SEARCH_RESULTS = 10


async def search_locations(query: str, api_key: str) -> list[LocationResult]:
    # No ``locationType`` filter: verified live that omitting it returns a mix of
    # city / locality / neighborhood / postal results. ``locationType=city``
    # misses postal codes ("11215" -> 404) and neighborhoods ("Park Slope").
    try:
        raw = await _weather_fetch(
            f"{BASE_URL}/v3/location/search",
            {
                "query": query,
                "format": "json",
                "language": "en-US",
                "apiKey": api_key,
            },
        )
    except WeatherAPIError as exc:
        if exc.status_code == 404:  # upstream 404 == no results
            return []
        raise
    return _reshape_locations(raw if isinstance(raw, dict) else {})


def _reshape_locations(raw: dict[str, Any]) -> list[LocationResult]:
    loc = raw.get("location")
    if not isinstance(loc, dict):
        return []

    def get(field: str, i: int) -> Any:
        arr = loc.get(field)
        return arr[i] if isinstance(arr, list) and i < len(arr) else None

    n = len(loc.get("latitude") or [])
    out: list[LocationResult] = []
    for i in range(n):
        result = _location_result(
            lat=get("latitude", i),
            lon=get("longitude", i),
            display=get("displayName", i),
            neighborhood=get("neighborhood", i),
            city=get("city", i),
            admin=get("adminDistrict", i),
            country=get("country", i),
            timezone=get("ianaTimeZone", i),
            place_id=get("placeId", i),
        )
        if result is None:
            continue
        out.append(result)
        if len(out) >= MAX_SEARCH_RESULTS:
            break
    return out


def _location_result(
    *,
    lat: Any,
    lon: Any,
    display: Any,
    neighborhood: Any,
    city: Any,
    admin: Any,
    country: Any,
    timezone: Any,
    place_id: Any,
) -> Optional[LocationResult]:
    """One LocationResult from scalar fields (shared by search and point lookup)."""
    name = neighborhood or display
    if lat is None or lon is None or not name:
        return None
    # For neighborhoods displayName is the parent city ("Brooklyn"); keep
    # it as context: "Brooklyn, New York, United States".
    parts: list[str] = []
    for part in (display if neighborhood else None, admin, country):
        if part and part != name and part not in parts:
            parts.append(part)
    return LocationResult(
        name=name,
        context=", ".join(parts) or None,
        city=city or None,
        lat=lat,
        lon=lon,
        timezone=timezone,
        placeId=place_id,
    )


async def locate_point(lat: float, lon: float, api_key: str) -> list[LocationResult]:
    """Reverse geocode (``/v3/location/point``): 0 or 1 results, at the requested
    coordinates (not upstream's snapped ones)."""
    try:
        raw = await _weather_fetch(
            f"{BASE_URL}/v3/location/point",
            {
                "geocode": f"{lat},{lon}",
                "language": "en-US",
                "format": "json",
                "apiKey": api_key,
            },
        )
    except WeatherAPIError as exc:
        if exc.status_code == 404:  # upstream 404 == nothing here
            return []
        raise
    loc = raw.get("location") if isinstance(raw, dict) else None
    if not isinstance(loc, dict):
        return []
    result = _location_result(
        lat=lat,
        lon=lon,
        display=loc.get("displayName"),
        neighborhood=loc.get("neighborhood"),
        city=loc.get("city"),
        admin=loc.get("adminDistrict"),
        country=loc.get("country"),
        timezone=loc.get("ianaTimeZone"),
        place_id=loc.get("placeId"),
    )
    return [result] if result else []


# ── 5-day forecast ───────────────────────────────────────────────────────────


async def fetch_forecast(
    lat: float, lon: float, units: Units, api_key: str
) -> list[ForecastDay]:
    raw = await _weather_fetch(
        f"{BASE_URL}/v3/wx/forecast/daily/5day",
        {
            "geocode": f"{lat},{lon}",
            "format": "json",
            "units": upstream_units(units),
            "language": "en-US",
            "apiKey": api_key,
        },
    )
    return _reshape_forecast(raw if isinstance(raw, dict) else {}, units)


def _reshape_forecast(raw: dict[str, Any], units: Units = "e") -> list[ForecastDay]:
    """``raw`` is in ``upstream_units(units)``; speeds come out in *units*."""
    day_of_week = raw.get("dayOfWeek") or []
    num_days = len(day_of_week)
    if num_days == 0:
        return []

    # daypart is a single-element array in the TWC response.
    daypart_raw = raw.get("daypart")
    if isinstance(daypart_raw, list):
        daypart = daypart_raw[0] if daypart_raw else {}
    else:
        daypart = daypart_raw or {}

    def get(field: str, i: int) -> Any:
        arr = raw.get(field)
        return arr[i] if isinstance(arr, list) and i < len(arr) else None

    def get_dp(field: str, offset: int) -> Any:
        arr = daypart.get(field) if isinstance(daypart, dict) else None
        return arr[offset] if isinstance(arr, list) and offset < len(arr) else None

    days: list[ForecastDay] = []
    for i in range(num_days):
        day_idx = 2 * i
        night_idx = 2 * i + 1
        valid = get("validTimeLocal", i) or ""
        days.append(
            ForecastDay(
                dayOfWeek=get("dayOfWeek", i) or "",
                validDate=valid[:10],
                dayIcon=get_dp("iconCode", day_idx),
                dayPhrase=get_dp("wxPhraseLong", day_idx),
                dayPrecipChance=get_dp("precipChance", day_idx),
                dayTemp=get_dp("temperature", day_idx),
                dayHumidity=get_dp("relativeHumidity", day_idx),
                dayWindSpeed=speed_out(get_dp("windSpeed", day_idx), units),
                dayWindDir=get_dp("windDirectionCardinal", day_idx),
                dayRain=get_dp("qpfRain", day_idx),
                daySnow=get_dp("qpfSnow", day_idx),
                daySnowRange=get_dp("snowRange", day_idx) or None,
                nightIcon=get_dp("iconCode", night_idx),
                nightPhrase=get_dp("wxPhraseLong", night_idx),
                nightPrecipChance=get_dp("precipChance", night_idx),
                nightTemp=get_dp("temperature", night_idx),
                nightHumidity=get_dp("relativeHumidity", night_idx),
                nightWindSpeed=speed_out(get_dp("windSpeed", night_idx), units),
                nightWindDir=get_dp("windDirectionCardinal", night_idx),
                nightRain=get_dp("qpfRain", night_idx),
                nightSnow=get_dp("qpfSnow", night_idx),
                nightSnowRange=get_dp("snowRange", night_idx) or None,
                tempHigh=get("calendarDayTemperatureMax", i),
                tempLow=get("calendarDayTemperatureMin", i),
                rain=get("qpfRain", i),
                snow=get("qpfSnow", i),
                sunrise=get("sunriseTimeLocal", i),
                sunset=get("sunsetTimeLocal", i),
                moonPhase=get("moonPhase", i),
                # Empty string or null on days without a moonrise / moonset.
                moonrise=get("moonriseTimeLocal", i) or None,
                moonset=get("moonsetTimeLocal", i) or None,
            )
        )
    return days


# ── 7-day PWS history ────────────────────────────────────────────────────────


async def fetch_history(
    station_id: str, units: Units, api_key: str
) -> list[HistoryDay]:
    data = await _weather_fetch(
        f"{BASE_URL}/v2/pws/dailysummary/7day",
        {
            "stationId": station_id,
            "format": "json",
            "units": upstream_units(units),
            "apiKey": api_key,
        },
    )

    summaries = data.get("summaries") or [] if isinstance(data, dict) else []
    unit_key = _UNIT_KEY_MAP[upstream_units(units)]

    out: list[HistoryDay] = []
    for s in summaries:
        obs: dict[str, Any] = dict(s)
        unit_data = obs.get(unit_key) or {}
        for key in _PWS_UNIT_KEYS:
            obs.pop(key, None)
        flat: dict[str, Any] = {**obs, **unit_data}

        date = ""
        obs_local = flat.get("obsTimeLocal")
        if isinstance(obs_local, str) and obs_local:
            date = obs_local[:10]
        elif flat.get("epoch"):
            date = (
                datetime.fromtimestamp(flat["epoch"], tz=timezone.utc)
                .isoformat()[:10]
            )

        out.append(
            HistoryDay(
                date=date,
                tempHigh=flat.get("tempHigh"),
                tempLow=flat.get("tempLow"),
                tempAvg=flat.get("tempAvg"),
                precipTotal=flat.get("precipTotal"),
                humidityHigh=flat.get("humidityHigh"),
                humidityLow=flat.get("humidityLow"),
                windSpeedAvg=speed_out(flat.get("windspeedAvg"), units),
                windSpeedHigh=speed_out(flat.get("windspeedHigh"), units),
                pressureMax=flat.get("pressureMax"),
                pressureMin=flat.get("pressureMin"),
            )
        )
    return out

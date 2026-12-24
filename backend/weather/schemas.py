"""Pydantic models for the weather proxy.

These mirror ``packages/shared/schemas/weather.schema.ts`` (the shared TS/Zod
contract). They drive FastAPI's OpenAPI document, from which the frontend's TS
types are generated (``pnpm gen:types``).
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

# "e" imperial, "m" metric, "h" British: mph and miles for speed and distance,
# metric for everything else (computed by the backend from metric upstream data).
Units = Literal["e", "m", "h"]


# ── Current PWS observation ──────────────────────────────────────────────────


class CurrentObservation(BaseModel):
    stationId: str
    neighborhood: Optional[str] = None
    observationTime: str
    # Unix epoch seconds of the observation (UTC); lets clients show age.
    observationEpoch: Optional[int] = None
    lat: float
    lon: float
    # Temperature
    temp: Optional[float] = None
    feelsLike: Optional[float] = None
    dewPoint: Optional[float] = None
    # Humidity & pressure
    humidity: Optional[float] = None
    pressure: Optional[float] = None
    # Precipitation
    precipRate: Optional[float] = None
    precipTotal: Optional[float] = None
    # Wind
    windSpeed: Optional[float] = None
    windDir: Optional[float] = None
    windGust: Optional[float] = None
    # Solar / UV
    uv: Optional[float] = None
    solarRadiation: Optional[float] = None
    units: Units
    # Set only when resolved from lat/lon (distance to the chosen station).
    distanceMi: Optional[float] = None
    fallbackFrom: Optional[str] = Field(
        default=None,
        description=(
            "Set when the requested (pinned) station was offline, stale or had no "
            "temperature and this nearby station was substituted; holds the pinned id."
        ),
    )


class NearbyStation(BaseModel):
    stationId: str
    neighborhood: Optional[str] = None
    distanceMi: Optional[float] = None
    observationEpoch: Optional[int] = None
    temp: Optional[float] = None
    # Fresh observation with a temperature (what automatic selection would accept).
    reporting: bool
    units: Units


class NearbyStationsResponse(BaseModel):
    data: list[NearbyStation]


class CurrentObservationResponse(BaseModel):
    data: CurrentObservation


# ── Location search ──────────────────────────────────────────────────────────


class LocationResult(BaseModel):
    name: str
    context: Optional[str] = None
    # The city itself: ``name`` is often a neighborhood or street.
    city: Optional[str] = None
    lat: float
    lon: float
    timezone: Optional[str] = None
    placeId: Optional[str] = None


class LocationSearchResponse(BaseModel):
    data: list[LocationResult]


# ── 5-day forecast ───────────────────────────────────────────────────────────


class ForecastDay(BaseModel):
    dayOfWeek: str
    validDate: str
    # Day period
    dayIcon: Optional[int] = None
    dayPhrase: Optional[str] = None
    dayPrecipChance: Optional[float] = None
    dayTemp: Optional[float] = None
    dayHumidity: Optional[float] = None
    dayWindSpeed: Optional[float] = None
    dayWindDir: Optional[str] = None
    # Forecast amounts for the day part: rain in in / mm, snow depth in in / cm,
    # snowRange as the forecast states it ("< 1", "~ 1", "1-3"), null when none given.
    dayRain: Optional[float] = None
    daySnow: Optional[float] = None
    daySnowRange: Optional[str] = None
    # Night period
    nightIcon: Optional[int] = None
    nightPhrase: Optional[str] = None
    nightPrecipChance: Optional[float] = None
    nightTemp: Optional[float] = None
    nightHumidity: Optional[float] = None
    nightWindSpeed: Optional[float] = None
    nightWindDir: Optional[str] = None
    nightRain: Optional[float] = None
    nightSnow: Optional[float] = None
    nightSnowRange: Optional[str] = None
    # Day-level
    tempHigh: Optional[float] = None
    tempLow: Optional[float] = None
    # Calendar-day totals: rain in in / mm, snow depth in in / cm.
    rain: Optional[float] = None
    snow: Optional[float] = None
    sunrise: Optional[str] = None
    sunset: Optional[str] = None
    moonPhase: Optional[str] = None
    # Null when the moon does not rise (or set) on that calendar day.
    moonrise: Optional[str] = None
    moonset: Optional[str] = None


class ForecastResponse(BaseModel):
    data: list[ForecastDay]


# ── 7-day PWS history ────────────────────────────────────────────────────────


class HistoryDay(BaseModel):
    date: str
    tempHigh: Optional[float] = None
    tempLow: Optional[float] = None
    tempAvg: Optional[float] = None
    precipTotal: Optional[float] = None
    humidityHigh: Optional[float] = None
    humidityLow: Optional[float] = None
    windSpeedAvg: Optional[float] = None
    windSpeedHigh: Optional[float] = None
    pressureMax: Optional[float] = None
    pressureMin: Optional[float] = None


class HistoryResponse(BaseModel):
    data: list[HistoryDay]


# ── NWS hourly forecast + station observed overlay ──────────────────────────


class HourlyPoint(BaseModel):
    """One forecast hour (NWS gridded data), in the request units."""

    # Hour start at the location ("2026-12-12T13:00:00-08:00"; UTC "Z" without a zone).
    time: str
    temp: Optional[float] = None  # °F / °C
    dewPoint: Optional[float] = None  # °F / °C
    skyCover: Optional[float] = None  # %
    windSpeed: Optional[float] = None  # mph (e, h) / km/h (m)
    windGust: Optional[float] = None  # mph (e, h) / km/h (m)
    windDir: Optional[float] = None  # degrees (from)
    pop: Optional[float] = None  # probability of precipitation, %
    # The hour's share of the NWS period amounts, spread evenly over each
    # period: liquid-equivalent precipitation in in / mm (includes snow's
    # water), snowfall depth in in / cm.
    precip: Optional[float] = None
    snow: Optional[float] = None
    # NWS weather text, e.g. "Chance light rain"; null when none.
    weather: Optional[str] = None


class AmountPeriod(BaseModel):
    """An NWS amount period as issued (QPF is usually 6 h)."""

    start: str
    hours: float
    amount: Optional[float] = None


class ObservedHour(BaseModel):
    """The station's aggregate for one clock hour, in the request units."""

    # Hour start (same convention as HourlyPoint.time).
    time: str
    # Time of the hour's last observation.
    obsTime: str
    temp: Optional[float] = None  # hourly average
    tempHigh: Optional[float] = None
    tempLow: Optional[float] = None
    dewPoint: Optional[float] = None  # hourly average
    windSpeed: Optional[float] = None  # hourly average
    windGust: Optional[float] = None  # hourly max
    windDir: Optional[float] = None
    precip: Optional[float] = None  # precipitation in the hour, in / mm


class HourlyForecast(BaseModel):
    source: Literal["NWS"] = "NWS"
    office: str
    gridX: int
    gridY: int
    # When NWS issued this grid (ISO 8601 UTC).
    updateTime: Optional[str] = None
    # When the backend fetched it from api.weather.gov (ISO 8601 UTC).
    fetchedAt: str
    # True when api.weather.gov failed and this is the last good copy.
    stale: bool = False
    timeZone: Optional[str] = None
    units: Units
    # From up to 24 h ago (as far back as the grid goes) to the end of the grid (~7 days).
    hours: list[HourlyPoint]
    precipPeriods: list[AmountPeriod] = Field(default_factory=list)
    snowPeriods: list[AmountPeriod] = Field(default_factory=list)
    # Station observed history (past 24 h), when a stationId was given and it loaded.
    stationId: Optional[str] = None
    observed: Optional[list[ObservedHour]] = None
    observedStale: bool = False


class HourlyForecastResponse(BaseModel):
    # False when the point is outside NWS coverage (data is then null).
    covered: bool
    data: Optional[HourlyForecast] = None


class ForecastLogGrid(BaseModel):
    key: str
    issuances: int
    bytes: int
    latestUpdateTime: Optional[str] = None
    lastRequested: Optional[str] = None


class ForecastLogStation(BaseModel):
    stationId: str
    hours: int
    bytes: int
    latest: Optional[str] = None
    lastRequested: Optional[str] = None


class ForecastLogStats(BaseModel):
    enabled: bool
    grids: list[ForecastLogGrid]
    stations: list[ForecastLogStation]
    totalBytes: int

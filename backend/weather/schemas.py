"""Pydantic models for the weather proxy.

These mirror ``packages/shared/schemas/weather.schema.ts`` (the shared TS/Zod
contract). They drive FastAPI's OpenAPI document, from which the frontend's TS
types are generated (``pnpm gen:types``).
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

Units = Literal["e", "m"]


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


class CurrentObservationResponse(BaseModel):
    data: CurrentObservation


# ── Location search ──────────────────────────────────────────────────────────


class LocationResult(BaseModel):
    name: str
    context: Optional[str] = None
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

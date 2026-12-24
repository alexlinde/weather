"""FastAPI routes for the weather proxy: /api/weather/{current,forecast,history,hourly}."""

from __future__ import annotations

import asyncio
import os
import time
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from . import cache, forecast_log, nws, service
from .schemas import (
    CurrentObservationResponse,
    ForecastLogStats,
    ForecastResponse,
    HistoryResponse,
    HourlyForecast,
    HourlyForecastResponse,
    LocationSearchResponse,
    NearbyStationsResponse,
    Units,
)

router = APIRouter(prefix="/api/weather", tags=["weather"])


def _api_key() -> str:
    key = os.getenv("WU_API_KEY", "")
    if not key:
        raise HTTPException(
            status_code=503,
            detail="WU_API_KEY is not configured on the server.",
        )
    return key


def validate_current_params(
    station_id: Optional[str], lat: Optional[float], lon: Optional[float]
) -> None:
    """Three modes: stationId alone, lat+lon alone, or all three (pinned with fallback)."""
    has_lat, has_lon = lat is not None, lon is not None
    if has_lat != has_lon:
        raise HTTPException(status_code=422, detail="lat and lon must be given together.")
    if station_id is None and not has_lat:
        raise HTTPException(
            status_code=422,
            detail="Provide stationId, lat+lon, or all three.",
        )
    if station_id is not None and not nws.valid_station(station_id):
        raise HTTPException(status_code=422, detail="Invalid stationId.")


@router.get("/current", response_model=CurrentObservationResponse)
async def current(
    stationId: Optional[str] = Query(None, min_length=1),
    lat: Optional[float] = Query(None, ge=-90, le=90),
    lon: Optional[float] = Query(None, ge=-180, le=180),
    units: Units = "e",
) -> CurrentObservationResponse:
    """stationId alone: that station, whatever its age. lat+lon: nearest usable
    station. All three: the pinned station, or the nearest usable one with
    ``fallbackFrom`` set when the pinned one is stale / offline / has no temp."""
    validate_current_params(stationId, lat, lon)
    api_key = _api_key()
    try:
        if stationId is not None and lat is not None and lon is not None:
            data = await service.fetch_current_pinned(stationId, lat, lon, units, api_key)
        elif stationId is not None:
            data = await service.get_current_cached(stationId, units, api_key)
        else:
            assert lat is not None and lon is not None
            data = await service.fetch_current_by_location(lat, lon, units, api_key)
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return CurrentObservationResponse(data=data)


@router.get("/stations/near", response_model=NearbyStationsResponse)
async def stations_near(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    units: Units = "e",
) -> NearbyStationsResponse:
    """The nearest QC-passing PWS stations (distance order) with whether each is
    currently reporting a usable observation."""
    api_key = _api_key()
    try:
        data = await service.fetch_nearby_stations(lat, lon, units, api_key)
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return NearbyStationsResponse(data=data)


@router.get("/locations/search", response_model=LocationSearchResponse)
async def search_locations(
    query: str = Query(..., min_length=2),
) -> LocationSearchResponse:
    api_key = _api_key()
    q = query.strip()
    if len(q) < 2:
        raise HTTPException(status_code=422, detail="query must be at least 2 characters.")
    try:
        data = await cache.with_cache(
            f"locsearch:{q.lower()}",
            86400,
            lambda: service.search_locations(q, api_key),
        )
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return LocationSearchResponse(data=data)


@router.get("/locations/point", response_model=LocationSearchResponse)
async def locate_point(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
) -> LocationSearchResponse:
    """Reverse geocode a coordinate: 0 or 1 results, carrying the requested lat/lon."""
    api_key = _api_key()
    try:
        data = await cache.with_cache(
            f"locpoint:{lat:.2f}:{lon:.2f}",
            86400,
            lambda: service.locate_point(lat, lon, api_key),
        )
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return LocationSearchResponse(data=data)


@router.get("/forecast", response_model=ForecastResponse)
async def forecast(
    lat: float = Query(...),
    lon: float = Query(...),
    units: Units = "e",
) -> ForecastResponse:
    api_key = _api_key()
    key = f"forecast:{lat:.2f}:{lon:.2f}:{units}"
    try:
        data = await cache.with_cache(
            key, 1800, lambda: service.fetch_forecast(lat, lon, units, api_key)
        )
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return ForecastResponse(data=data)


@router.get("/history", response_model=HistoryResponse)
async def history(
    stationId: str = Query(..., min_length=1),
    units: Units = "e",
) -> HistoryResponse:
    api_key = _api_key()
    key = f"history:{stationId}:{units}"
    try:
        data = await cache.with_cache(
            key, 1800, lambda: service.fetch_history(stationId, units, api_key)
        )
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return HistoryResponse(data=data)


@router.get("/hourly", response_model=HourlyForecastResponse)
async def hourly(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    units: Units = "e",
    stationId: Optional[str] = Query(None, min_length=1, max_length=20),
) -> HourlyForecastResponse:
    """NWS hourly forecast (gridded data) for a point, plus the station's
    observed hours when ``stationId`` is given. ``covered: false`` outside NWS
    coverage. 502 when api.weather.gov fails and nothing is cached."""
    if stationId is not None and not nws.valid_station(stationId):
        raise HTTPException(status_code=422, detail="Invalid stationId.")
    try:
        gp = await nws.resolve_point(lat, lon)
    except nws.OutsideCoverage:
        return HourlyForecastResponse(covered=False)
    except nws.UpstreamError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    tz = nws.resolve_tz(gp.time_zone)
    since = (time.time() // 3600) * 3600 - nws.PAST_HOURS * 3600
    observed = None
    observed_stale = False

    # The station's history loads alongside the grid.
    key = os.getenv("WU_API_KEY", "")
    obs_task = None
    if stationId is not None and key:
        obs_task = asyncio.create_task(nws.get_observations(stationId, key))
    try:
        try:
            grid, fetched_at, stale = await nws.get_grid(gp, swr=True)
        except nws.UpstreamError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        await forecast_log.touch(gp, stationId)
        if obs_task is not None:
            try:
                records, _, observed_stale = await obs_task
                observed = nws.observed_hours(records, units, tz, since)
            except nws.UpstreamError:
                observed = None  # the chart shows the forecast alone
    finally:
        if obs_task is not None:  # no-op unless we are leaving early (grid failed)
            obs_task.cancel()
            await asyncio.gather(obs_task, return_exceptions=True)

    return HourlyForecastResponse(
        covered=True,
        data=HourlyForecast(
            office=gp.office,
            gridX=gp.x,
            gridY=gp.y,
            updateTime=grid.get("updateTime"),
            fetchedAt=nws.iso_utc(fetched_at),
            stale=stale,
            timeZone=gp.time_zone,
            units=units,
            hours=nws.expand_hourly(grid, units, tz, since),
            precipPeriods=nws.amount_periods(
                grid.get("quantitativePrecipitation"), nws.rain_mm_to, units, tz, since
            ),
            snowPeriods=nws.amount_periods(
                grid.get("snowfallAmount"), nws.snow_mm_to, units, tz, since
            ),
            stationId=stationId,
            observed=observed,
            observedStale=observed_stale,
        ),
    )


@router.get("/forecastlog/stats", response_model=ForecastLogStats)
async def forecastlog_stats() -> ForecastLogStats:
    """What the forecast / observation log holds (for checking that logging works)."""
    return await asyncio.to_thread(forecast_log.stats)

"""FastAPI routes for the weather proxy: /api/weather/{current,forecast,history}."""

from __future__ import annotations

import os
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from . import cache, service
from .schemas import (
    CurrentObservationResponse,
    ForecastResponse,
    HistoryResponse,
    LocationSearchResponse,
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
    """Exactly one mode: stationId alone, or both lat and lon (no stationId)."""
    has_station = station_id is not None
    has_lat, has_lon = lat is not None, lon is not None
    if has_station and (has_lat or has_lon):
        raise HTTPException(
            status_code=422,
            detail="Provide either stationId or lat+lon, not both.",
        )
    if not has_station and not (has_lat and has_lon):
        raise HTTPException(
            status_code=422,
            detail="Provide either stationId, or both lat and lon.",
        )


@router.get("/current", response_model=CurrentObservationResponse)
async def current(
    stationId: Optional[str] = Query(None, min_length=1),
    lat: Optional[float] = Query(None),
    lon: Optional[float] = Query(None),
    units: Units = "e",
) -> CurrentObservationResponse:
    validate_current_params(stationId, lat, lon)
    api_key = _api_key()
    try:
        if stationId is not None:
            key = f"current:{stationId}:{units}"
            data = await cache.with_cache(
                key, 300, lambda: service.fetch_current_pws(stationId, units, api_key)
            )
        else:
            assert lat is not None and lon is not None
            data = await service.fetch_current_by_location(lat, lon, units, api_key)
    except service.WeatherAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return CurrentObservationResponse(data=data)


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

"""NWS alerts proxy (api.weather.gov): warning polygons for the radar map and
point alerts for the dashboard banner.

- ``GET /api/alerts/active``: active storm-based warnings that carry polygon
  geometry (tornado, severe thunderstorm, flash flood, ...), reshaped into a
  compact form. One shared upstream request per 60 s; on upstream failure the
  last good copy is served with ``stale: true``.
- ``GET /api/alerts/point?lat=&lon=``: every active alert affecting a point,
  including zone-based alerts without geometry (watches, winter storms). Cached
  per point rounded to 3 decimals for 60 s, same stale fallback.

api.weather.gov requires a User-Agent; it is deliberately generic.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Optional

import httpx
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)

NWS_BASE_URL = "https://api.weather.gov"
USER_AGENT = "weather-radar-app/1.0"
CACHE_TTL_S = 60.0

# Storm-based warnings drawn on the radar map (all carry polygons).
POLYGON_EVENTS: tuple[str, ...] = (
    "Tornado Warning",
    "Severe Thunderstorm Warning",
    "Flash Flood Warning",
    "Special Marine Warning",
    "Snow Squall Warning",
    "Dust Storm Warning",
    "Extreme Wind Warning",
)

_client = httpx.AsyncClient(
    timeout=httpx.Timeout(10.0),
    headers={"User-Agent": USER_AGENT, "Accept": "application/geo+json"},
)


class NWSUpstreamError(Exception):
    pass


# ── Response models ─────────────────────────────────────────────────────────


class WarningParameters(BaseModel):
    """Impact-based warning tags, first value of each NWS parameter, verbatim."""

    tornadoDetection: Optional[str] = None  # "RADAR INDICATED" / "OBSERVED"
    tornadoDamageThreat: Optional[str] = None  # "CONSIDERABLE" / "CATASTROPHIC"
    maxHailSize: Optional[str] = None  # inches, e.g. "1.00"
    maxWindGust: Optional[str] = None  # e.g. "60 MPH"
    thunderstormDamageThreat: Optional[str] = None
    flashFloodDetection: Optional[str] = None
    flashFloodDamageThreat: Optional[str] = None


class WarningPolygon(BaseModel):
    id: str
    event: str
    severity: str
    headline: Optional[str] = None
    areaDesc: str = ""
    senderName: Optional[str] = None
    sent: Optional[str] = None
    onset: Optional[str] = None
    expires: Optional[str] = None
    ends: Optional[str] = None
    # MultiPolygon layout: polygons -> rings (first outer, rest holes) -> [lon, lat].
    polygons: list[list[list[list[float]]]]
    parameters: WarningParameters = Field(default_factory=WarningParameters)


class ActiveWarningsResponse(BaseModel):
    alerts: list[WarningPolygon]
    # When the data was fetched from api.weather.gov (ISO 8601, UTC).
    updated: str
    # True when api.weather.gov failed and this is the last good copy.
    stale: bool = False


class PointAlert(BaseModel):
    id: str
    event: str
    severity: str
    urgency: str
    certainty: Optional[str] = None
    headline: Optional[str] = None
    description: Optional[str] = None
    instruction: Optional[str] = None
    areaDesc: str = ""
    senderName: Optional[str] = None
    sent: Optional[str] = None
    onset: Optional[str] = None
    expires: Optional[str] = None
    ends: Optional[str] = None
    # "Alert" / "Update" (cancellations are filtered out).
    messageType: Optional[str] = None
    # Ids of earlier alerts this one updates or supersedes (CAP references).
    references: list[str] = Field(default_factory=list)
    parameters: WarningParameters = Field(default_factory=WarningParameters)


class PointAlertsResponse(BaseModel):
    alerts: list[PointAlert]
    updated: str
    stale: bool = False


# ── Cache: TTL + shared in-flight fetch + stale fallback ──────────────────────


@dataclass
class _Entry:
    value: Any
    fetched_at: float  # time.time()
    expires_at: float  # time.monotonic()


_store: dict[str, _Entry] = {}
_locks: dict[str, asyncio.Lock] = {}
_MAX_KEYS = 512


def clear_cache() -> None:
    _store.clear()
    _locks.clear()


def _prune() -> None:
    if len(_store) <= _MAX_KEYS:
        return
    oldest = sorted(_store.items(), key=lambda kv: kv[1].expires_at)
    for key, _ in oldest[: len(_store) - _MAX_KEYS]:
        _store.pop(key, None)
        lock = _locks.get(key)
        if lock is not None and not lock.locked():
            _locks.pop(key, None)


async def _cached(
    key: str, fetcher: Callable[[], Awaitable[Any]]
) -> tuple[Any, float, bool]:
    """Return (value, fetched_at, stale). Concurrent callers share one fetch."""
    entry = _store.get(key)
    if entry is not None and entry.expires_at > time.monotonic():
        return entry.value, entry.fetched_at, False

    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:
        entry = _store.get(key)
        if entry is not None and entry.expires_at > time.monotonic():
            return entry.value, entry.fetched_at, False
        try:
            value = await fetcher()
        except NWSUpstreamError as exc:
            if entry is not None:
                logger.warning("NWS fetch failed for %s, serving stale: %s", key, exc)
                return entry.value, entry.fetched_at, True
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        now = time.time()
        _store[key] = _Entry(value, now, time.monotonic() + CACHE_TTL_S)
        _prune()
        return value, now, False


# ── Upstream + reshaping ────────────────────────────────────────────────────


async def _fetch_alerts(params: dict[str, str]) -> list[dict[str, Any]]:
    try:
        res = await _client.get(f"{NWS_BASE_URL}/alerts/active", params=params)
    except httpx.HTTPError as exc:
        raise NWSUpstreamError(f"api.weather.gov request failed: {exc}") from exc
    if res.status_code >= 400:
        raise NWSUpstreamError(f"HTTP {res.status_code} from api.weather.gov")
    try:
        body = res.json()
    except ValueError as exc:
        raise NWSUpstreamError("Malformed response from api.weather.gov") from exc
    features = body.get("features") if isinstance(body, dict) else None
    if not isinstance(features, list):
        raise NWSUpstreamError("Malformed response from api.weather.gov")
    return [f for f in features if isinstance(f, dict)]


def _parse_time(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _current_properties(
    features: list[dict[str, Any]], now: Optional[datetime] = None
) -> list[dict[str, Any]]:
    """Feature properties that are real, current, and not superseded.

    Drops tests/exercises, cancellations, alerts that have ended, and alerts
    referenced (updated/superseded) by another alert in the same set.
    """
    now = now or datetime.now(timezone.utc)
    referenced: set[str] = set()
    for f in features:
        for ref in (f.get("properties") or {}).get("references") or []:
            if isinstance(ref, dict) and isinstance(ref.get("identifier"), str):
                referenced.add(ref["identifier"])

    out: list[dict[str, Any]] = []
    for f in features:
        p = f.get("properties") or {}
        alert_id = p.get("id") or f.get("id")
        if not isinstance(alert_id, str) or alert_id in referenced:
            continue
        if p.get("status", "Actual") != "Actual" or p.get("messageType") == "Cancel":
            continue
        end = _parse_time(p.get("ends")) or _parse_time(p.get("expires"))
        if end is not None and end <= now:
            continue
        out.append({**p, "id": alert_id, "_geometry": f.get("geometry")})
    return out


def _ring(raw: Any) -> Optional[list[list[float]]]:
    if not isinstance(raw, list):
        return None
    pts: list[list[float]] = []
    for pt in raw:
        if (
            isinstance(pt, (list, tuple))
            and len(pt) >= 2
            and all(isinstance(c, (int, float)) for c in pt[:2])
        ):
            pts.append([round(float(pt[0]), 4), round(float(pt[1]), 4)])
    return pts if len(pts) >= 3 else None


def geometry_polygons(geometry: Any) -> list[list[list[list[float]]]]:
    """GeoJSON Polygon / MultiPolygon -> list of polygons (rings of [lon, lat]).

    Anything else (null, Point, malformed) yields []. A polygon whose outer
    ring is invalid is dropped; invalid hole rings are skipped.
    """
    if not isinstance(geometry, dict):
        return []
    gtype, coords = geometry.get("type"), geometry.get("coordinates")
    if gtype == "Polygon":
        raw_polys = [coords]
    elif gtype == "MultiPolygon" and isinstance(coords, list):
        raw_polys = coords
    else:
        return []
    polys: list[list[list[list[float]]]] = []
    for raw in raw_polys:
        if not isinstance(raw, list) or not raw:
            continue
        outer = _ring(raw[0])
        if outer is None:
            continue
        holes = [r for r in (_ring(h) for h in raw[1:]) if r is not None]
        polys.append([outer, *holes])
    return polys


def _first(params: dict[str, Any], key: str) -> Optional[str]:
    v = params.get(key)
    if isinstance(v, list):
        v = v[0] if v else None
    return str(v) if v is not None else None


def _parameters(params: Any) -> WarningParameters:
    params = params if isinstance(params, dict) else {}
    return WarningParameters(**{k: _first(params, k) for k in WarningParameters.model_fields})


def _references(refs: Any) -> list[str]:
    if not isinstance(refs, list):
        return []
    return [
        r["identifier"]
        for r in refs
        if isinstance(r, dict) and isinstance(r.get("identifier"), str)
    ]


def reshape_warnings(features: list[dict[str, Any]]) -> list[WarningPolygon]:
    out: list[WarningPolygon] = []
    for p in _current_properties(features):
        if p.get("event") not in POLYGON_EVENTS:
            continue
        polygons = geometry_polygons(p.get("_geometry"))
        if not polygons:
            continue  # zone-based copy without geometry: nothing to draw
        params = p.get("parameters") or {}
        out.append(
            WarningPolygon(
                id=p["id"],
                event=p["event"],
                severity=p.get("severity") or "Unknown",
                headline=p.get("headline"),
                areaDesc=p.get("areaDesc") or "",
                senderName=p.get("senderName"),
                sent=p.get("sent"),
                onset=p.get("onset"),
                expires=p.get("expires"),
                ends=p.get("ends"),
                polygons=polygons,
                parameters=_parameters(params),
            )
        )
    return out


def reshape_point_alerts(features: list[dict[str, Any]]) -> list[PointAlert]:
    return [
        PointAlert(
            id=p["id"],
            event=p.get("event") or "Alert",
            severity=p.get("severity") or "Unknown",
            urgency=p.get("urgency") or "Unknown",
            certainty=p.get("certainty"),
            headline=p.get("headline"),
            description=p.get("description"),
            instruction=p.get("instruction"),
            areaDesc=p.get("areaDesc") or "",
            senderName=p.get("senderName"),
            sent=p.get("sent"),
            onset=p.get("onset"),
            expires=p.get("expires"),
            ends=p.get("ends"),
            messageType=p.get("messageType"),
            references=_references(p.get("references")),
            parameters=_parameters(p.get("parameters")),
        )
        for p in _current_properties(features)
    ]


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat().replace("+00:00", "Z")


# ── Routes ───────────────────────────────────────────────────────────────────

router = APIRouter(prefix="/api/alerts", tags=["alerts"])


@router.get("/active", response_model=ActiveWarningsResponse)
async def active_warnings() -> ActiveWarningsResponse:
    async def fetch() -> list[WarningPolygon]:
        return reshape_warnings(await _fetch_alerts({"event": ",".join(POLYGON_EVENTS)}))

    alerts, fetched_at, stale = await _cached("active", fetch)
    return ActiveWarningsResponse(alerts=alerts, updated=_iso(fetched_at), stale=stale)


@router.get("/point", response_model=PointAlertsResponse)
async def point_alerts(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
) -> PointAlertsResponse:
    point = f"{round(lat, 3):.3f},{round(lon, 3):.3f}"

    async def fetch() -> list[PointAlert]:
        return reshape_point_alerts(await _fetch_alerts({"point": point}))

    alerts, fetched_at, stale = await _cached(f"point:{point}", fetch)
    return PointAlertsResponse(alerts=alerts, updated=_iso(fetched_at), stale=stale)

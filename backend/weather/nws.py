"""NWS hourly forecast (api.weather.gov gridded data) + station observed history.

``GET /api/weather/hourly`` (see ``routes.py``) is built here:

- ``/points/{lat},{lon}`` resolves the forecast office and grid cell (cached
  3 days; a 404 "outside coverage" answer is cached for a day).
- ``/gridpoints/{office}/{x},{y}`` is the raw gridded forecast. Each field is a
  list of ``{validTime: "<ISO start>/<ISO-8601 duration>", value}`` periods of
  1..N hours. Cached 10 min (the route then serves it for up to 45 min while one
  background task refreshes it), one shared in-flight fetch per grid cell, stale
  fallback on upstream failure, and never replaced by an older ``updateTime``
  (api.weather.gov's CDN sometimes serves an older copy).
- Expansion to hourly (``expand_hourly``): state fields (temperature, dew
  point, sky cover, wind, PoP, weather) take the value of the period that
  contains the top of the hour. Amount fields (QPF, snowfall) are spread
  evenly in time over their period: each hour gets ``amount * overlap /
  duration`` (a 6 h period of 6 mm is 1 mm per hour). The original periods are
  returned too (``precipPeriods`` / ``snowPeriods``) so the client can show the
  period total.
- Station observed history: Weather Company ``/v2/pws/observations/hourly/7day``
  (a ``/v2/pws/*`` call, inside the key's authorization), always fetched in
  imperial units (whole °F is finer than the whole °C of the metric feed) and
  converted for metric and British requests (British "h": wind stays mph,
  temperature and precipitation go metric). Records are keyed by clock hour (the record
  is the hour's aggregate, stamped with the hour's last observation time), the
  same hour the NWS value is valid for.

api.weather.gov wants a User-Agent; it is deliberately generic.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from .schemas import AmountPeriod, ObservedHour, HourlyPoint, Units

logger = logging.getLogger(__name__)

NWS_BASE_URL = "https://api.weather.gov"
WU_BASE_URL = "https://api.weather.com"
USER_AGENT = "weather-radar-app/1.0"

POINTS_TTL_S = 3 * 86400
POINTS_MISS_TTL_S = 86400
GRID_TTL_S = 10 * 60
GRID_SWR_S = 45 * 60  # stale-while-revalidate: serve an expired grid up to this age
OBS_TTL_S = 10 * 60

# How far back the response reaches (hours before now).
PAST_HOURS = 24

# Grid fields we use (and log). "weather" is handled separately (text).
STATE_FIELDS = (
    "temperature",
    "dewpoint",
    "skyCover",
    "windSpeed",
    "windGust",
    "windDirection",
    "probabilityOfPrecipitation",
)
AMOUNT_FIELDS = ("quantitativePrecipitation", "snowfallAmount")
GRID_FIELDS = STATE_FIELDS + AMOUNT_FIELDS

STATION_RE = re.compile(r"^[A-Za-z0-9]{3,20}$")

_client = httpx.AsyncClient(
    timeout=httpx.Timeout(15.0),
    headers={"User-Agent": USER_AGENT, "Accept": "application/geo+json"},
    follow_redirects=True,
)
_wu_client = httpx.AsyncClient(timeout=httpx.Timeout(15.0), headers={"Accept-Encoding": "gzip"})


class UpstreamError(Exception):
    """Upstream failed (network, HTTP >= 400 other than a coverage miss, bad body)."""


class OutsideCoverage(Exception):
    """api.weather.gov has no grid for this point (outside the US)."""


# ── Cache: TTL + shared in-flight fetch + stale fallback ──────────────────────


@dataclass
class _Entry:
    value: Any
    fetched_at: float  # time.time()
    expires_at: float  # time.monotonic()


_store: dict[str, _Entry] = {}
_locks: dict[str, asyncio.Lock] = {}
_refreshing: dict[str, asyncio.Task[None]] = {}  # background refreshes, one per key
_MAX_KEYS = 1024


def clear_cache() -> None:
    _store.clear()
    _locks.clear()
    _refreshing.clear()


def _prune() -> None:
    if len(_store) <= _MAX_KEYS:
        return
    oldest = sorted(_store.items(), key=lambda kv: kv[1].expires_at)
    for key, _ in oldest[: len(_store) - _MAX_KEYS]:
        _store.pop(key, None)
        lock = _locks.get(key)
        if lock is not None and not lock.locked():
            _locks.pop(key, None)


def _refresh_in_background(
    key: str,
    ttl_s: float,
    fetcher: Callable[[], Awaitable[Any]],
    keep: Optional[Callable[[Any, Any], bool]],
) -> None:
    if key in _refreshing:
        return

    async def run() -> None:
        try:
            await cached(key, ttl_s, fetcher, keep)  # logs an UpstreamError itself
        except Exception:  # noqa: BLE001 - nobody awaits this task
            logger.exception("Background refresh failed for %s", key)

    def done(task: asyncio.Task[None]) -> None:
        if _refreshing.get(key) is task:
            del _refreshing[key]

    task = asyncio.create_task(run())
    _refreshing[key] = task
    task.add_done_callback(done)


async def cached(
    key: str,
    ttl_s: float,
    fetcher: Callable[[], Awaitable[Any]],
    keep: Optional[Callable[[Any, Any], bool]] = None,
    force: bool = False,
    swr_s: Optional[float] = None,
) -> tuple[Any, float, bool]:
    """Return (value, fetched_at, stale). Concurrent callers share one fetch.

    On ``UpstreamError`` the last good value is served with stale=True (or the
    error propagates when there is none). ``keep(old, new)`` may veto a fresh
    value (the old one is kept and its expiry renewed). ``force`` skips the TTL.
    ``swr_s``: an expired value fetched less than this long ago is returned at
    once (stale=False) and refreshed by one background task.
    """
    entry = _store.get(key)
    if not force and entry is not None:
        if entry.expires_at > time.monotonic():
            return entry.value, entry.fetched_at, False
        if swr_s is not None and time.time() - entry.fetched_at < swr_s:
            _refresh_in_background(key, ttl_s, fetcher, keep)
            return entry.value, entry.fetched_at, False

    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:
        entry = _store.get(key)
        if not force and entry is not None and entry.expires_at > time.monotonic():
            return entry.value, entry.fetched_at, False
        try:
            value = await fetcher()
        except UpstreamError as exc:
            if entry is not None:
                logger.warning("Upstream fetch failed for %s, serving stale: %s", key, exc)
                return entry.value, entry.fetched_at, True
            raise
        now = time.time()
        if entry is not None and keep is not None and keep(entry.value, value):
            entry.expires_at = time.monotonic() + ttl_s
            return entry.value, entry.fetched_at, False
        _store[key] = _Entry(value, now, time.monotonic() + ttl_s)
        _prune()
        return value, now, False


# ── ISO-8601 periods ────────────────────────────────────────────────────────

_DURATION_RE = re.compile(
    r"^P(?:(?P<w>\d+)W)?(?:(?P<d>\d+)D)?(?:T(?:(?P<h>\d+)H)?(?:(?P<m>\d+)M)?(?:(?P<s>\d+)S)?)?$"
)


def parse_duration(text: str) -> Optional[timedelta]:
    """ISO-8601 duration as used by NWS ("PT1H", "P7DT20H", "P1D", "PT30M")."""
    m = _DURATION_RE.match(text or "")
    if not m or text in ("P", "PT"):
        return None
    parts = {k: int(v) if v else 0 for k, v in m.groupdict().items()}
    td = timedelta(
        weeks=parts["w"], days=parts["d"], hours=parts["h"], minutes=parts["m"], seconds=parts["s"]
    )
    return td if td > timedelta(0) else None


def parse_valid_time(text: Any) -> Optional[tuple[datetime, timedelta]]:
    """"2026-12-12T05:00:00+00:00/PT1H" -> (start UTC, duration)."""
    if not isinstance(text, str) or "/" not in text:
        return None
    start_s, dur_s = text.split("/", 1)
    try:
        start = datetime.fromisoformat(start_s)
    except ValueError:
        return None
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    dur = parse_duration(dur_s)
    if dur is None:
        return None
    return start.astimezone(timezone.utc), dur


# A period: (start epoch s, duration s, value).
Period = tuple[float, float, Any]


def field_periods(field: Any) -> list[Period]:
    """NWS field ``{uom, values:[{validTime, value}]}`` -> sorted periods."""
    values = field.get("values") if isinstance(field, dict) else None
    out: list[Period] = []
    for v in values or []:
        if not isinstance(v, dict):
            continue
        parsed = parse_valid_time(v.get("validTime"))
        if parsed is None:
            continue
        start, dur = parsed
        out.append((start.timestamp(), dur.total_seconds(), v.get("value")))
    out.sort(key=lambda p: p[0])
    return out


def state_at(periods: list[Period], t: float) -> Any:
    """Value of the period containing instant *t* (None when no period does)."""
    for start, dur, value in periods:
        if start <= t < start + dur:
            return value
        if start > t:
            break
    return None


def amount_in(periods: list[Period], t0: float, t1: float) -> Optional[float]:
    """Amount falling in [t0, t1), each period spread evenly over its duration.

    None when no period overlaps the interval at all (no data), else the sum
    of the overlapping shares (periods with a null value count as no data).
    """
    total = 0.0
    seen = False
    for start, dur, value in periods:
        end = start + dur
        if end <= t0:
            continue
        if start >= t1:
            break
        if not isinstance(value, (int, float)) or dur <= 0:
            continue
        overlap = min(end, t1) - max(start, t0)
        if overlap > 0:
            total += float(value) * overlap / dur
            seen = True
    return total if seen else None


def grid_hours(grid: dict[str, Any]) -> list[float]:
    """Hour starts (epoch s) covered by the grid's ``validTimes``, else by the temperature field."""
    parsed = parse_valid_time(grid.get("validTimes"))
    if parsed is not None:
        start, dur = parsed
        t0 = start.timestamp()
        t1 = t0 + dur.total_seconds()
    else:
        temps = field_periods(grid.get("temperature"))
        if not temps:
            return []
        t0 = temps[0][0]
        t1 = temps[-1][0] + temps[-1][1]
    t0 = (t0 // 3600) * 3600 if t0 % 3600 == 0 else (t0 // 3600 + 1) * 3600
    out: list[float] = []
    t = t0
    while t + 3600 <= t1 + 1e-6:
        out.append(t)
        t += 3600
    return out


# ── Weather text ────────────────────────────────────────────────────────────


def weather_text(value: Any) -> Optional[str]:
    """NWS weather value (list of {coverage, intensity, weather}) -> short text.

    "Chance light rain", "Likely snow showers and rain showers"; None when dry.
    """
    if not isinstance(value, list):
        return None
    kinds: list[str] = []
    lead: Optional[str] = None
    for item in value:
        if not isinstance(item, dict) or not item.get("weather"):
            continue
        kind = str(item["weather"]).replace("_", " ")
        if lead is None:
            words = [
                str(item[k]).replace("_", " ")
                for k in ("coverage", "intensity")
                if item.get(k) and not (k == "intensity" and item[k] == "none")
            ]
            lead = " ".join(words)
        if kind not in kinds:
            kinds.append(kind)
    if not kinds:
        return None
    text = " ".join(w for w in (lead, " and ".join(kinds)) if w)
    return text[:1].upper() + text[1:]


# ── Unit conversion ─────────────────────────────────────────────────────────


# Temperature, precipitation and snow are imperial only for "e"; speed is
# imperial for "e" and "h" (British: mph with metric everything else).


def imperial_speed(units: Units) -> bool:
    return units != "m"


def _r(v: Optional[float], digits: int) -> Optional[float]:
    return None if v is None else round(float(v), digits)


def c_to(v: Optional[float], units: Units) -> Optional[float]:
    if v is None:
        return None
    return _r(v * 9 / 5 + 32 if units == "e" else v, 1)


def kmh_to(v: Optional[float], units: Units) -> Optional[float]:
    if v is None:
        return None
    return _r(v / 1.609344 if imperial_speed(units) else v, 1)


def rain_mm_to(v: Optional[float], units: Units) -> Optional[float]:
    """Liquid precipitation: mm -> in (3 decimals, hourly shares are small) or mm (2)."""
    if v is None:
        return None
    return _r(v / 25.4, 3) if units == "e" else _r(v, 2)


def snow_mm_to(v: Optional[float], units: Units) -> Optional[float]:
    """Snowfall depth: mm -> in or cm (2 decimals)."""
    if v is None:
        return None
    return _r(v / 25.4 if units == "e" else v / 10, 2)


def f_to(v: Optional[float], units: Units) -> Optional[float]:
    if v is None:
        return None
    return _r(v if units == "e" else (v - 32) * 5 / 9, 1)


def mph_to(v: Optional[float], units: Units) -> Optional[float]:
    if v is None:
        return None
    return _r(v if imperial_speed(units) else v * 1.609344, 1)


def in_to(v: Optional[float], units: Units) -> Optional[float]:
    if v is None:
        return None
    return _r(v, 2) if units == "e" else _r(v * 25.4, 1)


def _num(v: Any) -> Optional[float]:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


# ── Time formatting ─────────────────────────────────────────────────────────


def resolve_tz(name: Optional[str]) -> Optional[ZoneInfo]:
    if not name:
        return None
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return None


def local_iso(epoch: float, tz: Optional[ZoneInfo]) -> str:
    """ISO time at the location ("2026-12-12T13:00:00-08:00"); UTC ("...Z") without a zone."""
    dt = datetime.fromtimestamp(epoch, timezone.utc)
    if tz is None:
        return dt.isoformat().replace("+00:00", "Z")
    return dt.astimezone(tz).isoformat()


def iso_utc(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat().replace("+00:00", "Z")


# ── Expansion ───────────────────────────────────────────────────────────────


def expand_hourly(
    grid: dict[str, Any],
    units: Units,
    tz: Optional[ZoneInfo] = None,
    since: Optional[float] = None,
) -> list[HourlyPoint]:
    """One entry per grid hour (from *since*, epoch s, when given), converted to *units*."""
    periods = {name: field_periods(grid.get(name)) for name in GRID_FIELDS}
    wx = field_periods(grid.get("weather"))
    out: list[HourlyPoint] = []
    for t in grid_hours(grid):
        if since is not None and t < since:
            continue
        s = {name: _num(state_at(periods[name], t)) for name in STATE_FIELDS}
        qpf = amount_in(periods["quantitativePrecipitation"], t, t + 3600)
        snow = amount_in(periods["snowfallAmount"], t, t + 3600)
        out.append(
            HourlyPoint(
                time=local_iso(t, tz),
                temp=c_to(s["temperature"], units),
                dewPoint=c_to(s["dewpoint"], units),
                skyCover=_r(s["skyCover"], 0),
                windSpeed=kmh_to(s["windSpeed"], units),
                windGust=kmh_to(s["windGust"], units),
                windDir=_r(s["windDirection"], 0),
                pop=_r(s["probabilityOfPrecipitation"], 0),
                precip=rain_mm_to(qpf, units),
                snow=snow_mm_to(snow, units),
                weather=weather_text(state_at(wx, t)),
            )
        )
    return out


def amount_periods(
    field: Any,
    convert: Callable[[Optional[float], Units], Optional[float]],
    units: Units,
    tz: Optional[ZoneInfo],
    since: Optional[float] = None,
) -> list[AmountPeriod]:
    """The field's own periods (start, hours, total amount), converted."""
    out: list[AmountPeriod] = []
    for start, dur, value in field_periods(field):
        if since is not None and start + dur <= since:
            continue
        out.append(
            AmountPeriod(
                start=local_iso(start, tz),
                hours=round(dur / 3600, 2),
                amount=convert(_num(value), units),
            )
        )
    return out


# ── api.weather.gov ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class GridPoint:
    office: str
    x: int
    y: int
    time_zone: Optional[str]

    @property
    def key(self) -> str:
        return f"{self.office}_{self.x}_{self.y}"


async def _nws_get(path: str) -> httpx.Response:
    try:
        return await _client.get(f"{NWS_BASE_URL}{path}")
    except httpx.HTTPError as exc:
        raise UpstreamError(f"api.weather.gov request failed: {exc}") from exc


def _json(res: httpx.Response) -> dict[str, Any]:
    try:
        body = res.json()
    except ValueError as exc:
        raise UpstreamError("Malformed response from api.weather.gov") from exc
    if not isinstance(body, dict):
        raise UpstreamError("Malformed response from api.weather.gov")
    return body


def point_key(lat: float, lon: float) -> str:
    # api.weather.gov redirects coordinates with more than 4 decimals.
    return f"{round(lat, 4):.4f},{round(lon, 4):.4f}"


async def _fetch_point(key: str) -> Optional[GridPoint]:
    res = await _nws_get(f"/points/{key}")
    if res.status_code == 404:
        return None  # outside NWS coverage (cached as a miss)
    if res.status_code >= 400:
        raise UpstreamError(f"HTTP {res.status_code} from api.weather.gov /points")
    p = _json(res).get("properties") or {}
    office, x, y = p.get("gridId"), p.get("gridX"), p.get("gridY")
    if not isinstance(office, str) or not isinstance(x, int) or not isinstance(y, int):
        raise UpstreamError("api.weather.gov /points response has no grid")
    tz = p.get("timeZone")
    return GridPoint(office=office, x=x, y=y, time_zone=tz if isinstance(tz, str) else None)


async def resolve_point(lat: float, lon: float) -> GridPoint:
    """Grid cell for a point; raises OutsideCoverage when NWS has none."""
    key = point_key(lat, lon)
    entry = _store.get(f"points:{key}")
    if entry is not None and entry.value is None and entry.expires_at > time.monotonic():
        raise OutsideCoverage(key)

    async def fetch() -> Optional[GridPoint]:
        return await _fetch_point(key)

    value, _, _ = await cached(f"points:{key}", POINTS_TTL_S, fetch)
    if value is None:
        # Shorter TTL for misses.
        _store[f"points:{key}"].expires_at = time.monotonic() + POINTS_MISS_TTL_S
        raise OutsideCoverage(key)
    return value


def _update_time(grid: Any) -> float:
    try:
        return datetime.fromisoformat(grid["updateTime"]).timestamp()
    except (KeyError, TypeError, ValueError):
        return 0.0


async def _fetch_grid(gp: GridPoint) -> dict[str, Any]:
    res = await _nws_get(f"/gridpoints/{gp.office}/{gp.x},{gp.y}")
    if res.status_code >= 400:
        raise UpstreamError(f"HTTP {res.status_code} from api.weather.gov /gridpoints")
    props = _json(res).get("properties")
    if not isinstance(props, dict) or not isinstance(props.get("temperature"), dict):
        raise UpstreamError("api.weather.gov grid data has no temperature")
    # Keep only what we use (the full grid is ~100 KB).
    return {
        "updateTime": props.get("updateTime"),
        "validTimes": props.get("validTimes"),
        **{name: props.get(name) for name in GRID_FIELDS},
        "weather": props.get("weather"),
    }


# Called with (gridpoint, grid, fetched_at) after every successful upstream
# grid fetch; the forecast log registers itself here.
GridHook = Callable[[GridPoint, dict[str, Any], float], Awaitable[None]]
_grid_hooks: list[GridHook] = []
ObsHook = Callable[[str, list[dict[str, Any]], float], Awaitable[None]]
_obs_hooks: list[ObsHook] = []


def on_grid(hook: GridHook) -> None:
    if hook not in _grid_hooks:
        _grid_hooks.append(hook)


def on_observations(hook: ObsHook) -> None:
    if hook not in _obs_hooks:
        _obs_hooks.append(hook)


async def _run_hooks(hooks: list[Any], *args: Any) -> None:
    for hook in list(hooks):
        try:
            await hook(*args)
        except Exception:  # noqa: BLE001 - logging must never break a response
            logger.exception("Forecast/observation hook failed")


async def get_grid(
    gp: GridPoint, force: bool = False, swr: bool = False
) -> tuple[dict[str, Any], float, bool]:
    """(grid, fetched_at, stale) for a grid cell; never goes back to an older updateTime.

    *swr* (requests, not the forecast-log poller): don't wait for the refresh of
    an expired grid younger than ``GRID_SWR_S``.
    """

    async def fetch() -> dict[str, Any]:
        grid = await _fetch_grid(gp)
        await _run_hooks(_grid_hooks, gp, grid, time.time())
        return grid

    return await cached(
        f"grid:{gp.key}",
        GRID_TTL_S,
        fetch,
        keep=lambda old, new: _update_time(new) < _update_time(old),
        force=force,
        swr_s=GRID_SWR_S if swr else None,
    )


# ── Station observed history (Weather Company PWS) ──────────────────────────


async def _fetch_observations(station_id: str, api_key: str) -> list[dict[str, Any]]:
    try:
        res = await _wu_client.get(
            f"{WU_BASE_URL}/v2/pws/observations/hourly/7day",
            params={"stationId": station_id, "format": "json", "units": "e", "apiKey": api_key},
        )
    except httpx.HTTPError as exc:
        raise UpstreamError(f"PWS history request failed: {exc}") from exc
    if res.status_code == 204:
        return []
    if res.status_code >= 400:
        raise UpstreamError(f"HTTP {res.status_code} from Weather API (PWS hourly)")
    try:
        body = res.json()
    except ValueError as exc:
        raise UpstreamError("Malformed PWS hourly response") from exc
    obs = body.get("observations") if isinstance(body, dict) else None
    return [o for o in obs or [] if isinstance(o, dict)]


async def get_observations(
    station_id: str, api_key: str, force: bool = False
) -> tuple[list[dict[str, Any]], float, bool]:
    """(raw hourly records in imperial units, fetched_at, stale)."""

    async def fetch() -> list[dict[str, Any]]:
        records = await _fetch_observations(station_id, api_key)
        await _run_hooks(_obs_hooks, station_id, records, time.time())
        return records

    return await cached(f"obs:{station_id}", OBS_TTL_S, fetch, force=force)


def _epoch(rec: dict[str, Any]) -> Optional[float]:
    e = rec.get("epoch")
    if isinstance(e, (int, float)) and not isinstance(e, bool):
        return float(e)
    t = rec.get("obsTimeUtc")
    if isinstance(t, str):
        try:
            return datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp()
        except ValueError:
            return None
    return None


def hourly_records(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One record per clock hour (the latest in each hour), oldest first, with
    ``_hour`` (hour start, epoch s), ``_epoch`` and ``_precip`` (the hour's
    precipitation from the station's since-midnight ``precipTotal``)."""
    by_hour: dict[float, dict[str, Any]] = {}
    for rec in records:
        e = _epoch(rec)
        if e is None:
            continue
        hour = (e // 3600) * 3600
        prev = by_hour.get(hour)
        if prev is None or prev["_epoch"] < e:
            by_hour[hour] = {**rec, "_epoch": e, "_hour": hour}
    out = [by_hour[h] for h in sorted(by_hour)]
    prev_total: Optional[float] = None
    prev_day: Optional[str] = None
    prev_hour: Optional[float] = None
    for rec in out:
        imp = rec.get("imperial") or {}
        total = _num(imp.get("precipTotal"))
        day = str(rec.get("obsTimeLocal") or "")[:10] or None
        precip: Optional[float] = None
        contiguous = prev_hour is not None and rec["_hour"] - prev_hour == 3600
        if total is not None and contiguous:
            if day != prev_day:
                precip = total  # the station's total restarts at local midnight
            elif prev_total is not None and total >= prev_total:
                precip = total - prev_total
        # The first record, a gap, or a drop within a day (station reset): unknown.
        rec["_precip"] = None if precip is None else round(precip, 2)
        prev_total, prev_day, prev_hour = total, day, rec["_hour"]
    return out


def observed_hours(
    records: list[dict[str, Any]],
    units: Units,
    tz: Optional[ZoneInfo],
    since: float,
) -> list[ObservedHour]:
    out: list[ObservedHour] = []
    for rec in hourly_records(records):
        if rec["_hour"] < since:
            continue
        imp = rec.get("imperial") or {}
        out.append(
            ObservedHour(
                time=local_iso(rec["_hour"], tz),
                obsTime=local_iso(rec["_epoch"], tz),
                temp=f_to(_num(imp.get("tempAvg")), units),
                tempHigh=f_to(_num(imp.get("tempHigh")), units),
                tempLow=f_to(_num(imp.get("tempLow")), units),
                dewPoint=f_to(_num(imp.get("dewptAvg")), units),
                windSpeed=mph_to(_num(imp.get("windspeedAvg")), units),
                windGust=mph_to(_num(imp.get("windgustHigh")), units),
                windDir=_r(_num(rec.get("winddirAvg")), 0),
                precip=in_to(rec["_precip"], units),
            )
        )
    return out


def valid_station(station_id: Optional[str]) -> bool:
    return station_id is not None and bool(STATION_RE.match(station_id))

"""Forecast / observation log for future per-location corrections (no UI yet).

Every distinct NWS grid issuance (gridpoint + ``updateTime``) and every hourly
station observation seen by the backend is written to ``DATA_DIR``:

- ``forecastlog/{office}_{x}_{y}/{updateTime:%Y%m%dT%H%M%SZ}.json.gz``: one file
  per issuance, the fields we use as issued (periods, SI units as NWS sends
  them): ``{"v":1, office, gridX, gridY, timeZone, updateTime, fetchedAt,
  validTimes, fields: {name: {uom, p: [[start epoch s, hours, value], ...]}},
  weather: [[start, hours, text], ...]}``. Issued-at is ``updateTime``; the
  lead time of any hour is ``hour - updateTime``. Expand with
  ``nws.field_periods`` / ``state_at`` / ``amount_in`` (same rules as the API).
- ``obslog/{stationId}/{YYYY-MM}.json.gz`` (UTC month of the hour): ``{"v":1,
  stationId, units: "e", obs: [{h: hour start epoch s, t: last obs epoch s,
  ...imperial hourly aggregates}]}``, one record per clock hour (re-fetches
  replace a partial hour with the later, fuller record).
- ``forecastlog/tracked.json``: grid cells and stations requested through
  ``/api/weather/hourly`` and when. A background task refreshes everything
  requested in the last ``TRACK_DAYS`` days every ``FORECAST_LOG_INTERVAL_S``
  (default 30 min), so logging continues while the app is closed.

Disk use (measured 2026-12-12): an issuance file is 2.5 KB (REV 32,101, dry)
to 3.4 KB (OKX 34,40, rain in the grid) gzipped. NWS re-issues a cell roughly
hourly and the poller sees at most one issuance per 30 min, so ~24-48 files a
day: ~70-160 KB/day, ~2-5 MB per location per month (~25-60 MB a year).
Observations are ~3-5 KB per 150 station-hours, ~15-25 KB per station per
month. Files older than ``FORECAST_LOG_RETENTION_DAYS`` (default 400) are
deleted daily, and at most ``MAX_TRACKED`` (100) cells / stations are tracked
(the least recently requested is dropped).

Env: ``FORECAST_LOG`` (default on; ``0`` disables writing and the poller),
``FORECAST_LOG_INTERVAL_S`` (1800), ``FORECAST_LOG_RETENTION_DAYS`` (400).
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import os
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from . import nws
from .schemas import ForecastLogGrid, ForecastLogStation, ForecastLogStats

logger = logging.getLogger(__name__)

TRACK_DAYS = 7
MAX_TRACKED = 100
TOUCH_SAVE_S = 3600  # rewrite tracked.json for a repeat request at most hourly
PRUNE_EVERY_S = 86400

# Imperial hourly fields kept from a PWS hourly record.
OBS_FIELDS = (
    "tempAvg",
    "tempHigh",
    "tempLow",
    "dewptAvg",
    "windspeedAvg",
    "windspeedHigh",
    "windgustHigh",
    "precipRate",
    "precipTotal",
    "pressureMax",
    "pressureMin",
)
OBS_TOP_FIELDS = ("humidityAvg", "winddirAvg", "qcStatus")


def enabled() -> bool:
    return os.getenv("FORECAST_LOG", "1").lower() not in ("0", "false", "no")


def interval_s() -> float:
    return float(os.getenv("FORECAST_LOG_INTERVAL_S", "1800"))


def retention_days() -> float:
    return float(os.getenv("FORECAST_LOG_RETENTION_DAYS", "400"))


def data_root() -> Path:
    return Path(os.environ.get("DATA_DIR", Path(__file__).resolve().parents[2] / "data"))


_io_lock = threading.Lock()


# ── Files ───────────────────────────────────────────────────────────────────


def _write_gz(path: Path, payload: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = gzip.compress(json.dumps(payload, separators=(",", ":")).encode(), mtime=0)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return len(data)


def read_gz(path: Path) -> Any:
    try:
        return json.loads(gzip.decompress(path.read_bytes()))
    except FileNotFoundError:
        return None
    except (OSError, ValueError, EOFError):
        logger.warning("Unreadable log file %s", path)
        return None


def _stamp(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _parse_stamp(name: str) -> Optional[float]:
    try:
        return (
            datetime.strptime(name.split(".", 1)[0], "%Y%m%dT%H%M%SZ")
            .replace(tzinfo=timezone.utc)
            .timestamp()
        )
    except ValueError:
        return None


# ── Forecast issuances ──────────────────────────────────────────────────────


def _round(v: Any) -> Any:
    return round(float(v), 3) if isinstance(v, (int, float)) and not isinstance(v, bool) else v


def compact_grid(gp: nws.GridPoint, grid: dict[str, Any], fetched_at: float) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    for name in nws.GRID_FIELDS:
        raw = grid.get(name)
        uom = raw.get("uom") if isinstance(raw, dict) else None
        fields[name] = {
            "uom": uom.removeprefix("wmoUnit:") if isinstance(uom, str) else None,
            "p": [
                [int(s), round(d / 3600, 3), _round(v)] for s, d, v in nws.field_periods(raw)
            ],
        }
    return {
        "v": 1,
        "office": gp.office,
        "gridX": gp.x,
        "gridY": gp.y,
        "timeZone": gp.time_zone,
        "updateTime": grid.get("updateTime"),
        "fetchedAt": nws.iso_utc(fetched_at),
        "validTimes": grid.get("validTimes"),
        "fields": fields,
        "weather": [
            [int(s), round(d / 3600, 3), nws.weather_text(v)]
            for s, d, v in nws.field_periods(grid.get("weather"))
        ],
    }


def issuance_path(root: Path, gp: nws.GridPoint, update_epoch: float) -> Path:
    return root / "forecastlog" / gp.key / f"{_stamp(update_epoch)}.json.gz"


def write_issuance(
    root: Path, gp: nws.GridPoint, grid: dict[str, Any], fetched_at: float
) -> bool:
    """Write the issuance unless already logged. True when a new file was written."""
    try:
        update = datetime.fromisoformat(str(grid.get("updateTime"))).timestamp()
    except ValueError:
        return False
    path = issuance_path(root, gp, update)
    with _io_lock:
        if path.exists():
            return False
        _write_gz(path, compact_grid(gp, grid, fetched_at))
    return True


# ── Observations ────────────────────────────────────────────────────────────


def compact_obs(rec: dict[str, Any]) -> dict[str, Any]:
    imp = rec.get("imperial") or {}
    out: dict[str, Any] = {"h": int(rec["_hour"]), "t": int(rec["_epoch"])}
    for k in OBS_FIELDS:
        if imp.get(k) is not None:
            out[k] = imp[k]
    for k in OBS_TOP_FIELDS:
        if rec.get(k) is not None:
            out[k] = rec[k]
    return out


def obs_path(root: Path, station_id: str, hour_epoch: float) -> Path:
    month = datetime.fromtimestamp(hour_epoch, timezone.utc).strftime("%Y-%m")
    return root / "obslog" / station_id / f"{month}.json.gz"


def merge_observations(root: Path, station_id: str, records: list[dict[str, Any]]) -> int:
    """Merge raw PWS hourly records into the month files. Returns hours added or replaced."""
    if not nws.valid_station(station_id):
        return 0
    by_file: dict[Path, list[dict[str, Any]]] = {}
    for rec in nws.hourly_records(records):
        by_file.setdefault(obs_path(root, station_id, rec["_hour"]), []).append(compact_obs(rec))
    changed = 0
    with _io_lock:
        for path, new in by_file.items():
            existing = read_gz(path)
            rows = {
                r["h"]: r
                for r in (existing or {}).get("obs", [])
                if isinstance(r, dict) and isinstance(r.get("h"), int)
            }
            n = 0
            for r in new:
                old = rows.get(r["h"])
                if old is None or (old.get("t", 0) < r["t"] and old != r):
                    rows[r["h"]] = r
                    n += 1
            if n:
                _write_gz(
                    path,
                    {
                        "v": 1,
                        "stationId": station_id,
                        "units": "e",
                        "obs": [rows[h] for h in sorted(rows)],
                    },
                )
                changed += n
    return changed


# ── Retention ───────────────────────────────────────────────────────────────


def prune(root: Path, now: Optional[float] = None, days: Optional[float] = None) -> int:
    """Delete issuance files issued, and observation months ended, more than *days* ago."""
    now = time.time() if now is None else now
    cutoff = now - (retention_days() if days is None else days) * 86400
    removed = 0
    with _io_lock:
        for path in (root / "forecastlog").glob("*/*.json.gz"):
            ts = _parse_stamp(path.name)
            if ts is not None and ts < cutoff:
                path.unlink(missing_ok=True)
                removed += 1
        for path in (root / "obslog").glob("*/*.json.gz"):
            try:
                start = datetime.strptime(path.name[:7], "%Y-%m").replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            end = datetime(
                start.year + (start.month == 12), start.month % 12 + 1, 1, tzinfo=timezone.utc
            ).timestamp()
            if end < cutoff:
                path.unlink(missing_ok=True)
                removed += 1
    return removed


# ── Tracked grid cells and stations ─────────────────────────────────────────


class Tracker:
    """What to keep logging: grid cells / stations and when they were last requested."""

    def __init__(self, root: Path) -> None:
        self.path = root / "forecastlog" / "tracked.json"
        self.grids: dict[str, dict[str, Any]] = {}
        self.stations: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        try:
            raw = json.loads(self.path.read_text())
        except FileNotFoundError:
            return
        except (OSError, ValueError):
            logger.warning("Unreadable %s; starting empty", self.path)
            return
        for key, g in (raw.get("grids") or {}).items():
            if isinstance(g, dict) and {"office", "x", "y", "lastRequested"} <= g.keys():
                self.grids[key] = g
        for sid, s in (raw.get("stations") or {}).items():
            if nws.valid_station(sid) and isinstance(s, dict) and "lastRequested" in s:
                self.stations[sid] = s

    def snapshot(self) -> str:
        """tracked.json contents. Serialize on the event loop, where touch() mutates the dicts."""
        return json.dumps(
            {"version": 1, "grids": self.grids, "stations": self.stations},
            separators=(",", ":"),
        )

    def save(self, text: Optional[str] = None) -> None:
        """Write tracked.json atomically. Concurrent saves (two /hourly requests at once) each use
        their own temp file and are serialized: a shared ``tracked.tmp`` let one rename the other's
        file away (FileNotFoundError on the second ``os.replace``)."""
        if text is None:
            text = self.snapshot()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with _io_lock:
            fd, tmp = tempfile.mkstemp(prefix=f".{self.path.name}.", dir=self.path.parent)
            try:
                with os.fdopen(fd, "w") as f:
                    f.write(text)
                os.replace(tmp, self.path)
            except BaseException:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                raise

    @staticmethod
    def _cap(d: dict[str, dict[str, Any]]) -> None:
        while len(d) > MAX_TRACKED:
            oldest = min(d, key=lambda k: d[k]["lastRequested"])
            del d[oldest]

    def touch(self, gp: nws.GridPoint, station_id: Optional[str], now: float) -> bool:
        """Record a request; True when tracked.json needs saving."""
        dirty = False
        g = self.grids.get(gp.key)
        if g is None or now - g["lastRequested"] >= TOUCH_SAVE_S:
            self.grids[gp.key] = {
                "office": gp.office,
                "x": gp.x,
                "y": gp.y,
                "timeZone": gp.time_zone,
                "lastRequested": now,
            }
            self._cap(self.grids)
            dirty = True
        if nws.valid_station(station_id):
            assert station_id is not None
            s = self.stations.get(station_id)
            if s is None or now - s["lastRequested"] >= TOUCH_SAVE_S:
                self.stations[station_id] = {"lastRequested": now}
                self._cap(self.stations)
                dirty = True
        return dirty

    def active(self, now: float) -> tuple[list[nws.GridPoint], list[str]]:
        cutoff = now - TRACK_DAYS * 86400
        grids = [
            nws.GridPoint(office=g["office"], x=int(g["x"]), y=int(g["y"]), time_zone=g.get("timeZone"))
            for g in self.grids.values()
            if g["lastRequested"] >= cutoff
        ]
        stations = [sid for sid, s in self.stations.items() if s["lastRequested"] >= cutoff]
        return grids, stations


_tracker: Optional[Tracker] = None


def get_tracker() -> Tracker:
    global _tracker
    if _tracker is None or _tracker.path.parent.parent != data_root():
        _tracker = Tracker(data_root())
    return _tracker


def reset_tracker() -> None:
    global _tracker
    _tracker = None


async def touch(gp: nws.GridPoint, station_id: Optional[str]) -> None:
    """Remember a request so the poller keeps logging it."""
    if not enabled():
        return
    tracker = get_tracker()
    if tracker.touch(gp, station_id, time.time()):
        try:
            await asyncio.to_thread(tracker.save, tracker.snapshot())
        except OSError:
            logger.exception("Could not save %s", tracker.path)


# ── Hooks (called by nws after each upstream fetch) ─────────────────────────


async def _on_grid(gp: nws.GridPoint, grid: dict[str, Any], fetched_at: float) -> None:
    if not enabled():
        return
    if await asyncio.to_thread(write_issuance, data_root(), gp, grid, fetched_at):
        logger.info("Forecast log: %s issuance %s", gp.key, grid.get("updateTime"))


async def _on_observations(station_id: str, records: list[dict[str, Any]], fetched_at: float) -> None:
    if not enabled():
        return
    await asyncio.to_thread(merge_observations, data_root(), station_id, records)


nws.on_grid(_on_grid)
nws.on_observations(_on_observations)


# ── Poller ──────────────────────────────────────────────────────────────────


async def poll_once(api_key: Optional[str] = None, now: Optional[float] = None) -> tuple[int, int]:
    """Refresh every tracked grid cell and station. Returns (grids ok, stations ok)."""
    now = time.time() if now is None else now
    grids, stations = get_tracker().active(now)
    ok_grids = ok_stations = 0
    for gp in grids:
        try:
            await nws.get_grid(gp)
            ok_grids += 1
        except Exception as exc:  # noqa: BLE001
            logger.warning("Forecast log: grid %s failed: %s", gp.key, exc)
    api_key = api_key if api_key is not None else os.getenv("WU_API_KEY", "")
    if api_key:
        for sid in stations:
            try:
                await nws.get_observations(sid, api_key)
                ok_stations += 1
            except Exception as exc:  # noqa: BLE001
                logger.warning("Forecast log: station %s failed: %s", sid, exc)
    return ok_grids, ok_stations


async def run_poller(stop: asyncio.Event, interval: Optional[float] = None) -> None:
    """Poll until *stop* is set. Never raises (except cancellation)."""
    interval = interval_s() if interval is None else interval
    last_prune = 0.0
    while not stop.is_set():
        try:
            await poll_once()
            if time.time() - last_prune > PRUNE_EVERY_S:
                n = await asyncio.to_thread(prune, data_root())
                last_prune = time.time()
                if n:
                    logger.info("Forecast log: pruned %d old file(s)", n)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("Forecast log poll failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except asyncio.TimeoutError:
            pass


# ── Stats ───────────────────────────────────────────────────────────────────


def _iso_or_none(epoch: Optional[float]) -> Optional[str]:
    return None if epoch is None else nws.iso_utc(epoch)


def stats(root: Optional[Path] = None) -> ForecastLogStats:
    root = root or data_root()
    tracker = get_tracker() if root == data_root() else Tracker(root)
    grids: list[ForecastLogGrid] = []
    total = 0
    for d in sorted((root / "forecastlog").glob("*/")):
        files = sorted(d.glob("*.json.gz"))
        size = sum(f.stat().st_size for f in files)
        total += size
        latest = _parse_stamp(files[-1].name) if files else None
        req = tracker.grids.get(d.name, {}).get("lastRequested")
        grids.append(
            ForecastLogGrid(
                key=d.name,
                issuances=len(files),
                bytes=size,
                latestUpdateTime=_iso_or_none(latest),
                lastRequested=_iso_or_none(req),
            )
        )
    stations: list[ForecastLogStation] = []
    for d in sorted((root / "obslog").glob("*/")):
        files = sorted(d.glob("*.json.gz"))
        size = sum(f.stat().st_size for f in files)
        total += size
        hours = 0
        latest: Optional[float] = None
        for f in files:
            rows = (read_gz(f) or {}).get("obs") or []
            hours += len(rows)
            if rows:
                latest = rows[-1].get("h", latest)
        req = tracker.stations.get(d.name, {}).get("lastRequested")
        stations.append(
            ForecastLogStation(
                stationId=d.name,
                hours=hours,
                bytes=size,
                latest=_iso_or_none(latest),
                lastRequested=_iso_or_none(req),
            )
        )
    return ForecastLogStats(enabled=enabled(), grids=grids, stations=stations, totalBytes=total)

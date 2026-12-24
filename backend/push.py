"""Push notifications for NWS alerts at a device's saved locations (Expo push).

Endpoints (``/api/push``), no auth (single user), so the surface is small:
strict validation, caps (50 devices, 25 locations each), a per-IP rate limit,
and responses that never echo stored data.

- ``POST   /register`` ``{token, platform, locations}``: upsert; also syncs
  location changes.
- ``DELETE /register`` ``{token}``: unregister.
- ``POST   /test`` ``{token}``: one test notification to a registered token.

Poller (started from the app lifespan, every ``PUSH_POLL_INTERVAL_S``):
distinct locations (rounded to 3 decimals, shared across devices) are looked
up through ``alerts.point_alerts`` (sharing its 60 s cache). Each qualifying
alert (``push_rules.qualifies``) is then decided once per device, over all of the
device's locations it covers:

- At most one notification per alert per device. It names every location the
  alert covers ("Tornado Warning · Home & Brooklyn"); its ``data.locationId`` is
  the first of them in the device's stored order.
- Once a device has been told about an alert, neither that alert nor an update of
  it (an alert whose ``references`` include it) notifies again at any location,
  including one that enters the area later, unless it escalated
  (``push_rules.escalated``) beyond what the device was told.
- First poll for a newly registered (or moved) location: active *warnings* are
  sent; watches/advisories already in effect are recorded silently. A silent
  record does not count as told: the same watch still notifies when it covers
  another, already primed location.
- Dedupe records (token, location id, alert id) live in ``DATA_DIR/push/sent.json``
  and are pruned a day after the alert ends, or when their location is removed.
  Every covered location gets a record. ``notified`` means the device has been told
  about the alert *or one it updates*, so silent updates carry it along the chain.
- Tickets: ``DeviceNotRegistered`` removes the device. Receipts are fetched
  ``RECEIPT_DELAY_S`` later (in-memory; lost on restart, which is harmless).
- Expiry: the app re-registers on launch (and on return to the foreground, at most
  daily), which renews ``updatedAt``. A device silent for ``DEVICE_EXPIRY`` is removed,
  never less than ``EXPIRY_NOTICE`` after an "open Wx" notice was sent to it. Opening
  the app later registers it again.
- A failed send (network/HTTP error) is not recorded for any location it names,
  so the next poll retries the same message.
  Per-message errors other than DeviceNotRegistered are logged and recorded as
  sent (no retry loops on e.g. MessageTooBig).

Env: ``EXPO_PUSH_URL`` / ``EXPO_RECEIPTS_URL`` (default: Expo), ``PUSH_POLLER``
(``0`` disables the poller), ``PUSH_POLL_INTERVAL_S`` (60),
``PUSH_TIME_SENSITIVE`` (``1`` sends warnings with iOS interruptionLevel
``time-sensitive``; needs the Time Sensitive Notifications entitlement in the
app, so it is off by default).
"""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import os
import re
import tempfile
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import reduce
from pathlib import Path
from typing import Any, Literal, Optional

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator

from . import alerts as nws
from .push_rules import AlertState, escalated, is_warning, qualifies

logger = logging.getLogger(__name__)

EXPO_PUSH_URL = os.getenv("EXPO_PUSH_URL", "https://exp.host/--/api/v2/push/send")
EXPO_RECEIPTS_URL = os.getenv(
    "EXPO_RECEIPTS_URL", "https://exp.host/--/api/v2/push/getReceipts"
)
POLL_INTERVAL_S = float(os.getenv("PUSH_POLL_INTERVAL_S", "60"))
TIME_SENSITIVE = os.getenv("PUSH_TIME_SENSITIVE", "").lower() in ("1", "true", "yes")

MAX_DEVICES = 50
MAX_LOCATIONS = 25
BATCH_SIZE = 100  # Expo: at most 100 messages per request
RECEIPT_BATCH = 1000  # Expo: at most 1000 ids per getReceipts
RECEIPT_DELAY_S = 15 * 60
RECEIPT_MAX_AGE_S = 24 * 3600
SENT_GRACE = timedelta(days=1)
SENT_DEFAULT_TTL = timedelta(days=2)  # alerts without ends/expires
HEADLINE_MAX = 160
DEVICE_EXPIRY = timedelta(days=90)  # without a registration (app never opened)
EXPIRY_NOTICE = timedelta(days=7)  # the notice goes out this long before

TOKEN_RE = re.compile(r"^Expo(nent)?PushToken\[[A-Za-z0-9_\-]{8,128}\]$")
LOCATION_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")

_client = httpx.AsyncClient(
    timeout=httpx.Timeout(15.0),
    headers={"Accept": "application/json", "Content-Type": "application/json"},
)


def _data_dir() -> Path:
    base = Path(os.environ.get("DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
    return base / "push"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


# ── Request models ──────────────────────────────────────────────────────────


class PushLocation(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not LOCATION_ID_RE.match(v):
            raise ValueError("invalid location id")
        return v

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = "".join(ch for ch in v if ch.isprintable()).strip()
        if not v:
            raise ValueError("empty name")
        return v


def _check_token(v: str) -> str:
    if not isinstance(v, str) or not TOKEN_RE.match(v):
        raise ValueError("invalid Expo push token")
    return v


class RegisterRequest(BaseModel):
    token: str = Field(max_length=160)
    platform: Literal["ios", "android"]
    locations: list[PushLocation] = Field(max_length=MAX_LOCATIONS)

    @field_validator("token")
    @classmethod
    def _token(cls, v: str) -> str:
        return _check_token(v)

    @model_validator(mode="after")
    def _unique_ids(self) -> "RegisterRequest":
        ids = [loc.id for loc in self.locations]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate location ids")
        return self


class TokenRequest(BaseModel):
    token: str = Field(max_length=160)

    @field_validator("token")
    @classmethod
    def _token(cls, v: str) -> str:
        return _check_token(v)


class RegisterResponse(BaseModel):
    registered: bool
    locations: int


class UnregisterResponse(BaseModel):
    removed: bool


class TestPushResponse(BaseModel):
    sent: bool


# ── Persistent store ────────────────────────────────────────────────────────


def _atomic_write(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(payload, f, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        logger.exception("Unreadable %s; starting empty", path)
        return None


SentKey = tuple[str, str, str]  # (token, location id, alert id)


@dataclass
class SentRecord:
    state: AlertState
    until: float  # epoch seconds; prune after
    # The device has been told about this alert or one it updates. False only for
    # watches/advisories recorded silently while priming (and their updates).
    notified: bool


class PushStore:
    """Devices + dedupe records, persisted as two JSON files.

    All mutation happens under ``lock`` (an asyncio.Lock); writes are atomic.
    """

    def __init__(self, directory: Optional[Path] = None) -> None:
        self.dir = directory or _data_dir()
        self.lock = asyncio.Lock()
        self.devices: dict[str, dict[str, Any]] = {}
        self.sent: dict[SentKey, SentRecord] = {}
        self._load()

    @property
    def devices_path(self) -> Path:
        return self.dir / "devices.json"

    @property
    def sent_path(self) -> Path:
        return self.dir / "sent.json"

    def _load(self) -> None:
        raw = _read_json(self.devices_path) or {}
        devices = raw.get("devices") if isinstance(raw, dict) else None
        if isinstance(devices, dict):
            for token, d in list(devices.items())[:MAX_DEVICES]:
                if not (isinstance(token, str) and TOKEN_RE.match(token) and isinstance(d, dict)):
                    continue
                locs = [
                    loc
                    for loc in (d.get("locations") or [])[:MAX_LOCATIONS]
                    if isinstance(loc, dict) and isinstance(loc.get("id"), str)
                ]
                self.devices[token] = {**d, "locations": locs}
        raw = _read_json(self.sent_path) or {}
        for r in (raw.get("sent") if isinstance(raw, dict) else None) or []:
            try:
                key = (str(r["token"]), str(r["locationId"]), str(r["alertId"]))
                state = AlertState.from_json(r.get("state") or {})
                self.sent[key] = SentRecord(
                    state=state,
                    until=float(r["until"]),
                    # Older files have notified=False on silent updates of a sent
                    # alert. Warnings are never first recorded silently, so a
                    # warning-level record always belongs to a chain that was sent.
                    notified=bool(r.get("notified", True)) or is_warning(state.event),
                )
            except (KeyError, TypeError, ValueError):
                continue

    def save_devices(self) -> None:
        _atomic_write(self.devices_path, {"version": 1, "devices": self.devices})

    def save_sent(self) -> None:
        _atomic_write(
            self.sent_path,
            {
                "version": 1,
                "sent": [
                    {
                        "token": t,
                        "locationId": loc,
                        "alertId": a,
                        "state": rec.state.to_json(),
                        "until": rec.until,
                        "notified": rec.notified,
                    }
                    for (t, loc, a), rec in self.sent.items()
                ],
            },
        )

    def remove_device(self, token: str) -> bool:
        """Drop a device and its dedupe records. Caller holds the lock and saves."""
        existed = self.devices.pop(token, None) is not None
        for key in [k for k in self.sent if k[0] == token]:
            del self.sent[key]
        return existed

    def prune(self, now: float) -> int:
        """Drop expired records and records for devices/locations that are gone."""
        live = {
            (t, loc["id"]) for t, d in self.devices.items() for loc in d.get("locations", [])
        }
        stale = [
            k for k, rec in self.sent.items() if rec.until < now or (k[0], k[1]) not in live
        ]
        for k in stale:
            del self.sent[k]
        return len(stale)


_store: Optional[PushStore] = None


def get_store() -> PushStore:
    global _store
    if _store is None:
        _store = PushStore()
    return _store


def reset_store(directory: Optional[Path] = None) -> PushStore:
    """Tests / startup: (re)load the store from *directory* (default DATA_DIR/push)."""
    global _store
    _store = PushStore(directory)
    _pending_receipts.clear()
    _rate.clear()
    return _store


def _point_key(lat: float, lon: float) -> str:
    return f"{round(lat, 3):.3f},{round(lon, 3):.3f}"


async def register_device(req: RegisterRequest) -> int:
    store = get_store()
    async with store.lock:
        existing = store.devices.get(req.token)
        if existing is None and len(store.devices) >= MAX_DEVICES:
            raise HTTPException(status_code=409, detail="Device limit reached")
        prior = {loc["id"]: loc for loc in (existing or {}).get("locations", [])}
        locations = []
        for loc in req.locations:
            old = prior.get(loc.id)
            # Priming carries over unless the location moved to another point.
            primed = bool(
                old
                and old.get("primed")
                and _point_key(old["lat"], old["lon"]) == _point_key(loc.lat, loc.lon)
            )
            locations.append(
                {"id": loc.id, "name": loc.name, "lat": loc.lat, "lon": loc.lon, "primed": primed}
            )
        now = _iso(_utcnow())
        store.devices[req.token] = {
            "platform": req.platform,
            "registeredAt": (existing or {}).get("registeredAt", now),
            "updatedAt": now,
            "locations": locations,
        }
        store.prune(time.time())
        store.save_devices()
        store.save_sent()
        return len(locations)


async def unregister_device(token: str) -> bool:
    store = get_store()
    async with store.lock:
        removed = store.remove_device(token)
        if removed:
            store.save_devices()
            store.save_sent()
        return removed


# ── Rate limit ──────────────────────────────────────────────────────────────

RATE_LIMITS: dict[str, tuple[int, float]] = {
    "register": (20, 60.0),  # register + unregister: 20 per minute per IP
    "test": (5, 60.0),
}
_rate: dict[tuple[str, str], deque[float]] = defaultdict(deque)
_RATE_MAX_KEYS = 4096


def client_ip(request: Request) -> str:
    """The caller's IP. Behind Caddy (a private/loopback peer) the real client
    is the last X-Forwarded-For entry, which Caddy itself appends."""
    peer = request.client.host if request.client else "unknown"
    try:
        private = ipaddress.ip_address(peer).is_private or ipaddress.ip_address(peer).is_loopback
    except ValueError:
        private = False
    xff = request.headers.get("x-forwarded-for")
    if private and xff:
        last = xff.split(",")[-1].strip()
        if last:
            return last[:64]
    return peer


def check_rate(bucket: str, ip: str, now: Optional[float] = None) -> None:
    limit, window = RATE_LIMITS[bucket]
    now = time.monotonic() if now is None else now
    if len(_rate) > _RATE_MAX_KEYS:
        for k in [k for k, q in _rate.items() if not q or q[-1] < now - window]:
            del _rate[k]
    q = _rate[(bucket, ip)]
    while q and q[0] <= now - window:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(status_code=429, detail="Too many requests")
    q.append(now)


# ── Notification content ────────────────────────────────────────────────────


def _parse_time(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _clock(dt: datetime) -> str:
    return dt.strftime("%I:%M %p").lstrip("0")


def format_until(alert: nws.PointAlert, now: Optional[datetime] = None) -> Optional[str]:
    """'until 7:45 PM' in the alert's own UTC offset (NWS times carry the
    issuing office's local offset); adds the weekday if it ends on another day."""
    end = _parse_time(alert.ends) or _parse_time(alert.expires)
    if end is None:
        return None
    now_local = (now or _utcnow()).astimezone(end.tzinfo)
    if end.date() != now_local.date():
        return f"until {end.strftime('%a')} {_clock(end)}"
    return f"until {_clock(end)}"


def _trim(text: str, limit: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def format_places(names: list[str]) -> str:
    """'Home', 'Home & Brooklyn', 'Home, Brooklyn +1'; repeated names count once."""
    names = list(dict.fromkeys(names))
    if len(names) <= 2:
        return " & ".join(names)
    return f"{names[0]}, {names[1]} +{len(names) - 2}"


def build_message(
    token: str,
    locations: list[dict[str, Any]],
    alert: nws.PointAlert,
    now: Optional[datetime] = None,
) -> dict[str, Any]:
    """One message for *alert* at all of *locations* (the device's stored order)."""
    warning = is_warning(alert.event)
    headline = _trim(alert.headline or alert.event, HEADLINE_MAX)
    until = format_until(alert, now)
    msg: dict[str, Any] = {
        "to": token,
        "title": f"{alert.event} · {format_places([loc['name'] for loc in locations])}",
        "body": f"{headline} ({until})" if until else headline,
        "data": {"alertId": alert.id, "locationId": locations[0]["id"]},
        "sound": "default",
        "priority": "high" if warning else "default",
    }
    end = _parse_time(alert.ends) or _parse_time(alert.expires)
    if end is not None and end > (now or _utcnow()):
        # Don't deliver an alert after it has ended (e.g. a phone that was off).
        msg["expiration"] = int(end.timestamp())
    if warning and TIME_SENSITIVE:
        msg["interruptionLevel"] = "time-sensitive"
    return msg


def _record_until(alert: nws.PointAlert, now: datetime) -> float:
    end = _parse_time(alert.ends) or _parse_time(alert.expires)
    return ((end + SENT_GRACE) if end else (now + SENT_DEFAULT_TTL)).timestamp()


# ── Decisions ───────────────────────────────────────────────────────────────


# One device's records by (location id, alert id).
DeviceRecords = dict[tuple[str, str], SentRecord]


@dataclass(frozen=True)
class Decision:
    notify: bool
    state: AlertState
    told: bool  # recorded as SentRecord.notified


def decide(
    known: DeviceRecords, locations: list[dict[str, Any]], alert: nws.PointAlert
) -> Optional[Decision]:
    """Decide *alert* for one device, given all its *locations* the alert covers.

    The decision is recorded for every one of them. None = already handled.
    """
    if all((loc["id"], alert.id) in known for loc in locations):
        return None
    current = AlertState.of(alert.event, alert.parameters.model_dump())
    chain = {alert.id, *alert.references}
    prior = [(loc_id, rec) for (loc_id, alert_id), rec in known.items() if alert_id in chain]

    told = [rec.state for _, rec in prior if rec.notified]
    if told:
        base = reduce(AlertState.merge, told)
        return Decision(escalated(base, current), base.merge(current), told=True)

    def is_news(loc: dict[str, Any]) -> bool:
        seen = [rec.state for loc_id, rec in prior if loc_id == loc["id"]]
        if seen:  # recorded silently here before
            return escalated(reduce(AlertState.merge, seen), current)
        return bool(loc.get("primed")) or is_warning(alert.event)

    if any(is_news(loc) for loc in locations):
        return Decision(True, current, told=True)
    silent = [rec.state for _, rec in prior]
    return Decision(False, reduce(AlertState.merge, silent, current), told=False)


# ── Expo transport ──────────────────────────────────────────────────────────


@dataclass
class _Pending:
    id: str
    token: str
    sent_at: float


_pending_receipts: list[_Pending] = []


async def _post(url: str, payload: Any) -> Any:
    res = await _client.post(url, json=payload)
    res.raise_for_status()
    return res.json()


async def send_messages(messages: list[dict[str, Any]]) -> list[Optional[dict[str, Any]]]:
    """Send in batches of BATCH_SIZE. Returns one ticket per message, or None
    for messages whose batch failed (network / HTTP / malformed response)."""
    tickets: list[Optional[dict[str, Any]]] = []
    for i in range(0, len(messages), BATCH_SIZE):
        batch = messages[i : i + BATCH_SIZE]
        try:
            body = await _post(EXPO_PUSH_URL, batch)
            data = body.get("data") if isinstance(body, dict) else None
            if not isinstance(data, list) or len(data) != len(batch):
                raise ValueError("malformed Expo response")
            tickets.extend(t if isinstance(t, dict) else {"status": "error"} for t in data)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Expo push batch of %d failed: %s", len(batch), exc)
            tickets.extend([None] * len(batch))
    return tickets


def _ticket_error(ticket: dict[str, Any]) -> Optional[str]:
    if ticket.get("status") == "ok":
        return None
    details = ticket.get("details")
    err = details.get("error") if isinstance(details, dict) else None
    return str(err or ticket.get("message") or "unknown")


async def handle_tickets(
    messages: list[dict[str, Any]], tickets: list[Optional[dict[str, Any]]]
) -> set[str]:
    """Queue receipts, remove DeviceNotRegistered devices. Returns removed tokens."""
    store = get_store()
    removed: set[str] = set()
    now = time.time()
    for msg, ticket in zip(messages, tickets):
        if ticket is None:
            continue
        err = _ticket_error(ticket)
        if err is None:
            if isinstance(ticket.get("id"), str):
                _pending_receipts.append(_Pending(ticket["id"], msg["to"], now))
        elif err == "DeviceNotRegistered":
            removed.add(msg["to"])
        else:
            logger.warning("Expo push ticket error: %s", err)
    if removed:
        async with store.lock:
            for token in removed:
                store.remove_device(token)
            store.save_devices()
            store.save_sent()
        logger.info("Removed %d unregistered device(s)", len(removed))
    return removed


async def check_receipts(now: Optional[float] = None) -> set[str]:
    """Fetch receipts that are due; remove DeviceNotRegistered devices."""
    now = time.time() if now is None else now
    _pending_receipts[:] = [p for p in _pending_receipts if now - p.sent_at < RECEIPT_MAX_AGE_S]
    due = [p for p in _pending_receipts if now - p.sent_at >= RECEIPT_DELAY_S]
    removed: set[str] = set()
    done: set[str] = set()
    for i in range(0, len(due), RECEIPT_BATCH):
        batch = due[i : i + RECEIPT_BATCH]
        try:
            body = await _post(EXPO_RECEIPTS_URL, {"ids": [p.id for p in batch]})
        except Exception as exc:  # noqa: BLE001
            logger.warning("Expo receipts fetch failed: %s", exc)
            continue
        data = body.get("data") if isinstance(body, dict) else None
        if not isinstance(data, dict):
            continue
        for p in batch:
            receipt = data.get(p.id)
            if not isinstance(receipt, dict):
                continue  # not ready yet; retried until RECEIPT_MAX_AGE_S
            done.add(p.id)
            err = _ticket_error(receipt)
            if err == "DeviceNotRegistered":
                removed.add(p.token)
            elif err:
                logger.warning("Expo push receipt error: %s", err)
    _pending_receipts[:] = [p for p in _pending_receipts if p.id not in done]
    if removed:
        store = get_store()
        async with store.lock:
            for token in removed:
                store.remove_device(token)
            store.save_devices()
            store.save_sent()
        logger.info("Removed %d unregistered device(s) from receipts", len(removed))
    return removed


# ── Expiry ──────────────────────────────────────────────────────────────────


def _expiry_message(token: str) -> dict[str, Any]:
    return {
        "to": token,
        "title": "Weather alerts are about to stop",
        "body": "You haven't opened Wx in a while. Open it to keep getting weather alerts.",
        "data": {"expiry": True},
        "sound": "default",
        "priority": "default",
    }


async def expire_devices(now: Optional[datetime] = None) -> set[str]:
    """Remove devices silent for ``DEVICE_EXPIRY``, after a notice. Returns removed tokens.

    ``expiryNoticeAt`` is stored on the device once Expo accepted the notice; a
    registration replaces the device entry and so clears it.
    """
    now = now or _utcnow()
    store = get_store()
    expired: set[str] = set()
    to_notify: dict[str, str] = {}  # token -> the updatedAt judged
    async with store.lock:
        for token, d in store.devices.items():
            seen = _parse_time(d.get("updatedAt"))
            if seen is None:
                continue
            noticed = _parse_time(d.get("expiryNoticeAt"))
            if noticed is None:
                if now - seen >= DEVICE_EXPIRY - EXPIRY_NOTICE:
                    to_notify[token] = d["updatedAt"]
            elif now - seen >= DEVICE_EXPIRY and now - noticed >= EXPIRY_NOTICE:
                expired.add(token)
        for token in expired:
            store.remove_device(token)
        if expired:
            store.save_devices()
            store.save_sent()
            logger.info("Removed %d device(s) not seen for %d days", len(expired), DEVICE_EXPIRY.days)
    if not to_notify:
        return expired

    messages = [_expiry_message(t) for t in to_notify]
    tickets = await send_messages(messages)
    async with store.lock:
        for msg, ticket in zip(messages, tickets):
            d = store.devices.get(msg["to"])
            accepted = ticket is not None and _ticket_error(ticket) is None
            # Not if the send failed (retried next poll) or the app registered meanwhile.
            if accepted and d is not None and d["updatedAt"] == to_notify[msg["to"]]:
                d["expiryNoticeAt"] = _iso(now)
        store.save_devices()
    await handle_tickets(messages, tickets)
    return expired


# ── Poller ──────────────────────────────────────────────────────────────────


def _alerts_by_coverage(
    locations: list[dict[str, Any]], fetched: dict[str, list[nws.PointAlert]]
) -> list[tuple[nws.PointAlert, list[dict[str, Any]]]]:
    """Each alert with the locations it covers (in the given order).

    Oldest alert first: points are cached separately, so one location can still
    show an alert that another location already shows the update of.
    """
    by_id: dict[str, tuple[nws.PointAlert, list[dict[str, Any]]]] = {}
    for loc in locations:
        for alert in fetched.get(_point_key(loc["lat"], loc["lon"]), []):
            by_id.setdefault(alert.id, (alert, []))[1].append(loc)
    epoch = datetime.fromtimestamp(0, timezone.utc)
    return sorted(by_id.values(), key=lambda item: _parse_time(item[0].sent) or epoch)


async def poll_once(now: Optional[datetime] = None) -> int:
    """One pass over all devices. Returns the number of notifications sent."""
    now = now or _utcnow()
    store = get_store()
    async with store.lock:
        snapshot = {
            t: [dict(loc) for loc in d.get("locations", [])] for t, d in store.devices.items()
        }
    if not snapshot:
        return 0

    messages: list[dict[str, Any]] = []
    # Records to commit, each with the indexes of the messages it relies on: its
    # own, or for a silent update the unsent ones it follows from.
    records: list[tuple[SentKey, SentRecord, set[int]]] = []
    # (token, location id) -> messages it relies on; primed once all are sent.
    to_prime: dict[tuple[str, str], set[int]] = {}

    # Look up each distinct point outside the lock (network); a failed point is
    # skipped this round (and its unprimed locations stay unprimed).
    fetched: dict[str, list[nws.PointAlert]] = {}
    points = [_point_key(loc["lat"], loc["lon"]) for locs in snapshot.values() for loc in locs]
    for key in dict.fromkeys(points):
        lat, lon = (float(v) for v in key.split(","))
        try:
            res = await nws.point_alerts(lat=lat, lon=lon)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Push poll: alerts for %s failed: %s", key, exc)
            continue
        fetched[key] = [a for a in res.alerts if qualifies(a.event, a.severity)]

    async with store.lock:
        for token, locs in snapshot.items():
            if token not in store.devices:
                continue  # unregistered meanwhile
            known = {(k[1], k[2]): rec for k, rec in store.sent.items() if k[0] == token}
            relies_on: dict[str, set[int]] = {}  # alert id -> messages, this poll
            for loc in locs:
                if not loc.get("primed") and _point_key(loc["lat"], loc["lon"]) in fetched:
                    to_prime[(token, loc["id"])] = set()
            for alert, covered in _alerts_by_coverage(locs, fetched):
                decision = decide(known, covered, alert)
                if decision is None:
                    continue
                if decision.notify:
                    needs = {len(messages)}
                    messages.append(build_message(token, covered, alert, now))
                else:
                    needs = set().union(*(relies_on.get(r, set()) for r in alert.references))
                relies_on[alert.id] = needs
                rec = SentRecord(decision.state, _record_until(alert, now), decision.told)
                for loc in covered:
                    known[(loc["id"], alert.id)] = rec
                    records.append(((token, loc["id"], alert.id), rec, needs))
                    if (token, loc["id"]) in to_prime:
                        to_prime[(token, loc["id"])] |= needs

    tickets = await send_messages(messages) if messages else []
    # Messages whose batch failed: nothing that relies on them is committed, so
    # the next poll decides (and sends) the same again.
    failed = {i for i, ticket in enumerate(tickets) if ticket is None}

    async with store.lock:
        for sk, rec, needs in records:
            if sk[0] in store.devices and not needs & failed:
                store.sent[sk] = rec
        for (token, loc_id), needs in to_prime.items():
            if needs & failed:
                continue
            for loc in store.devices.get(token, {}).get("locations", []):
                if loc["id"] == loc_id:
                    loc["primed"] = True
        store.prune(now.timestamp())
        store.save_devices()
        store.save_sent()

    if messages:
        await handle_tickets(messages, tickets)
    sent = sum(1 for t in tickets if t is not None)
    if sent:
        logger.info("Push poll: sent %d notification(s)", sent)
    return sent


async def run_poller(stop: asyncio.Event, interval: Optional[float] = None) -> None:
    """Poll until *stop* is set. Never raises (except cancellation)."""
    interval = POLL_INTERVAL_S if interval is None else interval
    while not stop.is_set():
        try:
            await poll_once()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("Push poll failed")
        try:
            await check_receipts()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("Push receipts check failed")
        try:
            await expire_devices()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("Push device expiry failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except asyncio.TimeoutError:
            pass


def poller_enabled() -> bool:
    return os.getenv("PUSH_POLLER", "1").lower() not in ("0", "false", "no")


# ── Routes ───────────────────────────────────────────────────────────────────

router = APIRouter(prefix="/api/push", tags=["push"])


@router.post("/register", response_model=RegisterResponse)
async def register(req: RegisterRequest, request: Request) -> RegisterResponse:
    check_rate("register", client_ip(request))
    n = await register_device(req)
    return RegisterResponse(registered=True, locations=n)


@router.delete("/register", response_model=UnregisterResponse)
async def unregister(req: TokenRequest, request: Request) -> UnregisterResponse:
    check_rate("register", client_ip(request))
    return UnregisterResponse(removed=await unregister_device(req.token))


@router.post("/test", response_model=TestPushResponse)
async def test_push(req: TokenRequest, request: Request) -> TestPushResponse:
    check_rate("test", client_ip(request))
    store = get_store()
    async with store.lock:
        device = store.devices.get(req.token)
        count = len(device["locations"]) if device else 0
    if device is None:
        raise HTTPException(status_code=404, detail="Device not registered")
    msg = {
        "to": req.token,
        "title": "Test notification",
        "body": f"Weather alerts are on for {count} location{'s' if count != 1 else ''}.",
        "data": {"test": True},
        "sound": "default",
        "priority": "high",
    }
    tickets = await send_messages([msg])
    removed = await handle_tickets([msg], tickets)
    if req.token in removed:
        raise HTTPException(status_code=410, detail="Device no longer registered with Expo")
    if tickets[0] is None or _ticket_error(tickets[0]) is not None:
        raise HTTPException(status_code=502, detail="Push service rejected the notification")
    return TestPushResponse(sent=True)

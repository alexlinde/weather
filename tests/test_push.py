"""Push notifications: rules, registration, persistence, poller, Expo transport.

Expo is mocked with httpx.MockTransport and alerts.point_alerts is
monkeypatched; no network.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import alerts, push
from backend.push_rules import (
    EXCLUDED_EVENTS,
    AlertState,
    escalated,
    event_level,
    is_warning,
    qualifies,
)

TOKEN = "ExponentPushToken[abcdefghijklmnop]"
TOKEN2 = "ExpoPushToken[qrstuvwxyz012345]"
NOW = datetime(2026, 12, 11, 23, 0, tzinfo=timezone.utc)
CST = timezone(timedelta(hours=-6))
END = datetime(2026, 12, 11, 19, 45, tzinfo=CST)  # 01:45Z next day UTC, same day CST


def pa(alert_id: str, event: str, severity: str = "Severe", **kw) -> alerts.PointAlert:
    params = kw.pop("parameters", {})
    return alerts.PointAlert(
        id=alert_id,
        event=event,
        severity=severity,
        urgency="Immediate",
        headline=kw.pop("headline", f"{event} issued for Some County"),
        ends=kw.pop("ends", END.isoformat()),
        expires=kw.pop("expires", END.isoformat()),
        parameters=alerts.WarningParameters(**params),
        **kw,
    )


# ── Rules ────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "event,severity,expected",
    [
        ("Tornado Warning", "Extreme", True),
        ("Severe Thunderstorm Watch", "Moderate", True),
        ("Winter Weather Advisory", "Minor", True),
        ("Wind Advisory", "Moderate", True),
        ("Evacuation Immediate", "Unknown", True),
        ("Special Weather Statement", "Moderate", False),
        ("Special Weather Statement", "Severe", True),
        ("Hazardous Weather Outlook", "Minor", False),
        ("Air Quality Alert", "Unknown", False),
        ("Rip Current Statement", "Moderate", False),
        ("Beach Hazards Statement", "Moderate", False),
        ("Beach Hazards Statement", "Extreme", True),
        ("Air Stagnation Advisory", "Minor", False),
        ("Flood Statement", "Minor", False),
        ("Flood Statement", "Severe", True),
    ],
)
def test_qualifies(event, severity, expected):
    assert qualifies(event, severity) is expected


def test_excluded_list_contains_requested_products():
    for e in (
        "Special Weather Statement",
        "Hazardous Weather Outlook",
        "Air Quality Alert",
        "Rip Current Statement",
        "Beach Hazards Statement",
    ):
        assert e in EXCLUDED_EVENTS


def test_levels():
    assert is_warning("Tornado Warning") and is_warning("Extreme Wind Warning")
    assert not is_warning("Tornado Watch") and not is_warning("Wind Advisory")
    assert event_level("Tornado Warning") > event_level("Tornado Watch") > event_level("Wind Advisory")


def st(event, **params):
    return AlertState.of(event, params)


@pytest.mark.parametrize(
    "before,after,expected",
    [
        (st("Severe Thunderstorm Warning"), st("Tornado Warning"), True),
        (st("Tornado Watch"), st("Tornado Warning"), True),
        (st("Flood Watch"), st("Flash Flood Warning"), True),
        (st("Tornado Warning"), st("Tornado Warning"), False),  # extension / text update
        (st("Tornado Warning"), st("Severe Thunderstorm Warning"), False),  # downgrade
        (st("Tornado Warning"), st("Tornado Warning", tornadoDamageThreat="CONSIDERABLE"), True),
        (
            st("Tornado Warning", tornadoDamageThreat="CONSIDERABLE"),
            st("Tornado Warning", tornadoDamageThreat="CATASTROPHIC"),
            True,
        ),
        (
            st("Tornado Warning", tornadoDamageThreat="CATASTROPHIC"),
            st("Tornado Warning", tornadoDamageThreat="CONSIDERABLE"),
            False,
        ),
        (
            st("Severe Thunderstorm Warning"),
            st("Severe Thunderstorm Warning", thunderstormDamageThreat="DESTRUCTIVE"),
            True,
        ),
        (
            st("Flash Flood Warning", flashFloodDamageThreat="CONSIDERABLE"),
            st("Flash Flood Warning", flashFloodDamageThreat="CATASTROPHIC"),
            True,
        ),
        (
            st("Tornado Warning", tornadoDetection="RADAR INDICATED"),
            st("Tornado Warning", tornadoDetection="OBSERVED"),
            True,
        ),
    ],
)
def test_escalated(before, after, expected):
    assert escalated(before, after) is expected


def test_merge_keeps_maximum():
    a = st("Tornado Warning", tornadoDamageThreat="CONSIDERABLE")
    b = st("Tornado Warning")
    merged = a.merge(b)
    # A dip and a return to CONSIDERABLE is not an escalation.
    assert not escalated(merged, st("Tornado Warning", tornadoDamageThreat="CONSIDERABLE"))
    assert AlertState.from_json(merged.to_json()) == merged


# ── Fixtures ─────────────────────────────────────────────────────────────────


class Expo:
    """Mock Expo push service."""

    def __init__(self):
        self.batches: list[list[dict]] = []
        self.receipt_requests: list[list[str]] = []
        self.ticket_for = lambda msg: {"status": "ok", "id": f"r-{msg['to']}-{msg['data'].get('alertId')}"}
        self.receipts: dict[str, dict] = {}
        self.fail = False

    @property
    def messages(self) -> list[dict]:
        return [m for b in self.batches for m in b]

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.fail:
            return httpx.Response(503, text="down")
        body = json.loads(request.content)
        if request.url.path.endswith("/getReceipts"):
            self.receipt_requests.append(body["ids"])
            return httpx.Response(200, json={"data": {i: self.receipts[i] for i in body["ids"] if i in self.receipts}})
        assert len(body) <= push.BATCH_SIZE
        self.batches.append(body)
        return httpx.Response(200, json={"data": [self.ticket_for(m) for m in body]})


@pytest.fixture
def expo(monkeypatch, tmp_path):
    push.reset_store(tmp_path / "push")
    # register_device prunes by the wall clock: keep it at the alerts' own time.
    monkeypatch.setattr(push.time, "time", NOW.timestamp)
    mock = Expo()
    monkeypatch.setattr(push, "_client", httpx.AsyncClient(transport=httpx.MockTransport(mock.handler)))
    yield mock
    push.reset_store(tmp_path / "push")


@pytest.fixture
def nws(monkeypatch):
    """point_alerts replacement: alerts per rounded point, records calls."""

    class Fake:
        by_point: dict[str, list[alerts.PointAlert]] = {}
        calls: list[str] = []
        fail: set[str] = set()

    fake = Fake()
    fake.by_point, fake.calls, fake.fail = {}, [], set()

    async def point_alerts(lat: float, lon: float):
        key = f"{lat:.3f},{lon:.3f}"
        fake.calls.append(key)
        if key in fake.fail:
            raise RuntimeError("NWS down")
        return alerts.PointAlertsResponse(alerts=fake.by_point.get(key, []), updated="x")

    monkeypatch.setattr(alerts, "point_alerts", point_alerts)
    return fake


@pytest.fixture
def client(expo):
    app = FastAPI()
    app.include_router(push.router)
    with TestClient(app) as c:
        yield c


def loc(id_="home", name="Home", lat=35.1, lon=-97.4):
    return {"id": id_, "name": name, "lat": lat, "lon": lon}


def reg(client, token=TOKEN, locations=None, **extra):
    return client.post(
        "/api/push/register",
        json={"token": token, "platform": "ios", "locations": locations if locations is not None else [loc()], **extra},
    )


def run(coro):
    return asyncio.run(coro)


async def register(token=TOKEN, locations=None, primed=False):
    req = push.RegisterRequest(token=token, platform="ios", locations=locations if locations is not None else [loc()])
    await push.register_device(req)
    if primed:
        for l in push.get_store().devices[token]["locations"]:
            l["primed"] = True


# ── Registration ─────────────────────────────────────────────────────────────


def test_register_and_unregister(client, expo):
    res = reg(client)
    assert res.status_code == 200
    assert res.json() == {"registered": True, "locations": 1}
    store = push.get_store()
    assert store.devices[TOKEN]["locations"][0]["name"] == "Home"
    res = client.request("DELETE", "/api/push/register", json={"token": TOKEN})
    assert res.json() == {"removed": True}
    assert TOKEN not in store.devices
    assert client.request("DELETE", "/api/push/register", json={"token": TOKEN}).json() == {"removed": False}


@pytest.mark.parametrize(
    "token",
    ["abc", "ExponentPushToken[]", "ExponentPushToken[abc def ghij]", "FooPushToken[abcdefghij]", "ExponentPushToken[" + "a" * 200 + "]"],
)
def test_register_rejects_bad_tokens(client, token):
    assert reg(client, token=token).status_code == 422


@pytest.mark.parametrize(
    "bad",
    [
        {"id": "", "name": "X", "lat": 1, "lon": 1},
        {"id": "a/b", "name": "X", "lat": 1, "lon": 1},
        {"id": "a", "name": "   ", "lat": 1, "lon": 1},
        {"id": "a", "name": "X" * 81, "lat": 1, "lon": 1},
        {"id": "a", "name": "X", "lat": 91, "lon": 1},
        {"id": "a", "name": "X", "lat": 1, "lon": -181},
    ],
)
def test_register_rejects_bad_locations(client, bad):
    assert reg(client, locations=[bad]).status_code == 422


def test_register_rejects_bad_platform_and_duplicates(client):
    assert reg(client, platform="web").status_code == 422
    assert reg(client, locations=[loc("a"), loc("a")]).status_code == 422


def test_location_cap(client):
    assert reg(client, locations=[loc(f"l{i}") for i in range(25)]).status_code == 200
    assert reg(client, locations=[loc(f"l{i}") for i in range(26)]).status_code == 422


def test_device_cap(client, monkeypatch):
    monkeypatch.setitem(push.RATE_LIMITS, "register", (1000, 60.0))
    for i in range(push.MAX_DEVICES):
        assert reg(client, token=f"ExponentPushToken[device{i:04d}xx]").status_code == 200
    assert reg(client, token="ExponentPushToken[onetoomanyxx]").status_code == 409
    # Existing devices can still update.
    assert reg(client, token="ExponentPushToken[device0000xx]", locations=[]).status_code == 200


def test_response_does_not_echo_data(client):
    reg(client, token=TOKEN2, locations=[loc("secret", "Secret Place")])
    body = reg(client).text
    assert "Secret" not in body and TOKEN2 not in body


def test_rate_limit_register(client, monkeypatch):
    monkeypatch.setitem(push.RATE_LIMITS, "register", (3, 60.0))
    assert [reg(client).status_code for _ in range(4)] == [200, 200, 200, 429]
    assert client.request("DELETE", "/api/push/register", json={"token": TOKEN}).status_code == 429


def test_rate_limit_window_slides():
    push._rate.clear()
    for t in range(5):
        push.check_rate("test", "1.2.3.4", now=100.0 + t)
    with pytest.raises(push.HTTPException):
        push.check_rate("test", "1.2.3.4", now=110.0)
    push.check_rate("test", "1.2.3.4", now=161.0)  # first one aged out
    push._rate.clear()


def test_client_ip_ignores_xff_from_public_peer():
    class Req:
        def __init__(self, host, xff):
            self.client = type("C", (), {"host": host})()
            self.headers = {"x-forwarded-for": xff} if xff else {}

    assert push.client_ip(Req("172.18.0.2", "1.1.1.1, 9.9.9.9")) == "9.9.9.9"
    assert push.client_ip(Req("8.8.8.8", "1.1.1.1")) == "8.8.8.8"
    assert push.client_ip(Req("127.0.0.1", None)) == "127.0.0.1"


# ── Persistence ──────────────────────────────────────────────────────────────


def test_persistence_round_trip(expo, nws, tmp_path):
    run(register(locations=[loc(), loc("cabin", "Cabin", 39.3, -120.2)]))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning")]
    run(push.poll_once(NOW))
    store2 = push.PushStore(tmp_path / "push")
    assert set(store2.devices) == {TOKEN}
    assert [l["id"] for l in store2.devices[TOKEN]["locations"]] == ["home", "cabin"]
    assert all(l["primed"] for l in store2.devices[TOKEN]["locations"])
    assert (TOKEN, "home", "tor1") in store2.sent
    assert store2.sent[(TOKEN, "home", "tor1")].state.event == "Tornado Warning"
    # Atomic writes leave no temp files behind.
    assert sorted(p.name for p in (tmp_path / "push").iterdir()) == ["devices.json", "sent.json"]


def test_corrupt_files_start_empty(tmp_path):
    d = tmp_path / "push"
    d.mkdir()
    (d / "devices.json").write_text("{not json")
    (d / "sent.json").write_text(json.dumps({"sent": [{"bad": 1}]}))
    store = push.PushStore(d)
    assert store.devices == {} and store.sent == {}


# ── Poller ───────────────────────────────────────────────────────────────────


def test_first_poll_sends_only_warnings_then_dedupes(expo, nws):
    run(register())
    nws.by_point["35.100,-97.400"] = [
        pa("tor1", "Tornado Warning", "Extreme"),
        pa("watch1", "Tornado Watch"),
        pa("adv1", "Wind Advisory", "Moderate"),
        pa("sps", "Special Weather Statement", "Moderate"),
    ]
    assert run(push.poll_once(NOW)) == 1
    assert [m["data"]["alertId"] for m in expo.messages] == ["tor1"]
    # Second poll: nothing new.
    assert run(push.poll_once(NOW)) == 0
    # A new advisory after priming is sent; SPS still is not.
    nws.by_point["35.100,-97.400"].append(pa("adv2", "Winter Weather Advisory", "Minor"))
    assert run(push.poll_once(NOW)) == 1
    assert expo.messages[-1]["data"]["alertId"] == "adv2"


def test_message_payload(expo, nws):
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [
        pa("tor1", "Tornado Warning", headline="Tornado Warning issued December 11 at 6:52PM CST until 7:45PM CST by NWS Norman OK"),
        pa("adv1", "Wind Advisory", "Moderate", headline="  Wind   Advisory  " + "x" * 300),
    ]
    run(push.poll_once(NOW))
    tor, adv = expo.messages
    assert tor == {
        "to": TOKEN,
        "title": "Tornado Warning · Home",
        "body": "Tornado Warning issued December 11 at 6:52PM CST until 7:45PM CST by NWS Norman OK (until 7:45 PM)",
        "data": {"alertId": "tor1", "locationId": "home"},
        "sound": "default",
        "priority": "high",
        "expiration": int(END.timestamp()),
    }
    assert adv["priority"] == "default"
    assert adv["body"].startswith("Wind Advisory xxx")
    assert len(adv["body"].split(" (until")[0]) == push.HEADLINE_MAX
    assert "interruptionLevel" not in tor


def test_time_sensitive_flag(expo, nws, monkeypatch):
    monkeypatch.setattr(push, "TIME_SENSITIVE", True)
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning"), pa("w", "Tornado Watch")]
    run(push.poll_once(NOW))
    by_id = {m["data"]["alertId"]: m for m in expo.messages}
    assert by_id["tor1"]["interruptionLevel"] == "time-sensitive"
    assert "interruptionLevel" not in by_id["w"]


def test_format_until_other_day():
    a = pa("x", "Winter Storm Warning", ends="2026-12-13T06:00:00-06:00")
    assert push.format_until(a, NOW) == "until Sun 6:00 AM"
    assert push.format_until(pa("y", "Tornado Warning", ends=None, expires=None), NOW) is None


def test_update_without_escalation_does_not_renotify(expo, nws):
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [pa("svr1", "Severe Thunderstorm Warning")]
    run(push.poll_once(NOW))
    # Update (extension) references the sent alert: silent.
    nws.by_point["35.100,-97.400"] = [pa("svr2", "Severe Thunderstorm Warning", references=["svr1"])]
    assert run(push.poll_once(NOW)) == 0
    # Escalation to a tornado warning referencing the chain: one more.
    nws.by_point["35.100,-97.400"] = [pa("tor3", "Tornado Warning", references=["svr2", "svr1"])]
    assert run(push.poll_once(NOW)) == 1
    assert expo.messages[-1]["data"]["alertId"] == "tor3"
    # Damage threat rises: one more; then a downgrade in a later update: silent.
    nws.by_point["35.100,-97.400"] = [
        pa("tor4", "Tornado Warning", references=["tor3"], parameters={"tornadoDamageThreat": "CATASTROPHIC"})
    ]
    assert run(push.poll_once(NOW)) == 1
    nws.by_point["35.100,-97.400"] = [pa("tor5", "Tornado Warning", references=["tor4"])]
    nws.by_point["35.100,-97.400"].append(
        pa("tor6", "Tornado Warning", references=["tor5"], parameters={"tornadoDamageThreat": "CATASTROPHIC"})
    )
    assert run(push.poll_once(NOW)) == 0
    assert len(expo.messages) == 3


def test_watch_upgraded_to_warning_notifies(expo, nws):
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [pa("ffa", "Flood Watch", "Moderate")]
    run(push.poll_once(NOW))
    nws.by_point["35.100,-97.400"] = [pa("ffw", "Flash Flood Warning", references=["ffa"])]
    assert run(push.poll_once(NOW)) == 1


def test_update_silently_recorded_during_priming(expo, nws):
    # A watch already active at registration is recorded silently; its
    # upgrade to a warning later still notifies.
    run(register())
    nws.by_point["35.100,-97.400"] = [pa("toa", "Tornado Watch")]
    assert run(push.poll_once(NOW)) == 0
    nws.by_point["35.100,-97.400"] = [pa("toa2", "Tornado Watch", references=["toa"])]
    assert run(push.poll_once(NOW)) == 0
    nws.by_point["35.100,-97.400"] = [pa("tor", "Tornado Warning")]
    assert run(push.poll_once(NOW)) == 1


def test_devices_share_lookups_per_rounded_point(expo, nws):
    run(register(TOKEN, [loc("home", lat=35.10001, lon=-97.40001)], primed=True))
    run(register(TOKEN2, [loc("mine", "Mine", lat=35.1004, lon=-97.4004)], primed=True))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning")]
    run(push.poll_once(NOW))
    assert nws.calls == ["35.100,-97.400"]
    assert sorted(m["to"] for m in expo.messages) == sorted([TOKEN, TOKEN2])
    assert {m["title"] for m in expo.messages} == {"Tornado Warning · Home", "Tornado Warning · Mine"}


def test_batches_of_100(expo, nws):
    locs = [loc(f"l{i}", f"L{i}", lat=30 + i * 0.01, lon=-97) for i in range(25)]
    run(register(TOKEN, locs, primed=True))
    for i in range(25):
        nws.by_point[f"{30 + i * 0.01:.3f},-97.000"] = [pa(f"a{i}-{j}", "Wind Advisory", "Moderate") for j in range(10)]
    assert run(push.poll_once(NOW)) == 250
    assert [len(b) for b in expo.batches] == [100, 100, 50]


def test_failed_send_is_retried(expo, nws):
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning")]
    expo.fail = True
    assert run(push.poll_once(NOW)) == 0
    assert (TOKEN, "home", "tor1") not in push.get_store().sent
    expo.fail = False
    assert run(push.poll_once(NOW)) == 1


def test_unprimed_location_stays_unprimed_when_nws_fails(expo, nws):
    run(register())
    nws.fail.add("35.100,-97.400")
    run(push.poll_once(NOW))
    assert push.get_store().devices[TOKEN]["locations"][0]["primed"] is False


def test_device_not_registered_ticket_removes_device(expo, nws):
    run(register(TOKEN, primed=True))
    run(register(TOKEN2, [loc("x", "X")], primed=True))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning")]
    expo.ticket_for = lambda m: (
        {"status": "error", "message": "gone", "details": {"error": "DeviceNotRegistered"}}
        if m["to"] == TOKEN
        else {"status": "ok", "id": "rid-2"}
    )
    run(push.poll_once(NOW))
    store = push.get_store()
    assert TOKEN not in store.devices and TOKEN2 in store.devices
    assert not any(k[0] == TOKEN for k in store.sent)


def test_receipts_remove_device(expo, nws):
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning")]
    run(push.poll_once(NOW))
    rid = f"r-{TOKEN}-tor1"
    assert [p.id for p in push._pending_receipts] == [rid]
    sent_at = push._pending_receipts[0].sent_at
    # Not due yet: no request.
    run(push.check_receipts(now=sent_at + 60))
    assert expo.receipt_requests == []
    # Due, but no receipt yet: stays pending.
    run(push.check_receipts(now=sent_at + push.RECEIPT_DELAY_S))
    assert expo.receipt_requests == [[rid]] and len(push._pending_receipts) == 1
    expo.receipts[rid] = {"status": "error", "details": {"error": "DeviceNotRegistered"}}
    removed = run(push.check_receipts(now=sent_at + push.RECEIPT_DELAY_S + 60))
    assert removed == {TOKEN}
    assert TOKEN not in push.get_store().devices
    assert push._pending_receipts == []


def test_sent_records_pruned_after_end_plus_a_day(expo, nws):
    run(register(primed=True))
    nws.by_point["35.100,-97.400"] = [pa("tor1", "Tornado Warning")]
    run(push.poll_once(NOW))
    nws.by_point["35.100,-97.400"] = []
    run(push.poll_once(END + timedelta(hours=23)))
    assert (TOKEN, "home", "tor1") in push.get_store().sent
    run(push.poll_once(END + timedelta(days=1, minutes=1)))
    assert (TOKEN, "home", "tor1") not in push.get_store().sent


def test_removed_location_records_pruned_and_moved_location_reprimed(expo, nws):
    run(register(locations=[loc(), loc("cabin", "Cabin", 39.3, -120.2)], primed=True))
    nws.by_point["39.300,-120.200"] = [pa("wsw", "Winter Storm Warning")]
    run(push.poll_once(NOW))
    run(register(locations=[loc()]))
    assert not any(k[1] == "cabin" for k in push.get_store().sent)
    assert push.get_store().devices[TOKEN]["locations"][0]["primed"] is True
    run(register(locations=[loc(lat=40.0, lon=-100.0)]))
    assert push.get_store().devices[TOKEN]["locations"][0]["primed"] is False


def test_poller_survives_errors(expo, nws, monkeypatch):
    calls = {"n": 0}

    async def boom(now=None):
        calls["n"] += 1
        raise RuntimeError("kaboom")

    monkeypatch.setattr(push, "poll_once", boom)

    async def main():
        stop = asyncio.Event()
        task = asyncio.create_task(push.run_poller(stop, interval=0.01))
        await asyncio.sleep(0.1)
        stop.set()
        await asyncio.wait_for(task, 1)

    run(main())
    assert calls["n"] >= 2


def test_poll_with_nws_and_expo_errors_does_not_raise(expo, nws):
    run(register(primed=True))
    nws.fail.add("35.100,-97.400")
    expo.fail = True
    assert run(push.poll_once(NOW)) == 0


# ── One notification per alert per device ───────────────────────────────────

HOME, NEAR, FAR = "35.100,-97.400", "35.110,-97.400", "39.300,-120.200"


def current(lat=35.11, lon=-97.4):
    """The built-in current location, by default ~1 km from Home."""
    return loc("current", "Brooklyn", lat, lon)


def cabin():
    return loc("cabin", "Cabin", 39.3, -120.2)


def titles(expo):
    return [m["title"] for m in expo.messages]


def poll(nws, now=NOW, **by_point):
    """One poll with these alerts in effect (home=, near=, far=)."""
    points = {"home": HOME, "near": NEAR, "far": FAR}
    nws.by_point = {points[k]: v for k, v in by_point.items()}
    return run(push.poll_once(now))


@pytest.mark.parametrize(
    "names,expected",
    [
        (["Home"], "Home"),
        (["Home", "Brooklyn"], "Home & Brooklyn"),
        (["Home", "Brooklyn", "Cabin"], "Home, Brooklyn +1"),
        (["Home", "Brooklyn", "Cabin", "Work"], "Home, Brooklyn +2"),
        (["Home", "Home"], "Home"),
        (["Home", "Brooklyn", "Home"], "Home & Brooklyn"),
    ],
)
def test_format_places(names, expected):
    assert push.format_places(names) == expected


@pytest.mark.parametrize("primed", [True, False])
def test_alert_covering_two_locations_sends_one_message(expo, nws, primed):
    run(register(locations=[loc(), current()], primed=primed))
    tor = pa("tor1", "Tornado Warning")
    assert poll(nws, home=[tor], near=[tor]) == 1
    (msg,) = expo.messages
    assert msg["title"] == "Tornado Warning · Home & Brooklyn"
    assert msg["data"] == {"alertId": "tor1", "locationId": "home"}
    assert {k[1] for k in push.get_store().sent} == {"home", "current"}
    assert all(l["primed"] for l in push.get_store().devices[TOKEN]["locations"])
    assert poll(nws, home=[tor], near=[tor]) == 0


def test_merged_message_follows_stored_order_and_counts_the_rest(expo, nws):
    run(register(locations=[current(), cabin(), loc()], primed=True))
    tor = pa("tor1", "Tornado Warning")
    assert poll(nws, home=[tor], near=[tor], far=[tor]) == 1
    (msg,) = expo.messages
    assert msg["title"] == "Tornado Warning · Brooklyn, Cabin +1"
    assert msg["data"]["locationId"] == "current"


def test_same_name_is_printed_once(expo, nws):
    run(register(locations=[loc(), loc("home2", "Home", lat=35.11)], primed=True))
    tor = pa("tor1", "Tornado Warning")
    assert poll(nws, home=[tor], near=[tor]) == 1
    assert titles(expo) == ["Tornado Warning · Home"]


def test_different_alerts_are_not_merged(expo, nws):
    run(register(locations=[loc(), current()], primed=True))
    assert poll(nws, home=[pa("a", "Flood Warning")], near=[pa("b", "Flood Warning")]) == 2
    assert sorted(titles(expo)) == ["Flood Warning · Brooklyn", "Flood Warning · Home"]


def test_location_entering_a_sent_alert_is_silent(expo, nws):
    tor = pa("tor1", "Tornado Warning")
    run(register(locations=[loc(), current(39.3, -120.2)], primed=True))
    assert poll(nws, home=[tor]) == 1
    # The current location moves into the area, then another location is added there.
    run(register(locations=[loc(), current()]))
    assert poll(nws, home=[tor], near=[tor]) == 0
    run(register(locations=[loc(), current(), loc("work", "Work", lat=35.11)]))
    assert poll(nws, home=[tor], near=[tor]) == 0
    assert {k[1] for k in push.get_store().sent} == {"home", "current", "work"}


def test_location_entering_an_update_of_a_sent_alert_is_silent(expo, nws):
    run(register(locations=[loc(), current()], primed=True))
    assert poll(nws, home=[pa("svr1", "Severe Thunderstorm Warning")]) == 1
    svr2 = pa("svr2", "Severe Thunderstorm Warning", references=["svr1"])
    assert poll(nws, near=[svr2]) == 0


def test_escalation_covering_two_locations_notifies_once(expo, nws):
    run(register(locations=[loc(), current()], primed=True))
    assert poll(nws, home=[pa("svr1", "Severe Thunderstorm Warning")]) == 1
    # Brooklyn has no record of the chain: the escalation is judged for the device.
    tor = pa("tor2", "Tornado Warning", references=["svr1"])
    assert poll(nws, home=[tor], near=[tor]) == 1
    assert titles(expo)[-1] == "Tornado Warning · Home & Brooklyn"
    assert poll(nws, home=[tor], near=[tor]) == 0
    tor3 = pa("tor3", "Tornado Warning", references=["tor2"])
    assert poll(nws, home=[tor3], near=[tor3]) == 0


@pytest.mark.parametrize("refs", [["w2"], ["w2", "w1"]])
@pytest.mark.parametrize("event", ["Tornado Watch", "Tornado Warning"])
def test_silent_update_carries_told_along_the_chain(expo, nws, tmp_path, event, refs):
    run(register(locations=[loc(), current(), cabin()], primed=True))
    assert poll(nws, home=[pa("w1", event)]) == 1
    w2 = pa("w2", event, references=["w1"])
    assert poll(nws, home=[w2]) == 0
    push.reset_store(tmp_path / "push")  # told-ness survives a restart
    # Another location comes under the silent update itself ...
    assert poll(nws, home=[w2], near=[w2]) == 0
    # ... and a third one only under its next update.
    assert poll(nws, far=[pa("w3", event, references=refs)]) == 0
    # A real escalation still gets through, once.
    worse = pa("w4", event, references=["w3"], parameters={"tornadoDamageThreat": "CATASTROPHIC"})
    assert poll(nws, home=[worse], far=[worse]) == 1


def test_silently_primed_watch_still_notifies_when_it_covers_home(expo, nws):
    run(register(primed=True))
    run(register(locations=[loc(), current()]))  # Brooklyn is new: not primed
    watch = pa("toa", "Tornado Watch")
    assert poll(nws, near=[watch]) == 0
    assert push.get_store().sent[(TOKEN, "current", "toa")].notified is False
    # The first notification names every location covered, Brooklyn included.
    assert poll(nws, home=[watch], near=[watch]) == 1
    assert titles(expo) == ["Tornado Watch · Home & Brooklyn"]
    assert push.get_store().sent[(TOKEN, "current", "toa")].notified is True
    assert poll(nws, home=[watch], near=[watch]) == 0


def test_update_of_silently_primed_watch_notifies_for_home(expo, nws):
    run(register(primed=True))
    run(register(locations=[loc(), current()]))
    assert poll(nws, near=[pa("toa", "Tornado Watch")]) == 0
    toa2 = pa("toa2", "Tornado Watch", references=["toa"])
    assert poll(nws, near=[toa2]) == 0  # suppressed update of an untold watch
    assert push.get_store().sent[(TOKEN, "current", "toa2")].notified is False
    assert poll(nws, home=[pa("toa3", "Tornado Watch", references=["toa2"])]) == 1


def test_failed_merged_message_commits_nothing_and_is_retried(expo, nws):
    # Home is primed, Brooklyn is not: its watch would be primed silently alone.
    run(register(primed=True))
    run(register(locations=[loc(), current()]))
    watch = pa("toa", "Tornado Watch")
    expo.fail = True
    assert poll(nws, home=[watch], near=[watch]) == 0
    store = push.get_store()
    assert store.sent == {}
    assert [l["primed"] for l in store.devices[TOKEN]["locations"]] == [True, False]
    expo.fail = False
    assert poll(nws, home=[watch], near=[watch]) == 1
    assert titles(expo) == ["Tornado Watch · Home & Brooklyn"]
    assert all(l["primed"] for l in store.devices[TOKEN]["locations"])
    assert poll(nws, home=[watch], near=[watch]) == 0


def test_silent_update_of_a_failed_message_is_not_recorded(expo, nws):
    # Points are cached separately: Brooklyn can already show the update of the
    # alert Home still shows. The older one is decided first, whatever the order.
    run(register(locations=[current(), loc()], primed=True))
    old = pa("svr1", "Severe Thunderstorm Warning", sent="2026-12-11T16:00:00-06:00")
    new = pa("svr2", "Severe Thunderstorm Warning", sent="2026-12-11T22:05:00Z", references=["svr1"])
    expo.fail = True
    assert poll(nws, home=[old], near=[new]) == 0
    assert push.get_store().sent == {}  # else svr2 would never be sent
    expo.fail = False
    assert poll(nws, home=[old], near=[new]) == 1
    assert [m["data"]["alertId"] for m in expo.messages] == ["svr1"]
    assert poll(nws, home=[new], near=[new]) == 0


def test_removing_a_covered_location_does_not_resend(expo, nws):
    run(register(locations=[loc(), current()], primed=True))
    tor = pa("tor1", "Tornado Warning")
    assert poll(nws, home=[tor], near=[tor]) == 1
    run(register(locations=[current()]))
    assert {k[1] for k in push.get_store().sent} == {"current"}
    assert poll(nws, near=[tor]) == 0
    # Told-ness lives on in Brooklyn's record: adding Home back is silent too.
    run(register(locations=[loc(), current()]))
    assert poll(nws, home=[tor], near=[tor]) == 0


def test_devices_are_independent(expo, nws):
    tor = pa("tor1", "Tornado Warning")
    run(register(TOKEN, [loc(), current()], primed=True))
    assert poll(nws, home=[tor], near=[tor]) == 1
    run(register(TOKEN2, [loc(), current()], primed=True))
    assert poll(nws, home=[tor], near=[tor]) == 1
    assert [m["to"] for m in expo.messages] == [TOKEN, TOKEN2]


def test_old_sent_file(expo, nws, tmp_path):
    """Before told-ness was carried, silent updates were saved as notified=False."""
    run(register(locations=[loc(), current(), cabin()], primed=True))

    def rec(loc_id, alert_id, event, **notified):
        state = AlertState.of(event, {}).to_json()
        return {"token": TOKEN, "locationId": loc_id, "alertId": alert_id, "state": state, "until": END.timestamp(), **notified}

    sent = [
        # The production duplicate: one alert recorded as sent at both locations.
        rec("home", "dup", "Flood Warning", notified=True),
        rec("current", "dup", "Flood Warning", notified=True),
        rec("home", "svr2", "Severe Thunderstorm Warning", notified=False),  # update of a sent one
        rec("home", "toa", "Tornado Watch", notified=False),  # silently primed
        rec("home", "older", "Wind Advisory"),  # no flag at all
    ]
    (tmp_path / "push" / "sent.json").write_text(json.dumps({"version": 1, "sent": sent}))
    store = push.reset_store(tmp_path / "push")
    assert {k[2]: r.notified for k, r in store.sent.items()} == {
        "dup": True, "svr2": True, "toa": False, "older": True,
    }
    dup = pa("dup", "Flood Warning")
    svr3 = pa("svr3", "Severe Thunderstorm Warning", references=["svr2"])
    assert poll(nws, home=[dup], near=[dup, svr3], far=[dup]) == 0
    assert poll(nws, far=[pa("toa", "Tornado Watch")]) == 1


# ── Test endpoint ────────────────────────────────────────────────────────────


def test_test_push_only_to_registered(client, expo):
    assert client.post("/api/push/test", json={"token": TOKEN}).status_code == 404
    assert expo.messages == []
    reg(client, locations=[loc(), loc("b", "B")])
    res = client.post("/api/push/test", json={"token": TOKEN})
    assert res.status_code == 200 and res.json() == {"sent": True}
    (msg,) = expo.messages
    assert msg["to"] == TOKEN and msg["data"] == {"test": True}
    assert "2 locations" in msg["body"]


def test_test_push_device_not_registered(client, expo):
    reg(client)
    expo.ticket_for = lambda m: {"status": "error", "details": {"error": "DeviceNotRegistered"}}
    assert client.post("/api/push/test", json={"token": TOKEN}).status_code == 410
    assert TOKEN not in push.get_store().devices


def test_test_push_rate_limited(client, monkeypatch):
    monkeypatch.setitem(push.RATE_LIMITS, "test", (2, 60.0))
    reg(client)
    codes = [client.post("/api/push/test", json={"token": TOKEN}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


# ── Expiry ───────────────────────────────────────────────────────────────────


async def _seen(days_ago: float, token=TOKEN):
    await register(token=token)
    push.get_store().devices[token]["updatedAt"] = push._iso(NOW - timedelta(days=days_ago))


def _expire(at=NOW):
    return run(push.expire_devices(at))


def test_expiry_leaves_recent_devices_alone(expo):
    run(_seen(82))
    assert _expire() == set()
    assert expo.messages == [] and TOKEN in push.get_store().devices


def test_expiry_notice_once_then_removal(expo):
    run(_seen(83))
    assert _expire() == set()
    assert [m["title"] for m in expo.messages] == ["Weather alerts are about to stop"]
    _expire(NOW + timedelta(days=6))
    assert len(expo.messages) == 1 and TOKEN in push.get_store().devices
    assert _expire(NOW + timedelta(days=7)) == {TOKEN}
    assert push.get_store().devices == {} and len(expo.messages) == 1
    assert json.loads(push.get_store().devices_path.read_text())["devices"] == {}


def test_expiry_long_silent_device_still_gets_the_full_notice(expo):
    run(_seen(200))
    assert _expire() == set()
    assert _expire(NOW + timedelta(days=6)) == set()
    assert _expire(NOW + timedelta(days=7)) == {TOKEN}


def test_expiry_registering_after_the_notice_keeps_the_device(expo):
    run(_seen(85))
    _expire()
    run(register())
    assert "expiryNoticeAt" not in push.get_store().devices[TOKEN]
    push.get_store().devices[TOKEN]["updatedAt"] = push._iso(NOW)
    assert _expire(NOW + timedelta(days=10)) == set()
    assert len(expo.messages) == 1


@pytest.mark.parametrize("failure", ["transport", "ticket"])
def test_expiry_failed_notice_is_retried_and_never_expires_unwarned(expo, failure):
    run(_seen(120))
    accept = expo.ticket_for
    if failure == "transport":
        expo.fail = True
    else:
        expo.ticket_for = lambda m: {"status": "error", "details": {"error": "MessageRateExceeded"}}
    assert _expire() == set()
    assert _expire(NOW + timedelta(days=30)) == set()
    assert "expiryNoticeAt" not in push.get_store().devices[TOKEN]
    expo.fail, expo.ticket_for = False, accept
    assert _expire(NOW + timedelta(days=30)) == set()
    assert "expiryNoticeAt" in push.get_store().devices[TOKEN]
    assert _expire(NOW + timedelta(days=37)) == {TOKEN}

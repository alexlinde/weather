"""NWS alerts proxy: filtering, geometry, caching, stale fallback, validation.

api.weather.gov is mocked with httpx.MockTransport; no network.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import alerts

FUTURE = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
PAST = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()

SQUARE = [[-97.0, 35.0], [-96.0, 35.0], [-96.0, 36.0], [-97.0, 36.0], [-97.0, 35.0]]
HOLE = [[-96.8, 35.2], [-96.2, 35.2], [-96.2, 35.8], [-96.8, 35.2]]


def feature(alert_id: str, event: str, geometry=None, **props):
    p = {
        "id": alert_id,
        "event": event,
        "severity": "Severe",
        "urgency": "Immediate",
        "certainty": "Observed",
        "status": "Actual",
        "messageType": "Alert",
        "headline": f"{event} issued",
        "description": "desc",
        "instruction": "take cover",
        "areaDesc": "Some County, OK",
        "senderName": "NWS Norman OK",
        "onset": PAST,
        "expires": FUTURE,
        "ends": FUTURE,
        "parameters": {},
    }
    p.update(props)
    return {"id": f"https://api.weather.gov/alerts/{alert_id}", "geometry": geometry, "properties": p}


def poly(*rings):
    return {"type": "Polygon", "coordinates": list(rings)}


class Upstream:
    """Mock api.weather.gov: records requests, serves features or fails."""

    def __init__(self, features=None):
        self.features = features or []
        self.fail = False
        self.requests: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.fail:
            return httpx.Response(503, text="down")
        return httpx.Response(200, json={"type": "FeatureCollection", "features": self.features})


@pytest.fixture
def upstream(monkeypatch):
    alerts.clear_cache()
    up = Upstream()
    monkeypatch.setattr(
        alerts,
        "_client",
        httpx.AsyncClient(
            transport=httpx.MockTransport(up.handler),
            headers={"User-Agent": alerts.USER_AGENT, "Accept": "application/geo+json"},
        ),
    )
    yield up
    alerts.clear_cache()


@pytest.fixture
def client(upstream):
    app = FastAPI()
    app.include_router(alerts.router)
    with TestClient(app) as c:
        yield c


# ── Geometry ─────────────────────────────────────────────────────────────────


def test_geometry_polygon_and_holes():
    assert alerts.geometry_polygons(poly(SQUARE, HOLE)) == [[SQUARE, HOLE]]


def test_geometry_multipolygon():
    other = [[-90.0, 30.0], [-89.0, 30.0], [-89.0, 31.0], [-90.0, 30.0]]
    g = {"type": "MultiPolygon", "coordinates": [[SQUARE], [other]]}
    assert alerts.geometry_polygons(g) == [[SQUARE], [other]]


def test_geometry_null_and_invalid():
    assert alerts.geometry_polygons(None) == []
    assert alerts.geometry_polygons({"type": "Point", "coordinates": [-97, 35]}) == []
    # Degenerate outer ring (<3 points) drops the polygon; bad hole is skipped.
    assert alerts.geometry_polygons(poly([[-97, 35], [-96, 35]])) == []
    assert alerts.geometry_polygons(poly(SQUARE, [[0, 0]])) == [[SQUARE]]


def test_geometry_rounds_coordinates():
    g = poly([[-97.123456, 35.987654], [-96.0, 35.0], [-96.5, 36.0]])
    assert alerts.geometry_polygons(g)[0][0][0] == [-97.1235, 35.9877]


# ── /api/alerts/active ───────────────────────────────────────────────────────


def test_active_filters_events_and_geometry(client, upstream):
    upstream.features = [
        feature(
            "tor",
            "Tornado Warning",
            poly(SQUARE),
            parameters={
                "tornadoDetection": ["RADAR INDICATED"],
                "maxHailSize": ["1.00"],
                "maxWindGust": ["60 MPH"],
                "tornadoDamageThreat": ["CONSIDERABLE"],
            },
        ),
        feature("svr", "Severe Thunderstorm Warning", {"type": "MultiPolygon", "coordinates": [[SQUARE], [SQUARE]]}),
        feature("nogeo", "Flash Flood Warning", None),  # zone-based: dropped
        feature("watch", "Tornado Watch", poly(SQUARE)),  # not a polygon event
        feature("test", "Tornado Warning", poly(SQUARE), status="Test"),
        feature("cancel", "Tornado Warning", poly(SQUARE), messageType="Cancel"),
        feature("ended", "Tornado Warning", poly(SQUARE), ends=PAST, expires=PAST),
    ]
    res = client.get("/api/alerts/active")
    assert res.status_code == 200
    body = res.json()
    assert body["stale"] is False
    assert [a["id"] for a in body["alerts"]] == ["tor", "svr"]
    tor = body["alerts"][0]
    assert tor["event"] == "Tornado Warning"
    assert tor["polygons"] == [[SQUARE]]
    assert tor["parameters"]["tornadoDetection"] == "RADAR INDICATED"
    assert tor["parameters"]["maxHailSize"] == "1.00"
    assert tor["parameters"]["maxWindGust"] == "60 MPH"
    assert tor["parameters"]["tornadoDamageThreat"] == "CONSIDERABLE"
    assert tor["parameters"]["flashFloodDamageThreat"] is None
    assert len(body["alerts"][1]["polygons"]) == 2

    req = upstream.requests[0]
    assert req.url.path == "/alerts/active"
    assert req.url.params["event"].split(",") == list(alerts.POLYGON_EVENTS)
    assert req.headers["user-agent"] == "weather-radar-app/1.0"
    assert req.headers["accept"] == "application/geo+json"


def test_active_drops_superseded(client, upstream):
    upstream.features = [
        feature("old", "Tornado Warning", poly(SQUARE)),
        feature("new", "Tornado Warning", poly(SQUARE), messageType="Update", references=[{"identifier": "old"}]),
    ]
    assert [a["id"] for a in client.get("/api/alerts/active").json()["alerts"]] == ["new"]


def test_active_caches_for_ttl(client, upstream, monkeypatch):
    upstream.features = [feature("tor", "Tornado Warning", poly(SQUARE))]
    client.get("/api/alerts/active")
    client.get("/api/alerts/active")
    assert len(upstream.requests) == 1
    # Expire the entry: next call refetches.
    for e in alerts._store.values():
        e.expires_at = 0
    client.get("/api/alerts/active")
    assert len(upstream.requests) == 2


def test_active_stale_fallback(client, upstream):
    upstream.features = [feature("tor", "Tornado Warning", poly(SQUARE))]
    first = client.get("/api/alerts/active").json()
    for e in alerts._store.values():
        e.expires_at = 0
    upstream.fail = True
    res = client.get("/api/alerts/active")
    assert res.status_code == 200
    body = res.json()
    assert body["stale"] is True
    assert [a["id"] for a in body["alerts"]] == ["tor"]
    assert body["updated"] == first["updated"]


def test_active_upstream_failure_without_cache(client, upstream):
    upstream.fail = True
    assert client.get("/api/alerts/active").status_code == 502


def test_concurrent_callers_share_one_request(upstream):
    upstream.features = [feature("tor", "Tornado Warning", poly(SQUARE))]

    async def run():
        return await asyncio.gather(*(alerts.active_warnings() for _ in range(5)))

    results = asyncio.run(run())
    assert len(upstream.requests) == 1
    assert all(r.alerts[0].id == "tor" for r in results)


# ── /api/alerts/point ────────────────────────────────────────────────────────


def test_point_includes_zone_alerts(client, upstream):
    upstream.features = [
        feature("watch", "Tornado Watch", None, severity="Severe", urgency="Expected"),
        feature("wsw", "Winter Storm Warning", None, severity="Moderate"),
        feature("cancel", "Tornado Warning", poly(SQUARE), messageType="Cancel"),
    ]
    res = client.get("/api/alerts/point", params={"lat": 35.12345, "lon": -97.4321})
    assert res.status_code == 200
    body = res.json()
    assert [a["id"] for a in body["alerts"]] == ["watch", "wsw"]
    a = body["alerts"][0]
    assert a["event"] == "Tornado Watch"
    assert a["urgency"] == "Expected"
    assert a["description"] == "desc"
    assert a["instruction"] == "take cover"
    assert a["senderName"] == "NWS Norman OK"
    assert upstream.requests[0].url.params["point"] == "35.123,-97.432"


def test_point_passes_references_and_parameters(client, upstream):
    upstream.features = [
        feature(
            "tor2",
            "Tornado Warning",
            poly(SQUARE),
            messageType="Update",
            references=[{"identifier": "tor1", "sender": "w-nws.webmaster@noaa.gov"}, {"bad": 1}],
            parameters={"tornadoDamageThreat": ["CONSIDERABLE"], "tornadoDetection": ["OBSERVED"]},
        ),
    ]
    a = client.get("/api/alerts/point", params={"lat": 35.5, "lon": -96.5}).json()["alerts"][0]
    assert a["messageType"] == "Update"
    assert a["references"] == ["tor1"]
    assert a["parameters"]["tornadoDamageThreat"] == "CONSIDERABLE"
    assert a["parameters"]["tornadoDetection"] == "OBSERVED"


def test_point_cache_keyed_by_rounded_point(client, upstream):
    client.get("/api/alerts/point", params={"lat": 35.1231, "lon": -97.4321})
    client.get("/api/alerts/point", params={"lat": 35.1234, "lon": -97.4324})  # same rounded point
    assert len(upstream.requests) == 1
    client.get("/api/alerts/point", params={"lat": 36.0, "lon": -97.0})
    assert len(upstream.requests) == 2


def test_point_stale_fallback(client, upstream):
    upstream.features = [feature("watch", "Tornado Watch", None)]
    client.get("/api/alerts/point", params={"lat": 35, "lon": -97})
    for e in alerts._store.values():
        e.expires_at = 0
    upstream.fail = True
    body = client.get("/api/alerts/point", params={"lat": 35, "lon": -97}).json()
    assert body["stale"] is True
    assert body["alerts"][0]["id"] == "watch"


@pytest.mark.parametrize(
    "params",
    [
        {"lat": 91, "lon": 0},
        {"lat": -91, "lon": 0},
        {"lat": 0, "lon": 181},
        {"lat": 0, "lon": -181},
        {"lat": "abc", "lon": 0},
        {"lat": 35},
        {},
    ],
)
def test_point_validation(client, upstream, params):
    assert client.get("/api/alerts/point", params=params).status_code == 422
    assert upstream.requests == []

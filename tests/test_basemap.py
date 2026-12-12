"""Basemap tile proxy: validation, upstream headers, caching, in-flight sharing,
errors, rate limit. MapTiler is mocked with httpx.MockTransport; no network."""

from __future__ import annotations

import asyncio
import time

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import basemap

PNG = basemap.PNG_MAGIC + b"fake-tile-bytes"


class Upstream:
    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.status = 200
        self.body = PNG
        self.delay = 0.0

    async def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.delay:
            await asyncio.sleep(self.delay)
        return httpx.Response(self.status, content=self.body)


@pytest.fixture
def upstream(monkeypatch, tmp_path):
    basemap.clear_cache()
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MAPTILER_API_KEY", "secret-key")
    monkeypatch.delenv("BASEMAP_ORIGIN", raising=False)
    up = Upstream()
    monkeypatch.setattr(basemap, "_client", httpx.AsyncClient(transport=httpx.MockTransport(up.handler)))
    yield up
    basemap.clear_cache()


@pytest.fixture
def client(upstream):
    app = FastAPI()
    app.include_router(basemap.router)
    with TestClient(app) as c:
        yield c


def test_tile_ok_headers_and_upstream_request(client, upstream):
    r = client.get("/api/basemap/streets-v2-dark/3/2/4.png")
    assert r.status_code == 200
    assert r.content == PNG
    assert r.headers["content-type"] == "image/png"
    assert "max-age=2592000" in r.headers["cache-control"]
    req = upstream.requests[0]
    assert req.url.path == "/maps/streets-v2-dark/3/2/4.png"
    assert req.url.params["key"] == "secret-key"
    assert req.headers["origin"] == "https://wx.somefamilies.com"
    assert req.headers["referer"].startswith("https://wx.somefamilies.com")
    assert b"secret-key" not in r.content and "secret-key" not in str(r.headers)


def test_origin_configurable(client, upstream, monkeypatch):
    monkeypatch.setenv("BASEMAP_ORIGIN", "https://example.test/")
    client.get("/api/basemap/streets-v2-light/1/0/0.png")
    assert upstream.requests[0].headers["origin"] == "https://example.test"


@pytest.mark.parametrize(
    "path",
    [
        "/api/basemap/satellite/3/2/4.png",
        "/api/basemap/dark_all/3/2/4.png",
        "/api/basemap/streets-v2-dark/19/0/0.png",
        "/api/basemap/streets-v2-dark/-1/0/0.png",
        "/api/basemap/streets-v2-dark/3/8/0.png",
        "/api/basemap/streets-v2-dark/3/0/8.png",
        "/api/basemap/streets-v2-dark/3/-1/0.png",
        "/api/basemap/streets-v2-dark/3/a/0.png",
        "/api/basemap/..%2F..%2Fx/3/0/0.png",
    ],
)
def test_rejected_without_upstream_call(client, upstream, path):
    r = client.get(path)
    assert r.status_code in (404, 422)
    assert upstream.requests == []


def test_zoom_bounds_accepted(client):
    assert client.get("/api/basemap/streets-v2-dark/0/0/0.png").status_code == 200
    assert client.get("/api/basemap/streets-v2-dark/18/262143/262143.png").status_code == 200


def test_memory_cache(client, upstream):
    for _ in range(3):
        assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code == 200
    assert len(upstream.requests) == 1


def test_disk_cache_survives_memory_clear(client, upstream, tmp_path):
    client.get("/api/basemap/streets-v2-dark/3/2/4.png")
    assert (tmp_path / "basemap" / "streets-v2-dark" / "3" / "2_4.png").read_bytes() == PNG
    basemap._mem.clear()
    assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").content == PNG
    assert len(upstream.requests) == 1


def test_expired_disk_entry_refetched(client, upstream, tmp_path):
    client.get("/api/basemap/streets-v2-dark/3/2/4.png")
    path = tmp_path / "basemap" / "streets-v2-dark" / "3" / "2_4.png"
    old = time.time() - 31 * 86400
    import os

    os.utime(path, (old, old))
    basemap._mem.clear()
    client.get("/api/basemap/streets-v2-dark/3/2/4.png")
    assert len(upstream.requests) == 2


def test_disk_prune_respects_size_cap(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("BASEMAP_DISK_MAX_MB", "1")
    d = tmp_path / "basemap" / "s" / "1"
    d.mkdir(parents=True)
    now = time.time()
    for i in range(4):
        p = d / f"{i}_0.png"
        p.write_bytes(b"x" * 400_000)
        import os

        os.utime(p, (now - 100 + i, now - 100 + i))
    basemap._disk_prune()
    left = sorted(p.name for p in d.iterdir())
    assert left == ["2_0.png", "3_0.png"]  # oldest removed until <= 1 MB


def test_memory_lru_bounded(monkeypatch):
    basemap.clear_cache()
    monkeypatch.setenv("BASEMAP_MEM_TILES", "3")
    for i in range(10):
        basemap._mem_put(str(i), b"x")
    assert list(basemap._mem) == ["7", "8", "9"]
    basemap.clear_cache()


def test_inflight_shared(upstream, monkeypatch):
    upstream.delay = 0.05

    async def run():
        return await asyncio.gather(*[basemap.get_tile("streets-v2-dark", 4, 5, 6) for _ in range(8)])

    results = asyncio.run(run())
    assert all(r == PNG for r in results)
    assert len(upstream.requests) == 1


@pytest.mark.parametrize("status", [403, 404, 500])
def test_upstream_error_502_and_not_cached(client, upstream, status):
    upstream.status = status
    assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code == 502
    upstream.status = 200
    assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code == 200


def test_upstream_non_png_is_502(client, upstream):
    upstream.body = b"<html>nope</html>"
    assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code == 502


def test_upstream_network_error_502(client, monkeypatch):
    def boom(request):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(basemap, "_client", httpx.AsyncClient(transport=httpx.MockTransport(boom)))
    assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code == 502


def test_missing_key_503(client, monkeypatch):
    monkeypatch.setenv("MAPTILER_API_KEY", "")
    assert client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code == 503


def test_rate_limit(client, monkeypatch):
    monkeypatch.setattr(basemap, "RATE_LIMIT", (5, 60.0))
    codes = [client.get("/api/basemap/streets-v2-dark/3/2/4.png").status_code for _ in range(7)]
    assert codes == [200] * 5 + [429] * 2

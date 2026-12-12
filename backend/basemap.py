"""Basemap tile proxy: ``GET /api/basemap/{style}/{z}/{x}/{y}.png``.

Why: the MapTiler key is origin-restricted (production domain + localhost:8081).
Web sends an Origin header and works with direct MapTiler URLs; native image
downloads send none and get 403. Native therefore loads tiles through this
proxy, which fetches from MapTiler server-side with ``Origin`` / ``Referer``
set to ``BASEMAP_ORIGIN`` (default ``https://wx.somefamilies.com``). The key
never goes to the client on this path.

Not an open proxy: only the styles in ``STYLES`` (the ones the app uses), z 0-18,
x/y inside ``[0, 2**z)``; anything else is a 404 before any upstream call.

Caching: bounded in-memory LRU (``BASEMAP_MEM_TILES``, default 400 tiles), a disk
cache under ``DATA_DIR/basemap`` (files older than ``BASEMAP_DISK_MAX_AGE_DAYS``,
default 30, are refetched; total size capped at ``BASEMAP_DISK_MAX_MB``, default
500, oldest files pruned first), one shared in-flight upstream fetch per tile, and
a long ``Cache-Control`` (tiles are static). Per-IP rate limit: 900 requests per
minute (map panning loads tiles in bursts of ~20-60).

Upstream failure (non-200, network error) -> 502, nothing cached. Missing key -> 503.
"""

from __future__ import annotations

import asyncio
import logging
import os
import tempfile
import time
from collections import OrderedDict, defaultdict, deque
from pathlib import Path
from typing import Optional

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from .push import client_ip

logger = logging.getLogger(__name__)

# App style name -> MapTiler map id.
STYLES: dict[str, str] = {
    "streets-v2-dark": "streets-v2-dark",
    "streets-v2-light": "streets-v2-light",
}
MAX_ZOOM = 18
DEFAULT_ORIGIN = "https://wx.somefamilies.com"
CACHE_CONTROL = "public, max-age=2592000, immutable"  # 30 days
RATE_LIMIT = (900, 60.0)  # requests, seconds, per IP
_RATE_MAX_KEYS = 4096
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

router = APIRouter(prefix="/api/basemap")

_client = httpx.AsyncClient(timeout=httpx.Timeout(10.0), headers={"User-Agent": "weather-radar-app/1.0"})

_mem: "OrderedDict[str, bytes]" = OrderedDict()
_inflight: dict[str, "asyncio.Future[bytes]"] = {}
_rate: dict[str, deque[float]] = defaultdict(deque)
_disk_writes = 0


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


def _disk_dir() -> Path:
    base = Path(os.environ.get("DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
    return base / "basemap"


def clear_cache() -> None:
    """Tests: drop memory state (not disk)."""
    _mem.clear()
    _inflight.clear()
    _rate.clear()


def check_rate(ip: str, now: Optional[float] = None) -> None:
    limit, window = RATE_LIMIT
    now = time.monotonic() if now is None else now
    if len(_rate) > _RATE_MAX_KEYS:
        for k in [k for k, q in _rate.items() if not q or q[-1] < now - window]:
            del _rate[k]
    q = _rate[ip]
    while q and q[0] <= now - window:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(status_code=429, detail="Too many requests")
    q.append(now)


# ── Disk cache ──────────────────────────────────────────────────────────────


def _disk_path(style: str, z: int, x: int, y: int) -> Path:
    return _disk_dir() / style / str(z) / f"{x}_{y}.png"


def _disk_read(path: Path) -> Optional[bytes]:
    try:
        max_age = _env_int("BASEMAP_DISK_MAX_AGE_DAYS", 30) * 86400
        if time.time() - path.stat().st_mtime > max_age:
            return None
        data = path.read_bytes()
        return data if data.startswith(PNG_MAGIC) else None
    except OSError:
        return None


def _disk_write(path: Path, data: bytes) -> None:
    global _disk_writes
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
        _disk_writes += 1
        if _disk_writes % 200 == 0:
            _disk_prune()
    except OSError as exc:
        logger.warning("basemap disk write failed: %s", exc)


def _disk_prune() -> None:
    """Delete expired files, then oldest files until under the size cap."""
    cap = _env_int("BASEMAP_DISK_MAX_MB", 500) * 1024 * 1024
    max_age = _env_int("BASEMAP_DISK_MAX_AGE_DAYS", 30) * 86400
    now = time.time()
    files: list[tuple[float, int, Path]] = []
    for p in _disk_dir().rglob("*.png"):
        try:
            st = p.stat()
        except OSError:
            continue
        if now - st.st_mtime > max_age:
            p.unlink(missing_ok=True)
        else:
            files.append((st.st_mtime, st.st_size, p))
    total = sum(s for _, s, _ in files)
    for _, size, p in sorted(files):
        if total <= cap:
            break
        p.unlink(missing_ok=True)
        total -= size


# ── Fetch ───────────────────────────────────────────────────────────────────


def _mem_put(key: str, data: bytes) -> None:
    _mem[key] = data
    _mem.move_to_end(key)
    limit = max(1, _env_int("BASEMAP_MEM_TILES", 400))
    while len(_mem) > limit:
        _mem.popitem(last=False)


async def _fetch_upstream(style: str, z: int, x: int, y: int) -> bytes:
    key = os.getenv("MAPTILER_API_KEY", "")
    if not key:
        raise HTTPException(status_code=503, detail="Basemap not configured")
    origin = os.getenv("BASEMAP_ORIGIN", DEFAULT_ORIGIN).rstrip("/")
    url = f"https://api.maptiler.com/maps/{STYLES[style]}/{z}/{x}/{y}.png"
    try:
        res = await _client.get(
            url, params={"key": key}, headers={"Origin": origin, "Referer": origin + "/"}
        )
    except httpx.HTTPError as exc:
        logger.warning("basemap upstream error %s: %s", type(exc).__name__, style)
        raise HTTPException(status_code=502, detail="Basemap upstream error") from None
    if res.status_code != 200 or not res.content.startswith(PNG_MAGIC):
        logger.warning("basemap upstream status %s for %s/%d/%d/%d", res.status_code, style, z, x, y)
        raise HTTPException(status_code=502, detail="Basemap upstream error")
    return res.content


async def get_tile(style: str, z: int, x: int, y: int) -> bytes:
    k = f"{style}/{z}/{x}/{y}"
    hit = _mem.get(k)
    if hit is not None:
        _mem.move_to_end(k)
        return hit
    fut = _inflight.get(k)
    if fut is not None:
        return await asyncio.shield(fut)
    fut = asyncio.get_running_loop().create_future()
    _inflight[k] = fut
    try:
        path = _disk_path(style, z, x, y)
        data = await asyncio.to_thread(_disk_read, path)
        if data is None:
            data = await _fetch_upstream(style, z, x, y)
            await asyncio.to_thread(_disk_write, path, data)
        _mem_put(k, data)
        fut.set_result(data)
        return data
    except BaseException as exc:
        fut.set_exception(exc if isinstance(exc, Exception) else RuntimeError("cancelled"))
        fut.exception()  # mark retrieved when nobody else awaits
        raise
    finally:
        _inflight.pop(k, None)


@router.get("/{style}/{z}/{x}/{y}.png", include_in_schema=False)
async def basemap_tile(style: str, z: int, x: int, y: int, request: Request) -> Response:
    if style not in STYLES or not 0 <= z <= MAX_ZOOM or not (0 <= x < 2**z) or not (0 <= y < 2**z):
        raise HTTPException(status_code=404, detail="Not found")
    check_rate(client_ip(request))
    data = await get_tile(style, z, x, y)
    return Response(content=data, media_type="image/png", headers={"Cache-Control": CACHE_CONTROL})

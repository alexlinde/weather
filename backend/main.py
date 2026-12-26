"""
FastAPI backend for the Weather Radar viewer.

Endpoints:
    GET /api/radar/composite-raw/{timestamp}/{z}/{x}/{y}.bin — 33-level composite (256×256 uint8)
    GET /api/radar/levels-raw/{timestamp}/{z}/{x}/{y}.bin    — up to 20 levels for 3D (k×256×256 uint8)
    GET /api/radar/atlas-raw/{timestamp}/{z}/{x}/{y}.bin     — 8 display levels (256×2048 uint8; older app builds)
    GET /api/radar/product-raw/{product}/{timestamp}/{z}/{x}/{y}.bin — 2D product (256×256 uint8)
    GET /api/radar/overview-raw/{timestamp}.bin?factor=4|8&product= — low-res CONUS (max-pooled; categorical: prevailing category)
    GET /api/radar/cross-section/{timestamp}.bin             — vertical slice along a line (levels × distance uint8, X-Facts)
    GET /api/radar/slices/suggest                            — slice lines worth looking at in a map view
    GET /api/radar/products                                  — product registry (codec, ramp, legend)
    GET /api/radar/motion-raw/{timestamp}.bin                — motion field (raw RGB)
    GET /api/radar/motion/{timestamp}.png                    — motion vector field (RGB PNG)
    GET /api/radar/timestamps                                — available timestamps (+ revs)
    GET /api/radar/refresh                           — force re-seed
    POST/DELETE /api/push/register, POST /api/push/test — NWS alert push (backend/push.py)
    GET /api/weather/hourly?lat=&lon=&units=[&stationId=] — NWS hourly + station observed (backend/weather/nws.py)
    GET /api/weather/forecastlog/stats               — forecast / observation log (backend/weather/forecast_log.py)
    GET /api/config                                  — frontend map config
    GET /api/basemap/{style}/{z}/{x}/{y}.png         — basemap tile proxy (native)
    GET /health                                      — cache status
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import os
import re

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
)
logger = logging.getLogger(__name__)

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).parent.parent / ".env")
except ImportError:
    pass

from .observability import init_sentry, install_log_redaction  # noqa: E402

install_log_redaction()  # API keys never reach the logs
init_sentry()  # no-op unless SENTRY_DSN is set


# ── Lifespan: migrate legacy cache, evict stale files, seed frames ───────────


DEV_MODE = os.getenv("DEV_MODE", "").lower() in ("1", "true", "yes")


REFRESH_INTERVAL_S = 30
PURGE_MAX_AGE_H = 3.0
PURGE_MAX_FRAMES = 60


def _load_malloc_trim():
    """glibc ``malloc_trim``, or None (macOS, musl)."""
    import ctypes
    import ctypes.util

    try:
        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
        fn = libc.malloc_trim
    except (OSError, AttributeError):
        return None
    fn.argtypes = [ctypes.c_size_t]
    fn.restype = ctypes.c_int
    return fn


_malloc_trim = _load_malloc_trim()


def release_free_memory() -> None:
    """Hand freed heap memory back to the OS (glibc ``malloc_trim(0)``; no-op elsewhere).

    Frame builds, product decodes and tile renders free hundreds of MB of
    medium-sized numpy buffers between long-lived cache arrays; glibc keeps
    those pages in its arenas, so RSS ratchets up although the memory is
    free. Called after the seed and after each refresh that did work.
    """
    if _malloc_trim is not None:
        _malloc_trim(0)


@asynccontextmanager
async def lifespan(app: FastAPI):
    import threading
    from . import disk_cache, pipeline

    disk_cache.migrate_legacy_cache()
    if not os.getenv("MAPTILER_API_KEY"):
        # Required: the app has no fallback basemap source and draws radar over a blank map.
        logger.error("MAPTILER_API_KEY is not set: the radar map will have no basemap")
    # In dev mode we keep whatever is on disk (often old sample data) and never
    # touch S3, so skip age-based eviction that would wipe the cached frames.
    if not DEV_MODE:
        disk_cache.evict_older_than(hours=24)

    _refresh_stop = asyncio.Event()

    async def _periodic_refresh():
        """Check S3 for new frames and purge stale data every REFRESH_INTERVAL_S."""
        while not _refresh_stop.is_set():
            try:
                await asyncio.sleep(REFRESH_INTERVAL_S)
            except asyncio.CancelledError:
                break
            if _refresh_stop.is_set():
                break
            try:
                fetched = await asyncio.to_thread(pipeline.refresh_new_frames)
                purged = await asyncio.to_thread(
                    pipeline.purge_stale_data, PURGE_MAX_AGE_H, PURGE_MAX_FRAMES,
                )
                if fetched or purged:
                    logger.info(
                        "Periodic refresh: %d frames built/rebuilt, %d stale entries purged",
                        fetched, purged,
                    )
                    await asyncio.to_thread(release_free_memory)
            except Exception:
                logger.exception("Periodic refresh failed")

    refresh_task: asyncio.Task | None = None
    if DEV_MODE:
        n = pipeline.warm_from_disk(limit=30)
        logger.info("DEV_MODE: warmed %d frames from disk cache (no S3, no refresh)", n)
    else:
        def _bg_seed():
            try:
                n = pipeline.seed_frames(60)
                release_free_memory()
                logger.info("Seeding complete: %d timestamps cached", n)
            except Exception:
                logger.exception("Frame seeding failed")

        threading.Thread(target=_bg_seed, daemon=True, name="cache-seed").start()
        logger.info("Cache seeding started in background — server ready")

        refresh_task = asyncio.create_task(_periodic_refresh())
        logger.info("Periodic refresh task started (every %ds)", REFRESH_INTERVAL_S)

    from . import push

    push_task: asyncio.Task | None = None
    if push.poller_enabled():
        push_task = asyncio.create_task(push.run_poller(_refresh_stop))
        logger.info("Push alert poller started (every %ds)", push.POLL_INTERVAL_S)

    from .weather import forecast_log

    log_task: asyncio.Task | None = None
    if forecast_log.enabled():
        log_task = asyncio.create_task(forecast_log.run_poller(_refresh_stop))
        logger.info("Forecast log poller started (every %ds)", forecast_log.interval_s())

    yield

    _refresh_stop.set()
    if log_task is not None:
        log_task.cancel()
        try:
            await log_task
        except asyncio.CancelledError:
            pass
    if push_task is not None:
        push_task.cancel()
        try:
            await push_task
        except asyncio.CancelledError:
            pass
    if refresh_task is not None:
        refresh_task.cancel()
        try:
            await refresh_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="Weather Radar API", version="5.0.0", lifespan=lifespan)

# Level 9 (the default) costs 5-8x the CPU of 6 for ~1 % smaller tiles; bodies
# under 128 KB (every tile) are compressed on the event loop.
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=6)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET"],
    allow_headers=["*"],
    # Raw-byte endpoints describe their payload in headers; cross-origin
    # clients (Expo web dev server) can only read them if exposed.
    expose_headers=["X-Width", "X-Height", "X-North", "X-South", "X-West", "X-East",
                    "X-Heights-M", "X-Length-Km", "X-Bands", "X-Facts"],
)

# Weather Company proxy: /api/weather/{current,forecast,history}
from .weather import weather_router  # noqa: E402

app.include_router(weather_router)
from .ai.candidates import SliceSuggestions  # noqa: E402
from .ai.facts_slice import line_facts  # noqa: E402
from .coverage import RadarCoverage  # noqa: E402
from .nowcast import router as nowcast_router  # noqa: E402  GET /api/radar/nowcast

app.include_router(nowcast_router)

from .alerts import router as alerts_router  # noqa: E402  NWS alerts: /api/alerts/*

app.include_router(alerts_router)

from .push import router as push_router  # noqa: E402  Push notifications: /api/push/*

app.include_router(push_router)
from .basemap import router as basemap_router  # noqa: E402  Basemap tile proxy: /api/basemap/*

app.include_router(basemap_router)


# ── Raw tiles (single-channel uint8, uploaded straight to an R8 DataTexture) ──
#
# Tile URLs are immutable-cached. They are keyed by timestamp, and clients add
# ``?v={rev}`` (the frame revision from /timestamps) so a rebuilt frame gets new
# URLs. The server ignores the query string and always serves the current rev.


MAX_FRAMES = 30
_TILE_HEADERS = {"Cache-Control": "public, max-age=3600, immutable"}


def _check_zoom(z: int) -> None:
    from .tiles import MAX_ZOOM, MIN_ZOOM

    if z < MIN_ZOOM or z > MAX_ZOOM:
        raise HTTPException(status_code=400, detail=f"Zoom must be {MIN_ZOOM}–{MAX_ZOOM}")


def _frame_entry(timestamp: str, z: int, with_grids: bool = False) -> dict:
    from .cache import tilt_cache

    _check_zoom(z)
    entry = tilt_cache.get(timestamp, with_grids=with_grids)
    if entry is None:
        raise HTTPException(status_code=404, detail="Timestamp not found")
    return entry


def _published_entry(timestamp: str) -> dict | None:
    """The frame's entry in the (in-memory) timestamps list: its current revs."""
    from . import disk_cache

    for e in disk_cache.list_tilt_grid_timestamps():
        if e.get("timestamp") == timestamp:
            return e
    return None


def _published_rev(timestamp: str, product_id: str) -> int | None:
    """Current rev of a frame's product from the timestamps list, without loading the
    frame. None: unknown product, unpublished frame, or product not attached."""
    from .products import PRODUCTS

    product = PRODUCTS.get(product_id)
    pub = _published_entry(timestamp) if product is not None else None
    if pub is None:
        return None
    rev = pub.get("rev") if product.is_reflectivity else (pub.get("products") or {}).get(product.id)
    return rev or None


def _tile_response(content: bytes) -> Response:
    return Response(content=content, media_type="application/octet-stream", headers=_TILE_HEADERS)


def _product_grid(entry: dict, product_id: str):
    """Return (product, sparse grid, rev) for a frame entry, or raise 404.

    ``reflectivity`` is the frame's composite (rev = frame rev); other products
    are attached grids with their own rev.
    """
    from .products import PRODUCTS

    product = PRODUCTS.get(product_id)
    if product is None:
        raise HTTPException(status_code=404, detail="Unknown product")
    if product.is_reflectivity:
        grid = entry.get("composite")
        rev = entry["meta"].get("rev")
    else:
        grid = (entry.get("products") or {}).get(product_id)
        rev = (entry.get("product_revs") or {}).get(product_id)
    if grid is None:
        # Legacy frame (pre-33-level) or product not attached to this frame.
        raise HTTPException(status_code=404, detail=f"{product.label} not available")
    return product, grid, rev


def _serve_2d_tile(product_id: str, timestamp: str, z: int, x: int, y: int) -> Response:
    from .tiles import composite_tile_cache, render_product_raw

    # Tile cache first, keyed by the current revs from the timestamps list, so a
    # cached tile never needs its frame in memory.
    _check_zoom(z)
    rev = _published_rev(timestamp, product_id)
    if rev:
        cached = composite_tile_cache.get((timestamp, product_id, rev, z, x, y))
        if cached is not None:
            return _tile_response(cached)

    entry = _frame_entry(timestamp, z)
    product, grid, rev = _product_grid(entry, product_id)
    cache_key = (timestamp, product.id, rev, z, x, y)
    cached = composite_tile_cache.get(cache_key)
    if cached is None:
        cached = render_product_raw(grid, entry["meta"], product.codec, z, x, y)
        composite_tile_cache.put(cache_key, cached)
    return _tile_response(cached)


@app.get("/api/radar/composite-raw/{timestamp}/{z}/{x}/{y}.bin")
def radar_composite_tile_raw(timestamp: str, z: int, x: int, y: int):
    """Serve a 256×256 single-channel uint8 composite tile as raw bytes.

    Composite = fmax over all 33 MRMS levels (precomputed per frame).
    Encoding: uint8 = round((dBZ + 30) * 2), 0 = no echo; row-major, north-first.
    Same bytes as ``product-raw/reflectivity``.
    """
    return _serve_2d_tile("reflectivity", timestamp, z, x, y)


@app.get("/api/radar/product-raw/{product}/{timestamp}/{z}/{x}/{y}.bin")
def radar_product_tile_raw(product: str, timestamp: str, z: int, x: int, y: int):
    """Serve a 256×256 single-channel uint8 tile of a 2D product as raw bytes.

    Encoding per the product's codec (``/api/radar/products``): byte 0 = no
    data, else value = offset + (byte − 1) × scale; row-major, north-first.
    Clients add ``?v={rev}`` with the product's rev from ``/timestamps``
    (``products[id]``; the frame ``rev`` for reflectivity). 404 for an unknown
    product or a frame without it.
    """
    return _serve_2d_tile(product, timestamp, z, x, y)


@app.get("/api/radar/atlas-raw/{timestamp}/{z}/{x}/{y}.bin")
def radar_atlas_tile_raw(timestamp: str, z: int, x: int, y: int):
    """Serve a 256×2048 single-channel uint8 atlas tile as raw bytes.

    8 vertically-stacked 256×256 bands, one per display level (0.5, 1, 1.5,
    2.5, 4, 7, 10, 19 km MSL). Only for app builds that predate ``levels-raw``.
    """
    from .tiles import raw_tile_cache, render_atlas_raw

    _check_zoom(z)
    pub = _published_entry(timestamp)
    if pub is not None and pub.get("rev"):
        cached = raw_tile_cache.get((timestamp, pub["rev"], z, x, y))
        if cached is not None:
            return _tile_response(cached)

    entry = _frame_entry(timestamp, z, with_grids=True)
    cache_key = (timestamp, entry["meta"].get("rev"), z, x, y)
    cached = raw_tile_cache.get(cache_key)
    if cached is None:
        cached = render_atlas_raw(entry["grids"], entry["meta"], z, x, y)
        raw_tile_cache.put(cache_key, cached)
    return _tile_response(cached)


def _levels_response(content: bytes) -> Response:
    from .tiles import COMPOSITE_RAW_LEN

    response = _tile_response(content)
    response.headers["X-Bands"] = str(len(content) // COMPOSITE_RAW_LEN)
    return response


@app.get("/api/radar/levels-raw/{timestamp}/{z}/{x}/{y}.bin")
def radar_levels_tile_raw(timestamp: str, z: int, x: int, y: int):
    """Serve the 3D levels of a tile as raw uint8: k stacked 256×256 bands.

    Bands are the levels 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9,
    10, 11, 13, 15, 18 km MSL from the lowest up, row-major north-first, sampled like ``atlas-raw``. k
    (``X-Bands``, = body length / 65536) stops at the highest band with echo, so
    a tile without echo has an empty body. A level NOAA didn't publish is filled
    from the nearest one in height.

    Bytes: 0 = no echo or no coverage, else dBZ = byte / 2 - 30. Clients add
    ``?v={rev}`` (the frame rev). 404 when the frame has no volume (``has_volume``).
    """
    from . import disk_cache
    from .tiles import raw_tile_cache, render_levels_raw
    from .volume import VolumeReader

    _check_zoom(z)
    # Only a listed timestamp ever becomes a path.
    pub = _published_entry(timestamp)
    if pub is None:
        raise HTTPException(status_code=404, detail="Timestamp not found")
    if pub.get("rev"):
        cached = raw_tile_cache.get((timestamp, "levels", pub["rev"], z, x, y))
        if cached is not None:  # b"" (no echo) is a hit
            return _levels_response(cached)

    entry = _frame_entry(timestamp, z)
    cache_key = (timestamp, "levels", entry["meta"].get("rev"), z, x, y)
    cached = raw_tile_cache.get(cache_key)
    if cached is None:
        path = disk_cache.volume_path(timestamp)
        if path is None:
            raise HTTPException(status_code=404, detail="Levels not available for this frame")
        try:
            with VolumeReader(path) as vol:
                cached = render_levels_raw(vol, entry["meta"], z, x, y)
        except FileNotFoundError:  # pruned meanwhile
            raise HTTPException(status_code=404, detail="Levels not available for this frame")
        raw_tile_cache.put(cache_key, cached)
    return _levels_response(cached)


@app.get("/api/radar/overview-raw/{timestamp}.bin")
def radar_overview_raw(
    request: Request, timestamp: str, factor: int = 8, product: str = "reflectivity",
):
    """Serve a low-resolution full-CONUS product raster as raw uint8 (row-major, north-first).

    Max-pooled ``factor``×``factor`` blocks of the 0.01° lat/lon grid of
    *product* (default reflectivity = the composite; 4 → 0.04°, 8 → 0.08°);
    a categorical product takes the block's prevailing category instead.
    Same encoding as the product's tiles. Dimensions are in
    ``X-Width`` / ``X-Height`` and the raster's outer edges (degrees) in
    ``X-North`` / ``X-South`` / ``X-West`` / ``X-East``.
    """
    from .cache import tilt_cache
    from .tiles import OVERVIEW_FACTORS, overview_cache, overview_lock, render_overview

    if factor not in OVERVIEW_FACTORS:
        raise HTTPException(status_code=400, detail=f"factor must be one of {OVERVIEW_FACTORS}")

    # Cache first, keyed by the published rev: a hit never needs its frame in memory.
    def _cached():
        rev = _published_rev(timestamp, product)
        return overview_cache.get((timestamp, product, rev, factor)) if rev else None

    overview = _cached()
    if overview is None:
        with overview_lock(timestamp, product, factor):
            overview = _cached()
            if overview is None:
                entry = tilt_cache.get(timestamp)
                if entry is None:
                    raise HTTPException(status_code=404, detail="Timestamp not found")
                prod, grid, rev = _product_grid(entry, product)
                cache_key = (timestamp, prod.id, rev, factor)
                overview = overview_cache.get(cache_key)
                if overview is None:
                    overview = render_overview(grid, entry["meta"], prod.codec, factor, prod.categories)
                    overview_cache.put(cache_key, overview)

    headers = {**_TILE_HEADERS, **overview.headers}
    # Same test as GZipMiddleware, which leaves an already encoded response alone
    # (so Vary is set here) and adds Vary to an identity one itself.
    if "gzip" in request.headers.get("accept-encoding", ""):
        content = overview.gz
        headers |= {"Content-Encoding": "gzip", "Vary": "Accept-Encoding"}
    else:
        content = gzip.decompress(overview.gz)
    return Response(content=content, media_type="application/octet-stream", headers=headers)


# ── Vertical cross-section ───────────────────────────────────────────────────


def _section_line(
    lat1: float = Query(ge=-90, le=90),
    lon1: float = Query(ge=-180, le=180),
    lat2: float = Query(ge=-90, le=90),
    lon2: float = Query(ge=-180, le=180),
) -> tuple:
    """The sample points (lats, lons) and length in km of the requested line."""
    from .volume import MAX_LENGTH_KM, section_line

    lats, lons, length_km = section_line(lat1, lon1, lat2, lon2)
    if length_km > MAX_LENGTH_KM:
        raise HTTPException(status_code=400, detail=f"Line is longer than {MAX_LENGTH_KM:.0f} km")
    return lats, lons, length_km


@app.get("/api/radar/cross-section/{timestamp}.bin")
def radar_cross_section(timestamp: str, line: tuple = Depends(_section_line)):
    """Serve reflectivity on the vertical plane above a line, as raw uint8.

    The line is straight on the Web-Mercator map, from point 1 to point 2, at most
    300 km; equal points give a vertical profile. Rows are MRMS levels, lowest
    first (``X-Height`` of them, at ``X-Heights-M``: metres MSL, comma separated;
    a level NOAA didn't publish is left out, so use the header, not a fixed list).
    Columns (``X-Width``) are evenly spaced over ``X-Length-Km``, both ends included.

    Bytes: 0 = no echo, 1 = no radar coverage, else dBZ = byte / 2 - 30. Clients add
    ``?v={rev}`` (the frame rev). 404 when the frame has no volume (``has_volume``).

    ``X-Facts``: compact JSON of what the slice shows (maximum, echo tops, lowest beam, feature
    flags; docs/MRMS.md, Slice facts). Left out if it can't be computed.
    """
    from . import disk_cache
    from .volume import VolumeReader

    # Only a listed timestamp ever becomes a path.
    if _published_entry(timestamp) is None:
        raise HTTPException(status_code=404, detail="Timestamp not found")
    lats, lons, length_km = line
    path = disk_cache.volume_path(timestamp)
    if path is None:
        raise HTTPException(status_code=404, detail="Cross-section not available for this frame")
    try:
        with VolumeReader(path) as vol:
            data, heights = vol.sample(lats, lons), vol.heights_m
    except FileNotFoundError:  # pruned meanwhile
        raise HTTPException(status_code=404, detail="Cross-section not available for this frame")
    headers = {
        **_TILE_HEADERS,
        "X-Width": str(data.shape[1]),
        "X-Height": str(data.shape[0]),
        "X-Heights-M": ",".join(map(str, heights)),
        "X-Length-Km": f"{length_km:.3f}",
    }
    try:
        facts, _ = line_facts(data, heights, lats, lons, length_km)
        headers["X-Facts"] = json.dumps(facts, separators=(",", ":"), allow_nan=False)
    except Exception:  # an extra: never fails the slice
        logger.exception("Slice facts failed")
    return Response(content=data.tobytes(), media_type="application/octet-stream", headers=headers)


@app.get("/api/radar/slices/suggest", response_model=SliceSuggestions)
def radar_slice_suggestions(
    response: Response,
    timestamp: str,
    west: float = Query(ge=-180, le=180),
    south: float = Query(ge=-90, le=90),
    east: float = Query(ge=-180, le=180),
    north: float = Query(ge=-90, le=90),
    lat: float | None = Query(None, ge=-90, le=90, description="The user's place or pin, for the lines through it"),
    lon: float | None = Query(None, ge=-180, le=180),
):
    """Lines worth a cross-section in a map view of one frame, best first (at most 3, may be none).

    A view wider than 400 km is searched around lat/lon if inside it, else around its centre. Lines are
    30-150 km long, inside the view where it is large enough. 404 when the frame has no volume.
    """
    from .ai.candidates import Box, suggestions_for

    if west >= east or south >= north:
        raise HTTPException(status_code=400, detail="The box needs west < east and south < north")
    if (lat is None) != (lon is None):
        raise HTTPException(status_code=400, detail="lat and lon go together")
    # Only a listed timestamp ever becomes a path.
    published = _published_entry(timestamp)
    if published is None:
        raise HTTPException(status_code=404, detail="Timestamp not found")
    try:
        found = suggestions_for(timestamp, int(published.get("rev") or 0), Box(west, south, east, north),
                                None if lat is None else (lat, lon))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Slices not available for this frame")
    response.headers["Cache-Control"] = "public, max-age=600"
    return {"timestamp": timestamp, "suggestions": found}


class RadarTerrainResponse(BaseModel):
    length_km: float
    heights_m: list[int] = Field(
        description="Ground height, metres above sea level, at the same points as the columns of "
                    "cross-section for the same line",
    )


@app.get("/api/radar/terrain", response_model=RadarTerrainResponse)
def radar_terrain(response: Response, line: tuple = Depends(_section_line)):
    """Ground height along a cross-section line (same parameters and limits).

    Separate from the slice because it is the same for every frame of the loop.
    Means over ~1 km cells: narrow peaks and valleys are smoothed.
    """
    from .terrain import heights_m

    lats, lons, length_km = line
    response.headers["Cache-Control"] = "public, max-age=86400"
    return {"length_km": length_km, "heights_m": heights_m(lats, lons).round().astype(int).tolist()}


class RadarFreezingLevelResponse(BaseModel):
    valid: str = Field(description="Time of the model analysis (ISO UTC), 1.5 to 2.5 h ago when all is well")
    heights_m: list[int | None] = Field(
        description="Freezing level (0 °C), metres above sea level, at the same points as the columns of "
                    "cross-section for the same line; null = unknown",
    )


@app.get("/api/radar/freezing-level", response_model=RadarFreezingLevelResponse)
def radar_freezing_level(response: Response, line: tuple = Depends(_section_line)):
    """Freezing level along a cross-section line (same parameters and limits), from the newest hourly analysis."""
    from . import freezing

    level = freezing.latest(wait=True)
    if level is None:
        raise HTTPException(status_code=503, detail="Freezing level not available")
    lats, lons, _ = line
    response.headers["Cache-Control"] = "public, max-age=600"
    return {
        "valid": level.valid.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "heights_m": [None if h != h else round(h) for h in level.heights_m(lats, lons).tolist()],
    }


@app.get("/api/radar/coverage", response_model=RadarCoverage)
def radar_coverage(
    response: Response,
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
):
    """How much of the air above a point no radar sees (newest frame)."""
    from .coverage import coverage_at

    c = coverage_at(lat, lon)
    if c is None:
        raise HTTPException(status_code=503, detail="No radar frame with all levels yet")
    response.headers["Cache-Control"] = "public, max-age=600"
    return c


# ── Motion vector tiles ──────────────────────────────────────────────────────


@app.get("/api/radar/motion/{timestamp}.png")
def radar_motion_tile(timestamp: str):
    """Serve the motion vector field for *timestamp* → next frame as RGB PNG."""
    from . import disk_cache

    png = disk_cache.get_motion_png(timestamp)
    if png is None:
        raise HTTPException(status_code=404, detail="Motion data not available")

    return Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=3600, immutable"},
    )


@app.get("/api/radar/motion-raw/{timestamp}.bin")
def radar_motion_tile_raw(timestamp: str):
    """Serve the motion field as raw RGB bytes (for native DataTexture upload).

    Decodes the stored motion PNG server-side so React Native doesn't need a PNG
    decoder. Width/height are returned in the X-Width / X-Height headers.
    """
    import io

    from PIL import Image

    from . import disk_cache

    png = disk_cache.get_motion_png(timestamp)
    if png is None:
        raise HTTPException(status_code=404, detail="Motion data not available")

    img = Image.open(io.BytesIO(png)).convert("RGB")
    w, h = img.size
    return Response(
        content=img.tobytes(),
        media_type="application/octet-stream",
        headers={
            "Cache-Control": "public, max-age=3600, immutable",
            "X-Width": str(w),
            "X-Height": str(h),
        },
    )


# ── Timestamps ───────────────────────────────────────────────────────────────


def _parse_ts(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def _annotate_gaps(entries: list[dict]) -> tuple[list[dict], dict]:
    """Add per-entry gap_before_s / is_gap and return summary gap_info."""
    if len(entries) < 2:
        for e in entries:
            e["gap_before_s"] = None
            e["is_gap"] = False
        return entries, {"expected_cadence_s": 120, "gap_count": 0, "max_gap_s": 0}

    deltas: list[float] = []
    for i in range(1, len(entries)):
        t0 = _parse_ts(entries[i - 1]["timestamp"])
        t1 = _parse_ts(entries[i]["timestamp"])
        deltas.append((t1 - t0).total_seconds())

    cadence = sorted(deltas)[len(deltas) // 2]
    threshold = cadence * 1.5

    entries[0]["gap_before_s"] = None
    entries[0]["is_gap"] = False
    gap_count = 0
    max_gap = 0.0
    for i, dt in enumerate(deltas):
        is_gap = dt > threshold
        entries[i + 1]["gap_before_s"] = dt
        entries[i + 1]["is_gap"] = is_gap
        if is_gap:
            gap_count += 1
        if dt > max_gap:
            max_gap = dt

    gap_info = {
        "expected_cadence_s": cadence,
        "gap_count": gap_count,
        "max_gap_s": max_gap,
    }
    return entries, gap_info


class RadarBounds(BaseModel):
    north: float | None = None
    south: float | None = None
    east: float | None = None
    west: float | None = None


class RadarTimestampEntry(BaseModel):
    timestamp: str
    bounds: RadarBounds
    has_motion: bool = False
    has_composite: bool = False
    has_volume: bool = Field(False, description="All levels are stored: cross-section works for this frame")
    rev: int = Field(0, description="Frame revision (ms epoch of last build); tile URLs carry it as ?v=")
    motion_rev: int = Field(0, description="Motion-field revision; motion URLs carry it as ?v=")
    native_levels: int | None = Field(None, description="MRMS levels NOAA published for this frame")
    total_levels: int | None = Field(None, description="MRMS levels in the product (33)")
    composite_levels: int | None = Field(None, description="Levels in the composite: native + carried forward")
    native_tilts: int | None = Field(None, description="Display levels (of 8) native for 3D/volume")
    total_tilts: int | None = Field(None, description="Display levels present incl. carry-forward")
    products: dict[str, int] = Field(
        default_factory=dict,
        description="Attached MRMS products: {product id: rev}; product tile URLs carry the rev "
                    "as ?v=. A missing id means the product isn't available for this frame. "
                    "Reflectivity is always available and uses the frame rev.",
    )
    gap_before_s: float | None = None
    is_gap: bool = False


class RadarMotionConfig(BaseModel):
    max_disp_deg: float


class RadarGapInfo(BaseModel):
    expected_cadence_s: float
    gap_count: int
    max_gap_s: float


class RadarTimestampsResponse(BaseModel):
    timestamps: list[RadarTimestampEntry]
    count: int
    motion: RadarMotionConfig
    gap_info: RadarGapInfo


@app.get("/api/radar/timestamps", response_model=RadarTimestampsResponse)
def radar_timestamps():
    """Return the list of available radar timestamps with motion availability."""
    from . import disk_cache
    from .motion import MAX_DISP_DEG

    # Only frames built by the 33-level pipeline (with a composite) are servable;
    # frames are only written once final (complete or timed out).
    raw_entries = [e for e in disk_cache.list_tilt_grid_timestamps() if e.get("has_composite")]
    if not raw_entries:
        raise HTTPException(
            status_code=503,
            detail="No frames cached yet — server is still seeding",
        )
    entries = [dict(e) for e in raw_entries[-MAX_FRAMES:]]
    entries, gap_info = _annotate_gaps(entries)
    return {
        "timestamps": entries,
        "count": len(entries),
        "motion": {"max_disp_deg": MAX_DISP_DEG},
        "gap_info": gap_info,
    }


# ── Product registry ─────────────────────────────────────────────────────────


class ProductCodec(BaseModel):
    offset: float = Field(description="Value of byte 1")
    scale: float = Field(description="Value step per byte: value = offset + (byte - 1) * scale; byte 0 = no data")


class ProductRampStop(BaseModel):
    value: float = Field(description="Physical value (product units)")
    r: int
    g: int
    b: int
    a: float = Field(description="Alpha 0-255 (may be fractional)")


class ProductLegendTick(BaseModel):
    value: float = Field(description="Physical value (product units)")
    label: str = Field(description="Label in display units")


class ProductCategory(BaseModel):
    codes: list[int] = Field(description="Codec values (codes) in this category")
    label: str
    r: int
    g: int
    b: int


class RadarProduct(BaseModel):
    id: str
    label: str
    description: str
    units: str = Field(description="Units of the codec values")
    display_units: str
    display_scale: float = Field(description="display = value * display_scale + display_offset")
    display_offset: float
    decimals: int = Field(description="Readout precision in display units")
    codec: ProductCodec
    interpolate: Literal["advect", "none"] = Field(
        description="advect: motion-compensated interpolation between frames; none: step (accumulations)",
    )
    ramp: list[ProductRampStop] = Field(
        description="Color stops, ascending. Linear interpolation between stops (round to nearest); "
                    "below the first stop transparent; above the last stop clamps.",
    )
    legend: list[ProductLegendTick]
    ramp_source: str
    categories: list[ProductCategory] | None = Field(
        description="Categorical product: values are codes to look up here, never to average or "
                    "interpolate; ramp and legend are empty. null: the values are a quantity.",
    )


class RadarProductsResponse(BaseModel):
    products: list[RadarProduct]


@app.get("/api/radar/products", response_model=RadarProductsResponse)
def radar_products():
    """The product registry: ids, codecs, units, color ramps and legends."""
    from .products import public_registry

    return {"products": public_registry()}


# ── Admin / config ───────────────────────────────────────────────────────────


@app.get("/api/radar/refresh")
async def radar_refresh():
    """Force cache invalidation and re-seed."""
    from . import pipeline

    pipeline.invalidate_all()
    count = await asyncio.to_thread(pipeline.seed_frames, 60)
    return {"status": "refreshed", "frames": count}


_VERSION_RE = re.compile(r"^\d+(\.\d+)*$")
_warned_min_version: set[str] = set()


def min_app_version() -> str | None:
    """MIN_APP_VERSION as a dotted numeric version, else None (unset, empty or
    malformed; a malformed value is logged once and ignored)."""
    raw = os.getenv("MIN_APP_VERSION", "").strip()
    if not raw:
        return None
    if not _VERSION_RE.match(raw):
        if raw not in _warned_min_version:
            _warned_min_version.add(raw)
            logger.warning("Ignoring malformed MIN_APP_VERSION=%r (expected e.g. 1.2.0)", raw)
        return None
    return raw


@app.get("/api/config")
async def api_config():
    """Return frontend configuration (basemap tile API keys, default station,
    minimum supported native app version)."""
    return {
        "stadia_api_key": os.getenv("STADIA_API_KEY", ""),
        "maptiler_api_key": os.getenv("MAPTILER_API_KEY", ""),
        "default_station": os.getenv("WU_DEFAULT_STATION", "KCATRUCK306"),
        "minAppVersion": min_app_version(),
    }


@app.get("/health")
async def health():
    from .cache import tilt_cache
    from . import disk_cache

    return {
        "status": "ok",
        "cached_in_memory": tilt_cache.count(),
        "cached_on_disk": len(disk_cache.list_tilt_grid_timestamps()),
    }


@app.get("/ready")
async def ready():
    """Readiness probe: returns 200 once frames are available, 503 during seeding."""
    from . import disk_cache

    entries = [e for e in disk_cache.list_tilt_grid_timestamps() if e.get("has_composite")]
    if not entries:
        raise HTTPException(status_code=503, detail="Seeding in progress")
    return {"status": "ready", "frames": len(entries)}


# ── Serve the Expo web export ────────────────────────────────────────────────
# `pnpm build:web` exports the Expo (react-native-web) app into backend/web.
# In dev (no export built yet) we skip the mount so the API still runs.

_WEB_DIR = Path(__file__).resolve().parent / "web"


class ExpoStaticFiles(StaticFiles):
    """StaticFiles that also resolves extensionless routes to Expo's ``<route>.html``.

    The static export writes one HTML file per route (``locations.html``), but
    ``html=True`` only maps directories to ``index.html``, so a reload or deep
    link to ``/locations`` would 404.
    """

    # HTML must be revalidated on every load so a deploy takes effect at once
    # (with no Cache-Control, browsers heuristically cached the old page for
    # hours). Bundles under _expo/static have content hashes in their names.
    _HTML_CACHE = "no-cache"
    _HASHED_CACHE = "public, max-age=31536000, immutable"

    async def get_response(self, path: str, scope):  # type: ignore[override]
        response = await self._resolve(path, scope)
        if response.media_type == "text/html" or path.endswith(".html") or "." not in path.rsplit("/", 1)[-1]:
            response.headers["Cache-Control"] = self._HTML_CACHE
        elif path.startswith("_expo/static/"):
            response.headers["Cache-Control"] = self._HASHED_CACHE
        return response

    async def _resolve(self, path: str, scope):
        try:
            response = await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code != 404:
                raise
            response = None
        if response is not None and response.status_code != 404:
            return response
        name = path.rstrip("/").rsplit("/", 1)[-1]
        if name and "." not in name:
            return await super().get_response(f"{path.rstrip('/')}.html", scope)
        if response is not None:
            return response
        raise StarletteHTTPException(status_code=404)


if _WEB_DIR.is_dir():
    app.mount("/", ExpoStaticFiles(directory=_WEB_DIR, html=True), name="web")
else:
    @app.get("/")
    async def _no_web():
        return {
            "status": "ok",
            "note": "Web export not built. Run `pnpm build:web`. API is at /api/*.",
        }

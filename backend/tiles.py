"""
TMS tile rendering for CONUS radar data (raw single-channel uint8 payloads).

Tile kinds derived on demand:

* **levels** — k×256×256, k ≤ 20: stacked bands of ``LEVELS_3D``, lowest first,
  from the frame's chunked volume, trimmed above the highest echo (3D / volume).
* **atlas** — 256×2048: 8 vertically-stacked 256×256 bands, one per display
  level, from the sparse grids (3D / volume in older app builds).
* **composite** — 256×256: the precomputed 33-level composite (2D mode).
* **product** — 256×256: any 2D registry product (``products.py``); the
  composite is ``product=reflectivity``.

Pixel encoding: reflectivity (atlas and composite) uint8 = round((dBZ + 30) * 2),
0 = no echo; other products use their registry codec
(byte = clip(round((v − offset)/scale) + 1, 1, 255), 0 = no data).
Colorisation, compositing and smoothing happen on the GPU.
"""

from __future__ import annotations

import contextlib
import gzip
import math
import os
import threading
from collections import OrderedDict
from collections.abc import Iterator, Sized
from dataclasses import dataclass
from typing import Any

import numpy as np
import scipy.sparse as sp

from .products import REFLECTIVITY, Category, Codec, encode_dbz
from .volume import MIN_ECHO, VolumeReader

MIN_ZOOM = 3
MAX_ZOOM = 8


def _env_int(name: str, default: int | None) -> int | None:
    v = os.environ.get(name, "").strip()
    return int(v) if v else default


# Tile caches are bounded by bytes (``*_MB``); the old entry-count variables
# (``*_SIZE``) still work as an optional extra cap. Atlas tiles are 512 KB,
# composite / product tiles 64 KB, overviews (stored gzipped) ~80–260 KB.
_TILE_CACHE_MB = _env_int("TILE_CACHE_MB", 256)
_COMPOSITE_TILE_CACHE_MB = _env_int("COMPOSITE_TILE_CACHE_MB", 192)
_OVERVIEW_CACHE_MB = _env_int("OVERVIEW_CACHE_MB", 96)


# ── Tile math ────────────────────────────────────────────────────────────────


def tile_bounds(z: int, x: int, y: int) -> dict[str, float]:
    """Convert slippy-map tile coordinates to a geographic bounding box (EPSG:4326)."""
    n = 2.0 ** z
    lon_min = x / n * 360.0 - 180.0
    lon_max = (x + 1) / n * 360.0 - 180.0
    lat_max = math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * y / n))))
    lat_min = math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * (y + 1) / n))))
    return {"north": lat_max, "south": lat_min, "west": lon_min, "east": lon_max}



# ── Tile cache ────────────────────────────────────────────────────────────────


class TileCache:
    """Thread-safe LRU cache for rendered tile bytes, bounded by bytes and/or entries.

    Keys are tuples whose first element is the frame timestamp, so a rebuilt
    frame's tiles can be dropped with :meth:`drop_timestamp`.

    *max_bytes* bounds the summed cost of the entries (``len(value)`` plus a
    fixed per-entry overhead; values that are one of the module's shared empty
    tiles cost only the overhead, since they are a single object). *max_size*
    optionally caps the number of entries. ``None`` = no bound of that kind.
    """

    ENTRY_OVERHEAD = 256  # key tuple + dict node, roughly

    def __init__(self, max_size: int | None = None, max_bytes: int | None = None) -> None:
        self._max = max_size
        self._max_bytes = max_bytes
        self._data: OrderedDict[tuple, Any] = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    def _cost(self, value: Sized) -> int:
        if value is _EMPTY_ATLAS_RAW or value is _EMPTY_COMPOSITE_RAW:
            return self.ENTRY_OVERHEAD
        return len(value) + self.ENTRY_OVERHEAD

    def _pop_oldest(self) -> None:
        _, v = self._data.popitem(last=False)
        self._bytes -= self._cost(v)

    def get(self, key: tuple) -> Any | None:
        with self._lock:
            if key in self._data:
                self._data.move_to_end(key)
                return self._data[key]
            return None

    def put(self, key: tuple, value: Sized) -> None:
        with self._lock:
            if key in self._data:
                self._data.move_to_end(key)
                return
            cost = self._cost(value)
            if self._max_bytes is not None and cost > self._max_bytes:
                return  # larger than the whole cache: don't flush everything for it
            while self._data and (
                (self._max is not None and len(self._data) >= self._max)
                or (self._max_bytes is not None and self._bytes + cost > self._max_bytes)
            ):
                self._pop_oldest()
            if self._max is not None and self._max <= 0:
                return
            self._data[key] = value
            self._bytes += cost

    def _remove(self, keys: list[tuple]) -> int:
        for k in keys:
            self._bytes -= self._cost(self._data.pop(k))
        return len(keys)

    def drop(self, timestamp: str, product: str) -> int:
        """Remove the entries of one product of a frame (keys ``(ts, product, …)``)."""
        with self._lock:
            return self._remove(
                [k for k in self._data if len(k) > 1 and k[0] == timestamp and k[1] == product]
            )

    def drop_timestamp(self, timestamp: str) -> int:
        """Remove every entry whose key starts with *timestamp*."""
        with self._lock:
            return self._remove([k for k in self._data if k and k[0] == timestamp])

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
            self._bytes = 0

    @property
    def nbytes(self) -> int:
        """Accounted bytes (values + per-entry overhead)."""
        with self._lock:
            return self._bytes

    def __len__(self) -> int:
        with self._lock:
            return len(self._data)


def _mb(v: int | None) -> int | None:
    return None if v is None else v * 1024 * 1024


# ── Tile renderers ────────────────────────────────────────────────────────────

ATLAS_BAND_SIZE = 256
ATLAS_NUM_BANDS = 8

# Display levels packed into atlas bands, bottom → top (km MSL).
TILT_ORDER = ["00.50", "01.00", "01.50", "02.50", "04.00", "07.00", "10.00", "19.00"]

# Levels of the 3D / volume level tiles, bottom → top (km MSL). The client has
# the same list: change both together.
LEVELS_3D = ["00.50", "00.75", "01.00", "01.50", "02.00", "02.50",
             "03.00", "03.50", "04.00", "04.50", "05.00", "06.00",
             "07.00", "08.00", "09.00", "10.00", "11.00", "13.00",
             "15.00", "18.00"]

COMPOSITE_RAW_LEN = ATLAS_BAND_SIZE * ATLAS_BAND_SIZE
ATLAS_RAW_LEN = COMPOSITE_RAW_LEN * ATLAS_NUM_BANDS


# Encode dBZ values to uint8: val = round((dBZ + 30) * 2), 0 = no echo.
_dbz_to_uint8 = encode_dbz


class _TileSampler:
    """Nearest-neighbour Mercator sampling of the MRMS grid for one tile.

    Pixel positions span [0, 1] inclusive so boundary pixels of adjacent tiles
    sample the exact same lat/lon (no seams).
    """

    __slots__ = ("r_min", "r_max", "c_min", "c_max", "local_row", "local_col", "invalid_mask")

    @classmethod
    def build(cls, metadata: dict, z: int, x: int, y: int) -> "_TileSampler | None":
        """Return a sampler, or ``None`` when the tile lies entirely outside the grid."""
        tb = tile_bounds(z, x, y)

        grid_n = metadata["north"]
        grid_s = metadata["south"]
        grid_w = metadata["west"]
        grid_e = metadata["east"]

        if tb["south"] >= grid_n or tb["north"] <= grid_s:
            return None
        if tb["east"] <= grid_w or tb["west"] >= grid_e:
            return None

        Dj = metadata["Dj"]
        Di = metadata["Di"]
        Nj = int(metadata["Nj"])
        Ni = int(metadata["Ni"])
        n_pow = 2.0 ** z

        t = np.linspace(0.0, 1.0, ATLAS_BAND_SIZE)

        # Longitude per pixel column (linear in Mercator X = linear in lon)
        lons = tb["west"] + t * (tb["east"] - tb["west"])

        # Latitude per pixel row (via Mercator Y → latitude)
        merc_y0 = y / n_pow
        merc_y1 = (y + 1) / n_pow
        merc_ys = merc_y0 + t * (merc_y1 - merc_y0)
        lats = np.degrees(np.arctan(np.sinh(np.pi * (1.0 - 2.0 * merc_ys))))

        col_idx = np.round((lons - grid_w) / Di).astype(int)
        row_idx = np.round((grid_n - lats) / Dj).astype(int)

        col_ok = (col_idx >= 0) & (col_idx < Ni)
        row_ok = (row_idx >= 0) & (row_idx < Nj)

        if not np.any(row_ok) or not np.any(col_ok):
            return None

        col_safe = np.clip(col_idx, 0, Ni - 1)
        row_safe = np.clip(row_idx, 0, Nj - 1)

        self = cls()
        self.r_min = int(row_safe[row_ok].min())
        self.r_max = int(row_safe[row_ok].max()) + 1
        self.c_min = int(col_safe[col_ok].min())
        self.c_max = int(col_safe[col_ok].max()) + 1
        self.local_row = np.clip(row_safe - self.r_min, 0, self.r_max - self.r_min - 1)
        self.local_col = np.clip(col_safe - self.c_min, 0, self.c_max - self.c_min - 1)
        self.invalid_mask = ~(row_ok[:, np.newaxis] & col_ok[np.newaxis, :])
        return self

    def sample(self, sgrid: sp.csr_matrix, codec: Codec = REFLECTIVITY.codec) -> np.ndarray:
        """Return the 256×256 uint8-encoded band for one sparse grid."""
        sub = sgrid[self.r_min:self.r_max, self.c_min:self.c_max].toarray().astype(np.float32)
        sub[sub == 0] = np.nan
        band = sub[self.local_row][:, self.local_col]
        band[self.invalid_mask] = np.nan
        return codec.encode(band)


def _compute_atlas_array(
    sparse_grids: dict[str, sp.csr_matrix],
    metadata: dict,
    z: int,
    x: int,
    y: int,
) -> np.ndarray | None:
    """Build the 2048×256 uint8 atlas array (8 stacked 256×256 level bands).

    Returns ``None`` when the tile is entirely outside the grid or has no echo,
    so callers can short-circuit to a shared empty result.
    """
    sampler = _TileSampler.build(metadata, z, x, y)
    if sampler is None:
        return None

    atlas = np.zeros((ATLAS_BAND_SIZE * ATLAS_NUM_BANDS, ATLAS_BAND_SIZE), dtype=np.uint8)
    for band_idx, tilt in enumerate(TILT_ORDER):
        sgrid = sparse_grids.get(tilt)
        if sgrid is None:
            continue
        y_off = band_idx * ATLAS_BAND_SIZE
        atlas[y_off : y_off + ATLAS_BAND_SIZE] = sampler.sample(sgrid)

    if not atlas.any():
        return None
    return atlas


def _nearest_levels(volume: VolumeReader) -> list[int]:
    """Per ``LEVELS_3D``, the volume's level index: that level, or the nearest in
    height the volume has (ties: the lower one)."""
    heights = volume.heights_m
    wanted = (round(float(name) * 1000) for name in LEVELS_3D)
    return [min(range(len(heights)), key=lambda i: (abs(heights[i] - h), heights[i])) for h in wanted]


def render_levels_raw(volume: VolumeReader, metadata: dict, z: int, x: int, y: int) -> bytes:
    """Render a level tile from a frame's volume: k×256×256 uint8, north-first.

    Bands are ``LEVELS_3D`` from the lowest up, sampled like the atlas tiles;
    k stops at the highest band with echo (empty bands below it are kept), so a
    tile without echo is ``b""``. No coverage is written as 0 (no echo).
    """
    sampler = _TileSampler.build(metadata, z, x, y)
    if sampler is None:
        return b""
    bands = volume.read_grid(
        sampler.r_min + sampler.local_row, sampler.c_min + sampler.local_col, _nearest_levels(volume),
    )
    bands[:, sampler.invalid_mask] = 0
    bands[bands < MIN_ECHO] = 0
    echo = np.flatnonzero(bands.any(axis=(1, 2)))
    return bands[: echo[-1] + 1].tobytes() if echo.size else b""


def _compute_composite_array(
    composite: sp.csr_matrix,
    metadata: dict,
    z: int,
    x: int,
    y: int,
    codec: Codec = REFLECTIVITY.codec,
) -> np.ndarray | None:
    """Build the 256×256 uint8 band of a 2D grid, or ``None`` if empty/outside."""
    sampler = _TileSampler.build(metadata, z, x, y)
    if sampler is None:
        return None
    band = sampler.sample(composite, codec)
    if not band.any():
        return None
    return band


_EMPTY_ATLAS_RAW = bytes(ATLAS_RAW_LEN)
_EMPTY_COMPOSITE_RAW = bytes(COMPOSITE_RAW_LEN)


def render_atlas_raw(
    sparse_grids: dict[str, sp.csr_matrix],
    metadata: dict,
    z: int,
    x: int,
    y: int,
) -> bytes:
    """Render an atlas tile as raw single-channel uint8 bytes (256×2048).

    Row-major, north-first: 8 vertically-stacked 256×256 bands. Uploaded straight
    into a GPU ``DataTexture``. Always returns exactly 256*2048 bytes.
    """
    atlas = _compute_atlas_array(sparse_grids, metadata, z, x, y)
    if atlas is None:
        return _EMPTY_ATLAS_RAW
    return atlas.tobytes()


def render_composite_raw(
    composite: sp.csr_matrix,
    metadata: dict,
    z: int,
    x: int,
    y: int,
) -> bytes:
    """Render a composite tile as raw single-channel uint8 bytes (256×256).

    Same encoding and orientation as one atlas band. Always returns exactly
    256*256 bytes.
    """
    return render_product_raw(composite, metadata, REFLECTIVITY.codec, z, x, y)


def render_product_raw(
    grid: sp.csr_matrix,
    metadata: dict,
    codec: Codec,
    z: int,
    x: int,
    y: int,
) -> bytes:
    """Render a 2D product tile (256×256 uint8, north-first) with *codec*."""
    band = _compute_composite_array(grid, metadata, z, x, y, codec)
    if band is None:
        return _EMPTY_COMPOSITE_RAW
    return band.tobytes()


raw_tile_cache = TileCache(
    max_size=_env_int("TILE_CACHE_SIZE", None), max_bytes=_mb(_TILE_CACHE_MB),
)
composite_tile_cache = TileCache(
    max_size=_env_int("COMPOSITE_TILE_CACHE_SIZE", None), max_bytes=_mb(_COMPOSITE_TILE_CACHE_MB),
)


# ── Overview (low-resolution full-CONUS composite) ────────────────────────────
#
# One small lat/lon raster per frame, shown by the client wherever a detailed
# composite tile isn't loaded yet. Max pooling (not mean) so storm cores keep
# their peak dBZ at low zoom; categorical products take the prevailing category
# (overview_from_codes). Two resolutions:
#   factor 8 → 0.08° (~6–9 km), 438×875 = 383 KB R8 (mobile: 30 frames ≈ 11.5 MB)
#   factor 4 → 0.04° (~3–4.5 km), 875×1750 = 1.5 MB R8 (desktop, matches z5)

OVERVIEW_FACTORS = (4, 8)


def _overview_cells(csr: sp.csr_matrix, factor: int, width: int) -> np.ndarray:
    """Flat overview pixel of every stored cell (one 1-D index array: ufunc.at has a fast path for it)."""
    row_start = np.arange(csr.shape[0], dtype=np.int32) // factor * width
    return np.repeat(row_start, np.diff(csr.indptr)) + csr.indices // factor


def overview_from_composite(
    composite: sp.csr_matrix, factor: int, codec: Codec = REFLECTIVITY.codec,
) -> np.ndarray:
    """Max-pool a sparse 2D grid into a ``ceil(Nj/f) × ceil(Ni/f)`` uint8 grid.

    Encoding matches the tiles (*codec*; reflectivity by default), 0 = no data.
    Every codec is monotonic, so the max of encoded values is the encoding of
    the max value (peak dBZ, worst hail, tallest top, max rotation). Works
    directly on the CSR non-zeros (no dense grid).
    """
    nj, ni = composite.shape
    out = np.zeros((-(-nj // factor), -(-ni // factor)), dtype=np.uint8)
    csr = composite.tocsr()
    if csr.nnz == 0:
        return out
    idx = _overview_cells(csr, factor, out.shape[1])
    data = csr.data
    keep = data != 0
    np.maximum.at(out.reshape(-1), idx[keep], codec.encode(data[keep]))
    return out


def overview_from_codes(
    grid: sp.csr_matrix, factor: int, codec: Codec, categories: tuple[Category, ...],
) -> np.ndarray:
    """Reduce a categorical grid to a ``ceil(Nj/f) × ceil(Ni/f)`` uint8 grid of existing codes.

    A pixel is wet if any of its cells is, like the max-pooled overviews. Its
    category is the one most of its wet cells have (codes vote together with the
    others of their category; tie: the later category), its byte the most common
    code of that category in the block. Codes outside every category don't vote.
    """
    nj, ni = grid.shape
    out = np.zeros((-(-nj // factor), -(-ni // factor)), dtype=np.uint8)
    csr = grid.tocsr()
    if csr.nnz == 0:
        return out
    idx = _overview_cells(csr, factor, out.shape[1])
    enc = codec.encode(csr.data)
    flat = out.reshape(-1)
    best = np.zeros(flat.size, dtype=np.uint8)      # cells of the leading category (≤ 8 × 8)
    for cat in categories:
        total = np.zeros(flat.size, dtype=np.uint8)
        top = np.zeros(flat.size, dtype=np.uint8)   # count of the category's most common code
        code = np.zeros(flat.size, dtype=np.uint8)
        for byte in codec.encode(np.array(cat.codes, dtype=np.float32)):
            n = np.bincount(idx[enc == byte], minlength=flat.size).astype(np.uint8)
            total += n
            code[n > top] = byte
            np.maximum(top, n, out=top)
        wins = (total > 0) & (total >= best)
        flat[wins] = code[wins]
        best[wins] = total[wins]
    return out


def overview_bounds(metadata: dict, factor: int, shape: tuple[int, int]) -> dict[str, float]:
    """Outer edges (degrees) of an overview raster.

    ``metadata`` north/west are the centres of the first grid row/column, so
    the grid's outer edge is half a cell further out. Each overview pixel spans
    ``factor`` grid cells, so the (padded) last row/column may extend slightly
    past the grid.
    """
    di, dj = float(metadata["Di"]), float(metadata["Dj"])
    north = float(metadata["north"]) + dj / 2
    west = float(metadata["west"]) - di / 2
    h, w = shape
    return {
        "north": north,
        "south": north - h * factor * dj,
        "west": west,
        "east": west + w * factor * di,
    }


GZIP_LEVEL = 6  # level 9 costs 5-8x the CPU for ~1 % smaller radar rasters


@dataclass(frozen=True)
class Overview:
    """A rendered overview: gzipped raster + the ``X-*`` headers describing it,
    so a cached one is served without its frame."""

    gz: bytes
    headers: dict[str, str]

    def __len__(self) -> int:  # cost in the TileCache
        return len(self.gz)


def render_overview(
    grid: sp.csr_matrix, metadata: dict, codec: Codec, factor: int,
    categories: tuple[Category, ...] = (),
) -> Overview:
    if categories:
        raster = overview_from_codes(grid, factor, codec, categories)
    else:
        raster = overview_from_composite(grid, factor, codec)
    b = overview_bounds(metadata, factor, raster.shape)
    return Overview(
        gz=gzip.compress(raster.tobytes(), GZIP_LEVEL, mtime=0),
        headers={
            "X-Width": str(raster.shape[1]),
            "X-Height": str(raster.shape[0]),
            "X-North": f"{b['north']:.6f}",
            "X-South": f"{b['south']:.6f}",
            "X-West": f"{b['west']:.6f}",
            "X-East": f"{b['east']:.6f}",
        },
    )


# Keyed (timestamp, product, rev, factor); values are Overview.
overview_cache = TileCache(
    max_size=_env_int("OVERVIEW_CACHE_SIZE", None), max_bytes=_mb(_OVERVIEW_CACHE_MB),
)

_overview_locks: dict[tuple, threading.Lock] = {}
_overview_locks_guard = threading.Lock()


@contextlib.contextmanager
def overview_lock(timestamp: str, product: str, factor: int) -> Iterator[None]:
    """Held while loading the frame and rendering one overview, so concurrent
    identical misses do the work once. Re-check the cache once inside."""
    key = (timestamp, product, factor)
    with _overview_locks_guard:
        lock = _overview_locks.setdefault(key, threading.Lock())
    try:
        with lock:
            yield
    finally:
        with _overview_locks_guard:
            _overview_locks.pop(key, None)  # waiters keep their reference

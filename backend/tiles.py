"""
TMS tile rendering for CONUS radar data (raw single-channel uint8 payloads).

Two tile kinds are derived on demand from the sparse grids of a frame:

* **atlas** — 256×2048: 8 vertically-stacked 256×256 bands, one per display
  level (3D / volume modes).
* **composite** — 256×256: the precomputed 33-level composite (2D mode).

Pixel encoding (both): uint8 = round((dBZ + 30) * 2), 0 = no echo.
Colorisation, compositing and smoothing happen on the GPU.
"""

from __future__ import annotations

import math
import os
import threading
from collections import OrderedDict

import numpy as np
import scipy.sparse as sp

MIN_ZOOM = 3
MAX_ZOOM = 8
_TILE_CACHE_MAX = int(os.environ.get("TILE_CACHE_SIZE", "2000"))
_COMPOSITE_TILE_CACHE_MAX = int(os.environ.get("COMPOSITE_TILE_CACHE_SIZE", "3000"))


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
    """Thread-safe LRU cache for rendered tile bytes.

    Keys are tuples whose first element is the frame timestamp, so a rebuilt
    frame's tiles can be dropped with :meth:`drop_timestamp`.
    """

    def __init__(self, max_size: int = _TILE_CACHE_MAX) -> None:
        self._max = max_size
        self._data: OrderedDict[tuple, bytes] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: tuple) -> bytes | None:
        with self._lock:
            if key in self._data:
                self._data.move_to_end(key)
                return self._data[key]
            return None

    def put(self, key: tuple, value: bytes) -> None:
        with self._lock:
            if key in self._data:
                self._data.move_to_end(key)
                return
            if len(self._data) >= self._max:
                self._data.popitem(last=False)
            self._data[key] = value

    def drop_timestamp(self, timestamp: str) -> int:
        """Remove every entry whose key starts with *timestamp*."""
        with self._lock:
            stale = [k for k in self._data if k and k[0] == timestamp]
            for k in stale:
                del self._data[k]
            return len(stale)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._data)


# ── Tile renderers ────────────────────────────────────────────────────────────

ATLAS_BAND_SIZE = 256
ATLAS_NUM_BANDS = 8

# Display levels packed into atlas bands, bottom → top (km MSL).
TILT_ORDER = ["00.50", "01.00", "01.50", "02.50", "04.00", "07.00", "10.00", "19.00"]

COMPOSITE_RAW_LEN = ATLAS_BAND_SIZE * ATLAS_BAND_SIZE
ATLAS_RAW_LEN = COMPOSITE_RAW_LEN * ATLAS_NUM_BANDS


def _dbz_to_uint8(grid: np.ndarray) -> np.ndarray:
    """Encode dBZ values to uint8: val = round((dBZ + 30) * 2), 0 = no echo."""
    mask = np.isnan(grid) | (grid == 0)
    encoded = np.where(mask, 0.0, np.round((grid + 30.0) * 2.0))
    np.clip(encoded, 0, 255, out=encoded)
    return encoded.astype(np.uint8)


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

    def sample(self, sgrid: sp.csr_matrix) -> np.ndarray:
        """Return the 256×256 uint8-encoded band for one sparse grid."""
        sub = sgrid[self.r_min:self.r_max, self.c_min:self.c_max].toarray().astype(np.float32)
        sub[sub == 0] = np.nan
        band = sub[self.local_row][:, self.local_col]
        band[self.invalid_mask] = np.nan
        return _dbz_to_uint8(band)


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


def _compute_composite_array(
    composite: sp.csr_matrix,
    metadata: dict,
    z: int,
    x: int,
    y: int,
) -> np.ndarray | None:
    """Build the 256×256 uint8 composite band, or ``None`` if empty/outside."""
    sampler = _TileSampler.build(metadata, z, x, y)
    if sampler is None:
        return None
    band = sampler.sample(composite)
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
    band = _compute_composite_array(composite, metadata, z, x, y)
    if band is None:
        return _EMPTY_COMPOSITE_RAW
    return band.tobytes()


raw_tile_cache = TileCache(max_size=_TILE_CACHE_MAX)
composite_tile_cache = TileCache(max_size=_COMPOSITE_TILE_CACHE_MAX)


# ── Overview (low-resolution full-CONUS composite) ────────────────────────────
#
# One small lat/lon raster per frame, shown by the client wherever a detailed
# composite tile isn't loaded yet. Max pooling (not mean) so storm cores keep
# their peak dBZ at low zoom. Two resolutions:
#   factor 8 → 0.08° (~6–9 km), 438×875 = 383 KB R8 (mobile: 30 frames ≈ 11.5 MB)
#   factor 4 → 0.04° (~3–4.5 km), 875×1750 = 1.5 MB R8 (desktop, matches z5)

OVERVIEW_FACTORS = (4, 8)


def overview_from_composite(composite: sp.csr_matrix, factor: int) -> np.ndarray:
    """Max-pool the sparse composite into a ``ceil(Nj/f) × ceil(Ni/f)`` uint8 grid.

    Encoding matches the tiles: ``round((dBZ + 30) * 2)`` clipped to 0..255,
    0 = no data. The encoding is monotonic, so the max of encoded values is the
    encoding of the max dBZ. Works directly on the CSR non-zeros (no dense grid).
    """
    nj, ni = composite.shape
    out = np.zeros((-(-nj // factor), -(-ni // factor)), dtype=np.uint8)
    csr = composite.tocsr()
    if csr.nnz == 0:
        return out
    rows = np.repeat(np.arange(nj, dtype=np.int64), np.diff(csr.indptr))
    cols = csr.indices.astype(np.int64)
    data = csr.data
    keep = data != 0
    enc = np.clip(np.round((data[keep] + 30.0) * 2.0), 0, 255).astype(np.uint8)
    np.maximum.at(out, (rows[keep] // factor, cols[keep] // factor), enc)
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


overview_cache = TileCache(max_size=int(os.environ.get("OVERVIEW_CACHE_SIZE", "80")))

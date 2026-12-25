"""
Per-frame 33-level reflectivity volume: chunked on disk, read a few chunks at a time.

The frame grids keep 8 display levels, too coarse vertically for a cross-section
(nothing between 4, 7, 10 and 19 km). This store keeps every level NOAA published,
at full 0.01° resolution, in one file per frame (``volume.bin``):

* one byte per cell: 0 = no echo, 1 = **no coverage** (no radar sees this cell),
  2..255 = ``round((dBZ + 30) * 2)``, the tiles' encoding. MRMS separates the two
  (-99 / -999); the frame grids fold both into "no data".
* each level is cut into CHUNK × CHUNK cells, each compressed on its own, so a read
  touches only the chunks under the line. A chunk of one repeated byte (most of
  CONUS) is stored as that byte in the index.
* levels are encoded one by one as they are decoded: the dense volume (~800 MB)
  never exists in memory.

File: ``MAGIC``, uint32 header length, JSON header, then the index (uint16 compressed
length, 0 = constant chunk; uint8 constant value), then the chunks. Index and chunks
are ordered [row, col, level], so the levels above one place sit next to each other.

Heights are km MSL, not above ground.
"""

from __future__ import annotations

import json
import math
import mmap
import os
import struct
import zlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

MAGIC = b"WXVOL1\n\0"
CHUNK = 100

NO_ECHO = 0
NO_COVERAGE = 1
MIN_ECHO = 2

_NO_COVERAGE_MAX = -900.0  # MRMS -999: no radar covers the cell
_NO_ECHO_MAX = -30.0       # MRMS -99: covered, nothing detected (same cut as mask_sentinel_values)

EARTH_RADIUS_KM = 6371.0088
MAX_LENGTH_KM = 300.0
SAMPLE_KM = 0.5            # finer than a grid cell (~0.85 × 1.1 km), so no cell on the line is skipped


# ── Encoding ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class EncodedLevel:
    """One level, cut into compressed chunks (row-major chunk order)."""

    shape: tuple[int, int]
    lengths: np.ndarray   # uint16 [rows, cols]: compressed size, 0 = constant chunk
    consts: np.ndarray    # uint8 [rows, cols]: value of a constant chunk
    blobs: list[bytes]    # one per chunk, b"" when constant


def encode_values(grid: np.ndarray) -> np.ndarray:
    """MRMS level grid (dBZ with its -99 / -999 sentinels, NaN = missing) → bytes."""
    out = np.zeros(grid.shape, dtype=np.uint8)
    out[~(grid > _NO_COVERAGE_MAX)] = NO_COVERAGE  # NaN included
    echo = grid >= _NO_ECHO_MAX
    out[echo] = np.clip(np.round((grid[echo] + 30.0) * 2.0), MIN_ECHO, 255).astype(np.uint8)
    return out


def encode_level(grid: np.ndarray) -> EncodedLevel:
    """Encode one decoded level **before** its sentinels are masked. *grid* is not modified."""
    nj, ni = grid.shape
    rows, cols = math.ceil(nj / CHUNK), math.ceil(ni / CHUNK)
    values = encode_values(grid)
    if (rows * CHUNK, cols * CHUNK) != (nj, ni):
        values = np.pad(values, ((0, rows * CHUNK - nj), (0, cols * CHUNK - ni)),
                        constant_values=NO_COVERAGE)
    chunks = values.reshape(rows, CHUNK, cols, CHUNK).swapaxes(1, 2)
    consts = chunks.min(axis=(2, 3))
    varied = consts != chunks.max(axis=(2, 3))
    lengths = np.zeros((rows, cols), dtype=np.uint16)
    blobs = [b""] * (rows * cols)
    for r, c in np.argwhere(varied):
        blob = zlib.compress(chunks[r, c].tobytes(), 1)
        lengths[r, c] = len(blob)  # ≤ CHUNK² + a few bytes, fits uint16
        blobs[r * cols + c] = blob
    return EncodedLevel((nj, ni), lengths, consts, blobs)


def write_volume(path: Path, levels: Mapping[str, EncodedLevel], meta: Mapping) -> None:
    """Write *levels* (``{"05.00": …}``) to *path* atomically. *meta* locates the grid."""
    names = sorted(levels)
    if not names:
        raise ValueError("no levels")
    enc = [levels[n] for n in names]
    if len({e.shape for e in enc}) != 1:
        raise ValueError("levels have different grids")
    nj, ni = enc[0].shape
    header = json.dumps({
        "levels": names, "chunk": CHUNK, "nj": nj, "ni": ni,
        **{k: float(meta[k]) for k in ("north", "west", "Di", "Dj")},
    }).encode()
    tmp = path.with_name(path.name + ".tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(MAGIC + struct.pack("<I", len(header)) + header)
            f.write(np.stack([e.lengths for e in enc], axis=-1).astype("<u2").tobytes())
            f.write(np.stack([e.consts for e in enc], axis=-1).tobytes())
            for i in range(enc[0].lengths.size):
                f.writelines(e.blobs[i] for e in enc)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


# ── Reading ──────────────────────────────────────────────────────────────────


class VolumeReader:
    """Reads cells of one volume file. Use as a context manager."""

    def __init__(self, path: Path) -> None:
        with open(path, "rb") as f:
            self._mm = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        try:
            if self._mm[:len(MAGIC)] != MAGIC:
                raise ValueError(f"{path}: not a volume file")
            pos = len(MAGIC) + 4
            (n,) = struct.unpack("<I", self._mm[len(MAGIC):pos])
            h = json.loads(self._mm[pos:pos + n])
            pos += n
            self.levels: list[str] = h["levels"]
            self.nj, self.ni, self._chunk = h["nj"], h["ni"], h["chunk"]
            self.north, self.west, self.di, self.dj = h["north"], h["west"], h["Di"], h["Dj"]
            shape = (math.ceil(self.nj / self._chunk), math.ceil(self.ni / self._chunk), len(self.levels))
            count = math.prod(shape)
            # Copies (bytes slices), so the arrays outlive the map.
            self._lengths = np.frombuffer(self._mm[pos:pos + 2 * count], "<u2").reshape(shape)
            pos += 2 * count
            self._consts = np.frombuffer(self._mm[pos:pos + count], np.uint8).reshape(shape)
            pos += count
            ends = np.cumsum(self._lengths.ravel(), dtype=np.int64)
            self._offsets = (pos + ends - self._lengths.ravel()).reshape(shape)
            if pos + int(ends[-1]) != len(self._mm):
                raise ValueError(f"{path}: truncated volume file")
        except Exception:
            self._mm.close()
            raise

    def __enter__(self) -> "VolumeReader":
        return self

    def __exit__(self, *exc) -> None:
        self._mm.close()

    @property
    def heights_m(self) -> list[int]:
        """Height (m MSL) of each level, bottom to top."""
        return [round(float(name) * 1000) for name in self.levels]

    def sample(self, lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
        """uint8 [level, point]: nearest cell at each point; off the grid = NO_COVERAGE."""
        row = np.round((self.north - np.asarray(lats)) / self.dj).astype(np.int64)
        col = np.round((np.asarray(lons) - self.west) / self.di).astype(np.int64)
        out = np.full((len(self.levels), row.size), NO_COVERAGE, dtype=np.uint8)
        inside = (row >= 0) & (row < self.nj) & (col >= 0) & (col < self.ni)
        size = self._chunk
        cr, cc = row // size, col // size
        for r, c in sorted(set(zip(cr[inside].tolist(), cc[inside].tolist()))):
            pts = np.flatnonzero(inside & (cr == r) & (cc == c))
            cells = (row[pts] % size) * size + col[pts] % size
            for k in range(len(self.levels)):
                n = int(self._lengths[r, c, k])
                if n == 0:
                    out[k, pts] = self._consts[r, c, k]
                    continue
                at = int(self._offsets[r, c, k])
                out[k, pts] = np.frombuffer(zlib.decompress(self._mm[at:at + n]), np.uint8)[cells]
        return out

    def read_grid(self, rows: np.ndarray, cols: np.ndarray, levels: Sequence[int]) -> np.ndarray:
        """uint8 [level, row, col]: the outer product of cell indices *rows* and *cols*
        for the level indices *levels* (into ``self.levels``); off the grid = NO_COVERAGE.

        Constant chunks are filled from the index in one step; only the others are
        decompressed, each once per level, however many cells are read from it.
        """
        rows, cols = np.asarray(rows, np.int64), np.asarray(cols, np.int64)
        lv, level_of = np.unique(np.asarray(levels, np.int64), return_inverse=True)
        out = np.full((lv.size, rows.size, cols.size), NO_COVERAGE, dtype=np.uint8)
        size = self._chunk

        def by_chunk(index: np.ndarray, n: int):
            """(positions inside the grid, their chunks, the distinct chunks,
            per distinct chunk: positions and cells within it)."""
            pos = np.flatnonzero((index >= 0) & (index < n))
            chunk = index[pos] // size
            used = np.unique(chunk)
            parts = [(p, index[p] % size) for p in (pos[chunk == u] for u in used)]
            return pos, chunk, used, parts

        rpos, rchunk, rused, rparts = by_chunk(rows, self.nj)
        cpos, cchunk, cused, cparts = by_chunk(cols, self.ni)
        consts = self._consts[np.ix_(rchunk, cchunk, lv)]
        out[np.ix_(np.arange(lv.size), rpos, cpos)] = np.moveaxis(consts, -1, 0)

        varied = np.ix_(rused, cused, lv)
        lengths, offsets = self._lengths[varied], self._offsets[varied]
        at = np.nonzero(lengths)
        for i, j, k, start, n in zip(*(a.tolist() for a in at), offsets[at].tolist(), lengths[at].tolist()):
            chunk = np.frombuffer(zlib.decompress(self._mm[start:start + n]), np.uint8).reshape(size, size)
            (rp, rc), (cp, cc) = rparts[i], cparts[j]
            out[k][rp[:, None], cp] = chunk[rc[:, None], cc]
        return out[level_of]


# ── Cross-section line ───────────────────────────────────────────────────────


def _merc(lat: np.ndarray | float) -> np.ndarray:
    return np.arcsinh(np.tan(np.radians(lat)))


def section_line(
    lat1: float, lon1: float, lat2: float, lon2: float,
) -> tuple[np.ndarray, np.ndarray, float]:
    """Points along the line that is straight **on the map** (Web Mercator), evenly
    spaced in distance, both ends included; and its length in km.

    A rhumb line, not a great circle: what is sampled is exactly what the app draws.
    Up to MAX_LENGTH_KM the two are at most ~2 km apart at CONUS latitudes. Equal ends
    give a single point (a vertical profile).
    """
    dlat, dlon = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    dpsi = float(_merc(lat2) - _merc(lat1))
    # East-west stretch; dlat / dpsi tends to cos(lat) as the line turns due east.
    q = dlat / dpsi if abs(dpsi) > 1e-9 else math.cos(math.radians(lat1))
    length = math.hypot(dlat, q * dlon) * EARTH_RADIUS_KM
    if length == 0:
        return np.array([lat1]), np.array([lon1]), 0.0
    t = np.linspace(0.0, 1.0, math.ceil(length / SAMPLE_KM) + 1)
    # Distance along a rhumb line is proportional to latitude, so even steps in
    # latitude are even in distance; longitude follows the Mercator straight line.
    lats = lat1 + t * (lat2 - lat1)
    s = (_merc(lats) - _merc(lat1)) / dpsi if abs(dpsi) > 1e-9 else t
    return lats, lon1 + s * (lon2 - lon1), length

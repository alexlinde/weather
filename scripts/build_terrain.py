#!/usr/bin/env python3
"""Build backend/terrain_conus.png: ground height on the MRMS 0.01° grid.

One-off: the file is committed, rerun only to change the source or resolution.
Averages the public "Terrain Tiles" elevation tiles (AWS Open Data, terrarium
encoding, zoom 8 = ~470 m per pixel at 40° N) over each radar cell. Sources and
attribution: docs/MRMS.md (Terrain).

Output: 7000×3500 8-bit grayscale PNG, north-first, height = byte × 20 m above
sea level (water and land below sea level = 0). Read by backend/terrain.py.

Usage: python scripts/build_terrain.py [output.png]   (~1800 tiles)
"""

from __future__ import annotations

import io
import math
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
Z, SIZE = 8, 256
NORTH, SOUTH, WEST, EAST = 55.0, 20.0, -130.0, -60.0  # outer edges of the MRMS grid
NJ, NI, CELL = 3500, 7000, 0.01
STEP_M = 20


def fetch(xy: tuple[int, int]) -> tuple[int, int, np.ndarray]:
    x, y = xy
    for attempt in range(4):
        try:
            with urllib.request.urlopen(URL.format(z=Z, x=x, y=y), timeout=20) as r:
                rgb = np.asarray(Image.open(io.BytesIO(r.read())).convert("RGB"), dtype=np.float64)
            return x, y, rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
        except OSError:
            if attempt == 3:
                raise
            time.sleep(1 + attempt)
    raise AssertionError


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else (
        Path(__file__).resolve().parent.parent / "backend" / "terrain_conus.png")
    n = 2 ** Z

    def tile_y(lat: float) -> int:
        return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)

    xs = range(int((WEST + 180) / 360 * n), int((EAST + 180) / 360 * n) + 1)
    ys = range(tile_y(NORTH), tile_y(SOUTH) + 1)
    total, count = np.zeros(NJ * NI), np.zeros(NJ * NI)
    px = (np.arange(SIZE) + 0.5) / SIZE
    with ThreadPoolExecutor(24) as ex:
        for x, y, h in ex.map(fetch, [(x, y) for x in xs for y in ys]):
            lon = (x + px) / n * 360 - 180
            lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + px) / n))))
            col = np.floor((lon - WEST) / CELL).astype(int)
            row = np.floor((NORTH - lat) / CELL).astype(int)
            r_ok, c_ok = (row >= 0) & (row < NJ), (col >= 0) & (col < NI)
            if not r_ok.any() or not c_ok.any():
                continue
            idx = (row[r_ok][:, None] * NI + col[c_ok][None]).ravel()
            v = np.maximum(h[r_ok][:, c_ok], 0).ravel()
            lo = idx.min()
            s, c = np.bincount(idx - lo, v), np.bincount(idx - lo)
            total[lo:lo + s.size] += s
            count[lo:lo + c.size] += c
    if (count == 0).any():
        raise SystemExit(f"{(count == 0).sum()} cells without data")
    height = (total / count).reshape(NJ, NI)
    Image.fromarray(np.clip(np.rint(height / STEP_M), 0, 255).astype(np.uint8)).save(out, optimize=True)
    print(f"{out}: {out.stat().st_size / 1e6:.1f} MB, highest cell {height.max():.0f} m")


if __name__ == "__main__":
    main()

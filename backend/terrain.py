"""
Ground height on the MRMS grid, for the terrain under a cross-section.

``terrain_conus.png`` is static (built by ``scripts/build_terrain.py``): 8-bit,
north-first, height = byte × 20 m above sea level, the mean over each 0.01° cell.
So peaks and valleys narrower than ~1 km are smoothed. Loaded on first use (~25 MB).
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import numpy as np

PATH = Path(__file__).resolve().parent / "terrain_conus.png"
STEP_M = 20
CELL = 0.01
NORTH, WEST = 54.995, -129.995  # centre of the first cell, as in the MRMS grids


@lru_cache(maxsize=1)
def _grid() -> np.ndarray:
    from PIL import Image

    with Image.open(PATH) as img:
        return np.asarray(img)


def heights_m(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """Ground height (m above sea level) at each point, bilinear between cell
    centres. Points off the grid take the nearest edge cell."""
    g = _grid()
    y = np.clip((NORTH - np.asarray(lats, dtype=float)) / CELL, 0, g.shape[0] - 1)
    x = np.clip((np.asarray(lons, dtype=float) - WEST) / CELL, 0, g.shape[1] - 1)
    r = np.minimum(y.astype(int), g.shape[0] - 2)
    c = np.minimum(x.astype(int), g.shape[1] - 2)
    fy, fx = y - r, x - c
    cell = lambda dr, dc: g[r + dr, c + dc].astype(float)  # noqa: E731
    top = cell(0, 0) * (1 - fx) + cell(0, 1) * fx
    bottom = cell(1, 0) * (1 - fx) + cell(1, 1) * fx
    return (top * (1 - fy) + bottom * fy) * STEP_M

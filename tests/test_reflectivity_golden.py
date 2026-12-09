"""Reflectivity tile bytes must stay bit-identical through tile-renderer refactors.

The hashes below were computed with the renderer as it was *before* products
were added (commit 2aed8da), on a seeded synthetic grid at the real MRMS
geometry that includes encoding edge cases: exact half-way ties (which
``np.round`` rounds to even), -30 dBZ (byte 0), and values that clip at 255.
"""

from __future__ import annotations

import hashlib

import numpy as np
import pytest
import scipy.sparse as sp

from backend.tiles import overview_from_composite, render_atlas_raw, render_composite_raw

META = {
    "north": 54.995, "south": 20.005, "west": -129.995, "east": -60.005,
    "Di": 0.01, "Dj": 0.01, "Ni": 7000, "Nj": 3500, "rev": 1,
}


def _grid() -> sp.csr_matrix:
    rng = np.random.default_rng(20261209)
    n = 400_000
    rows = rng.integers(0, 3500, n)
    cols = rng.integers(0, 7000, n)
    vals = rng.uniform(-30, 100, n).astype(np.float32)
    k = n // 4
    vals[:k] = (rng.integers(-60, 200, k) / 2.0 + 0.25).astype(np.float32)  # ties after *2
    vals[k:k + 1000] = -30.0
    vals[k + 1000:k + 2000] = 97.5
    vals[vals == 0] = 1.0
    return sp.csr_matrix((vals, (rows, cols)), shape=(3500, 7000))


GOLDEN_TILES: dict[tuple[int, int, int], str] = {
    (3, 1, 2): "b99c410449b576539b19bf237951d41c6f5d591b579292d8d133cdb7ebb6f7b4",
    (4, 3, 5): "7d8eb58afb49cb26cffccd851f4d1309d5129860fb790eb2b6285089ed73d5e1",
    (4, 3, 6): "7b7217c62eac34a3acf88c25dca941aa8283ab20529256fc00144d2613046bbb",
    (4, 4, 6): "de19e13dd1ef67322b70d9678562d8434015c815ffcca82aa55d57dd00dba20a",
    (4, 5, 6): "2728600346022b6d3d68bd04a8142cf85e87b3725536f6e71730bf9fdf6442c7",
    (5, 7, 12): "cde6ce893f33d2ef6f370a742b4002eb351a06faed81833320fe98fb1503b633",
    (6, 14, 24): "c08b87bea288cdc2b75bf3c27a4275d0231b2c199d2b96bbf24d889901572eb2",
    (7, 28, 49): "ebf5d9e766420364c57bd659e76f0bfe7f07cc9c036c45c23c95c6b6905b9b7a",
    (8, 40, 98): "5b72b0852f1db161a6ba20677802d1018052972e64d7e6e0add1e11d9e9176d7",
    (4, 0, 0): "de2f256064a0af797747c2b97505dc0b9f3df0de4f489eac731c23ae9ca9cc31",
}
GOLDEN_OVERVIEW: dict[int, str] = {
    4: "b47ac09d0670dde0f0d1e7e81c652f5910a5e504bbc4b305377dcd23a5f5a876",
    8: "4c98341495dc70f4d4269de5583a0c3b843707363f16577c417bd3bc91aa729a",
}
GOLDEN_ATLAS: dict[tuple[int, int, int], str] = {
    (4, 4, 6): "16b34392cd7f1fed953bc37159c0a372c7728a1be2f53360f5230962729195eb",
    (6, 14, 24): "f66a2d290744acdda09bcd9a1133773e4829b50839984bb3bd179c71c6396673",
}


@pytest.fixture(scope="module")
def grid():
    return _grid()


@pytest.mark.parametrize("tile", list(GOLDEN_TILES))
def test_composite_tile_bytes_unchanged(grid, tile):
    raw = render_composite_raw(grid, META, *tile)
    assert hashlib.sha256(raw).hexdigest() == GOLDEN_TILES[tile]


@pytest.mark.parametrize("factor", list(GOLDEN_OVERVIEW))
def test_overview_bytes_unchanged(grid, factor):
    out = overview_from_composite(grid, factor).tobytes()
    assert hashlib.sha256(out).hexdigest() == GOLDEN_OVERVIEW[factor]


@pytest.mark.parametrize("tile", list(GOLDEN_ATLAS))
def test_atlas_tile_bytes_unchanged(grid, tile):
    raw = render_atlas_raw({"00.50": grid, "04.00": grid * 0.5}, META, *tile)
    assert hashlib.sha256(raw).hexdigest() == GOLDEN_ATLAS[tile]


if __name__ == "__main__":  # regenerate (only ever against the pre-refactor renderer)
    g = _grid()
    tiles = [(3, 1, 2), (4, 3, 5), (4, 3, 6), (4, 4, 6), (4, 5, 6), (5, 7, 12),
             (6, 14, 24), (7, 28, 49), (8, 40, 98), (4, 0, 0)]
    for t in tiles:
        print(f"    {t}: \"{hashlib.sha256(render_composite_raw(g, META, *t)).hexdigest()}\",")
    for f in (4, 8):
        print(f"    {f}: \"{hashlib.sha256(overview_from_composite(g, f).tobytes()).hexdigest()}\",")

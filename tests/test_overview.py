"""Low-resolution overview: max pooling, bounds, endpoint."""

from __future__ import annotations

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend.tiles import _dbz_to_uint8, overview_bounds, overview_from_composite


def _reference(dense: np.ndarray, f: int) -> np.ndarray:
    """Dense reference: encode, pad to a multiple of f, block max."""
    enc = _dbz_to_uint8(np.where(dense == 0, np.nan, dense))
    h, w = -(-dense.shape[0] // f) * f, -(-dense.shape[1] // f) * f
    pad = np.zeros((h, w), dtype=np.uint8)
    pad[: dense.shape[0], : dense.shape[1]] = enc
    return pad.reshape(h // f, f, w // f, f).max(axis=(1, 3))


@pytest.mark.parametrize("f", [4, 8])
def test_max_pool_matches_dense_reference(f):
    rng = np.random.default_rng(1)
    dense = rng.uniform(-29, 75, size=(37, 53)).astype(np.float32)  # non-multiple dims
    dense[rng.random(dense.shape) < 0.8] = 0.0
    out = overview_from_composite(sp.csr_matrix(dense), f)
    assert out.shape == (-(-37 // f), -(-53 // f)) and out.dtype == np.uint8
    np.testing.assert_array_equal(out, _reference(dense, f))


def test_max_pool_keeps_core_peak():
    dense = np.zeros((8, 8), dtype=np.float32)
    dense[3, 4] = 60.0  # single-pixel core
    dense[0, 0] = 10.0
    out = overview_from_composite(sp.csr_matrix(dense), 8)
    assert out.shape == (1, 1)
    assert out[0, 0] == round((60 + 30) * 2)  # max, not mean (mean would be ~3 dBZ)


def test_empty_composite():
    out = overview_from_composite(sp.csr_matrix((10, 10), dtype=np.float32), 4)
    assert out.shape == (3, 3) and not out.any()


def test_bounds_are_outer_edges():
    meta = {"north": 54.995, "west": -129.995, "Di": 0.01, "Dj": 0.01}
    b = overview_bounds(meta, 8, (438, 875))
    assert b["north"] == pytest.approx(55.0)
    assert b["west"] == pytest.approx(-130.0)
    assert b["east"] == pytest.approx(-60.0)  # 875 * 8 * 0.01 = 70°
    assert b["south"] == pytest.approx(55.0 - 438 * 0.08)  # padded last row


def test_overview_endpoint(monkeypatch):
    from backend import main
    from backend.cache import tilt_cache

    dense = np.zeros((350, 700), dtype=np.float32)
    dense[100:110, 200:210] = 45.0
    grid = sp.csr_matrix(dense)
    meta = {"north": 54.95, "south": 20.05, "west": -129.95, "east": -60.05,
            "Di": 0.1, "Dj": 0.1, "Ni": 700, "Nj": 350, "rev": 7}
    monkeypatch.setattr(tilt_cache, "get", lambda ts, **kw: {"grids": {}, "meta": meta, "composite": grid})
    c = TestClient(main.app)

    r = c.get("/api/radar/overview-raw/t.bin?factor=8&v=7")
    assert r.status_code == 200
    w, h = int(r.headers["x-width"]), int(r.headers["x-height"])
    assert (h, w) == (44, 88) and len(r.content) == w * h
    assert float(r.headers["x-north"]) == pytest.approx(55.0)
    assert r.headers["cache-control"] == "public, max-age=3600, immutable"
    img = np.frombuffer(r.content, dtype=np.uint8).reshape(h, w)
    assert img[100 // 8, 200 // 8] == 150 and img.sum() > 0
    assert c.get("/api/radar/overview-raw/t.bin?factor=3").status_code == 400

    monkeypatch.setattr(tilt_cache, "get", lambda ts, **kw: {"grids": {}, "meta": meta, "composite": None})
    assert c.get("/api/radar/overview-raw/t.bin").status_code == 404

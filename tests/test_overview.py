"""Low-resolution overview: max pooling, prevailing category, bounds, endpoint."""

from __future__ import annotations

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend.tiles import _dbz_to_uint8, overview_bounds, overview_from_codes, overview_from_composite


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


def _maximum_at_reference(composite: sp.csr_matrix, factor: int, codec) -> np.ndarray:
    """The original implementation (np.maximum.at on a 2-D index)."""
    nj, ni = composite.shape
    out = np.zeros((-(-nj // factor), -(-ni // factor)), dtype=np.uint8)
    csr = composite.tocsr()
    rows = np.repeat(np.arange(nj, dtype=np.int64), np.diff(csr.indptr))
    cols = csr.indices.astype(np.int64)
    keep = csr.data != 0
    np.maximum.at(out, (rows[keep] // factor, cols[keep] // factor), codec.encode(csr.data[keep]))
    return out


@pytest.mark.parametrize("f", [4, 8])
@pytest.mark.parametrize("product", ["reflectivity", "mesh", "vil"])
def test_flat_max_pool_is_byte_identical_to_the_original(f, product):
    from backend.products import PRODUCTS

    codec = PRODUCTS[product].codec
    rng = np.random.default_rng(2)
    dense = rng.uniform(-40, 130, size=(701, 1403)).astype(np.float32)
    dense[rng.random(dense.shape) < 0.7] = 0.0
    dense[100:140] = 0.0                          # empty rows
    grid = sp.csr_matrix(dense)
    grid.data[::97] = 0.0                         # explicit zeros
    grid.data[::101] = np.nan
    out = overview_from_composite(grid, f, codec)
    assert out.any()
    assert out.tobytes() == _maximum_at_reference(grid, f, codec).tobytes()
    wide = grid.copy()                            # 64-bit CSR indices
    wide.indices, wide.indptr = wide.indices.astype(np.int64), wide.indptr.astype(np.int64)
    assert overview_from_composite(wide, f, codec).tobytes() == out.tobytes()


# ── Categorical products ─────────────────────────────────────────────────────


def _codes_overview(block: np.ndarray, f: int = 4) -> np.ndarray:
    from backend.products import PRECIPTYPE as p

    return overview_from_codes(sp.csr_matrix(np.asarray(block, np.uint8)), f, p.codec, p.categories)


def _block(*counts: tuple[int, int]) -> np.ndarray:
    """A 4 × 4 block with *n* cells of each code, the rest dry."""
    cells = [code for code, n in counts for _ in range(n)]
    return np.array(cells + [0] * (16 - len(cells))).reshape(4, 4)


@pytest.mark.parametrize("counts, expected", [
    ([(3, 9), (96, 7)], 3),                 # the majority, not the highest code
    ([(1, 9), (3, 7)], 1),
    ([(1, 3), (10, 4), (3, 6)], 10),        # rain codes vote together; the pixel is the commoner one
    ([(1, 1)], 1),                          # one wet cell makes the pixel wet
    ([(1, 5), (3, 5)], 3),                  # tie: the later category
    ([(3, 5), (7, 5), (6, 5)], 7),
    ([(1, 16)], 1),
    ([], 0),
    ([(5, 9), (1, 2)], 1),                  # a code outside every category doesn't vote
])
def test_prevailing_category(counts, expected):
    assert _codes_overview(_block(*counts)).tolist() == [[expected]]


@pytest.mark.parametrize("f", [4, 8])
def test_category_overview_returns_codes_of_its_block(f):
    rng = np.random.default_rng(4)
    dense = rng.choice([0, 0, 0, 0, 1, 3, 6, 7, 10, 91, 96], size=(37, 53))  # non-multiple dims
    dense[8:16] = 0
    out = _codes_overview(dense, f)
    assert out.shape == (-(-37 // f), -(-53 // f)) and out.dtype == np.uint8
    for (i, j), v in np.ndenumerate(out):
        cells = dense[i * f:(i + 1) * f, j * f:(j + 1) * f]
        assert (v in cells[cells > 0]) if cells.any() else v == 0


# ── Cached / pre-rendered overviews ──────────────────────────────────────────

TS = [f"2026-12-14T10:{m:02d}:00Z" for m in (0, 2, 4)]
META = {"north": 54.95, "south": 20.05, "west": -129.95, "east": -60.05,
        "Di": 0.1, "Dj": 0.1, "Ni": 700, "Nj": 350}


def _comp(dbz: float) -> sp.csr_matrix:
    dense = np.zeros((350, 700), np.float32)
    dense[100:110, 200:210] = dbz
    return sp.csr_matrix(dense)


@pytest.fixture()
def frames(tmp_path, monkeypatch):
    """Isolated frame dir and frame cache; publish(ts, dbz, rev) writes a frame."""
    from backend import cache, disk_cache, pipeline
    from backend.tiles import composite_tile_cache, overview_cache

    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    fresh = cache.ConusTiltCache(max_size=10)
    monkeypatch.setattr(cache, "tilt_cache", fresh)
    monkeypatch.setattr(pipeline, "tilt_cache", fresh)

    def reset():
        disk_cache.invalidate_ts_list_cache()
        composite_tile_cache.clear()
        overview_cache.clear()

    def publish(ts: str, dbz: float, rev: int) -> None:
        comp = _comp(dbz)
        meta = {**META, "rev": rev}
        disk_cache.put_tilt_grids(ts, {"00.50": comp}, meta, composite=comp)
        fresh.put(ts, {"00.50": comp}, meta, comp)

    reset()
    yield publish, fresh
    reset()


def _client() -> TestClient:
    from backend import main

    return TestClient(main.app)


def _forbid_loads(monkeypatch, cache):
    def _no_frame(*a, **kw):
        raise AssertionError("frame loaded for a cached overview")

    monkeypatch.setattr(cache, "get", _no_frame)


@pytest.mark.parametrize("f", [4, 8])
def test_cached_overview_is_served_without_its_frame(frames, monkeypatch, f):
    publish, cache = frames
    publish(TS[0], 45.0, 7)
    c = _client()
    url = f"/api/radar/overview-raw/{TS[0]}.bin?factor={f}"
    first = c.get(url)
    assert first.status_code == 200

    _forbid_loads(monkeypatch, cache)
    again = c.get(url)
    assert again.content == first.content == overview_from_composite(_comp(45.0), f).tobytes()
    assert dict(again.headers) == dict(first.headers)
    shape = overview_from_composite(_comp(45.0), f).shape
    b = overview_bounds(META, f, shape)
    assert {k: v for k, v in again.headers.items() if k.startswith("x-")} == {
        "x-height": str(shape[0]), "x-width": str(shape[1]),
        **{f"x-{edge}": f"{b[edge]:.6f}" for edge in ("north", "south", "west", "east")},
    }
    assert c.get(f"/api/radar/overview-raw/{TS[0]}.bin?factor=3").status_code == 400


def test_overview_errors_unchanged(frames):
    publish, _ = frames
    publish(TS[0], 45.0, 7)
    c = _client()
    base = f"/api/radar/overview-raw/{TS[0]}.bin"
    assert c.get(base).status_code == 200  # reflectivity cached: must not mask the errors below
    for url, detail in [
        (f"{base}?product=nope", "Unknown product"),
        (f"{base}?product=mesh", "Hail (MESH) not available"),
        (f"/api/radar/overview-raw/{TS[1]}.bin", "Timestamp not found"),
    ]:
        r = c.get(url)
        assert r.status_code == 404 and r.json()["detail"] == detail


def test_gzip_and_identity_bodies_are_the_same_raster(frames):
    publish, _ = frames
    publish(TS[0], 45.0, 7)
    c = _client()
    url = f"/api/radar/overview-raw/{TS[0]}.bin?factor=8"
    gz = c.get(url, headers={"Accept-Encoding": "gzip, br"})
    plain = c.get(url, headers={"Accept-Encoding": "identity"})
    assert gz.headers["content-encoding"] == "gzip"
    assert "content-encoding" not in plain.headers
    assert int(gz.headers["content-length"]) < int(plain.headers["content-length"]) == 44 * 88
    # "Origin" is added by the CORS middleware.
    assert gz.headers["vary"] == plain.headers["vary"] == "Accept-Encoding, Origin"
    assert gz.content == plain.content == overview_from_composite(_comp(45.0), 8).tobytes()


def test_concurrent_identical_misses_render_once(frames, monkeypatch):
    import time
    from concurrent.futures import ThreadPoolExecutor

    from backend import tiles

    publish, _ = frames
    publish(TS[0], 45.0, 7)
    calls = []
    real = tiles.render_overview

    def slow(*a):
        calls.append(1)
        time.sleep(0.1)
        return real(*a)

    monkeypatch.setattr(tiles, "render_overview", slow)
    c = _client()
    with ThreadPoolExecutor(8) as ex:
        res = list(ex.map(lambda _: c.get(f"/api/radar/overview-raw/{TS[0]}.bin"), range(8)))
    assert len(calls) == 1 and len({r.content for r in res}) == 1
    assert not tiles._overview_locks


def test_prerender_covers_both_factors_newest_first(frames, monkeypatch):
    from backend import pipeline, tiles

    publish, cache = frames
    for i, ts in enumerate(TS):
        publish(ts, 30.0 + i, 100 + i)
    order = []
    real = tiles.render_overview
    monkeypatch.setattr(tiles, "render_overview",
                        lambda g, m, c, f: order.append((m["rev"], f)) or real(g, m, c, f))
    n_overviews, n_tiles = pipeline._prerender_frames(TS)
    assert n_overviews == 6 and n_tiles > 0
    assert order == [(102, 8), (102, 4), (101, 8), (101, 4), (100, 8), (100, 4)]
    with cache._lock:
        assert list(cache._data) == TS     # oldest is still the first to be evicted
    assert pipeline._prerender_frames(TS) == (0, 0)

    _forbid_loads(monkeypatch, cache)
    c = _client()
    for i, ts in enumerate(TS):
        for f in (4, 8):
            r = c.get(f"/api/radar/overview-raw/{ts}.bin?factor={f}")
            assert r.content == overview_from_composite(_comp(30.0 + i), f).tobytes()


def test_rebuilt_frame_gets_a_fresh_overview(frames, monkeypatch):
    from backend import nowcast, pipeline
    from backend.tiles import overview_cache

    publish, cache = frames
    publish(TS[0], 30.0, 1)
    pipeline._prerender_frames(TS[:1])
    assert overview_cache.get((TS[0], "reflectivity", 1, 8)) is not None

    # refresh_new_frames() with a build step that rebuilds the frame.
    def sync(groups, pool, offline=False):
        publish(TS[0], 60.0, 2)
        pipeline._invalidate_frame(TS[0])
        return [TS[0]]

    warmed = []
    monkeypatch.setattr(pipeline, "discover_frames", lambda *a, **k: ["group"])
    monkeypatch.setattr(pipeline, "_sync_frames", sync)
    monkeypatch.setattr(pipeline, "start_product_sync", lambda *a: True)
    monkeypatch.setattr(nowcast, "start_warm", lambda: warmed.append(1))
    assert pipeline.refresh_new_frames() == 1
    assert warmed == [1]

    assert overview_cache.get((TS[0], "reflectivity", 1, 8)) is None
    for f in (4, 8):
        assert overview_cache.get((TS[0], "reflectivity", 2, f)) is not None
    _forbid_loads(monkeypatch, cache)
    r = _client().get(f"/api/radar/overview-raw/{TS[0]}.bin?factor=8")
    assert r.content == overview_from_composite(_comp(60.0), 8).tobytes()


def test_seed_prerenders_and_warms_the_nowcast(frames, monkeypatch):
    """Also when nothing had to be built (restart with every frame on disk)."""
    from backend import nowcast, pipeline
    from backend.tiles import overview_cache

    publish, _ = frames
    for i, ts in enumerate(TS):
        publish(ts, 30.0, 100 + i)
    warmed = []
    monkeypatch.setattr(pipeline, "discover_frames", lambda *a, **k: ["group"])
    monkeypatch.setattr(pipeline, "_sync_frames", lambda *a, **k: [])
    monkeypatch.setattr(pipeline, "compute_all_motion", lambda: 0)
    monkeypatch.setattr(pipeline, "sync_products", lambda *a, **k: 0)
    monkeypatch.setattr(nowcast, "start_warm", lambda: warmed.append(1))
    pipeline.seed_frames(3)
    assert warmed == [1]
    for i, ts in enumerate(TS):
        for f in (4, 8):
            assert overview_cache.get((ts, "reflectivity", 100 + i, f)) is not None

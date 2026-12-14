"""Byte-bounded in-memory caches: TileCache (tiles.py) and ConusTiltCache (cache.py)."""

from __future__ import annotations

import numpy as np
import pytest
import scipy.sparse as sp

from backend import disk_cache
from backend.cache import ConusTiltCache, csr_nbytes, entry_nbytes
from backend.tiles import _EMPTY_ATLAS_RAW, _EMPTY_COMPOSITE_RAW, TileCache

OH = TileCache.ENTRY_OVERHEAD


# ── TileCache ────────────────────────────────────────────────────────────────


def test_tile_cache_byte_bound_evicts_lru():
    c = TileCache(max_bytes=3 * (100 + OH))
    for i in range(3):
        c.put(("A", i), bytes([i]) * 100)
    assert len(c) == 3 and c.nbytes == 3 * (100 + OH)
    c.get(("A", 0))                       # 0 becomes most recent
    c.put(("A", 3), b"x" * 100)           # evicts 1 (least recent)
    assert c.get(("A", 1)) is None
    assert c.get(("A", 0)) is not None and c.get(("A", 3)) is not None
    assert c.nbytes == 3 * (100 + OH)


def test_tile_cache_evicts_as_many_as_needed():
    c = TileCache(max_bytes=4 * (100 + OH))
    for i in range(4):
        c.put(("A", i), b"s" * 100)
    c.put(("A", "big"), b"b" * (300 + 2 * OH))    # needs 3 small entries' room
    assert len(c) == 2 and c.get(("A", 3)) is not None
    assert c.nbytes <= 4 * (100 + OH)


def test_tile_cache_shared_empty_tiles_cost_only_overhead():
    c = TileCache(max_bytes=10 * OH)
    for i in range(10):
        c.put(("A", i), _EMPTY_ATLAS_RAW if i % 2 else _EMPTY_COMPOSITE_RAW)
    assert len(c) == 10 and c.nbytes == 10 * OH
    # An equal but distinct bytes object is charged in full.
    c2 = TileCache(max_bytes=None)
    c2.put(("A", 0), bytes(len(_EMPTY_COMPOSITE_RAW)))
    assert c2.nbytes == len(_EMPTY_COMPOSITE_RAW) + OH


def test_tile_cache_oversized_value_is_not_cached_and_flushes_nothing():
    c = TileCache(max_bytes=2 * (100 + OH))
    c.put(("A", 0), b"a" * 100)
    c.put(("A", 1), b"b" * 10_000)
    assert c.get(("A", 1)) is None and c.get(("A", 0)) == b"a" * 100


def test_tile_cache_drop_and_clear_keep_byte_count():
    c = TileCache(max_bytes=None)
    c.put(("A", "mesh", 1, 4, 1, 1), b"1" * 10)
    c.put(("A", "vil", 1, 4, 1, 1), b"2" * 20)
    c.put(("B", "mesh", 1, 4, 1, 1), b"3" * 30)
    assert c.drop("A", "mesh") == 1 and c.nbytes == 50 + 2 * OH
    assert c.drop_timestamp("A") == 1 and c.nbytes == 30 + OH
    c.put(("B", "mesh", 1, 4, 1, 1), b"other")      # existing key: unchanged
    assert c.nbytes == 30 + OH
    c.clear()
    assert c.nbytes == 0 and len(c) == 0


def test_tile_cache_count_cap_still_applies():
    c = TileCache(max_size=2, max_bytes=None)
    for i in range(3):
        c.put(("A", i), b"x")
    assert len(c) == 2 and c.get(("A", 0)) is None and c.nbytes == 2 * (1 + OH)


# ── ConusTiltCache ───────────────────────────────────────────────────────────


def _csr(n: int, shape=(50, 100)) -> sp.csr_matrix:
    """A float32 CSR with exactly *n* non-zeros."""
    g = np.zeros(shape, np.float32)
    g.flat[:n] = 30.0
    return sp.csr_matrix(g)


def _sizes(n_grid: int = 400, n_comp: int = 200) -> tuple[dict, sp.csr_matrix, int, int]:
    grids = {lvl: _csr(n_grid) for lvl in ("00.50", "01.00")}
    comp = _csr(n_comp)
    g_bytes = sum(csr_nbytes(m) for m in grids.values())
    return grids, comp, g_bytes, csr_nbytes(comp)


@pytest.fixture()
def frames_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    disk_cache.invalidate_ts_list_cache()
    yield tmp_path
    disk_cache.invalidate_ts_list_cache()


def _ts(i: int) -> str:
    return f"2026-12-14T10:{i:02d}:00Z"


def test_entry_nbytes_counts_loaded_parts():
    grids, comp, gb, cb = _sizes()
    p = _csr(50)
    e = {"grids": grids, "composite": comp, "products": {"MESH": p}, "meta": {}}
    assert entry_nbytes(e) == gb + cb + csr_nbytes(p)
    assert entry_nbytes({**e, "grids": None}) == cb + csr_nbytes(p)


def test_tilt_cache_byte_bound_drops_lru_grids_before_entries(frames_dir):
    grids, comp, gb, cb = _sizes()
    # Room for two full entries plus one 2D-only entry.
    c = ConusTiltCache(max_size=30, max_bytes=2 * (gb + cb) + cb)
    for i in range(3):
        c.put(_ts(i), dict(grids), {"rev": i}, comp)
    # Third put overflows: the oldest entry loses its grids, nothing is evicted.
    assert c.count() == 3
    assert c.get(_ts(0))["grids"] is None
    assert c.get(_ts(1))["grids"] is not None and c.get(_ts(2))["grids"] is not None
    assert c.nbytes == 2 * (gb + cb) + cb

    # A fourth: grids of the LRU entries go first (ts 1 and then ts 2 are LRU
    # after the gets above touched 0, 1, 2), then whole entries if still over.
    c.put(_ts(3), dict(grids), {"rev": 3}, comp)
    assert c.nbytes <= 2 * (gb + cb) + cb
    assert c.get(_ts(3))["grids"] is not None
    assert c.count() == 4  # 2D-only entries all still fit


def test_tilt_cache_evicts_whole_entries_when_2d_data_alone_overflows(frames_dir):
    grids, comp, gb, cb = _sizes()
    c = ConusTiltCache(max_size=30, max_bytes=gb + 2 * cb)
    for i in range(4):
        c.put(_ts(i), dict(grids), {"rev": i}, comp)
    assert c.count() == 2 and c.nbytes <= gb + 2 * cb
    with c._lock:
        assert list(c._data) == [_ts(2), _ts(3)]
    assert c.get(_ts(3))["grids"] is not None   # the newest keeps its grids


def test_tilt_cache_keeps_a_single_oversized_entry(frames_dir):
    grids, comp, gb, cb = _sizes()
    c = ConusTiltCache(max_size=30, max_bytes=cb)
    c.put(_ts(0), dict(grids), {"rev": 0}, comp)
    e = c.get(_ts(0))
    assert e is not None and e["grids"] is not None and c.count() == 1


def test_tilt_cache_count_cap_unchanged(frames_dir):
    grids, comp, _, _ = _sizes()
    c = ConusTiltCache(max_size=2)
    for i in range(3):
        c.put(_ts(i), dict(grids), {"rev": i}, comp)
    assert c.count() == 2
    with c._lock:
        assert list(c._data) == [_ts(1), _ts(2)]


def test_tilt_cache_lazy_grids_from_disk(frames_dir):
    grids, comp, gb, cb = _sizes()
    ts = _ts(0)
    disk_cache.put_tilt_grids(ts, grids, {"rev": 7, "Nj": 50, "Ni": 100}, composite=comp)
    c = ConusTiltCache(max_size=30, max_bytes=None)

    e = c.get(ts)                                  # 2D load: no display grids
    assert e["grids"] is None and e["meta"]["rev"] == 7
    assert (e["composite"] != comp).nnz == 0
    assert c.nbytes == cb

    full = c.get(ts, with_grids=True)              # attaches the grids
    assert set(full["grids"]) == {"00.50", "01.00"}
    assert (full["grids"]["00.50"] != grids["00.50"]).nnz == 0
    assert full["composite"] is e["composite"]     # same 2D data, not reloaded
    assert c.nbytes == gb + cb
    assert c.get(ts) is full                       # now served with grids


def test_tilt_cache_full_miss_with_grids(frames_dir):
    grids, comp, gb, cb = _sizes()
    ts = _ts(0)
    disk_cache.put_tilt_grids(ts, grids, {"rev": 1}, composite=comp)
    c = ConusTiltCache(max_size=30, max_bytes=None)
    e = c.get(ts, with_grids=True)
    assert set(e["grids"]) == {"00.50", "01.00"} and c.nbytes == gb + cb


def test_tilt_cache_frame_without_level_grids_is_not_served(frames_dir):
    _, comp, _, _ = _sizes()
    ts = _ts(0)
    disk_cache.put_tilt_grids(ts, {}, {"rev": 1}, composite=comp)
    c = ConusTiltCache()
    assert c.get(ts) is None and c.get(ts, with_grids=True) is None
    assert c.get(_ts(9)) is None


def test_tilt_cache_set_product_and_drop_account_bytes(frames_dir):
    grids, comp, gb, cb = _sizes()
    c = ConusTiltCache(max_size=30, max_bytes=None)
    c.put(_ts(0), dict(grids), {"rev": 0}, comp)
    p = _csr(123)
    c.set_product(_ts(0), "MESH", p, 5)
    assert c.nbytes == gb + cb + csr_nbytes(p)
    assert c.get(_ts(0))["product_revs"] == {"MESH": 5}
    c.set_product(_ts(0), "MESH", _csr(1), 6)        # replace: old product unaccounted
    assert c.nbytes == gb + cb + csr_nbytes(_csr(1))
    c.drop(_ts(0))
    assert c.nbytes == 0 and c.count() == 0


def test_tilt_cache_rebuild_keeps_products_and_reaccounts(frames_dir):
    grids, comp, gb, cb = _sizes()
    c = ConusTiltCache(max_size=30, max_bytes=None)
    c.put(_ts(0), dict(grids), {"rev": 0}, comp)
    p = _csr(10)
    c.set_product(_ts(0), "VIL", p, 3)
    small = _csr(5)
    c.put(_ts(0), {"00.50": small}, {"rev": 1}, small)
    e = c.get(_ts(0))
    assert e["products"]["VIL"] is p and e["meta"]["rev"] == 1
    assert c.nbytes == 2 * csr_nbytes(small) + csr_nbytes(p)
    c.clear()
    assert c.nbytes == 0


# ── Endpoints: tile-cache hits don't need the frame in memory ────────────────


def test_tile_hits_are_served_without_loading_the_frame(frames_dir, monkeypatch):
    from fastapi.testclient import TestClient

    from backend import main
    from backend.cache import tilt_cache
    from backend.tiles import composite_tile_cache, raw_tile_cache

    grids, comp, _, _ = _sizes()
    ts = _ts(0)
    disk_cache.put_tilt_grids(ts, grids, {"rev": 42}, composite=comp)

    def _no_frame(*a, **kw):
        raise AssertionError("frame loaded on a tile-cache hit")

    monkeypatch.setattr(tilt_cache, "get", _no_frame)
    composite_tile_cache.put((ts, "reflectivity", 42, 5, 1, 2), b"C" * 10)
    raw_tile_cache.put((ts, 42, 5, 1, 2), b"A" * 10)
    try:
        client = TestClient(main.app)
        assert client.get(f"/api/radar/composite-raw/{ts}/5/1/2.bin").content == b"C" * 10
        assert client.get(f"/api/radar/atlas-raw/{ts}/5/1/2.bin").content == b"A" * 10
        # Zoom is still validated first.
        assert client.get(f"/api/radar/composite-raw/{ts}/1/1/2.bin").status_code == 400
        # A different rev in the cache is not served: falls through to the frame.
        composite_tile_cache.put((ts, "reflectivity", 41, 5, 3, 3), b"old")
        with pytest.raises(AssertionError):
            client.get(f"/api/radar/composite-raw/{ts}/5/3/3.bin")
    finally:
        composite_tile_cache.clear()
        raw_tile_cache.clear()

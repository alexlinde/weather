"""3D level tiles: /api/radar/levels-raw, rendered from the frame's chunked volume."""

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import disk_cache, tiles, volume
from backend.cache import tilt_cache
from backend.tiles import LEVELS_3D, render_levels_raw

TS = "2026-12-08T22:48:42Z"
BAND = 256 * 256
# 250 × 330 cells: not a multiple of CHUNK, so edge chunks are padded.
META = {"north": 45.0, "south": 42.51, "west": -100.0, "east": -96.71,
        "Di": 0.01, "Dj": 0.01, "Nj": 250, "Ni": 330, "rev": 5}
# Tiles with echo from the synthetic grid; z3 and z5 reach past its edges.
INSIDE = [(3, 1, 2), (5, 7, 11), (7, 29, 46), (8, 58, 93)]


class _Bytes:
    """Stand-in codec: sample an already encoded grid as it is."""

    @staticmethod
    def encode(band):
        return np.nan_to_num(band).astype(np.uint8)


def _grid(seed: int) -> np.ndarray:
    """No coverage in the west, no echo in the middle, echo in the east."""
    rng = np.random.default_rng(seed)
    g = np.full((250, 330), -99.0, dtype=np.float32)
    g[:, :120] = -999.0
    g[:, 210:] = rng.uniform(-29, 70, (250, 120)).round(1)
    return g


def _expected(grid: np.ndarray, z: int, x: int, y: int) -> np.ndarray:
    enc = volume.encode_values(grid)
    enc[enc == volume.NO_COVERAGE] = 0
    sampler = tiles._TileSampler.build(META, z, x, y)
    return sampler.sample(sp.csr_matrix(enc.astype(np.float32)), _Bytes)


def _render(tmp_path, grids: dict, z: int, x: int, y: int) -> np.ndarray:
    path = tmp_path / "v.bin"
    volume.write_volume(path, {k: volume.encode_level(g) for k, g in grids.items()}, META)
    with volume.VolumeReader(path) as v:
        body = render_levels_raw(v, META, z, x, y)
    assert len(body) % BAND == 0
    return np.frombuffer(body, np.uint8).reshape(-1, 256, 256)


@pytest.mark.parametrize("z,x,y", INSIDE)
def test_bands_match_the_atlas_sampling_of_each_level(tmp_path, z, x, y):
    grids = {name: _grid(i) for i, name in enumerate(LEVELS_3D)}
    bands = _render(tmp_path, grids, z, x, y)
    assert len(bands) == len(LEVELS_3D)
    for band, name in zip(bands, LEVELS_3D):
        assert np.array_equal(band, _expected(grids[name], z, x, y)), name
    assert bands.max() >= 2 and not (bands == volume.NO_COVERAGE).any()


def test_a_tile_partly_outside_the_grid_is_blank_there(tmp_path):
    z, x, y = 7, 28, 46
    sampler = tiles._TileSampler.build(META, z, x, y)
    assert sampler.invalid_mask.any() and not sampler.invalid_mask.all()
    bands = _render(tmp_path, {"00.50": np.full((250, 330), 30.0, np.float32)}, z, x, y)
    assert np.array_equal(bands[0] != 0, ~sampler.invalid_mask)


def test_constant_and_varied_chunks_read_the_same(tmp_path):
    g = _grid(1)
    g[:100, :100] = 20.0     # constant echo chunk
    g[100:200, :100] = -99.0  # constant no echo
    path = tmp_path / "v.bin"
    volume.write_volume(path, {"00.50": volume.encode_level(g)}, META)
    rows = np.array([-1, 0, 5, 5, 99, 100, 249, 250])
    cols = np.array([-3, 0, 99, 120, 215, 329, 330])
    with volume.VolumeReader(path) as v:
        out = v.read_grid(rows, cols, [0, 0])
    want = np.full((rows.size, cols.size), volume.NO_COVERAGE, np.uint8)
    r, c = (rows >= 0) & (rows < 250), (cols >= 0) & (cols < 330)
    want[np.ix_(r, c)] = volume.encode_values(g)[np.ix_(rows[r], cols[c])]
    assert np.array_equal(out[0], want) and np.array_equal(out[1], want)


def test_bands_are_trimmed_above_the_highest_echo(tmp_path):
    quiet, blind = np.full((250, 330), -99.0, np.float32), np.full((250, 330), -999.0, np.float32)
    echo = np.full((250, 330), 10.0, np.float32)
    grids = dict.fromkeys(LEVELS_3D, quiet) | {"01.00": echo, "03.00": echo, "18.00": blind}
    bands = _render(tmp_path, grids, 5, 7, 11)
    assert len(bands) == LEVELS_3D.index("03.00") + 1  # up to 3 km; the empty bands below it stay
    assert [name for name, b in zip(LEVELS_3D, bands) if b.any()] == ["01.00", "03.00"]


@pytest.mark.parametrize("fill", [-99.0, -999.0])
def test_no_echo_and_no_coverage_render_as_nothing(tmp_path, fill):
    grids = dict.fromkeys(LEVELS_3D, np.full((250, 330), fill, np.float32))
    assert len(_render(tmp_path, grids, 5, 7, 11)) == 0


def test_a_tile_off_the_grid_is_empty(tmp_path):
    assert len(_render(tmp_path, {"00.50": _grid(1)}, 4, 0, 0)) == 0


def test_a_missing_level_uses_the_nearest_in_height(tmp_path):
    # Published: 1, 3, 7, 9 and 19 km.
    have = {"01.00": 10.0, "03.00": 20.0, "07.00": 30.0, "09.00": 40.0, "19.00": 50.0}
    grids = {k: np.full((250, 330), v, np.float32) for k, v in have.items()}
    bands = _render(tmp_path, grids, 7, 29, 46)
    got = [int(b.max()) // 2 - 30 for b in bands]
    assert dict(zip(LEVELS_3D, got)) == {
        "00.50": 10, "00.75": 10, "01.00": 10, "01.50": 10, "02.00": 10,  # 2 km: tie, the lower
        "02.50": 20, "03.00": 20, "03.50": 20, "04.00": 20, "04.50": 20, "05.00": 20,  # tie
        "06.00": 30, "07.00": 30, "08.00": 30,  # tie
        "09.00": 40, "10.00": 40, "11.00": 40, "13.00": 40,
        "15.00": 50, "18.00": 50,
    }


# ── Endpoint ─────────────────────────────────────────────────────────────────


@pytest.fixture()
def client(tmp_path, monkeypatch):
    from backend import main

    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    disk_cache.invalidate_ts_list_cache()
    tilt_cache.clear()
    tiles.raw_tile_cache.clear()
    yield TestClient(main.app)
    disk_cache.invalidate_ts_list_cache()
    tilt_cache.clear()
    tiles.raw_tile_cache.clear()


def _put(with_volume=True):
    comp = sp.csr_matrix(np.full((250, 330), 30.0, dtype=np.float32))
    meta = {**META, "timestamp": TS}
    vol = {"00.50": volume.encode_level(_grid(0))} if with_volume else None
    written = disk_cache.put_tilt_grids(TS, {"00.50": comp}, meta, composite=comp, volume=vol)
    return comp, written


def _url(z=5, x=7, y=11, ts=TS):
    return f"/api/radar/levels-raw/{ts}/{z}/{x}/{y}.bin?v=5"


def test_endpoint(client):
    _put()
    r = client.get(_url())
    assert r.status_code == 200
    k = int(r.headers["x-bands"])
    assert k == len(LEVELS_3D) and len(r.content) == k * BAND  # one level stands in for all
    assert r.headers["cache-control"] == "public, max-age=3600, immutable"
    assert np.array_equal(np.frombuffer(r.content[:BAND], np.uint8).reshape(256, 256),
                          _expected(_grid(0), 5, 7, 11))
    cors = client.get(_url(), headers={"Origin": "http://localhost:8081"})
    assert "X-Bands" in cors.headers["access-control-expose-headers"]


def test_empty_tile_has_an_empty_body_and_is_cached(client, monkeypatch):
    _put()
    r = client.get(_url(4, 0, 0))
    assert (r.status_code, r.content, r.headers["x-bands"]) == (200, b"", "0")
    assert tiles.raw_tile_cache.get((TS, "levels", 5, 4, 0, 0)) == b""

    def fail(*a):
        raise AssertionError("rendered again")

    monkeypatch.setattr(tiles, "render_levels_raw", fail)
    r = client.get(_url(4, 0, 0))
    assert (r.status_code, r.content) == (200, b"")


def test_endpoint_errors(client):
    _put(with_volume=False)
    assert client.get(_url()).status_code == 404                  # no volume
    assert client.get(_url(ts="2026-12-08T00:00:00Z")).status_code == 404
    assert client.get(_url(ts="..")).status_code == 404
    assert client.get(_url(z=9)).status_code == 400


def test_volume_pruned_between_lookup_and_open(client, tmp_path, monkeypatch):
    _put()
    monkeypatch.setattr(disk_cache, "volume_path", lambda ts: tmp_path / "gone.bin")
    assert client.get(_url()).status_code == 404


def test_atlas_loads_the_display_grids_of_a_frame_put_without_them(client):
    comp, meta = _put()
    tilt_cache.put(TS, None, meta, comp)
    assert tilt_cache.get(TS)["grids"] is None
    r = client.get(f"/api/radar/atlas-raw/{TS}/5/7/11.bin")
    assert r.status_code == 200
    assert r.content == tiles.render_atlas_raw({"00.50": comp}, META, 5, 7, 11)
    assert any(r.content)

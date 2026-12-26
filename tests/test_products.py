"""MRMS products: registry, codecs, alignment, pooling, sync state machine, endpoints.

No network: S3 listing/downloads and GRIB2 decodes are monkeypatched with
small synthetic grids.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import disk_cache, mrms, pipeline
from backend import products as P
from backend.cache import ConusTiltCache
from backend.tiles import (
    TileCache,
    composite_tile_cache,
    overview_cache,
    overview_from_codes,
    overview_from_composite,
    render_composite_raw,
    render_product_raw,
)

UTC = timezone.utc


def _dt(stamp: str) -> datetime:
    return datetime.strptime(stamp, "%Y%m%d-%H%M%S").replace(tzinfo=UTC)


def _pkey(product: P.Product, stamp: str) -> str:
    name = product.s3_product.split("/")[-1]
    return f"{product.s3_product}/{stamp[:8]}/MRMS_{name}_{stamp}.grib2.gz"


# ── Registry ─────────────────────────────────────────────────────────────────


def test_registry_ids_and_public_shape():
    ids = [p["id"] for p in P.public_registry()]
    assert ids == ["reflectivity", "mesh", "vil", "echotop18", "rotation60", "qpe1h", "preciptype"]
    for entry in P.public_registry():
        assert "s3_product" not in entry and "align" not in entry and "nodata_value" not in entry
        vals = [s["value"] for s in entry["ramp"]]
        assert vals == sorted(vals) and len(set(vals)) == len(vals)
        assert entry["interpolate"] in ("advect", "none")
    assert P.PRODUCTS["rotation60"].interpolate == "none"
    assert P.PRODUCTS["qpe1h"].interpolate == "none"
    assert P.PRODUCTS["rotation60"].resolution_deg == 0.005


KNOWN_CODES = {1, 3, 6, 7, 10, 91, 96}


def test_categorical_registry_entry():
    public = {p["id"]: p for p in P.public_registry()}
    assert [pid for pid, p in public.items() if p["categories"]] == ["preciptype"]
    assert public["mesh"]["categories"] is None
    entry = public["preciptype"]
    assert entry["interpolate"] == "none" and entry["ramp"] == entry["legend"] == []
    by_label = {c["label"]: c["codes"] for c in entry["categories"]}
    assert by_label == {"Rain": [1, 10, 91], "Convective rain": [6, 96], "Snow": [3], "Rain and hail": [7]}
    snow = next(c for c in entry["categories"] if c["label"] == "Snow")
    assert snow["b"] > snow["r"] and snow["b"] > snow["g"]


def test_preciptype_bytes_are_the_codes():
    p = P.PRODUCTS["preciptype"]
    assert {c for cat in p.categories for c in cat.codes} == KNOWN_CODES
    grid = np.array([[-3.0, 0.0, 1.0, 3.0, 6.0, 7.0, 10.0, 91.0, 96.0]], np.float32)
    p.mask_nodata(grid)
    expected = [0, 0, 1, 3, 6, 7, 10, 91, 96]
    assert p.codec.encode(grid)[0].tolist() == expected
    assert p.codec.encode(grid.astype(np.uint8))[0].tolist() == expected

def _js_round(x: float) -> int:
    return math.floor(x + 0.5)  # JavaScript Math.round


def _colors_ts_ramp() -> list[tuple[int, int, int, int]]:
    """Python port of createColorRampData() in apps/mobile/features/radar/colors.ts."""
    bands = [(5, 10, 64, 192, 64), (10, 15, 48, 160, 48), (15, 20, 0, 144, 0),
             (20, 25, 0, 120, 0), (25, 30, 255, 255, 0), (30, 35, 230, 180, 0),
             (35, 40, 255, 100, 0), (40, 45, 255, 0, 0), (45, 50, 200, 0, 0),
             (50, 55, 180, 0, 120), (55, 60, 150, 0, 200), (60, 65, 255, 255, 255),
             (65, 75, 200, 200, 255)]
    out = [(0, 0, 0, 0)] * 256
    for i in range(1, 256):
        dbz = i / 2.0 - 30.0
        if dbz < 5:
            continue
        r = g = b = 0
        matched = False
        for bi, (lo, hi, br, bg, bb) in enumerate(bands):
            if lo <= dbz < hi:
                t = (dbz - lo) / (hi - lo)
                if bi + 1 < len(bands):
                    _, _, nr, ng, nb = bands[bi + 1]
                    r, g, b = (_js_round(br + (nr - br) * t), _js_round(bg + (ng - bg) * t),
                               _js_round(bb + (nb - bb) * t))
                else:
                    r, g, b = br, bg, bb
                matched = True
                break
        if not matched and dbz >= 75:
            r, g, b = 200, 200, 255
        if r or g or b:
            a = min(255, max(100, _js_round(100 + (dbz - 10) * (155 / 50))))
            out[i] = (r, g, b, a)
    return out


def ramp_lut(product: P.Product) -> list[tuple[int, int, int, int]]:
    """The generic LUT the client builds from registry stops (the documented rule)."""
    stops = product.ramp
    out = [(0, 0, 0, 0)] * 256
    for i in range(1, 256):
        v = product.codec.offset + (i - 1) * product.codec.scale
        if v < stops[0].value:
            continue
        if v >= stops[-1].value:
            s = stops[-1]
            out[i] = (s.r, s.g, s.b, _js_round(s.a))
            continue
        for a, b in zip(stops, stops[1:]):
            if a.value <= v < b.value:
                t = (v - a.value) / (b.value - a.value)
                out[i] = tuple(_js_round(ca + (cb - ca) * t)
                               for ca, cb in ((a.r, b.r), (a.g, b.g), (a.b, b.b), (a.a, b.a)))
                break
    return out


def test_reflectivity_ramp_reproduces_colors_ts():
    assert ramp_lut(P.REFLECTIVITY) == _colors_ts_ramp()


def test_reflectivity_codec_decodes_like_the_shader():
    # Shader / colors.ts: dBZ = byte / 2 - 30.
    b = np.arange(1, 256)
    np.testing.assert_array_equal(P.REFLECTIVITY.codec.decode(b), b / 2 - 30)


# ── Codecs and sentinels ─────────────────────────────────────────────────────


@pytest.mark.parametrize("pid", ["mesh", "vil", "echotop18", "rotation60", "qpe1h"])
def test_codec_round_trip(pid):
    p = P.PRODUCTS[pid]
    c = p.codec
    top = c.offset + 254 * c.scale
    v = np.linspace(c.offset + c.scale, top, 997).astype(np.float32)
    b = c.encode(v)
    assert b.min() >= 1 and b.max() == 255
    np.testing.assert_allclose(c.decode(b), v, atol=c.scale / 2 + 1e-5)
    # Out-of-range values clip to 1/255; NaN and 0 are no data.
    assert c.encode(np.array([top * 10], np.float32))[0] == 255
    assert c.encode(np.array([np.nan, 0.0], np.float32)).tolist() == [0, 0]


@pytest.mark.parametrize(
    "pid, nodata, valid",
    [
        ("mesh", [-3.0, -1.0, -0.5], [0.1, 25.0, 60.0]),
        ("vil", [-3.0, -1.0, -0.01], [0.5, 30.0]),
        ("echotop18", [-3.0, -1.0], [0.5, 12.0]),
        ("rotation60", [-3.0, -1.0, 0.0, 0.49], [0.5, 4.0, 63.0]),
        ("qpe1h", [-3.0, -1.0], [0.25, 80.0]),
    ],
)
def test_sentinel_masking(pid, nodata, valid):
    p = P.PRODUCTS[pid]
    grid = np.array([nodata + valid + [np.nan]], dtype=np.float32)
    p.mask_nodata(grid)
    n = len(nodata)
    assert (grid[0, :n] == 0).all() and grid[0, -1] == 0
    np.testing.assert_array_equal(grid[0, n:-1], np.array(valid, np.float32))
    enc = p.codec.encode(grid)
    assert (enc[0, :n] == 0).all() and (enc[0, n:-1] >= 1).all()


def test_products_do_not_use_reflectivity_sentinel_threshold():
    # mask_sentinel_values (< -30) would leave -3/-1 in place.
    g = np.array([[-3.0, -1.0]], np.float32)
    assert not np.isnan(mrms.mask_sentinel_values(g.copy())).any()
    assert (P.PRODUCTS["mesh"].mask_nodata(g.copy()) == 0).all()


# ── Stamp alignment ──────────────────────────────────────────────────────────


def _cands(*offsets_s: float, base="20261209-175239"):
    b = _dt(base)
    return [(b + timedelta(seconds=o), f"k{o:+g}") for o in offsets_s]


def test_exact_alignment_within_15s():
    f = _dt("20261209-175239")
    assert P.match_key(f, _cands(0, 120), "exact") == "k+0"
    assert P.match_key(f, _cands(12, -118), "exact") == "k+12"
    assert P.match_key(f, _cands(-15), "exact") == "k-15"
    assert P.match_key(f, _cands(16, -16), "exact") is None
    assert P.match_key(f, _cands(-10, 4), "exact") == "k+4"  # closest wins


def test_nearest_alignment_within_60s():
    f = _dt("20261209-175239")
    assert P.match_key(f, _cands(-39, 81), "nearest") == "k-39"
    assert P.match_key(f, _cands(-60), "nearest") == "k-60"
    assert P.match_key(f, _cands(-61, 61), "nearest") is None
    assert P.match_key(f, _cands(-30, 30), "nearest") == "k-30"  # tie → earlier
    assert P.match_key(f, [], "nearest") is None


# ── 2×2 max-pool onto the reflectivity grid ──────────────────────────────────

REFL_MD = {"north": 54.995, "west": -129.995, "Dj": 0.01, "Di": 0.01, "Nj": 4, "Ni": 6}
ROT_MD = {"north": 54.9975, "west": -129.9975, "Dj": 0.005, "Di": 0.005, "Nj": 8, "Ni": 12}


def test_pool_alignment_pairs_fine_cells_onto_coarse():
    fine = np.zeros((8, 12), np.float32)
    fine[0, 0] = 5.0     # NW-most fine cell → coarse (0, 0)
    fine[1, 1] = 7.0     # same coarse cell; max wins
    fine[2, 3] = 9.0     # rows 2-3 / cols 2-3 → coarse (1, 1)
    fine[7, 11] = 3.0    # SE corner → coarse (3, 5)
    out = P.pool_to_grid(fine, ROT_MD, REFL_MD)
    assert out.shape == (4, 6)
    assert out[0, 0] == 7.0 and out[1, 1] == 9.0 and out[3, 5] == 3.0
    assert np.count_nonzero(out) == 3
    # Coarse cell centre == centre of its 2×2 fine block (lat and lon).
    for i in range(4):
        fine_centre = (ROT_MD["north"] - 2 * i * 0.005 + ROT_MD["north"] - (2 * i + 1) * 0.005) / 2
        assert fine_centre == pytest.approx(REFL_MD["north"] - i * 0.01)
    for j in range(6):
        fine_centre = (ROT_MD["west"] + 2 * j * 0.005 + ROT_MD["west"] + (2 * j + 1) * 0.005) / 2
        assert fine_centre == pytest.approx(REFL_MD["west"] + j * 0.01)


def test_pool_real_conus_geometry():
    rot = {"north": 54.9975, "west": -129.9975, "Dj": 0.005, "Di": 0.005}
    refl = {"north": 54.995, "west": -129.995, "Dj": 0.01, "Di": 0.01, "Nj": 3, "Ni": 3}
    out = P.pool_to_grid(np.ones((6, 6), np.float32), rot, refl)
    assert out.shape == (3, 3)


def test_pool_rejects_misaligned_grid():
    shifted = {**ROT_MD, "north": 54.995}  # off by one fine cell
    with pytest.raises(ValueError):
        P.pool_to_grid(np.zeros((8, 12), np.float32), shifted, REFL_MD)
    with pytest.raises(ValueError):
        P.pool_to_grid(np.zeros((8, 10), np.float32), ROT_MD, REFL_MD)


# ── decide_product_action ────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "state, cand, age, expected",
    [
        (None, None, 60, "wait"),
        (None, None, 241, "fail"),
        ({"key": None, "rev": 0, "failed": []}, None, 9999, "skip"),   # given up: no loop
        (None, "A", 30, "fetch"),
        ({"key": "A", "rev": 1}, "A", 300, "skip"),
        ({"key": "A", "rev": 1}, "B", 300, "fetch"),                   # better key → refetch
        ({"key": "A", "rev": 1, "failed": ["B"]}, "B", 300, "skip"),   # undecodable: no loop
        ({"key": None, "rev": 0, "failed": []}, "A", 9999, "fetch"),   # late key after giving up
        ({"key": "A", "rev": 1}, None, 300, "skip"),
    ],
)
def test_decide_product_action(state, cand, age, expected):
    assert pipeline.decide_product_action(state, cand, age) == expected


# ── sync_products end to end (fake S3 + decoder) ─────────────────────────────

SMALL_MD = {"north": 54.95, "south": 20.05, "west": -129.95, "east": -60.05,
            "Di": 0.1, "Dj": 0.1, "Ni": 700, "Nj": 350}


@pytest.fixture()
def frames_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    disk_cache.invalidate_ts_list_cache()
    cache = ConusTiltCache(max_size=10)
    monkeypatch.setattr(pipeline, "tilt_cache", cache)
    composite_tile_cache.clear()
    overview_cache.clear()
    yield cache
    disk_cache.invalidate_ts_list_cache()
    composite_tile_cache.clear()
    overview_cache.clear()


def _publish_frame(stamp: str) -> str:
    ts = pipeline._iso_from_stamp(stamp)
    comp = sp.csr_matrix(np.full((350, 700), 30.0, np.float32))
    meta = {**SMALL_MD, "rev": 100}
    disk_cache.put_tilt_grids(ts, {"00.50": comp}, meta, composite=comp)
    return ts


class FakeS3:
    """Product keys per S3 product, and what each key decodes to."""

    def __init__(self):
        self.keys: dict[str, list[str]] = {}
        self.values: dict[str, float | None] = {}   # None → decode failure
        self.decoded: list[str] = []

    def add(self, product: P.Product, stamp: str, value: float | None = 10.0) -> str:
        k = _pkey(product, stamp)
        self.keys.setdefault(product.s3_product, []).append(k)
        self.values[k] = value
        return k

    def install(self, monkeypatch):
        monkeypatch.setattr(pipeline, "list_keys_since", lambda prod, since: list(self.keys.get(prod, [])))

        def fake_decode(product, key, frame_meta, offline=False):
            self.decoded.append(key)
            v = self.values.get(key)
            if v is None:
                return None
            g = np.zeros((350, 700), np.float32)
            g[100:110, 200:210] = v
            return sp.csr_matrix(g)

        monkeypatch.setattr(pipeline, "_decode_product", fake_decode)


def _recent_stamp(age_s: float) -> str:
    return (datetime.now(UTC) - timedelta(seconds=age_s)).strftime("%Y%m%d-%H%M%S")


def test_sync_attaches_products_and_timestamps_list_revs(frames_dir, monkeypatch):
    stamp = _recent_stamp(100)
    ts = _publish_frame(stamp)
    s3 = FakeS3()
    s3.add(P.PRODUCTS["mesh"], stamp)                                  # exact
    rot_stamp = (_dt(stamp) - timedelta(seconds=38)).strftime("%Y%m%d-%H%M%S")
    s3.add(P.PRODUCTS["rotation60"], rot_stamp)                        # nearest
    s3.install(monkeypatch)

    assert pipeline.sync_products(3600) == 2
    meta = disk_cache.get_meta(ts)
    assert set(meta["products"]) == {"mesh", "rotation60"}
    assert meta["products"]["mesh"]["key"] == _pkey(P.PRODUCTS["mesh"], stamp)
    [entry] = disk_cache.list_tilt_grid_timestamps()
    assert set(entry["products"]) == {"mesh", "rotation60"}
    assert all(r > 0 for r in entry["products"].values())
    grids, revs = disk_cache.get_products(ts)
    assert set(grids) == {"mesh", "rotation60"} and revs == entry["products"]

    # Young frame: others are still waiting (not failed); a second pass is a no-op.
    assert pipeline.sync_products(3600) == 0
    assert set(disk_cache.get_meta(ts)["products"]) == {"mesh", "rotation60"}


def test_missing_product_fails_after_timeout_and_never_loops(frames_dir, monkeypatch):
    stamp = _recent_stamp(300)
    ts = _publish_frame(stamp)
    s3 = FakeS3()
    bad = s3.add(P.PRODUCTS["vil"], stamp, value=None)   # listed but undecodable
    s3.install(monkeypatch)

    assert pipeline.sync_products(3600) == 0
    st = disk_cache.get_meta(ts)["products"]
    assert st["mesh"] == {"key": None, "rev": 0, "failed": []}   # never appeared
    assert st["vil"]["failed"] == [bad] and st["vil"]["key"] is None
    assert disk_cache.list_tilt_grid_timestamps()[0]["products"] == {}

    s3.decoded.clear()
    assert pipeline.sync_products(3600) == 0
    assert s3.decoded == []   # nothing retried


def test_young_frame_retries_failed_decode(frames_dir, monkeypatch):
    stamp = _recent_stamp(60)
    ts = _publish_frame(stamp)
    s3 = FakeS3()
    k = s3.add(P.PRODUCTS["vil"], stamp, value=None)
    s3.install(monkeypatch)
    pipeline.sync_products(3600)
    assert "vil" not in (disk_cache.get_meta(ts).get("products") or {})
    s3.values[k] = 5.0  # NOAA finished writing it
    assert pipeline.sync_products(3600) == 1


def test_refetch_bumps_only_that_product_and_drops_its_caches(frames_dir, monkeypatch):
    stamp = _recent_stamp(100)
    ts = _publish_frame(stamp)
    s3 = FakeS3()
    off = (_dt(stamp) + timedelta(seconds=12)).strftime("%Y%m%d-%H%M%S")
    s3.add(P.PRODUCTS["mesh"], off, value=10.0)           # first only a ±12 s key
    s3.add(P.PRODUCTS["vil"], stamp, value=20.0)
    s3.install(monkeypatch)
    pipeline.sync_products(3600)
    frames_dir.get(ts)  # load into memory
    revs0 = dict(disk_cache.list_tilt_grid_timestamps()[0]["products"])

    for pid in ("mesh", "vil", "reflectivity"):
        composite_tile_cache.put((ts, pid, 1, 4, 3, 6), b"x")
        overview_cache.put((ts, pid, 1, 8), b"x")

    exact = s3.add(P.PRODUCTS["mesh"], stamp, value=40.0)  # exact-stamp key lands later
    assert pipeline.sync_products(3600) == 1
    revs1 = disk_cache.list_tilt_grid_timestamps()[0]["products"]
    assert revs1["mesh"] > revs0["mesh"] and revs1["vil"] == revs0["vil"]
    assert disk_cache.get_meta(ts)["products"]["mesh"]["key"] == exact

    assert composite_tile_cache.get((ts, "mesh", 1, 4, 3, 6)) is None
    assert overview_cache.get((ts, "mesh", 1, 8)) is None
    assert composite_tile_cache.get((ts, "vil", 1, 4, 3, 6)) == b"x"
    assert composite_tile_cache.get((ts, "reflectivity", 1, 4, 3, 6)) == b"x"
    assert overview_cache.get((ts, "vil", 1, 8)) == b"x"

    entry = frames_dir.get(ts)
    assert entry["product_revs"]["mesh"] == revs1["mesh"]
    assert entry["products"]["mesh"].max() == pytest.approx(40.0)


def test_frame_rebuild_keeps_products(frames_dir, monkeypatch):
    stamp = _recent_stamp(100)
    ts = _publish_frame(stamp)
    s3 = FakeS3()
    s3.add(P.PRODUCTS["mesh"], stamp)
    s3.install(monkeypatch)
    pipeline.sync_products(3600)
    rev = disk_cache.get_meta(ts)["products"]["mesh"]["rev"]

    # Rebuild: a fresh meta without products is written for the frame.
    comp = sp.csr_matrix(np.full((350, 700), 40.0, np.float32))
    written = disk_cache.put_tilt_grids(ts, {"00.50": comp}, {**SMALL_MD, "rev": 200}, composite=comp)
    assert written["products"]["mesh"]["rev"] == rev
    assert disk_cache.list_tilt_grid_timestamps()[0]["products"] == {"mesh": rev}

    # In memory too, whether or not the frame was cached before the rebuild.
    frames_dir.put(ts, {"00.50": comp}, written, comp)
    assert frames_dir.get(ts)["product_revs"] == {"mesh": rev}
    frames_dir.put(ts, {"00.50": comp}, written, comp)  # replace existing entry
    assert "mesh" in frames_dir.get(ts)["products"]


def test_offline_sync_uses_raw_cache_only(frames_dir, monkeypatch):
    stamp = _recent_stamp(100)
    ts = _publish_frame(stamp)
    key = _pkey(P.PRODUCTS["mesh"], stamp)
    disk_cache.put(key, b"gz")
    assert disk_cache.list_raw_product_keys("CONUS/MESH_00.50") == [key]
    assert (disk_cache.RAW_DIR / "MESH_00.50").is_dir()  # not mixed into the 00.50 level dir

    def no_s3(*a, **k):
        raise AssertionError("listed S3 offline")

    monkeypatch.setattr(pipeline, "list_keys_since", no_s3)
    seen = []

    def fake_decode(product, k, meta, offline=False):
        seen.append((k, offline))
        return sp.csr_matrix(np.ones((350, 700), np.float32))

    monkeypatch.setattr(pipeline, "_decode_product", fake_decode)
    assert pipeline.sync_products(10 ** 8, offline=True) == 1
    assert seen == [(key, True)]
    assert disk_cache.get_meta(ts)["products"]["mesh"]["key"] == key


def test_decode_product_pools_rotation_and_holds_all_slots(monkeypatch):
    held = []
    rot = P.PRODUCTS["rotation60"]
    fine = np.zeros((8, 12), np.float32)
    fine[0, 1] = 12.0
    fine[5, 5] = 0.3    # below 0.5 → no data
    fine[6, 7] = -3.0

    def fake_grib(raw):
        # All decode slots are held while the 0.005° grid is decoded.
        held.append(pipeline._decode_sem._value)
        return dict(ROT_MD), fine.copy()

    monkeypatch.setattr(pipeline, "fetch_raw", lambda k, allow_download=True: b"x")
    monkeypatch.setattr(pipeline.gzip, "decompress", lambda b: b)
    monkeypatch.setattr(pipeline, "decode_grib2", fake_grib)
    out = pipeline._decode_product(rot, "k", REFL_MD)
    assert held == [0]
    assert pipeline._decode_sem._value == pipeline.DECODE_CONCURRENCY
    assert out.shape == (4, 6) and out.nnz == 1 and out[0, 0] == 12.0

    # A 1 km product on a different grid is rejected.
    monkeypatch.setattr(pipeline, "decode_grib2", lambda raw: (dict(ROT_MD), fine.copy()))
    assert pipeline._decode_product(P.PRODUCTS["mesh"], "k", REFL_MD) is None


def test_decode_product_stores_codes_as_bytes(monkeypatch):
    raw = np.array([[-3, 0, 1, 3, 6, 7], [10, 91, 96, 0, -3, 1], [0] * 6, [3] * 6], np.float32)
    monkeypatch.setattr(pipeline, "fetch_raw", lambda k, allow_download=True: b"x")
    monkeypatch.setattr(pipeline.gzip, "decompress", lambda b: b)
    monkeypatch.setattr(pipeline, "decode_grib2", lambda b: (dict(REFL_MD), raw.copy()))
    out = pipeline._decode_product(P.PRODUCTS["preciptype"], "k", REFL_MD)
    assert out.dtype == np.uint8
    np.testing.assert_array_equal(out.toarray(), np.maximum(raw, 0))
    assert pipeline._decode_product(P.PRODUCTS["vil"], "k", REFL_MD).dtype == np.float32


# ── Empty-body retry ─────────────────────────────────────────────────────────


def test_fetch_raw_retries_empty_body_and_never_caches_it(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    monkeypatch.setattr(mrms.time, "sleep", lambda s: None)
    bodies = [b"", b"", b"data"]

    class Body:
        def __init__(self, b):
            self.b = b

        def read(self):
            return self.b

    class Client:
        class exceptions:
            NoSuchKey = KeyError

        def get_object(self, Bucket, Key):
            return {"Body": Body(bodies.pop(0))}

    monkeypatch.setattr(mrms, "_s3_client", lambda: Client())
    key = "CONUS/MESH_00.50/20261209/MRMS_MESH_00.50_20261209-175239.grib2.gz"
    assert mrms.fetch_raw(key) == b"data" and bodies == []
    assert disk_cache.get(key) == b"data"

    key2 = key.replace("175239", "175439")
    bodies[:] = [b"", b"", b""]
    with pytest.raises(mrms.S3KeyNotFound):
        mrms.fetch_raw(key2)
    assert disk_cache.get(key2) is None

    disk_cache.put(key2, b"")       # an empty cached file is treated as a miss
    bodies[:] = [b"ok"]
    assert mrms.fetch_raw(key2) == b"ok"


def test_concurrent_puts_of_one_raw_file(tmp_path, monkeypatch):
    # The nowcast and the preciptype layer download the same PrecipFlag file, often at once.
    from concurrent.futures import ThreadPoolExecutor

    monkeypatch.setattr(disk_cache, "RAW_DIR", tmp_path / "raw")
    key = _pkey(P.PRODUCTS["preciptype"], "20261225-120000")
    body = b"x" * 200_000
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda _: disk_cache.put(key, body), range(64)))
    assert disk_cache.get(key) == body
    assert len(list((tmp_path / "raw").rglob("*.*"))) == 2  # the product folder and the file: no temp left


# ── Tiles and endpoints ──────────────────────────────────────────────────────


def test_reflectivity_render_equals_product_render():
    g = sp.csr_matrix(np.full((350, 700), 33.3, np.float32))
    meta = {**SMALL_MD}
    assert render_composite_raw(g, meta, 4, 3, 6) == render_product_raw(g, meta, P.REFLECTIVITY.codec, 4, 3, 6)


def test_tile_cache_drop_product():
    c = TileCache(10)
    c.put(("A", "mesh", 1, 4, 1, 1), b"1")
    c.put(("A", "vil", 1, 4, 1, 1), b"2")
    c.put(("B", "mesh", 1, 4, 1, 1), b"3")
    assert c.drop("A", "mesh") == 1 and len(c) == 2


def _client(monkeypatch, entry):
    from backend import main
    from backend.cache import tilt_cache

    monkeypatch.setattr(tilt_cache, "get", lambda ts, **kw: entry)
    return TestClient(main.app)


def _entry_with_products():
    meta = {**SMALL_MD, "rev": 5}
    comp = sp.csr_matrix(np.full((350, 700), 30.0, np.float32))
    mesh = np.zeros((350, 700), np.float32)
    mesh[100:150, 200:300] = 30.0  # mm
    return {"grids": {}, "meta": meta, "composite": comp,
            "products": {"mesh": sp.csr_matrix(mesh)}, "product_revs": {"mesh": 77}}


def test_products_endpoint(monkeypatch):
    c = _client(monkeypatch, _entry_with_products())
    r = c.get("/api/radar/products")
    assert r.status_code == 200
    prods = r.json()["products"]
    assert [p["id"] for p in prods][0] == "reflectivity"
    mesh = next(p for p in prods if p["id"] == "mesh")
    assert mesh["codec"] == {"offset": 0.0, "scale": 0.3}
    assert mesh["display_units"] == "in" and mesh["ramp"][0]["value"] == 0.4
    assert "s3_product" not in mesh


def test_product_raw_endpoint(monkeypatch):
    c = _client(monkeypatch, _entry_with_products())
    r = c.get("/api/radar/product-raw/mesh/t/4/3/5.bin?v=77")
    assert r.status_code == 200 and len(r.content) == 256 * 256
    assert r.headers["cache-control"] == "public, max-age=3600, immutable"
    assert r.headers["content-type"] == "application/octet-stream"
    vals = set(np.frombuffer(r.content, np.uint8).tolist())
    assert vals <= {0, 101} and 101 in vals   # 30 mm → round(30 / 0.3) + 1
    # reflectivity via product-raw == composite-raw
    a = c.get("/api/radar/product-raw/reflectivity/t/4/3/6.bin").content
    assert a == c.get("/api/radar/composite-raw/t/4/3/6.bin").content
    # 404s: unknown product, product not attached to this frame; 400 bad zoom
    assert c.get("/api/radar/product-raw/nope/t/4/3/5.bin").status_code == 404
    assert c.get("/api/radar/product-raw/vil/t/4/3/5.bin").status_code == 404
    assert c.get("/api/radar/product-raw/mesh/t/2/0/0.bin").status_code == 400


def test_product_raw_404_for_unknown_frame(monkeypatch):
    c = _client(monkeypatch, None)
    assert c.get("/api/radar/product-raw/mesh/t/4/3/5.bin").status_code == 404


def test_overview_per_product(monkeypatch):
    entry = _entry_with_products()
    c = _client(monkeypatch, entry)
    r = c.get("/api/radar/overview-raw/t.bin?factor=8&product=mesh")
    assert r.status_code == 200
    w, h = int(r.headers["x-width"]), int(r.headers["x-height"])
    img = np.frombuffer(r.content, np.uint8).reshape(h, w)
    np.testing.assert_array_equal(img, overview_from_composite(entry["products"]["mesh"], 8, P.MESH.codec))
    assert img.max() == 101
    default = c.get("/api/radar/overview-raw/t.bin?factor=8").content
    assert default == overview_from_composite(entry["composite"], 8).tobytes()
    assert c.get("/api/radar/overview-raw/t.bin?product=vil").status_code == 404
    assert c.get("/api/radar/overview-raw/t.bin?product=nope").status_code == 404


def test_categorical_product_endpoints_return_only_codes(monkeypatch):
    entry = _entry_with_products()
    rng = np.random.default_rng(3)
    codes = rng.choice([0, *sorted(KNOWN_CODES)], size=(350, 700)).astype(np.uint8)
    entry["products"] = {"preciptype": sp.csr_matrix(codes)}
    entry["product_revs"] = {"preciptype": 9}
    c = _client(monkeypatch, entry)
    tile = np.frombuffer(c.get("/api/radar/product-raw/preciptype/t/4/3/6.bin").content, np.uint8)
    assert set(tile.tolist()) == {0} | KNOWN_CODES
    r = c.get("/api/radar/overview-raw/t.bin?factor=4&product=preciptype")
    np.testing.assert_array_equal(
        np.frombuffer(r.content, np.uint8).reshape(int(r.headers["x-height"]), -1),
        overview_from_codes(entry["products"]["preciptype"], 4, P.PRECIPTYPE.codec, P.PRECIPTYPE.categories),
    )
    prods = c.get("/api/radar/products").json()["products"]
    assert prods[-1]["categories"][2] == {"codes": [3], "label": "Snow", "r": 56, "g": 114, "b": 250}
    assert prods[0]["categories"] is None


def test_timestamps_include_products(frames_dir, monkeypatch):
    from backend import main

    stamp = _recent_stamp(100)
    ts = _publish_frame(stamp)
    disk_cache.put_product(ts, "vil", sp.csr_matrix(np.ones((2, 2), np.float32)), "k", 1234)
    r = TestClient(main.app).get("/api/radar/timestamps")
    assert r.status_code == 200
    assert r.json()["timestamps"][0]["products"] == {"vil": 1234}

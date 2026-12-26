"""What a slice shows (X-Facts): one hand-made sheet per rule, with its negative and its no-coverage variant."""

import json

import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from backend import disk_cache, freezing, main, terrain, volume
from backend.ai import facts_slice as F
from backend.pipeline import ALL_LEVELS
from backend.volume import NO_COVERAGE, NO_ECHO

H = np.array([round(float(x) * 1000) for x in ALL_LEVELS])
N, KM = 81, 40.0  # columns 0.5 km apart


def sheet() -> np.ndarray:
    return np.full((H.size, N), NO_ECHO, np.uint8)


def paint(s: np.ndarray, dbz: float | None, low: int, high: int, a: int, b: int) -> np.ndarray:
    """Echo of *dbz* (None: no coverage) from *low* to *high* metres in columns a..b-1."""
    s[np.ix_((H >= low) & (H <= high), np.arange(a, b))] = NO_COVERAGE if dbz is None else round((dbz + 30) * 2)
    return s


def facts(s: np.ndarray, ground=0.0, freezing_m=None, km=KM) -> dict:
    n = s.shape[1]
    fz = None if freezing_m is None else np.full(n, float(freezing_m))
    return F.measure(s, H, np.broadcast_to(np.asarray(ground, float), n), km, fz)[0]


def flag(name: str, *args, **kw):
    return facts(*args, **kw)["flags"][name]


# ── Numbers ──────────────────────────────────────────────────────────────────


def test_nothing_on_the_line():
    f = facts(sheet())
    assert f == {
        "v": 1, "max_dbz": None, "max_height_m": None, "max_agl_m": None, "max_dist_km": None,
        "top18_m": None, "top30_m": None, "top50_m": None, "echo_fraction": 0.0,
        "beam_min_agl_m": 500, "beam_median_agl_m": 500, "beam_max_agl_m": 500, "blind_fraction": 0.0,
        "freezing_m": None,
        "flags": {"overhang": False, "bright_band": None, "aloft_only": False, "terrain_return_suspect": False},
    }


def test_a_shower():
    s = paint(sheet(), 20, 500, 4000, 30, 50)
    paint(s, 52, 750, 1500, 40, 42)
    paint(s, 4, 500, 2000, 60, 70)  # under ECHO_DBZ: not counted
    f = facts(s, ground=100, freezing_m=2015)
    assert (f["max_dbz"], f["max_height_m"], f["max_agl_m"], f["max_dist_km"]) == (52.0, 750, 650, 20.0)
    assert (f["top18_m"], f["top30_m"], f["top50_m"], f["freezing_m"]) == (4000, 1500, 1500, 2015)
    assert f["echo_fraction"] == round(20 / N, 2)
    assert json.loads(json.dumps(f, allow_nan=False)) == f


def test_a_top_is_followed_up_from_below_over_one_missing_level():
    s = paint(sheet(), 30, 500, 5000, 30, 40)
    paint(s, 5, 2500, 2500, 30, 40)     # one level
    assert facts(s)["top18_m"] == 5000
    paint(s, None, 2750, 2750, 30, 40)  # two in a row
    assert facts(s)["top18_m"] == 2250
    assert facts(paint(sheet(), 30, 7000, 8000, 30, 40))["top18_m"] == 8000  # echo that starts aloft


def test_no_coverage_is_not_no_echo():
    s = paint(sheet(), None, 0, 19000, 0, 20)
    paint(s, None, 0, 2500, 20, 60)
    f = facts(s, ground=1800)
    assert f["blind_fraction"] == round(20 / N, 2)
    assert (f["beam_min_agl_m"], f["beam_median_agl_m"], f["beam_max_agl_m"]) == (0, 950, 950)
    f = facts(paint(sheet(), None, 0, 19000, 0, N))
    assert f["blind_fraction"] == 1.0 and f["beam_min_agl_m"] is None and f["max_dbz"] is None


def test_cells_below_the_ground_do_not_count():
    s = paint(sheet(), 60, 500, 1500, 30, 50)
    paint(s, 25, 2000, 3000, 30, 50)
    f = facts(s, ground=1700)
    assert (f["max_dbz"], f["max_height_m"], f["max_agl_m"]) == (25.0, 2000, 300)
    assert f["beam_median_agl_m"] == 0  # covered on both sides of the surface
    assert facts(paint(s, None, 0, 1500, 0, N), ground=1700)["beam_median_agl_m"] == 50


def test_speckle_is_dropped_but_a_weak_storm_top_is_not():
    assert facts(paint(sheet(), 8, 17000, 19000, 10, 13))["max_dbz"] is None
    s = paint(sheet(), 40, 500, 15000, 30, 50)
    paint(s, 8, 16000, 17000, 30, 50)
    paint(s, 8, 18000, 19000, 5, 8)
    cells = F.clean(s, H, np.zeros(N))
    assert (cells[H == 17000, 30:50] > 1).all() and (cells[:, 5:8] == NO_ECHO).all()


# ── Features ─────────────────────────────────────────────────────────────────


def _overhang(km_columns=10, below=10.0):
    s = paint(sheet(), 45, 500, 9000, 30, 40)
    paint(s, 45, 5000, 9000, 40, 40 + km_columns)
    return paint(s, below, 500, 4500, 40, 40 + km_columns)


def test_overhang():
    assert flag("overhang", _overhang()) is True
    assert flag("overhang", _overhang(km_columns=5)) is False        # 2.5 km
    assert flag("overhang", _overhang(below=25)) is False            # rain below it
    assert flag("overhang", paint(sheet(), 38, 5000, 9000, 30, 60)) is False
    # Weak echo within 1.5 km below only: heights count, not levels.
    assert flag("overhang", paint(paint(sheet(), 45, 5000, 9000, 40, 60), 25, 500, 3500, 40, 60)) is False


def test_overhang_needs_covered_cells_below():
    assert flag("overhang", paint(_overhang(), None, 0, 4500, 40, 50)) is None   # nothing seen below
    assert flag("overhang", paint(_overhang(), None, 1500, 4000, 40, 50)) is None  # a hole in between
    assert flag("overhang", paint(_overhang(), None, 0, 1000, 40, 50)) is True   # seen from 1.25 km up
    assert flag("overhang", _overhang()[:, 41:46], km=2.0) is None               # line too short to tell


def _bright_band(peak=36.0, a=10, b=70):
    s = paint(sheet(), 27, 500, 2000, a, b)
    paint(s, peak, 2250, 2750, a, b)
    paint(s, 24, 3000, 5000, a, b)
    return s


def test_bright_band():
    assert flag("bright_band", _bright_band(), freezing_m=2800) is True
    assert flag("bright_band", _bright_band(), freezing_m=4000) is False       # not at the freezing level
    assert flag("bright_band", _bright_band(peak=29), freezing_m=2800) is False
    assert flag("bright_band", _bright_band(b=20), freezing_m=2800) is False   # 5 of 10 km
    convective = paint(_bright_band(), 40, 4000, 7000, 10, 70)
    assert flag("bright_band", convective, freezing_m=2800) is False
    thin = paint(sheet(), 36, 2250, 2750, 10, 70)                              # nothing falls from or through it
    assert flag("bright_band", thin, freezing_m=2800) is False


def test_bright_band_unknown():
    assert flag("bright_band", _bright_band()) is None                          # no freezing level
    assert flag("bright_band", paint(_bright_band(), None, 0, 2000, 0, N), freezing_m=2800) is None
    assert flag("bright_band", _bright_band()[:, 10:25], freezing_m=2800, km=7.0) is None
    # Freezing level below the ground: it can't have one, however much is hidden.
    snow = paint(paint(sheet(), 25, 2500, 4000, 10, 70), None, 0, 2250, 0, N)
    assert flag("bright_band", snow, ground=1800, freezing_m=600) is False


def test_aloft_only():
    aloft = paint(sheet(), 25, 3000, 6000, 20, 60)
    assert flag("aloft_only", aloft) is True
    assert flag("aloft_only", paint(aloft.copy(), 6, 500, 2750, 20, 60)) is False      # reaches the lowest level
    assert flag("aloft_only", paint(aloft.copy(), 25, 500, 2750, 20, 40)) is False     # half of it does
    # The lowest covered level is 1.5 km up: what happens below isn't known.
    assert flag("aloft_only", paint(aloft.copy(), None, 0, 1250, 0, N)) is None
    # No coverage is not dry air: echo down to the lowest covered level is not aloft.
    assert flag("aloft_only", paint(paint(sheet(), 25, 1000, 6000, 20, 60), None, 0, 750, 0, N)) is False


def _summit_return(high=4000):
    """Like Mt. Baker on 2026-12-26: 48 dBZ on two levels above ground no radar sees."""
    s = paint(sheet(), None, 0, 3000, 35, 48)
    return paint(s, 48, 3500, high, 39, 43)


GROUND = np.interp(np.arange(N), [0, 41, 80], [800, 2700, 800])


def test_terrain_return():
    f = facts(_summit_return(), ground=GROUND, freezing_m=1000)
    assert f["flags"] == {"overhang": False, "bright_band": False, "aloft_only": False, "terrain_return_suspect": True}
    assert f["max_dbz"] == 48.0  # still reported
    assert flag("terrain_return_suspect", paint(sheet(), 45.5, 500, 500, 40, 42)) is True  # clutter near the ground
    # Weak echo nearby doesn't save it.
    assert flag("terrain_return_suspect", paint(_summit_return(), 12, 2000, 5000, 45, 60), ground=GROUND) is True


def test_real_echo_is_not_a_terrain_return():
    assert flag("terrain_return_suspect", _summit_return(high=4500), ground=GROUND) is False   # three levels
    assert flag("terrain_return_suspect", paint(sheet(), 30, 500, 750, 20, 60)) is False       # wide shallow snow
    assert flag("terrain_return_suspect", paint(sheet(), 45, 5000, 5500, 40, 43)) is False     # high, all covered around
    beside = paint(_summit_return(), 35, 1500, 5000, 45, 60)
    assert flag("terrain_return_suspect", beside, ground=GROUND) is False                      # a storm next to it
    # It concerns the strongest echo only.
    stronger = paint(_summit_return(), 55, 500, 9000, 5, 15)
    assert flag("terrain_return_suspect", stronger, ground=GROUND) is False


def test_terrain_return_cut_by_the_end_of_the_line():
    assert flag("terrain_return_suspect", paint(sheet(), 45, 500, 500, 0, 2)) is None


# ── The header ───────────────────────────────────────────────────────────────

TS = "2026-12-08T22:48:42Z"
META = {"north": 45.0, "south": 42.51, "west": -100.0, "east": -96.71, "Di": 0.01, "Dj": 0.01, "rev": 5}
URL = f"/api/radar/cross-section/{TS}.bin?lat1=44&lon1=-99.5&lat2=44&lon2=-98.5&v=5"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(disk_cache, "TILT_GRIDS_DIR", tmp_path / "tilt_grids")
    monkeypatch.setattr(terrain, "heights_m", lambda lats, lons: np.full(np.shape(lats), 400.0))
    monkeypatch.setattr(freezing, "latest", lambda wait=False: None)
    disk_cache.invalidate_ts_list_cache()
    levels = {}
    for name in ALL_LEVELS:
        g = np.full((250, 330), -99.0, dtype=np.float32)
        if float(name) <= 0.75:
            g[:] = -999.0
        elif float(name) <= 5:
            g[:, 90:110] = 42.0
        levels[name] = volume.encode_level(g)
    comp = sp.csr_matrix(np.full((250, 330), 30.0, dtype=np.float32))
    disk_cache.put_tilt_grids(TS, {"00.50": comp}, {**META, "timestamp": TS}, composite=comp, volume=levels)
    yield TestClient(main.app)
    disk_cache.invalidate_ts_list_cache()


def test_the_slice_carries_its_facts(client):
    r = client.get(URL, headers={"Origin": "http://localhost:8081"})
    raw = r.headers["x-facts"]
    f = json.loads(raw)
    assert r.status_code == 200 and raw.isascii() and " " not in raw
    assert (f["max_dbz"], f["max_height_m"], f["max_agl_m"], f["top30_m"]) == (42.0, 1000, 600, 5000)
    assert (f["beam_min_agl_m"], f["blind_fraction"], f["freezing_m"]) == (600, 0.0, None)
    assert f["max_dist_km"] == pytest.approx(0.4 * float(r.headers["x-length-km"]), abs=1)
    assert "X-Facts" in r.headers["access-control-expose-headers"]
    assert client.get(URL.replace("lon2=-98.5", "lon2=-99.5")).headers["x-facts"]  # a vertical profile


def test_the_slice_survives_a_facts_failure(client, monkeypatch):
    want = client.get(URL).content
    monkeypatch.setattr(main, "line_facts", lambda *a: 1 / 0)
    r = client.get(URL)
    assert r.status_code == 200 and r.content == want and "x-facts" not in r.headers

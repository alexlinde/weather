"""Composite reflectivity: the 33-level fmax the pipeline stores per frame.

The NOAA comparison uses a real cropped stamp (tests/fixtures/
composite_20261208-224842_crop.npz: 33 decoded levels ``S`` and NOAA's own
``MergedReflectivityQCComposite_00.50`` ``C``, NaN = no data) and is skipped
when the fixture is absent. The synthetic tests always run.
"""

from __future__ import annotations

import pathlib

import numpy as np
import pytest
import scipy.sparse as sp

from backend.pipeline import ALL_LEVELS, TILT_LEVELS, composite_accumulate, composite_of
from backend.tiles import (
    ATLAS_BAND_SIZE,
    COMPOSITE_RAW_LEN,
    _compute_atlas_array,
    render_composite_raw,
)

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "composite_20261208-224842_crop.npz"
NAN = np.nan


# ── Synthetic (always run) ────────────────────────────────────────────────────


def test_levels_are_33_altitudes_and_display_subset():
    assert len(ALL_LEVELS) == 33
    heights = [float(lvl) for lvl in ALL_LEVELS]
    assert heights == sorted(heights) and heights[0] == 0.5 and heights[-1] == 19.0
    assert set(TILT_LEVELS) <= set(ALL_LEVELS)


def test_composite_is_fmax_ignoring_nan():
    a = np.array([[10.0, NAN, NAN], [-5.0, 30.0, NAN]], dtype=np.float32)
    b = np.array([[20.0, 15.0, NAN], [NAN, 25.0, NAN]], dtype=np.float32)
    c = np.array([[NAN, NAN, NAN], [-10.0, 45.5, NAN]], dtype=np.float32)
    out = composite_of([a, b, c])
    expected = np.array([[20.0, 15.0, NAN], [-5.0, 45.5, NAN]], dtype=np.float32)
    np.testing.assert_array_equal(out, expected)  # NaN positions must match too
    assert out.dtype == np.float32


def test_composite_accumulate_is_in_place_and_does_not_alias_input():
    a = np.array([1.0, NAN], dtype=np.float32)
    acc = composite_accumulate(None, a)
    assert acc is not a
    acc2 = composite_accumulate(acc, np.array([NAN, 3.0], dtype=np.float32))
    assert acc2 is acc
    np.testing.assert_array_equal(acc, [1.0, 3.0])
    np.testing.assert_array_equal(a, [1.0, NAN])  # first input untouched


def test_composite_of_empty_is_none():
    assert composite_of([]) is None


def _conus_meta(ni=700, nj=350):
    return {
        "north": 55.0, "south": 20.0, "west": -130.0, "east": -60.0,
        "Di": 0.1, "Dj": 0.1, "Ni": ni, "Nj": nj,
    }


def test_composite_tile_matches_atlas_band_encoding():
    """A composite tile is encoded/oriented exactly like one atlas band."""
    meta = _conus_meta()
    rng = np.random.default_rng(0)
    dense = rng.uniform(-20, 60, size=(350, 700)).astype(np.float32)
    dense[rng.random(dense.shape) < 0.7] = 0.0  # sparse zero == no echo
    grid = sp.csr_matrix(dense)

    raw = render_composite_raw(grid, meta, 4, 3, 6)
    assert len(raw) == COMPOSITE_RAW_LEN == 256 * 256
    atlas = _compute_atlas_array({"00.50": grid}, meta, 4, 3, 6)
    assert atlas is not None
    assert raw == atlas[:ATLAS_BAND_SIZE].tobytes()


def test_composite_tile_out_of_bounds_is_empty():
    grid = sp.csr_matrix(np.full((350, 700), 30.0, dtype=np.float32))
    raw = render_composite_raw(grid, _conus_meta(), 4, 0, 0)
    assert len(raw) == COMPOSITE_RAW_LEN and not any(raw)


# ── Real NOAA stamp (skipped without the fixture) ─────────────────────────────


@pytest.fixture(scope="module")
def noaa_crop():
    if not FIXTURE.exists():
        pytest.skip(f"Fixture {FIXTURE.name} not present")
    d = np.load(FIXTURE)
    return d["S"].astype(np.float32), d["C"].astype(np.float32)


def _exact_and_iou(ours: np.ndarray, noaa: np.ndarray, thresh: float = 20.0):
    both = ~np.isnan(ours) & ~np.isnan(noaa)
    exact = float(np.mean(np.abs(ours[both] - noaa[both]) < 0.01))
    a = np.nan_to_num(ours, nan=-99.0) >= thresh
    b = np.nan_to_num(noaa, nan=-99.0) >= thresh
    iou = float((a & b).sum() / max((a | b).sum(), 1))
    return exact, iou


def test_composite_matches_noaa_composite(noaa_crop):
    S, C = noaa_crop
    assert S.shape[0] == len(ALL_LEVELS)
    ours = composite_of(list(S))
    exact, iou = _exact_and_iou(ours, C)
    assert exact >= 0.75, exact
    assert iou >= 0.85, iou


def test_33_levels_beat_the_8_display_levels(noaa_crop):
    S, C = noaa_crop
    idx = [ALL_LEVELS.index(lvl) for lvl in TILT_LEVELS]
    exact33, iou33 = _exact_and_iou(composite_of(list(S)), C)
    exact8, iou8 = _exact_and_iou(composite_of([S[i] for i in idx]), C)
    assert exact33 > exact8 and iou33 > iou8

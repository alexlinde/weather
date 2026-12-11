"""Motion field block matching: sub-pixel accuracy on synthetic shifted echoes."""

from __future__ import annotations

import numpy as np
import pytest

from backend import motion

DEG_PER_DS_PX = motion.DOWNSAMPLE * 0.01  # one subsampled pixel, in degrees
SIZE = 640  # full-res pixels: 80×80 subsampled → 4×4 blocks (median filter applies)


def _field(dx_px: float, dy_px: float, size: int = SIZE) -> np.ndarray:
    """Smooth multi-cell dBZ field, shifted by (dx, dy) full-res pixels
    (positive dx = east, positive dy = south: row 0 is north)."""
    rng = np.random.default_rng(7)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float64)
    out = np.zeros((size, size))
    for _ in range(40):
        cy, cx = rng.uniform(0, size, 2)
        sigma = rng.uniform(15, 35)
        amp = rng.uniform(20, 55)
        out += amp * np.exp(-((yy - dy_px - cy) ** 2 + (xx - dx_px - cx) ** 2) / (2 * sigma**2))
    out[out < 5] = 0.0  # no echo below 5 dBZ (sparse zero)
    return np.minimum(out, 65).astype(np.float32)


def _median_motion(dx_px: float, dy_px: float):
    u, v, conf = motion.compute_motion_field(_field(0, 0), _field(dx_px, dy_px))
    m = conf > 0
    assert m.sum() >= 4
    return float(np.median(u[m])), float(np.median(v[m])), u, v, conf


@pytest.mark.parametrize("dx_px,dy_px", [(3.2, 0.0), (0.0, -2.4), (5.6, 3.2), (-4.0, 1.6), (11.2, -6.4)])
def test_fractional_shift_is_recovered(dx_px, dy_px):
    u, v, *_ = _median_motion(dx_px, dy_px)
    # within a quarter of a subsampled pixel (0.02°)
    assert u == pytest.approx(dx_px * 0.01, abs=0.25 * DEG_PER_DS_PX)
    assert v == pytest.approx(-dy_px * 0.01, abs=0.25 * DEG_PER_DS_PX)


@pytest.mark.parametrize("dx_px,dy_px", [(8.0, 0.0), (0.0, 16.0), (-16.0, 8.0)])
def test_integer_shift_stays_exact(dx_px, dy_px):
    u, v, *_ = _median_motion(dx_px, dy_px)
    assert u == pytest.approx(dx_px * 0.01, abs=0.05 * DEG_PER_DS_PX)
    assert v == pytest.approx(-dy_px * 0.01, abs=0.05 * DEG_PER_DS_PX)


def test_zero_motion_stays_zero():
    a = _field(0, 0)
    u, v, conf = motion.compute_motion_field(a, a.copy())
    assert np.all(u == 0) and np.all(v == 0)
    assert conf.max() == pytest.approx(1.0, abs=1e-3)


def test_shapes_and_confidence_range():
    u, v, conf = motion.compute_motion_field(_field(0, 0), _field(3.2, 0))
    assert u.shape == v.shape == conf.shape == (4, 4)
    assert u.dtype == v.dtype == conf.dtype == np.float32
    assert conf.min() >= 0.0 and conf.max() <= 1.0


def test_subpixel_offset():
    assert motion._subpixel_offset(1.0, 2.0, 1.0) == 0.0            # symmetric peak
    assert motion._subpixel_offset(1.0, 2.0, 1.5) == pytest.approx(0.1667, abs=1e-3)
    assert motion._subpixel_offset(2.0, 2.0, 2.0) is None           # flat: no refinement
    assert motion._subpixel_offset(0.0, 1.0, 1.0) == 0.5            # clamped to half a pixel
    assert motion._subpixel_offset(3.0, 2.0, 1.0) is None           # not a maximum
    assert motion._subpixel_offset(-1.0, -0.5, -2.0) is None        # non-positive peak


def test_combine_forward_backward():
    assert motion._combine(0.3, -0.1) == pytest.approx(0.2)
    assert motion._combine(0.3, None) == 0.3
    assert motion._combine(None, -0.2) == 0.2
    assert motion._combine(None, None) == 0.0

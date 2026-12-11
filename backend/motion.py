"""
Motion field computation for frame interpolation.

Computes 2D displacement fields between consecutive radar composites
(the precomputed 33-level composite stored with each frame)
using FFT-based block matching. Motion vectors are encoded as RGB PNG
for efficient GPU-side semi-Lagrangian advection.

No new dependencies — uses numpy, scipy, Pillow (already in requirements).
"""

from __future__ import annotations

import io
import logging

import numpy as np
import scipy.sparse as sp
from scipy.ndimage import map_coordinates, median_filter, zoom
from scipy.signal import fftconvolve
from PIL import Image

logger = logging.getLogger(__name__)

DOWNSAMPLE = 8
BLOCK_SIZE = 32
BLOCK_STRIDE = 16
SEARCH_RANGE = 12
MIN_DATA_FRACTION = 0.05
MAX_DISP_DEG = 0.5

# Bump when compute_motion_field's output changes for the same input: stored
# fields with another (or no) version are treated as missing and recomputed
# once, which also bumps the frame's motion_rev so clients refetch.
#   1: integer-pixel argmax (0.08° steps)
#   2: sub-pixel parabolic peak refinement (forward/backward averaged)
MOTION_ALGO_VERSION = 2


def _subpixel_offset(c_minus: float, c_0: float, c_plus: float) -> float | None:
    """Offset of a 3-point parabola's vertex from the centre sample, in pixels.

    Returns None when the peak is flat or not a strict maximum (no reliable
    curvature), and clamps to ±0.5 px so refinement never leaves the integer
    peak's cell.
    """
    denom = c_minus - 2.0 * c_0 + c_plus
    if not (c_0 > 0.0 and denom < -1e-6 * abs(c_0)):
        return None
    return float(np.clip(0.5 * (c_minus - c_plus) / denom, -0.5, 0.5))


def _peak_offsets(
    block_zm: np.ndarray, image: np.ndarray, y: int, x: int,
) -> tuple[float | None, float | None]:
    """Sub-pixel (dy, dx) of the correlation of *block_zm* (zero-mean) with
    *image* around the integer position (y, x) of its top-left corner.

    The correlation is sampled at (y±1, x) and (y, x±1); an axis whose
    neighbours fall outside *image* is not refined (None).
    """
    bh, bw = block_zm.shape
    h, w = image.shape

    def c(qy: int, qx: int) -> float:
        return float(np.vdot(block_zm, image[qy : qy + bh, qx : qx + bw]))

    if not (0 <= y <= h - bh and 0 <= x <= w - bw):
        return None, None
    c0 = c(y, x)
    oy = _subpixel_offset(c(y - 1, x), c0, c(y + 1, x)) if 0 < y < h - bh else None
    ox = _subpixel_offset(c(y, x - 1), c0, c(y, x + 1)) if 0 < x < w - bw else None
    return oy, ox


def _combine(fwd: float | None, bwd: float | None) -> float:
    """Forward/backward sub-pixel offsets → one correction (backward is negated)."""
    if fwd is not None and bwd is not None:
        return 0.5 * (fwd - bwd)
    if fwd is not None:
        return fwd
    if bwd is not None:
        return -bwd
    return 0.0


def compute_motion_field(
    composite_a: np.ndarray,
    composite_b: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute displacement field between two composites via FFT block matching.

    The integer correlation peak is refined to sub-pixel precision with a
    3-point parabolic fit along each axis, averaged over a forward (A in B)
    and a backward (B in A) fit; an axis is not refined where the peak is flat
    or not a strict local maximum (e.g. at the search-window edge) or at the
    grid edge. Displacements are therefore not quantised to whole 0.08° steps.

    Returns (U, V, confidence) arrays where:
        U: east-west displacement in degrees (positive = eastward)
        V: north-south displacement in degrees (positive = northward)
        confidence: 0–1 normalised cross-correlation at best match
    """
    a_ds = composite_a[::DOWNSAMPLE, ::DOWNSAMPLE].copy()
    b_ds = composite_b[::DOWNSAMPLE, ::DOWNSAMPLE].copy()

    a_ds = np.nan_to_num(a_ds, nan=0.0)
    b_ds = np.nan_to_num(b_ds, nan=0.0)

    h, w = a_ds.shape
    n_by = max(1, (h - BLOCK_SIZE) // BLOCK_STRIDE + 1)
    n_bx = max(1, (w - BLOCK_SIZE) // BLOCK_STRIDE + 1)

    u_field = np.zeros((n_by, n_bx), dtype=np.float32)
    v_field = np.zeros((n_by, n_bx), dtype=np.float32)
    conf_field = np.zeros((n_by, n_bx), dtype=np.float32)

    deg_per_ds_pixel = DOWNSAMPLE * 0.01

    for by in range(n_by):
        for bx in range(n_bx):
            y0 = by * BLOCK_STRIDE
            x0 = bx * BLOCK_STRIDE
            y1 = min(y0 + BLOCK_SIZE, h)
            x1 = min(x0 + BLOCK_SIZE, w)

            block = a_ds[y0:y1, x0:x1]
            if np.count_nonzero(block) < block.size * MIN_DATA_FRACTION:
                continue

            sy0 = max(0, y0 - SEARCH_RANGE)
            sx0 = max(0, x0 - SEARCH_RANGE)
            sy1 = min(h, y1 + SEARCH_RANGE)
            sx1 = min(w, x1 + SEARCH_RANGE)

            search = b_ds[sy0:sy1, sx0:sx1]
            if search.shape[0] <= block.shape[0] or search.shape[1] <= block.shape[1]:
                continue
            if np.count_nonzero(search) < block.size * MIN_DATA_FRACTION:
                continue

            block_zm = block - block.mean()
            search_zm = search - search.mean()

            block_norm = np.linalg.norm(block_zm)
            if block_norm < 1e-6:
                continue

            corr = fftconvolve(search_zm, block_zm[::-1, ::-1], mode="valid")
            if corr.size == 0:
                continue

            peak_idx = np.unravel_index(np.argmax(corr), corr.shape)

            ref_y = y0 - sy0
            ref_x = x0 - sx0
            py, px = peak_idx
            dy_ds = float(py - ref_y)
            dx_ds = float(px - ref_x)
            # Sub-pixel refinement, symmetric: the A block matched in B around
            # the integer peak, and the B block at the peak matched back in A
            # around the block's origin. Averaging the two cancels the bias a
            # fixed block window gives a 3-point fit, so zero and whole-pixel
            # motion stay exact.
            qy, qx = y0 + int(dy_ds), x0 + int(dx_ds)
            fwd = _peak_offsets(block_zm, b_ds, qy, qx)
            bwd: tuple[float | None, float | None] = (None, None)
            if qy >= 0 and qx >= 0:
                b_blk = b_ds[qy : qy + block.shape[0], qx : qx + block.shape[1]]
                if b_blk.shape == block.shape:
                    bwd = _peak_offsets(b_blk - b_blk.mean(), a_ds, y0, x0)
            dy_ds += _combine(fwd[0], bwd[0])
            dx_ds += _combine(fwd[1], bwd[1])

            patch = search_zm[py : py + block.shape[0], px : px + block.shape[1]]
            patch_norm = np.linalg.norm(patch)
            if patch_norm > 1e-6 and patch.shape == block_zm.shape:
                ncc = corr[peak_idx] / (block_norm * patch_norm)
                conf = float(np.clip(ncc, 0.0, 1.0))
            else:
                conf = 0.0

            u_field[by, bx] = dx_ds * deg_per_ds_pixel
            v_field[by, bx] = -dy_ds * deg_per_ds_pixel
            conf_field[by, bx] = conf

    if n_by >= 3 and n_bx >= 3:
        u_field = median_filter(u_field, size=3).astype(np.float32)
        v_field = median_filter(v_field, size=3).astype(np.float32)

    return u_field, v_field, conf_field


def encode_motion_png(
    u: np.ndarray,
    v: np.ndarray,
    confidence: np.ndarray,
) -> bytes:
    """Encode (U, V, confidence) as an RGB PNG.

    R = U displacement, center 128 = no motion, range +/-MAX_DISP_DEG
    G = V displacement, center 128 = no motion
    B = confidence 0-255
    """
    r = np.clip(u / MAX_DISP_DEG * 127.5 + 128, 0, 255).astype(np.uint8)
    g = np.clip(v / MAX_DISP_DEG * 127.5 + 128, 0, 255).astype(np.uint8)
    b = np.clip(confidence * 255, 0, 255).astype(np.uint8)

    rgb = np.stack([r, g, b], axis=-1)
    buf = io.BytesIO()
    Image.fromarray(rgb, mode="RGB").save(buf, format="PNG", compress_level=1)
    return buf.getvalue()


# ── Advection correction for carry-forward ───────────────────────────────────

ADVECT_DOWNSAMPLE = 4
GRID_DEG_PER_PIXEL = 0.01


def advect_tilt(
    grid: sp.csr_matrix,
    u: np.ndarray,
    v: np.ndarray,
    confidence: np.ndarray,
    time_scale: float,
) -> sp.csr_matrix:
    """Warp a sparse level grid forward in time using semi-Lagrangian advection.

    *time_scale* is the fraction of the motion field displacement to apply:
    if the motion covers one frame interval (~2 min) and you need to warp by
    4 min, pass ``time_scale=2.0``.

    To stay within memory on the 8 GB production VM (e2-standard-2), the warp operates at
    4x-downsampled resolution (875x1750) then upsamples back.
    """
    full_h, full_w = grid.shape
    ds = ADVECT_DOWNSAMPLE

    # Downsample: block-average into (full_h//ds, full_w//ds)
    ds_h, ds_w = full_h // ds, full_w // ds
    dense = grid.toarray().astype(np.float32)
    cropped = dense[: ds_h * ds, : ds_w * ds]
    small = cropped.reshape(ds_h, ds, ds_w, ds).mean(axis=(1, 3))

    # Upsample motion field to match downsampled grid
    scale_y = ds_h / u.shape[0]
    scale_x = ds_w / u.shape[1]
    u_up = zoom(u, (scale_y, scale_x), order=1).astype(np.float32) * time_scale
    v_up = zoom(v, (scale_y, scale_x), order=1).astype(np.float32) * time_scale
    conf_up = zoom(confidence, (scale_y, scale_x), order=1).astype(np.float32)
    np.clip(conf_up, 0.0, 1.0, out=conf_up)

    # Convert displacement from degrees to downsampled-pixel units
    deg_per_ds = GRID_DEG_PER_PIXEL * ds
    u_px = u_up / deg_per_ds       # east-west
    v_px = -v_up / deg_per_ds      # north-south (row 0 = north, so negate)

    # Semi-Lagrangian backward trace
    rows = np.arange(ds_h, dtype=np.float32)[:, None].repeat(ds_w, axis=1)
    cols = np.arange(ds_w, dtype=np.float32)[None, :].repeat(ds_h, axis=0)
    src_rows = rows - v_px
    src_cols = cols - u_px

    warped = map_coordinates(
        small, [src_rows, src_cols], order=1, mode="constant", cval=0.0,
    ).astype(np.float32)

    # Confidence blend: warped where confident, raw where not
    blended = warped * conf_up + small * (1.0 - conf_up)

    # Upsample back to full resolution via bilinear zoom
    full = zoom(blended, (ds, ds), order=1).astype(np.float32)

    # Trim or pad to exact original shape (zoom may be off by ±1 pixel)
    out = np.zeros((full_h, full_w), dtype=np.float32)
    oh = min(full.shape[0], full_h)
    ow = min(full.shape[1], full_w)
    out[:oh, :ow] = full[:oh, :ow]

    return sp.csr_matrix(out)

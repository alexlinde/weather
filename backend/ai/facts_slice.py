"""
What a vertical slice shows, measured: maxima, echo tops, what radar can't see, and a few yes/no features.

Pure functions over the slice's own bytes (``VolumeReader.sample``) plus ground height and freezing
level per column. No model is involved. Rules and thresholds are provisional: docs/MRMS.md (Slice facts).

Three things are kept apart everywhere: echo, "covered, no echo" and "no radar covers the cell".
Cells below the ground count as the last. A feature is True, False, or None when the cells that
would decide it aren't covered.
"""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
from scipy.ndimage import label

from ..volume import MIN_ECHO, NO_COVERAGE, NO_ECHO

VERSION = 1

ECHO_DBZ = 5.0                 # a column "has echo" (echo_fraction); below it, the lowest level counts as dry
SPECKLE_DBZ, SPECKLE_ABOVE_M = 10.0, 15000

OVERHANG_DBZ, OVERHANG_WEAK_DBZ = 40.0, 20.0
OVERHANG_DEPTH_M, OVERHANG_KM = 1500, 3.0

BB_NEAR_M = 750                # the maximum lies this close to the freezing level
BB_SIDE_M = (500, 1000)        # compared with the levels this far over and under it
BB_CONTRAST_DB, BB_MIN_DBZ = 4.0, 20.0
BB_FLAT_DB = 1.0
BB_CONVECTIVE_DBZ = 35.0       # this strong over 1 km above the freezing level: not stratiform
BB_KM, BB_SHARE = 10.0, 0.6

ALOFT_DBZ, ALOFT_BEAM_M, ALOFT_KM, ALOFT_SHARE = 20.0, 1000, 2.0, 0.8

RETURN_LEVELS, RETURN_KM, RETURN_GROUND_M = 2, 5.0, 500
RETURN_DROP_DB, RETURN_MIN_DBZ = 20.0, 10.0  # echo comparable with the maximum: within this of it, and at least this
RETURN_BESIDE_KM = 5.0

_EIGHT = np.ones((3, 3), dtype=bool)


def clean(data: np.ndarray, heights_m: np.ndarray, ground_m: np.ndarray) -> np.ndarray:
    """*data* [level, column] with cells below the ground set to NO_COVERAGE and speckle to NO_ECHO.

    Speckle: a patch of echo that is all above 15 km and nowhere reaches 10 dBZ. A weak storm top is
    connected to the storm, so it stays.
    """
    out = data.copy()
    out[heights_m[:, None] < ground_m] = NO_COVERAGE
    echo = out >= MIN_ECHO
    high = heights_m > SPECKLE_ABOVE_M
    if echo[high].any():
        patch, n = label(echo, _EIGHT)
        real = np.zeros(n + 1, dtype=bool)
        real[patch[~high]] = True
        real[patch[out >= (SPECKLE_DBZ + 30) * 2]] = True
        out[echo & ~real[patch]] = NO_ECHO
    return out


def _runs_km(mask: np.ndarray, step_km: float) -> float:
    """Length of the longest unbroken run of columns."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], mask.astype(np.int8), [0]))))
    return float((edges[1::2] - edges[::2]).max(initial=0)) * step_km


def _judge(yes: np.ndarray, unknown: np.ndarray, holds: Callable[[np.ndarray], bool], fits: bool = True) -> bool | None:
    """True if the *yes* columns are enough; None if they would be with the *unknown* ones, or if the
    line is too short for the feature (not *fits*) and shows any of it."""
    if holds(yes):
        return True
    either = yes | unknown
    return None if holds(either) or (not fits and either.any()) else False


def _tops(dbz: np.ndarray, heights_m: np.ndarray, threshold: float) -> np.ndarray:
    """Per column: highest level at the threshold, followed up from the lowest one with at most one
    level missing in a row. NaN = none."""
    hit = dbz >= threshold
    started = np.logical_or.accumulate(hit, axis=0)
    ended = np.zeros_like(hit)
    ended[1:] = started[:-1] & ~hit[1:] & ~hit[:-1]
    on = hit & ~np.logical_or.accumulate(ended, axis=0)
    top = heights_m[len(heights_m) - 1 - on[::-1].argmax(axis=0)].astype(float)
    return np.where(on.any(axis=0), top, np.nan)


def _terrain_return(dbz: np.ndarray, cells: np.ndarray, heights_m: np.ndarray, ground_m: np.ndarray,
                    step_km: float) -> tuple[bool | None, np.ndarray]:
    """Whether the strongest echo looks like a terrain return or clutter, and the columns it covers.

    Thin (2 levels), narrow (5 km), at the ground or the edge of coverage, and without comparable deep or
    widespread echo beside it. None when it reaches the end of the line, so its width isn't known.
    """
    columns = np.zeros(dbz.shape[1], dtype=bool)
    k, c = np.unravel_index(int(dbz.argmax()), dbz.shape)
    if not np.isfinite(dbz[k, c]):
        return False, columns
    comparable = max(RETURN_MIN_DBZ, dbz[k, c] - RETURN_DROP_DB)
    patch, _ = label(dbz >= min(comparable, dbz[k, c]), _EIGHT)
    own = patch == patch[k, c]
    columns = own.any(axis=0)
    if own.any(axis=1).sum() > RETURN_LEVELS or columns.sum() * step_km > RETURN_KM:
        return False, columns

    at = np.flatnonzero(columns)
    reach = int(np.ceil(RETURN_BESIDE_KM / step_km)) if step_km else 0
    window = np.zeros_like(columns)
    window[max(0, at[0] - reach):at[-1] + reach + 1] = True
    # The highest ground nearby, not only the ground below: a return from a summit shows beside it too.
    near_ground = heights_m[own.any(axis=1).argmax()] - ground_m[window].max() <= RETURN_GROUND_M
    padded = np.pad(own, 1)
    grown = np.zeros_like(own)
    for dk in (0, 1, 2):
        for dc in (0, 1, 2):
            grown |= padded[dk:dk + own.shape[0], dc:dc + own.shape[1]]
    if not near_ground and not (grown & (cells == NO_COVERAGE)).any():
        return False, columns

    beside = (dbz[:, window & ~columns] >= comparable).sum(axis=0)
    if ((dbz[:, columns] >= RETURN_MIN_DBZ).sum(axis=0).max() > RETURN_LEVELS
            or beside.max(initial=0) > RETURN_LEVELS or (beside.size and (beside > 0).mean() > 0.5)):
        return False, columns
    return (None if at[0] == 0 or at[-1] == columns.size - 1 else True), columns


def _overhang(dbz: np.ndarray, covered: np.ndarray, heights_m: np.ndarray, ground_m: np.ndarray,
              step_km: float, length_km: float) -> bool | None:
    h = heights_m[:, None].astype(float)
    strong = dbz >= OVERHANG_DBZ
    if not strong.any():
        return False
    wet = dbz >= OVERHANG_WEAK_DBZ
    lowest_wet = np.where(wet.any(axis=0), heights_m[wet.argmax(axis=0)], np.inf)
    # Strong cells with nothing at 20 dBZ or more 1.5 km or further below them.
    strong &= h - lowest_wet < OVERHANG_DEPTH_M
    lowest_k = covered.argmax(axis=0)
    k = np.arange(len(heights_m))[:, None]
    seen_below = np.cumsum(covered, axis=0) - covered
    yes = (strong & (h - heights_m[lowest_k] >= OVERHANG_DEPTH_M) & (seen_below == k - lowest_k)).any(axis=0)
    thickness = np.gradient(heights_m.astype(float))[:, None] if len(heights_m) > 1 else np.zeros((1, 1))
    unseen = thickness * (~covered & (h >= ground_m))
    unseen_below = np.cumsum(unseen, axis=0) - unseen
    unknown = (strong & (unseen_below >= OVERHANG_DEPTH_M)).any(axis=0)
    return _judge(yes, unknown, lambda m: _runs_km(m, step_km) >= OVERHANG_KM, length_km >= OVERHANG_KM)


def _bright_band(dbz: np.ndarray, covered: np.ndarray, heights_m: np.ndarray, ground_m: np.ndarray,
                 freezing_m: np.ndarray, step_km: float, length_km: float) -> bool | None:
    if np.isnan(freezing_m).all():
        return None
    h = heights_m[:, None].astype(float)
    near = np.abs(h - freezing_m) <= BB_NEAR_M
    peaks = np.where(near, dbz, -np.inf)
    peak = peaks.max(axis=0)
    # The middle of the levels that share the maximum: a flat peak isn't compared with itself.
    flat = np.isfinite(peaks) & (peaks >= peak - BB_FLAT_DB)
    peak_h = (h * flat).sum(axis=0) / np.maximum(flat.sum(axis=0), 1)

    def side(sign: int) -> tuple[np.ndarray, np.ndarray]:
        """(strongest dBZ, whether any cell is covered) in the levels over (1) or under (-1) the peak."""
        d = (h - peak_h) * sign
        band = (d >= BB_SIDE_M[0]) & (d <= BB_SIDE_M[1])
        return np.where(band, dbz, -np.inf).max(axis=0), (band & covered).any(axis=0)

    (over, over_seen), (under, under_seen) = side(1), side(-1)
    convective = np.where(h > freezing_m + 1000, dbz, -np.inf).max(axis=0) >= BB_CONVECTIVE_DBZ
    layered = (dbz >= BB_MIN_DBZ).any(axis=0) & ~convective
    # Echo on both sides: precipitation falls through the layer. A thin layer on its own is something else.
    yes = (layered & (peak >= BB_MIN_DBZ) & np.isfinite(over) & np.isfinite(under)
           & (over <= peak - BB_CONTRAST_DB) & (under <= peak - BB_CONTRAST_DB))
    seen = over_seen & under_seen & (near & covered).any(axis=0)
    unknown = layered & ~yes & (np.isnan(freezing_m) | ((freezing_m > ground_m) & ~seen))

    def holds(mask: np.ndarray) -> bool:
        n = int(np.ceil(BB_KM / step_km)) if step_km else mask.size + 1
        if n > mask.size:
            return False
        total = np.concatenate(([0], np.cumsum(mask)))
        return bool((total[n:] - total[:-n]).max() >= BB_SHARE * n)

    return _judge(yes, unknown, holds, length_km >= BB_KM)


def _aloft_only(dbz: np.ndarray, seen: np.ndarray, lowest_k: np.ndarray, beam_agl: np.ndarray,
                skip: np.ndarray, step_km: float, length_km: float) -> bool | None:
    echo = (dbz >= ALOFT_DBZ).any(axis=0) & seen & ~skip
    low = beam_agl <= ALOFT_BEAM_M
    yes = echo & low & (dbz[lowest_k, np.arange(dbz.shape[1])] < ECHO_DBZ)

    def holds(mask: np.ndarray) -> bool:
        return bool(mask.sum() * step_km >= ALOFT_KM and mask.sum() >= ALOFT_SHARE * echo.sum())

    return _judge(yes, echo & ~low, holds, length_km >= ALOFT_KM)


def measure(data: np.ndarray, heights_m, ground_m, length_km: float, freezing_m=None) -> tuple[dict, dict]:
    """(the X-Facts dict, extra numbers for ranking lines) of one slice.

    *data*: uint8 [level, column] as in the volume file, lowest level first; *heights_m* per level,
    *ground_m* and *freezing_m* (NaN = unknown) per column, all above sea level.
    """
    heights = np.asarray(heights_m)
    ground = np.asarray(ground_m, dtype=float)
    n = data.shape[1]
    step_km = length_km / (n - 1) if n > 1 else 0.0
    freezing = np.full(n, np.nan) if freezing_m is None else np.asarray(freezing_m, dtype=float)

    cells = clean(data, heights, ground)
    dbz = np.where(cells >= MIN_ECHO, cells / 2.0 - 30.0, -np.inf)
    covered = cells != NO_COVERAGE

    seen = covered.any(axis=0)
    lowest_k = covered.argmax(axis=0)
    beam_agl = heights[lowest_k] - ground
    # Covered just below the ground too (the 1 km mean ground lies above part of the cell): seen down to it.
    under_k = np.maximum(lowest_k - 1, 0)
    to_ground = (heights[under_k] < ground) & (data[under_k, np.arange(n)] != NO_COVERAGE)
    beam_agl = np.where(to_ground, 0.0, beam_agl)
    beams = beam_agl[seen]

    k, c = np.unravel_index(int(dbz.argmax()), dbz.shape)  # ties: the lowest, then the nearest to A
    any_echo = bool(np.isfinite(dbz[k, c]))
    top = {t: _tops(dbz, heights, t) for t in (18, 30, 50)}
    has_echo = (dbz >= ECHO_DBZ).any(axis=0)
    suspect, suspect_columns = _terrain_return(dbz, cells, heights, ground, step_km)

    def metres(values: np.ndarray, reduce) -> int | None:
        values = values[~np.isnan(values)]
        return round(float(reduce(values))) if values.size else None

    facts = {
        "v": VERSION,
        "max_dbz": float(dbz[k, c]) if any_echo else None,
        "max_height_m": int(heights[k]) if any_echo else None,
        "max_agl_m": round(float(heights[k] - ground[c])) if any_echo else None,
        "max_dist_km": round(float(c * step_km), 1) if any_echo else None,
        **{f"top{t}_m": metres(top[t], np.max) for t in top},
        "echo_fraction": round(float(has_echo.mean()), 2),
        "beam_min_agl_m": metres(beams, np.min),
        "beam_median_agl_m": metres(beams, np.median),
        "beam_max_agl_m": metres(beams, np.max),
        "blind_fraction": round(float(1 - seen.mean()), 2),
        "freezing_m": metres(freezing, np.median),
        "flags": {
            "overhang": _overhang(dbz, covered, heights, ground, step_km, length_km),
            "bright_band": _bright_band(dbz, covered, heights, ground, freezing, step_km, length_km),
            "aloft_only": _aloft_only(dbz, seen, lowest_k, beam_agl,
                                      suspect_columns & (suspect is not False), step_km, length_km),
            "terrain_return_suspect": suspect,
        },
    }
    extra = {
        "top18_agl_m": metres(top[18] - ground, np.max),
        "seen_low_fraction": float((has_echo & (beam_agl <= 1000)).sum() / has_echo.sum()) if has_echo.any() else 0.0,
    }
    return facts, extra


def line_facts(data: np.ndarray, heights_m, lats: np.ndarray, lons: np.ndarray, length_km: float) -> tuple[dict, dict]:
    """:func:`measure` with the ground and the newest freezing level (if one is loaded) along the line."""
    from .. import freezing, terrain

    level = freezing.latest()
    return measure(data, heights_m, terrain.heights_m(lats, lons), length_km,
                   None if level is None else level.heights_m(lats, lons))

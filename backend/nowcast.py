"""
"Rain in N minutes": a point nowcast by radar extrapolation.

``GET /api/radar/nowcast?lat=&lon=`` forecasts reflectivity at a point for the
next hour from the newest published frame's 33-level composite and the most
recent motion fields (``motion.py``; read-only use of the radar pipeline).

Algorithm (semi-Lagrangian extrapolation, Lagrangian persistence):

1. **Motion.** ``motion.compute_motion_field`` is run from the
   frames ~10, 20 and 30 min before the newest frame to the newest one. The
   stored per-frame fields (2-min pairs) are not used: before sub-pixel
   refinement (motion algorithm v2) block matching at 8× subsampling moved in
   whole 0.08° steps, so over 2 min it only resolved 0 or ~4 km/min, and in
   the hindcast they scored no better than no motion.
   Each field is converted to grid pixels per minute with the interval it was
   computed over, and the fields are combined with a confidence-weighted
   (normalised) Gaussian smoothing over blocks. Blocks with no echo
   (confidence 0) are filled from their neighbours, and from a wide-area mean
   beyond that.
2. **Backward trajectory.** From the point, trace upstream through the motion
   field in 1-minute midpoint steps, re-sampling the (bilinear) field at every
   sub-step, so curved flow bends the path. The position after *t* minutes is
   where the air (echo) arriving at the point at T+t is now.
3. **Neighbourhood.** Extrapolation error grows with lead time, so the composite
   is sampled in a disc around the upstream point whose radius grows linearly
   with lead (``radius_km``). The representative dBZ is a high percentile of the
   disc (no echo counts as dry), and the fraction of the disc at or above the
   precipitation threshold is the probability-like number.

Precipitation type comes from MRMS ``PrecipFlag_00.00`` (same 0.01° grid,
2-min cadence on even minutes), sampled along the same trajectory. It is
fetched here with its own one-entry cache rather than through the product
registry: it is categorical (no ramp/codec/legend), not a display layer, and
only the newest one is ever needed.

Parameters below were tuned by a hindcast on real MRMS data (see the
``feat/nowcast`` report): tuned on 2026-12-09 19–22Z, verified on
2026-12-06 17:30–20:30Z.
"""

from __future__ import annotations

import gzip
import logging
import math
import threading
import time
from collections import Counter, OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import numpy as np
import scipy.sparse as sp
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from scipy.ndimage import gaussian_filter, map_coordinates

from .coverage import RadarCoverage, coverage_at

logger = logging.getLogger(__name__)

# ── Parameters (tuned by hindcast; see module docstring) ─────────────────────

STEP_MIN = 5                  # output cadence (minutes)
HORIZON_MIN = 60              # forecast horizon (minutes)
SUBSTEP_MIN = 1.0             # trajectory integration step (minutes)
PRECIP_DBZ = 20.0             # composite dBZ treated as precipitation reaching the ground
SNOW_PRECIP_DBZ = 15.0        # snow is weaker for the same rate
RADIUS0_KM = 2.0              # neighbourhood radius at lead 0
RADIUS_GROWTH_KM_PER_MIN = 0.3   # radius growth with lead (→ 20 km at 60 min)
RADIUS_MAX_KM = 20.0
DBZ_PERCENTILE = 75.0         # representative dBZ = this percentile of the disc
MOTION_BASELINES_MIN = (10, 20, 30)  # motion matched from frames this far back to the newest
BASELINE_TOLERANCE_S = 180    # accept an older frame within ±3 min of each baseline
MOTION_SMOOTH_SIGMA = 1.0     # Gaussian smoothing of the motion field (blocks)
MOTION_FILL_SIGMA = 4.0       # wider smoothing to fill blocks without echo
LIKELY_PROB = 0.6             # "starting"/"likely" wording vs "possible"
CHANCE_PROB = 0.2             # "slight chance" when nothing is forecast wet
MIN_INSIDE_FRACTION = 0.25    # a step needs this much of its disc inside the grid

# Motion field geometry (motion.compute_motion_field): composites are subsampled
# 8× and matched in 32-px blocks every 16 px, so block (by, bx) is centred on
# full-grid pixel 8 * (16 * b + 15.5) = 128 * b + 124 on each axis.
_MOTION_DS = 8
_MOTION_STRIDE = 16
_MOTION_BLOCK = 32
_BLOCK_PX = _MOTION_DS * _MOTION_STRIDE
_BLOCK_ORIGIN_PX = _MOTION_DS * (_MOTION_BLOCK / 2 - 0.5)

GRID_DEG = 0.01
KM_PER_DEG = 111.195

PRECIPFLAG_PRODUCT = "CONUS/PrecipFlag_00.00"
PRECIPFLAG_MATCH_S = 150      # nearest PrecipFlag within ±2.5 min of the frame
# MRMS PrecipFlag codes (MRMS v12): -3 no coverage, 0 no precipitation,
# 1 warm stratiform rain, 3 snow, 6 convective rain, 7 rain mixed with hail,
# 10 cool stratiform rain, 91 tropical/stratiform mix, 96 tropical/convective mix.
PRECIPFLAG_TYPES: dict[int, str] = {
    1: "rain", 3: "snow", 6: "rain", 7: "hail", 10: "rain", 91: "rain", 96: "rain",
}
PRECIPFLAG_RADIUS_KM = 5.0
TYPE_LEADS_MIN = 30           # precip type reported for the near-term leads only

PrecipType = Literal["rain", "snow", "hail", "mix"]
Intensity = Literal["none", "light", "moderate", "heavy"]


# ── Geometry ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class GridGeom:
    """The 0.01° MRMS grid: row 0 is the north edge, cell centres at north - r * 0.01."""

    north: float
    west: float
    nrows: int
    ncols: int

    @classmethod
    def from_meta(cls, meta: dict, shape: tuple[int, int]) -> "GridGeom":
        return cls(float(meta.get("north", 54.995)), float(meta.get("west", -129.995)),
                   int(shape[0]), int(shape[1]))

    def to_rc(self, lat: float, lon: float) -> tuple[float, float]:
        return (self.north - lat) / GRID_DEG, (lon - self.west) / GRID_DEG

    def contains(self, lat: float, lon: float) -> bool:
        r, c = self.to_rc(lat, lon)
        return -0.5 <= r <= self.nrows - 0.5 and -0.5 <= c <= self.ncols - 0.5


def radius_km(lead_min: float) -> float:
    return min(RADIUS_MAX_KM, RADIUS0_KM + RADIUS_GROWTH_KM_PER_MIN * lead_min)


def radius_px(r_km: float, lat: float) -> tuple[float, float]:
    """Disc radius in (rows, cols): a column is narrower than a row by cos(lat)."""
    ry = r_km / (KM_PER_DEG * GRID_DEG)
    rx = ry / max(0.2, math.cos(math.radians(lat)))
    return ry, rx


# ── Motion ───────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class MotionField:
    """One stored motion field: displacement (degrees) over *interval_s* seconds."""

    u: np.ndarray           # east-west, degrees (positive east)
    v: np.ndarray           # north-south, degrees (positive north)
    confidence: np.ndarray  # 0..1
    interval_s: float


@dataclass(frozen=True)
class MotionModel:
    """Echo velocity on the motion block grid, in grid pixels per minute."""

    drow: np.ndarray  # rows per minute (positive = southward)
    dcol: np.ndarray  # cols per minute (positive = eastward)

    @classmethod
    def from_fields(cls, fields: list[MotionField], smooth_sigma: float = MOTION_SMOOTH_SIGMA,
                    fill_sigma: float = MOTION_FILL_SIGMA) -> "MotionModel":
        if not fields:
            raise ValueError("no motion fields")
        shape = fields[0].u.shape
        num_r = np.zeros(shape, np.float64)
        num_c = np.zeros(shape, np.float64)
        den = np.zeros(shape, np.float64)
        for f in fields:
            if f.u.shape != shape:
                continue
            minutes = max(f.interval_s, 1.0) / 60.0
            w = np.clip(np.nan_to_num(f.confidence.astype(np.float64)), 0.0, 1.0)
            dcol = np.nan_to_num(f.u.astype(np.float64)) / GRID_DEG / minutes
            drow = -np.nan_to_num(f.v.astype(np.float64)) / GRID_DEG / minutes
            num_r += w * drow
            num_c += w * dcol
            den += w

        def _smooth(a: np.ndarray, sigma: float) -> np.ndarray:
            return gaussian_filter(a, sigma, mode="nearest") if sigma > 0 else a

        out = []
        for num in (num_r, num_c):
            s_num, s_den = _smooth(num, smooth_sigma), _smooth(den, smooth_sigma)
            w_num, w_den = _smooth(num, fill_sigma), _smooth(den, fill_sigma)
            total = den.sum()
            mean = num.sum() / total if total > 1e-9 else 0.0
            # Wide fill where the local weight is tiny; domain mean where even that is.
            wide = np.where(w_den > 1e-3, w_num / np.maximum(w_den, 1e-12), mean)
            local = np.where(s_den > 1e-3, s_num / np.maximum(s_den, 1e-12), wide)
            # Blend toward the wide fill as the local confidence weight drops.
            alpha = np.clip(s_den / 0.3, 0.0, 1.0)
            out.append((alpha * local + (1 - alpha) * wide).astype(np.float32))
        return cls(drow=out[0], dcol=out[1])

    @classmethod
    def uniform(cls, drow: float, dcol: float, shape: tuple[int, int] = (26, 53)) -> "MotionModel":
        return cls(np.full(shape, drow, np.float32), np.full(shape, dcol, np.float32))

    def velocity(self, rows: np.ndarray, cols: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Bilinear velocity (rows/min, cols/min) at full-grid pixel positions."""
        by = (np.asarray(rows, np.float64) - _BLOCK_ORIGIN_PX) / _BLOCK_PX
        bx = (np.asarray(cols, np.float64) - _BLOCK_ORIGIN_PX) / _BLOCK_PX
        coords = np.vstack([np.ravel(by), np.ravel(bx)])
        dr = map_coordinates(self.drow, coords, order=1, mode="nearest").reshape(np.shape(rows))
        dc = map_coordinates(self.dcol, coords, order=1, mode="nearest").reshape(np.shape(rows))
        return dr, dc


def backtrack(model: MotionModel, rows: np.ndarray, cols: np.ndarray, leads_min: list[int],
              substep_min: float = SUBSTEP_MIN) -> tuple[np.ndarray, np.ndarray]:
    """Upstream positions of points after each lead (semi-Lagrangian backward trajectories).

    Integrates ``dx/dt = -V(x)`` with midpoint sub-steps, re-sampling the field
    along the path. Returns arrays shaped ``(len(leads), *rows.shape)``.
    """
    r = np.array(rows, dtype=np.float64, copy=True)
    c = np.array(cols, dtype=np.float64, copy=True)
    out_r = np.empty((len(leads_min),) + r.shape)
    out_c = np.empty_like(out_r)
    t = 0.0
    for i, lead in enumerate(leads_min):
        while t < lead - 1e-9:
            dt = min(substep_min, lead - t)
            vr, vc = model.velocity(r, c)
            mr, mc = r - 0.5 * dt * vr, c - 0.5 * dt * vc
            vr, vc = model.velocity(mr, mc)
            r -= dt * vr
            c -= dt * vc
            t += dt
        out_r[i] = r
        out_c[i] = c
    return out_r, out_c


# ── Neighbourhood sampling ───────────────────────────────────────────────────


@dataclass(frozen=True)
class DiscStats:
    dbz: float | None        # DBZ_PERCENTILE of the disc (None: no echo at that percentile)
    probability: float       # fraction of in-grid disc cells >= threshold
    inside: float            # fraction of the disc inside the grid


def disc_values(window: np.ndarray, r0: int, c0: int, row: float, col: float,
                ry: float, rx: float, nrows: int, ncols: int) -> tuple[np.ndarray, int]:
    """Values of the cells of an elliptical disc, from a dense *window* whose
    top-left is grid cell (r0, c0). Returns (in-grid values, total disc cells)."""
    rr = np.arange(math.floor(row - ry), math.ceil(row + ry) + 1)
    cc = np.arange(math.floor(col - rx), math.ceil(col + rx) + 1)
    in_disc = ((rr[:, None] - row) / max(ry, 0.5)) ** 2 + ((cc[None, :] - col) / max(rx, 0.5)) ** 2 <= 1.0
    if not in_disc.any():  # radius below a cell: nearest cell
        rr = np.array([int(round(row))]); cc = np.array([int(round(col))])
        in_disc = np.ones((1, 1), bool)
    total = int(in_disc.sum())
    inside_r = (rr >= 0) & (rr < nrows)
    inside_c = (cc >= 0) & (cc < ncols)
    mask = in_disc & inside_r[:, None] & inside_c[None, :]
    if not mask.any():
        return np.empty(0, np.float32), total
    sub = window[np.clip(rr - r0, 0, window.shape[0] - 1)][:, np.clip(cc - c0, 0, window.shape[1] - 1)]
    return sub[mask], total


def disc_stats(values: np.ndarray, total: int, threshold: float,
               percentile: float = DBZ_PERCENTILE) -> DiscStats:
    """Stats of a disc's composite values; 0 (sparse zero) means no echo."""
    if total <= 0 or values.size == 0:
        return DiscStats(None, 0.0, 0.0)
    echo = np.where(values != 0, values, -np.inf)
    q = float(np.percentile(echo, percentile, method="lower"))
    dbz = round(q, 1) if np.isfinite(q) and q > 0 else None
    prob = float(np.count_nonzero(echo >= threshold)) / values.size
    return DiscStats(dbz, prob, values.size / total)


# ── Precip type ──────────────────────────────────────────────────────────────


def precip_type_from_codes(codes: np.ndarray) -> PrecipType | None:
    types = [PRECIPFLAG_TYPES[c] for c in codes.astype(int).tolist() if c in PRECIPFLAG_TYPES]
    if not types:
        return None
    counts = Counter(types)
    n = len(types)
    if counts.get("hail", 0) / n >= 0.2:
        return "hail"
    if counts.get("rain", 0) / n >= 0.3 and counts.get("snow", 0) / n >= 0.3:
        return "mix"
    return counts.most_common(1)[0][0]  # type: ignore[return-value]


def intensity_of(dbz: float | None, ptype: PrecipType | None) -> Intensity:
    """Approximate intensity classes. Rain (Marshall-Palmer): 20 dBZ ≈ 0.6 mm/h,
    30 ≈ 2.7, 40 ≈ 11.5 mm/h. Snow returns are weaker for the same rate."""
    if dbz is None:
        return "none"
    if ptype == "snow":
        bands = (SNOW_PRECIP_DBZ, 25.0, 30.0)
    else:
        bands = (PRECIP_DBZ, 30.0, 40.0)
    if dbz < bands[0]:
        return "none"
    if dbz < bands[1]:
        return "light"
    if dbz < bands[2]:
        return "moderate"
    return "heavy"


# ── Forecast ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Step:
    minutes: int
    dbz: float | None
    probability: float
    intensity: Intensity


@dataclass(frozen=True)
class Forecast:
    steps: list[Step]
    precip_type: PrecipType | None


def _bbox_window(grid: sp.csr_matrix, rows: np.ndarray, cols: np.ndarray, pad_r: float,
                 pad_c: float) -> tuple[np.ndarray, int, int]:
    """Dense slice of *grid* covering all discs (never the full CONUS array)."""
    nrows, ncols = grid.shape
    r0 = int(max(0, math.floor(rows.min() - pad_r) - 1))
    r1 = int(min(nrows, math.ceil(rows.max() + pad_r) + 2))
    c0 = int(max(0, math.floor(cols.min() - pad_c) - 1))
    c1 = int(min(ncols, math.ceil(cols.max() + pad_c) + 2))
    if r1 <= r0 or c1 <= c0:
        return np.zeros((1, 1), np.float32), 0, 0
    return grid[r0:r1, c0:c1].toarray().astype(np.float32), r0, c0


def forecast_point(composite: sp.csr_matrix, geom: GridGeom, model: MotionModel, lat: float,
                   lon: float, flags: sp.csr_matrix | None = None,
                   horizon_min: int = HORIZON_MIN, step_min: int = STEP_MIN) -> Forecast:
    """Nowcast at (lat, lon). Steps whose disc is mostly outside the grid end the forecast."""
    row, col = geom.to_rc(lat, lon)
    leads = list(range(0, horizon_min + 1, step_min))
    tr, tc = backtrack(model, np.array([row]), np.array([col]), leads)
    tr, tc = tr[:, 0], tc[:, 0]
    ry_max, rx_max = radius_px(radius_km(horizon_min), lat)
    window, r0, c0 = _bbox_window(composite, tr, tc, ry_max, rx_max)

    # Precip type: PrecipFlag codes near the upstream points of the near-term leads.
    fwin = None
    if flags is not None:
        fry, frx = radius_px(PRECIPFLAG_RADIUS_KM, lat)
        near = [i for i, m in enumerate(leads) if m <= TYPE_LEADS_MIN]
        fwin = _bbox_window(flags, tr[near], tc[near], fry, frx)

    raw: list[tuple[int, np.ndarray, int, DiscStats, np.ndarray | None]] = []
    fry, frx = radius_px(PRECIPFLAG_RADIUS_KM, lat)
    for i, m in enumerate(leads):
        ry, rx = radius_px(radius_km(m), lat)
        vals, total = disc_values(window, r0, c0, tr[i], tc[i], ry, rx, geom.nrows, geom.ncols)
        stats = disc_stats(vals, total, PRECIP_DBZ)
        if stats.inside < MIN_INSIDE_FRACTION:
            break
        codes = None
        if fwin is not None and m <= TYPE_LEADS_MIN:
            codes, _ = disc_values(fwin[0], fwin[1], fwin[2], tr[i], tc[i], fry, frx,
                                   geom.nrows, geom.ncols)
        raw.append((m, vals, total, stats, codes))

    # Type over the wet near-term steps; if none are wet, over the near-term discs.
    wet_codes = [c for _, _, _, s, c in raw
                 if c is not None and s.dbz is not None and s.dbz >= SNOW_PRECIP_DBZ]
    pool = wet_codes or [c for *_, c in raw if c is not None]
    ptype = precip_type_from_codes(np.concatenate(pool)) if pool else None

    threshold = SNOW_PRECIP_DBZ if ptype == "snow" else PRECIP_DBZ
    steps: list[Step] = []
    for m, vals, total, s, _ in raw:
        prob = s.probability if threshold == PRECIP_DBZ else disc_stats(vals, total, threshold).probability
        steps.append(Step(m, s.dbz, round(prob, 2), intensity_of(s.dbz, ptype)))
    return Forecast(steps, ptype)


# ── Summary wording ──────────────────────────────────────────────────────────

_NOUN: dict[str | None, str] = {
    "rain": "Rain", "snow": "Snow", "hail": "Hail", "mix": "Rain and snow", None: "Precipitation",
}


def _is_wet(step: Step) -> bool:
    return step.intensity != "none"


def _clock(frame_dt: datetime, minutes: int, tz: ZoneInfo | None) -> str | None:
    if tz is None:
        return None
    t = (frame_dt + timedelta(minutes=minutes)).astimezone(tz)
    return f"{t.hour % 12 or 12}:{t.minute:02d}"


def summarize(steps: list[Step], ptype: PrecipType | None, frame_dt: datetime | None = None,
              tz: ZoneInfo | None = None, age_min: float = 0.0) -> str:
    """A short human summary of a forecast.

    Step minutes count from the radar frame; *age_min* (how old the frame is)
    is subtracted so "in ~15 min" is relative to now. Clock times need *tz*.
    """
    def rel(m: int) -> int:
        return max(1, int(round(m - age_min)))

    noun = _NOUN.get(ptype, "Precipitation")
    if not steps:
        return "No radar coverage here"
    horizon = steps[-1].minutes
    span = "the next hour" if horizon >= 60 else f"the next {horizon} min"
    wet = [_is_wet(s) for s in steps]

    if wet[0]:
        heavy = steps[0].intensity == "heavy"
        label = f"Heavy {noun.lower()}" if heavy else noun
        if all(wet):
            return f"{label} continuing for {span}"
        end_i = wet.index(False)
        end = steps[end_i].minutes
        if any(wet[end_i:]):
            back = steps[end_i + wet[end_i:].index(True)].minutes
            return f"{label} stopping in ~{rel(end)} min, back in ~{rel(back)} min"
        clock = _clock(frame_dt, end, tz) if frame_dt else None
        if heavy:
            return f"{label} for the next {rel(end)} min" + (f", ending ~{clock}" if clock else "")
        return f"{label} ending in ~{rel(end)} min" + (f" (~{clock})" if clock else "")

    if any(wet):
        i = wet.index(True)
        start = steps[i].minutes
        # The onset step is only just over the threshold by construction, so
        # confidence is judged over the first steps of the wet spell.
        spell = steps[i:i + 3]
        heavy = any(st.intensity == "heavy" for st in spell)
        label = f"Heavy {noun.lower()}" if heavy else noun
        if max(st.probability for st in spell) >= LIKELY_PROB:
            verb = "starting in" if start <= 20 else "likely in"
        else:
            verb = "possible in"
        return f"{label} {verb} ~{rel(start)} min"

    if max(s.probability for s in steps) >= CHANCE_PROB:
        return f"Slight chance of {noun.lower()} in {span}"
    return f"No precipitation expected in {span}"


# ── Data access (pipeline outputs, read-only) ────────────────────────────────


class NowcastUnavailable(Exception):
    pass


@dataclass(frozen=True)
class FrameInputs:
    timestamp: str
    rev: int
    composite: sp.csr_matrix
    geom: GridGeom
    model: MotionModel
    motion_key: tuple


def _parse_iso(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def pick_baseline_pairs(timestamps: list[str], newest_index: int,
                        baselines_min: tuple[int, ...]) -> list[tuple[str, float]]:
    """Older frames (timestamp, seconds before the newest) closest to each baseline.

    The stored per-frame motion fields are 2-min pairs at 8× subsampling
    (quantised to 0.08° per interval before sub-pixel refinement). Matching
    across a longer baseline divides the displacement error by the baseline,
    so the nowcast computes its own fields over 10-30 min.
    """
    newest_dt = _parse_iso(timestamps[newest_index])
    out: list[tuple[str, float]] = []
    for b in baselines_min:
        best, best_d = None, None
        for ts in timestamps[:newest_index]:
            age = (newest_dt - _parse_iso(ts)).total_seconds()
            d = abs(age - b * 60)
            if d <= BASELINE_TOLERANCE_S and (best_d is None or d < best_d):
                best, best_d = (ts, age), d
        if best is not None and best not in out:
            out.append(best)
    return out


def baseline_fields(newest: np.ndarray, older: list[tuple[np.ndarray, float]]) -> list[MotionField]:
    """Motion fields from each older composite to the newest (dense, sparse zero = no echo)."""
    from .motion import compute_motion_field

    fields = []
    for comp, age_s in older:
        u, v, conf = compute_motion_field(comp, newest)
        fields.append(MotionField(u, v, conf, interval_s=age_s))
    return fields


_model_cache: dict[tuple, MotionModel] = {}
_model_lock = threading.Lock()


def _latest_inputs() -> FrameInputs:
    from .cache import tilt_cache
    from . import disk_cache

    entries = [e for e in disk_cache.list_tilt_grid_timestamps()
               if e.get("timestamp") and e.get("has_composite")]
    if not entries:
        raise NowcastUnavailable("No radar frame yet")
    newest = entries[-1]
    ts = newest["timestamp"]
    entry = tilt_cache.get(ts)
    if entry is None or entry.get("composite") is None:
        raise NowcastUnavailable("No radar frame yet")
    composite = entry["composite"]
    rev = int(newest.get("rev") or 0)

    timestamps = [e["timestamp"] for e in entries]
    revs = {e["timestamp"]: int(e.get("rev") or 0) for e in entries}
    pairs = pick_baseline_pairs(timestamps, len(timestamps) - 1, MOTION_BASELINES_MIN)
    if not pairs:
        raise NowcastUnavailable("No motion field yet")
    key = (ts, rev) + tuple((p, revs.get(p, 0)) for p, _ in pairs)

    with _model_lock:  # one computation per frame; concurrent requests wait for it
        model = _model_cache.get(key)
        if model is None:
            from .pipeline import _decode_sem

            # Four dense CONUS composites (~100 MB each) are alive here: take a
            # decode slot so this shares the pipeline's memory budget instead of
            # stacking on top of a 0.005° product decode.
            with _decode_sem:
                older = []
                for p, age in pairs:
                    e = tilt_cache.get(p)
                    if e is not None and e.get("composite") is not None:
                        older.append((e["composite"].toarray(), age))
                if not older:
                    raise NowcastUnavailable("No motion field yet")
                model = MotionModel.from_fields(baseline_fields(composite.toarray(), older))
                del older
            _model_cache.clear()
            _model_cache[key] = model

    geom = GridGeom.from_meta(entry.get("meta") or {}, composite.shape)
    return FrameInputs(ts, rev, composite, geom, model, key)


def built_model() -> MotionModel | None:
    """The motion model of the newest frame that has one, without waiting for or starting a build."""
    ready = _ready
    if ready is not None:
        return ready.inputs.model
    return next(iter(list(_model_cache.values())), None)


# PrecipFlag: one decoded grid (codes > 0 as sparse int8), refreshed per frame.
_flag_lock = threading.Lock()
_flag_state: dict = {"frame": None, "key": None, "grid": None, "checked": 0.0}
FLAG_RETRY_S = 60.0


def _decode_precipflag(key: str, offline: bool) -> sp.csr_matrix | None:
    from .grib2.decoder import decode_grib2
    from .mrms import fetch_raw
    from .pipeline import _decode_sem

    raw_gz = fetch_raw(key, allow_download=not offline)
    with _decode_sem:  # shared GRIB2 decode budget (memory)
        md, grid = decode_grib2(gzip.decompress(raw_gz))
    if int(md.get("Nj", 0)) != 3500 or int(md.get("Ni", 0)) != 7000:
        logger.warning("PrecipFlag %s: unexpected grid %sx%s", key, md.get("Nj"), md.get("Ni"))
        return None
    codes = np.nan_to_num(grid, nan=0.0)
    codes[codes < 0] = 0  # -3 no coverage, -1 missing
    return sp.csr_matrix(codes.astype(np.int8))


def _find_precipflag_key(frame_ts: str, offline: bool) -> str | None:
    from . import disk_cache
    from .mrms import list_keys_since
    from .pipeline import _stamp_dt, _stamp_from_key

    frame_dt = _parse_iso(frame_ts)
    since = frame_dt - timedelta(seconds=PRECIPFLAG_MATCH_S)
    keys = (disk_cache.list_raw_product_keys(PRECIPFLAG_PRODUCT) if offline
            else list_keys_since(PRECIPFLAG_PRODUCT, since))
    best, best_d = None, None
    for k in keys:
        stamp = _stamp_from_key(k)
        if not stamp:
            continue
        d = abs((_stamp_dt(stamp) - frame_dt).total_seconds())
        if d <= PRECIPFLAG_MATCH_S and (best_d is None or d < best_d):
            best, best_d = k, d
    return best


def get_precipflag(frame_ts: str) -> tuple[str | None, sp.csr_matrix | None]:
    """PrecipFlag nearest the frame (cached; failures retried after FLAG_RETRY_S)."""
    import os

    offline = os.getenv("DEV_MODE", "").lower() in ("1", "true", "yes")
    with _flag_lock:
        st = _flag_state
        if st["frame"] == frame_ts and (st["grid"] is not None
                                        or time.monotonic() - st["checked"] < FLAG_RETRY_S):
            return st["key"], st["grid"]
        key, grid = None, None
        try:
            key = _find_precipflag_key(frame_ts, offline)
            if key is not None:
                grid = _decode_precipflag(key, offline)
        except Exception:
            logger.warning("PrecipFlag unavailable for %s", frame_ts, exc_info=True)
            grid = None
        if grid is None:
            key = None
        st.update(frame=frame_ts, key=key, grid=grid, checked=time.monotonic())
        return key, grid


# ── Warm-up ──────────────────────────────────────────────────────────────────

WARM_FLAG_TRIES = 3


@dataclass(frozen=True)
class Ready:
    """A frame whose model and PrecipFlag lookup are done: servable without waiting."""

    inputs: FrameInputs
    flag_key: str | None
    flags: sp.csr_matrix | None

    @property
    def frame(self) -> tuple[str, int]:
        return self.inputs.timestamp, self.inputs.rev


# How much newer the published frame may be while requests still get the ready
# one: covers the seconds its warm-up takes (frames are ~2 min apart).
HANDOVER_MAX_S = 300.0
_ready: Ready | None = None
_ready_lock = threading.Lock()


def _set_ready(ready: Ready) -> None:
    """Publish *ready* unless a newer frame (or a rebuild of this one) already is."""
    global _ready
    with _ready_lock:
        if _ready is None or ready.frame >= _ready.frame:
            _ready = ready


def _drop_ready(frame: tuple[str, int] | None = None) -> None:
    """Send requests back to computing for themselves (only if *frame* is the ready one, when given)."""
    global _ready
    with _ready_lock:
        if frame is None or (_ready is not None and _ready.frame == frame):
            _ready = None


def _ready_for_request() -> Ready | None:
    """The newest frame if it is ready, else the one before it while the newest is being prepared."""
    ready = _ready
    newest = _newest_timestamp() if ready is not None else None
    if ready is None or newest is None:
        return None
    behind_s = (_parse_iso(newest) - _parse_iso(ready.inputs.timestamp)).total_seconds()
    return ready if 0 <= behind_s <= HANDOVER_MAX_S else None


def _newest_timestamp() -> str | None:
    from .pipeline import _published_entries

    entries = _published_entries()
    return entries[-1]["timestamp"] if entries else None


def warm() -> None:
    """Build the newest frame's motion model and PrecipFlag so no request waits for them.

    Requests keep getting the previous frame until this one is ready. Without a
    previous one (after a start) they wait for this computation on the same locks
    instead of repeating it. If it fails, or PrecipFlag never comes, requests
    compute (and retry) for themselves. A fresh frame's
    PrecipFlag may not be published yet: look again every ``FLAG_RETRY_S`` while
    the frame is still the newest. Never raises.
    """
    try:
        inputs = _latest_inputs()
        ts = inputs.timestamp
        for attempt in range(WARM_FLAG_TRIES):
            if attempt:
                time.sleep(FLAG_RETRY_S + 1)
                if _newest_timestamp() != ts:
                    return  # the newer frame has its own warm-up
            ready = Ready(inputs, *get_precipflag(ts))
            _set_ready(ready)
            if ready.flags is not None:
                return
        _drop_ready(ready.frame)
    except NowcastUnavailable as exc:
        _drop_ready()
        logger.info("Nowcast warm-up skipped: %s", exc)
    except Exception:
        _drop_ready()
        logger.exception("Nowcast warm-up failed")


def start_warm() -> threading.Thread:
    """Run :func:`warm` in a background thread (called after frames were built).

    Lock order is ``_model_lock`` / ``_flag_lock`` → ``_decode_sem``, one slot
    at a time; nothing holding a decode slot takes the nowcast locks."""
    def run() -> None:
        from . import freezing

        warm()
        freezing.latest(wait=True)  # never raises; looks for a newer file every 10 min

    t = threading.Thread(target=run, daemon=True, name="nowcast-warm")
    t.start()
    return t


# ── API ──────────────────────────────────────────────────────────────────────


class NowcastStep(BaseModel):
    minutes: int = Field(description="Lead time in minutes from the radar frame")
    dbz: float | None = Field(description="Representative reflectivity (dBZ); null = no echo")
    probability: float = Field(description="Fraction (0-1) of the neighbourhood with precipitation")
    intensity: Intensity


class NowcastResponse(BaseModel):
    issued: str = Field(description="When this forecast was computed (ISO UTC)")
    frame_timestamp: str = Field(description="Radar frame the forecast starts from (ISO UTC)")
    lat: float
    lon: float
    step_min: int
    horizon_min: int
    steps: list[NowcastStep]
    precip_type: PrecipType | None = Field(
        description="From MRMS PrecipFlag near the point (next ~30 min); null = unknown/none",
    )
    summary: str
    coverage: RadarCoverage | None = Field(
        None, description="What radar can't see here: a dry forecast covers only the air it sees; null = unknown")


router = APIRouter(prefix="/api/radar", tags=["radar"])

_response_cache: OrderedDict[tuple, Forecast] = OrderedDict()
_response_lock = threading.Lock()
RESPONSE_CACHE_SIZE = 4096


def _resolve_tz(tz: str | None) -> ZoneInfo | None:
    if not tz:
        return None
    try:
        return ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError):
        return None


def _coverage(lat: float, lon: float) -> RadarCoverage | None:
    try:
        return coverage_at(lat, lon)
    except Exception:  # an extra: never fails the forecast
        logger.warning("Radar coverage unavailable", exc_info=True)
        return None


def build_nowcast(lat: float, lon: float, tz: str | None = None) -> dict:
    ready = _ready_for_request()
    try:
        inputs = ready.inputs if ready is not None else _latest_inputs()
    except NowcastUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not inputs.geom.contains(lat, lon):
        raise HTTPException(status_code=400, detail="Location is outside the MRMS radar grid")

    flag_key, flags = (ready.flag_key, ready.flags) if ready is not None else get_precipflag(inputs.timestamp)
    rlat, rlon = round(lat, 2), round(lon, 2)
    key = (inputs.timestamp, inputs.rev, inputs.motion_key, flag_key, rlat, rlon)
    with _response_lock:
        fc = _response_cache.get(key)
        if fc is not None:
            _response_cache.move_to_end(key)
    if fc is None:
        fc = forecast_point(inputs.composite, inputs.geom, inputs.model, rlat, rlon, flags)
        with _response_lock:
            _response_cache[key] = fc
            while len(_response_cache) > RESPONSE_CACHE_SIZE:
                _response_cache.popitem(last=False)

    issued = datetime.now(timezone.utc).replace(microsecond=0)
    frame_dt = _parse_iso(inputs.timestamp)
    age_min = max(0.0, (issued - frame_dt).total_seconds() / 60.0)
    return {
        "issued": issued.isoformat().replace("+00:00", "Z"),
        "frame_timestamp": inputs.timestamp,
        "lat": rlat,
        "lon": rlon,
        "step_min": STEP_MIN,
        "horizon_min": fc.steps[-1].minutes if fc.steps else 0,
        "steps": [s.__dict__ for s in fc.steps],
        "precip_type": fc.precip_type,
        # Frames are 2-4 min old live; much older (DEV data) is not "now".
        "summary": summarize(fc.steps, fc.precip_type, frame_dt, _resolve_tz(tz),
                             age_min if age_min < 15 else 0.0),
        "coverage": _coverage(rlat, rlon),
    }


@router.get("/nowcast", response_model=NowcastResponse)
def radar_nowcast(
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    tz: str | None = Query(None, description="IANA time zone for clock times in the summary"),
):
    """Precipitation nowcast for the next hour at a point (radar extrapolation)."""
    return build_nowcast(lat, lon, tz)


def clear_caches() -> None:
    _drop_ready()
    with _response_lock:
        _response_cache.clear()
    with _model_lock:
        _model_cache.clear()
    with _flag_lock:
        _flag_state.update(frame=None, key=None, grid=None, checked=0.0)

"""
Slice lines worth looking at in a map view: ``GET /api/radar/slices/suggest``.

Storm cells and bands come from the frame's composite; each proposed line is then sampled from the
frame's volume at the slice's own points and measured (``facts_slice``), so a line is only offered
for what its slice really shows. Echo that looks like a terrain return or clutter is never offered.
Choice and thresholds: docs/MRMS.md (Suggested slices).

Which line is offered should not change from frame to frame, so bearings are rounded and a cell's
line follows the motion unless another direction shows clearly more.
"""

from __future__ import annotations

import logging
import math
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field
from scipy.ndimage import gaussian_filter, label

from .. import terrain
from ..volume import CHUNK, EARTH_RADIUS_KM, VolumeReader, section_line
from .facts_slice import line_facts

logger = logging.getLogger(__name__)

MAX_SUGGESTIONS = 3
DEADLINE_S = 0.3
MAX_BOX_KM = 400.0
MIN_KM, MAX_KM, MARGIN_KM = 30.0, 150.0, 15.0   # line length; echo-free margin past the echo on each side
BEARING_STEP = 15

CELL_DBZ, CELL_MIN_CELLS = (35.0, 50.0), 4      # 50: the cores inside one long line of storms
MAX_CELLS = 6
BAND_DBZ, BAND_SNOW_DBZ, BAND_KM2 = 20.0, 15.0, 100.0
BAND_MAX_STRONG = 0.25                          # more of it at CELL_DBZ: storms, not a band
CELL_DEPTH_M = 1000                             # of unbroken CELL_DBZ[0] at the peak; ground returns: 0-750 m
BAND_DEPTH_DBZ, BAND_DEPTH_M = 10.0, 500
SNOW_CODE = 3                                   # PrecipFlag

PLACE_KM = 100.0
RELIEF_M = 500                                  # less height difference along the line: nothing to see
FLOW_ECHO = 0.1
MIN_SPEED_KMH = 10.0                            # slower motion has no reliable direction

SAME_STORM_KM = 15.0                            # a storm this close to a line is on it
DUPLICATE_KM, DUPLICATE_DEG = 20.0, 20.0        # near-duplicate: middles and bearings this close
SWITCH_MARGIN = 0.05                            # score by which another bearing must beat the default one

KM_PER_DEG = math.radians(1) * EARTH_RADIUS_KM
Kind = Literal["core", "across", "band", "place_terrain", "place_flow"]


class SliceSuggestion(BaseModel):
    id: str = Field(description="Stable from frame to frame for the same kind of line")
    kind: Kind = Field(description="core: through the strongest storm; across: across another storm; band: across a "
                                   "wide area of light precipitation; place_terrain / place_flow: through lat/lon along "
                                   "the steepest terrain slope / along the motion")
    lat1: float = Field(description="Western end (southern for a north-south line)")
    lon1: float
    lat2: float
    lon2: float
    length_km: float
    max_dbz: float | None = Field(description="Strongest echo on the slice; null = none, or it looks like clutter")
    top18_m: int | None = Field(description="Height of the highest 18 dBZ echo, metres above sea level")
    score: float = Field(description="0 to 1, for ordering only")


class SliceSuggestions(BaseModel):
    timestamp: str
    suggestions: list[SliceSuggestion] = Field(description="Best first, at most 3; empty when nothing is worth a slice")


# ── Geometry ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Box:
    west: float
    south: float
    east: float
    north: float

    def contains(self, lat: float, lon: float) -> bool:
        return self.south <= lat <= self.north and self.west <= lon <= self.east

    def clip(self, other: "Box") -> "Box | None":
        b = Box(max(self.west, other.west), max(self.south, other.south),
                min(self.east, other.east), min(self.north, other.north))
        return b if b.west < b.east and b.south < b.north else None

    def limited(self, centre: tuple[float, float] | None) -> "Box":
        """At most MAX_BOX_KM a side, around *centre* or its own, moved to stay inside itself."""
        lat, lon = centre or ((self.south + self.north) / 2, (self.west + self.east) / 2)
        half_lat = MAX_BOX_KM / 2 / KM_PER_DEG
        half_lon = half_lat / math.cos(math.radians(lat))

        def side(lo: float, hi: float, mid: float, half: float) -> tuple[float, float]:
            if hi - lo <= 2 * half:
                return lo, hi
            mid = min(max(mid, lo + half), hi - half)
            return mid - half, mid + half

        south, north = side(self.south, self.north, lat, half_lat)
        west, east = side(self.west, self.east, lon, half_lon)
        return Box(west, south, east, north)


def _grid_box(vol: VolumeReader) -> Box:
    return Box(vol.west, vol.north - (vol.nj - 1) * vol.dj, vol.west + (vol.ni - 1) * vol.di, vol.north)


def round_bearing(bearing: float) -> int:
    """To BEARING_STEP, as a direction of a line: 0..165, so lines run west to east (0: south to north)."""
    return round(bearing / BEARING_STEP) * BEARING_STEP % 180


def _offset_km(lat: float, lon: float, lats, lons) -> tuple[np.ndarray, np.ndarray]:
    """(east, north) km of points from a point; good to ~1 % over 100 km."""
    lats, lons = np.asarray(lats, float), np.asarray(lons, float)
    return (lons - lon) * KM_PER_DEG * np.cos(np.radians((lats + lat) / 2)), (lats - lat) * KM_PER_DEG


def _along(lat: float, lon: float, bearing: float, km: float) -> tuple[float, float]:
    north, east = km * math.cos(math.radians(bearing)), km * math.sin(math.radians(bearing))
    lat2 = lat + north / KM_PER_DEG
    return lat2, lon + east / (KM_PER_DEG * math.cos(math.radians((lat + lat2) / 2)))


def _reach(lat: float, lon: float, bearing: float, box: Box) -> tuple[float, float]:
    """How far (km, <= 0 and >= 0) the line runs back and ahead of a point before it leaves *box*."""
    east, north = math.sin(math.radians(bearing)), math.cos(math.radians(bearing))
    back, ahead = -math.inf, math.inf
    # The width in km is taken where it is smallest, so an end never falls outside.
    cos = min(math.cos(math.radians(box.south)), math.cos(math.radians(box.north)))
    for speed, lo, hi in ((north, (box.south - lat) * KM_PER_DEG, (box.north - lat) * KM_PER_DEG),
                          (east, (box.west - lon) * KM_PER_DEG * cos, (box.east - lon) * KM_PER_DEG * cos)):
        if abs(speed) > 1e-9:
            a, b = sorted((lo / speed, hi / speed))
            back, ahead = max(back, a), min(ahead, b)
    return min(back, 0.0), max(ahead, 0.0)


@dataclass(frozen=True)
class Line:
    lat1: float
    lon1: float
    lat2: float
    lon2: float
    bearing: int


def fit_line(lat: float, lon: float, bearing: int, back_km: float, ahead_km: float, box: Box, grid: Box) -> Line | None:
    """The line through a point, *back_km* and *ahead_km* long on either side, cut to *box*.

    What is left shorter than MIN_KM is lengthened: inside the box first, then beyond it, but never
    off the *grid* (None if it can't be).
    """
    inside = _reach(lat, lon, bearing, box)
    a, b = max(-back_km, inside[0]), min(ahead_km, inside[1])
    shortest = MIN_KM + 0.1  # a little over: the ends are rounded
    for lo, hi in (inside, _reach(lat, lon, bearing, grid)):
        b = max(b, min(hi, b + (shortest - (b - a)) / 2))
        a = min(a, max(lo, b - shortest))
        b = max(b, min(hi, a + shortest))
    if b - a < MIN_KM:
        return None
    p, q = _along(lat, lon, bearing, a), _along(lat, lon, bearing, b)
    return Line(*(round(x, 3) for x in (*p, *q)), bearing)


def _distance_km(line: Line, lat: float, lon: float) -> float:
    """From a point to the nearest point of the line."""
    (x1, x2), (y1, y2) = _offset_km(lat, lon, [line.lat1, line.lat2], [line.lon1, line.lon2])
    dx, dy = x2 - x1, y2 - y1
    t = min(1.0, max(0.0, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy)))
    return math.hypot(x1 + t * dx, y1 + t * dy)


# ── Echo on the map ──────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Window:
    """The box's part of the composite. dBZ, 0 = none; *snow* = PrecipFlag says snow."""

    dbz: np.ndarray
    snow: np.ndarray | None
    row0: int
    col0: int
    north: float
    west: float
    cell_deg: float

    def lat(self, r):
        return self.north - (self.row0 + r) * self.cell_deg

    def lon(self, c):
        return self.west + (self.col0 + c) * self.cell_deg


@dataclass(frozen=True)
class Echo:
    """A storm cell or band: where its line goes through, and all its map cells."""

    lat: float
    lon: float
    lats: np.ndarray
    lons: np.ndarray
    strength: float       # what at least CELL_MIN_CELLS map cells reach: one odd cell doesn't make a storm
    core: np.ndarray      # indices of the cells that have to be deep (is_deep)


def find_cells(w: Window) -> list[Echo]:
    """Connected echo at CELL_DBZ, strongest first."""
    out = []
    for threshold in CELL_DBZ:
        patch, n = label(w.dbz >= threshold, np.ones((3, 3)))
        r, c = np.nonzero(patch)
        # Grouped by patch, strongest cell first within each.
        order = np.lexsort((-w.dbz[r, c], patch[r, c]))
        r, c = r[order], c[order]
        for part in np.split(np.arange(r.size), np.flatnonzero(np.diff(patch[r, c])) + 1):
            if part.size < CELL_MIN_CELLS:
                continue
            pr, pc = r[part], c[part]
            values = w.dbz[pr, pc]
            at_peak = np.flatnonzero(np.hypot(*_offset_km(w.lat(pr[0]), w.lon(pc[0]), w.lat(pr), w.lon(pc))) <= 2)
            out.append(Echo(float(w.lat(pr[0])), float(w.lon(pc[0])), w.lat(pr), w.lon(pc),
                            float(values[CELL_MIN_CELLS - 1]), at_peak[:5]))
    return sorted(out, key=lambda e: (-e.strength, -e.lats.size))


def find_bands(w: Window, place: tuple[float, float] | None) -> list[Echo]:
    """The two largest wide areas of light precipitation. Their line goes through the cell nearest the
    place, if that is within 50 km, else nearest their centre."""
    wet = w.dbz >= BAND_DBZ
    if w.snow is not None:
        wet |= w.snow & (w.dbz >= BAND_SNOW_DBZ)
    patch, n = label(wet, np.ones((3, 3)))
    if n == 0:
        return []
    area = np.bincount(patch.ravel())
    area[0] = 0
    out = []
    for i in np.argsort(-area, kind="stable")[:2]:
        r, c = np.nonzero(patch == i) if area[i] else (np.zeros(0, int), np.zeros(0, int))
        if r.size == 0:
            continue
        lats, lons, dbz = w.lat(r), w.lon(c), w.dbz[r, c]
        cell_km2 = (w.cell_deg * KM_PER_DEG) ** 2 * math.cos(math.radians(float(lats.mean())))
        if r.size * cell_km2 < BAND_KM2 or (dbz >= CELL_DBZ[0]).mean() > BAND_MAX_STRONG:
            continue
        d = np.hypot(*_offset_km(*place, lats, lons)) if place else None
        if d is None or d.min() > 50:
            d = np.hypot(*_offset_km(float(lats.mean()), float(lons.mean()), lats, lons))
        at = int(d.argmin())
        out.append(Echo(float(lats[at]), float(lons[at]), lats, lons, float(np.median(dbz)),
                        np.argsort(-dbz, kind="stable")[:r.size // 10][::max(1, r.size // 400)]))
    return out


def long_axis(echo: Echo) -> float | None:
    """Bearing of the echo's long axis (within 75 km of its line's point); None when it is about round."""
    x, y = _offset_km(echo.lat, echo.lon, echo.lats, echo.lons)
    near = np.hypot(x, y) <= 75
    if near.sum() < 3:
        return None
    values, vectors = np.linalg.eigh(np.cov(x[near], y[near]))
    if values[1] < 1.5 ** 2 * max(values[0], 1e-6):
        return None
    return math.degrees(math.atan2(vectors[0, 1], vectors[1, 1])) % 180


def _extent(echo: Echo, bearing: int) -> tuple[float, float]:
    """The echo's reach back and ahead along a line through its point, with the margin, to 5 km."""
    x, y = _offset_km(echo.lat, echo.lon, echo.lats, echo.lons)
    s, c = math.sin(math.radians(bearing)), math.cos(math.radians(bearing))
    along = (x * s + y * c)[np.abs(x * c - y * s) <= 1.0]
    out = []
    for reach in (-along.min(initial=0.0), along.max(initial=0.0)):
        out.append(min(MAX_KM / 2, math.ceil((reach + MARGIN_KM) / 5) * 5))
    return out[0], out[1]


# ── Terrain ──────────────────────────────────────────────────────────────────


def slope_bearing(lat: float, lon: float) -> int | None:
    """Direction across the terrain within 50 km of a place; None where the ground is nearly flat."""
    step, half = 2.0, PLACE_KM / 2
    km = np.arange(-half, half + step, step)
    lats = lat + km[::-1] / KM_PER_DEG
    lons = lon + km / (KM_PER_DEG * math.cos(math.radians(lat)))
    la, lo = np.meshgrid(lats, lons, indexing="ij")
    ground = gaussian_filter(terrain.heights_m(la.ravel(), lo.ravel()).reshape(la.shape), 2)
    down, east = np.gradient(ground)
    inside = np.hypot(*np.meshgrid(km, km)) <= half
    east, north = east[inside], -down[inside]
    # The axis most of the slopes share (a crest slopes both ways, so directions can't be averaged).
    bearing = round_bearing(math.degrees(0.5 * math.atan2(2 * (east * north).sum(), (north**2 - east**2).sum())))
    lats, lons, _ = section_line(*_along(lat, lon, bearing, -half), *_along(lat, lon, bearing, half))
    low, high = np.percentile(terrain.heights_m(lats, lons), (5, 95))
    return bearing if high - low >= RELIEF_M else None


# ── Measuring lines ──────────────────────────────────────────────────────────


class Blocks:
    """Volume cells at points, like ``VolumeReader.sample``, but each chunk is decompressed once
    however many lines cross it."""

    def __init__(self, vol: VolumeReader) -> None:
        self.vol = vol
        self._chunks: dict[tuple[int, int], np.ndarray] = {}

    def sample(self, lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
        row = np.round((self.vol.north - lats) / self.vol.dj).astype(np.int64)
        col = np.round((lons - self.vol.west) / self.vol.di).astype(np.int64)
        out = np.empty((len(self.vol.levels), row.size), dtype=np.uint8)
        cr, cc = row // CHUNK, col // CHUNK
        for key in sorted(set(zip(cr.tolist(), cc.tolist()))):
            if key not in self._chunks:
                cells = np.arange(CHUNK)
                self._chunks[key] = self.vol.read_grid(key[0] * CHUNK + cells, key[1] * CHUNK + cells,
                                                       range(len(self.vol.levels)))
            at = np.flatnonzero((cr == key[0]) & (cc == key[1]))
            out[:, at] = self._chunks[key][:, row[at] % CHUNK, col[at] % CHUNK]
        return out


def is_deep(blocks: Blocks, echo: Echo, dbz: float, depth_m: float) -> bool:
    """Whether at least half of the echo's core has *dbz* over an unbroken *depth_m*.

    Terrain returns and ground clutter don't, however strong. For a storm the depth of the strong echo
    counts, not of any echo: a hilltop also shows up inside real snow or rain.
    """
    strong = blocks.sample(echo.lats[echo.core], echo.lons[echo.core]) >= (dbz + 30) * 2
    depth = np.zeros(strong.shape[1])
    base = np.full(strong.shape[1], np.inf)
    for height, level in zip(blocks.vol.heights_m, strong):
        base = np.where(level, np.minimum(base, height), np.inf)
        depth = np.maximum(depth, np.where(level, height - base, 0.0))
    return float((depth >= depth_m).mean()) >= 0.5


@dataclass(frozen=True)
class Candidate:
    kind: Kind
    line: Line
    length_km: float
    max_dbz: float | None
    top18_m: int | None
    score: float
    peak: tuple[float, float] | None  # where the strongest echo on the line is
    echo_fraction: float


def test_line(kind: Kind, line: Line, blocks: Blocks, place: tuple[float, float] | None) -> Candidate | None:
    """Measure and score a line. None when its strongest echo looks like clutter, except for the terrain
    line, which is offered for the terrain and then reports no echo."""
    lats, lons, length_km = section_line(line.lat1, line.lon1, line.lat2, line.lon2)
    facts, extra = line_facts(blocks.sample(lats, lons), blocks.vol.heights_m, lats, lons, length_km)
    flags, max_dbz, top18 = facts["flags"], facts["max_dbz"], facts["top18_m"]
    clutter = flags["terrain_return_suspect"] is not False
    if clutter and kind != "place_terrain":
        return None
    score, peak = 0.0, None
    if clutter:
        max_dbz = top18 = None
    if max_dbz is not None:
        def part(value: float, low: float, high: float) -> float:
            return min(1.0, max(0.0, (value - low) / (high - low)))

        at = round(facts["max_dist_km"] / length_km * (lats.size - 1))
        peak = float(lats[at]), float(lons[at])
        score += (0.30 * part(max_dbz, 35, 65)
                  + 0.20 * part(extra["top18_agl_m"] or 0, 3000, 15000)
                  + 0.20 * bool(flags["overhang"] or flags["bright_band"])
                  + 0.15 * extra["seen_low_fraction"])
        if facts["echo_fraction"] < 0.1:
            score -= 0.15
    if place:
        score += 0.15 * max(0.0, 1 - _distance_km(line, *place) / 50)
    return Candidate(kind, line, length_km, max_dbz, top18, max(0.0, score), peak, facts["echo_fraction"])


# ── Proposing and choosing ───────────────────────────────────────────────────


def _proposals(w: Window, blocks: Blocks, box: Box, grid: Box, place: tuple[float, float] | None,
               motion: Callable[[float, float], int | None]) -> Iterator[tuple[object, bool, Candidate | None]]:
    """(what the line is for, whether it is its default line, the tested line), most useful first.
    Rejected ones come as None, so the caller can stop at any time."""
    def tested(kind: Kind, lat: float, lon: float, bearing: int, back: float, ahead: float) -> Candidate | None:
        line = fit_line(lat, lon, bearing, back, ahead, box, grid)
        return test_line(kind, line, blocks, place) if line else None

    if place:
        slope = slope_bearing(*place)
        if slope is not None:
            yield "terrain", True, tested("place_terrain", *place, slope, PLACE_KM / 2, PLACE_KM / 2)

    cells: list[tuple[Echo, int]] = []
    for echo in find_cells(w):
        if len(cells) == MAX_CELLS:
            break
        if any(np.hypot(*_offset_km(e.lat, e.lon, echo.lat, echo.lon)) < SAME_STORM_KM for e, _ in cells):
            continue
        if not is_deep(blocks, echo, CELL_DBZ[0], CELL_DEPTH_M):
            yield None, True, None
            continue
        axis = long_axis(echo)
        # Along the motion a slice shows the storm's front and back; without it, across a line of storms.
        bearing = motion(echo.lat, echo.lon)
        if bearing is None:
            bearing = 90 if axis is None else round_bearing(axis + 90)
        cells.append((echo, bearing))
        yield len(cells), True, tested("across", echo.lat, echo.lon, bearing, *_extent(echo, bearing))

    for i, echo in enumerate(find_bands(w, place)):
        if not is_deep(blocks, echo, BAND_DEPTH_DBZ, BAND_DEPTH_M):
            continue
        axis = long_axis(echo)
        bearing = motion(echo.lat, echo.lon) if axis is None else round_bearing(axis + 90)
        bearing = 90 if bearing is None else bearing
        yield f"band{i}", True, tested("band", echo.lat, echo.lon, bearing, *_extent(echo, bearing))

    if place and (flow := motion(*place)) is not None:
        c = tested("place_flow", *place, flow, PLACE_KM / 2, PLACE_KM / 2)
        if c and c.echo_fraction >= FLOW_ECHO and c.max_dbz is not None and c.max_dbz >= BAND_SNOW_DBZ:
            yield "flow", True, c

    for turn in (90, 45, 135):
        for n, (echo, bearing) in enumerate(cells, 1):
            other = (bearing + turn) % 180
            yield n, False, tested("across", echo.lat, echo.lon, other, *_extent(echo, other))


def _duplicate(a: Candidate, b: Candidate) -> bool:
    turn = abs(a.line.bearing - b.line.bearing)
    mid = [((c.line.lat1 + c.line.lat2) / 2, (c.line.lon1 + c.line.lon2) / 2) for c in (a, b)]
    return min(turn, 180 - turn) <= DUPLICATE_DEG and np.hypot(*_offset_km(*mid[0], *mid[1])) <= DUPLICATE_KM


def is_place(c: Candidate) -> bool:
    return c.kind in ("place_terrain", "place_flow")


def choose(best: dict[object, Candidate]) -> list[Candidate]:
    """At most MAX_SUGGESTIONS, best first: no near-duplicates, one line per storm and area. A place line
    may cross a storm that has its own line, but no storm gets three. One place is kept for a place line."""
    storms = sorted(k for k in best if isinstance(k, int))
    if storms:  # numbered strongest first
        best = {**best, storms[0]: replace(best[storms[0]], kind="core")}

    def rank(c: Candidate) -> tuple:
        # Echo before terrain: a line across the mountains can always be had, the weather is there now.
        return c.kind == "place_terrain" and c.max_dbz is None, -c.score

    # The core chooses first, so no other line takes its storm.
    order = sorted(best.values(), key=lambda c: (c.kind != "core", *rank(c)))
    out: list[Candidate] = []
    for i, c in enumerate(order):
        if len(out) == MAX_SUGGESTIONS:
            break
        if (len(out) == MAX_SUGGESTIONS - 1 and not any(is_place(o) for o in [*out, c])
                and any(is_place(o) for o in order[i:])):
            continue
        crossing = [o for o in out if c.peak and _distance_km(o.line, *c.peak) <= SAME_STORM_KM]
        limit = 2 if is_place(c) else 1
        if len(crossing) >= limit or any(_duplicate(c, o) for o in out):
            continue
        if c.kind == "band" and any(o.kind == "band" for o in out):
            continue
        out.append(c)
    return sorted(out, key=rank)


def suggest(w: Window, vol: VolumeReader, box: Box, place: tuple[float, float] | None,
            motion: Callable[[float, float], int | None], deadline: float) -> list[SliceSuggestion]:
    """Suggested lines in *box*; whatever has been tested by *deadline* (``time.perf_counter()``)."""
    grid = _grid_box(vol)
    best: dict[object, Candidate] = {}
    standard: dict[object, float] = {}
    for target, default, c in _proposals(w, Blocks(vol), box, grid, place, motion):
        if c is not None:
            if default:
                standard[target] = c.score
            if target not in best or (c.score > best[target].score
                                      and c.score > standard.get(target, -1.0) + SWITCH_MARGIN):
                best[target] = c
        if time.perf_counter() > deadline:
            logger.info("Slice suggestions stopped at the deadline (%d lines kept)", len(best))
            break
    out, used = [], {}
    for c in choose(best):
        used[c.kind] = used.get(c.kind, 0) + 1
        out.append(SliceSuggestion(
            id=c.kind if used[c.kind] == 1 else f"{c.kind}-{used[c.kind]}", kind=c.kind,
            lat1=c.line.lat1, lon1=c.line.lon1, lat2=c.line.lat2, lon2=c.line.lon2,
            length_km=round(c.length_km, 1), max_dbz=c.max_dbz, top18_m=c.top18_m, score=round(c.score, 3)))
    return out


# ── The frame's data, cache ──────────────────────────────────────────────────

CACHE_SIZE = 128
_cache: OrderedDict[tuple, list[SliceSuggestion]] = OrderedDict()
_lock = threading.Lock()  # one computation at a time, so it never takes both cores from a frame build


def _motion(model, meta: dict) -> Callable[[float, float], int | None]:
    """Bearing of the echo motion at a place, from the nowcast's model (None: not built, or hardly moving)."""
    from ..nowcast import GRID_DEG

    def bearing(lat: float, lon: float) -> int | None:
        if model is None:
            return None
        row, col = (float(meta["north"]) - lat) / GRID_DEG, (lon - float(meta["west"])) / GRID_DEG
        south, east = (float(v[0]) * GRID_DEG * KM_PER_DEG * 60 for v in model.velocity(np.array([row]), np.array([col])))
        east *= math.cos(math.radians(lat))
        if math.hypot(south, east) < MIN_SPEED_KMH:
            return None
        return round_bearing(math.degrees(math.atan2(east, -south)))

    return bearing


def _window(entry: dict, box: Box) -> Window:
    meta, comp = entry["meta"], entry["composite"]
    north, west, cell = float(meta["north"]), float(meta["west"]), float(meta["Di"])
    r0, r1 = max(0, math.ceil((north - box.north) / cell)), math.floor((north - box.south) / cell) + 1
    c0, c1 = max(0, math.ceil((box.west - west) / cell)), math.floor((box.east - west) / cell) + 1
    flags = (entry.get("products") or {}).get("preciptype")
    return Window(comp[r0:r1, c0:c1].toarray(), None if flags is None else flags[r0:r1, c0:c1].toarray() == SNOW_CODE,
                  r0, c0, north, west, cell)


def suggestions_for(timestamp: str, rev: int, box: Box, place: tuple[float, float] | None) -> list[SliceSuggestion]:
    """Suggestions for one frame and map view, cached. Raises FileNotFoundError when the frame has no
    volume or composite."""
    from .. import disk_cache, nowcast
    from ..cache import tilt_cache

    # Rounded first, so a cached answer is the one that would be computed.
    box = Box(*(round(v, 2) for v in (box.west, box.south, box.east, box.north)))
    place = (round(place[0], 2), round(place[1], 2)) if place else None
    model = nowcast.built_model()
    key = (timestamp, rev, box, place, model is not None)
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
        path = disk_cache.volume_path(timestamp)
        entry = tilt_cache.get(timestamp) if path else None
        if entry is None or entry.get("composite") is None:
            raise FileNotFoundError(timestamp)
        deadline = time.perf_counter() + DEADLINE_S
        with VolumeReader(path) as vol:
            view = box.clip(_grid_box(vol))
            if view is None:
                out = []
            else:
                if place and not view.contains(*place):
                    place = None
                view = view.limited(place)
                out = suggest(_window(entry, view), vol, view, place, _motion(model, entry["meta"]), deadline)
        _cache[key] = out
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
        return out


def clear_cache() -> None:
    with _lock:
        _cache.clear()

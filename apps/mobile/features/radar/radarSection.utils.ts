/**
 * Vertical slice (cross-section): pure geometry, resampling and SVG paths.
 *
 * The line is straight on the Web-Mercator map (a rhumb line) and its columns
 * are evenly spaced in distance, exactly as the backend samples it
 * (`backend/volume.py` `section_line`), so column fraction `t`, the plot's x
 * and the point on the map are the same place. Heights are above sea level.
 */
import type { SectionFacts } from '@weather-cloud/shared';

import { createColorRampData } from './colors';
import { compassLabel, initialBearingDeg } from './radar.utils';
import { distanceUnit, formatDistance, type Units } from '../weather/weather.utils';
import { lngLatToMercator, mercatorToLngLat, TILE_SIZE, type LngLat } from './mercator';

export interface SectionLine {
  a: LngLat;
  b: LngLat;
}

/** One frame's slice: `width` columns × `height` levels (lowest first), 0 = no echo, 1 = radar can't see, else dBZ. */
export interface SectionTexels {
  data: Uint8Array;
  width: number;
  height: number;
  heightsM: number[];
  lengthKm: number;
  /** What the server measured on this slice (`X-Facts`); absent from an older server. */
  facts?: SectionFacts | null;
}

export const NO_ECHO = 0;
export const NO_COVERAGE = 1;
const MIN_ECHO = 2;

/** The backend refuses lines over 300 km; stay just inside it. */
export const MAX_SECTION_KM = 299;
export const MIN_SECTION_KM = 5;
/** The first line spans this share of the screen width. */
const DEFAULT_SPAN = 0.6;

const EARTH_RADIUS_KM = 6371.0088;
const RAD = Math.PI / 180;
export const M_PER_KFT = 304.8;

const psi = (lat: number) => Math.asinh(Math.tan(lat * RAD));

// ── Line ─────────────────────────────────────────────────────────────────

/** Length along the line (km). */
export function sectionLengthKm({ a, b }: SectionLine): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lng - a.lng) * RAD;
  const dPsi = psi(b.lat) - psi(a.lat);
  const q = Math.abs(dPsi) > 1e-9 ? dLat / dPsi : Math.cos(a.lat * RAD);
  return Math.hypot(dLat, q * dLon) * EARTH_RADIUS_KM;
}

/** The point at distance fraction `t` (0 = A, 1 = B). */
export function sectionPoint({ a, b }: SectionLine, t: number): LngLat {
  const lat = a.lat + t * (b.lat - a.lat);
  const dPsi = psi(b.lat) - psi(a.lat);
  const s = Math.abs(dPsi) > 1e-9 ? (psi(lat) - psi(a.lat)) / dPsi : t;
  return { lng: a.lng + s * (b.lng - a.lng), lat };
}

/** `end`, pulled in along the line from `fixed` when the line would be too long. */
export function limitEnd(fixed: LngLat, end: LngLat): LngLat {
  let out = end;
  // Length is not exactly linear in Mercator distance (it varies with latitude): converge.
  for (let i = 0; i < 6; i++) {
    const len = sectionLengthKm({ a: fixed, b: out });
    if (len <= MAX_SECTION_KM) return out;
    out = toward(fixed, out, (MAX_SECTION_KM - 0.5) / len);
  }
  return out;
}

/** The line itself, or shortened evenly about its middle when it would be too long. */
export function limitLine(line: SectionLine): SectionLine {
  const m = lineMiddle(line);
  let out = line;
  for (let i = 0; i < 6; i++) {
    const len = sectionLengthKm(out);
    if (len <= MAX_SECTION_KM) return out;
    const k = (MAX_SECTION_KM - 0.5) / len;
    out = { a: toward(m, out.a, k), b: toward(m, out.b, k) };
  }
  return out;
}

/** The point at fraction `k` of the way from `from` to `to` on the map. */
function toward(from: LngLat, to: LngLat, k: number): LngLat {
  const f = lngLatToMercator(from.lng, from.lat);
  const t = lngLatToMercator(to.lng, to.lat);
  return mercatorToLngLat(f.x + (t.x - f.x) * k, f.y + (t.y - f.y) * k);
}

/** The line moved so that its middle (on the map) is at `mid`, keeping its shape on the map. */
export function moveLine(line: SectionLine, mid: LngLat): SectionLine {
  const a = lngLatToMercator(line.a.lng, line.a.lat);
  const b = lngLatToMercator(line.b.lng, line.b.lat);
  const m = lngLatToMercator(mid.lng, mid.lat);
  const dx = m.x - (a.x + b.x) / 2;
  const dy = m.y - (a.y + b.y) / 2;
  const na = mercatorToLngLat(a.x + dx, a.y + dy);
  return { a: na, b: limitEnd(na, mercatorToLngLat(b.x + dx, b.y + dy)) };
}

/** Middle of the line on the map (where its move handle sits). */
export function lineMiddle(line: SectionLine): LngLat {
  const a = lngLatToMercator(line.a.lng, line.a.lat);
  const b = lngLatToMercator(line.b.lng, line.b.lat);
  return mercatorToLngLat((a.x + b.x) / 2, (a.y + b.y) / 2);
}

/** First line: west to east through `center`, over most of the screen width. */
export function defaultLine(center: LngLat, zoom: number, screenWidth: number): SectionLine {
  const c = lngLatToMercator(center.lng, center.lat);
  const world = TILE_SIZE * 2 ** zoom;
  const half = (screenWidth * DEFAULT_SPAN) / 2 / world;
  const at = (h: number): SectionLine => ({ a: mercatorToLngLat(c.x - h, c.y), b: mercatorToLngLat(c.x + h, c.y) });
  const km = sectionLengthKm(at(half));
  const wanted = Math.min(MAX_SECTION_KM, Math.max(MIN_SECTION_KM, km));
  return at((half * wanted) / km);
}

/** Request form of a line: 4 decimals (~10 m), so equal lines have equal URLs. */
export function lineQuery({ a, b }: SectionLine): string {
  const f = (n: number) => n.toFixed(4);
  return `lat1=${f(a.lat)}&lon1=${f(a.lng)}&lat2=${f(b.lat)}&lon2=${f(b.lng)}`;
}

const KM_PER_MI = 1.609344;

/** "98 mi, W to E". */
export function describeLine(line: SectionLine, units: Units): string {
  const { a, b } = line;
  const to = initialBearingDeg(a.lat, a.lng, b.lat, b.lng);
  const from = compassLabel((to + 180) % 360);
  return `${formatDistance(sectionLengthKm(line) / KM_PER_MI, units)}, ${from} to ${compassLabel(to)}`;
}

/** Round distances from A in the user's unit, at most 5, as fractions of the line. */
export function distanceTicks(lengthKm: number, units: Units): { t: number; label: string }[] {
  const length = distanceUnit(units) === 'mi' ? lengthKm / KM_PER_MI : lengthKm;
  if (!(length > 0)) return [];
  const step = [1, 2, 5, 10, 20, 25, 50, 100].find((s) => length / s <= 5) ?? 100;
  const out: { t: number; label: string }[] = [];
  for (let d = step; d < length; d += step) out.push({ t: d / length, label: String(d) });
  return out;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** The part of the segment p–q inside a `w` × `h` px screen grown by `margin`; null when none is. */
export function clipSegment(p: ScreenPoint, q: ScreenPoint, w: number, h: number, margin = 20): [ScreenPoint, ScreenPoint] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const edges: [number, number][] = [
    [-dx, p.x + margin],
    [dx, w + margin - p.x],
    [-dy, p.y + margin],
    [dy, h + margin - p.y],
  ];
  for (const [d, room] of edges) {
    if (d === 0) {
      if (room < 0) return null;
      continue;
    }
    const t = room / d;
    if (d < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
  }
  if (t0 > t1) return null;
  return [
    { x: p.x + t0 * dx, y: p.y + t0 * dy },
    { x: p.x + t1 * dx, y: p.y + t1 * dy },
  ];
}

// ── Vertical scale ───────────────────────────────────────────────────────

export interface SectionScale {
  /** Heights (kft above sea level) of the plot's edges. */
  bottomKft: number;
  topKft: number;
  /** Labelled heights (kft). */
  ticks: number[];
}

const TOPS_KFT = [20, 30, 40, 50, 60];

/** Height (m) of the highest level with echo ≥ 5 dBZ; 0 without any. */
export function echoTopM(tex: SectionTexels): number {
  for (let k = tex.height - 1; k >= 0; k--) {
    for (let i = k * tex.width; i < (k + 1) * tex.width; i++) if (tex.data[i] >= FIRST_BYTE) return tex.heightsM[k];
  }
  return 0;
}

/** Few fixed tops, so the scale rarely changes; the bottom follows the lowest ground (the mountains start at 5 kft). */
export function sectionScale(echoTop: number, terrain: readonly number[] | null): SectionScale {
  const ground = terrain && terrain.length > 0 ? terrain : [0];
  const lowest = ground.reduce((m, h) => Math.min(m, h), Infinity) / M_PER_KFT;
  const highest = ground.reduce((m, h) => Math.max(m, h), 0) / M_PER_KFT;
  const need = Math.max(echoTop / M_PER_KFT + 2, highest + 10);
  const topKft = TOPS_KFT.find((t) => t >= need) ?? TOPS_KFT[TOPS_KFT.length - 1];
  const bottomKft = Math.max(0, Math.floor(lowest / 5) * 5);
  const step = topKft - bottomKft <= 20 ? 5 : 10;
  const ticks: number[] = [];
  for (let t = Math.floor(bottomKft / step) * step + step; t < topKft; t += step) ticks.push(t);
  return { bottomKft, topKft, ticks };
}

/** Height (m) to y px in a plot of `plotH` px. */
export function heightToY(heightM: number, scale: SectionScale, plotH: number): number {
  return ((scale.topKft - heightM / M_PER_KFT) / (scale.topKft - scale.bottomKft)) * plotH;
}

export function yToHeight(y: number, scale: SectionScale, plotH: number): number {
  return (scale.topKft - (y / plotH) * (scale.topKft - scale.bottomKft)) * M_PER_KFT;
}

// ── Sampling ─────────────────────────────────────────────────────────────

/** Byte of one column at a height: between two levels with echo it blends, else the nearer level decides. */
export function sampleColumn(tex: SectionTexels, col: number, heightM: number): number {
  const { heightsM: h, data, width } = tex;
  const n = h.length;
  if (heightM <= h[0]) return data[col];
  if (heightM >= h[n - 1]) return data[(n - 1) * width + col];
  let hi = 1;
  while (h[hi] < heightM) hi++;
  const f = (heightM - h[hi - 1]) / (h[hi] - h[hi - 1]);
  const lower = data[(hi - 1) * width + col];
  const upper = data[hi * width + col];
  if (lower >= MIN_ECHO && upper >= MIN_ECHO) return Math.round(lower + (upper - lower) * f);
  return f > 0.5 ? upper : lower;
}

/** Column index at line fraction `t`. */
export function columnAt(tex: SectionTexels, t: number): number {
  return Math.max(0, Math.min(tex.width - 1, Math.round(t * (tex.width - 1))));
}

export type SectionSample =
  | { kind: 'ground' }
  | { kind: 'blind' }
  | { kind: 'none' }
  | { kind: 'echo'; dbz: number };

export function groundAt(terrain: readonly number[] | null, t: number): number | null {
  if (!terrain || terrain.length === 0) return null;
  return terrain[Math.max(0, Math.min(terrain.length - 1, Math.round(t * (terrain.length - 1))))];
}

export function sampleSection(
  tex: SectionTexels,
  terrain: readonly number[] | null,
  t: number,
  heightM: number,
): SectionSample {
  const ground = groundAt(terrain, t);
  if (ground != null && heightM < ground) return { kind: 'ground' };
  const byte = sampleColumn(tex, columnAt(tex, t), heightM);
  if (byte === NO_COVERAGE) return { kind: 'blind' };
  // Same floor as the map colors: weaker returns are not drawn either.
  return byte >= FIRST_BYTE ? { kind: 'echo', dbz: byte / 2 - 30 } : { kind: 'none' };
}

/** "42 dBZ · 18.2 kft (12.3 above ground)". */
export function sampleText(s: SectionSample, heightM: number, groundM: number | null): string {
  const kft = (m: number) => (m / M_PER_KFT).toFixed(1);
  if (s.kind === 'ground') return `Ground · ${kft(groundM ?? heightM)} kft`;
  const value = s.kind === 'echo' ? `${Math.round(s.dbz)} dBZ` : s.kind === 'blind' ? 'No coverage' : 'No echo';
  const above = groundM == null ? '' : ` (${kft(heightM - groundM)} above ground)`;
  return `${value} · ${kft(heightM)} kft${above}`;
}

// ── Drawing ──────────────────────────────────────────────────────────────

const BAND_DBZ = 2.5;
const FIRST_DBZ = 5;
const LAST_DBZ = 75;
const FIRST_BYTE = (FIRST_DBZ + 30) * 2;

export interface SectionBand {
  /** Lowest byte of the band. */
  from: number;
  color: string;
}

/** The map's reflectivity colors in 2.5 dBZ steps, weakest first (steps of one color are one band). */
export const SECTION_BANDS: readonly SectionBand[] = (() => {
  const ramp = createColorRampData();
  const out: SectionBand[] = [];
  for (let dbz = FIRST_DBZ; dbz < LAST_DBZ; dbz += BAND_DBZ) {
    const i = Math.round((dbz + BAND_DBZ / 2 + 30) * 2) * 4;
    const color = `rgb(${ramp[i]},${ramp[i + 1]},${ramp[i + 2]})`;
    if (out[out.length - 1]?.color !== color) out.push({ from: (dbz + 30) * 2, color });
  }
  return out;
})();

/** Slice resampled to plot cells: row 0 on top. */
export function sectionGrid(tex: SectionTexels, cols: number, rows: number, scale: SectionScale): Uint8Array {
  const out = new Uint8Array(cols * rows);
  const from = new Int32Array(cols);
  for (let c = 0; c < cols; c++) from[c] = columnAt(tex, (c + 0.5) / cols);
  for (let r = 0; r < rows; r++) {
    const h = yToHeight(r + 0.5, scale, rows);
    for (let c = 0; c < cols; c++) out[r * cols + c] = sampleColumn(tex, from[c], h);
  }
  return out;
}

/** Size of the slice's texture in 3D (rows of 4n bytes: expo-gl has no unpack alignment). */
export const WALL_COLS = 256;
export const WALL_ROWS = 128;
export const WALL_GROUND = 255;

/**
 * The slice as cells of the wall in 3D, from sea level to `topKft`, row 0 on
 * top: bytes as in `SectionTexels` (none: no echo), `WALL_GROUND` below the ground. Columns are
 * evenly spaced on the map (the wall is a flat quad there), not in distance.
 */
export function wallCells(tex: SectionTexels | null, terrain: readonly number[] | null, { a, b }: SectionLine, topKft: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(WALL_COLS * WALL_ROWS);
  const from = lngLatToMercator(a.lng, a.lat);
  const to = lngLatToMercator(b.lng, b.lat);
  const dLat = b.lat - a.lat;
  const scale: SectionScale = { bottomKft: 0, topKft, ticks: [] };
  for (let c = 0; c < WALL_COLS; c++) {
    const s = (c + 0.5) / WALL_COLS;
    const lat = mercatorToLngLat(0, from.y + s * (to.y - from.y)).lat;
    const t = Math.abs(dLat) > 1e-6 ? (lat - a.lat) / dLat : s;
    const col = tex ? columnAt(tex, t) : 0;
    const ground = groundAt(terrain, t) ?? 0;
    for (let r = 0; r < WALL_ROWS; r++) {
      const h = yToHeight(r + 0.5, scale, WALL_ROWS);
      out[r * WALL_COLS + c] = h < ground ? WALL_GROUND : tex ? Math.min(WALL_GROUND - 1, sampleColumn(tex, col, h)) : 0;
    }
  }
  return out;
}

/** SVG path covering every cell that passes; equal runs on consecutive rows are one rectangle. */
export function cellsPath(
  grid: Uint8Array,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  test: (byte: number) => boolean,
): string {
  const parts: string[] = [];
  let open = new Map<number, number>(); // run (start * (cols + 1) + end) -> first row
  const close = (run: number, first: number, last: number) => {
    const x0 = Math.floor(run / (cols + 1));
    const x1 = run % (cols + 1);
    const w = (x1 - x0) * cellW;
    parts.push(`M${x0 * cellW} ${first * cellH}h${w}v${(last - first) * cellH}h${-w}z`);
  };
  for (let r = 0; r <= rows; r++) {
    const next = new Map<number, number>();
    if (r < rows) {
      let start = -1;
      for (let c = 0; c <= cols; c++) {
        const on = c < cols && test(grid[r * cols + c]);
        if (on && start < 0) start = c;
        else if (!on && start >= 0) {
          const run = start * (cols + 1) + c;
          next.set(run, open.get(run) ?? r);
          start = -1;
        }
      }
    }
    for (const [run, first] of open) if (!next.has(run)) close(run, first, r);
    open = next;
  }
  return parts.join('');
}

export interface SectionPaths {
  /** Every cell radar can see: painted over the hatching. */
  seen: string;
  /** Echo at or above each band's threshold, weakest first: painted over each other, so no seams show. */
  echo: { color: string; d: string }[];
}

/** Paths of a slice in a `plotW` × `plotH` px plot, in 2 px cells (whole pixels: no gaps between rectangles). */
export function sectionPaths(tex: SectionTexels, plotW: number, plotH: number, scale: SectionScale): SectionPaths {
  const cols = Math.max(1, Math.ceil(plotW / CELL_PX));
  const rows = Math.max(1, Math.ceil(plotH / CELL_PX));
  const grid = sectionGrid(tex, cols, rows, scale);
  let max = 0;
  for (const v of grid) if (v > max) max = v;
  const path = (test: (b: number) => boolean) => cellsPath(grid, cols, rows, CELL_PX, CELL_PX, test);
  return {
    seen: path((b) => b !== NO_COVERAGE),
    echo: SECTION_BANDS.filter((b) => b.from <= max).map((b) => ({ color: b.color, d: path((v) => v >= b.from) })),
  };
}

const CELL_PX = 2;

/** Ground as a filled shape along the bottom of the plot. */
export function terrainPath(terrain: readonly number[], plotW: number, plotH: number, scale: SectionScale): string {
  const n = terrain.length;
  if (n === 0) return '';
  const y = (h: number) => Math.min(plotH, Math.max(0, heightToY(h, scale, plotH))).toFixed(1);
  const step = Math.max(1, Math.floor(n / plotW));
  let d = `M0 ${plotH}L0 ${y(terrain[0])}`;
  for (let i = step; i < n - 1; i += step) d += `L${((i / (n - 1)) * plotW).toFixed(1)} ${y(terrain[i])}`;
  return `${d}L${plotW} ${y(terrain[n - 1])}L${plotW} ${plotH}z`;
}

/** A level given at evenly spaced points (freezing level) as a line, broken where it is unknown. */
export function levelPath(levels: readonly (number | null)[], plotW: number, plotH: number, scale: SectionScale): string {
  const n = levels.length;
  const step = Math.max(1, Math.floor((n - 1) / 60));
  let d = '';
  let pen = false;
  for (let i = 0; i < n; i = i < n - 1 ? Math.min(n - 1, i + step) : n) {
    const h = levels[i];
    if (h == null) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${(n > 1 ? (i / (n - 1)) * plotW : 0).toFixed(1)} ${heightToY(h, scale, plotH).toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** Where to name a level: its point nearest to B that is above the ground and inside the plot; null = nowhere. */
export function levelLabelAt(
  levels: readonly (number | null)[],
  terrain: readonly number[] | null,
  scale: SectionScale,
): { t: number; heightM: number } | null {
  const n = levels.length;
  for (let i = n - 1; i >= (n - 1) * 0.2; i--) {
    const heightM = levels[i];
    if (heightM == null || heightM > scale.topKft * M_PER_KFT || heightM < scale.bottomKft * M_PER_KFT) continue;
    const t = n > 1 ? i / (n - 1) : 1;
    if (heightM > (groundAt(terrain, t) ?? -Infinity)) return { t, heightM };
  }
  return null;
}

/** Diagonal lines over the whole plot; what radar can see is painted over them. */
export function hatchPath(plotW: number, plotH: number, gap = 7): string {
  let d = '';
  for (let x = gap; x < plotW + plotH; x += gap) {
    const x0 = Math.min(x, plotW);
    const y1 = Math.min(x, plotH);
    d += `M${x0} ${x - x0}L${x - y1} ${y1}`;
  }
  return d;
}

// ── Facts ────────────────────────────────────────────────────────────────

/** "2.5" under 10 kft, "13" from there on, "0" at the ground. */
function kftText(m: number): string {
  const kft = m / M_PER_KFT;
  const tenths = Math.round(kft * 10) / 10;
  return tenths > 0 && tenths < 10 ? tenths.toFixed(1) : String(Math.round(kft));
}

/** Radar sees nothing of the line at all. */
const ALL_BLIND = 0.99;
/** From this share of the line without coverage the notes say so. */
const PART_BLIND = 0.05;
/** Lowest covered heights closer than this (kft) are one number. */
const SAME_KFT = 0.3;

/** "Max 52 dBZ at 2.5 kft · top 13 kft"; `ownLegend`: without a dBZ value it still says this is reflectivity. */
export function factsTitle(f: SectionFacts, ownLegend = false): string {
  if (f.max_dbz == null) {
    const none = (f.blind_fraction ?? 0) >= ALL_BLIND ? 'No radar on this line' : 'No echo on this line';
    return ownLegend ? `${none} · Reflectivity` : none;
  }
  const at = f.max_height_m == null ? '' : ` at ${kftText(f.max_height_m)} kft`;
  const top = f.top18_m == null ? '' : ` · top ${kftText(f.top18_m)} kft`;
  return `Max ${Math.round(f.max_dbz)} dBZ${at}${top}`;
}

export function factsSpoken(f: SectionFacts): string {
  if (f.max_dbz == null) return factsTitle(f);
  const at = f.max_height_m == null ? '' : ` at ${kftText(f.max_height_m)} thousand feet above sea level`;
  const top = f.top18_m == null ? '' : `, echo top ${kftText(f.top18_m)} thousand feet`;
  return `Maximum ${Math.round(f.max_dbz)} dBZ${at}${top}`;
}

export interface SectionNote {
  id: 'terrain' | 'beam' | 'overhang' | 'melting' | 'aloft';
  text: string;
  warn?: boolean;
}

/** Where radar starts above the ground; `brief` when other notes share the line. */
function beamNote(f: SectionFacts, brief: boolean): string | null {
  if ((f.blind_fraction ?? 0) >= PART_BLIND) {
    if (f.blind_fraction! >= ALL_BLIND) return 'This line has no radar';
    return 'Part of this line has no radar';
  }
  const { beam_min_agl_m: min, beam_max_agl_m: max, beam_median_agl_m: median } = f;
  if (min == null || max == null) return null;
  const one = kftText(min) === kftText(max) || (max - min) / M_PER_KFT <= SAME_KFT;
  const range = one ? kftText(median ?? min) : `${kftText(min)}${brief ? '–' : ' to '}${kftText(max)}`;
  return brief ? `Radar starts ${range} kft up` : `Radar starts ${range} kft above ground`;
}

/** The notes line under the slice, most important first: what doesn't fit is left out from the end. */
export function sectionNotes(f: SectionFacts): SectionNote[] {
  const { flags } = f;
  const flagged = !!(flags.terrain_return_suspect || flags.overhang || flags.bright_band || flags.aloft_only);
  const out: SectionNote[] = [];
  if (flags.terrain_return_suspect) out.push({ id: 'terrain', text: 'Possible terrain echo, not a storm', warn: true });
  const beam = beamNote(f, flagged);
  if (beam) out.push({ id: 'beam', text: beam });
  if (flags.overhang) out.push({ id: 'overhang', text: 'Overhang' });
  if (flags.bright_band) out.push({ id: 'melting', text: 'Melting layer' });
  if (flags.aloft_only) {
    out.push({ id: 'aloft', text: out.length ? 'Aloft only, may not reach ground' : 'Echo aloft only, may not reach the ground' });
  }
  return out;
}

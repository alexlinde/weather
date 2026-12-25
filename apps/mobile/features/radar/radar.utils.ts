/**
 * Pure helpers for the radar feature: level heights, tile URLs, cache sizing.
 */
import type { ViewMode } from './types';

/**
 * Altitude (m MSL) of the levels drawn in 3D / volume, bottom to top: one band of
 * an atlas tile each. The backend renders the same list (`LEVELS_3D`, tiles.py),
 * 20 of the 33 MRMS levels, closest together below 5 km.
 */
export const LEVEL_HEIGHTS_M = [
  500, 750, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500,
  5000, 6000, 7000, 8000, 9000, 10000, 11000, 13000, 15000, 18000,
] as const;
export const NUM_BANDS = LEVEL_HEIGHTS_M.length;

/** Level heights as fractions of the top level (volume-box z ∈ [0, 1]). */
export function levelHeightFractions(heights: readonly number[] = LEVEL_HEIGHTS_M): number[] {
  const top = heights[heights.length - 1];
  return heights.map((h) => h / top);
}

/** Minimal frame reference: timestamp + server revision (bumped on rebuild). */
export interface FrameRef {
  timestamp: string;
  rev?: number;
  motion_rev?: number;
  /** The frame carries all levels, which the atlas tiles are cut from (false: no 3D tiles). */
  has_volume?: boolean;
  /** Attached products: {product id: rev}. Missing id = not available for this frame. */
  products?: Record<string, number>;
}

/** Cache key for a frame's tiles — changes when the server rebuilds the frame. */
export function frameKey(frame: FrameRef): string {
  return `${frame.timestamp}@${frame.rev ?? 0}`;
}

function revQuery(rev: number | undefined): string {
  return rev ? `?v=${rev}` : '';
}

/**
 * Tile URLs are immutable-cached by the server, so they carry the frame rev:
 * a rebuilt frame (late MRMS levels) gets a fresh URL instead of a stale hit.
 */
export function compositeTileUrl(apiBase: string, frame: FrameRef, z: number, x: number, y: number): string {
  return `${apiBase}/api/radar/composite-raw/${encodeURIComponent(frame.timestamp)}/${z}/${x}/${y}.bin${revQuery(frame.rev)}`;
}

/**
 * The frame reference a product's tiles are cached and fetched under: the frame
 * itself for reflectivity, else the frame with the product's rev. Null when the
 * frame doesn't carry the product (render nothing, fetch nothing).
 */
export function productFrameRef(frame: FrameRef, product: string): FrameRef | null {
  if (product === 'reflectivity') return frame;
  const rev = frame.products?.[product];
  if (rev == null) return null;
  return { timestamp: frame.timestamp, rev, motion_rev: frame.motion_rev };
}

/**
 * 2D tile URL for a product. Reflectivity stays on /composite-raw (identical
 * bytes to /product-raw/reflectivity); `ref` comes from `productFrameRef`.
 */
export function productTileUrl(
  apiBase: string,
  product: string,
  ref: FrameRef,
  z: number,
  x: number,
  y: number,
): string {
  if (product === 'reflectivity') return compositeTileUrl(apiBase, ref, z, x, y);
  return `${apiBase}/api/radar/product-raw/${encodeURIComponent(product)}/${encodeURIComponent(ref.timestamp)}/${z}/${x}/${y}.bin${revQuery(ref.rev)}`;
}

export function atlasTileUrl(apiBase: string, frame: FrameRef, z: number, x: number, y: number): string {
  return `${apiBase}/api/radar/levels-raw/${encodeURIComponent(frame.timestamp)}/${z}/${x}/${y}.bin${revQuery(frame.rev)}`;
}

export function motionUrl(apiBase: string, frame: FrameRef): string {
  return `${apiBase}/api/radar/motion-raw/${encodeURIComponent(frame.timestamp)}.bin${revQuery(frame.motion_rev)}`;
}

/** Which tile texture kind a view mode renders from. */
export type TileKind = 'composite' | 'atlas';

export function tileKindForMode(mode: ViewMode): TileKind {
  return mode === 'composite' ? 'composite' : 'atlas';
}

/** Absolute texture-count ceilings per kind. */
export const MAX_COMPOSITE_TEXTURES = { mobile: 450, desktop: 900 } as const; // 64 KB each
/** Atlas tiles hold only the levels up to their highest echo (0 to 1.25 MB), so bytes are the real limit. */
export const MAX_ATLAS_TEXTURES = { mobile: 300, desktop: 600 } as const;
export const MAX_ATLAS_BYTES = { mobile: 40 * 1024 * 1024, desktop: 80 * 1024 * 1024 } as const;

/**
 * LRU target for the tile texture cache.
 *
 * Composite tiles are single-band 256×256 R8 (64 KB), so the whole animation
 * loop fits: visible tiles × frame count (capped ≈ 29 MB mobile / 58 MB desktop
 * of VRAM). Atlas tiles (3D/volume) aim for the whole loop too, but
 * `MAX_ATLAS_BYTES` decides how many of them stay: all in quiet weather, a
 * window of frames in widespread storms.
 */
export function tileCacheTarget(opts: {
  kind: TileKind;
  visibleTiles: number;
  frameCount: number;
  isMobile: boolean;
}): number {
  const { kind, visibleTiles, frameCount, isMobile } = opts;
  if (kind === 'composite') {
    const cap = isMobile ? MAX_COMPOSITE_TEXTURES.mobile : MAX_COMPOSITE_TEXTURES.desktop;
    return Math.min(cap, Math.max(24, visibleTiles * Math.max(1, frameCount)));
  }
  const cap = isMobile ? MAX_ATLAS_TEXTURES.mobile : MAX_ATLAS_TEXTURES.desktop;
  return Math.min(cap, Math.max(24, visibleTiles * Math.max(1, frameCount)));
}

// ── Overview (low-res full-CONUS composite) ──────────────────────────────────

/**
 * Max-pool factor of the overview raster requested from the server.
 * 8 → 0.08° (438×875, 383 KB R8; 30 frames ≈ 11.5 MB) on mobile;
 * 4 → 0.04° (875×1750, 1.5 MB R8; 30 frames ≈ 46 MB) on desktop, which
 * matches z5 tile resolution so the fallback is barely distinguishable there.
 */
export function overviewFactor(isMobile: boolean): 4 | 8 {
  return isMobile ? 8 : 4;
}

/** Overview URL; `frame` is the product frame ref (its rev is the product's). */
export function overviewUrl(apiBase: string, frame: FrameRef, factor: number, product = 'reflectivity'): string {
  const v = frame.rev ? `&v=${frame.rev}` : '';
  const p = product === 'reflectivity' ? '' : `&product=${encodeURIComponent(product)}`;
  return `${apiBase}/api/radar/overview-raw/${encodeURIComponent(frame.timestamp)}.bin?factor=${factor}${p}${v}`;
}

/** Outer edges (degrees) of an overview raster. */
export interface OverviewBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * Texture coordinate of a lon/lat in the (row-major, north-first, unflipped)
 * overview texture, or null outside it. Mirrors `sampleOverview` in the shader.
 */
export function lonLatToOverviewUV(
  lon: number,
  lat: number,
  b: OverviewBounds,
): { u: number; v: number } | null {
  const u = (lon - b.west) / (b.east - b.west);
  const v = (b.north - lat) / (b.north - b.south);
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return { u, v };
}

/**
 * Tile-local uv (uv.y = 1 at the tile's north edge) → lon/lat. Mirrors
 * `uvToLonLat` in the shader; with z = x = y = 0 the uv is world mercator
 * (u = mx, v = 1 - my), which the full-CONUS background mesh uses.
 */
export function tileUvToLonLat(
  z: number,
  x: number,
  y: number,
  u: number,
  v: number,
): { lon: number; lat: number } {
  const n = 2 ** z;
  const lon = ((x + u) / n) * 360 - 180;
  const mercY = (y + 1 - v) / n;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * mercY))) * 180) / Math.PI;
  return { lon, lat };
}

/** Mercator rect (x0, y0, x1, y1) covered by a set of same-zoom tiles. */
export function tileSetMercatorRect(
  tiles: readonly { z: number; x: number; y: number }[],
): [number, number, number, number] | null {
  if (tiles.length === 0) return null;
  const n = 2 ** tiles[0].z;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const t of tiles) {
    minX = Math.min(minX, t.x);
    maxX = Math.max(maxX, t.x);
    minY = Math.min(minY, t.y);
    maxY = Math.max(maxY, t.y);
  }
  return [minX / n, minY / n, (maxX + 1) / n, (maxY + 1) / n];
}

// ── Readout sampling math ────────────────────────────────────────────────────

/** Pixels per side of a composite-raw tile (matches the backend). */
export const COMPOSITE_TILE_PX = 256;

/** Tile containing a lon/lat at zoom z, plus the position inside it (fy from the north edge). */
export interface TileFraction {
  z: number;
  x: number;
  y: number;
  fx: number;
  fy: number;
}

/** lon/lat to slippy tile + fractional position in Mercator, or null outside the world. */
export function lonLatToTileFraction(lon: number, lat: number, z: number): TileFraction | null {
  if (!isFinite(lon) || !isFinite(lat) || Math.abs(lat) > 85.051129) return null;
  const n = 2 ** z;
  const mx = ((lon + 180) / 360) * n;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const my = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * n;
  if (mx < 0 || mx >= n || my < 0 || my >= n) return null;
  const x = Math.floor(mx);
  const y = Math.floor(my);
  return { z, x, y, fx: mx - x, fy: my - y };
}

/**
 * Pixel of a tile for a fractional position. The backend samples pixel i at
 * t = i / (size - 1) (inclusive of both edges), so this is round(f * (size - 1)).
 */
export function tilePixel(
  fx: number,
  fy: number,
  size: number = COMPOSITE_TILE_PX,
): { px: number; py: number } {
  const clamp = (v: number) => Math.max(0, Math.min(size - 1, Math.round(v * (size - 1))));
  return { px: clamp(fx), py: clamp(fy) };
}

/** Pixel of the (north-first, lat/lon) overview raster, or null outside its bounds. */
export function overviewPixel(
  lon: number,
  lat: number,
  b: OverviewBounds,
  width: number,
  height: number,
): { px: number; py: number } | null {
  const uv = lonLatToOverviewUV(lon, lat, b);
  if (!uv) return null;
  return {
    px: Math.min(width - 1, Math.floor(uv.u * width)),
    py: Math.min(height - 1, Math.floor(uv.v * height)),
  };
}

// ── Geo helpers ──────────────────────────────────────────────────────────────

const EARTH_RADIUS_KM = 6371.0088;
const KM_PER_MI = 1.609344;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in kilometres. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Great-circle distance in statute miles. */
export function haversineMi(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return haversineKm(lat1, lon1, lat2, lon2) / KM_PER_MI;
}

/** Initial bearing from point 1 to point 2, degrees clockwise from north in [0, 360). */
export function initialBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dl = toRad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const COMPASS_16 = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
] as const;

/** 16-point compass label for a bearing in degrees. */
export function compassLabel(deg: number): string {
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return COMPASS_16[i];
}

// ── Readout / timeline formatting ────────────────────────────────────────────

/**
 * Age of a frame as text: "now" (under 90 s), "2 min ago", "1 h 4 min ago",
 * "2 h ago". Negative ages (clock skew) read as "now"; empty for bad input.
 */
export function formatFrameAge(timestampIso: string | null | undefined, nowMs: number): string {
  if (!timestampIso) return '';
  const t = Date.parse(timestampIso);
  if (!isFinite(t)) return '';
  const sec = (nowMs - t) / 1000;
  if (sec < 90) return 'now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h ago` : `${h} h ${m} min ago`;
}

/** Zoom past which readout coordinates gain a third decimal. */
export const COORD_PRECISE_ZOOM = 9;

/** "lat, lng" with 2 decimals, or 3 once zoomed in past ~z9. */
export function formatCoord(lat: number, lng: number, zoom: number): string {
  const d = coordDigits(zoom);
  return `${lat.toFixed(d)}, ${lng.toFixed(d)}`;
}

function coordDigits(zoom: number): number {
  return zoom > COORD_PRECISE_ZOOM ? 3 : 2;
}

/** "39.10°N, 94.58°W": coordinates for a reader without the app, precision as in `formatCoord`. */
export function formatCoordNsew(lat: number, lng: number, zoom: number): string {
  const d = coordDigits(zoom);
  const lon = ((((lng + 180) % 360) + 360) % 360) - 180;
  return `${Math.abs(lat).toFixed(d)}°${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(d)}°${lon < 0 ? 'W' : 'E'}`;
}

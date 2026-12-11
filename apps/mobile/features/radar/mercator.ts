/**
 * Web-Mercator helpers. World coordinates are normalised to [0, 1] (the whole
 * world), matching the coordinate space the radar meshes and GLSL shaders use
 * (tile mx = x / 2^z, altitude = meters / EARTH_CIRCUMFERENCE).
 */

export const EARTH_CIRCUMFERENCE = 40075016.686;
export const TILE_SIZE = 512;
export const MAX_MERCATOR_LAT = 85.051129;

export interface MercatorPoint {
  x: number;
  y: number;
}

export interface LngLat {
  lng: number;
  lat: number;
}

export function lngLatToMercator(lng: number, lat: number): MercatorPoint {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const x = (180 + lng) / 360;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return { x, y };
}

export function mercatorToLngLat(x: number, y: number): LngLat {
  const lng = x * 360 - 180;
  const y2 = 180 - y * 360;
  const lat = (360 / Math.PI) * Math.atan(Math.exp((y2 * Math.PI) / 180)) - 90;
  return { lng, lat };
}

/** Altitude in meters → mercator z units (uniform with x/y). */
export function metersToMercatorAlt(meters: number): number {
  return meters / EARTH_CIRCUMFERENCE;
}

export function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export interface LngLatBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type Padding = number | { top: number; right: number; bottom: number; left: number };

/**
 * Center and zoom that fit `bounds` into a `width` × `height` px viewport
 * (top-down, no pitch), inside `padding` px (one number, or per side for
 * chrome floating over the map; the box is centered in the padded area).
 * Zoom is clamped to [minZoom, maxZoom]; a degenerate (point) box gets
 * `maxZoom`.
 */
export function cameraForBounds(
  bounds: LngLatBounds,
  width: number,
  height: number,
  opts: { padding?: Padding; minZoom?: number; maxZoom?: number } = {},
): { center: LngLat; zoom: number } {
  const p = opts.padding ?? 24;
  const pad = typeof p === 'number' ? { top: p, right: p, bottom: p, left: p } : p;
  const minZoom = opts.minZoom ?? 2.5;
  const maxZoom = opts.maxZoom ?? 10;
  const nw = lngLatToMercator(bounds.west, bounds.north);
  const se = lngLatToMercator(bounds.east, bounds.south);
  const dx = Math.abs(se.x - nw.x);
  const dy = Math.abs(se.y - nw.y);
  const availW = Math.max(1, width - pad.left - pad.right);
  const availH = Math.max(1, height - pad.top - pad.bottom);
  let zoom = maxZoom;
  if (dx > 0 || dy > 0) {
    // world size in px at zoom z is TILE_SIZE * 2^z
    const zx = dx > 0 ? Math.log2(availW / (dx * TILE_SIZE)) : Infinity;
    const zy = dy > 0 ? Math.log2(availH / (dy * TILE_SIZE)) : Infinity;
    zoom = Math.min(zx, zy);
  }
  zoom = Math.max(minZoom, Math.min(maxZoom, zoom));
  // Shift the camera so the box center lands on the padded area's center.
  const world = TILE_SIZE * 2 ** zoom;
  const cx = (nw.x + se.x) / 2 + (pad.right - pad.left) / 2 / world;
  const cy = (nw.y + se.y) / 2 + (pad.bottom - pad.top) / 2 / world;
  return { center: mercatorToLngLat(cx, cy), zoom };
}

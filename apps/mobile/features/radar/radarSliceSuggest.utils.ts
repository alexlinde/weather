/**
 * Suggested slice lines: their chip labels, the part of the map the request is
 * about, and bringing a picked line into view. Pure.
 */
import type { SliceSuggestion } from '@weather-cloud/shared';

import type { LngLat, LngLatBounds, Padding } from './mercator';
import { sectionLengthKm, type ScreenPoint, type SectionLine } from './radarSection.utils';

export const suggestionLine = (s: SliceSuggestion): SectionLine => ({
  a: { lng: s.lon1, lat: s.lat1 },
  b: { lng: s.lon2, lat: s.lat2 },
});

const PLACE_MAX = 14;

/** A location's name, short enough for a chip. */
export function shortPlace(name: string): string {
  const head = name.split(',')[0].trim();
  if (head.length <= PLACE_MAX) return head;
  const cut = head.slice(0, PLACE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space >= 6 ? cut.slice(0, space) : cut.slice(0, PLACE_MAX - 1)).trim()}…`;
}

export function suggestionLabel(s: SliceSuggestion, place: string): string {
  const dbz = s.max_dbz == null ? '' : ` · ${Math.round(s.max_dbz)} dBZ`;
  switch (s.kind) {
    case 'core':
      return `Strongest core${dbz}`;
    case 'across':
      return `Across storm${dbz}`;
    case 'band':
      return 'Across the band';
    case 'place_terrain':
      return `Over ${place}, across the terrain`;
    case 'place_flow':
      return `Over ${place}, along the flow`;
  }
}

const KM_PER_DEG = 111.2;

function distanceKm(p: LngLat, q: LngLat): number {
  return Math.hypot((q.lat - p.lat) * KM_PER_DEG, (q.lng - p.lng) * KM_PER_DEG * Math.cos((p.lat * Math.PI) / 180));
}

/** The same line for the eye: both ends within 3 % of its length (at least 1 km), in either direction. */
export function sameLine(a: SectionLine, b: SectionLine): boolean {
  const near = Math.max(1, 0.03 * sectionLengthKm(a));
  const fits = (p: LngLat, q: LngLat) => distanceKm(a.a, p) <= near && distanceKm(a.b, q) <= near;
  return fits(b.a, b.b) || fits(b.b, b.a);
}

/** A part of the screen (px). */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface MapBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Less than this (px) in either direction is no view to suggest lines in. */
const MIN_VIEW_PX = 80;

/** The lng/lat box around what the rect shows; null when it is too small or all above the horizon. */
export function visibleBox(rect: ScreenRect, unproject: (x: number, y: number) => LngLat | null): MapBox | null {
  const { left, right, bottom } = rect;
  if (right - left < MIN_VIEW_PX || bottom - rect.top < MIN_VIEW_PX) return null;
  // Tilted far, the top of the screen may be sky: take the highest row that is ground.
  for (let top = rect.top; top <= bottom - MIN_VIEW_PX; top += 40) {
    const corners = [unproject(left, top), unproject(right, top), unproject(left, bottom), unproject(right, bottom)];
    if (corners.some((c) => !c)) continue;
    const lngs = corners.map((c) => c!.lng);
    const lats = corners.map((c) => c!.lat);
    return { west: Math.min(...lngs), south: Math.min(...lats), east: Math.max(...lngs), north: Math.max(...lats) };
  }
  return null;
}

export const inBox = (p: LngLat, b: MapBox) => p.lng >= b.west && p.lng <= b.east && p.lat >= b.south && p.lat <= b.north;

/** What bringing a line into view needs of the camera. */
export interface RevealView {
  width: number;
  height: number;
  zoom: number;
  project: (p: LngLat) => ScreenPoint | null;
  unproject: (x: number, y: number) => LngLat | null;
}

export type RevealMove = { center: LngLat } | { bounds: LngLatBounds; padding: Padding; maxZoom: number } | null;

/**
 * The smallest camera move that shows the whole line inside `rect`: none, a
 * pan, or (when it is longer than the rect) a fit that zooms out.
 */
export function revealMove(line: SectionLine, rect: ScreenRect, view: RevealView): RevealMove {
  const a = view.project(line.a);
  const b = view.project(line.b);
  if (a && b) {
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    if (x0 >= rect.left && x1 <= rect.right && y0 >= rect.top && y1 <= rect.bottom) return null;
    if (x1 - x0 <= rect.right - rect.left && y1 - y0 <= rect.bottom - rect.top) {
      const shift = (lo: number, hi: number, min: number, max: number) => (lo < min ? min - lo : hi > max ? max - hi : 0);
      const center = view.unproject(
        view.width / 2 - shift(x0, x1, rect.left, rect.right),
        view.height / 2 - shift(y0, y1, rect.top, rect.bottom),
      );
      if (center) return { center };
    }
  }
  return {
    bounds: {
      west: Math.min(line.a.lng, line.b.lng),
      south: Math.min(line.a.lat, line.b.lat),
      east: Math.max(line.a.lng, line.b.lng),
      north: Math.max(line.a.lat, line.b.lat),
    },
    padding: { top: rect.top, left: rect.left, right: view.width - rect.right, bottom: view.height - rect.bottom },
    maxZoom: view.zoom,
  };
}

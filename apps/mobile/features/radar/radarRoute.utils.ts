/**
 * `/radar` route: query params <-> view, and the camera target for `alert=<id>`.
 * Pure functions (no React, no three.js).
 *
 * Params: `lat`, `lon` (center), `z` (zoom), `product` (product id), `alert`
 * (alert id: fit the camera to that warning's polygon, or center on the
 * location for an alert without one).
 */
import { polygonsBounds, type WarningPolygon } from '../alerts/alerts.utils';
import type { LngLat, LngLatBounds } from './mercator';

export type RouteParams = Record<string, string | string[] | undefined>;

export interface RadarRouteView {
  center?: LngLat;
  zoom?: number;
  product?: string;
  alertId?: string;
}

export const ROUTE_MIN_ZOOM = 2.5;
export const ROUTE_MAX_ZOOM = 11;

function first(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' && s.trim() !== '' ? s.trim() : undefined;
}

function num(v: string | string[] | undefined): number | undefined {
  const s = first(v);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** Parse and validate route params; invalid values are dropped, zoom is clamped. */
export function parseRadarParams(params: RouteParams): RadarRouteView {
  const out: RadarRouteView = {};
  const lat = num(params.lat);
  const lon = num(params.lon);
  if (lat !== undefined && lon !== undefined && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
    out.center = { lng: lon, lat };
  }
  const z = num(params.z);
  if (z !== undefined) out.zoom = Math.max(ROUTE_MIN_ZOOM, Math.min(ROUTE_MAX_ZOOM, z));
  const product = first(params.product);
  if (product && /^[A-Za-z0-9_.-]{1,64}$/.test(product)) out.product = product;
  const alert = first(params.alert);
  if (alert) out.alertId = alert;
  return out;
}

/** Query params for a view (rounded: ~10 m and 0.01 zoom). Omits what is unset. */
export function radarRouteParams(view: RadarRouteView): Record<string, string> {
  const out: Record<string, string> = {};
  if (view.center) {
    out.lat = view.center.lat.toFixed(4);
    out.lon = view.center.lng.toFixed(4);
  }
  if (view.zoom !== undefined) out.z = (Math.round(view.zoom * 100) / 100).toString();
  if (view.product) out.product = view.product;
  if (view.alertId) out.alert = view.alertId;
  return out;
}

/** `/radar?...` href string for a view. */
export function radarHref(view: RadarRouteView): '/radar' | `/radar?${string}` {
  const q = Object.entries(radarRouteParams(view))
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `/radar?${q}` : '/radar';
}

export type AlertTarget =
  | { kind: 'bounds'; bounds: LngLatBounds }
  | { kind: 'point'; center: LngLat };

/** Zoom used to center on a location for an alert without a polygon. */
export const ALERT_POINT_ZOOM = 8;

/**
 * Where to point the camera for an alert: the bounds of its warning polygon
 * when the active warnings include it, else the location (point alerts such
 * as watches and advisories have no polygon), else null.
 */
export function resolveAlertTarget(
  alertId: string,
  warnings: readonly Pick<WarningPolygon, 'id' | 'polygons'>[],
  fallback: LngLat | null,
): AlertTarget | null {
  const w = warnings.find((x) => x.id === alertId);
  const bounds = w ? polygonsBounds(w.polygons) : null;
  if (bounds) return { kind: 'bounds', bounds };
  return fallback ? { kind: 'point', center: fallback } : null;
}

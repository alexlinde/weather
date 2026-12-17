/**
 * Compact dashboard radar when the weather is quiet: the nearest-echo scan of
 * the overview raster, the quiet decision, the compact-mode state machine
 * (hysteresis) and the status label. Pure functions; `useRadarQuiet` wires them
 * to the stores and the controller.
 */
import type { HourlyPoint, NowcastResponse } from '@weather-cloud/shared';

import { hasPrecip } from '../nowcast/nowcast.utils';
import { distanceUnit, formatDistance, type Units } from '../weather/weather.utils';
import { compassLabel, haversineKm, initialBearingDeg, type OverviewBounds } from './radar.utils';

const KM_PER_MI = 1.609344;
const toRad = (d: number) => (d * Math.PI) / 180;
const KM_PER_DEG = 111.195; // mean Earth radius 6371.0088 km × π / 180

/** Echoes at or above this count (dBZ); weaker returns are clutter / virga. */
export const QUIET_MIN_DBZ = 20;
/** Overview byte for `QUIET_MIN_DBZ` (dBZ = byte / 2 − 30). */
export const QUIET_MIN_BYTE = (QUIET_MIN_DBZ + 30) * 2;
/** No echo ≥ 20 dBZ within this radius (150 mi). */
export const QUIET_RADIUS_MI = 150;
export const QUIET_RADIUS_KM = QUIET_RADIUS_MI * KM_PER_MI;
/** The radar frame must be at most this old to call the weather quiet. */
export const QUIET_MAX_FRAME_AGE_MS = 20 * 60 * 1000;
/** Hourly forecast: a chance ≥ this within the next `QUIET_HOURLY_WINDOW_H` hours is not quiet. */
export const QUIET_MAX_POP = 30;
export const QUIET_HOURLY_WINDOW_H = 3;
/** Camera zoom of the compact map (wider than the dashboard's 7; never written to the shared view). */
export const COMPACT_RADAR_ZOOM = 6;
/** After a shrink trigger (load, location change, foreground) inputs may settle this long before the map shrinks. */
export const QUIET_ARM_MS = 20 * 1000;

export interface NearestEcho {
  /** Great-circle distance to the nearest echo pixel's center. */
  km: number;
  /** Initial bearing from the point to that echo, degrees clockwise from north. */
  bearingDeg: number;
  /** Strongest echo (dBZ) within the search radius. */
  maxDbz: number;
}

/**
 * Nearest pixel ≥ `minByte` in a north-first lat/lon raster (the radar
 * overview) within `maxKm` of a point, or null when there is none. One pass
 * over the raster; rows whose latitude alone is farther than the best echo so
 * far are skipped. Distances compare on an equirectangular projection at each
 * row's mean latitude (well under 1 % off at these ranges); the winner's
 * distance and bearing are great-circle.
 */
export function nearestEchoInRaster(
  data: ArrayLike<number>,
  width: number,
  height: number,
  b: OverviewBounds,
  lon: number,
  lat: number,
  maxKm: number,
  minByte: number,
): NearestEcho | null {
  if (width <= 0 || height <= 0) return null;
  const dLon = (b.east - b.west) / width;
  const dLat = (b.north - b.south) / height;
  const maxSq = Number.isFinite(maxKm) ? maxKm * maxKm : Infinity;
  let bestSq = Infinity;
  let bestPx = -1;
  let bestPy = -1;
  let maxByte = -1;
  for (let py = 0; py < height; py++) {
    const plat = b.north - (py + 0.5) * dLat;
    const dy = (plat - lat) * KM_PER_DEG;
    const dySq = dy * dy;
    // Neither a nearer echo nor (for maxDbz) one inside the radius can be on this row.
    if (dySq > maxSq) continue;
    const kx = KM_PER_DEG * Math.cos(toRad((plat + lat) / 2));
    const row = py * width;
    for (let px = 0; px < width; px++) {
      const v = data[row + px];
      if (v < minByte) continue;
      const dx = (b.west + (px + 0.5) * dLon - lon) * kx;
      const dSq = dx * dx + dySq;
      if (dSq > maxSq) continue;
      if (v > maxByte) maxByte = v;
      if (dSq < bestSq) {
        bestSq = dSq;
        bestPx = px;
        bestPy = py;
      }
    }
  }
  if (bestPx < 0) return null;
  const elon = b.west + (bestPx + 0.5) * dLon;
  const elat = b.north - (bestPy + 0.5) * dLat;
  return {
    km: haversineKm(lat, lon, elat, elon),
    bearingDeg: initialBearingDeg(lat, lon, elat, elon),
    maxDbz: maxByte / 2 - 30,
  };
}

/** What decides whether the dashboard map may be compact. `undefined` = not known yet. */
export interface QuietInputs {
  /** Reflectivity in 2D composite mode (not 3D / volume, not another product). */
  reflectivityComposite: boolean;
  /**
   * Nearest echo ≥ 20 dBZ for the newest frame: undefined while its overview
   * isn't loaded, null when there is none anywhere.
   */
  nearestEcho: NearestEcho | null | undefined;
  /** Newest radar frame time (ISO); null / undefined when unknown. */
  frameTime: string | null | undefined;
  /** Nowcast for this location: undefined until loaded. */
  nowcast: NowcastResponse | null | undefined;
  /** Hourly forecast hours; null when outside NWS coverage (no forecast: not wet); undefined until known. */
  hourly: readonly HourlyPoint[] | null | undefined;
  pinSet: boolean;
  interacting: boolean;
  nowMs: number;
}

export type QuietDecision = 'quiet' | 'wet' | 'unknown';

/** True when some hour starting within the next `QUIET_HOURLY_WINDOW_H` hours (current hour included) has a chance ≥ 30 %. */
export function hourlyWetSoon(hours: readonly HourlyPoint[], nowMs: number): boolean {
  const end = nowMs + QUIET_HOURLY_WINDOW_H * 3600_000;
  return hours.some((h) => {
    const t = Date.parse(h.time);
    if (!Number.isFinite(t) || t + 3600_000 <= nowMs || t >= end) return false;
    return h.pop != null && h.pop >= QUIET_MAX_POP;
  });
}

/**
 * Quiet = reflectivity composite, newest frame's overview loaded and ≤ 20 min
 * old, no echo ≥ 20 dBZ within 150 mi, nowcast dry, no hourly chance ≥ 30 % in
 * the next 3 h, no pin, no gesture. 'wet' when something says otherwise; 'unknown'
 * when an input is missing (both mean the full map).
 */
export function quietDecision(i: QuietInputs): QuietDecision {
  if (!i.reflectivityComposite || i.pinSet || i.interacting) return 'wet';
  if (i.nearestEcho && i.nearestEcho.km <= QUIET_RADIUS_KM) return 'wet';
  if (i.nowcast && hasPrecip(i.nowcast)) return 'wet';
  if (i.hourly && hourlyWetSoon(i.hourly, i.nowMs)) return 'wet';
  if (i.nearestEcho === undefined || i.nowcast === undefined || i.nowcast === null || i.hourly === undefined) {
    return 'unknown';
  }
  const t = i.frameTime ? Date.parse(i.frameTime) : NaN;
  if (!Number.isFinite(t) || i.nowMs - t > QUIET_MAX_FRAME_AGE_MS) return 'unknown';
  return 'quiet';
}

/** Dashboard radar setting: Auto (compact when quiet), Always full, Compact (always). */
export type DashboardRadarMode = 'auto' | 'full' | 'compact';

export interface CompactState {
  compact: boolean;
  /** A shrink trigger (load, location change, foreground) is waiting for the inputs to settle. */
  armed: boolean;
  /** Epoch ms the arming started (it lapses after `QUIET_ARM_MS`). */
  armedAt: number;
  /** The user expanded the compact map (remembered until the location changes). */
  userExpanded: boolean;
}

export const INITIAL_COMPACT_STATE: CompactState = { compact: false, armed: true, armedAt: 0, userExpanded: false };

export type CompactEvent =
  | { type: 'arm'; nowMs: number }
  | { type: 'locationChange'; nowMs: number }
  | { type: 'userExpand' }
  | { type: 'evaluate'; decision: QuietDecision; mode: DashboardRadarMode; nowMs: number };

/**
 * Hysteresis: full → compact only while armed (initial load, location change,
 * app foreground, each for `QUIET_ARM_MS`), so the map never shrinks while
 * someone is looking at it; compact → full at any time on 'wet' (rain arrived,
 * a pin or gesture); 'unknown' holds the current size. 'compact' mode stays compact until the user
 * expands; 'full' never shrinks.
 */
export function nextCompactState(s: CompactState, e: CompactEvent): CompactState {
  switch (e.type) {
    case 'arm':
      return { ...s, armed: true, armedAt: e.nowMs };
    case 'locationChange':
      return { ...s, armed: true, armedAt: e.nowMs, userExpanded: false };
    case 'userExpand':
      return s.compact || !s.userExpanded ? { ...s, compact: false, userExpanded: true, armed: false } : s;
    case 'evaluate': {
      if (e.mode === 'full') return s.compact || s.armed ? { ...s, compact: false, armed: false } : s;
      if (e.mode === 'compact') {
        const compact = !s.userExpanded;
        return s.compact === compact && !s.armed ? s : { ...s, compact, armed: false };
      }
      // Only a sign of rain expands a compact map: a transient 'unknown' (e.g. the newest frame
      // stale on return from background until the loop refreshes) must not make it jump.
      if (s.compact) return e.decision === 'wet' ? { ...s, compact: false, armed: false } : s;
      if (!s.armed) return s;
      if (e.nowMs - s.armedAt > QUIET_ARM_MS) return { ...s, armed: false };
      if (e.decision === 'quiet') return s.userExpanded ? { ...s, armed: false } : { ...s, compact: true, armed: false };
      // 'wet' is final for this trigger; 'unknown' keeps waiting for the inputs.
      return e.decision === 'wet' ? { ...s, armed: false } : s;
    }
  }
}

/**
 * Compact status line: "No echoes ≥20 dBZ within 150 mi · Nearest 140 mi NE".
 * Metric distances read in km ("within 240 km"); without any echo the
 * "Nearest" part is left out.
 */
export function quietLabel(echo: NearestEcho | null | undefined, units: Units): string {
  const radius = distanceUnit(units) === 'mi' ? `${QUIET_RADIUS_MI} mi` : `${Math.round(QUIET_RADIUS_KM / 10) * 10} km`;
  const head = `No echoes ≥${QUIET_MIN_DBZ} dBZ within ${radius}`;
  if (!echo) return head;
  return `${head} · Nearest ${formatDistance(echo.km / KM_PER_MI, units)} ${compassLabel(echo.bearingDeg)}`;
}

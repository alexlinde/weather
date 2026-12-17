import { describe, it, expect } from '@jest/globals';
import type { HourlyPoint, NowcastResponse } from '@weather-cloud/shared';

import {
  INITIAL_COMPACT_STATE,
  nearestEchoInRaster,
  nextCompactState,
  QUIET_ARM_MS,
  QUIET_MIN_BYTE,
  QUIET_RADIUS_KM,
  hourlyWetSoon,
  quietDecision,
  quietLabel,
  type CompactState,
  type NearestEcho,
  type QuietInputs,
} from './radarQuiet.utils';
import { haversineKm } from './radar.utils';

// 0.1° raster over 30–40 N, 110–100 W: 100 × 100.
const B = { west: -110, south: 30, east: -100, north: 40 };
const W = 100;
const H = 100;
const raster = () => new Uint8Array(W * H);
/** Set the pixel whose center is nearest lon/lat. */
function put(d: Uint8Array, lon: number, lat: number, v: number) {
  const px = Math.floor(((lon - B.west) / (B.east - B.west)) * W);
  const py = Math.floor(((B.north - lat) / (B.north - B.south)) * H);
  d[py * W + px] = v;
}
const center = (lon: number, lat: number) => ({
  lon: B.west + (Math.floor(((lon - B.west) / 10) * W) + 0.5) * 0.1,
  lat: B.north - (Math.floor(((B.north - lat) / 10) * H) + 0.5) * 0.1,
});

describe('nearestEchoInRaster', () => {
  it('returns null for an empty raster', () => {
    expect(nearestEchoInRaster(raster(), W, H, B, -105, 35, Infinity, QUIET_MIN_BYTE)).toBeNull();
  });

  it('ignores echoes below the threshold', () => {
    const d = raster();
    put(d, -104, 35, QUIET_MIN_BYTE - 1); // 19.5 dBZ
    expect(nearestEchoInRaster(d, W, H, B, -105, 35, Infinity, QUIET_MIN_BYTE)).toBeNull();
  });

  it('finds the nearest echo, its great-circle distance and bearing, and the strongest within the radius', () => {
    const d = raster();
    put(d, -103, 35.02, 110); // ~182 km east
    put(d, -105.02, 36.5, 140); // ~166 km north, 40 dBZ
    put(d, -101, 39, 160); // far
    const e = nearestEchoInRaster(d, W, H, B, -105, 35, Infinity, QUIET_MIN_BYTE)!;
    const n = center(-105.02, 36.5);
    expect(e.km).toBeCloseTo(haversineKm(35, -105, n.lat, n.lon), 6);
    expect(e.km).toBeGreaterThan(160);
    expect(e.km).toBeLessThan(170);
    expect(e.bearingDeg < 5 || e.bearingDeg > 355).toBe(true);
    expect(e.maxDbz).toBe(160 / 2 - 30); // the far one counts with an unlimited radius
  });

  it('limits the search (and maxDbz) to maxKm', () => {
    const d = raster();
    put(d, -103, 35.02, 110);
    put(d, -101, 39, 160);
    const e = nearestEchoInRaster(d, W, H, B, -105, 35, 250, QUIET_MIN_BYTE)!;
    expect(e.maxDbz).toBe(110 / 2 - 30);
    expect(e.bearingDeg).toBeGreaterThan(80);
    expect(e.bearingDeg).toBeLessThan(100);
    expect(nearestEchoInRaster(d, W, H, B, -105, 35, 100, QUIET_MIN_BYTE)).toBeNull();
  });

  it('works from a point outside the raster', () => {
    const d = raster();
    put(d, -109.95, 30.05, 120);
    const e = nearestEchoInRaster(d, W, H, B, -115, 25, Infinity, QUIET_MIN_BYTE)!;
    expect(e.bearingDeg).toBeGreaterThan(20);
    expect(e.bearingDeg).toBeLessThan(60);
  });
});

const dryNowcast = { steps: [{ minutes: 0, intensity: 'none', probability: 0 }] } as unknown as NowcastResponse;
const wetNowcast = { steps: [{ minutes: 5, intensity: 'light', probability: 0.6 }] } as unknown as NowcastResponse;
const NOW = Date.parse('2026-12-17T18:00:00Z');
const BLANK_HOUR = { temp: null, dewPoint: null, skyCover: null, windSpeed: null, windGust: null, windDir: null, precip: null, snow: null, weather: null };
const hour = (offsetH: number, pop: number | null): HourlyPoint => ({
  ...BLANK_HOUR,
  time: new Date(NOW + offsetH * 3600_000).toISOString(),
  pop,
});
const far: NearestEcho = { km: QUIET_RADIUS_KM + 10, bearingDeg: 45, maxDbz: 30 };

const quietInputs = (p: Partial<QuietInputs> = {}): QuietInputs => ({
  reflectivityComposite: true,
  nearestEcho: far,
  frameTime: new Date(NOW - 4 * 60_000).toISOString(),
  nowcast: dryNowcast,
  hourly: [hour(0, 10), hour(1, 20)],
  pinSet: false,
  interacting: false,
  nowMs: NOW,
  ...p,
});

describe('quietDecision', () => {
  it('is quiet with every input known and dry', () => {
    expect(quietDecision(quietInputs())).toBe('quiet');
    expect(quietDecision(quietInputs({ nearestEcho: null }))).toBe('quiet');
    expect(quietDecision(quietInputs({ hourly: null }))).toBe('quiet'); // outside NWS coverage
  });

  it('is wet for a near echo, wet nowcast, a likely hour, a pin, a gesture or another mode / product', () => {
    expect(quietDecision(quietInputs({ nearestEcho: { ...far, km: QUIET_RADIUS_KM - 1 } }))).toBe('wet');
    expect(quietDecision(quietInputs({ nowcast: wetNowcast }))).toBe('wet');
    expect(quietDecision(quietInputs({ hourly: [hour(2, 30)] }))).toBe('wet');
    expect(quietDecision(quietInputs({ pinSet: true }))).toBe('wet');
    expect(quietDecision(quietInputs({ interacting: true }))).toBe('wet');
    expect(quietDecision(quietInputs({ reflectivityComposite: false }))).toBe('wet');
  });

  it('is unknown while an input is missing or the frame is stale', () => {
    expect(quietDecision(quietInputs({ nearestEcho: undefined }))).toBe('unknown');
    expect(quietDecision(quietInputs({ nowcast: undefined }))).toBe('unknown');
    expect(quietDecision(quietInputs({ hourly: undefined }))).toBe('unknown');
    expect(quietDecision(quietInputs({ frameTime: null }))).toBe('unknown');
    expect(quietDecision(quietInputs({ frameTime: new Date(NOW - 21 * 60_000).toISOString() }))).toBe('unknown');
  });
});

describe('hourlyWetSoon', () => {
  it('looks at the current hour and the next 3 h only', () => {
    expect(hourlyWetSoon([hour(-0.5, 50)], NOW)).toBe(true); // the hour in progress
    expect(hourlyWetSoon([hour(-1, 50)], NOW)).toBe(false); // ended
    expect(hourlyWetSoon([hour(2.9, 30)], NOW)).toBe(true);
    expect(hourlyWetSoon([hour(3, 90)], NOW)).toBe(false);
    expect(hourlyWetSoon([hour(1, 29), hour(1, null)], NOW)).toBe(false);
  });
});

describe('nextCompactState (hysteresis)', () => {
  const armed: CompactState = { ...INITIAL_COMPACT_STATE, armedAt: NOW };
  const ev = (decision: 'quiet' | 'wet' | 'unknown', mode: 'auto' | 'full' | 'compact' = 'auto', nowMs = NOW + 1000) =>
    ({ type: 'evaluate', decision, mode, nowMs }) as const;

  it('shrinks when quiet while armed (initial load), waiting through unknown', () => {
    let s = nextCompactState(armed, ev('unknown'));
    expect(s.compact).toBe(false);
    expect(s.armed).toBe(true);
    s = nextCompactState(s, ev('quiet'));
    expect(s).toMatchObject({ compact: true, armed: false });
  });

  it('never shrinks once disarmed (wet seen, or the arm window lapsed)', () => {
    let s = nextCompactState(armed, ev('wet'));
    expect(s.armed).toBe(false);
    s = nextCompactState(s, ev('quiet'));
    expect(s.compact).toBe(false);
    const lapsed = nextCompactState(armed, ev('quiet', 'auto', NOW + QUIET_ARM_MS + 1));
    expect(lapsed.compact).toBe(false);
  });

  it('expands at any time when no longer quiet, and re-arms on foreground / location change', () => {
    let s = nextCompactState(armed, ev('quiet'));
    s = nextCompactState(s, ev('wet'));
    expect(s.compact).toBe(false);
    s = nextCompactState(s, ev('quiet'));
    expect(s.compact).toBe(false);
    s = nextCompactState(s, { type: 'arm', nowMs: NOW + 5000 });
    s = nextCompactState(s, ev('quiet', 'auto', NOW + 6000));
    expect(s.compact).toBe(true);
  });

  it('a compact map holds through a transient unknown (stale frame on return from background)', () => {
    let s = nextCompactState(armed, ev('quiet'));
    s = nextCompactState(s, ev('unknown', 'auto', NOW + 60 * 60_000));
    expect(s.compact).toBe(true);
    s = nextCompactState(s, ev('wet', 'auto', NOW + 61 * 60_000));
    expect(s.compact).toBe(false);
  });

  it('remembers a user expand until the location changes', () => {
    let s = nextCompactState(armed, ev('quiet'));
    s = nextCompactState(s, { type: 'userExpand' });
    expect(s).toMatchObject({ compact: false, userExpanded: true });
    s = nextCompactState(s, { type: 'arm', nowMs: NOW + 2000 });
    s = nextCompactState(s, ev('quiet', 'auto', NOW + 3000));
    expect(s.compact).toBe(false);
    s = nextCompactState(s, { type: 'locationChange', nowMs: NOW + 4000 });
    s = nextCompactState(s, ev('quiet', 'auto', NOW + 5000));
    expect(s.compact).toBe(true);
  });

  it('Always full never shrinks; Compact stays compact whatever the weather until expanded', () => {
    expect(nextCompactState(armed, ev('quiet', 'full')).compact).toBe(false);
    let s = nextCompactState(armed, ev('wet', 'compact'));
    expect(s.compact).toBe(true);
    s = nextCompactState(s, { type: 'userExpand' });
    s = nextCompactState(s, ev('quiet', 'compact'));
    expect(s.compact).toBe(false);
  });
});

describe('quietLabel', () => {
  const echo: NearestEcho = { km: 140 * 1.609344, bearingDeg: 44, maxDbz: 35 };
  it('imperial / British: miles', () => {
    expect(quietLabel(echo, 'e')).toBe('No echoes ≥20 dBZ within 150 mi · Nearest 140 mi NE');
    expect(quietLabel(echo, 'h')).toBe('No echoes ≥20 dBZ within 150 mi · Nearest 140 mi NE');
  });
  it('metric: km', () => {
    expect(quietLabel(echo, 'm')).toBe('No echoes ≥20 dBZ within 240 km · Nearest 225 km NE');
  });
  it('omits the nearest part without any echo', () => {
    expect(quietLabel(null, 'e')).toBe('No echoes ≥20 dBZ within 150 mi');
  });
});

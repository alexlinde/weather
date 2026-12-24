import { describe, expect, it } from '@jest/globals';

import {
  altitudeDeg,
  azimuthDeg,
  bandLevelAt,
  CIVIL_ALT,
  DAY_MS,
  dayStartMs,
  forecastBands,
  fullMoonFrom,
  HORIZON_ALT,
  moonDistanceKm,
  moonPhaseDeg,
  moonPosition,
  moonTrack,
  moonUpHours,
  moonWidthExcess,
  skyBands,
  sunPosition,
  sunTrack,
  supermoonKm,
  type MoonUp,
  type Place,
} from './sky.utils';

const MIN = 60_000;
const NEW_YORK = { lat: 40.713, lon: -74.006 };
const TRUCKEE = { lat: 39.328, lon: -120.183 };

const moonAlt = (ms: number, p: Place) => altitudeDeg(moonPosition(ms, p));
const sunAlt = (ms: number, p: Place) => altitudeDeg(sunPosition(ms, p));
const isUp = (ms: number, p: Place) => moonAlt(ms, p) > HORIZON_ALT;

/** Moonrise and moonset of a day (minutes), as a forecast would give them. */
function moonEvents(dayStart: number, p: Place): { rise: number | null; set: number | null } {
  const out: { rise: number | null; set: number | null } = { rise: null, set: null };
  for (let m = 0; m < 1440; m += 1) {
    const a = isUp(dayStart + m * MIN, p);
    if (a !== isUp(dayStart + (m + 1) * MIN, p)) out[a ? 'set' : 'rise'] ??= m + 0.5;
  }
  return out;
}

const inHours = (up: MoonUp, m: number): boolean =>
  up === 'all-day' || (up !== null && (up.from <= up.to ? m >= up.from && m <= up.to : m >= up.from || m <= up.to));

describe('sun and moon against independent times (2026-12-24)', () => {
  it.each([
    ['New York', NEW_YORK, '-05:00', { sunrise: '07:17:45', sunset: '16:33:45', moonrise: '17:14:04', moonset: '08:07:33' }],
    ['Truckee', TRUCKEE, '-08:00', { sunrise: '07:18:41', sunset: '16:42:20', moonrise: '17:34:34', moonset: '08:13:46' }],
  ])('%s crosses the horizon within 2 minutes of them', (_name, p, offset, times) => {
    for (const [event, time] of Object.entries(times)) {
      const ms = Date.parse(`2026-12-24T${time}${offset}`);
      const alt = event.startsWith('sun') ? sunAlt : moonAlt;
      const rising = event.endsWith('rise');
      expect(alt(ms - 2 * MIN, p) < HORIZON_ALT).toBe(rising);
      expect(alt(ms + 2 * MIN, p) < HORIZON_ALT).toBe(!rising);
    }
  });

  it('puts the moon at its highest over Truckee at 77.4°', () => {
    const start = Date.parse('2026-12-24T00:00-08:00');
    const top = Math.max(...Array.from({ length: 1440 }, (_, m) => moonAlt(start + m * MIN, TRUCKEE)));
    expect(top).toBeCloseTo(77.4, 0);
    expect(Math.abs(top - 77.4)).toBeLessThan(0.3);
  });

  it('has the noon sun in the south up north and in the north down south', () => {
    expect(azimuthDeg(sunPosition(Date.parse('2026-12-24T12:00-08:00'), TRUCKEE))).toBeCloseTo(180, -1);
    const sydney = { lat: -33.869, lon: 151.209 };
    const az = azimuthDeg(sunPosition(Date.parse('2026-12-24T13:00+11:00'), sydney));
    expect(Math.min(az, 360 - az)).toBeLessThan(25);
  });
});

describe('full moons', () => {
  it.each([
    ['2026-12-24T01:28Z', 356_763],
    ['2027-01-22T12:17Z', 357_654],
  ])('%s, %d km', (iso, km) => {
    const ms = fullMoonFrom(Date.parse(iso) - 5 * DAY_MS);
    expect(Math.abs(ms - Date.parse(iso))).toBeLessThan(10 * MIN);
    expect(Math.abs(moonDistanceKm(ms) - km)).toBeLessThan(100);
    expect(moonPhaseDeg(ms)).toBeCloseTo(180, 0);
  });

  it('is 7.9% wider than average on 2026-12-24', () => {
    expect(moonWidthExcess(moonDistanceKm(Date.parse('2026-12-24T01:28Z'))) * 100).toBeCloseTo(7.9, 1);
  });

  it('calls it a supermoon the day before, on the day and the day after', () => {
    const day = (ymd: string) => supermoonKm(Date.parse(`${ymd}T00:00Z`));
    expect(day('2026-12-22')).toBeNull();
    for (const d of ['2026-12-23', '2026-12-24', '2026-12-25']) expect(day(d)).toBeLessThan(357_000);
    expect(day('2026-12-26')).toBeNull();
    // A full moon at an ordinary distance.
    const far = fullMoonFrom(Date.parse('2027-06-01T00:00Z'));
    expect(moonDistanceKm(far)).toBeGreaterThan(380_000);
    expect(supermoonKm(dayStartMs(far, 0))).toBeNull();
  });
});

describe('one local day', () => {
  it('starts at local midnight', () => {
    expect(dayStartMs(Date.parse('2026-12-24T01:00Z'), -480)).toBe(Date.parse('2026-12-23T00:00-08:00'));
    expect(dayStartMs(Date.parse('2026-12-24T00:00+05:30'), 330)).toBe(Date.parse('2026-12-24T00:00+05:30'));
  });

  it('shades an ordinary day: twilight, day, twilight, night (over midnight)', () => {
    const bands = skyBands(Date.parse('2026-12-24T00:00-08:00'), TRUCKEE);
    expect(bands.map((b) => b.level)).toEqual(['twilight', 'day', 'twilight', 'night']);
    expect(Math.abs(bands[1].from - (7 * 60 + 18.7))).toBeLessThan(2);
    expect(Math.abs(bands[2].from - (16 * 60 + 42.3))).toBeLessThan(2);
    expect(bandLevelAt(bands, 0)).toBe('night');
    expect(bandLevelAt(bands, 720)).toBe('day');
    expect(bandLevelAt(bands, 1439)).toBe('night');
  });

  it.each([
    ['Reykjavik in June never gets dark', 64.147, -21.943, '2026-06-21', ['day', 'twilight']],
    ['Svalbard in June', 78.22, 15.65, '2026-06-21', ['day']],
    ['Svalbard in December', 78.22, 15.65, '2026-12-21', ['night']],
    ['Tromsø in December: twilight at noon only', 69.65, 18.96, '2026-12-21', ['night', 'twilight']],
  ])('%s', (_name, lat, lon, ymd, levels) => {
    const start = Date.parse(`${ymd}T00:00Z`);
    const bands = skyBands(start, { lat, lon });
    expect(bands.map((b) => b.level).sort()).toEqual(levels);
    for (let m = 5; m < 1440; m += 10) {
      const alt = sunAlt(start + m * MIN, { lat, lon });
      if (Math.min(Math.abs(alt - CIVIL_ALT), Math.abs(alt - HORIZON_ALT)) < 0.01) continue;
      expect(bandLevelAt(bands, m)).toBe(alt < CIVIL_ALT ? 'night' : alt < HORIZON_ALT ? 'twilight' : 'day');
    }
  });

  it('falls back to the forecast times', () => {
    expect(forecastBands(430, 997)).toEqual([{ from: 430, level: 'day' }, { from: 997, level: 'night' }]);
    expect(bandLevelAt(forecastBands(430, null), 100)).toBe('night');
    expect(bandLevelAt(forecastBands(null, 997), 100)).toBe('day');
    expect(forecastBands(null, null)).toHaveLength(1);
  });

  it('gives tracks that overlap by one fade', () => {
    const start = Date.parse('2026-12-24T00:00-08:00');
    expect(sunTrack(start, TRUCKEE)).toHaveLength(144 + 19);
    expect(moonTrack(start, TRUCKEE)).toHaveLength(149 + 19);
    // The sun is nearly back where it was a day earlier, so the faded ends lie on each other.
    const t = sunTrack(start, TRUCKEE);
    expect(Math.hypot(t[0][0] - t[144][0], t[0][1] - t[144][1], t[0][2] - t[144][2])).toBeLessThan(0.01);
  });
});

describe('hours the moon is up', () => {
  it('runs from or to midnight without one event; without both it is all day or never', () => {
    expect(moonUpHours(1000, 480, true)).toEqual({ from: 1000, to: 480 });
    expect(moonUpHours(600, null, false)).toEqual({ from: 600, to: 1440 });
    expect(moonUpHours(null, 480, true)).toEqual({ from: 0, to: 480 });
    expect(moonUpHours(null, null, true)).toBe('all-day');
    expect(moonUpHours(null, null, false)).toBeNull();
  });

  it.each([
    ['Truckee', TRUCKEE, -480],
    ['Tromsø', { lat: 69.65, lon: 18.96 }, 60],
  ])('match its altitude through two months: %s', (_name, place, offset) => {
    const kinds = new Set<string>();
    const first = dayStartMs(Date.parse('2026-12-01T12:00Z'), offset);
    for (let d = 0; d < 60; d++) {
      const start = first + d * DAY_MS;
      const { rise, set } = moonEvents(start, place);
      const up = moonUpHours(rise, set, isUp(start + DAY_MS / 2, place));
      kinds.add(rise !== null && set !== null ? 'both' : rise !== null ? 'rise' : set !== null ? 'set' : up ? 'ring' : 'none');
      for (let m = 0; m < 1440; m += 7) expect(inHours(up, m)).toBe(isUp(start + m * MIN, place));
    }
    // Every kind of day came up.
    expect([...kinds].sort()).toEqual(offset === 60 ? expect.arrayContaining(['both', 'none', 'ring']) : ['both', 'rise', 'set']);
  });
});

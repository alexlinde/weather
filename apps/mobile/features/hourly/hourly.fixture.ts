import type { HourlyForecast, HourlyPoint, ObservedHour } from '@weather-cloud/shared';

/** 12:30 PST on Sat 2026-12-12. */
export const FIXTURE_NOW = Date.parse('2026-12-12T20:30:00Z');
const START = Date.parse('2026-12-12T05:00:00Z');
const HOUR = 3_600_000;

/** "2026-12-11T21:00:00-08:00" for a UTC ms (PST). */
export function pst(ms: number): string {
  const d = new Date(ms - 8 * HOUR);
  return `${d.toISOString().slice(0, 19)}-08:00`;
}

/**
 * Test fixture: 72 NWS hours from 05Z (21:00 PST Fri), temperature 20 + i/2,
 * dew 10; 6 h rain periods of 0.12 in from 18Z Sat, snow 1.2 in from 00Z Sun;
 * observed hours 08Z–20Z, 3° below NWS.
 */
export function makeHourly(overrides: Partial<HourlyForecast> = {}): HourlyForecast {
  const hours: HourlyPoint[] = Array.from({ length: 72 }, (_, i) => {
    const ms = START + i * HOUR;
    const rain = i >= 13 && i < 19 ? 0.02 : 0;
    const snow = i >= 19 && i < 25 ? 0.2 : 0;
    return {
      time: pst(ms),
      temp: 20 + i / 2,
      dewPoint: 10,
      skyCover: 50,
      windSpeed: 8,
      windGust: 15,
      windDir: 225,
      pop: i >= 13 && i < 25 ? 60 : 10,
      precip: i >= 13 && i < 25 ? 0.02 : 0,
      snow,
      weather: rain > 0 ? 'Chance light rain' : snow > 0 ? 'Snow likely' : null,
    };
  });
  const observed: ObservedHour[] = Array.from({ length: 13 }, (_, k) => {
    const i = k + 3;
    const ms = START + i * HOUR;
    return {
      time: pst(ms),
      obsTime: pst(ms + 45 * 60_000),
      temp: 20 + i / 2 - 3,
      tempHigh: null,
      tempLow: null,
      dewPoint: 8,
      windSpeed: 5,
      windGust: 11,
      windDir: 200,
      precip: k === 12 ? 0.01 : 0,
    };
  });
  return {
    source: 'NWS',
    office: 'REV',
    gridX: 32,
    gridY: 101,
    updateTime: '2026-12-12T11:30:41+00:00',
    fetchedAt: '2026-12-12T20:25:00Z',
    stale: false,
    timeZone: 'America/Los_Angeles',
    units: 'e',
    hours,
    precipPeriods: [
      { start: pst(START + 13 * HOUR), hours: 6, amount: 0.12 },
      { start: pst(START + 19 * HOUR), hours: 6, amount: 0.12 },
    ],
    snowPeriods: [
      { start: pst(START + 13 * HOUR), hours: 6, amount: 0 },
      { start: pst(START + 19 * HOUR), hours: 6, amount: 1.2 },
    ],
    stationId: 'KCATRUCK306',
    observed,
    observedStale: false,
    ...overrides,
  };
}

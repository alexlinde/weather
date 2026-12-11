import { describe, it, expect } from '@jest/globals';
import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';
import {
  compactAge,
  denseDataItems,
  moonTimes,
  rangeBar,
  rangeScale,
  significantPrecip,
  todayPhrases,
} from './weather.utils';

const current: CurrentObservation = {
  stationId: 'KCATRUCK306',
  neighborhood: 'Truckee',
  observationTime: '2026-12-11T14:30:00',
  observationEpoch: 1_000_000,
  lat: 39.3,
  lon: -120.2,
  temp: 40,
  feelsLike: 36,
  dewPoint: 24.6,
  humidity: 56,
  pressure: 30.07,
  precipRate: 0,
  precipTotal: 0,
  windSpeed: 5,
  windDir: 225,
  windGust: 9,
  uv: 1,
  solarRadiation: 120,
  units: 'e',
};
const NOW = 1_000_000 * 1000 + 4 * 60_000;

describe('denseDataItems', () => {
  it('lists dew, RH, pressure with trend, rain, UV, station and age', () => {
    const items = denseDataItems(current, 'e', { trend: 'falling', nowMs: NOW });
    expect(items.map((i) => i.key)).toEqual(['dew', 'rh', 'pressure', 'rain', 'uv', 'station']);
    expect(items.map((i) => `${i.label ?? ''}${i.label ? ' ' : ''}${i.value}`)).toEqual([
      'Dew 25°',
      'RH 56%',
      '30.07 inHg ↘',
      'Rain 0 in/hr',
      'UV 1',
      'KCATRUCK306 · 4m',
    ]);
  });

  it('hides null sensors and the arrow without a trend', () => {
    const items = denseDataItems(
      { ...current, dewPoint: null, uv: null, precipRate: null },
      'm',
      { trend: null, nowMs: NOW },
    );
    expect(items.map((i) => i.key)).toEqual(['rh', 'pressure', 'station']);
    expect(items[1].value).toBe('30.1 hPa');
  });

  it('adds the distance for a nearest-station location', () => {
    const items = denseDataItems({ ...current, distanceMi: 1.24 }, 'e', { nowMs: NOW });
    expect(items.at(-1)?.value).toBe('KCATRUCK306 · 1.2 mi · 4m');
  });
});

describe('compactAge', () => {
  it('formats minutes and hours', () => {
    expect(compactAge(100, 100_000 + 10_000)).toBe('now');
    expect(compactAge(0, 5 * 60_000)).toBe('5m');
    expect(compactAge(0, 125 * 60_000)).toBe('2h');
    expect(compactAge(null, 0)).toBeNull();
  });
});

const fd = (over: Partial<ForecastDay>): ForecastDay => ({
  dayOfWeek: 'Friday',
  validDate: '2026-12-11',
  dayIcon: 32,
  dayPhrase: 'Sunny',
  dayPrecipChance: 0,
  dayTemp: 40,
  dayHumidity: 50,
  dayWindSpeed: 5,
  dayWindDir: 'W',
  nightIcon: 31,
  nightPhrase: 'Clear',
  nightPrecipChance: 0,
  nightTemp: 20,
  nightHumidity: 60,
  nightWindSpeed: 3,
  nightWindDir: 'N',
  tempHigh: 40,
  tempLow: 20,
  sunrise: '2026-12-11T07:10:50-0800',
  sunset: '2026-12-11T16:37:30-0800',
  moonPhase: 'Waxing Crescent',
  ...over,
});

describe('range bars', () => {
  const days = [fd({ tempHigh: 40, tempLow: 20 }), fd({ tempHigh: 50, tempLow: 30 }), fd({ tempHigh: null, tempLow: 10 })];

  it('shares one scale over every high and low', () => {
    expect(rangeScale(days)).toEqual({ min: 10, max: 50 });
    expect(rangeScale([])).toBeNull();
    expect(rangeScale([fd({ tempHigh: 5, tempLow: 5 })])).toEqual({ min: 4, max: 6 });
  });

  it('places each bar on the shared scale', () => {
    const scale = rangeScale(days)!;
    expect(rangeBar(days[0], scale)).toEqual({ left: 0.25, width: 0.5 });
    expect(rangeBar(days[1], scale)).toEqual({ left: 0.5, width: 0.5 });
    // missing high collapses to a minimum-width tick at the low
    expect(rangeBar(days[2], scale)).toEqual({ left: 0, width: 0.02 });
    expect(rangeBar(fd({ tempHigh: null, tempLow: null }), scale)).toBeNull();
  });
});

describe('significantPrecip', () => {
  it('shows the larger chance only when >= 20 %', () => {
    expect(significantPrecip(fd({ dayPrecipChance: 10, nightPrecipChance: 15 }))).toBeNull();
    expect(significantPrecip(fd({ dayPrecipChance: 20, nightPrecipChance: 5 }))).toBe(20);
    expect(significantPrecip(fd({ dayPrecipChance: null, nightPrecipChance: 64.6 }))).toBe(65);
    expect(significantPrecip(fd({ dayPrecipChance: null, nightPrecipChance: null }))).toBeNull();
  });
});

describe('todayPhrases', () => {
  it('returns day and night with precip chance (hidden at 0)', () => {
    expect(todayPhrases(fd({ dayPhrase: 'Sunny', nightPhrase: 'Snow', nightPrecipChance: 20 }))).toEqual([
      { label: 'Today', phrase: 'Sunny', precip: null },
      { label: 'Tonight', phrase: 'Snow', precip: 20 },
    ]);
  });
  it('drops the day part once the forecast has', () => {
    expect(todayPhrases(fd({ dayPhrase: null })).map((p) => p.label)).toEqual(['Tonight']);
    expect(todayPhrases(null)).toEqual([]);
  });
});

describe('moonTimes', () => {
  it('formats moonrise and moonset with the phase', () => {
    expect(
      moonTimes(fd({ moonrise: '2026-12-11T11:02:00-0800', moonset: '2026-12-11T21:41:00-0800' })),
    ).toEqual({ rise: '11:02 AM', set: '9:41 PM', phase: 'Waxing Crescent' });
  });
  it('keeps the other event when one does not occur', () => {
    expect(moonTimes(fd({ moonrise: '2026-12-11T23:58:00-0800', moonset: null }))).toEqual({
      rise: '11:58 PM',
      set: null,
      phase: 'Waxing Crescent',
    });
  });
  it('is null when the backend sent neither field', () => {
    expect(moonTimes(fd({}))).toBeNull();
    expect(moonTimes(null)).toBeNull();
  });
});

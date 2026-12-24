import { describe, it, expect } from '@jest/globals';
import type { ForecastDay } from '@weather-cloud/shared';
import {
  calendarDate,
  formatTime,
  degToCardinal,
  getWeatherIcon,
  parseIsoMs,
  todayCondition,
  shouldShowFeelsLike,
  formatWindSummary,
  roundTo,
} from './weather.utils';

describe('formatTime', () => {
  it('returns dash for null', () => {
    expect(formatTime(null)).toBe('—');
  });

  it('returns dash for empty string', () => {
    expect(formatTime('')).toBe('—');
  });

  it('parses ISO string with timezone offset (station-local time)', () => {
    expect(formatTime('2026-04-05T06:30:00-0600')).toBe('6:30 AM');
    expect(formatTime('2026-04-05T19:45:00-0600')).toBe('7:45 PM');
  });

  it('parses ISO string without timezone offset', () => {
    expect(formatTime('2026-04-05T14:30:00')).toBe('2:30 PM');
  });

  it('parses space-separated datetime (PWS obsTimeLocal format)', () => {
    expect(formatTime('2026-04-05 14:30:00')).toBe('2:30 PM');
  });

  it('displays noon correctly', () => {
    expect(formatTime('2026-04-05T12:00:00-0600')).toBe('12:00 PM');
  });

  it('displays midnight correctly', () => {
    expect(formatTime('2026-04-05T00:15:00-0600')).toBe('12:15 AM');
  });

  it('preserves station-local time regardless of any offset', () => {
    // Same wall-clock time with different offsets should display identically
    expect(formatTime('2026-04-05T06:30:00-0600')).toBe('6:30 AM');
    expect(formatTime('2026-04-05T06:30:00+0530')).toBe('6:30 AM');
    expect(formatTime('2026-04-05T06:30:00Z')).toBe('6:30 AM');
  });
});

describe('calendarDate', () => {
  it('reads the day and month from the string, across a month end', () => {
    expect(calendarDate('2026-12-31')).toEqual({ day: 31, spoken: 'December 31' });
    expect(calendarDate('2027-01-01')).toEqual({ day: 1, spoken: 'January 1' });
  });
  it('keeps the written date whatever the offset', () => {
    expect(calendarDate('2026-12-24T23:30:00-0800')?.day).toBe(24);
    expect(calendarDate('2026-12-24T00:30:00+1300')?.day).toBe(24);
  });
  it('is null when there is no calendar date', () => {
    for (const v of [null, undefined, '', 'd0', '2026-13-01', '2026-12-00']) expect(calendarDate(v)).toBeNull();
  });
});

describe('degToCardinal', () => {
  it('returns dash for null', () => {
    expect(degToCardinal(null)).toBe('—');
  });

  it('returns N for 0 degrees', () => {
    expect(degToCardinal(0)).toBe('N');
  });

  it('returns E for 90 degrees', () => {
    expect(degToCardinal(90)).toBe('E');
  });
});

describe('getWeatherIcon', () => {
  it('returns null for a missing code', () => {
    expect(getWeatherIcon(null)).toBeNull();
    expect(getWeatherIcon(undefined)).toBeNull();
  });

  it('maps day and night codes to glyphs', () => {
    expect(getWeatherIcon(32)).toBe('weather-sunny');
    expect(getWeatherIcon(31)).toBe('weather-night');
    expect(getWeatherIcon(30)).toBe('weather-partly-cloudy');
    expect(getWeatherIcon(29)).toBe('weather-night-partly-cloudy');
    expect(getWeatherIcon(4)).toBe('weather-lightning-rainy');
    expect(getWeatherIcon(16)).toBe('weather-snowy');
  });

  it('returns the fallback glyph for an unknown code (44 = n/a)', () => {
    expect(getWeatherIcon(44)).toBe('thermometer');
    expect(getWeatherIcon(999)).toBe('thermometer');
  });

  it('maps every documented code to a real MaterialCommunityIcons glyph', () => {
    const glyphs = require('@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json') as Record<string, number>;
    for (let code = 0; code <= 47; code++) {
      const g = getWeatherIcon(code);
      expect(g !== null && g in glyphs).toBe(true);
    }
  });
});

const day = (over: Partial<ForecastDay> = {}): ForecastDay => ({
  dayOfWeek: 'Friday',
  validDate: '2026-12-11',
  dayIcon: 34,
  dayPhrase: 'Mostly Sunny',
  dayPrecipChance: 3,
  dayTemp: 38,
  dayHumidity: 50,
  dayWindSpeed: 8,
  dayWindDir: 'WNW',
  nightIcon: 29,
  nightPhrase: 'Partly Cloudy',
  nightPrecipChance: 6,
  nightTemp: 17,
  nightHumidity: 79,
  nightWindSpeed: 2,
  nightWindDir: 'NE',
  tempHigh: 38,
  tempLow: 21,
  sunrise: '2026-12-11T07:10:50-0800',
  sunset: '2026-12-11T16:37:30-0800',
  moonPhase: 'Waxing Crescent',
  ...over,
});

describe('parseIsoMs', () => {
  it('accepts an offset without a colon', () => {
    expect(parseIsoMs('2026-12-11T16:37:30-0800')).toBe(Date.UTC(2026, 11, 12, 0, 37, 30));
  });
  it('returns NaN for missing or invalid input', () => {
    expect(parseIsoMs(null)).toBeNaN();
    expect(parseIsoMs('nope')).toBeNaN();
  });
});

describe('todayCondition', () => {
  const noon = Date.UTC(2026, 11, 11, 20, 0); // 12:00 PST
  const evening = Date.UTC(2026, 11, 12, 3, 0); // 19:00 PST

  it('uses the day part before sunset', () => {
    expect(todayCondition(day(), noon)).toEqual({ icon: 'weather-sunny', phrase: 'Mostly Sunny', part: 'day' });
  });
  it('uses the night part after sunset', () => {
    expect(todayCondition(day(), evening)).toEqual({
      icon: 'weather-night-partly-cloudy',
      phrase: 'Partly Cloudy',
      part: 'night',
    });
  });
  it('falls back to the night part when the day part has expired (null)', () => {
    expect(todayCondition(day({ dayIcon: null, dayPhrase: null }), noon)?.part).toBe('night');
  });
  it('returns null without a forecast or any daypart', () => {
    expect(todayCondition(null, noon)).toBeNull();
    expect(todayCondition(day({ dayIcon: null, dayPhrase: null, nightIcon: null, nightPhrase: null }), noon)).toBeNull();
  });
});

describe('shouldShowFeelsLike', () => {
  it('hides feels-like within 1 degree of the temperature', () => {
    expect(shouldShowFeelsLike(39, 39)).toBe(false);
    expect(shouldShowFeelsLike(39.2, 38.6)).toBe(false);
    expect(shouldShowFeelsLike(39, 38)).toBe(true);
    expect(shouldShowFeelsLike(39, null)).toBe(false);
    expect(shouldShowFeelsLike(null, 30)).toBe(true);
  });
});

describe('formatWindSummary', () => {
  it('formats direction, speed and gust', () => {
    expect(formatWindSummary({ windSpeed: 8.4, windGust: 15, windDir: 292 }, 'e')).toBe('WNW 8 G 15 mph');
  });
  it('omits a gust that does not exceed the speed, and a missing direction', () => {
    expect(formatWindSummary({ windSpeed: 8, windGust: 8, windDir: null }, 'm')).toBe('8 km/h');
  });
  it('reads calm and missing', () => {
    expect(formatWindSummary({ windSpeed: 0, windGust: 0, windDir: 0 }, 'e')).toBe('Calm');
    expect(formatWindSummary({ windSpeed: null, windGust: 5, windDir: 90 }, 'e')).toBeNull();
  });
});

describe('roundTo', () => {
  it('rounds and passes null through', () => {
    expect(roundTo(30.126, 2)).toBe(30.13);
    expect(roundTo(51.4)).toBe(51);
    expect(roundTo(null)).toBeNull();
    expect(roundTo(Number.NaN)).toBeNull();
  });
});

import { describe, it, expect } from '@jest/globals';
import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';
import {
  AMOUNT_COLUMN_MIN,
  amountColumnWidth,
  amountWidth,
  spokenAmount,
  type PrecipAmount,
  forecastRows,
  formatRain,
  formatSnow,
  formatSnowRange,
  partAmount,
  formatSigned,
  formatTemp,
  formatTimeParts,
  moonIcon,
  moonTimes,
  obsLines,
  observationAge,
  rangeBar,
  rangeScale,
  significantPrecip,
  stripCells,
  ALL_UNITS,
  distanceUnit,
  formatDistance,
  formatWindSummary,
  imperialMeasures,
  imperialSpeed,
  isUnits,
  pressureDecimals,
  pressureUnit,
  rainDecimals,
  rainRateUnit,
  rainUnit,
  snowUnit,
  speedUnit,
  spokenDistanceUnit,
  spokenRainUnit,
  spokenSnowUnit,
  spokenSpeedUnit,
  spokenTempUnit,
  tempUnit,
  unitLabels,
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

describe('formatting', () => {
  it('uses U+2212 for negatives, never a hyphen', () => {
    expect(formatSigned(-6.4)).toBe('−6');
    expect(formatTemp(-4)).toBe('−4°');
    expect(formatTemp(-0.4)).toBe('0°');
    expect(formatTemp(12.6)).toBe('13°');
    expect(formatTemp(null)).toBe('—');
    expect(formatTemp(-12)).not.toContain('-');
  });

  it('splits a time into tabular digits and the AM/PM period', () => {
    expect(formatTimeParts('2026-12-11T07:10:50-0800')).toEqual({ time: '7:10', period: 'AM' });
    expect(formatTimeParts('2026-12-11T16:37:30-0800')).toEqual({ time: '4:37', period: 'PM' });
    expect(formatTimeParts(null)).toBeNull();
    expect(formatTimeParts('garbage')).toBeNull();
  });

  it('formats the observation age in words', () => {
    expect(observationAge(100, 100_000 + 10_000)).toBe('just now');
    expect(observationAge(0, 7 * 60_000)).toBe('7 min ago');
    expect(observationAge(0, 125 * 60_000)).toBe('2 h ago');
    expect(observationAge(null, 0)).toBeNull();
  });
});

describe('unit helpers', () => {
  it('answers per quantity: British is mph and miles with metric everything else', () => {
    const row = (u: 'e' | 'm' | 'h') => [
      tempUnit(u),
      speedUnit(u),
      distanceUnit(u),
      rainUnit(u),
      rainRateUnit(u),
      snowUnit(u),
      pressureUnit(u),
    ];
    expect(row('e')).toEqual(['°F', 'mph', 'mi', 'in', 'in/hr', 'in', 'inHg']);
    expect(row('m')).toEqual(['°C', 'km/h', 'km', 'mm', 'mm/hr', 'cm', 'hPa']);
    expect(row('h')).toEqual(['°C', 'mph', 'mi', 'mm', 'mm/hr', 'cm', 'hPa']);
    expect([imperialMeasures('h'), imperialSpeed('h')]).toEqual([false, true]);
    expect([rainDecimals('h'), pressureDecimals('h'), rainDecimals('e'), pressureDecimals('e')]).toEqual([1, 1, 2, 2]);
  });

  it('has spoken forms per quantity', () => {
    expect([spokenTempUnit('h'), spokenSpeedUnit('h'), spokenDistanceUnit('h'), spokenRainUnit('h'), spokenSnowUnit('h')]).toEqual([
      'degrees Celsius',
      'miles per hour',
      'miles',
      'millimeters',
      'centimeters',
    ]);
    expect([spokenSpeedUnit('m'), spokenDistanceUnit('m'), spokenRainUnit('e'), spokenSnowUnit('e')]).toEqual([
      'kilometers per hour',
      'kilometers',
      'inches',
      'inches',
    ]);
  });

  it('validates units values and keeps the label table in step', () => {
    expect(ALL_UNITS).toEqual(['e', 'm', 'h']);
    expect(ALL_UNITS.every(isUnits)).toBe(true);
    expect([isUnits('x'), isUnits(undefined), isUnits(null), isUnits('E')]).toEqual([false, false, false, false]);
    for (const u of ALL_UNITS) expect(unitLabels(u)).toMatchObject({ precip: rainUnit(u), precipRate: rainRateUnit(u), snow: snowUnit(u) });
  });

  it('formats British observations: mph wind, hPa and mm in the strip', () => {
    const uk: CurrentObservation = { ...current, units: 'h', temp: 8, dewPoint: 4, pressure: 1013.25, precipRate: 1.24, precipTotal: 3.3, windSpeed: 12, windGust: 20 };
    expect(formatWindSummary(uk, 'h')).toBe('SW 12 G 20 mph');
    expect(obsLines(uk, 'h', NOW).wind).toEqual({ value: 'SW 12 G 20', unit: 'mph' });
    expect(stripCells(uk, 'h').map((c) => [c.label, c.value, c.unit])).toEqual([
      ['Dew', '4°', undefined],
      ['RH', '56%', undefined],
      ['Baro', '1013', 'hPa'],
      ['Rain (hr)', '1.2', 'mm'],
      ['Rain (today)', '3.3', 'mm'],
    ]);
    expect(partAmount(2.5, 0, null, 'h')).toEqual({ kind: 'rain', value: '2.5', unit: 'mm' });
    expect(partAmount(0, 3, '2-4', 'h')).toEqual({ kind: 'snow', value: '2–4', unit: 'cm' });
    expect(formatRain(2.46, 'h')).toBe('2.5');
  });
});

describe('obsLines', () => {
  it('splits the wind value from its unit and gives the station line parts', () => {
    const o = obsLines(current, 'm', NOW);
    expect(o.wind).toEqual({ value: 'SW 5 G 9', unit: 'km/h' });
    expect(o.feels).toBe('36°');
    expect(o.station).toEqual({ id: 'KCATRUCK306', distance: null, age: '4 min ago', fallbackFrom: null });
    expect(obsLines({ ...current, distanceMi: 1.24 }, 'e', NOW).station.distance).toBe('1.2 mi');
    expect(obsLines({ ...current, distanceMi: 1.24 }, 'h', NOW).station.distance).toBe('1.2 mi');
    expect(obsLines({ ...current, distanceMi: 1.24 }, 'm', NOW).station.distance).toBe('2.0 km');
  });

  it('carries the pinned station a fallback observation stands in for', () => {
    const o = obsLines({ ...current, stationId: 'KNVRENO99', distanceMi: 0.8, fallbackFrom: 'KCATRUCK306' }, 'e', NOW);
    expect(o.station).toEqual({ id: 'KNVRENO99', distance: '0.8 mi', age: '4 min ago', fallbackFrom: 'KCATRUCK306' });
    expect(obsLines({ ...current, fallbackFrom: null }, 'e', NOW).station.fallbackFrom).toBeNull();
    expect(obsLines({ ...current, fallbackFrom: '' }, 'e', NOW).station.fallbackFrom).toBeNull();
  });

  it('calm has no unit; no sensor, no wind; feels hidden within 1°', () => {
    expect(obsLines({ ...current, windSpeed: 0, windGust: 0 }, 'e', NOW).wind).toEqual({ value: 'Calm', unit: null });
    expect(obsLines({ ...current, windSpeed: null }, 'e', NOW).wind).toBeNull();
    expect(obsLines({ ...current, feelsLike: 40.4 }, 'e', NOW).feels).toBeNull();
    expect(obsLines({ ...current, temp: -3, feelsLike: -8 }, 'e', NOW).feels).toBe('−8°');
  });
});

describe('stripCells', () => {
  it('lists dew, RH, baro (+ trend), rain rate and today\'s total with units after the values', () => {
    const cells = stripCells(current, 'e', { trend: 'falling' });
    expect(cells.map((c) => [c.label, c.value, c.unit])).toEqual([
      ['Dew', '25°', undefined],
      ['RH', '56%', undefined],
      ['Baro', '30.07', 'inHg'],
      ['Rain (hr)', '0.00', 'in'],
      ['Rain (today)', '0.00', 'in'],
    ]);
    expect(cells[2].trend).toBe('falling');
    expect(stripCells(current, 'm').map((c) => c.unit)).toEqual([undefined, undefined, 'hPa', 'mm', 'mm']);
  });

  it('keeps null sensors as empty cells (columns never shift)', () => {
    const cells = stripCells({ ...current, dewPoint: -4.2, humidity: null, pressure: null, precipTotal: null }, 'm', {
      trend: 'rising',
    });
    expect(cells.map((c) => c.key)).toEqual(['dew', 'rh', 'pressure', 'rain', 'total']);
    expect(cells.map((c) => c.value)).toEqual(['−4°', null, null, '0.0', null]);
    expect(cells[2].trend).toBeNull();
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

describe('forecastRows', () => {
  const noon = Date.parse('2026-12-11T12:00:00-08:00');
  const evening = Date.parse('2026-12-11T18:00:00-08:00');
  const days = [
    fd({ dayPhrase: 'Partly Cloudy', dayIcon: 30, dayPrecipChance: 2, nightPhrase: 'Snow', nightIcon: 16, nightPrecipChance: 20, tempHigh: 4, tempLow: -6 }),
    fd({ validDate: '2026-12-12', dayOfWeek: 'Saturday', dayPhrase: 'Sunny', dayIcon: 32, dayPrecipChance: 0, tempHigh: 7 }),
  ];

  it('Today (H) + Tonight (L) before sunset', () => {
    expect(forecastRows(days, noon)).toEqual([
      { part: 'today', label: 'Today', spokenLabel: 'Today', icon: 'weather-partly-cloudy', phrase: 'Partly Cloudy', precip: 2, temp: { kind: 'H', value: '4°' }, amount: null, spoken: 'Today: Partly Cloudy, high 4 degrees, 2 percent chance of precipitation' },
      { part: 'tonight', label: 'Tonight', spokenLabel: 'Tonight', icon: 'weather-snowy', phrase: 'Snow', precip: 20, temp: { kind: 'L', value: '−6°' }, amount: null, spoken: 'Tonight: Snow, low minus 6 degrees, 20 percent chance of precipitation' },
    ]);
  });

  it('Tonight (L) + tomorrow (H, by day name) after sunset, with a blank precip at 0', () => {
    const rows = forecastRows(days, evening);
    expect(rows.map((r) => r.label)).toEqual(['Tonight', 'Sat']);
    expect(rows[1]).toEqual({ part: 'tomorrow', label: 'Sat', spokenLabel: 'Saturday', icon: 'weather-sunny', phrase: 'Sunny', precip: null, temp: { kind: 'H', value: '7°' }, amount: null, spoken: 'Saturday: Sunny, high 7 degrees' });
  });

  it('switches early once the day part has been dropped; empty without a forecast', () => {
    const dropped = [fd({ ...days[0], dayPhrase: null, dayIcon: null, tempHigh: null }), days[1]];
    expect(forecastRows(dropped, noon).map((r) => r.part)).toEqual(['tonight', 'tomorrow']);
    expect(forecastRows([], noon)).toEqual([]);
  });
});

describe('precip amounts', () => {
  it('formats rain (2 decimals in, 1 mm), snow (1 decimal) and snow ranges; blank for none', () => {
    expect(formatRain(0.25, 'e')).toBe('0.25');
    expect(formatRain(6.11, 'm')).toBe('6.1');
    expect(formatRain(0, 'e')).toBeNull();
    expect(formatRain(null, 'e')).toBeNull();
    expect(formatSnow(2.3)).toBe('2.3');
    expect(formatSnow(0)).toBeNull();
    expect(formatSnowRange('1-3')).toBe('1–3');
    expect(formatSnowRange('< 1')).toBe('<1');
    expect(formatSnowRange('~ 1')).toBe('~1');
    expect(formatSnowRange('')).toBeNull();
  });

  it('one amount per part: snow (range when given) wins over rain; rain otherwise; null when dry', () => {
    expect(partAmount(0.2, 0.9, '~ 1', 'e')).toEqual({ kind: 'snow', value: '~1', unit: 'in' });
    expect(partAmount(0, 0.3, '', 'e')).toEqual({ kind: 'snow', value: '0.3', unit: 'in' });
    expect(partAmount(7, 2.3, '2-3', 'm')).toEqual({ kind: 'snow', value: '2–3', unit: 'cm' });
    expect(partAmount(0.11, 0, null, 'e')).toEqual({ kind: 'rain', value: '0.11', unit: 'in' });
    expect(partAmount(6.11, 0, null, 'm')).toEqual({ kind: 'rain', value: '6.1', unit: 'mm' });
    expect(partAmount(0, 0, '', 'e')).toBeNull();
  });

  it('forecast rows carry the part amounts', () => {
    const wet = [fd({ dayPhrase: 'Rain', dayIcon: 12, dayRain: 0.27, nightPhrase: 'Snow', nightIcon: 16, nightRain: 0.1, nightSnow: 1.4, nightSnowRange: '1-3' })];
    const rows = forecastRows(wet, Date.parse('2026-12-11T12:00:00-08:00'), 'e');
    expect(rows.map((r) => r.amount)).toEqual([
      { kind: 'rain', value: '0.27', unit: 'in' },
      { kind: 'snow', value: '1–3', unit: 'in' },
    ]);
    // The spoken sentence names the kind and spells the range and the unit out.
    expect(rows[0].spoken).toBe('Today: Rain, high 40 degrees, rain 0.27 inches');
    expect(rows[1].spoken).toMatch(/snow 1 to 3 inches$/);
  });

  it('speaks ranges, "less than" and "about" amounts with the full unit', () => {
    expect(spokenAmount({ kind: 'rain', value: '6.1', unit: 'mm' })).toBe('rain 6.1 millimeters');
    expect(spokenAmount({ kind: 'snow', value: '15–25', unit: 'cm' })).toBe('snow 15 to 25 centimeters');
    expect(spokenAmount({ kind: 'snow', value: '<1', unit: 'in' })).toBe('snow less than 1 inches');
    expect(spokenAmount({ kind: 'snow', value: '~1', unit: 'in' })).toBe('snow about 1 inches');
  });

  it('sizes the shared amount column: none when dry, a minimum for everyday amounts, wider for long snow ranges', () => {
    const col = (...amounts: (PrecipAmount | null)[]) => amountColumnWidth(amounts.map((amount) => ({ amount })));
    // Dry parts only: no column, the condition follows the chance.
    expect(col(null, null)).toBe(0);
    expect(col(null, { kind: 'rain', value: '0.5', unit: 'mm' })).toBe(AMOUNT_COLUMN_MIN);
    // Everyday amounts stay on the minimum, so the condition icon keeps its axis.
    expect(col({ kind: 'rain', value: '8.3', unit: 'mm' }, { kind: 'rain', value: '12.5', unit: 'mm' })).toBe(AMOUNT_COLUMN_MIN);
    expect(col({ kind: 'rain', value: '0.27', unit: 'in' }, { kind: 'snow', value: '1–3', unit: 'in' })).toBe(AMOUNT_COLUMN_MIN);
    // A two-digit snow range in cm needs more: both rows share the wider column.
    const wide = col({ kind: 'rain', value: '2.5', unit: 'mm' }, { kind: 'snow', value: '15–25', unit: 'cm' });
    expect(wide).toBeGreaterThan(AMOUNT_COLUMN_MIN);
    expect(wide).toBeGreaterThanOrEqual(amountWidth({ kind: 'snow', value: '15–25', unit: 'cm' }));
    // SF Pro: snowflake 14 + "15–25" 40.0 + " cm" 20.5 = 74.5 pt.
    expect(amountWidth({ kind: 'snow', value: '15–25', unit: 'cm' })).toBeGreaterThanOrEqual(74.5);
  });
});

describe('moonIcon', () => {
  it('maps every phase name to its glyph', () => {
    expect(moonIcon('New Moon')).toBe('moon-new');
    expect(moonIcon('Waxing Crescent')).toBe('moon-waxing-crescent');
    expect(moonIcon('First Quarter')).toBe('moon-first-quarter');
    expect(moonIcon('Waxing Gibbous')).toBe('moon-waxing-gibbous');
    expect(moonIcon('Full Moon')).toBe('moon-full');
    expect(moonIcon('Waning Gibbous')).toBe('moon-waning-gibbous');
    expect(moonIcon('Last Quarter')).toBe('moon-last-quarter');
    expect(moonIcon('Third Quarter')).toBe('moon-last-quarter');
    expect(moonIcon('Waning Crescent')).toBe('moon-waning-crescent');
    expect(moonIcon(null)).toBe('moon-new');
  });
});

describe('moonTimes', () => {
  it('formats moonrise and moonset with the phase', () => {
    expect(
      moonTimes(fd({ moonrise: '2026-12-11T11:02:00-0800', moonset: '2026-12-11T21:41:00-0800' })),
    ).toEqual({
      rise: { time: '11:02', period: 'AM' },
      set: { time: '9:41', period: 'PM' },
      phase: 'Waxing crescent',
      icon: 'moon-waxing-crescent',
    });
  });
  it('keeps the other event when one does not occur', () => {
    expect(moonTimes(fd({ moonrise: '2026-12-11T23:58:00-0800', moonset: null }))).toEqual({
      rise: { time: '11:58', period: 'PM' },
      set: null,
      phase: 'Waxing crescent',
      icon: 'moon-waxing-crescent',
    });
  });
  it('is null when the backend sent neither field', () => {
    expect(moonTimes(fd({}))).toBeNull();
    expect(moonTimes(null)).toBeNull();
  });
});

describe('formatDistance', () => {
  it('miles for Imperial and British, km for Metric; 1 decimal under 10, whole above', () => {
    expect(formatDistance(3.456, 'e')).toBe('3.5 mi');
    expect(formatDistance(9.94, 'h')).toBe('9.9 mi');
    expect(formatDistance(10.4, 'e')).toBe('10 mi');
    expect(formatDistance(123.6, 'h')).toBe('124 mi');
    expect(formatDistance(3, 'm')).toBe('4.8 km');
    expect(formatDistance(10, 'm')).toBe('16 km');
  });
});

import { describe, it, expect } from '@jest/globals';
import {
  barHeightFraction,
  barOpacity,
  precipTypeSuffix,
  hasPrecip,
  intensityColor,
  legendBands,
  nowcastSummary,
  precipTypeLabel,
  tickLabel,
  tickMinutes,
  DRY_COLOR,
} from './nowcast.utils';
import { makeNowcast } from './nowcast.fixture';

describe('nowcast utils', () => {
  it('colours by intensity and precip type', () => {
    expect(intensityColor('none', 'rain')).toBe(DRY_COLOR);
    expect(intensityColor('light', 'rain')).toBe('#3fae49');
    expect(intensityColor('heavy', null)).toBe('#e5533d');
    expect(intensityColor('light', 'snow')).toBe('#9ecbff');
    expect(intensityColor('moderate', 'snow')).not.toBe(intensityColor('moderate', 'rain'));
  });

  it('scales bar height with dBZ, zero when dry', () => {
    expect(barHeightFraction({ minutes: 0, dbz: null, probability: 0, intensity: 'none' })).toBe(0);
    expect(barHeightFraction({ minutes: 0, dbz: 18, probability: 0.1, intensity: 'none' })).toBe(0);
    const light = barHeightFraction({ minutes: 0, dbz: 22, probability: 1, intensity: 'light' });
    const heavy = barHeightFraction({ minutes: 0, dbz: 50, probability: 1, intensity: 'heavy' });
    expect(light).toBeGreaterThan(0);
    expect(heavy).toBeGreaterThan(light);
    expect(barHeightFraction({ minutes: 0, dbz: 70, probability: 1, intensity: 'heavy' })).toBe(1);
  });

  it('fades uncertain bars', () => {
    expect(barOpacity({ minutes: 0, dbz: 30, probability: 1, intensity: 'moderate' })).toBe(1);
    expect(barOpacity({ minutes: 0, dbz: 30, probability: 0, intensity: 'moderate' })).toBeCloseTo(0.35);
  });

  it('labels minute ticks', () => {
    expect(tickMinutes(60)).toEqual([0, 15, 30, 45, 60]);
    expect(tickMinutes(40)).toEqual([0, 15, 30, 40]);
    expect(tickLabel(0, 60)).toBe('Now');
    expect(tickLabel(30, 60)).toBe('30');
    expect(tickLabel(60, 60)).toBe('60 min');
  });

  it('labels precip types', () => {
    expect(precipTypeLabel('snow')).toBe('Snow');
    expect(precipTypeLabel('mix')).toBe('Rain/snow');
    expect(precipTypeLabel(null)).toBeNull();
  });

  it('detects precipitation', () => {
    expect(hasPrecip(makeNowcast())).toBe(true);
    const dry = makeNowcast({
      steps: [{ minutes: 0, dbz: null, probability: 0.1, intensity: 'none' }],
    });
    expect(hasPrecip(dry)).toBe(false);
  });

  it('appends the precip type only when the summary does not name it', () => {
    expect(precipTypeSuffix('Rain starting in ~15 min', 'rain')).toBeNull();
    expect(precipTypeSuffix('Heavy snow continuing for the next hour', 'snow')).toBeNull();
    expect(precipTypeSuffix('Rain and snow ending in ~20 min', 'mix')).toBeNull();
    expect(precipTypeSuffix('Precipitation starting in ~10 min', 'snow')).toBe('Snow');
    expect(precipTypeSuffix('Rain likely in ~30 min', 'mix')).toBe('Rain/snow');
    expect(precipTypeSuffix('Rain starting in ~15 min', null)).toBeNull();
  });

  it('says when a dry radar cannot see the air near the ground', () => {
    const coverage = { ground_m: 1805, lowest_m: 2750, gap_m: 945, freezing_m: 2032, may_miss_precip: true };
    const dry = makeNowcast({ steps: [{ minutes: 0, dbz: null, probability: 0, intensity: 'none' }], summary: 'No precipitation expected in the next hour', coverage });
    expect(nowcastSummary(dry, 'e')).toBe('Radar blind in lowest 3,100 ft, no echo above');
    expect(nowcastSummary(dry, 'm')).toBe('Radar blind in lowest 950 m, no echo above');
    expect(nowcastSummary({ ...dry, coverage: { ...coverage, lowest_m: null, gap_m: null } }, 'e')).toBe('No radar coverage here');
    for (const c of [{ ...coverage, may_miss_precip: false }, null, undefined]) {
      expect(nowcastSummary({ ...dry, coverage: c }, 'e')).toBe('No precipitation expected in the next hour');
    }
    expect(nowcastSummary(makeNowcast({ coverage }), 'e')).toBe('Rain starting in ~13 min');
  });

  it('explains the classes: dBZ limits per type, approximate rates for rain in the chosen unit', () => {
    expect(legendBands('rain', 'e').map((b) => [b.dbz, b.rate])).toEqual([
      ['20–30 dBZ', '< 0.1 in/h'],
      ['30–40 dBZ', '0.1–0.45 in/h'],
      ['40+ dBZ', '> 0.45 in/h'],
    ]);
    expect(legendBands(null, 'h')[1].rate).toBe('2.7–11.5 mm/h');
    expect(legendBands('snow', 'e').map((b) => [b.dbz, b.rate])).toEqual([
      ['15–25 dBZ', null],
      ['25–30 dBZ', null],
      ['30+ dBZ', null],
    ]);
    expect(legendBands('mix', 'm')[0].rate).toBeNull();
  });
});

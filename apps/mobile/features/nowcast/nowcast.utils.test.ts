import { describe, it, expect } from '@jest/globals';
import {
  barHeightFraction,
  barOpacity,
  frameAgeLabel,
  hasPrecip,
  intensityColor,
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

  it('formats the radar frame age', () => {
    const t = Date.parse('2026-12-09T20:14:36Z');
    expect(frameAgeLabel('2026-12-09T20:14:36Z', t + 10_000)).toBe('Radar just now');
    expect(frameAgeLabel('2026-12-09T20:14:36Z', t + 3 * 60_000)).toBe('Radar 3 min ago');
    expect(frameAgeLabel('2026-12-09T20:14:36Z', t + 5 * 3600_000)).toBe('Radar 5 h ago');
    expect(frameAgeLabel('garbage', t)).toBe('');
  });
});

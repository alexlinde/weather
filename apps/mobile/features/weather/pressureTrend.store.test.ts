import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { addSample, pressureTendency, toHPa, usePressureTrendStore } from './pressureTrend.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const H = 3600;

describe('pressureTendency', () => {
  it('needs a sample 1-3.5 h before the latest', () => {
    expect(pressureTendency([])).toBeNull();
    expect(pressureTendency([{ t: 0, hPa: 1000 }, { t: 1800, hPa: 1001 }])).toBeNull();
  });

  it('scales the change to 3 h and classifies it', () => {
    expect(pressureTendency([{ t: 0, hPa: 1010 }, { t: 1.5 * H, hPa: 1011 }])).toEqual({ dir: 'rising', hPaPer3h: 2 });
    expect(pressureTendency([{ t: 0, hPa: 1010 }, { t: 3 * H, hPa: 1008.5 }])?.dir).toBe('falling');
    expect(pressureTendency([{ t: 0, hPa: 1010 }, { t: 3 * H, hPa: 1010.3 }])?.dir).toBe('steady');
  });

  it('uses the oldest sample inside the window', () => {
    const s = [
      { t: 0, hPa: 1000 }, // 4 h before: outside
      { t: 1 * H, hPa: 1010 },
      { t: 2 * H, hPa: 1012 },
      { t: 4 * H, hPa: 1013 },
    ];
    expect(pressureTendency(s)?.hPaPer3h).toBeCloseTo(3);
  });
});

describe('addSample / toHPa', () => {
  it('sorts, dedupes and trims old samples', () => {
    let s = addSample([], { t: 0, hPa: 1 });
    s = addSample(s, { t: 2 * H, hPa: 2 });
    s = addSample(s, { t: H, hPa: 3 });
    s = addSample(s, { t: H, hPa: 4 });
    expect(s.map((x) => x.t)).toEqual([0, H, 2 * H]);
    expect(s[1].hPa).toBe(4);
    s = addSample(s, { t: 5 * H, hPa: 5 });
    expect(s.map((x) => x.t)).toEqual([H, 2 * H, 5 * H]);
  });
  it('converts inHg', () => {
    expect(toHPa(30, 'e')).toBeCloseTo(1015.9, 1);
    expect(toHPa(1015, 'm')).toBe(1015);
  });
});

describe('usePressureTrendStore', () => {
  beforeEach(() => {
    usePressureTrendStore.setState({ byStation: {} });
  });
  it('records per station in hPa and ignores nulls', () => {
    const { record } = usePressureTrendStore.getState();
    record('K1', 100, 30, 'e');
    record('K1', null, 30, 'e');
    record('K1', 200, null, 'e');
    record('K2', 100, 1012, 'm');
    const b = usePressureTrendStore.getState().byStation;
    expect(b.K1).toHaveLength(1);
    expect(b.K1[0].hPa).toBeCloseTo(1015.9, 1);
    expect(b.K2[0]).toEqual({ t: 100, hPa: 1012 });
  });
});

import { describe, expect, it } from '@jest/globals';
import { compareVersions, isOutdated } from './version.utils';

describe('compareVersions', () => {
  it('orders numerically, not lexically', () => {
    expect(compareVersions('1.1.0', '1.2.0')).toBe(-1);
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
  });
  it('treats missing parts as 0', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1', '1.0.0.0')).toBe(0);
    expect(compareVersions('1.2', '1.2.1')).toBe(-1);
    expect(compareVersions('1.2.1', '1.2')).toBe(1);
  });
  it('treats garbage parts as 0', () => {
    expect(compareVersions('1.x.0', '1.0.0')).toBe(0);
  });
});

describe('isOutdated', () => {
  it('is true only when current < min', () => {
    expect(isOutdated('1.1.0', '1.2.0')).toBe(true);
    expect(isOutdated('1.2.0', '1.2.0')).toBe(false);
    expect(isOutdated('1.3.0', '1.2.0')).toBe(false);
  });
  it('is false without a minimum or a current version', () => {
    expect(isOutdated('1.1.0', null)).toBe(false);
    expect(isOutdated('1.1.0', '')).toBe(false);
    expect(isOutdated(undefined, '1.2.0')).toBe(false);
  });
});

import { describe, it, expect } from '@jest/globals';
import { displayName, distanceKm, formatCoords, formatUpdatedAgo, placeText } from './locations.utils';

const NOW = 1_700_000_000_000;
const ago = (sec: number) => NOW / 1000 - sec;

describe('displayName', () => {
  it('is the place for the current location once known, as in its row of the list, else the name', () => {
    const at = (context: string | null) => displayName({ name: 'Current location', context, isCurrent: true });
    expect(at('Flushing, Queens')).toBe('Flushing');
    expect(at('Truckee')).toBe('Truckee');
    expect(at(null)).toBe('Current location');
  });
  it('is always the own name of home and added locations', () => {
    expect(displayName({ name: 'Cabin', context: null, isCurrent: false })).toBe('Cabin');
    expect(displayName({ name: 'Cabin', context: 'Truckee, California', isCurrent: false })).toBe('Cabin');
  });
});

describe('formatUpdatedAgo', () => {
  it('returns null when unknown', () => {
    expect(formatUpdatedAgo(null, NOW)).toBeNull();
    expect(formatUpdatedAgo(undefined, NOW)).toBeNull();
  });
  it('just now under a minute (and for future times)', () => {
    expect(formatUpdatedAgo(ago(59), NOW)).toBe('just now');
    expect(formatUpdatedAgo(ago(-30), NOW)).toBe('just now');
  });
  it('minutes', () => {
    expect(formatUpdatedAgo(ago(60), NOW)).toBe('1 min ago');
    expect(formatUpdatedAgo(ago(3 * 60 + 10), NOW)).toBe('3 min ago');
    expect(formatUpdatedAgo(ago(59 * 60), NOW)).toBe('59 min ago');
  });
  it('hours', () => {
    expect(formatUpdatedAgo(ago(3600), NOW)).toBe('1 h ago');
    expect(formatUpdatedAgo(ago(5 * 3600 + 100), NOW)).toBe('5 h ago');
  });
});

describe('distanceKm', () => {
  it('is 0 for the same point and ~111 km per degree of latitude', () => {
    expect(distanceKm(39.5, -119.8, 39.5, -119.8)).toBe(0);
    expect(distanceKm(0, 0, 1, 0)).toBeCloseTo(111.19, 1);
  });

  it('shrinks longitude with latitude', () => {
    expect(distanceKm(60, 0, 60, 1)).toBeCloseTo(55.6, 0);
  });
});

describe('formatCoords', () => {
  it('two decimals with a real minus sign', () => {
    expect(formatCoords(39.3279, -120.1833)).toBe('39.33, −120.18');
  });
});

describe('placeText', () => {
  it('name plus the first context part', () => {
    expect(placeText({ name: 'Truckee', context: 'California, United States' })).toBe('Truckee, California');
  });

  it('skips context parts equal to the name, and works without context', () => {
    expect(placeText({ name: 'Brooklyn', context: 'Brooklyn, New York, United States' })).toBe('Brooklyn, New York');
    expect(placeText({ name: 'Reno', context: null })).toBe('Reno');
  });
});

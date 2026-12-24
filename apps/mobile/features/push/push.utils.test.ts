import { describe, expect, it, jest } from '@jest/globals';

import { makeCurrentLocation, makeHomeLocation, type SavedLocation } from '../locations/locations.store';
import {
  MAX_PUSH_LOCATIONS,
  parseAlertNotificationData,
  pushSignature,
  resolveProjectId,
  toPushLocations,
} from './push.utils';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

function saved(id: string, name: string, lat: number | null = 40, lon: number | null = -74): SavedLocation {
  return { id, name, context: null, lat, lon, stationId: null, isHome: false, city: null, isCurrent: false };
}

describe('toPushLocations', () => {
  it('keeps only locations with coordinates', () => {
    expect(toPushLocations([makeHomeLocation(), saved('a', ' Brooklyn ')])).toEqual([
      { id: 'a', name: 'Brooklyn', lat: 40, lon: -74 },
    ]);
  });

  it('includes the current location only once it has a fix, as "Current location"', () => {
    expect(toPushLocations([makeHomeLocation(), makeCurrentLocation()])).toEqual([]);
    expect(toPushLocations([{ ...makeCurrentLocation(), lat: 39.5, lon: -119.8 }])).toEqual([
      { id: 'current', name: 'Current location', lat: 39.5, lon: -119.8 },
    ]);
  });

  it('caps the count and the name length', () => {
    const many = Array.from({ length: 30 }, (_, i) => saved(`l${i}`, 'x'.repeat(100)));
    const out = toPushLocations(many);
    expect(out).toHaveLength(MAX_PUSH_LOCATIONS);
    expect(out[0].name).toHaveLength(80);
  });
});

describe('pushSignature', () => {
  it('changes on add, rename and move but not on sub-rounding jitter', () => {
    const base = toPushLocations([saved('a', 'A')]);
    const sig = pushSignature(base);
    expect(pushSignature(toPushLocations([saved('a', 'B')]))).not.toBe(sig);
    expect(pushSignature(toPushLocations([saved('a', 'A'), saved('b', 'B')]))).not.toBe(sig);
    expect(pushSignature(toPushLocations([saved('a', 'A', 41)]))).not.toBe(sig);
    expect(pushSignature(toPushLocations([saved('a', 'A', 40.0001)]))).toBe(sig);
  });
});

describe('parseAlertNotificationData', () => {
  it('accepts alert data and rejects anything else', () => {
    expect(parseAlertNotificationData({ alertId: 'x', locationId: 'home' })).toEqual({
      alertId: 'x',
      locationId: 'home',
    });
    expect(parseAlertNotificationData({ test: true })).toBeNull();
    expect(parseAlertNotificationData(null)).toBeNull();
    expect(parseAlertNotificationData({ alertId: 1, locationId: 'home' })).toBeNull();
  });
});

describe('resolveProjectId', () => {
  it('reads extra.eas.projectId, then easConfig', () => {
    expect(resolveProjectId({ expoConfig: { extra: { eas: { projectId: 'abc' } } } })).toBe('abc');
    expect(resolveProjectId({ expoConfig: { extra: {} }, easConfig: { projectId: 'def' } })).toBe('def');
    expect(resolveProjectId({ expoConfig: null })).toBeNull();
    expect(resolveProjectId({ expoConfig: { extra: { eas: { projectId: '  ' } } } })).toBeNull();
  });
});

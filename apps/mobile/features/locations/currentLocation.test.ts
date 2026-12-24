import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import * as Location from 'expo-location';
import type { LocationResult } from '@weather-cloud/shared';
import {
  applyCurrentFix,
  getDeviceFix,
  refreshCurrentLocation,
  __resetCurrentLocationForTests,
  FIX_TIMEOUT_MS,
} from './currentLocation';
import { useCurrentLocationStore } from './currentLocation.store';
import { useLocationsStore, makeDefaultLocations, HOME_ID, CURRENT_ID } from './locations.store';
import { reverseGeocode } from './locations.api';
import { useWeatherStore } from '../weather/weather.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));
jest.mock('./locations.api', () => ({ reverseGeocode: jest.fn() }));

const loc = jest.mocked(Location);
const geocode = jest.mocked(reverseGeocode);
const fetchLocation = jest.fn(async (_l: unknown, _o?: unknown) => undefined);

function perm(status: 'granted' | 'denied' | 'undetermined') {
  return { status, granted: status === 'granted', canAskAgain: true, expires: 'never' } as unknown as Location.LocationPermissionResponse;
}
function pos(lat: number, lon: number): Location.LocationObject {
  return { coords: { latitude: lat, longitude: lon }, timestamp: 0 } as unknown as Location.LocationObject;
}
const place = (name: string, context: string, city: string | null = name): LocationResult => ({ name, context, city, lat: 0, lon: 0, timezone: null, placeId: null });
const current = () => useLocationsStore.getState().locations.find((l) => l.id === CURRENT_ID)!;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  jest.clearAllMocks();
  __resetCurrentLocationForTests();
  useLocationsStore.setState({ hasHydrated: true, locations: makeDefaultLocations(), selectedId: HOME_ID, onboarded: true });
  useWeatherStore.setState({ fetchLocation });
  loc.getLastKnownPositionAsync.mockResolvedValue(null);
  loc.getCurrentPositionAsync.mockResolvedValue(pos(39.5, -119.8));
  geocode.mockResolvedValue(place('Reno', 'Nevada, United States'));
});

describe('refreshCurrentLocation', () => {
  it('granted: writes the fix, records permission, looks up the place', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
    await refreshCurrentLocation();
    expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(loc.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.Balanced });
    expect(current()).toMatchObject({ lat: 39.5, lon: -119.8 });
    expect(useCurrentLocationStore.getState()).toMatchObject({ permission: 'granted', checked: true, locating: false, error: null });
    await flush();
    expect(geocode).toHaveBeenCalledWith(39.5, -119.8);
    expect(current()).toMatchObject({ context: 'Reno, Nevada', city: 'Reno' });
    // Not selected: no weather fetch.
    expect(fetchLocation).not.toHaveBeenCalled();
  });

  it('undetermined: never prompts on its own, gets no fix', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('undetermined'));
    await refreshCurrentLocation();
    expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(useCurrentLocationStore.getState().permission).toBe('undetermined');
    expect(current().lat).toBeNull();
  });

  it('undetermined with prompt: requests permission, then locates when granted', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('undetermined'));
    loc.requestForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
    await refreshCurrentLocation({ prompt: true });
    expect(loc.requestForegroundPermissionsAsync).toHaveBeenCalled();
    expect(current().lat).toBe(39.5);
  });

  it('denied: records it and gets no fix, even with prompt', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('denied'));
    await refreshCurrentLocation({ prompt: true });
    expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(useCurrentLocationStore.getState().permission).toBe('denied');
  });

  it('uses the last known position first, then the fresh fix only if it moved ≥ 1 km', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
    loc.getLastKnownPositionAsync.mockResolvedValue(pos(39.5, -119.8));
    loc.getCurrentPositionAsync.mockResolvedValue(pos(39.503, -119.8)); // ~330 m
    useLocationsStore.setState({ selectedId: CURRENT_ID });
    await refreshCurrentLocation();
    expect(current()).toMatchObject({ lat: 39.5, lon: -119.8 });
    expect(fetchLocation).toHaveBeenCalledTimes(1);
    expect(fetchLocation).toHaveBeenCalledWith(expect.objectContaining({ id: CURRENT_ID, lat: 39.5 }), { force: true });
  });

  it('a move of ≥ 1 km while selected force-refetches at the new point', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
    useLocationsStore.setState({ selectedId: CURRENT_ID });
    await refreshCurrentLocation();
    loc.getCurrentPositionAsync.mockResolvedValue(pos(39.6, -119.8)); // ~11 km
    await refreshCurrentLocation();
    expect(fetchLocation).toHaveBeenCalledTimes(2);
    expect(fetchLocation).toHaveBeenLastCalledWith(expect.objectContaining({ lat: 39.6 }), { force: true });
  });

  it('reports a timeout as an error and keeps the old coordinates', async () => {
    jest.useFakeTimers();
    try {
      loc.getForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
      loc.getCurrentPositionAsync.mockReturnValue(new Promise<Location.LocationObject>(() => undefined));
      const p = refreshCurrentLocation();
      await jest.advanceTimersByTimeAsync(FIX_TIMEOUT_MS + 1);
      await p;
      expect(useCurrentLocationStore.getState()).toMatchObject({ locating: false, error: 'Could not find your location' });
      expect(current().lat).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a permissions API failure reads as unknown and does not locate without prompt', async () => {
    loc.getForegroundPermissionsAsync.mockRejectedValue(new Error('no Permissions API'));
    await refreshCurrentLocation();
    expect(useCurrentLocationStore.getState().permission).toBe('unknown');
    expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('a web PERMISSION_DENIED position error marks permission denied', async () => {
    loc.getForegroundPermissionsAsync.mockRejectedValue(new Error('no Permissions API'));
    loc.requestForegroundPermissionsAsync.mockRejectedValue(new Error('no Permissions API'));
    loc.getCurrentPositionAsync.mockRejectedValue({ code: 1, message: 'User denied Geolocation' });
    await refreshCurrentLocation({ prompt: true });
    expect(useCurrentLocationStore.getState().permission).toBe('denied');
  });
});

describe('applyCurrentFix', () => {
  it('falls back to no place text when reverse geocoding fails', async () => {
    geocode.mockRejectedValue(new Error('offline'));
    expect(applyCurrentFix({ lat: 39.5, lon: -119.8 })).toBe(true);
    await flush();
    expect(current().context).toBeNull();
    expect(applyCurrentFix({ lat: 39.5001, lon: -119.8 })).toBe(false);
  });

  it('retries a failed lookup on the next fix, for the stored coordinates', async () => {
    geocode.mockRejectedValueOnce(new Error('offline'));
    applyCurrentFix({ lat: 39.5, lon: -119.8 });
    await flush();
    expect(geocode).toHaveBeenCalledTimes(1); // no retry on its own
    expect(applyCurrentFix({ lat: 39.503, lon: -119.8 })).toBe(false); // ~330 m: not written
    await flush();
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(geocode).toHaveBeenLastCalledWith(39.5, -119.8);
    expect(current().city).toBe('Reno');
    // Known now: no more lookups.
    applyCurrentFix({ lat: 39.503, lon: -119.8 });
    expect(geocode).toHaveBeenCalledTimes(2);
  });

  it('an install with coordinates and place text but no city gets one, without a weather refetch', async () => {
    useLocationsStore.setState({
      selectedId: CURRENT_ID,
      locations: makeDefaultLocations().map((l) =>
        l.id === CURRENT_ID ? { ...l, lat: 39.33, lon: -120.18, context: 'Church Street, California' } : l,
      ),
    });
    geocode.mockResolvedValue(null);
    applyCurrentFix({ lat: 39.33, lon: -120.18 });
    await flush();
    expect(current().context).toBe('Church Street, California'); // an empty answer doesn't erase it
    __resetCurrentLocationForTests(); // next session
    geocode.mockResolvedValue(place('Church Street', 'Historic Truckee, California, United States', 'Truckee'));
    applyCurrentFix({ lat: 39.33, lon: -120.18 });
    await flush();
    expect(current()).toMatchObject({ context: 'Church Street, Historic Truckee', city: 'Truckee' });
    expect(fetchLocation).not.toHaveBeenCalled();
  });

  it('does not ask again this session where the geocoder has no city', async () => {
    geocode.mockResolvedValue(place('Somewhere', 'Nevada, United States', null));
    applyCurrentFix({ lat: 39.5, lon: -119.8 });
    await flush();
    expect(current()).toMatchObject({ context: 'Somewhere, Nevada', city: null });
    applyCurrentFix({ lat: 39.5, lon: -119.8 });
    await flush();
    expect(geocode).toHaveBeenCalledTimes(1);
  });

  it('one lookup at a time; a move during one is looked up after it', async () => {
    let answer: (r: LocationResult | null) => void = () => undefined;
    geocode.mockReturnValueOnce(new Promise((r) => (answer = r)));
    applyCurrentFix({ lat: 39.5, lon: -119.8 });
    applyCurrentFix({ lat: 39.5, lon: -119.8 });
    geocode.mockResolvedValue(place('Truckee', 'California, United States'));
    applyCurrentFix({ lat: 39.33, lon: -120.18 });
    expect(geocode).toHaveBeenCalledTimes(1);
    answer(place('Reno', 'Nevada, United States'));
    await flush();
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(geocode).toHaveBeenLastCalledWith(39.33, -120.18);
    expect(current()).toMatchObject({ context: 'Truckee, California', city: 'Truckee' });
  });
});

describe('getDeviceFix', () => {
  it('prompts when undetermined and returns the fix (also updating the current location)', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('undetermined'));
    loc.requestForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
    await expect(getDeviceFix()).resolves.toEqual({ status: 'ok', fix: { lat: 39.5, lon: -119.8 } });
    expect(current().lat).toBe(39.5);
  });

  it('denied', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('undetermined'));
    loc.requestForegroundPermissionsAsync.mockResolvedValue(perm('denied'));
    await expect(getDeviceFix()).resolves.toEqual({ status: 'denied' });
    expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('error', async () => {
    loc.getForegroundPermissionsAsync.mockResolvedValue(perm('granted'));
    loc.getCurrentPositionAsync.mockRejectedValue(new Error('Location unavailable'));
    await expect(getDeviceFix()).resolves.toEqual({ status: 'error', message: 'Location unavailable' });
  });
});

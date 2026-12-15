import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { render, screen, fireEvent, act } from '@testing-library/react-native';
import type { LocationResult, NearbyStation } from '@weather-cloud/shared';
import { HomeSetupScreen } from './HomeSetupScreen';
import { useLocationsStore, makeDefaultLocations, makeHomeLocation, HOME_ID, CURRENT_ID } from '../../locations/locations.store';
import { useWeatherStore } from '../../weather/weather.store';
import { reverseGeocode, searchLocations } from '../../locations/locations.api';
import { getDeviceFix } from '../../locations/currentLocation';
import { getNearbyStations } from '../../stations/stations.api';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: { mode?: string } = {};
jest.mock('expo-router', () => ({
  Stack: {
    Screen: (p: object) => require('../../../shared/test/mockStackScreen').MockStackScreen(p),
  },
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../locations/locations.api', () => ({
  MIN_SEARCH_QUERY_LENGTH: 2,
  searchLocations: jest.fn(),
  reverseGeocode: jest.fn(),
}));
jest.mock('../../locations/currentLocation', () => ({ getDeviceFix: jest.fn() }));
jest.mock('../../stations/stations.api', () => ({ getNearbyStations: jest.fn() }));

const search = jest.mocked(searchLocations);
const geocode = jest.mocked(reverseGeocode);
const deviceFix = jest.mocked(getDeviceFix);
const nearby = jest.mocked(getNearbyStations);
const fetchLocation = jest.fn(async (_l: unknown, _o?: unknown) => undefined);

function station(id: string, reporting: boolean): NearbyStation {
  return { stationId: id, neighborhood: null, distanceMi: 1, observationEpoch: null, temp: null, reporting, units: 'e' };
}
const result = (name: string, context: string, lat: number, lon: number): LocationResult => ({
  name,
  context,
  lat,
  lon,
  timezone: null,
  placeId: name,
});
const home = () => useLocationsStore.getState().locations[0];

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockParams = {};
  useLocationsStore.setState({ hasHydrated: true, locations: makeDefaultLocations(), selectedId: CURRENT_ID, onboarded: false });
  useWeatherStore.setState({ units: 'e', fetchLocation });
  nearby.mockResolvedValue([station('KDEAD1', false), station('KLIVE2', true), station('KLIVE3', true)]);
});
afterEach(() => {
  jest.useRealTimers();
});

async function searchAndPick(text: string) {
  await fireEvent.changeText(screen.getByTestId('location-search-input'), text);
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await fireEvent.press(screen.getByTestId('location-result-0'));
  await act(async () => undefined);
}

describe('HomeSetupScreen', () => {
  it('first run: title, Skip, no Done', async () => {
    await render(<HomeSetupScreen />);
    expect(screen.getByText('Set your home')).toBeTruthy();
    expect(screen.getByTestId('welcome-skip')).toBeTruthy();
    expect(screen.queryByTestId('welcome-done')).toBeNull();
  });

  it('search pick: home gets the place, the nearest reporting station, is selected and refetched', async () => {
    search.mockResolvedValue([result('Truckee', 'California, United States', 39.33, -120.18)]);
    await render(<HomeSetupScreen />);
    await searchAndPick('truckee');
    expect(nearby).toHaveBeenCalledWith(39.33, -120.18, 'e');
    expect(home()).toEqual({
      ...makeHomeLocation(),
      lat: 39.33,
      lon: -120.18,
      context: 'Truckee, California',
      stationId: 'KLIVE2',
    });
    const s = useLocationsStore.getState();
    expect(s.selectedId).toBe(HOME_ID);
    expect(s.onboarded).toBe(true);
    expect(fetchLocation).toHaveBeenCalledWith(expect.objectContaining({ id: HOME_ID, stationId: 'KLIVE2' }), { force: true });
    expect(mockBack).toHaveBeenCalled();
  });

  it('goes automatic when no nearby station reports', async () => {
    nearby.mockResolvedValue([station('KDEAD1', false)]);
    search.mockResolvedValue([result('Nowhere', 'Nevada', 40, -117)]);
    await render(<HomeSetupScreen />);
    await searchAndPick('nowhere');
    expect(home()).toMatchObject({ lat: 40, lon: -117, stationId: null });
  });

  it('a station lookup failure shows an inline error with retry, leaving home unchanged', async () => {
    nearby.mockRejectedValueOnce(new Error('Request timed out — check your connection'));
    search.mockResolvedValue([result('Truckee', 'California', 39.33, -120.18)]);
    await render(<HomeSetupScreen />);
    await searchAndPick('truckee');
    expect(screen.getByTestId('welcome-error')).toBeTruthy();
    expect(screen.getByText('Request timed out — check your connection')).toBeTruthy();
    expect(home()).toEqual(makeHomeLocation());
    expect(mockBack).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('welcome-retry'));
    await act(async () => undefined);
    expect(home()).toMatchObject({ lat: 39.33, stationId: 'KLIVE2' });
    expect(mockBack).toHaveBeenCalled();
  });

  it('GPS: uses the fix with the reverse-geocoded place', async () => {
    deviceFix.mockResolvedValue({ status: 'ok', fix: { lat: 39.5, lon: -119.8 } });
    geocode.mockResolvedValue(result('Reno', 'Nevada, United States', 39.5, -119.8));
    await render(<HomeSetupScreen />);
    await fireEvent.press(screen.getByTestId('welcome-use-location'));
    await act(async () => undefined);
    expect(home()).toMatchObject({ lat: 39.5, lon: -119.8, context: 'Reno, Nevada', stationId: 'KLIVE2' });
    expect(mockBack).toHaveBeenCalled();
  });

  it('GPS: falls back to coordinates when reverse geocoding fails', async () => {
    deviceFix.mockResolvedValue({ status: 'ok', fix: { lat: 39.5, lon: -119.8 } });
    geocode.mockRejectedValue(new Error('offline'));
    await render(<HomeSetupScreen />);
    await fireEvent.press(screen.getByTestId('welcome-use-location'));
    await act(async () => undefined);
    expect(home().context).toBe('39.50, −119.80');
  });

  it('GPS denied: inline message, search still available, nothing saved', async () => {
    deviceFix.mockResolvedValue({ status: 'denied' });
    await render(<HomeSetupScreen />);
    await fireEvent.press(screen.getByTestId('welcome-use-location'));
    await act(async () => undefined);
    expect(screen.getByTestId('welcome-location-denied')).toBeTruthy();
    expect(screen.getByTestId('location-search-input')).toBeTruthy();
    expect(useLocationsStore.getState().onboarded).toBe(false);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('GPS error: inline error with retry', async () => {
    deviceFix.mockResolvedValueOnce({ status: 'error', message: 'Could not find your location' });
    await render(<HomeSetupScreen />);
    await fireEvent.press(screen.getByTestId('welcome-use-location'));
    await act(async () => undefined);
    expect(screen.getByText('Could not find your location')).toBeTruthy();
    deviceFix.mockResolvedValueOnce({ status: 'ok', fix: { lat: 39.5, lon: -119.8 } });
    geocode.mockResolvedValue(null);
    await fireEvent.press(screen.getByTestId('welcome-retry'));
    await act(async () => undefined);
    expect(home()).toMatchObject({ lat: 39.5, context: '39.50, −119.80' });
  });

  it('Skip completes onboarding and keeps home', async () => {
    await render(<HomeSetupScreen />);
    await fireEvent.press(screen.getByTestId('welcome-skip'));
    expect(useLocationsStore.getState().onboarded).toBe(true);
    expect(home()).toEqual(makeHomeLocation());
    expect(useLocationsStore.getState().selectedId).toBe(CURRENT_ID);
    expect(mockBack).toHaveBeenCalled();
  });

  it('edit mode (from Settings): a sheet with Done, no Skip', async () => {
    mockParams = { mode: 'edit' };
    useLocationsStore.setState({ onboarded: true });
    await render(<HomeSetupScreen />);
    expect(screen.queryByTestId('welcome-skip')).toBeNull();
    expect(screen.getByText('Home location')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('welcome-done'));
    expect(mockBack).toHaveBeenCalled();
  });
});

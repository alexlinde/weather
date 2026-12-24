import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { render, screen, fireEvent, act } from '@testing-library/react-native';
import type { LocationResult } from '@weather-cloud/shared';
import { LocationsScreen } from './LocationsScreen';
import { useLocationsStore, makeHomeLocation, makeCurrentLocation } from '../locations.store';
import { useCurrentLocationStore } from '../currentLocation.store';
import { searchLocations } from '../locations.api';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
// Renders the native-header slots inline so the Done / subtitle testIDs stay queryable.
  Stack: {
    Screen: (p: object) => require('../../../shared/test/mockStackScreen').MockStackScreen(p),
  },
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => mockCanGoBack }),
}));
// jest-expo resolves `.native.tsx` (SwiftUI list); exercise the real React Native rows instead.
// The SwiftUI list has its own test (SavedLocationsList.native.test.tsx).
jest.mock('./SavedLocationsList', () => jest.requireActual('./SavedLocationsList.tsx'));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../locations.api', () => ({
  MIN_SEARCH_QUERY_LENGTH: 2,
  searchLocations: jest.fn(),
}));

const search = searchLocations as jest.MockedFunction<typeof searchLocations>;

function res(name: string, lat = 40): LocationResult {
  return { name, context: 'Ctx', lat, lon: -74, timezone: null, placeId: name };
}

beforeEach(() => {
  jest.useFakeTimers();
  search.mockReset();
  mockBack.mockClear();
  useLocationsStore.setState({
    hasHydrated: true,
    selectedId: 'home',
    locations: [
      makeHomeLocation(),
      makeCurrentLocation(),
      { id: 'a', name: 'Brooklyn', context: 'NY', lat: 40.6, lon: -74, stationId: null, isHome: false, city: null, isCurrent: false },
    ],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

async function type(text: string) {
  if (!screen.queryByTestId('location-search-input')) await fireEvent.press(screen.getByTestId('add-location'));
  await fireEvent.changeText(screen.getByTestId('location-search-input'), text);
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
}

describe('LocationsScreen', () => {
  it('lists saved locations; no delete for home', async () => {
    await render(<LocationsScreen />);
    expect(screen.getByTestId('saved-location-home')).toBeTruthy();
    expect(screen.getByText('Your station · KCATRUCK306')).toBeTruthy();
    expect(screen.queryByTestId('delete-location-home')).toBeNull();
    expect(screen.getByTestId('delete-location-a')).toBeTruthy();
  });

  it('checks the selected row, not the others, and keeps stored order', async () => {
    await render(<LocationsScreen />);
    expect(screen.getByTestId('selected-check-home')).toBeTruthy();
    expect(screen.queryByTestId('selected-check-a')).toBeNull();
    await act(async () => useLocationsStore.getState().selectLocation('a'));
    expect(screen.getByTestId('selected-check-a')).toBeTruthy();
    expect(screen.queryByTestId('selected-check-home')).toBeNull();
    expect(useLocationsStore.getState().locations.map((l) => l.id)).toEqual(['home', 'current', 'a']);
  });

  it('has no settings content', async () => {
    await render(<LocationsScreen />);
    expect(screen.queryByTestId('display-settings')).toBeNull();
    expect(screen.queryByTestId('push-settings')).toBeNull();
    expect(screen.queryByTestId('settings-help')).toBeNull();
    expect(screen.queryByTestId('location-search-input')).toBeNull();
  });

  it('add location opens search; cancel returns to the list', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('add-location'));
    expect(screen.getByTestId('location-search-input').props.placeholder).toBe('City, ZIP or address');
    expect(screen.queryByTestId('saved-location-home')).toBeNull();
    await fireEvent.press(screen.getByTestId('add-location-cancel'));
    expect(screen.queryByTestId('location-search-input')).toBeNull();
    expect(screen.getByTestId('saved-location-home')).toBeTruthy();
    expect(screen.getByTestId('add-location')).toBeTruthy();
  });

  it('deletes a saved location', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('delete-location-a'));
    expect(useLocationsStore.getState().locations.map((l) => l.id)).toEqual(['home', 'current']);
  });

  it('the current location has no delete or rename; its subtitle follows the permission', async () => {
    useCurrentLocationStore.setState({ permission: 'undetermined' });
    await render(<LocationsScreen />);
    expect(screen.getByTestId('current-location-icon')).toBeTruthy();
    expect(screen.queryByTestId('delete-location-current')).toBeNull();
    expect(screen.queryByTestId('rename-location-current')).toBeNull();
    expect(screen.getByTestId('rename-location-home')).toBeTruthy();
    expect(screen.getByText('Allow location access')).toBeTruthy();
    await act(async () => useCurrentLocationStore.setState({ permission: 'denied' }));
    expect(screen.getByText('Location access off')).toBeTruthy();
    await act(async () => useCurrentLocationStore.setState({ permission: 'granted' }));
    expect(screen.getByText('Locating…')).toBeTruthy();
  });

  it('selecting the current location selects it and closes', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('saved-location-current'));
    expect(useLocationsStore.getState().selectedId).toBe('current');
    expect(mockBack).toHaveBeenCalled();
  });

  it('selecting a saved row goes back', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('saved-location-a'));
    expect(useLocationsStore.getState().selectedId).toBe('a');
    expect(mockBack).toHaveBeenCalled();
  });

  it('debounces search and only searches at min length', async () => {
    search.mockResolvedValue([res('Denver')]);
    await render(<LocationsScreen />);
    await type('d');
    expect(search).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('location-search-input'), 'den');
    await fireEvent.changeText(screen.getByTestId('location-search-input'), 'denv');
    await act(async () => {
      jest.advanceTimersByTime(299);
    });
    expect(search).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('denv');
    expect(screen.getByTestId('location-result-0')).toBeTruthy();
  });

  it('shows empty state', async () => {
    search.mockResolvedValue([]);
    await render(<LocationsScreen />);
    await type('zzz');
    expect(screen.getByTestId('location-search-empty')).toBeTruthy();
  });

  it('ignores out-of-order responses', async () => {
    let resolveFirst!: (r: LocationResult[]) => void;
    search
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce([res('Second')]);
    await render(<LocationsScreen />);
    await type('first');
    await type('second');
    await act(async () => resolveFirst([res('First')]));
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.getByText('Second')).toBeTruthy();
  });

  it('adding a result saves it and goes back', async () => {
    search.mockResolvedValue([res('Reno', 39.5)]);
    await render(<LocationsScreen />);
    await type('reno');
    await fireEvent.press(screen.getByTestId('location-result-0'));
    const s = useLocationsStore.getState();
    expect(s.locations.some((l) => l.name === 'Reno')).toBe(true);
    expect(mockBack).toHaveBeenCalled();
  });

  it('rename flow saves, and stays open on empty name', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('rename-location-a'));
    await fireEvent.changeText(screen.getByTestId('rename-input-a'), '  ');
    await fireEvent.press(screen.getByTestId('rename-save-a'));
    expect(screen.getByTestId('rename-input-a')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('rename-input-a'), 'BK');
    await fireEvent.press(screen.getByTestId('rename-save-a'));
    expect(screen.queryByTestId('rename-input-a')).toBeNull();
    expect(useLocationsStore.getState().locations[2].name).toBe('BK');
  });

  it('rename cancel keeps the old name', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('rename-location-a'));
    await fireEvent.changeText(screen.getByTestId('rename-input-a'), 'X');
    await fireEvent.press(screen.getByTestId('rename-cancel-a'));
    expect(useLocationsStore.getState().locations[2].name).toBe('Brooklyn');
  });

  it('done goes to the dashboard when opened by deep link', async () => {
    mockCanGoBack = false;
    mockReplace.mockClear();
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('locations-done'));
    expect(mockReplace).toHaveBeenCalledWith('/');
    mockCanGoBack = true;
  });

  it('done goes back', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('locations-done'));
    expect(mockBack).toHaveBeenCalled();
  });
});

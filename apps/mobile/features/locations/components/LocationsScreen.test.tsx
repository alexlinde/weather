import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { render, screen, fireEvent, act } from '@testing-library/react-native';
import type { LocationResult } from '@weather-cloud/shared';
import { LocationsScreen } from './LocationsScreen';
import { useLocationsStore, makeHomeLocation } from '../locations.store';
import { searchLocations } from '../locations.api';
import { useAppearanceStore } from '../../../shared/theme/appearance.store';
import { useWeatherStore } from '../../weather/weather.store';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, push: (h: string) => mockPush(h), replace: mockReplace, canGoBack: () => mockCanGoBack }),
}));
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
      { id: 'a', name: 'Brooklyn', context: 'NY', lat: 40.6, lon: -74, stationId: null, isHome: false },
    ],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

async function type(text: string) {
  await fireEvent.changeText(screen.getByTestId('location-search-input'), text);
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
}

describe('LocationsScreen', () => {
  it('links to the help page from the settings', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('settings-help'));
    expect(mockPush).toHaveBeenCalledWith('/radar-help');
  });

  it('lists saved locations; no delete for home', async () => {
    await render(<LocationsScreen />);
    expect(screen.getByTestId('saved-location-home')).toBeTruthy();
    expect(screen.getByText('Your station · KCATRUCK306')).toBeTruthy();
    expect(screen.queryByTestId('delete-location-home')).toBeNull();
    expect(screen.getByTestId('delete-location-a')).toBeTruthy();
  });

  it('deletes a saved location', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('delete-location-a'));
    expect(useLocationsStore.getState().locations.map((l) => l.id)).toEqual(['home']);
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
    expect(useLocationsStore.getState().locations[1].name).toBe('BK');
  });

  it('rename cancel keeps the old name', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('rename-location-a'));
    await fireEvent.changeText(screen.getByTestId('rename-input-a'), 'X');
    await fireEvent.press(screen.getByTestId('rename-cancel-a'));
    expect(useLocationsStore.getState().locations[1].name).toBe('Brooklyn');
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

  it('sets the appearance mode', async () => {
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('appearance-dark'));
    expect(useAppearanceStore.getState().mode).toBe('dark');
    await fireEvent.press(screen.getByTestId('appearance-system'));
    expect(useAppearanceStore.getState().mode).toBe('system');
  });

  it('switches units only when a different unit is picked', async () => {
    const toggleUnits = jest.fn();
    useWeatherStore.setState({ units: 'e', toggleUnits });
    await render(<LocationsScreen />);
    await fireEvent.press(screen.getByTestId('units-e'));
    expect(toggleUnits).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('units-m'));
    expect(toggleUnits).toHaveBeenCalledTimes(1);
  });
});

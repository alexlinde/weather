import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, act } from '@testing-library/react-native';
import type { CurrentObservation } from '@weather-cloud/shared';
import { LocationSwitcher } from './LocationSwitcher';
import { useLocationsStore, makeHomeLocation } from '../locations.store';
import { useWeatherStore, EMPTY_LOCATION_WEATHER } from '../../weather/weather.store';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const fetchLocation = jest.fn<(l: { id: string }) => Promise<void>>().mockResolvedValue(undefined);

function obs(temp: number | null): CurrentObservation {
  return { stationId: 'S', temp } as unknown as CurrentObservation;
}

beforeEach(() => {
  fetchLocation.mockClear();
  mockPush.mockClear();
  useLocationsStore.setState({
    hasHydrated: true,
    selectedId: 'home',
    locations: [
      makeHomeLocation(),
      { id: 'a', name: 'Brooklyn', context: null, lat: 40.6, lon: -74, stationId: null, isHome: false },
    ],
  });
  useWeatherStore.setState({
    fetchLocation: fetchLocation as unknown as ReturnType<typeof useWeatherStore.getState>['fetchLocation'],
    hasHydrated: true,
    units: 'e',
    byLocation: { home: { ...EMPTY_LOCATION_WEATHER, current: obs(67.6), units: 'e' } },
  });
});

describe('LocationSwitcher', () => {
  it('renders a chip per location with rounded temp or placeholder', async () => {
    await render(<LocationSwitcher />);
    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getByText('Brooklyn')).toBeTruthy();
    expect(screen.getByTestId('location-chip-temp-home').props.children).toBe('68°');
    expect(screen.getByTestId('location-chip-temp-a').props.children).toBe('—');
  });

  it('hides a temp measured in other units and refetches after a units change', async () => {
    await render(<LocationSwitcher />);
    expect(fetchLocation).toHaveBeenCalledTimes(1);
    await act(async () => {
      useWeatherStore.setState({ units: 'm' });
    });
    expect(screen.getByTestId('location-chip-temp-home').props.children).toBe('—');
    expect(fetchLocation).toHaveBeenCalledTimes(2);
  });

  it('waits for the weather store to hydrate before fetching', async () => {
    useWeatherStore.setState({ hasHydrated: false });
    await render(<LocationSwitcher />);
    expect(fetchLocation).not.toHaveBeenCalled();
  });

  it('selects a location on tap', async () => {
    await render(<LocationSwitcher />);
    await fireEvent.press(screen.getByTestId('location-chip-a'));
    expect(useLocationsStore.getState().selectedId).toBe('a');
  });

  it('fetches only non-selected locations', async () => {
    await render(<LocationSwitcher />);
    expect(fetchLocation).toHaveBeenCalledTimes(1);
    expect(fetchLocation.mock.calls[0][0]).toMatchObject({ id: 'a' });
  });

  it('edit chip navigates to the locations screen', async () => {
    await render(<LocationSwitcher />);
    await fireEvent.press(screen.getByTestId('location-chip-edit'));
    expect(mockPush).toHaveBeenCalledWith('/locations');
  });
});

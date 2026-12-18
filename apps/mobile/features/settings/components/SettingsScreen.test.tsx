import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { useAppearanceStore } from '../../../shared/theme/appearance.store';
import { useWeatherStore } from '../../weather/weather.store';
import { useDashboardRadarStore } from '../../radar/dashboardRadar.store';
import { HOME_ID, makeHomeLocation, useLocationsStore } from '../../locations/locations.store';

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
// Renders the native-header slots inline so the Done / subtitle testIDs stay queryable.
  Stack: {
    Screen: (p: object) => require('../../../shared/test/mockStackScreen').MockStackScreen(p),
  },
  useRouter: () => ({
    back: mockBack,
    push: (h: unknown) => mockPush(h),
    replace: mockReplace,
    canGoBack: () => mockCanGoBack,
  }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.3.0' }, platform: {} } }));
jest.mock('expo-updates', () => ({
  isEnabled: false,
  isEmbeddedLaunch: true,
  updateId: null,
  createdAt: null,
  channel: null,
}));

// Jest runs as iOS, where './SettingsScreen' resolves to the SwiftUI form (SettingsScreen.native.test.tsx);
// this file tests the React Native (web) screen.
const { SettingsScreen } = jest.requireActual<typeof import('./SettingsScreen')>('./SettingsScreen.tsx');

beforeEach(() => {
  mockBack.mockClear();
  mockReplace.mockClear();
  mockPush.mockClear();
  mockCanGoBack = true;
});

describe('SettingsScreen', () => {
  it('shows the display settings and no location list', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByText('Settings')).toBeTruthy();
    expect(screen.getByTestId('display-settings')).toBeTruthy();
    expect(screen.queryByTestId('location-search-input')).toBeNull();
    expect(screen.queryByTestId('saved-locations-list')).toBeNull();
  });

  it('links to the help page', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-help'));
    expect(mockPush).toHaveBeenCalledWith('/help');
  });

  it('sets the appearance mode', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('appearance-dark'));
    expect(useAppearanceStore.getState().mode).toBe('dark');
    await fireEvent.press(screen.getByTestId('appearance-system'));
    expect(useAppearanceStore.getState().mode).toBe('system');
  });

  it('offers Imperial, Metric and British, and sets the picked units', async () => {
    const setUnits = jest.fn();
    useWeatherStore.setState({ units: 'e', setUnits });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('units-summary')).toHaveTextContent('°F · mph · in · inHg');
    await fireEvent.press(screen.getByTestId('units-h'));
    expect(setUnits).toHaveBeenLastCalledWith('h');
    await fireEvent.press(screen.getByTestId('units-m'));
    expect(setUnits).toHaveBeenLastCalledWith('m');
  });

  it('sets the dashboard radar size (Auto by default)', async () => {
    useDashboardRadarStore.setState({ mode: 'auto' });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('dashboard-radar-note')).toHaveTextContent('Smaller map when no rain or snow is near');
    await fireEvent.press(screen.getByTestId('dashboard-radar-full'));
    expect(useDashboardRadarStore.getState().mode).toBe('full');
    await fireEvent.press(screen.getByTestId('dashboard-radar-compact'));
    expect(useDashboardRadarStore.getState().mode).toBe('compact');
    expect(screen.getByTestId('dashboard-radar-note')).toHaveTextContent('Smaller map always; tap the arrow to expand');
  });

  it('summarizes British as metric with mph', async () => {
    useWeatherStore.setState({ units: 'h' });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('units-summary')).toHaveTextContent('°C · mph · mm · hPa');
  });

  it('shows the app version at the bottom', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-version')).toHaveTextContent('Wx 1.3.0');
  });

  it('done goes back, or to the dashboard when opened by deep link', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-done'));
    expect(mockBack).toHaveBeenCalled();
    mockCanGoBack = false;
    await fireEvent.press(screen.getByTestId('settings-done'));
    expect(mockReplace).toHaveBeenCalledWith('/');
  });
});

describe('SettingsScreen home station', () => {
  beforeEach(() => {
    useLocationsStore.setState({ locations: [makeHomeLocation()], selectedId: HOME_ID });
  });

  it("shows home's pinned station and opens the picker", async () => {
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-home-station-value')).toHaveTextContent('KCATRUCK306');
    await fireEvent.press(screen.getByTestId('settings-home-station'));
    expect(mockPush).toHaveBeenCalledWith('/station?locationId=home');
  });

  it('shows Automatic when home follows the nearest station', async () => {
    useLocationsStore.setState({
      locations: [{ ...makeHomeLocation(), lat: 39.3, lon: -120.2, stationId: null }],
    });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-home-station-value')).toHaveTextContent('Automatic');
  });

  it('shows "Not set" for a home without a place and opens the home setup as a sheet', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-home-location-value')).toHaveTextContent('Not set');
    await fireEvent.press(screen.getByTestId('settings-home-location'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/welcome', params: { mode: 'edit' } });
  });

  it("shows home's place", async () => {
    useLocationsStore.setState({
      locations: [{ ...makeHomeLocation(), lat: 39.3, lon: -120.2, context: 'Truckee, California' }],
    });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-home-location-value')).toHaveTextContent('Truckee, California');
  });
});

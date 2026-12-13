import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { SettingsScreen } from './SettingsScreen';
import { useAppearanceStore } from '../../../shared/theme/appearance.store';
import { useWeatherStore } from '../../weather/weather.store';

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
  useRouter: () => ({
    back: mockBack,
    push: (h: string) => mockPush(h),
    replace: mockReplace,
    canGoBack: () => mockCanGoBack,
  }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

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

  it('summarizes British as metric with mph', async () => {
    useWeatherStore.setState({ units: 'h' });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('units-summary')).toHaveTextContent('°C · mph · mm · hPa');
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

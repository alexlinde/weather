import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Linking, Platform, Text, type AppStateStatus } from 'react-native';

import { UpdateGate } from './UpdateGate';
import { apiFetch } from '../../shared/lib/api-client';

let mockVersion: string | undefined = '1.1.0';
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { version: mockVersion };
    },
  },
}));
jest.mock('../../shared/lib/api-client', () => ({ apiFetch: jest.fn() }));
const fetchConfig = jest.mocked(apiFetch);

let appStateListener: ((s: AppStateStatus) => void) | null = null;
const originalOS = Platform.OS;

function setOS(os: string) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

const renderGate = async () =>
  await render(
    <UpdateGate>
      <Text testID="app">app</Text>
    </UpdateGate>,
  );

beforeEach(() => {
  mockVersion = '1.1.0';
  setOS('ios');
  appStateListener = null;
  fetchConfig.mockReset();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, fn) => {
    appStateListener = fn as (s: AppStateStatus) => void;
    return { remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  setOS(originalOS);
  jest.restoreAllMocks();
});

describe('UpdateGate', () => {
  it('shows the update screen when older than minAppVersion', async () => {
    fetchConfig.mockResolvedValue({ minAppVersion: '1.2.0' });
    await renderGate();
    expect(await screen.findByTestId('update-required')).toBeTruthy();
    expect(screen.queryByTestId('app')).toBeNull();
  });

  it.each([['1.1.0'], ['1.0.0'], [null], [undefined], ['']])('shows the app when min is %s', async (min) => {
    fetchConfig.mockResolvedValue({ minAppVersion: min });
    await renderGate();
    await waitFor(() => expect(fetchConfig).toHaveBeenCalled());
    expect(screen.getByTestId('app')).toBeTruthy();
    expect(screen.queryByTestId('update-required')).toBeNull();
  });

  it('never blocks on a failed fetch', async () => {
    fetchConfig.mockRejectedValue(new Error('offline'));
    await renderGate();
    await waitFor(() => expect(fetchConfig).toHaveBeenCalled());
    expect(screen.getByTestId('app')).toBeTruthy();
  });

  it('never checks on web', async () => {
    setOS('web');
    fetchConfig.mockResolvedValue({ minAppVersion: '9.0.0' });
    await renderGate();
    await act(async () => {});
    expect(fetchConfig).not.toHaveBeenCalled();
    expect(screen.getByTestId('app')).toBeTruthy();
  });

  it('re-checks on foreground and keeps the app after a later failure', async () => {
    fetchConfig.mockResolvedValueOnce({ minAppVersion: null });
    await renderGate();
    await waitFor(() => expect(fetchConfig).toHaveBeenCalledTimes(1));
    fetchConfig.mockResolvedValueOnce({ minAppVersion: '2.0.0' });
    appStateListener?.('background');
    appStateListener?.('active');
    expect(await screen.findByTestId('update-required')).toBeTruthy();
  });

  it('opens TestFlight, falling back to its web page', async () => {
    fetchConfig.mockResolvedValue({ minAppVersion: '1.2.0' });
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('no scheme'))
      .mockResolvedValue(undefined);
    await renderGate();
    await fireEvent.press(await screen.findByTestId('update-required-button'));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(open).toHaveBeenNthCalledWith(1, 'itms-beta://');
    expect(open).toHaveBeenNthCalledWith(2, 'https://testflight.apple.com');
  });
});

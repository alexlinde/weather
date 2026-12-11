import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react-native';

import { usePointAlertsStore } from '../alerts/pointAlerts.store';
import { makeHomeLocation, useLocationsStore } from '../locations/locations.store';
import { _resetHandledNotifications, usePushNotifications } from './usePushNotifications';
import { mockEnv, mockNotifications, resetMockEnv, tapResponse } from './pushTestMocks';

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({ router: { navigate: (href: string) => mockNavigate(href) } }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-notifications', () => require('./pushTestMocks').mockNotifications);
jest.mock('expo-device', () => require('./pushTestMocks').mockDevice);
jest.mock('expo-constants', () => require('./pushTestMocks').mockConstants);

function Probe() {
  usePushNotifications();
  return null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  resetMockEnv();
  _resetHandledNotifications();
  mockNavigate.mockClear();
  usePointAlertsStore.setState({ byPoint: {}, expandAlertId: null });
  useLocationsStore.setState({
    hasHydrated: true,
    selectedId: 'home',
    locations: [
      makeHomeLocation(),
      { id: 'cabin', name: 'Cabin', context: null, lat: 39.3, lon: -120.2, stationId: null, isHome: false },
    ],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('usePushNotifications', () => {
  it('installs a foreground handler that shows a banner', async () => {
    const calls = mockNotifications.setNotificationHandler.mock.calls as unknown as [
      { handleNotification: () => Promise<Record<string, boolean>> },
    ][];
    expect(calls.length).toBeGreaterThan(0);
    const behavior = await calls[0][0].handleNotification();
    expect(behavior).toMatchObject({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true });
  });

  it('tap: selects the location, expands the alert and opens the dashboard', async () => {
    await render(<Probe />);
    await flush();
    await act(async () => {
      mockEnv.listeners.forEach((l) => l(tapResponse('n1', { alertId: 'tor1', locationId: 'cabin' })));
    });
    expect(useLocationsStore.getState().selectedId).toBe('cabin');
    expect(usePointAlertsStore.getState().expandAlertId).toBe('tor1');
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('cold start: routes the launch notification once, after locations hydrate', async () => {
    mockEnv.lastResponse = tapResponse('n2', { alertId: 'wsw', locationId: 'cabin' });
    useLocationsStore.setState({ hasHydrated: false });
    const { unmount } = await render(<Probe />);
    await flush();
    expect(mockNavigate).not.toHaveBeenCalled();
    await act(async () => {
      useLocationsStore.setState({ hasHydrated: true });
    });
    expect(useLocationsStore.getState().selectedId).toBe('cabin');
    expect(usePointAlertsStore.getState().expandAlertId).toBe('wsw');
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    await unmount();
    // Remount (e.g. layout re-render) does not route the same response again.
    await render(<Probe />);
    await flush();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('a removed location still opens the dashboard without changing selection', async () => {
    await render(<Probe />);
    await flush();
    await act(async () => {
      mockEnv.listeners.forEach((l) => l(tapResponse('n3', { alertId: 'x', locationId: 'gone' })));
    });
    expect(useLocationsStore.getState().selectedId).toBe('home');
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('ignores the test notification and non-default actions', async () => {
    await render(<Probe />);
    await flush();
    await act(async () => {
      mockEnv.listeners.forEach((l) => l(tapResponse('n4', { test: true })));
      mockEnv.listeners.forEach((l) =>
        l({ ...tapResponse('n5', { alertId: 'a', locationId: 'cabin' }), actionIdentifier: 'dismiss' }),
      );
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

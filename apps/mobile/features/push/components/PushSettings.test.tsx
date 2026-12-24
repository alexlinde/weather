import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { makeHomeLocation, useLocationsStore } from '../../locations/locations.store';
import { usePushStore } from '../push.store';
import { mockEnv, resetMockEnv } from '../pushTestMocks';
import { PushSettings } from './PushSettings';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-notifications', () => require('../pushTestMocks').mockNotifications);
jest.mock('expo-device', () => require('../pushTestMocks').mockDevice);
jest.mock('expo-constants', () => require('../pushTestMocks').mockConstants);

const enable = jest.fn(async () => undefined);
const disable = jest.fn(async () => undefined);
const sendTest = jest.fn(async () => undefined);

beforeEach(() => {
  resetMockEnv();
  enable.mockClear();
  disable.mockClear();
  sendTest.mockClear();
  usePushStore.setState({
    enabled: false,
    token: null,
    status: 'off',
    error: null,
    testState: 'idle',
    testError: null,
    hasHydrated: true,
    enable,
    disable,
    sendTest,
  });
  useLocationsStore.setState({
    hasHydrated: true,
    selectedId: 'home',
    locations: [
      { ...makeHomeLocation(), lat: 39.3, lon: -120.2 },
      { id: 'a', name: 'Brooklyn', context: null, lat: 40.6, lon: -74, stationId: null, isHome: false, city: null, isCurrent: false },
    ],
  });
});

describe('PushSettings', () => {
  it('off: switch toggles enable', async () => {
    await render(<PushSettings />);
    expect(screen.getByTestId('push-switch').props.value).toBe(false);
    expect(screen.queryByTestId('push-test')).toBeNull();
    await fireEvent(screen.getByTestId('push-switch'), 'valueChange', true);
    expect(enable).toHaveBeenCalled();
  });

  it('enabled: shows the count, a test button, and the switch turns it off', async () => {
    usePushStore.setState({ enabled: true, status: 'enabled', token: 'ExponentPushToken[x1234567]' });
    await render(<PushSettings />);
    expect(screen.getByTestId('push-status').props.children).toBe('On for 2 locations.');
    await fireEvent.press(screen.getByTestId('push-test'));
    expect(sendTest).toHaveBeenCalled();
    await fireEvent(screen.getByTestId('push-switch'), 'valueChange', false);
    expect(disable).toHaveBeenCalled();
  });

  it('test result is shown', async () => {
    usePushStore.setState({ enabled: true, status: 'enabled', testState: 'error', testError: 'Device not registered' });
    await render(<PushSettings />);
    expect(screen.getByTestId('push-test-result').props.children).toBe('Device not registered');
  });

  it('permission denied: hint and an Open Settings link', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    usePushStore.setState({ status: 'denied' });
    await render(<PushSettings />);
    expect(screen.getByTestId('push-status').props.children).toMatch(/Allow them in Settings/);
    await fireEvent.press(screen.getByTestId('push-open-settings'));
    expect(open).toHaveBeenCalled();
  });

  it('missing projectId: disabled switch with the eas init hint', async () => {
    mockEnv.projectId = null;
    await render(<PushSettings />);
    expect(screen.getByTestId('push-switch').props.disabled).toBe(true);
    expect(screen.getByTestId('push-status').props.children).toMatch(/eas init/);
  });

  it('simulator: disabled switch with the device hint', async () => {
    mockEnv.isDevice = false;
    await render(<PushSettings />);
    expect(screen.getByTestId('push-switch').props.disabled).toBe(true);
    expect(screen.getByTestId('push-status').props.children).toMatch(/physical device/);
  });

  it('error state shows the message', async () => {
    usePushStore.setState({ enabled: true, status: 'error', error: 'HTTP 502' });
    await render(<PushSettings />);
    expect(screen.getByTestId('push-status').props.children).toBe('Could not register: HTTP 502');
  });
});

describe('push on web', () => {
  it('the web device stub reports push as unsupported (PushSettings then renders nothing)', async () => {
    const web = jest.requireActual<typeof import('../pushDevice')>('../pushDevice.ts');
    expect(web.PUSH_SUPPORTED).toBe(false);
    expect(web.getProjectId()).toBeNull();
    await expect(web.getPermission(true)).resolves.toBe('denied');
    await expect(web.getPushToken('x')).rejects.toThrow(/not supported/);
  });
});

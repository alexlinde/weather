import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { makeHomeLocation, useLocationsStore } from '../locations/locations.store';
import { registerPush, sendTestPush, unregisterPush } from './push.api';
import { PUSH_RENEW_MS, _resetPushQueue, usePushStore } from './push.store';
import { mockEnv, mockNotifications, resetMockEnv } from './pushTestMocks';

jest.mock('expo-notifications', () => require('./pushTestMocks').mockNotifications);
jest.mock('expo-device', () => require('./pushTestMocks').mockDevice);
jest.mock('expo-constants', () => require('./pushTestMocks').mockConstants);
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('./push.api', () => ({
  registerPush: jest.fn(async () => ({ registered: true, locations: 1 })),
  unregisterPush: jest.fn(async () => ({ removed: true })),
  sendTestPush: jest.fn(async () => ({ sent: true })),
}));

const register = registerPush as jest.MockedFunction<typeof registerPush>;
const unregister = unregisterPush as jest.MockedFunction<typeof unregisterPush>;
const sendTest = sendTestPush as jest.MockedFunction<typeof sendTestPush>;

const TOKEN = 'ExponentPushToken[device-token-1]';

beforeEach(() => {
  resetMockEnv();
  _resetPushQueue();
  register.mockClear();
  register.mockResolvedValue({ registered: true, locations: 1 });
  unregister.mockClear();
  sendTest.mockClear();
  sendTest.mockResolvedValue({ sent: true });
  usePushStore.setState({
    enabled: false,
    token: null,
    status: 'off',
    error: null,
    testState: 'idle',
    testError: null,
    syncedSignature: null,
    syncedAt: 0,
    hasHydrated: true,
  });
  useLocationsStore.setState({
    hasHydrated: true,
    selectedId: 'home',
    locations: [
      { ...makeHomeLocation(), lat: 39.3, lon: -120.2 },
      { id: 'a', name: 'Brooklyn', context: 'NY', lat: 40.6, lon: -74, stationId: null, isHome: false, city: null, isCurrent: false },
    ],
  });
});

describe('push store: enable', () => {
  it('asks for permission, gets the token with the projectId and registers all located places', async () => {
    await usePushStore.getState().enable();
    expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockNotifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'proj-123' });
    expect(register).toHaveBeenCalledWith({
      token: TOKEN,
      platform: 'ios',
      locations: [
        { id: 'home', name: 'Home', lat: 39.3, lon: -120.2 },
        { id: 'a', name: 'Brooklyn', lat: 40.6, lon: -74 },
      ],
    });
    const s = usePushStore.getState();
    expect(s.enabled).toBe(true);
    expect(s.status).toBe('enabled');
    expect(s.token).toBe(TOKEN);
  });

  it('permission denied: switches back off with the denied state', async () => {
    mockEnv.grantOnRequest = false;
    await usePushStore.getState().enable();
    expect(register).not.toHaveBeenCalled();
    expect(usePushStore.getState()).toMatchObject({ enabled: false, status: 'denied' });
  });

  it('does not prompt again once iOS says it cannot ask', async () => {
    mockEnv.status = 'denied';
    mockEnv.canAskAgain = false;
    await usePushStore.getState().enable();
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(usePushStore.getState().status).toBe('denied');
  });

  it('missing projectId: disabled state, no permission prompt', async () => {
    mockEnv.projectId = null;
    await usePushStore.getState().enable();
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(usePushStore.getState()).toMatchObject({ enabled: false, status: 'no-project' });
  });

  it('simulator: not-device state', async () => {
    mockEnv.isDevice = false;
    await usePushStore.getState().enable();
    expect(mockNotifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(usePushStore.getState()).toMatchObject({ enabled: false, status: 'not-device' });
  });

  it('backend failure: error state, stays enabled for the next sync', async () => {
    register.mockRejectedValueOnce(new Error('Too many requests'));
    await usePushStore.getState().enable();
    expect(usePushStore.getState()).toMatchObject({
      enabled: true,
      status: 'error',
      error: 'Too many requests',
    });
    await usePushStore.getState().sync();
    expect(register).toHaveBeenCalledTimes(2);
    expect(usePushStore.getState().status).toBe('enabled');
  });
});

describe('push store: sync', () => {
  it('never prompts and is a no-op when off', async () => {
    await usePushStore.getState().sync();
    expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it('re-registers only when locations changed', async () => {
    await usePushStore.getState().enable();
    await usePushStore.getState().sync();
    expect(register).toHaveBeenCalledTimes(1);
    useLocationsStore.getState().renameLocation('a', 'Park Slope');
    await usePushStore.getState().sync();
    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[1][0].locations[1].name).toBe('Park Slope');
    expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('renews an unchanged registration once it is a day old', async () => {
    await usePushStore.getState().enable();
    usePushStore.setState({ syncedAt: Date.now() - PUSH_RENEW_MS });
    await usePushStore.getState().sync();
    expect(register).toHaveBeenCalledTimes(2);
    await usePushStore.getState().sync();
    expect(register).toHaveBeenCalledTimes(2);
  });

  it('on launch with permission revoked: turns off and unregisters', async () => {
    usePushStore.setState({ enabled: true, token: TOKEN });
    mockEnv.status = 'denied';
    await usePushStore.getState().sync();
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(usePushStore.getState()).toMatchObject({ enabled: false, status: 'denied', token: null });
    expect(unregister).toHaveBeenCalledWith(TOKEN);
  });

  it('a rotated token re-registers and unregisters the old one', async () => {
    mockEnv.granted = true;
    mockEnv.status = 'granted';
    usePushStore.setState({ enabled: true, token: 'ExponentPushToken[old-token-00]' });
    await usePushStore.getState().sync();
    expect(register).toHaveBeenCalledTimes(1);
    expect(unregister).toHaveBeenCalledWith('ExponentPushToken[old-token-00]');
    expect(usePushStore.getState().token).toBe(TOKEN);
  });

  it('concurrent syncs run one at a time', async () => {
    await usePushStore.getState().enable();
    useLocationsStore.getState().renameLocation('a', 'X');
    const p1 = usePushStore.getState().sync();
    useLocationsStore.getState().renameLocation('a', 'Y');
    const p2 = usePushStore.getState().sync();
    await Promise.all([p1, p2]);
    // enable + one sync; the second call coalesces into a rerun that finds
    // nothing new (the first already read the latest locations).
    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[1][0].locations[1].name).toBe('Y');
  });
});

describe('push store: disable and test', () => {
  it('disable unregisters and forgets the token', async () => {
    await usePushStore.getState().enable();
    await usePushStore.getState().disable();
    expect(unregister).toHaveBeenCalledWith(TOKEN);
    expect(usePushStore.getState()).toMatchObject({ enabled: false, token: null, status: 'off' });
  });

  it('sendTest reports sent / error', async () => {
    await usePushStore.getState().enable();
    await usePushStore.getState().sendTest();
    expect(sendTest).toHaveBeenCalledWith(TOKEN);
    expect(usePushStore.getState().testState).toBe('sent');
    sendTest.mockRejectedValueOnce(new Error('Device not registered'));
    await usePushStore.getState().sendTest();
    expect(usePushStore.getState()).toMatchObject({ testState: 'error', testError: 'Device not registered' });
  });
});

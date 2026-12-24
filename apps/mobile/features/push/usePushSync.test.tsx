import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react-native';

import { makeHomeLocation, useLocationsStore } from '../locations/locations.store';
import { PUSH_RENEW_MS, usePushStore } from './push.store';
import { PUSH_SYNC_DEBOUNCE_MS, usePushSync } from './usePushSync';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-notifications', () => require('./pushTestMocks').mockNotifications);
jest.mock('expo-device', () => require('./pushTestMocks').mockDevice);
jest.mock('expo-constants', () => require('./pushTestMocks').mockConstants);

let mockForeground: () => void = () => undefined;
jest.mock('../../shared/lib/useAppForeground', () => ({
  useAppForeground: (cb: () => void) => {
    mockForeground = cb;
  },
}));

const sync = jest.fn(async () => undefined);

function Probe() {
  usePushSync();
  return null;
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  sync.mockClear();
  usePushStore.setState({ enabled: true, hasHydrated: true, sync });
  useLocationsStore.setState({
    hasHydrated: true,
    selectedId: 'home',
    locations: [{ ...makeHomeLocation(), lat: 39.3, lon: -120.2 }],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('usePushSync', () => {
  it('syncs once after hydration (launch), debounced', async () => {
    await render(<Probe />);
    await advance(PUSH_SYNC_DEBOUNCE_MS - 1);
    expect(sync).not.toHaveBeenCalled();
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('coalesces bursts of location changes into one resync', async () => {
    await render(<Probe />);
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    sync.mockClear();
    await act(async () => {
      useLocationsStore.getState().addLocation({
        name: 'Brooklyn', context: 'NY', lat: 40.6, lon: -74, timezone: null, placeId: 'b',
      });
    });
    await advance(500);
    const added = useLocationsStore.getState().locations[1].id;
    await act(async () => {
      useLocationsStore.getState().renameLocation(added, 'Park Slope');
    });
    await advance(500);
    await act(async () => {
      useLocationsStore.getState().removeLocation(added);
    });
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('ignores changes that do not affect the registration (selection)', async () => {
    await render(<Probe />);
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    sync.mockClear();
    await act(async () => {
      useLocationsStore.getState().selectLocation('home');
    });
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    expect(sync).not.toHaveBeenCalled();
  });

  it('back in the foreground: renews only a registration that is a day old', async () => {
    await render(<Probe />);
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    sync.mockClear();
    usePushStore.setState({ syncedAt: Date.now() - PUSH_RENEW_MS + 1000 });
    mockForeground();
    expect(sync).not.toHaveBeenCalled();
    usePushStore.setState({ syncedAt: Date.now() - PUSH_RENEW_MS });
    mockForeground();
    expect(sync).toHaveBeenCalledTimes(1);
    usePushStore.setState({ enabled: false });
    mockForeground();
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('does nothing when off or before hydration', async () => {
    usePushStore.setState({ enabled: false });
    await render(<Probe />);
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    expect(sync).not.toHaveBeenCalled();
    usePushStore.setState({ enabled: true, hasHydrated: false });
    await advance(PUSH_SYNC_DEBOUNCE_MS);
    expect(sync).not.toHaveBeenCalled();
  });
});

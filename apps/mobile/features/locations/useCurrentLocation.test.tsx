import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useCurrentLocation } from './useCurrentLocation';
import { refreshCurrentLocation } from './currentLocation';
import { useLocationsStore, makeDefaultLocations, HOME_ID, CURRENT_ID } from './locations.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('./currentLocation', () => ({ refreshCurrentLocation: jest.fn(async () => undefined) }));

const refresh = jest.mocked(refreshCurrentLocation);
let appStateListener: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  refresh.mockClear();
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
    appStateListener = fn as (s: AppStateStatus) => void;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  useLocationsStore.setState({ hasHydrated: true, locations: makeDefaultLocations(), selectedId: HOME_ID });
});

describe('useCurrentLocation', () => {
  it('waits for hydration, then refreshes without prompting', async () => {
    useLocationsStore.setState({ hasHydrated: false });
    await renderHook(() => useCurrentLocation());
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => useLocationsStore.setState({ hasHydrated: true }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith();
  });

  it('selecting the current location refreshes with a permission prompt', async () => {
    await renderHook(() => useCurrentLocation());
    refresh.mockClear();
    await act(async () => useLocationsStore.getState().selectLocation(CURRENT_ID));
    expect(refresh).toHaveBeenCalledWith({ prompt: true });
    refresh.mockClear();
    // Other changes do not.
    await act(async () => useLocationsStore.getState().selectLocation(HOME_ID));
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes (no prompt) on return to the foreground', async () => {
    await renderHook(() => useCurrentLocation());
    refresh.mockClear();
    await act(async () => {
      appStateListener?.('background');
      appStateListener?.('active');
    });
    expect(refresh).toHaveBeenCalledWith();
  });
});

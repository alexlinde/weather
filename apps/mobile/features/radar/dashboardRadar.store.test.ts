import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DASHBOARD_RADAR_STORAGE_KEY, isDashboardRadarMode, useDashboardRadarStore } from './dashboardRadar.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(async () => {
  await AsyncStorage.clear();
  useDashboardRadarStore.setState({ mode: 'auto' });
});

describe('dashboard radar store', () => {
  it('defaults to auto', () => {
    expect(useDashboardRadarStore.getState().mode).toBe('auto');
  });

  it('persists the chosen mode', async () => {
    useDashboardRadarStore.getState().setMode('compact');
    const raw = await AsyncStorage.getItem(DASHBOARD_RADAR_STORAGE_KEY);
    expect(JSON.parse(raw ?? '{}')).toEqual({ state: { mode: 'compact' }, version: 1 });
  });

  it('rehydrates a saved mode and ignores garbage', async () => {
    await AsyncStorage.setItem(DASHBOARD_RADAR_STORAGE_KEY, JSON.stringify({ state: { mode: 'full' }, version: 1 }));
    await useDashboardRadarStore.persist.rehydrate();
    expect(useDashboardRadarStore.getState().mode).toBe('full');

    await AsyncStorage.setItem(DASHBOARD_RADAR_STORAGE_KEY, JSON.stringify({ state: { mode: 'tiny' }, version: 1 }));
    useDashboardRadarStore.setState({ mode: 'auto' });
    await useDashboardRadarStore.persist.rehydrate();
    expect(useDashboardRadarStore.getState().mode).toBe('auto');
  });

  it('validates modes', () => {
    expect(isDashboardRadarMode('full')).toBe(true);
    expect(isDashboardRadarMode('always')).toBe(false);
  });
});

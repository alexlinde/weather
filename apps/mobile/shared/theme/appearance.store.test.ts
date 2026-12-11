import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAppearanceStore, APPEARANCE_STORAGE_KEY, isAppearanceMode } from './appearance.store';
import { resolveScheme } from './appearance';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(async () => {
  await AsyncStorage.clear();
  useAppearanceStore.setState({ mode: 'system' });
});

describe('appearance store', () => {
  it('defaults to following the system', () => {
    expect(useAppearanceStore.getState().mode).toBe('system');
  });

  it('persists the chosen mode', async () => {
    useAppearanceStore.getState().setMode('dark');
    expect(useAppearanceStore.getState().mode).toBe('dark');
    const raw = await AsyncStorage.getItem(APPEARANCE_STORAGE_KEY);
    expect(JSON.parse(raw ?? '{}')).toEqual({ state: { mode: 'dark' }, version: 1 });
  });

  it('rehydrates a saved mode and ignores garbage', async () => {
    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ state: { mode: 'light' }, version: 1 }));
    await useAppearanceStore.persist.rehydrate();
    expect(useAppearanceStore.getState().mode).toBe('light');
    expect(useAppearanceStore.getState().hasHydrated).toBe(true);

    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ state: { mode: 'sepia' }, version: 1 }));
    useAppearanceStore.setState({ mode: 'system' });
    await useAppearanceStore.persist.rehydrate();
    expect(useAppearanceStore.getState().mode).toBe('system');
  });

  it('validates modes', () => {
    expect(isAppearanceMode('dark')).toBe(true);
    expect(isAppearanceMode('auto')).toBe(false);
  });
});

describe('resolveScheme', () => {
  it('forces light/dark and follows the OS for system', () => {
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', null)).toBe('light');
  });
});

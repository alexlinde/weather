import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';
import type { ColorScheme } from './tokens';

/** Before the setting is applied: the pre-paint class on web, else the OS scheme. */
function initialScheme(): ColorScheme {
  if (Platform.OS === 'web') {
    if (typeof document === 'undefined') return 'light';
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  }
  return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
}

/**
 * The resolved scheme for JS consumers (`useTheme`). A plain zustand store
 * (useSyncExternalStore) rather than NativeWind's `useColorScheme`, which
 * subscribes during render and warns about updates to never-mounted components.
 */
export const useSchemeStore = create<{ scheme: ColorScheme }>(() => ({ scheme: initialScheme() }));

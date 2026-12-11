import { useEffect } from 'react';
import { Appearance, Platform, useColorScheme as useSystemColorScheme } from 'react-native';
import { colorScheme } from 'nativewind';
import { useAppearanceStore, type AppearanceMode } from './appearance.store';
import type { ColorScheme } from './tokens';

/** The scheme to render for a mode, given the OS scheme. */
export function resolveScheme(mode: AppearanceMode, system: string | null | undefined): ColorScheme {
  if (mode === 'light' || mode === 'dark') return mode;
  return system === 'dark' ? 'dark' : 'light';
}

/**
 * Applies the Appearance setting through NativeWind's `colorScheme`.
 *
 * - Native: `colorScheme.set(mode)` calls `Appearance.setColorScheme`, so "system"
 *   follows the OS and an override also flips native controls (Switch, keyboard).
 * - Web: NativeWind's "system" only removes the `dark` class (it never reads
 *   `prefers-color-scheme` in class mode), so the scheme is resolved here from the
 *   OS (react-native-web's Appearance follows `matchMedia`) and set explicitly.
 *   The pre-paint script in `app/+html.tsx` applies the same rule before hydration.
 */
export function useApplyAppearance(): void {
  const mode = useAppearanceStore((s) => s.mode);
  const hydrated = useAppearanceStore((s) => s.hasHydrated);
  const system = useSystemColorScheme();

  useEffect(() => {
    if (!hydrated) return;
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') return;
      const scheme = resolveScheme(mode, system ?? Appearance.getColorScheme());
      // Set only on a real change: NativeWind notifies every subscriber, including
      // components that rendered but have not mounted yet (a dev warning on web).
      if (colorScheme.get() !== scheme) colorScheme.set(scheme);
      // Native form controls and scrollbars follow the page scheme.
      document.documentElement.style.colorScheme = scheme;
    } else {
      colorScheme.set(mode);
    }
  }, [mode, hydrated, system]);
}

/**
 * Theme values for code that cannot use NativeWind classes (SVG charts,
 * StyleSheet, GL). Same tokens as `tailwind.config.js` (see `tokens.js`).
 */
import {
  palette,
  typeScale,
  fonts,
  type ColorRole,
  type ColorScheme,
  type Palette,
  type TypeRole,
} from './tokens';
import { useSchemeStore } from './scheme.store';

export { palette, typeScale, fonts };
import type { TextStyle } from 'react-native';

/** Tabular (fixed-width) figures for numbers that align in columns. Applied via `style`: NativeWind's `tabular-nums` class maps to a composite CSS var that RN does not reliably honor. */
export const TNUM: TextStyle = { fontVariant: ['tabular-nums'] };

export type { ColorRole, ColorScheme, Palette, TypeRole };

export interface Theme {
  scheme: ColorScheme;
  colors: Palette;
}

/** Theme for an explicit scheme. */
export function themeFor(scheme: ColorScheme): Theme {
  return { scheme, colors: palette[scheme] };
}

/**
 * The active theme (follows the Appearance setting and, for "System", the OS).
 * Re-renders when the scheme changes.
 */
export function useTheme(): Theme {
  return themeFor(useSchemeStore((s) => s.scheme));
}

/** "#rrggbb" + alpha -> "rgba(r,g,b,a)". */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

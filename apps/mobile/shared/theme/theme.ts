/**
 * Theme values for code that cannot use NativeWind classes (SVG charts,
 * StyleSheet, GL). Same tokens as `tailwind.config.js` (see `tokens.js`).
 */
import { useColorScheme as useNativeWindColorScheme } from 'nativewind';
import {
  palette,
  typeScale,
  fonts,
  type ColorRole,
  type ColorScheme,
  type Palette,
  type TypeRole,
} from './tokens';

export { palette, typeScale, fonts };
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
  const { colorScheme } = useNativeWindColorScheme();
  return themeFor(colorScheme === 'dark' ? 'dark' : 'light');
}

/** "#rrggbb" + alpha -> "rgba(r,g,b,a)". */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

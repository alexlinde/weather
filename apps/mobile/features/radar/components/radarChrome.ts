/**
 * Shared theme helpers for the radar chrome (StyleSheet-based: the controls
 * pass colors to native props such as Slider tints, and tests assert on
 * `style`). Colors come from the theme roles; only data colors (radar ramps,
 * NWS alert colors) are literal.
 */
import { useMemo } from 'react';
import type { TextStyle } from 'react-native';

import { typeScale, useTheme, type Palette, type Theme, type TypeRole } from '../../../shared/theme/theme';

/** fontSize + lineHeight for a type-scale role (minimum 12 pt). */
export function typeStyle(role: TypeRole): Pick<TextStyle, 'fontSize' | 'lineHeight'> {
  const [fontSize, lineHeight] = typeScale[role];
  return { fontSize, lineHeight };
}

/** Numbers and coordinates: system sans with tabular (fixed-width) figures. */
export const MONO: TextStyle = { fontVariant: ['tabular-nums'] };

/**
 * Panel floating over the map (legend, pin card, hover bar, close button):
 * `scrim` keeps it legible over any basemap.
 */
export function scrimPanel(c: Palette) {
  return {
    backgroundColor: c.scrim,
    borderColor: c.border,
    borderWidth: 1,
  } as const;
}

/** Memoized per-scheme styles built from the active theme. */
export function useThemedStyles<T>(build: (c: Palette, theme: Theme) => T): T {
  const theme = useTheme();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => build(theme.colors, theme), [theme.scheme]);
}

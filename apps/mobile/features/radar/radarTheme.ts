/**
 * Chrome-like GL colors per color scheme (clear color, warning halo, basemap
 * tint). Data colors (radar ramps, product LUTs, NWS warning colors) are not
 * themed. Plumbed via RadarController.setScheme -> RadarScene.setTheme.
 */
import { palette, type ColorScheme } from '../../shared/theme/theme';

export type Rgba = [number, number, number, number];

export interface RadarGLTheme {
  scheme: ColorScheme;
  /** Canvas clear color "#rrggbb" (shows only where no basemap tile is drawn). */
  clearColor: string;
  /** Halo drawn under warning outlines (0..1 components, as written). */
  warningHalo: Rgba;
  /** Basemap texture color multiplier (1 = unchanged). */
  basemapTint: number;
}

/** "#rrggbb" to 0..1 channels, as written (custom shaders write them unconverted). */
export function hexToRgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Light-mode legibility fix: the basemap texture is multiplied by this (linear
 * light; about 0.88 in sRGB, so the near-white #f5f5f5 map lands near #d8d8d8).
 * On the untinted near-white map the 25-30 dBZ yellow and the 60-75 dBZ
 * white / blue-white bands washed out; one step darker keeps them readable
 * while the map still reads as light. Radar colors, alpha and LUTs are
 * unchanged (readout values unaffected).
 */
export const LIGHT_BASEMAP_TINT = 0.75;

export function radarGLTheme(scheme: ColorScheme): RadarGLTheme {
  const c = palette[scheme];
  return {
    scheme,
    clearColor: c['surface-2'],
    // A dark halo separates the colored outline from what is under it. On the
    // light basemap it stays dark (bright yellow/green/orange outlines need a
    // dark edge against near-white) but lighter, so it reads as an edge, not
    // a black line.
    warningHalo: scheme === 'dark' ? [0, 0, 0, 0.55] : [...hexToRgb01(c['text-1']), 0.4],
    basemapTint: scheme === 'dark' ? 1 : LIGHT_BASEMAP_TINT,
  };
}

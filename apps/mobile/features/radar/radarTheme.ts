/**
 * Chrome-like GL colors per color scheme (clear color, warning halo, basemap
 * tint). Data colors (radar ramps, product LUTs, NWS warning colors) are not
 * themed. Plumbed via RadarController.setScheme -> RadarScene.setTheme.
 */
import { palette, type ColorScheme } from '../../shared/theme/theme';

export type Rgba = [number, number, number, number];

/** Ground in the vertical slice, as on a relief map (data color, not chrome). */
export const SECTION_GROUND = { dark: '#7a5c3e', light: '#a5825a' } as const;

export interface RadarGLTheme {
  scheme: ColorScheme;
  /**
   * Canvas clear color "#rrggbb" (shows only where no basemap tile is drawn yet:
   * first load, scheme swap): surface-2 under the basemap tint, so it matches
   * the tinted map's tone instead of flashing brighter than it in light mode.
   */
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

/** "#rrggbb" multiplied by `tint` in linear light (as the basemap tint is applied), back to sRGB hex. */
export function tintHex(hex: string, tint: number): string {
  const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  return `#${hexToRgb01(hex)
    .map((v) => Math.round(Math.max(0, Math.min(1, toSrgb(toLin(v) * tint))) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

export function radarGLTheme(scheme: ColorScheme): RadarGLTheme {
  const c = palette[scheme];
  const basemapTint = scheme === 'dark' ? 1 : LIGHT_BASEMAP_TINT;
  return {
    scheme,
    clearColor: tintHex(c['surface-2'], basemapTint),
    // A dark halo separates the colored outline from what is under it. On the
    // light basemap it stays dark (bright yellow/green/orange outlines need a
    // dark edge against near-white) but lighter, so it reads as an edge, not
    // a black line.
    warningHalo: scheme === 'dark' ? [0, 0, 0, 0.55] : [...hexToRgb01(c['text-1']), 0.4],
    basemapTint,
  };
}

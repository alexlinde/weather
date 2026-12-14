/**
 * Font scaling (iOS Dynamic Type / Android font size) policy for fixed-layout surfaces.
 *
 * React Native scales every `Text` by the system text size unless told otherwise
 * (iOS: L = 1.0, XL = 1.118, XXL = 1.235, XXXL = 1.353, accessibility sizes 1.786–3.571).
 * Dense surfaces built on fixed axes (the dashboard top section, the 5-day table,
 * radar chrome) follow the setting up to `DENSE_MAX_FONT_SCALE` and stop there; reading
 * surfaces (Help, alert detail, Settings, Locations, station picker) scale freely.
 * See apps/mobile/CLAUDE.md (Styling: Text size).
 */
import { useWindowDimensions } from 'react-native';

/** Largest text multiplier on dense, fixed-axis surfaces (`DenseText`). */
export const DENSE_MAX_FONT_SCALE = 1.2;

/** The multiplier dense text is drawn at for a system font scale: 1 … `DENSE_MAX_FONT_SCALE`. */
export function denseFontScale(fontScale: number | null | undefined): number {
  if (typeof fontScale !== 'number' || !Number.isFinite(fontScale)) return 1;
  return Math.min(DENSE_MAX_FONT_SCALE, Math.max(1, fontScale));
}

/**
 * Scale factor for the widths of fixed text columns on dense surfaces: columns that hold
 * numbers are sized `base × k`, so text that grew with the system setting still fits.
 * Never below 1 (smaller text keeps the nominal axes); always 1 on web.
 */
export function useDenseFontScale(): number {
  return denseFontScale(useWindowDimensions().fontScale);
}

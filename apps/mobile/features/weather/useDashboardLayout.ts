import { Platform, useWindowDimensions } from 'react-native';

/**
 * Dashboard layouts. `desktop` (web from 1024 px) puts the top section and the
 * 5-day forecast side by side, then the map, hourly, and sun / history in two
 * columns; `phone` is the single column everywhere else (iPad included, by
 * design: drop the `os === 'web'` test below to give it the desktop grid).
 * Separate from the radar screen's `WIDE_LAYOUT_PX` (768).
 */
export type DashboardLayout = 'phone' | 'desktop';

export const DESKTOP_LAYOUT_PX = 1024;
/** Content width cap in the single-column layout (pixel-identical on phones). */
export const PHONE_MAX_CONTENT_PX = 720;
/** Content width cap in the desktop grid. */
export const DESKTOP_MAX_CONTENT_PX = 1280;

export function dashboardLayoutFor(os: string, width: number): DashboardLayout {
  return os === 'web' && width >= DESKTOP_LAYOUT_PX ? 'desktop' : 'phone';
}

export function useDashboardLayout(): DashboardLayout {
  const { width } = useWindowDimensions();
  return dashboardLayoutFor(Platform.OS, width);
}

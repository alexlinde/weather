import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  DESKTOP_MAX_CONTENT_PX,
  PHONE_MAX_CONTENT_PX,
  type DashboardLayout,
} from '../useDashboardLayout';

interface DashboardGridProps {
  layout: DashboardLayout;
  header: ReactNode;
  alerts: ReactNode;
  error: ReactNode;
  /** Hero + today block (one shareable module). */
  top: ReactNode;
  forecast: ReactNode;
  map: ReactNode;
  hourly: ReactNode;
  sunMoon: ReactNode;
  history: ReactNode;
}

/**
 * Dashboard content in either layout, from slot elements.
 *
 * phone: one column — header, alerts, error, hero, today, map, hourly,
 * forecast, sun & moon, history.
 * desktop (web ≥ 1024): header / alerts / error full width; top row = hero +
 * today | 5-day forecast; map; hourly; bottom row = sun & moon | history.
 *
 * The tree is the same in both layouts (the same children at the same
 * positions; rows only switch flexDirection), so crossing the breakpoint never
 * remounts the map: a remount would dispose its GL context. Only the stateless
 * forecast moves (top row's right column on desktop, start of the bottom row
 * on phone, which keeps the phone order).
 */
export function DashboardGrid({
  layout,
  header,
  alerts,
  error,
  top,
  forecast,
  map,
  hourly,
  sunMoon,
  history,
}: DashboardGridProps) {
  const desktop = layout === 'desktop';
  return (
    <View
      style={[styles.content, { maxWidth: desktop ? DESKTOP_MAX_CONTENT_PX : PHONE_MAX_CONTENT_PX }]}
      testID="dashboard-grid"
    >
      {header}
      {alerts}
      {error}
      <View style={desktop ? styles.row : undefined} testID="dashboard-top-row">
        <View style={desktop ? [styles.col, styles.top] : undefined} testID="dashboard-top-left">
          {top}
        </View>
        {desktop ? (
          <View style={[styles.col, styles.top]} testID="dashboard-top-right">
            {forecast}
          </View>
        ) : null}
      </View>
      <View testID="dashboard-map-wrap">{map}</View>
      {hourly}
      <View style={desktop ? styles.row : undefined} testID="dashboard-bottom-row">
        {desktop ? null : forecast}
        <View style={desktop ? styles.col : undefined} testID="dashboard-bottom-left">
          {sunMoon}
        </View>
        <View style={desktop ? styles.col : undefined} testID="dashboard-bottom-right">
          {history}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%' },
  // Equal heights: the observations card fills its column to end level with the forecast, the history chart with sun & moon.
  row: { flexDirection: 'row', alignItems: 'stretch' },
  // Equal columns; each module keeps its own 16 px side margins (a 32 px gutter).
  col: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  // Space under the page header, alerts or error banner.
  top: { paddingTop: 8 },
});

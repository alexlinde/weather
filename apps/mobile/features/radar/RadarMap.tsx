/**
 * RadarMap — the live radar on the dashboard: a GL radar view (no WebView, no
 * iframe) with a status chip (product, frame time and age, warnings), an expand
 * button and the play / step / scrubber timeline (the same `RadarTimeline` as
 * the radar screen) floating over the map. The full radar is the `/radar` route
 * (`RadarScreen`); both views share their view state (`radarView.store.ts`),
 * so expanding and returning keeps center, zoom, frame, product, mode and pin.
 *
 * Gestures are in `page` mode: one-finger vertical swipes scroll the dashboard.
 */
import { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { DenseText } from '../../shared/ui/DenseText';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { API_BASE_URL } from '../../shared/lib/constants';
import { RadarTimeline } from './components/RadarTimeline';
import { RadarSurface } from './RadarSurface';
import { useRadarController } from './useRadarController';
import { useRadarViewStore } from './radarView.store';
import { useNow } from './useNow';
import { formatFrameAge } from './radar.utils';
import { frameTimeLabel, makeRadarStep } from './radarTimeline.utils';
import { productChipLabel } from './radarProducts.utils';
import { Icon } from '../../shared/ui/Icon';
import type { Palette } from '../../shared/theme/theme';
import type { DashboardLayout } from '../weather/useDashboardLayout';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './components/radarChrome';

export const DASHBOARD_RADAR_ZOOM = 7;

/** Dashboard timeline bar max width: anchored left like the radar screen's bars (phones are narrower). */
export const DASHBOARD_CONTROLS_MAX_W = 560;

/**
 * Dashboard radar height: phone layout ~40 % of the window, 300–440 px;
 * desktop layout (web ≥ 1024, full-width map) ~55 %, 420–640 px.
 */
export function dashboardRadarHeight(windowHeight: number, layout: DashboardLayout = 'phone'): number {
  if (layout === 'desktop') return Math.round(Math.max(420, Math.min(640, windowHeight * 0.55)));
  return Math.round(Math.max(300, Math.min(440, windowHeight * 0.4)));
}

interface RadarMapProps {
  lat: number;
  lon: number;
  /** Selected location id: when it changes the map recenters on lat/lon. */
  locationKey?: string;
  /** Map height in px. */
  height?: number;
  /** False while another screen covers the dashboard (the view is suspended). */
  active?: boolean;
  /** Open the radar screen (the caller builds the route from the shared view). */
  onExpand?: () => void;
  /** A map gesture or a timeline scrub is in progress (lock the page scroll meanwhile). */
  onInteraction?: (active: boolean) => void;
  testID?: string;
  apiBase?: string;
}

export function RadarMap({
  lat,
  lon,
  locationKey,
  height = 320,
  active = true,
  onExpand,
  onInteraction,
  testID,
  apiBase,
}: RadarMapProps) {
  const base = apiBase ?? API_BASE_URL;
  // Start from the shared view if another radar view set one for this same
  // location, else center on the location (and record that as the shared view,
  // so the radar screen and a re-applied camera agree).
  const [initial] = useState(() => {
    const v = useRadarViewStore.getState();
    const sameLocation = locationKey === undefined || v.locationKey === null || v.locationKey === locationKey;
    if (v.center && v.zoom != null && sameLocation) {
      if (v.locationKey === null && locationKey !== undefined) {
        useRadarViewStore.setState({ locationKey });
      }
      return { center: v.center, zoom: v.zoom };
    }
    const zoom = v.zoom ?? DASHBOARD_RADAR_ZOOM;
    const center = { lng: lon, lat };
    useRadarViewStore.getState().centerOnLocation(locationKey ?? null, center, zoom);
    return { center, zoom };
  });
  // pauseOnResume: back from the full radar screen, a playing loop stops (on the latest frame).
  const radar = useRadarController({ apiBase: base, center: initial.center, zoom: initial.zoom, active, pauseOnResume: true });
  const resetView = () => {
    const center = { lng: lon, lat };
    useRadarViewStore.getState().centerOnLocation(locationKey ?? null, center, DASHBOARD_RADAR_ZOOM);
    radar.actions.resetView(center, DASHBOARD_RADAR_ZOOM);
  };
  const styles = useThemedStyles(makeStyles);
  const [controlsHeight, setControlsHeight] = useState(0);
  const step = makeRadarStep(radar.frame, radar.playing, radar.actions.seek);
  const now = useNow();

  // Switching location recenters the map (zoom kept). The location is usually
  // changed on the Locations screen while this map is suspended, and on return
  // the map re-applies the shared camera; so the new center goes into the
  // shared view state too, or the map would jump back to the old location.
  // Coordinates arriving later for the same location (from its first
  // observation) also recenter, once.
  const lastKey = useRef(locationKey);
  const lastCenter = useRef({ lat, lon });
  useEffect(() => {
    const keyChanged = lastKey.current !== locationKey;
    const coordsChanged = lastCenter.current.lat !== lat || lastCenter.current.lon !== lon;
    lastKey.current = locationKey;
    lastCenter.current = { lat, lon };
    if (!keyChanged && !coordsChanged) return;
    const center = { lng: lon, lat };
    const zoom = useRadarViewStore.getState().zoom ?? radar.controller.camera.getZoom();
    useRadarViewStore.getState().centerOnLocation(locationKey ?? null, center, zoom);
    radar.controller.jumpTo({ center });
  }, [locationKey, lat, lon, radar.controller]);

  const productLabel = radar.activeProduct ? productChipLabel(radar.activeProduct) : 'Reflectivity';
  const onControlsLayout = (e: LayoutChangeEvent) => setControlsHeight(e.nativeEvent.layout.height);

  return (
    <View testID={testID} style={styles.outer}>
      <GestureHandlerRootView style={[styles.mapRoot, { height }]}>
        <RadarSurface
          radar={radar}
          style={StyleSheet.absoluteFill}
          gestureMode="page"
          onInteraction={onInteraction}
          bottomInset={controlsHeight + 12}
          testID="radar-surface"
        />

        <View style={styles.statusChip} pointerEvents="none" testID="radar-status">
          <DenseText style={styles.statusText} numberOfLines={1}>
            {productLabel}
            {radar.viewMode !== 'composite' ? ` · ${radar.viewMode === '3d' ? '3D' : 'Volume'}` : ''}
          </DenseText>
          {radar.frame.timestamp ? (
            <DenseText style={styles.statusMono} numberOfLines={1}>
              <DenseText testID="radar-timestamp">{frameTimeLabel(radar.frame)}</DenseText>
              {' · '}
              <DenseText testID="radar-frame-age">{formatFrameAge(radar.frame.timestamp, now)}</DenseText>
            </DenseText>
          ) : null}
          {radar.warningsEnabled && radar.warningCount > 0 ? (
            <View style={styles.warnRow} testID="radar-status-warnings">
              <Icon name="alert" size={13} role="text-2" />
              <DenseText style={styles.statusMono}>{radar.warningCount}</DenseText>
            </View>
          ) : null}
        </View>

        {onExpand && (
          <TouchableOpacity
            style={styles.expandButton}
            onPress={onExpand}
            accessibilityRole="button"
            accessibilityLabel="Open full radar"
            testID="radar-expand-button"
          >
            <Icon name="arrow-expand" size={20} role="text-1" />
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={[styles.resetButton, { bottom: controlsHeight + 12 }]}
          onPress={resetView}
          accessibilityRole="button"
          accessibilityLabel="Reset map to your location"
          testID="radar-reset-button"
        >
          <Icon name="restore" size={20} role="text-1" />
        </TouchableOpacity>

        <View style={styles.controls} onLayout={onControlsLayout} testID="radar-inline-controls">
          <RadarTimeline
            frame={radar.frame}
            timestamps={radar.timestamps}
            playing={radar.playing}
            onTogglePlay={radar.actions.togglePlay}
            onSeek={radar.actions.seek}
            onStep={step}
            onScrubbing={onInteraction}
          />
        </View>
      </GestureHandlerRootView>
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    outer: { marginHorizontal: 16 },
    mapRoot: {
      borderRadius: 8,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: c.border,
    },
    statusChip: {
      ...scrimPanel(c),
      position: 'absolute',
      top: 8,
      left: 8,
      maxWidth: '75%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    statusText: { color: c['text-1'], ...typeStyle('label'), fontWeight: '600', flexShrink: 1 },
    warnRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    statusMono: { color: c['text-2'], ...typeStyle('caption'), ...MONO },
    expandButton: {
      ...scrimPanel(c),
      position: 'absolute',
      top: 6,
      right: 6,
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Bottom right, just above the timeline bar: back to the location's defaults.
    resetButton: {
      ...scrimPanel(c),
      position: 'absolute',
      right: 6,
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    controls: {
      ...scrimPanel(c),
      position: 'absolute',
      left: 6,
      right: 6,
      maxWidth: DASHBOARD_CONTROLS_MAX_W,
      bottom: 6,
      borderRadius: 10,
      paddingHorizontal: 6,
      paddingVertical: 0,
    },
  });
}

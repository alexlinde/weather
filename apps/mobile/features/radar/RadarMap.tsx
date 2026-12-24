/**
 * RadarMap — the live radar on the dashboard: a GL radar view (no WebView, no
 * iframe) with a status chip (product, frame time and age, warnings), an expand
 * button and the play / step / scrubber timeline (the same `RadarTimeline` as
 * the radar screen) floating over the map. The full radar is the `/radar` route
 * (`RadarScreen`); both views share their view state (`radarView.store.ts`),
 * so expanding and returning keeps center, zoom, frame, product, mode and pin.
 *
 * Gestures are in `page` mode: one-finger vertical swipes scroll the dashboard.
 *
 * Compact when quiet (`useRadarQuiet`, Settings → Dashboard radar): with no
 * echo ≥ 20 dBZ within 150 mi and a dry forecast the map shrinks to
 * `dashboardRadarHeight(…, compact)` at zoom 6 (local: never published to the
 * shared view), without the timeline, with a "No echoes …" line and a chevron
 * that expands it in place. The height animates on a clip container; the GL
 * surface resizes once per transition (to the larger size first, the smaller
 * one after), staying vertically centered so the location stays put.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, View, TouchableOpacity, StyleSheet, type LayoutChangeEvent } from 'react-native';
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
import { useRadarQuiet } from './useRadarQuiet';
import { COMPACT_RADAR_ZOOM, quietLabel } from './radarQuiet.utils';
import { useWeatherStore } from '../weather/weather.store';
import { Icon } from '../../shared/ui/Icon';
import { useCaptureHide } from '../../shared/share/captureHide';
import { MAP_CREDIT } from '../../shared/share/shareCaption.utils';
import { useCaptureSource } from '../../shared/share/shareContext';
import type { Palette } from '../../shared/theme/theme';
import type { DashboardLayout } from '../weather/useDashboardLayout';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './components/radarChrome';

export const DASHBOARD_RADAR_ZOOM = 7;

/** Dashboard timeline bar max width: anchored left like the radar screen's bars (phones are narrower). */
export const DASHBOARD_CONTROLS_MAX_W = 560;

/** Compact (quiet weather) dashboard map height: phone, desktop. */
export const COMPACT_RADAR_HEIGHT = { phone: 170, desktop: 260 } as const;
/** Height change animation (ms). */
const RESIZE_MS = 240;
/**
 * The compact ↔ full height change animates on web only. On iOS the JS-driven clip + offset surface left the GL
 * view misplaced (the map drawn in the top half of the compact box), so native switches in one step: plain
 * heights, the surface filling the clip, one GL resize (`GLHost.native.tsx` onLayout → onResize).
 */
const ANIMATE_RESIZE = Platform.OS === 'web';

/**
 * Dashboard radar height: phone layout ~40 % of the window, 300–440 px;
 * desktop layout (web ≥ 1024, full-width map) ~55 %, 420–640 px. Compact
 * (quiet weather): 170 px phone, 260 px desktop.
 */
export function dashboardRadarHeight(windowHeight: number, layout: DashboardLayout = 'phone', compact = false): number {
  if (compact) return COMPACT_RADAR_HEIGHT[layout];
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
  /** Compact map height in px (quiet weather); without it the map is never compact. */
  compactHeight?: number;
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
  compactHeight,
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
  // Sharing: a still of the current frame over the GL surface, the frame's own time, no map buttons.
  const captureHide = useCaptureHide();
  useCaptureSource(async () => {
    const release = await radar.controller.freeze();
    const { engine } = radar.controller;
    const frameTime = engine.timestamps[engine.getCurrentFrameIndex()]?.timestamp;
    return {
      release,
      when: frameTime ? { ms: Date.parse(frameTime), label: 'Radar', deviceTime: true } : undefined,
      credit: MAP_CREDIT,
    };
  });
  const [controlsHeight, setControlsHeight] = useState(0);
  const step = makeRadarStep(radar.frame, radar.playing, radar.actions.seek);
  const now = useNow();
  const units = useWeatherStore((s) => s.units);

  // A map gesture or scrub in progress (also keeps the map full: never shrink under a finger).
  const [interacting, setInteracting] = useState(false);
  const onMapInteraction = useCallback(
    (a: boolean) => {
      setInteracting(a);
      onInteraction?.(a);
    },
    [onInteraction],
  );
  const quiet = useRadarQuiet({
    controller: radar.controller,
    lat,
    lon,
    locationKey,
    viewMode: radar.viewMode,
    product: radar.product,
    frameCount: radar.timestamps.length,
    interacting,
  });
  const compact = compactHeight != null && quiet.compact;

  // Compact: zoom 6 centered on the location, local only. Leaving it returns to the shared camera, or keeps
  // the current one when the user is moving the map (that is what expanded it).
  const { setZoomOverride } = radar.actions;
  const interactingRef = useRef(interacting);
  interactingRef.current = interacting;
  useEffect(() => {
    if (compact) setZoomOverride(COMPACT_RADAR_ZOOM, { center: { lng: lon, lat } });
    else setZoomOverride(null, { keepCamera: interactingRef.current });
    // lat / lon: the location effect below recenters; only compact toggles re-zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact, setZoomOverride]);

  // Height: the clip container animates; the GL surface takes the larger size for the transition and the
  // target size after it (one GL resize each way), centered in the clip.
  const targetHeight = compact && compactHeight != null ? compactHeight : height;
  const clip = useRef(new Animated.Value(targetHeight)).current;
  const [surfaceHeight, setSurfaceHeight] = useState(targetHeight);
  const shown = useRef({ height: targetHeight, compact });
  const reduceMotion = useRef(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled?.()?.then((v) => (reduceMotion.current = v), () => undefined);
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => (reduceMotion.current = v));
    return () => sub?.remove();
  }, []);
  useEffect(() => {
    const prev = shown.current;
    if (prev.height === targetHeight) return;
    shown.current = { height: targetHeight, compact };
    clip.stopAnimation();
    if (prev.compact === compact || reduceMotion.current || !ANIMATE_RESIZE) {
      // Window resize (or reduced motion): no animation.
      clip.setValue(targetHeight);
      setSurfaceHeight(targetHeight);
      return;
    }
    setSurfaceHeight(Math.max(prev.height, targetHeight));
    Animated.timing(clip, {
      toValue: targetHeight,
      duration: RESIZE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false, // height can't run on the native driver
    }).start(({ finished }) => {
      if (finished) setSurfaceHeight(targetHeight);
    });
  }, [targetHeight, compact, clip]);
  const surfaceTop = clip.interpolate({ inputRange: [0, surfaceHeight], outputRange: [-surfaceHeight / 2, 0] });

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
      <Animated.View style={[styles.mapRoot, { height: ANIMATE_RESIZE ? clip : targetHeight }]} testID="radar-map-clip">
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View
          style={ANIMATE_RESIZE ? [styles.surfaceWrap, { height: surfaceHeight, top: surfaceTop }] : StyleSheet.absoluteFill}
        >
          <RadarSurface
            radar={radar}
            style={StyleSheet.absoluteFill}
            gestureMode="page"
            onInteraction={onMapInteraction}
            bottomInset={compact ? 44 : controlsHeight + 12}
            testID="radar-surface"
          />
        </Animated.View>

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
            style={[styles.expandButton, captureHide]}
            onPress={onExpand}
            accessibilityRole="button"
            accessibilityLabel="Open full radar"
            testID="radar-expand-button"
          >
            <Icon name="arrow-expand" size={20} role="text-1" />
          </TouchableOpacity>
        )}

        {compact ? (
          <View style={styles.quietBar} testID="radar-quiet-bar">
            <DenseText style={styles.quietText} numberOfLines={2} testID="radar-quiet-label">
              {quietLabel(quiet.echo, units)}
            </DenseText>
            <TouchableOpacity
              style={styles.chevron}
              onPress={quiet.expand}
              accessibilityRole="button"
              accessibilityLabel="Show the full radar map"
              testID="radar-compact-expand"
            >
              {/* Only the glyph is left out of a shared image: the label keeps its wrapping. */}
              <View style={captureHide}>
                <Icon name="chevron-down" size={22} role="text-1" />
              </View>
            </TouchableOpacity>
          </View>
        ) : null}

        {compact ? null : (
        <TouchableOpacity
          style={[styles.resetButton, { bottom: controlsHeight + 12 }, captureHide]}
          onPress={resetView}
          accessibilityRole="button"
          accessibilityLabel="Reset map to your location"
          testID="radar-reset-button"
        >
          <Icon name="restore" size={20} role="text-1" />
        </TouchableOpacity>
        )}

        {compact ? null : (
        <View style={[styles.controls, captureHide]} onLayout={onControlsLayout} testID="radar-inline-controls">
          <RadarTimeline
            frame={radar.frame}
            timestamps={radar.timestamps}
            playing={radar.playing}
            onTogglePlay={radar.actions.togglePlay}
            onSeek={radar.actions.seek}
            onStep={step}
            onScrubbing={onMapInteraction}
          />
        </View>
        )}
      </GestureHandlerRootView>
      </Animated.View>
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
    fill: { flex: 1 },
    // The GL surface, vertically centered in the (animating) clip.
    surfaceWrap: { position: 'absolute', left: 0, right: 0 },
    quietBar: {
      ...scrimPanel(c),
      position: 'absolute',
      left: 6,
      right: 6,
      bottom: 6,
      maxWidth: DASHBOARD_CONTROLS_MAX_W,
      minHeight: 44,
      borderRadius: 10,
      paddingLeft: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    quietText: { flex: 1, color: c['text-1'], ...typeStyle('caption'), ...MONO },
    chevron: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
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

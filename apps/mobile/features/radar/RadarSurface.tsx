/**
 * RadarSurface — the GL drawing area: the platform GL host wrapped in a gesture
 * detector, with a loading/error overlay and an optional legend. Controls are
 * rendered by the parent so they can sit outside the map area.
 */
import { useEffect, useMemo, useRef, useState, type ComponentProps, type Ref } from 'react';
import { Platform, View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { DenseText } from '../../shared/ui/DenseText';
import { GestureDetector } from 'react-native-gesture-handler';

import { GLHost } from './GLHost';
import { RadarLocationMarkers } from './components/RadarLocationMarkers';
import { RadarPinMarker } from './components/RadarPinMarker';
import { RadarProductNote } from './components/RadarProductNote';
import { RadarReadout } from './components/RadarReadout';
import { RadarSectionLine } from './components/RadarSectionLine';
import { useWeatherStore } from '../weather/weather.store';
import { productForUnits } from './radarLegendStrip.utils';
import { createHoverResampler, type HoverResampler } from './hoverResample';
import { createRadarReadoutStore, linkSharedPin, RadarReadoutProvider } from './radarReadout.store';
import { useRadarGestures, type RadarGestureMode } from './useRadarGestures';
import type { useRadarController } from './useRadarController';
import type { ViewHandle } from '../../shared/share/shareContext';
import type { Palette } from '../../shared/theme/theme';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './components/radarChrome';

interface RadarSurfaceProps {
  radar: ReturnType<typeof useRadarController>;
  style?: StyleProp<ViewStyle>;
  /** Px at the bottom covered by floating controls; the pin card sits above it. */
  bottomInset?: number;
  /** Px at the top covered by floating chrome; the hover bar and product note sit below. */
  topInset?: number;
  /** Radar screen pin card actions (see `RadarReadout`). */
  pinActions?: ComponentProps<typeof RadarReadout>['pinActions'];
  pinCardMaxWidth?: number;
  compactPinCard?: boolean;
  /**
   * `map` (radar screen): one finger pans, the wheel zooms. `page` (dashboard
   * map in a scroll view): one-finger vertical swipes and the plain wheel
   * scroll the page; two fingers (native) / drag (web) pan, pinch or
   * ctrl/cmd + wheel zoom.
   */
  gestureMode?: RadarGestureMode;
  /** Set on a view holding the map, its markers and the pin only (what the radar screen shares). */
  mapRef?: Ref<ViewHandle>;
  /** A map gesture started (true) or ended (false); lock the parent scroll meanwhile. */
  onInteraction?: (active: boolean) => void;
  testID?: string;
}

const WHEEL_HINT_MS = 1500;

export function RadarSurface({
  radar,
  style,
  bottomInset = 0,
  topInset = 0,
  pinActions,
  pinCardMaxWidth,
  compactPinCard,
  gestureMode = 'map',
  mapRef,
  onInteraction,
  testID,
}: RadarSurfaceProps) {
  // Hover is scoped to this view; the pin is shared with the other radar views.
  const [readout] = useState(() => createRadarReadoutStore({ sharedPin: true }));
  useEffect(() => linkSharedPin(readout), [readout]);
  const { gesture, onRightDrag } = useRadarGestures(radar.controller, readout, { mode: gestureMode, onInteraction });
  // Web, page mode: a plain wheel over the map scrolls the page; say how to zoom.
  const [wheelHint, setWheelHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
  }, []);
  const onWheelPassThrough = () => {
    setWheelHint(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setWheelHint(false), WHEEL_HINT_MS);
  };
  const loading = radar.frame.total === 0 && radar.status.state !== 'error';
  const error = radar.status.state === 'error';
  const { controller } = radar;
  const styles = useThemedStyles(makeStyles);
  // Inch products (QPE, MESH) read in mm with metric units.
  const units = useWeatherStore((s) => s.units);
  const products = useMemo(
    () => radar.products?.map((p) => productForUnits(p, units)) ?? radar.products,
    [radar.products, units],
  );

  const hoverRef = useRef<HoverResampler | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const r = createHoverResampler(
      controller,
      (p) => readout.getState().setHover(p),
      (cb) => requestAnimationFrame(cb),
      (id) => cancelAnimationFrame(id),
    );
    hoverRef.current = r;
    return () => {
      r.dispose();
      hoverRef.current = null;
    };
  }, [controller, readout]);
  const onHover = (x: number, y: number) => hoverRef.current?.move(x, y);
  const onHoverEnd = () => hoverRef.current?.leave();

  return (
    <RadarReadoutProvider store={readout}>
    <View style={[styles.container, style]} testID={testID}>
      <View ref={mapRef} collapsable={false} style={[StyleSheet.absoluteFill, styles.map]}>
      <GestureDetector gesture={gesture} touchAction={gestureMode === 'page' ? 'pan-y' : 'none'}>
        <View style={StyleSheet.absoluteFill}>
          <GLHost
            onCreated={radar.onGLCreated}
            onResize={radar.onResize}
            onWheelZoom={(fx, fy, dz) => radar.controller.zoomAround(fx, fy, dz)}
            wheelMode={gestureMode === 'page' ? 'page' : 'zoom'}
            onWheelPassThrough={onWheelPassThrough}
            onRightDrag={Platform.OS === 'web' ? onRightDrag : undefined}
            onHover={Platform.OS === 'web' ? onHover : undefined}
            onHoverEnd={Platform.OS === 'web' ? onHoverEnd : undefined}
            style={StyleSheet.absoluteFill}
          />
        </View>
      </GestureDetector>

      <RadarLocationMarkers controller={controller} frameIndex={radar.frame.index} />
      {gestureMode === 'map' && <RadarSectionLine controller={controller} frameIndex={radar.frame.index} />}
      <RadarPinMarker controller={controller} frameIndex={radar.frame.index} />
      </View>
      <RadarReadout
        controller={controller}
        frameIndex={radar.frame.index}
        products={products}
        bottomInset={bottomInset}
        topInset={topInset}
        pinActions={pinActions}
        cardMaxWidth={pinCardMaxWidth}
        compactCard={compactPinCard}
      />

      <RadarProductNote
        controller={controller}
        frameIndex={radar.frame.index}
        product={radar.activeProduct}
        top={8 + topInset}
      />

      {wheelHint && (
        <View style={styles.overlay} pointerEvents="none" testID="radar-wheel-hint">
          <DenseText style={styles.overlayPanel}>
            {(typeof navigator !== 'undefined' && /Mac/.test(navigator.platform ?? '')) ? '\u2318' : 'Ctrl'} + scroll to zoom
          </DenseText>
        </View>
      )}

      {loading && (
        <View style={styles.overlay} testID="radar-loading" pointerEvents="none">
          <DenseText style={styles.overlayPanel}>{radar.status.message || 'Loading radar\u2026'}</DenseText>
        </View>
      )}

      {error && (
        <View style={styles.overlay} testID="radar-error" pointerEvents="none">
          <DenseText style={[styles.overlayPanel, styles.errorText]}>{radar.status.message}</DenseText>
        </View>
      )}
    </View>
    </RadarReadoutProvider>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    // Shows until the basemap tiles arrive; matches the GL clear color.
    container: { backgroundColor: c['surface-2'], overflow: 'hidden' },
    map: { backgroundColor: c['surface-2'] },
    overlay: {
      // StyleSheet.absoluteFillObject was removed in React Native 0.85.
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    overlayPanel: {
      ...scrimPanel(c),
      color: c['text-1'],
      ...typeStyle('label'),
      ...MONO,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 6,
      overflow: 'hidden',
    },
    errorText: { color: c.danger },
  });
}

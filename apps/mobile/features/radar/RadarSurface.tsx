/**
 * RadarSurface — the GL drawing area: the platform GL host wrapped in a gesture
 * detector, with a loading/error overlay and an optional legend. Controls are
 * rendered by the parent so they can sit outside the map area.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform, View, Text, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';

import { GLHost } from './GLHost';
import { RadarLegend } from './components/RadarLegend';
import { RadarLocationMarkers } from './components/RadarLocationMarkers';
import { RadarPinMarker } from './components/RadarPinMarker';
import { RadarProductNote } from './components/RadarProductNote';
import { RadarReadout } from './components/RadarReadout';
import { createHoverResampler, type HoverResampler } from './hoverResample';
import { createRadarReadoutStore, RadarReadoutProvider } from './radarReadout.store';
import { useRadarGestures } from './useRadarGestures';
import type { useRadarController } from './useRadarController';
import type { Palette } from '../../shared/theme/theme';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './components/radarChrome';

interface RadarSurfaceProps {
  radar: ReturnType<typeof useRadarController>;
  style?: StyleProp<ViewStyle>;
  showLegend?: boolean;
  /** Px from the top where the legend starts (fullscreen: below the close button). */
  legendTop?: number;
  /** Px at the bottom covered by floating controls; the pin card sits above it. */
  bottomInset?: number;
  testID?: string;
}

export function RadarSurface({ radar, style, showLegend, legendTop = 8, bottomInset = 0, testID }: RadarSurfaceProps) {
  // Pin / hover state is scoped to this view (not shared with other radar maps).
  const [readout] = useState(createRadarReadoutStore);
  const gesture = useRadarGestures(radar.controller, readout);
  const loading = radar.frame.total === 0 && radar.status.state !== 'error';
  const error = radar.status.state === 'error';
  const { controller } = radar;
  const styles = useThemedStyles(makeStyles);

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
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill}>
          <GLHost
            onCreated={radar.onGLCreated}
            onResize={radar.onResize}
            onWheelZoom={(fx, fy, dz) => radar.controller.zoomAround(fx, fy, dz)}
            onHover={Platform.OS === 'web' ? onHover : undefined}
            onHoverEnd={Platform.OS === 'web' ? onHoverEnd : undefined}
            style={StyleSheet.absoluteFill}
          />
        </View>
      </GestureDetector>

      <RadarLocationMarkers controller={controller} frameIndex={radar.frame.index} />
      <RadarPinMarker controller={controller} frameIndex={radar.frame.index} />
      <RadarReadout
        controller={controller}
        frameIndex={radar.frame.index}
        products={radar.products}
        bottomInset={bottomInset}
      />

      <RadarProductNote controller={controller} frameIndex={radar.frame.index} product={radar.activeProduct} />

      {showLegend && (
        <View style={[styles.legend, { top: legendTop }]} pointerEvents="none">
          <RadarLegend product={radar.activeProduct} testID="radar-legend" />
        </View>
      )}

      {loading && (
        <View style={styles.overlay} testID="radar-loading" pointerEvents="none">
          <Text style={styles.overlayPanel}>{radar.status.message || 'Loading radar\u2026'}</Text>
        </View>
      )}

      {error && (
        <View style={styles.overlay} testID="radar-error" pointerEvents="none">
          <Text style={[styles.overlayPanel, styles.errorText]}>{radar.status.message}</Text>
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
    legend: { position: 'absolute', top: 8, right: 8 },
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

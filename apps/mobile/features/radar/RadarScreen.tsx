/**
 * RadarScreen — the full-screen radar, served as the `/radar` route
 * (`app/radar.tsx`). Query params: `lat`, `lon`, `z`, `product`, `alert` (see
 * `radarRoute.utils.ts`). Without params the view continues from the shared
 * radar view state (the dashboard map), else the selected location.
 *
 * Close returns to the dashboard (history back when there is one, so the web
 * Back button and this button behave the same; a bookmarked `/radar` replaces
 * itself with `/`). On web the URL follows the camera (debounced), so the
 * address bar is always a bookmarkable link to the current view.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform, View, TouchableOpacity, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';

import { API_BASE_URL } from '../../shared/lib/constants';
import { Icon } from '../../shared/ui/Icon';
import type { Palette } from '../../shared/theme/theme';
import { useWarningsStore } from '../alerts/warnings.store';
import { useSelectedLocationWeather } from '../weather/useSelectedLocationWeather';
import { RadarControls } from './components/RadarControls';
import { scrimPanel, useThemedStyles } from './components/radarChrome';
import { RadarSurface } from './RadarSurface';
import { DASHBOARD_RADAR_ZOOM } from './RadarMap';
import { useRadarController } from './useRadarController';
import { useRadarViewStore } from './radarView.store';
import { useRadarProductStore } from './radarProduct.store';
import {
  ALERT_POINT_ZOOM,
  parseRadarParams,
  radarRouteParams,
  resolveAlertTarget,
  type RouteParams,
} from './radarRoute.utils';
import type { LngLat } from './mercator';

const CLOSE_SIZE = 44;
const URL_SYNC_MS = 600;
/** Give up waiting for the warnings list after this long and use the location. */
const ALERT_WAIT_MS = 8000;

export function RadarScreen({ apiBase }: { apiBase?: string }) {
  const base = apiBase ?? API_BASE_URL;
  const router = useRouter();
  const params = useLocalSearchParams() as RouteParams;
  const focused = useIsFocused();
  const { location, weather } = useSelectedLocationWeather();
  const locLat = location.lat ?? weather.current?.lat ?? null;
  const locLon = location.lon ?? weather.current?.lon ?? null;
  const locationCenter: LngLat | null = locLat !== null && locLon !== null ? { lng: locLon, lat: locLat } : null;

  // Route params are read once, at mount (later URL updates come from us).
  const [route] = useState(() => parseRadarParams(params));
  const [initial] = useState(() => {
    const v = useRadarViewStore.getState();
    const center = route.center ?? v.center ?? locationCenter ?? { lng: -104.9, lat: 39.7 };
    const zoom = route.zoom ?? (route.center ? undefined : v.zoom) ?? DASHBOARD_RADAR_ZOOM;
    return { center, zoom };
  });
  // Apply the product param before the controller reads the product store.
  useState(() => {
    if (route.product) useRadarProductStore.getState().setProduct(route.product);
    return null;
  });

  const radar = useRadarController({ apiBase: base, center: initial.center, zoom: initial.zoom, active: focused });
  const [showLegend, setShowLegend] = useState(true);
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const [controlsHeight, setControlsHeight] = useState(0);
  const closeTop = Math.max(insets.top + 8, 16);
  const legendTop = closeTop + CLOSE_SIZE + 8;
  const controlsBottom = Math.max(insets.bottom, 16) + 16;
  const onControlsLayout = (e: LayoutChangeEvent) => setControlsHeight(e.nativeEvent.layout.height);

  // alert=<id>: fit to the warning's polygon once the warnings are known; a
  // point alert (no polygon) centers on the location.
  const warnings = useWarningsStore((s) => s.warnings);
  const warningsLoadedAt = useWarningsStore((s) => s.loadedAt);
  const [alertWaitOver, setAlertWaitOver] = useState(false);
  const alertDone = useRef(false);
  useEffect(() => {
    if (!route.alertId) return;
    const ws = useWarningsStore.getState();
    ws.setEnabled(true);
    void ws.load(base);
    const t = setTimeout(() => setAlertWaitOver(true), ALERT_WAIT_MS);
    return () => clearTimeout(t);
  }, [route.alertId, base]);
  useEffect(() => {
    if (!route.alertId || alertDone.current || controlsHeight === 0) return;
    const inList = warnings.some((w) => w.id === route.alertId);
    if (!inList && warningsLoadedAt === 0 && !alertWaitOver) return;
    const target = resolveAlertTarget(route.alertId, warnings, locationCenter);
    if (!target) return;
    alertDone.current = true;
    if (target.kind === 'bounds') {
      // Keep the polygon clear of the close button, legend and control panel.
      radar.controller.fitBounds(target.bounds, {
        padding: {
          top: legendTop,
          right: showLegend ? 132 : 24,
          bottom: controlsBottom + controlsHeight + 16,
          left: 24,
        },
        maxZoom: 10,
      });
    }
    else radar.controller.jumpTo({ center: target.center, zoom: ALERT_POINT_ZOOM });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.alertId, warnings, warningsLoadedAt, alertWaitOver, controlsHeight, radar.controller]);

  // Web: keep the URL in step with the view (bookmarkable, survives reload).
  const product = radar.product;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const c = radar.controller;
        if (c.disposed) return;
        router.setParams(
          radarRouteParams({
            center: c.camera.getCenter(),
            zoom: c.camera.getZoom(),
            product,
            alertId: route.alertId,
          }),
        );
      }, URL_SYNC_MS);
    };
    const off = radar.controller.onViewChange(sync);
    sync();
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [radar.controller, router, product, route.alertId]);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <GestureHandlerRootView style={styles.root} testID="radar-screen">
      <RadarSurface
        radar={radar}
        style={StyleSheet.absoluteFill}
        showLegend={showLegend}
        legendTop={legendTop}
        bottomInset={controlsBottom + controlsHeight}
      />

      <View
        style={[styles.controls, { bottom: controlsBottom }]}
        onLayout={onControlsLayout}
        testID="radar-full-controls"
      >
        <RadarControls
          variant="full"
          frame={radar.frame}
          playing={radar.playing}
          viewMode={radar.viewMode}
          product={radar.product}
          products={radar.products}
          preset={radar.preset}
          opacity={radar.opacity}
          verticalExaggeration={radar.verticalExaggeration}
          warningsEnabled={radar.warningsEnabled}
          warningCount={radar.warningCount}
          dbzMin={radar.dbzMin}
          dbzMax={radar.dbzMax}
          actions={radar.actions}
          onToggleLegend={() => setShowLegend((v) => !v)}
          legendVisible={showLegend}
        />
      </View>

      <TouchableOpacity
        style={[styles.closeButton, { top: closeTop }]}
        onPress={close}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel="Close radar"
        testID="radar-close-button"
      >
        <Icon name="close" size={22} role="text-1" />
      </TouchableOpacity>
    </GestureHandlerRootView>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c['surface-2'] },
    // Controls float over the map on a scrim panel (legible over any basemap).
    controls: {
      ...scrimPanel(c),
      position: 'absolute',
      left: 12,
      right: 12,
      borderRadius: 12,
      padding: 10,
    },
    closeButton: {
      ...scrimPanel(c),
      position: 'absolute',
      right: 16,
      width: CLOSE_SIZE,
      height: CLOSE_SIZE,
      borderRadius: CLOSE_SIZE / 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}

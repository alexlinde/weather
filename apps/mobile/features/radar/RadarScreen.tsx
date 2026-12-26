/**
 * RadarScreen — the full-screen radar, served as the `/radar` route
 * (`app/radar.tsx`). Query params: `lat`, `lon`, `z`, `product`, `alert` (see
 * `radarRoute.utils.ts`). Without params the view continues from the shared
 * radar view state (the dashboard map), else the selected location.
 *
 * Chrome (pro layout, map first):
 *  - top bar: location, product · mode, frame time + age, close; product chips
 *  - right column: recenter, Layers, 2D/3D, Slice, help (i), share (iOS), reset north/tilt (when off default)
 *  - bottom: compact legend strip (hidden while a pin card shows) over the timeline
 *  - vertical slice (when open): `RadarSectionPanel` on top of the bottom bar, its line on the map
 *  - Layers panel: bottom sheet on a phone, popover beside the column when wide
 * On wide screens (≥ 768 px) the bars keep a max width, anchored left.
 * Web keyboard: Space, ←/→, 1–7, L, Esc (`radarKeys.utils.ts`).
 *
 * Close returns to the dashboard (history back when there is one, so the web
 * Back button and this button behave the same; a bookmarked `/radar` replaces
 * itself with `/`). On web the URL follows the camera (debounced), so the
 * address bar is always a bookmarkable link to the current view.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  View,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import type { SliceSuggestion } from '@weather-cloud/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';

import { API_BASE_URL } from '../../shared/lib/constants';
import type { Palette } from '../../shared/theme/theme';
import { selectVisibleWarnings, useWarningsStore } from '../alerts/warnings.store';
import { displayName } from '../locations/locations.utils';
import { selectSelectedLocation, useLocationsStore } from '../locations/locations.store';
import { ShareableModule } from '../../shared/share/ShareableModule';
import { ShareNotice } from '../../shared/share/ShareNotice';
import { useCaptureArea, useCaptureSource } from '../../shared/share/shareContext';
import { useSelectedLocationWeather } from '../weather/useSelectedLocationWeather';
import { RadarButtonColumn, BUTTON_SIZE, COLUMN_MAX_HEIGHT } from './components/RadarButtonColumn';
import { RadarLayersPanel } from './components/RadarLayersPanel';
import { RadarLegendStrip } from './components/RadarLegendStrip';
import { RadarSectionPanel, SECTION_PANEL_CHROME_H, sectionPlotHeight } from './components/RadarSectionPanel';
import { SECTION_SUGGESTIONS_H } from './components/RadarSectionSuggestions';
import { RadarTimeline } from './components/RadarTimeline';
import { RadarTopBar } from './components/RadarTopBar';
import { scrimPanel, useThemedStyles } from './components/radarChrome';
import { RadarSurface } from './RadarSurface';
import { DASHBOARD_RADAR_ZOOM } from './RadarMap';
import { useRadarController } from './useRadarController';
import { useRadarSection } from './useRadarSection';
import { makeRadarStep } from './radarTimeline.utils';
import { useRadarViewStore } from './radarView.store';
import { useRadarProductStore } from './radarProduct.store';
import { productForUnits } from './radarLegendStrip.utils';
import { holdRadarFrame, layerHeader, layerTitle, pictureMapPlace, pictureWindow, pinOverlay, sectionFooter } from './radarCapture';
import { selectCoverage, useRadarCoverageStore } from './radarCoverage.store';
import { pinInfo } from './radarPinInfo';
import { productChipLabel, REFLECTIVITY } from './radarProducts.utils';
import { radarKeyAction } from './radarKeys.utils';
import type { SectionView } from './radarSection.api';
import { useRadarSectionStore } from './radarSection.store';
import { revealMove, shortPlace, suggestionLine, type ScreenRect } from './radarSliceSuggest.utils';
import { useSliceSuggestions } from './useSliceSuggestions';
import { useWallScale } from './useWallScale';
import { defaultLine, limitLine, sectionScale } from './radarSection.utils';
import { isDefaultOrientation } from './radarOrientation.utils';
import { escapeTarget, toggled3dMode, useRadarScreenUiStore } from './radarScreenUi.store';
import {
  ALERT_POINT_ZOOM,
  parseRadarParams,
  radarRouteParams,
  resolveAlertTarget,
  type RouteParams,
} from './radarRoute.utils';
import type { LngLat } from './mercator';
import type { RadarController } from './RadarController';
import type { ViewMode } from './types';

const URL_SYNC_MS = 600;
/** Give up waiting for the warnings list after this long and use the location. */
const ALERT_WAIT_MS = 8000;
/** From this window width the bars keep a max width and Layers is a popover. */
export const WIDE_LAYOUT_PX = 768;
const BAR_MAX_W = 560;
const LAYERS_W = 340;
const EDGE = 8;
/** Px kept free between a slice through the pin and the bottom panel. */
const HANDLE_ROOM = 60;
/** Px kept between a suggested line's ends and the edge of the map in view (the end handles are 26 across). */
const LINE_MARGIN = 20;
/** About the height of a pin card over the bottom panel. */
const PIN_CARD_ROOM = 120;

/** Camera bearing / pitch, re-rendered only when they change by ≥ 0.5°. */
function useCameraOrientation(controller: RadarController) {
  const [o, setO] = useState({ bearing: controller.camera.bearing, pitch: controller.camera.pitch });
  useEffect(() => {
    const update = () => {
      const { bearing, pitch } = controller.camera;
      setO((prev) =>
        Math.abs(prev.bearing - bearing) < 0.5 && Math.abs(prev.pitch - pitch) < 0.5 ? prev : { bearing, pitch },
      );
    };
    update();
    return controller.onViewChange(update);
  }, [controller]);
  return o;
}

export function RadarScreen(props: { apiBase?: string }) {
  const location = useLocationsStore(selectSelectedLocation);
  return (
    <ShareableModule title="Radar" place={displayName(location)} offsetMin={null} fill>
      <RadarScreenView {...props} />
    </ShareableModule>
  );
}

/** In 3D the slice also stands on the map, as high as the panel's scale. Its own component: the point being read moves with the finger. */
function SectionWallFeed({ controller, view }: { controller: RadarController; view: SectionView }) {
  const line = useRadarSectionStore((s) => s.line);
  const probe = useRadarSectionStore((s) => s.probe);
  const { texels, terrain, echoTopM } = view;
  useEffect(() => {
    controller.setSection(line && { line, texels, terrain, topKft: sectionScale(echoTopM, terrain).topKft, probe });
  }, [controller, line, texels, terrain, echoTopM, probe]);
  useEffect(() => () => controller.setSection(null), [controller]);
  return null;
}

function RadarScreenView({ apiBase }: { apiBase?: string }) {
  const base = apiBase ?? API_BASE_URL;
  const router = useRouter();
  const params = useLocalSearchParams() as RouteParams;
  const focused = useIsFocused();
  const { location, weather, units } = useSelectedLocationWeather();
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
  const { controller, actions } = radar;
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const wide = winW >= WIDE_LAYOUT_PX;
  const styles = useThemedStyles(makeStyles);

  const layersOpen = useRadarScreenUiStore((s) => s.layersOpen);
  const style3d = useRadarScreenUiStore((s) => s.style3d);
  const ui = useRadarScreenUiStore.getState;
  useEffect(() => {
    ui().closeLayers();
  }, [ui]);
  // Entering 3D / volume from anywhere (dashboard, keyboard) updates the remembered style.
  useEffect(() => {
    if (radar.viewMode !== 'composite') ui().setStyle3d(radar.viewMode);
  }, [radar.viewMode, ui]);

  const pin = useRadarViewStore((s) => s.pin);
  const { view: section, exact: exactSection } = useRadarSection(base, radar.timestamps, radar.frame.index);
  const sectionOpen = section !== null;
  // The line belongs to this visit: a later one may show another place.
  useEffect(() => () => useRadarSectionStore.getState().close(), []);
  const setAutoScale = useCallback((v: number) => actions.setVerticalExaggeration(v, true), [actions]);
  useWallScale(sectionOpen, setAutoScale);
  const scaleIsAuto = useRadarViewStore((s) => s.autoScale);
  const orientation = useCameraOrientation(controller);
  const showReset = !isDefaultOrientation(orientation.bearing, orientation.pitch, radar.viewMode);

  // Layout: measured chrome heights.
  const [topBarH, setTopBarH] = useState(0);
  const [bottomH, setBottomH] = useState(0);
  const topBarTop = insets.top + EDGE;
  const topBarBottom = topBarTop + topBarH;
  const bottomGap = Math.max(insets.bottom, EDGE);
  const barWidth = wide ? Math.min(BAR_MAX_W, winW - 2 * EDGE - BUTTON_SIZE - 16) : winW - 2 * EDGE;
  const columnRight = EDGE;
  const belowTopBar = topBarBottom + EDGE;
  // In a low window the column starts beside the top bar (the wide layout leaves it room), so its last button stays on screen.
  const columnTop = wide && belowTopBar + COLUMN_MAX_HEIGHT > winH - EDGE ? topBarTop : belowTopBar;
  const sideRight = columnRight + BUTTON_SIZE + EDGE;
  const onTopLayout = (e: LayoutChangeEvent) => setTopBarH(e.nativeEvent.layout.height);
  const onBottomLayout = (e: LayoutChangeEvent) => setBottomH(e.nativeEvent.layout.height);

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
    if (!route.alertId || alertDone.current || topBarH === 0 || bottomH === 0) return;
    const inList = warnings.some((w) => w.id === route.alertId);
    if (!inList && warningsLoadedAt === 0 && !alertWaitOver) return;
    const target = resolveAlertTarget(route.alertId, warnings, locationCenter);
    if (!target) return;
    alertDone.current = true;
    if (target.kind === 'bounds') {
      // Keep the polygon clear of the top bar, button column and timeline.
      controller.fitBounds(target.bounds, {
        padding: {
          top: topBarBottom + 16,
          right: sideRight + 8,
          bottom: bottomGap + bottomH + 16,
          left: 16,
        },
        maxZoom: 10,
      });
    }
    else controller.jumpTo({ center: target.center, zoom: ALERT_POINT_ZOOM });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.alertId, warnings, warningsLoadedAt, alertWaitOver, topBarH, bottomH, controller]);

  // Web: keep the URL in step with the view (bookmarkable, survives reload).
  const product = radar.product;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (controller.disposed) return;
        router.setParams(
          radarRouteParams({
            center: controller.camera.getCenter(),
            zoom: controller.camera.getZoom(),
            product,
            alertId: route.alertId,
          }),
        );
      }, URL_SYNC_MS);
    };
    const off = controller.onViewChange(sync);
    sync();
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [controller, router, product, route.alertId]);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  const step = makeRadarStep(radar.frame, radar.playing, actions.seek);
  const toggle3d = () => actions.setMode(toggled3dMode(radar.viewMode, style3d));
  // (The effect above remembers a 3D style for the 2D/3D button.)
  const selectView = (mode: ViewMode) => {
    if (radar.viewMode !== mode) actions.setMode(mode);
  };

  /** The map between the top bar and the bottom panel, left of the buttons. */
  const mapRect = (): ScreenRect => ({
    left: LINE_MARGIN,
    top: topBarBottom + LINE_MARGIN,
    right: winW - (wide ? 0 : sideRight) - LINE_MARGIN,
    bottom: winH - bottomGap - bottomH - LINE_MARGIN,
  });
  const newestVolume = [...radar.timestamps].reverse().find((f) => f.has_volume)?.timestamp ?? null;
  const keepSuggestions = useSliceSuggestions({
    apiBase: base,
    controller,
    open: sectionOpen,
    timestamp: newestVolume,
    pin: pin ?? null,
    rect: mapRect,
    place: () => ({ at: pin ?? locationCenter, label: pin ? 'pin' : shortPlace(displayName(location)) }),
  });
  const pickSuggestion = (suggestion: SliceSuggestion) => {
    const line = limitLine(suggestionLine(suggestion));
    useRadarSectionStore.getState().setLine(line);
    const move = revealMove(line, mapRect(), {
      width: controller.camera.width,
      height: controller.camera.height,
      zoom: controller.camera.getZoom(),
      project: (p) => controller.lngLatToScreenUnclipped(p.lng, p.lat),
      unproject: (x, y) => controller.screenToLngLat(x, y),
    });
    if (!move) return;
    if ('center' in move) controller.jumpTo(move);
    else controller.fitBounds(move.bounds, { padding: move.padding, maxZoom: move.maxZoom });
    keepSuggestions();
  };

  /** Slice through `at` (the pin, which makes room for the line), or through the middle of the map left visible. */
  const openSection = (at: LngLat | null) => {
    const top = topBarBottom;
    // With room for the suggestions, which arrive after the line is placed.
    const panel = sectionPlotHeight(winH) + SECTION_PANEL_CHROME_H + SECTION_SUGGESTIONS_H;
    const bottom = winH - bottomGap - bottomH - panel;
    const middle = { x: winW / 2, y: (top + bottom) / 2 };
    const center = at ?? controller.screenToLngLat(middle.x, middle.y) ?? controller.camera.getCenter();
    useRadarSectionStore.getState().open(defaultLine(center, controller.camera.getZoom(), winW));
    if (!at) return;
    useRadarViewStore.getState().clearPin();
    const p = controller.lngLatToScreen(at.lng, at.lat);
    if (!p || p.y < top || p.y > bottom - HANDLE_ROOM) controller.jumpTo({ center: at });
  };
  const toggleSection = () => {
    if (sectionOpen) useRadarSectionStore.getState().close();
    else openSection(pin);
  };

  // Web keyboard shortcuts (latest handlers through a ref).
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const a = radarKeyAction({
      key: e.key,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      targetTag: target?.tagName ?? null,
      targetEditable: !!target?.isContentEditable,
    });
    if (!a) return;
    e.preventDefault();
    switch (a.type) {
      case 'togglePlay':
        actions.togglePlay();
        break;
      case 'step':
        step(a.delta);
        break;
      case 'product': {
        const p = radar.products?.[a.index];
        if (p) actions.setProduct(p.id);
        break;
      }
      case 'toggleLayers':
        ui().toggleLayers();
        break;
      case 'escape':
        switch (escapeTarget(ui().layersOpen, sectionOpen)) {
          case 'layers':
            ui().closeLayers();
            break;
          case 'section':
            useRadarSectionStore.getState().close();
            break;
          default:
            close();
        }
        break;
    }
  };
  useEffect(() => {
    if (Platform.OS !== 'web' || !focused || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focused]);

  const displayProduct = productForUnits(radar.activeProduct ?? null, units);
  const productLabel = radar.activeProduct ? productChipLabel(radar.activeProduct) : 'Reflectivity';
  const isReflectivity = radar.product === REFLECTIVITY;
  const pinCardMaxWidth = Math.min(winW - 2 * EDGE, 380);

  // Sharing: the map alone is pictured (`mapRef`); what the controls over it say is drawn into the image.
  const mapRef = useCaptureArea();
  const sectionPicture = (frameTime: string | undefined) => {
    const { line, probe } = useRadarSectionStore.getState();
    const view = frameTime ? exactSection(frameTime) : null;
    if (!line || !view) return undefined; // closed, or this frame has none (yet)
    return sectionFooter({ line, view, probe, plotHeight: sectionPlotHeight(winH), units, ownLegend: !isReflectivity });
  };
  useCaptureSource(() =>
    holdRadarFrame(controller, (frameTime) => {
      const header = layerHeader(layerTitle(productLabel, radar.viewMode), displayProduct);
      const footer = sectionPicture(frameTime);
      return {
        // As large as the screen: header, slice and caption cover the map's edges, about where the bars are.
        cover: true,
        header,
        footer,
        place: pictureMapPlace(controller, displayName(location), locationCenter, pictureWindow(winH, header, footer), winW),
        overlay: pin
          ? pinOverlay(
              pinInfo(controller, radar.products?.map((p) => productForUnits(p, units)), pin, {
                units,
                location,
                warnings: selectVisibleWarnings(useWarningsStore.getState()),
                coverage: selectCoverage(pin)(useRadarCoverageStore.getState()),
              }),
              pinCardMaxWidth,
            )
          : undefined,
      };
    }),
  );
  // On a small phone the slice panel reaches the column: help makes room for the share button, the compass moves beside it.
  const bottomTop = winH - bottomGap - bottomH;
  const columnFits = !sectionOpen || wide || columnTop + COLUMN_MAX_HEIGHT <= bottomTop;
  // Still too tall (the panel with suggestions on a small phone): recenter gives way too, so Slice and share stay.
  const essentialH = (Platform.OS === 'ios' ? 5 : 4) * (BUTTON_SIZE + EDGE) - EDGE;
  const recenterFits = columnFits || columnTop + essentialH <= bottomTop;
  // The pin card stays clear of the column when they would be side by side.
  const cardBesideColumn = !wide && columnTop + COLUMN_MAX_HEIGHT > bottomTop - PIN_CARD_ROOM;
  const horizontal = wide ? { left: EDGE + 4, width: barWidth } : { left: EDGE, right: EDGE };

  return (
    <GestureHandlerRootView style={styles.root} testID="radar-screen">
      <RadarSurface
        radar={radar}
        style={StyleSheet.absoluteFill}
        topInset={topBarBottom}
        bottomInset={bottomGap + bottomH}
        pinActions={{ onCenter: (p) => controller.jumpTo({ center: p }), onSlice: openSection }}
        pinCardMaxWidth={cardBesideColumn ? Math.min(pinCardMaxWidth, winW - EDGE - sideRight) : pinCardMaxWidth}
        compactPinCard={sectionOpen}
        mapRef={mapRef}
      />

      {section && <SectionWallFeed controller={controller} view={section} />}

      <View
        style={[styles.panel, styles.topBar, horizontal, { top: topBarTop }]}
        onLayout={onTopLayout}
        testID="radar-top-panel"
      >
        <RadarTopBar
          locationName={location.name}
          productLabel={productLabel}
          viewMode={radar.viewMode}
          frame={radar.frame}
          products={radar.products}
          product={radar.product}
          onSelectProduct={actions.setProduct}
          onClose={close}
          width={wide ? barWidth : winW - 2 * EDGE}
        />
      </View>

      <View style={[styles.column, { top: columnTop, right: columnRight }]}>
        <RadarButtonColumn
          viewMode={radar.viewMode}
          layersOpen={layersOpen}
          onRecenter={locationCenter && recenterFits ? () => controller.jumpTo({ center: locationCenter }) : undefined}
          onToggleLayers={() => ui().toggleLayers()}
          onToggle3d={toggle3d}
          sectionOpen={sectionOpen}
          onToggleSection={toggleSection}
          canShare={!!radar.frame.timestamp}
          onHelp={columnFits ? () => router.push('/help?section=map') : undefined}
          bearing={orientation.bearing}
          showReset={showReset}
          resetBeside={!columnFits}
          onResetOrientation={() => controller.resetOrientation()}
        />
      </View>

      <View
        style={[styles.panel, styles.bottomBar, horizontal, { bottom: bottomGap }]}
        onLayout={onBottomLayout}
        testID="radar-full-controls"
      >
        {section && <RadarSectionPanel view={section} frame={radar.frame} plotHeight={sectionPlotHeight(winH)} units={units} ownLegend={!isReflectivity} onPickSuggestion={pickSuggestion} />}
        {!pin && <RadarLegendStrip product={displayProduct} />}
        <RadarTimeline
          frame={radar.frame}
          timestamps={radar.timestamps}
          playing={radar.playing}
          onTogglePlay={actions.togglePlay}
          onSeek={actions.seek}
          onStep={step}
        />
      </View>

      {/* Below the product note, clear of the pin card. */}
      <View style={[styles.notice, { top: topBarBottom + 40 }]} pointerEvents="none">
        <ShareNotice style={styles.pill} />
      </View>

      {layersOpen && (
        <>
          {/* On a wide screen the popover leaves the map in use beside it. */}
          {!wide && (
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => ui().closeLayers()}
              accessibilityLabel="Close layers"
              testID="radar-layers-backdrop"
            />
          )}
          <View
            style={[
              styles.panel,
              styles.layers,
              wide
                ? { top: belowTopBar, right: sideRight, width: LAYERS_W }
                : { left: EDGE, right: EDGE, bottom: bottomGap },
            ]}
          >
            <RadarLayersPanel
              viewMode={radar.viewMode}
              isReflectivity={isReflectivity}
              preset={radar.preset}
              opacity={radar.opacity}
              verticalExaggeration={radar.verticalExaggeration}
              scaleIsAuto={scaleIsAuto && sectionOpen}
              sectionOpen={sectionOpen}
              dbzMin={radar.dbzMin}
              dbzMax={radar.dbzMax}
              warningsEnabled={radar.warningsEnabled}
              warningCount={radar.warningCount}
              actions={actions}
              onSelectView={selectView}
              onClose={() => ui().closeLayers()}
              maxHeight={Math.max(200, winH * (wide ? 0.7 : 0.55))}
            />
          </View>
        </>
      )}
    </GestureHandlerRootView>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c['surface-2'] },
    // Chrome floats over the map on scrim panels (legible over any basemap).
    panel: { ...scrimPanel(c), position: 'absolute', borderRadius: 12 },
    topBar: { paddingLeft: 12, paddingRight: 6, paddingTop: 2, paddingBottom: 8 },
    // Same space above and below: the play button is as tall as its row, so uneven padding shows as an off-center button.
    bottomBar: { paddingHorizontal: 8, paddingVertical: 6, gap: 4 },
    column: { position: 'absolute' },
    notice: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
    pill: { position: 'relative' },
    // Raised sheet (opaque): it may cover the timeline on a phone.
    layers: { backgroundColor: c['surface-2'], padding: 12, paddingTop: 2 },
  });
}

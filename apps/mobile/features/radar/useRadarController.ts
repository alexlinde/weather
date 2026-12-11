/**
 * useRadarController — React glue around RadarController. Creates a single
 * controller, subscribes UI state to engine events, fetches basemap config, and
 * tears everything down on unmount.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { selectVisibleWarnings, useWarningsStore, WARNINGS_REFRESH_MS } from '../alerts/warnings.store';
import { useSchemeStore } from '../../shared/theme/scheme.store';
import { RadarController, type GLHostContext } from './RadarController';
import { RADAR_PRESETS } from './RadarEngine';
import { selectActiveProduct, useRadarProductStore } from './radarProduct.store';
import { REFLECTIVITY, type ProductId } from './radarProducts.utils';
import type { LngLat } from './mercator';
import type {
  FrameUpdate,
  PresetKey,
  RadarConfig,
  ViewMode,
} from './types';

export interface UseRadarControllerOpts {
  apiBase: string;
  center?: LngLat;
  zoom?: number;
}

const IS_MOBILE = Platform.OS !== 'web';

export function useRadarController(opts: UseRadarControllerOpts) {
  const [controller] = useState(
    () =>
      new RadarController({
        apiBase: opts.apiBase,
        isMobile: IS_MOBILE,
        config: null,
        scheme: useSchemeStore.getState().scheme,
        initial: { center: opts.center, zoom: opts.zoom },
      }),
  );

  const [ready, setReady] = useState(false);
  const [frame, setFrame] = useState<FrameUpdate>({
    index: 0,
    total: 0,
    timestamp: null,
    formattedTime: '--:--',
    isGap: false,
    gapMinutes: null,
  });
  const [status, setStatus] = useState<{ state: string; message: string }>({
    state: 'loading',
    message: 'Loading radar\u2026',
  });
  const [playing, setPlaying] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('composite');
  const [preset, setPreset] = useState<PresetKey>('all');
  const [opacity, setOpacityState] = useState(0.8);
  const [verticalExaggeration, setVEState] = useState(1);
  const [dbzRange, setDbzRangeState] = useState<{ min: number; max: number }>({
    min: 5,
    max: 75,
  });

  // Product selection (persisted, shared by every radar instance) + registry.
  const product = useRadarProductStore((s) => s.product);
  const products = useRadarProductStore((s) => s.registry);
  const activeProduct = useRadarProductStore(selectActiveProduct);

  useEffect(() => {
    void useRadarProductStore.getState().loadRegistry(opts.apiBase);
  }, [opts.apiBase]);

  // Apply the product to the scene. Products are 2D only: a non-reflectivity
  // product forces composite mode. Until the registry loads, reflectivity
  // (which needs no registry) is shown.
  useEffect(() => {
    controller.setProduct(product === REFLECTIVITY ? null : activeProduct);
    if (product !== REFLECTIVITY && activeProduct && controller.engine.viewMode !== 'composite') {
      controller.setViewMode('composite');
    }
  }, [controller, product, activeProduct]);

  // NWS warning polygons: refresh every 60 s while mounted and enabled (the
  // store shares one request between radar instances), and draw them.
  const warningsEnabled = useWarningsStore((s) => s.enabled);
  const warnings = useWarningsStore(selectVisibleWarnings);

  useEffect(() => {
    if (!warningsEnabled) return;
    const load = () => void useWarningsStore.getState().load(opts.apiBase);
    load();
    const id = setInterval(load, WARNINGS_REFRESH_MS);
    return () => clearInterval(id);
  }, [opts.apiBase, warningsEnabled]);

  useEffect(() => {
    controller.setWarnings(warnings);
  }, [controller, warnings]);

  // Subscribe to engine events.
  useEffect(() => {
    const e = controller.engine;
    const offs = [
      e.on('frame', setFrame),
      e.on('status', setStatus),
      e.on('playstate', ({ playing: p }) => setPlaying(p)),
      e.on('viewmode', ({ mode }) => setViewMode(mode)),
      e.on('preset', ({ preset: p }) => setPreset(p)),
    ];
    return () => offs.forEach((off) => off());
  }, [controller]);

  // Fetch basemap config and apply it once.
  useEffect(() => {
    let cancelled = false;
    fetch(`${opts.apiBase}/api/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: RadarConfig | null) => {
        if (cancelled || !cfg) return;
        controller.setConfig(cfg);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [controller, opts.apiBase]);

  // Follow the app color scheme (basemap style + GL chrome colors).
  const scheme = useSchemeStore((s) => s.scheme);
  useEffect(() => {
    controller.setScheme(scheme);
  }, [controller, scheme]);

  // Dispose on unmount.
  useEffect(() => {
    return () => controller.dispose();
  }, [controller]);

  const onGLCreated = useMemo(
    () => (ctx: GLHostContext) => {
      controller.initGL(ctx);
      setReady(true);
    },
    [controller],
  );

  const actions = useMemo(
    () => ({
      togglePlay: () => controller.engine.togglePlay(),
      seek: (idx: number) => controller.engine.setFrameIndex(idx),
      setMode: (mode: ViewMode) => {
        // 3D / volume show reflectivity only.
        if (mode !== 'composite') useRadarProductStore.getState().setProduct(REFLECTIVITY);
        controller.setViewMode(mode);
      },
      toggleWarnings: () => useWarningsStore.getState().toggle(),
      /** Pick a 2D product; the effect above switches to composite if needed. */
      setProduct: (id: ProductId) => useRadarProductStore.getState().setProduct(id),
      setPreset: (key: PresetKey) => {
        controller.engine.switchPreset(key);
        const p = RADAR_PRESETS[key];
        if (p) {
          setDbzRangeState({ min: p.dbzMin, max: p.dbzMax });
          setOpacityState(p.intensity);
        }
        controller.requestRender();
      },
      setOpacity: (val: number) => {
        controller.engine.setOpacity(val);
        setOpacityState(val);
        controller.requestRender();
      },
      setVerticalExaggeration: (val: number) => {
        controller.engine.setVerticalExaggeration(val);
        setVEState(val);
        controller.requestRender();
      },
      setDbzRange: (min: number, max: number) => {
        controller.engine.setDbzRange(min, max);
        setDbzRangeState({ min, max });
        controller.requestRender();
      },
    }),
    [controller],
  );

  return {
    controller,
    ready,
    frame,
    status,
    playing,
    viewMode,
    product,
    products,
    activeProduct,
    warningsEnabled,
    warningCount: warnings.length,
    preset,
    opacity,
    verticalExaggeration,
    dbzMin: dbzRange.min,
    dbzMax: dbzRange.max,
    onGLCreated,
    onResize: (w: number, h: number, dpr: number) => controller.setSize(w, h, dpr),
    actions,
  };
}

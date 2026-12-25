/**
 * useRadarController — React glue around RadarController. Creates one
 * controller per mounted radar view, subscribes UI state to engine events,
 * fetches basemap config, and tears everything down on unmount.
 *
 * View sharing: every view starts from the shared radar view state
 * (`radarView.store.ts`: mode, preset / opacity / dBZ range, vertical scale,
 * paused frame, play state, pin) and, while `active`, publishes its changes
 * there, so the dashboard map and the radar screen show the same view. An
 * inactive view (not focused) is suspended (no render loop, animation or
 * refresh); when it becomes active again it re-applies the shared state,
 * including the camera.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { selectVisibleWarnings, useWarningsStore, WARNINGS_REFRESH_MS } from '../alerts/warnings.store';
import { useSchemeStore } from '../../shared/theme/scheme.store';
import { fetchJson } from '../../shared/lib/fetchWithTimeout';
import { retryWithBackoff, type RetryHandle } from '../../shared/lib/retryWithBackoff';
import { useAppForeground } from '../../shared/lib/useAppForeground';
import { RadarController, type GLHostContext } from './RadarController';
import { RADAR_PRESETS } from './RadarEngine';
import { frameIndexForTime, RADAR_VIEW_DEFAULTS, useRadarViewStore, type RadarViewSnapshot } from './radarView.store';
import { selectActiveProduct, useRadarProductStore } from './radarProduct.store';
import { REFLECTIVITY, type ProductId } from './radarProducts.utils';
import type { LngLat } from './mercator';
import type {
  FrameUpdate,
  PresetKey,
  RadarConfig,
  TimestampEntry,
  ViewMode,
} from './types';

export interface UseRadarControllerOpts {
  apiBase: string;
  center?: LngLat;
  zoom?: number;
  /**
   * The view is visible and drives the shared view state (default true). An
   * inactive view is suspended and re-syncs from the shared state on return.
   */
  active?: boolean;
  /**
   * Dashboard map: when the view becomes active again (back from the full radar screen), stop a playing loop
   * and show the latest frame instead of carrying the playback over.
   */
  pauseOnResume?: boolean;
}

/** Apply the shared view settings (not the camera) to a controller. */
export function applySharedView(controller: RadarController, v: RadarViewSnapshot): void {
  const e = controller.engine;
  if (e.viewMode !== v.viewMode) controller.setViewMode(v.viewMode);
  if (e.activePreset !== v.preset) e.switchPreset(v.preset);
  if (e.opacity !== v.opacity) e.setOpacity(v.opacity);
  if (e.dbzMin !== v.dbzMin || e.dbzMax !== v.dbzMax) e.setDbzRange(v.dbzMin, v.dbzMax);
  if (e.verticalExaggeration !== v.verticalExaggeration) e.setVerticalExaggeration(v.verticalExaggeration);
  controller.requestRender();
}

/**
 * Apply the shared frame / play state once timestamps are loaded. Returns false
 * when it must wait for timestamps.
 */
export function applySharedFrame(controller: RadarController, v: Pick<RadarViewSnapshot, 'frameTime' | 'playing'>): boolean {
  const e = controller.engine;
  if (e.timestamps.length === 0) return false;
  const idx = frameIndexForTime(e.timestamps, v.frameTime);
  const target = idx >= 0 ? idx : e.timestamps.length - 1;
  if (v.playing) {
    if (!e.playing) e.play();
  } else if (e.playing || e.getCurrentFrameIndex() !== target) {
    e.setFrameIndex(target);
  }
  return true;
}

const IS_MOBILE = Platform.OS !== 'web';

export function useRadarController(opts: UseRadarControllerOpts) {
  const active = opts.active ?? true;
  const activeRef = useRef(active);
  activeRef.current = active;
  const pauseOnResumeRef = useRef(opts.pauseOnResume ?? false);
  pauseOnResumeRef.current = opts.pauseOnResume ?? false;
  // Shared view state at mount (the controller and the local UI state start from it).
  const [initialView] = useState(() => {
    // Mounting a dashboard map (on web the dashboard remounts when you come back from the radar screen rather
    // than regaining focus): don't carry a playing loop over either; start paused on the latest frame.
    if (opts.pauseOnResume && useRadarViewStore.getState().playing) {
      useRadarViewStore.getState().setPlaying(false);
      useRadarViewStore.getState().setFrame(null, true);
    }
    return useRadarViewStore.getState();
  });
  const [controller] = useState(() => {
    const c = new RadarController({
      apiBase: opts.apiBase,
      isMobile: IS_MOBILE,
      config: null,
      scheme: useSchemeStore.getState().scheme,
      initial: { center: opts.center, zoom: opts.zoom },
    });
    applySharedView(c, initialView);
    return c;
  });
  /** Shared frame / play state still to apply once timestamps load. */
  const pendingFrame = useRef(true);
  /**
   * Local zoom override (the compact dashboard map): while set, the camera is
   * not published to the shared view, and a resume applies this zoom instead of
   * the shared one, so the radar screen never inherits it.
   */
  const zoomOverride = useRef<number | null>(null);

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
  /** Loop frames (timeline ticks / labels). */
  const [timestamps, setTimestamps] = useState<TimestampEntry[]>(() => controller.engine.timestamps);
  const [viewMode, setViewMode] = useState<ViewMode>(initialView.viewMode);
  const [preset, setPreset] = useState<PresetKey>(initialView.preset);
  const [opacity, setOpacityState] = useState(initialView.opacity);
  const [verticalExaggeration, setVEState] = useState(initialView.verticalExaggeration);
  const [dbzRange, setDbzRangeState] = useState<{ min: number; max: number }>({
    min: initialView.dbzMin,
    max: initialView.dbzMax,
  });

  // Product selection (persisted, shared by every radar instance) + registry.
  const product = useRadarProductStore((s) => s.product);
  const products = useRadarProductStore((s) => s.registry);
  const activeProduct = useRadarProductStore(selectActiveProduct);

  // Registry: retried with backoff (2 s → 60 s) until it loads.
  const registryRetry = useRef<RetryHandle | null>(null);
  useEffect(() => {
    const handle = retryWithBackoff(() => useRadarProductStore.getState().loadRegistry(opts.apiBase));
    registryRetry.current = handle;
    return () => {
      handle.cancel();
      registryRetry.current = null;
    };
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

  // Subscribe to engine events; publish to the shared view state while active.
  useEffect(() => {
    const e = controller.engine;
    const shared = () => useRadarViewStore.getState();
    const offs = [
      e.on('frame', (f) => {
        setFrame(f);
        if (activeRef.current && !pendingFrame.current && !e.playing) {
          shared().setFrame(f.timestamp, f.index === f.total - 1);
        }
      }),
      e.on('status', setStatus),
      e.on('playstate', ({ playing: p }) => {
        setPlaying(p);
        if (activeRef.current && !pendingFrame.current && !controller.suspended) {
          shared().setPlaying(p);
          if (!p) {
            // pause() emits no frame event: record where it stopped.
            const idx = e.getCurrentFrameIndex();
            shared().setFrame(e.timestamps[idx]?.timestamp ?? null, idx === e.timestamps.length - 1);
          }
        }
      }),
      e.on('viewmode', ({ mode }) => {
        setViewMode(mode);
        if (activeRef.current) shared().setViewMode(mode);
      }),
      e.on('preset', ({ preset: p }) => setPreset(p)),
      e.on('timestamps', ({ timestamps: list }) => {
        setTimestamps(list);
        if (!pendingFrame.current || !activeRef.current) return;
        if (applySharedFrame(controller, shared())) pendingFrame.current = false;
      }),
      controller.onViewChange(() => {
        if (!activeRef.current || controller.disposed || zoomOverride.current != null) return;
        shared().setCamera(controller.camera.getCenter(), controller.camera.getZoom());
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [controller]);

  // Suspend while inactive; on return re-apply the shared state (another view
  // may have changed it), camera included.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current === active) return;
    wasActive.current = active;
    if (!active) {
      controller.suspend();
      return;
    }
    if (pauseOnResumeRef.current && useRadarViewStore.getState().playing) {
      useRadarViewStore.getState().setPlaying(false);
      useRadarViewStore.getState().setFrame(null, true);
    }
    const v = useRadarViewStore.getState();
    if (v.center && v.zoom != null) controller.jumpTo({ center: v.center, zoom: zoomOverride.current ?? v.zoom });
    applySharedView(controller, v);
    setViewMode(v.viewMode);
    setPreset(v.preset);
    setOpacityState(v.opacity);
    setVEState(v.verticalExaggeration);
    setDbzRangeState({ min: v.dbzMin, max: v.dbzMax });
    controller.resume();
    pendingFrame.current = !applySharedFrame(controller, v);
  }, [controller, active]);

  // Fetch basemap config and apply it once; retried with backoff (2 s → 60 s)
  // on any failure (non-OK, empty body, timeout, network) until it succeeds.
  const configRetry = useRef<RetryHandle | null>(null);
  useEffect(() => {
    let cancelled = false;
    const handle = retryWithBackoff(async () => {
      const cfg = await fetchJson<RadarConfig | null>(`${opts.apiBase}/api/config`);
      if (!cfg) return false;
      if (!cancelled) controller.setConfig(cfg);
      return true;
    });
    configRetry.current = handle;
    return () => {
      cancelled = true;
      handle.cancel();
      configRetry.current = null;
    };
  }, [controller, opts.apiBase]);

  // Back in the foreground: retry config / registry at once if still missing,
  // and refresh the timestamps of the active view (a suspended one refreshes on resume).
  useAppForeground(() => {
    configRetry.current?.retryNow();
    registryRetry.current?.retryNow();
    if (activeRef.current && controller.started && !controller.suspended && !controller.disposed) {
      void controller.engine.refresh();
    }
  });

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
        // (published to the shared state by the 'viewmode' event)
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
          useRadarViewStore.getState().setStyle({ preset: key, dbzMin: p.dbzMin, dbzMax: p.dbzMax });
        } else {
          useRadarViewStore.getState().setStyle({ preset: key });
        }
        controller.requestRender();
      },
      setOpacity: (val: number) => {
        controller.engine.setOpacity(val);
        setOpacityState(val);
        useRadarViewStore.getState().setStyle({ opacity: val });
        controller.requestRender();
      },
      /** `auto`: not picked by the user (`useWallScale`). */
      setVerticalExaggeration: (val: number, auto = false) => {
        controller.engine.setVerticalExaggeration(val);
        setVEState(val);
        useRadarViewStore.getState().setStyle({ verticalExaggeration: val, autoScale: auto });
        controller.requestRender();
      },
      /**
       * Back to the defaults for a location: centered at `zoom`, 2D north-up, reflectivity, default echo filter /
       * opacity / vertical scale, no pin, paused on the latest frame. (The Warnings toggle is a preference: kept.)
       */
      resetView: (center: LngLat, zoom: number) => {
        const e = controller.engine;
        if (e.playing) e.pause();
        useRadarProductStore.getState().setProduct(REFLECTIVITY);
        if (e.viewMode !== 'composite') controller.setViewMode('composite');
        controller.setOrientation({ bearing: 0, pitch: 0 });
        const d = RADAR_VIEW_DEFAULTS;
        e.switchPreset(d.preset);
        e.setDbzRange(d.dbzMin, d.dbzMax);
        e.setOpacity(d.opacity);
        e.setVerticalExaggeration(d.verticalExaggeration);
        setPreset(d.preset);
        setDbzRangeState({ min: d.dbzMin, max: d.dbzMax });
        setOpacityState(d.opacity);
        setVEState(d.verticalExaggeration);
        const view = useRadarViewStore.getState();
        view.setStyle({ preset: d.preset, dbzMin: d.dbzMin, dbzMax: d.dbzMax, opacity: d.opacity, verticalExaggeration: d.verticalExaggeration, autoScale: true });
        view.clearPin();
        view.setPlaying(false);
        view.setFrame(null, true);
        if (e.timestamps.length > 0) e.setFrameIndex(e.timestamps.length - 1);
        controller.jumpTo({ center, zoom });
        view.setCamera(center, zoom);
        controller.requestRender();
      },
      /**
       * Show the map at a local zoom (centered on `center` when given) without
       * publishing the camera, or (null) end the override: back to the shared
       * camera, or with `keepCamera` publish the current one instead (the user
       * is moving the map).
       */
      setZoomOverride: (zoom: number | null, opts: { center?: LngLat; keepCamera?: boolean } = {}) => {
        if (zoom != null) {
          zoomOverride.current = zoom;
          controller.jumpTo({ center: opts.center, zoom });
          return;
        }
        if (zoomOverride.current == null) return;
        zoomOverride.current = null;
        const view = useRadarViewStore.getState();
        if (opts.keepCamera) {
          if (activeRef.current) view.setCamera(controller.camera.getCenter(), controller.camera.getZoom());
        } else if (view.center && view.zoom != null) {
          controller.jumpTo({ center: view.center, zoom: view.zoom });
        }
      },
      setDbzRange: (min: number, max: number) => {
        controller.engine.setDbzRange(min, max);
        setDbzRangeState({ min, max });
        useRadarViewStore.getState().setStyle({ dbzMin: min, dbzMax: max });
        controller.requestRender();
      },
    }),
    [controller],
  );

  return {
    controller,
    ready,
    frame,
    timestamps,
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

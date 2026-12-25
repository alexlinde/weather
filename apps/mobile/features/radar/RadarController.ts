/**
 * RadarController — owns the camera, scene, engine and the render loop, and
 * exposes imperative gesture operations. Platform GL hosts call `initGL` with a
 * ready renderer; the controller is otherwise platform-agnostic.
 */
import { Platform } from 'react-native';
import type * as THREE from 'three';

import type { WarningPolygon } from '../alerts/alerts.utils';
import { basemapUrlTemplate } from './BasemapLayer';
import { RadarCamera } from './RadarCamera';
import { RadarEngine } from './RadarEngine';
import { RadarScene } from './RadarScene';
import { FrameLag } from './frameLag';
import { FramePacer } from './framePacer';
import { cameraForBounds, type LngLat, type LngLatBounds, type Padding } from './mercator';
import type { RadarProduct } from './radarProducts.utils';
import { radarGLTheme } from './radarTheme';
import type { WallSection } from './SectionWall';
import { defaultPitch } from './radarOrientation.utils';
import type { ColorScheme } from '../../shared/theme/theme';
import type { RadarConfig, ViewMode } from './types';

/** Native loads basemap tiles through the backend proxy (no Origin header there). */
function nativeProxyBase(apiBase: string): string | undefined {
  return Platform.OS === 'web' ? undefined : apiBase;
}

interface CamAnim {
  fromPitch: number;
  toPitch: number;
  fromBearing: number;
  toBearing: number;
  start: number;
  dur: number;
}

/**
 * Native (expo-gl): frames a view's overlays trail the camera so they show
 * with the GL frame they belong to. `endFrameEXP()` only queues the frame: the
 * GL thread runs it and the GLView presents it on its next CADisplayLink tick,
 * about one display frame after a React commit made at the same time would
 * appear. Web presents canvas and DOM together (0, and notified immediately).
 * Set to 0 after the owner's device check (2026-12-12): with 1 the markers visibly trailed the tiles
 * while panning. The snapshot / once-per-tick publishing still keeps them on the drawn frame.
 */
export const NATIVE_OVERLAY_LAG_FRAMES = 0;

interface CameraSnapshot {
  center: LngLat;
  zoom: number;
  bearing: number;
  pitch: number;
  width: number;
  height: number;
  pixelRatio: number;
}

function snapshot(c: RadarCamera): CameraSnapshot {
  return {
    center: { ...c.center },
    zoom: c.zoom,
    bearing: c.bearing,
    pitch: c.pitch,
    width: c.width,
    height: c.height,
    pixelRatio: c.pixelRatio,
  };
}

function applySnapshot(c: RadarCamera, s: CameraSnapshot): void {
  c.setViewport(s.width, s.height, s.pixelRatio);
  c.jumpTo({ center: s.center, zoom: s.zoom, bearing: s.bearing, pitch: s.pitch });
}

export interface GLHostContext {
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  pixelRatio: number;
  endFrame: () => void;
  /** Native only: wait until the GL thread has run every submitted frame (blocks this thread). */
  sync?: () => void;
  /**
   * Native only. For a screenshot of the surrounding view, which cannot read a GL surface: draw a frame (`render`) and lay a
   * still of it exactly over the surface. Resolves once it shows, with the function that removes it.
   */
  freeze?: (render: () => void) => Promise<() => void>;
}

export class RadarController {
  readonly camera = new RadarCamera();
  /**
   * The camera of the frame on screen, for overlays (location markers, pin).
   * Web: the live camera. Native: a snapshot taken when the frame was
   * rendered, published `NATIVE_OVERLAY_LAG_FRAMES` ticks later.
   */
  private readonly _overlayCamera = new RadarCamera();
  /** null: notify view listeners synchronously (web). Else overlays trail by its lag (native). */
  private readonly _overlayLag: FrameLag<CameraSnapshot> | null;
  private _viewportDirty = false;
  readonly engine: RadarEngine;
  readonly scene: RadarScene;

  private _apiBase: string;
  private _ctx: GLHostContext | null = null;
  private _rafId: number | null = null;
  private _needsRender = true;
  private _disposed = false;
  private _started = false;
  private _camAnim: CamAnim | null = null;
  private _viewListeners = new Set<() => void>();
  private _config: RadarConfig | null;
  private _scheme: ColorScheme;
  private _suspended = false;
  private _freezes = 0;
  private readonly _pacer = new FramePacer();
  private _pendingFit: { bounds: LngLatBounds; padding: Padding; maxZoom: number } | null = null;

  constructor(opts: {
    apiBase: string;
    isMobile: boolean;
    config: RadarConfig | null;
    /** Color scheme for the basemap and GL chrome colors (default dark). */
    scheme?: ColorScheme;
    initial?: { center?: LngLat; zoom?: number };
  }) {
    this._overlayLag = Platform.OS === 'web' ? null : new FrameLag<CameraSnapshot>(NATIVE_OVERLAY_LAG_FRAMES);
    this._apiBase = opts.apiBase;
    this._config = opts.config;
    this._scheme = opts.scheme ?? 'dark';
    const requestRepaint = () => {
      this._needsRender = true;
    };
    this.scene = new RadarScene({
      camera: this.camera,
      apiBase: opts.apiBase,
      isMobile: opts.isMobile,
      basemapTemplate: basemapUrlTemplate(opts.config, this._scheme, nativeProxyBase(opts.apiBase)),
      requestRepaint,
      onDataLoaded: () => this._notifyView(),
    });
    this.scene.setTheme(radarGLTheme(this._scheme));
    this.engine = new RadarEngine({ apiBase: opts.apiBase, isMobile: opts.isMobile });

    if (opts.initial?.center || opts.initial?.zoom != null) {
      this.camera.jumpTo({
        center: opts.initial.center,
        zoom: opts.initial.zoom,
      });
    }
    applySnapshot(this._overlayCamera, snapshot(this.camera));
  }

  // ── GL lifecycle ─────────────────────────────────────────────────────

  initGL(ctx: GLHostContext): void {
    if (this._disposed) return;
    this._ctx = ctx;
    this.camera.setViewport(ctx.width, ctx.height, ctx.pixelRatio);
    this.scene.init(ctx.renderer);
    this.scene.resize(ctx.width, ctx.height, ctx.pixelRatio);
    this.engine.attachScene(this.scene);
    if (this._pendingFit) {
      const f = this._pendingFit;
      this._pendingFit = null;
      this.fitBounds(f.bounds, { padding: f.padding, maxZoom: f.maxZoom });
    }
    if (!this._suspended) this._startLoop();
    if (!this._started) {
      this._started = true;
      void this.engine.start();
    }
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    if (!this._ctx) return;
    this._ctx.width = width;
    this._ctx.height = height;
    this._ctx.pixelRatio = pixelRatio;
    this.camera.setViewport(width, height, pixelRatio);
    this.scene.resize(width, height, pixelRatio);
    this._needsRender = true;
    this.engine.onViewportChange();
    this._notifyView();
  }

  private _startLoop(): void {
    if (this._rafId != null) return;
    const tick = () => {
      if (this._disposed || !this._ctx || this._suspended) {
        this._rafId = null;
        return;
      }
      if (this._freezes > 0) {
        this._rafId = requestAnimationFrame(tick);
        return;
      }
      this._runGestureFlush();
      if (this._camAnim) this._stepCamAnim();
      if (this._needsRender) {
        this._needsRender = false;
        this.scene.render();
        this._ctx.endFrame();
        if (this._ctx.sync) this._pacer.frame(this._ctx.sync);
      }
      this._afterFrame();
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  /**
   * Native: once per render-loop tick, after the frame is submitted, hand the
   * camera it was drawn with to the overlays (after the lag) and notify view
   * listeners, instead of on every gesture event. Overlays then move with the
   * GL frame instead of ahead of it, and React re-renders at most once per
   * frame however many touch events arrive.
   */
  private _afterFrame(): void {
    if (!this._overlayLag) return;
    if (this._viewportDirty) {
      this._viewportDirty = false;
      this.engine.onViewportChange();
    }
    const ready = this._overlayLag.tick(() => snapshot(this.camera));
    if (!ready) return;
    applySnapshot(this._overlayCamera, ready);
    this._fireView();
  }

  /**
   * Switch the radar view mode and tilt the camera to match: 3D/volume modes
   * ease into a pitched perspective (like the original MapLibre `easeTo`),
   * composite returns to a flat top-down view.
   */
  setViewMode(mode: ViewMode): void {
    this.engine.setViewMode(mode);
    const toPitch = defaultPitch(mode);
    const toBearing = mode === 'composite' ? 0 : this.camera.bearing;
    this._camAnim = {
      fromPitch: this.camera.pitch,
      toPitch,
      fromBearing: this.camera.bearing,
      toBearing,
      start: Date.now(),
      dur: 600,
    };
    this._needsRender = true;
  }

  private _stepCamAnim(): void {
    const a = this._camAnim;
    if (!a) return;
    const t = Math.min(1, (Date.now() - a.start) / a.dur);
    // easeInOutQuad
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const pitch = a.fromPitch + (a.toPitch - a.fromPitch) * e;
    // shortest-path bearing interpolation
    const db = ((a.toBearing - a.fromBearing + 180) % 360 + 360) % 360 - 180;
    const bearing = a.fromBearing + db * e;
    this.camera.jumpTo({ pitch, bearing });
    this._needsRender = true;
    this._notifyView();
    if (t >= 1) {
      this._camAnim = null;
      this.engine.onViewportChange();
    }
  }

  // ── Theme / config ────────────────────────────────────────────────────

  get scheme(): ColorScheme {
    return this._scheme;
  }

  /** Backend /api/config (basemap key); re-picks the basemap source. */
  setConfig(config: RadarConfig | null): void {
    this._config = config;
    this.scene.setBasemapTemplate(basemapUrlTemplate(config, this._scheme, nativeProxyBase(this._apiBase)));
    this._needsRender = true;
  }

  /**
   * Follow the app color scheme at runtime: swaps the basemap style (old tiles
   * disposed) and the GL chrome colors (clear color, warning halo, basemap tint).
   */
  setScheme(scheme: ColorScheme): void {
    if (scheme === this._scheme) return;
    this._scheme = scheme;
    this.scene.setTheme(radarGLTheme(scheme));
    this.scene.setBasemapTemplate(basemapUrlTemplate(this._config, scheme, nativeProxyBase(this._apiBase)));
    this._needsRender = true;
  }

  requestRender(): void {
    this._needsRender = true;
  }

  /**
   * Pause a view that is not visible (e.g. the dashboard map under the radar
   * screen): stops the render loop, the animation and the 2-min refresh. GL
   * resources stay allocated; `resume()` restarts everything.
   */
  suspend(): void {
    if (this._suspended || this._disposed) return;
    this._suspended = true;
    if (this._rafId != null) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    this._gestureFlush = null;
    this._flushView();
    if (this.engine.playing) this.engine.pause();
    this.engine.stopAutoRefresh();
  }

  resume(): void {
    if (!this._suspended || this._disposed) return;
    this._suspended = false;
    this._needsRender = true;
    if (this._ctx) this._startLoop();
    if (this._started) {
      this.engine.startAutoRefresh();
      // Frames may have arrived while suspended.
      void this.engine.refresh();
    }
  }

  get suspended(): boolean {
    return this._suspended;
  }

  /**
   * Hold the view on its current frame, as a still image over the GL surface, so the map can be captured with the
   * views around it (sharing). The frame is drawn before this returns its promise. Until the returned release a
   * playing loop, gestures and camera moves wait, and nothing else is drawn.
   */
  async freeze(): Promise<() => void> {
    const ctx = this._ctx;
    if (!ctx?.freeze || this._disposed) return () => undefined;
    this._flushView(); // overlays at the camera the still is drawn with
    this._freezes += 1;
    const unhold = this.engine.hold();
    let held = true;
    const resume = () => {
      if (!held) return;
      held = false;
      this._freezes -= 1;
      unhold();
    };
    try {
      const unfreeze = await ctx.freeze(() => {
        this._needsRender = false; // on the surface too: nothing to redraw after the release unless something changes
        this.scene.render();
      });
      return () => {
        unfreeze();
        resume();
      };
    } catch (err) {
      resume();
      throw err;
    }
  }

  /**
   * Release everything: engine timers and fetches, scene GPU resources
   * (textures, meshes, basemap, warnings) and the renderer. The GL host
   * releases the context itself when it unmounts.
   */
  dispose(): void {
    this._disposed = true;
    if (this._rafId != null) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    this._gestureFlush = null;
    this.engine.destroy();
    this.scene.dispose();
    this._ctx?.renderer.dispose();
    this._ctx = null;
    this._viewListeners.clear();
  }

  get disposed(): boolean {
    return this._disposed;
  }

  /** The engine has started (GL initialised, first timestamps requested). */
  get started(): boolean {
    return this._started;
  }

  // ── Gesture operations (called from the gesture handlers on the JS thread) ──

  panBy(prevX: number, prevY: number, curX: number, curY: number): void {
    this.camera.dragFrom(prevX, prevY, curX, curY);
    this._afterCameraChange();
  }

  zoomAround(focalX: number, focalY: number, dZoom: number): void {
    this.camera.zoomAround(focalX, focalY, dZoom);
    this._afterCameraChange();
  }

  /** One coalesced gesture step (pan + zoom + rotate / tilt about the touch centroid) as a single camera update. */
  applyGesture(step: Parameters<RadarCamera['applyGesture']>[0]): void {
    if (step.dBearingDeg !== 0 || step.dPitchDeg !== 0) this._camAnim = null;
    this.camera.applyGesture(step);
    this._afterCameraChange();
  }

  /**
   * Run `fn` (the gesture controller's flush) once at the start of the next
   * render-loop tick, before the frame is drawn, so any number of touch events
   * per frame make one camera update. Without a running loop (not yet
   * initialised, suspended) it runs now.
   */
  requestGestureFlush(fn: () => void): void {
    if (this._rafId == null || this._disposed) {
      fn();
      return;
    }
    this._gestureFlush = fn;
  }

  private _gestureFlush: (() => void) | null = null;

  private _runGestureFlush(): void {
    const fn = this._gestureFlush;
    if (!fn) return;
    this._gestureFlush = null;
    try {
      fn();
    } catch {
      // The gesture controller guards itself; never break the render loop.
    }
  }

  rotateBy(dBearingDeg: number, dPitchDeg: number): void {
    this.camera.rotateBy(dBearingDeg, dPitchDeg);
    this._afterCameraChange();
  }

  /** Set bearing and/or pitch directly (gestures); pitch is clamped by the camera. */
  setOrientation(opts: { bearing?: number; pitch?: number }): void {
    this._camAnim = null;
    this.camera.jumpTo(opts);
    this._afterCameraChange();
  }

  /** Ease back to north-up and the view mode's default pitch (flat in composite). */
  resetOrientation(): void {
    this._camAnim = {
      fromPitch: this.camera.pitch,
      toPitch: defaultPitch(this.engine.viewMode),
      fromBearing: this.camera.bearing,
      toBearing: 0,
      start: Date.now(),
      dur: 400,
    };
    this._needsRender = true;
  }

  /** Move the camera (center / zoom) without animation. */
  jumpTo(opts: { center?: LngLat; zoom?: number }): void {
    this.camera.jumpTo(opts);
    this._afterCameraChange();
  }

  /**
   * Fit a lng/lat box into the view (e.g. a warning polygon). Before the GL
   * host reports its size the fit is deferred to `initGL`.
   */
  fitBounds(bounds: LngLatBounds, opts: { padding?: Padding; maxZoom?: number } = {}): void {
    const padding = opts.padding ?? 32;
    const maxZoom = opts.maxZoom ?? 10;
    if (!this._ctx) {
      this._pendingFit = { bounds, padding, maxZoom };
      return;
    }
    const { center, zoom } = cameraForBounds(bounds, this.camera.width, this.camera.height, { padding, maxZoom });
    this.jumpTo({ center, zoom });
  }

  private _afterCameraChange(): void {
    this._needsRender = true;
    if (this._loopDeferred()) this._viewportDirty = true;
    else this.engine.onViewportChange();
    this._notifyView();
  }

  /** Whether view notifications wait for the render loop (native, loop running). */
  private _loopDeferred(): boolean {
    return this._overlayLag != null && this._rafId != null;
  }

  /** Publish pending changes now (the loop is stopping or not running). */
  private _flushView(): void {
    const pending = this._overlayLag?.pending ?? false;
    if (this._viewportDirty) {
      this._viewportDirty = false;
      this.engine.onViewportChange();
    }
    this._overlayLag?.clear();
    applySnapshot(this._overlayCamera, snapshot(this.camera));
    if (pending) this._fireView();
  }

  // ── Readout helpers ───────────────────────────────────────────────────

  /** Subscribe to camera / viewport / loaded-data changes (readout re-projection). */
  onViewChange(listener: () => void): () => void {
    this._viewListeners.add(listener);
    return () => this._viewListeners.delete(listener);
  }

  private _notifyView(): void {
    if (this._loopDeferred()) {
      this._overlayLag!.mark();
      return;
    }
    applySnapshot(this._overlayCamera, snapshot(this.camera));
    this._fireView();
  }

  private _fireView(): void {
    for (const l of this._viewListeners) l();
  }

  /** Screen px (CSS) to lng/lat on the ground plane. */
  screenToLngLat(x: number, y: number): LngLat | null {
    return this.camera.unproject(x, y);
  }

  /**
   * lng/lat to screen px on the frame being shown (overlays), or null when
   * off-screen. On native this trails the live camera by the overlay lag.
   */
  lngLatToScreen(lng: number, lat: number): { x: number; y: number } | null {
    return this._overlayLag == null ? this.camera.project(lng, lat) : this._overlayCamera.project(lng, lat);
  }

  /** `lngLatToScreen` for points that may lie outside the viewport (ends of a line); null only behind the camera. */
  lngLatToScreenUnclipped(lng: number, lat: number): { x: number; y: number } | null {
    return (this._overlayLag == null ? this.camera : this._overlayCamera).projectUnclipped(lng, lat);
  }

  /** Raw byte of the active 2D product under a lng/lat for the frame being shown. */
  sampleAt(lng: number, lat: number): ReturnType<RadarScene['sampleAt']> {
    return this.scene.sampleAt(lng, lat);
  }

  /** Data presence of the active 2D product in view (loaded tile bytes only). */
  productCoverage(): ReturnType<RadarScene['productCoverage']> {
    return this.scene.productCoverage();
  }

  /** NWS warning polygons to draw over the radar (empty = none). */
  setWarnings(warnings: readonly WarningPolygon[]): void {
    this.scene.setWarnings(warnings);
  }

  /** The vertical slice to stand on the map in 3D / volume (null = none). */
  setSection(section: WallSection | null): void {
    this.scene.setSection(section);
  }

  /** Select the 2D product (null = reflectivity). */
  setProduct(product: RadarProduct | null): void {
    this.engine.setProduct(product);
    this._needsRender = true;
  }
}

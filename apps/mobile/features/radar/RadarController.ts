/**
 * RadarController — owns the camera, scene, engine and the render loop, and
 * exposes imperative gesture operations. Platform GL hosts call `initGL` with a
 * ready renderer; the controller is otherwise platform-agnostic.
 */
import type * as THREE from 'three';

import type { WarningPolygon } from '../alerts/alerts.utils';
import { basemapUrlTemplate } from './BasemapLayer';
import { RadarCamera } from './RadarCamera';
import { RadarEngine } from './RadarEngine';
import { RadarScene } from './RadarScene';
import type { LngLat } from './mercator';
import type { RadarProduct } from './radarProducts.utils';
import { radarGLTheme } from './radarTheme';
import type { ColorScheme } from '../../shared/theme/theme';
import type { RadarConfig, ViewMode } from './types';

interface CamAnim {
  fromPitch: number;
  toPitch: number;
  fromBearing: number;
  toBearing: number;
  start: number;
  dur: number;
}

export interface GLHostContext {
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  pixelRatio: number;
  endFrame: () => void;
}

export class RadarController {
  readonly camera = new RadarCamera();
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

  constructor(opts: {
    apiBase: string;
    isMobile: boolean;
    config: RadarConfig | null;
    /** Color scheme for the basemap and GL chrome colors (default dark). */
    scheme?: ColorScheme;
    initial?: { center?: LngLat; zoom?: number };
  }) {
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
      basemapTemplate: basemapUrlTemplate(opts.config, this._scheme),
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
  }

  // ── GL lifecycle ─────────────────────────────────────────────────────

  initGL(ctx: GLHostContext): void {
    if (this._disposed) return;
    this._ctx = ctx;
    this.camera.setViewport(ctx.width, ctx.height, ctx.pixelRatio);
    this.scene.init(ctx.renderer);
    this.scene.resize(ctx.width, ctx.height, ctx.pixelRatio);
    this.engine.attachScene(this.scene);
    this._startLoop();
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
      if (this._disposed || !this._ctx) return;
      if (this._camAnim) this._stepCamAnim();
      if (this._needsRender) {
        this._needsRender = false;
        this.scene.render();
        this._ctx.endFrame();
      }
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  /**
   * Switch the radar view mode and tilt the camera to match: 3D/volume modes
   * ease into a pitched perspective (like the original MapLibre `easeTo`),
   * composite returns to a flat top-down view.
   */
  setViewMode(mode: ViewMode): void {
    this.engine.setViewMode(mode);
    const toPitch = mode === 'composite' ? 0 : 50;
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
    this.scene.setBasemapTemplate(basemapUrlTemplate(config, this._scheme));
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
    this.scene.setBasemapTemplate(basemapUrlTemplate(this._config, scheme));
    this._needsRender = true;
  }

  requestRender(): void {
    this._needsRender = true;
  }

  dispose(): void {
    this._disposed = true;
    if (this._rafId != null) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    this.engine.destroy();
    this.scene.dispose();
    this._ctx = null;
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

  rotateBy(dBearingDeg: number, dPitchDeg: number): void {
    this.camera.rotateBy(dBearingDeg, dPitchDeg);
    this._afterCameraChange();
  }

  private _afterCameraChange(): void {
    this._needsRender = true;
    this.engine.onViewportChange();
    this._notifyView();
  }

  // ── Readout helpers ───────────────────────────────────────────────────

  /** Subscribe to camera / viewport / loaded-data changes (readout re-projection). */
  onViewChange(listener: () => void): () => void {
    this._viewListeners.add(listener);
    return () => this._viewListeners.delete(listener);
  }

  private _notifyView(): void {
    for (const l of this._viewListeners) l();
  }

  /** Screen px (CSS) to lng/lat on the ground plane. */
  screenToLngLat(x: number, y: number): LngLat | null {
    return this.camera.unproject(x, y);
  }

  /** lng/lat to screen px, or null when off-screen. */
  lngLatToScreen(lng: number, lat: number): { x: number; y: number } | null {
    return this.camera.project(lng, lat);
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

  /** Select the 2D product (null = reflectivity). */
  setProduct(product: RadarProduct | null): void {
    this.engine.setProduct(product);
    this._needsRender = true;
  }
}

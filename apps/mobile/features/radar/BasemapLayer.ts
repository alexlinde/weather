/**
 * BasemapLayer — raster basemap tiles rendered as textured mercator ground quads
 * beneath the radar meshes. Replaces the MapLibre vector basemap.
 */
import * as THREE from 'three';

import { loadRasterTexture } from './basemapTexture';
import { tileRetryDelayMs } from './basemapTexture.utils';
import type { RadarCamera } from './RadarCamera';
import { MAX_VISIBLE_BASEMAP_TILES, visibleTiles } from './tileSelection';
import type { ColorScheme } from '../../shared/theme/theme';
import type { RadarConfig, TileCoord } from './types';

const MIN_BASE_ZOOM = 2;
const MAX_BASE_ZOOM = 16;
/** Zoom levels up searched for a loaded ancestor to stand in for a missing tile. */
const MAX_FALLBACK_UP = 4;

/** Draw order of a stand-in tile: under the wanted zoom (0) and the radar (>= 1); nearer levels on top. */
function fallbackOrder(dz: number): number {
  return dz > 0 ? -1 - dz : -1;
}

/**
 * Raster basemap per color scheme: MapTiler streets-v2-dark / streets-v2-light
 * (grayscale streets with place labels; no green/yellow/blue land or water
 * fills that would compete with the radar colors). The backend's MapTiler key
 * is required: there is no fallback source.
 *
 * Null (no tiles) until /api/config has loaded, and when it has no key. An
 * earlier Carto fallback, used while the config loaded, flashed its "no API
 * key" tiles on every cold start.
 */
export function basemapUrlTemplate(
  config: RadarConfig | null,
  scheme: ColorScheme = 'dark',
  proxyBase?: string,
): string | null {
  if (!config?.maptiler_api_key) return null;
  const style = scheme === 'dark' ? 'streets-v2-dark' : 'streets-v2-light';
  // Native sends no Origin header, which the origin-restricted MapTiler key
  // rejects: go through the backend tile proxy (backend/basemap.py), which
  // holds the key and sets the Origin. Web keeps direct MapTiler.
  if (proxyBase) return `${proxyBase.replace(/\/+$/, '')}/api/basemap/${style}/{z}/{x}/{y}.png`;
  return `https://api.maptiler.com/maps/${style}/{z}/{x}/{y}.png?key=${config.maptiler_api_key}`;
}

function tileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

function buildGroundQuad(z: number, x: number, y: number): THREE.BufferGeometry {
  const n = 2 ** z;
  const mx0 = x / n;
  const mx1 = (x + 1) / n;
  const my0 = y / n;
  const my1 = (y + 1) / n;
  const positions = new Float32Array([
    mx0, my0, 0,
    mx1, my0, 0,
    mx0, my1, 0,
    mx1, my1, 0,
  ]);
  const uvs = new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  return geo;
}

export class BasemapLayer {
  private _scene: THREE.Scene;
  private _template: string | null;
  // Bumped on every clear; in-flight loads from an older generation are discarded.
  private _generation = 0;
  private _maxTextures: number;
  private _maxVisible: number;
  private _requestRepaint: () => void;

  private _meshes = new Map<string, THREE.Mesh>();
  /**
   * Stand-ins for wanted tiles whose texture has not arrived: loaded tiles of
   * other zoom levels (ancestors when zooming in, children when zooming out),
   * drawn beneath the wanted level so a zoom never shows the bare clear color.
   */
  private _fallback = new Map<string, THREE.Mesh>();
  private _textures = new Map<string, { tex: THREE.Texture; lu: number }>();
  private _loading = new Set<string>();
  /** Failed tiles: consecutive failures and when they may be retried (no refetch every frame). */
  private _failed = new Map<string, { n: number; retryAt: number }>();
  private _visible: TileCoord[] = [];
  private _key = '';
  private _tint = 1;

  constructor(
    scene: THREE.Scene,
    opts: { template: string | null; isMobile: boolean; requestRepaint: () => void; tint?: number },
  ) {
    this._scene = scene;
    this._template = opts.template;
    this._tint = opts.tint ?? 1;
    // 512 px RGBA tiles: 1 MB of GPU memory each.
    this._maxTextures = opts.isMobile ? 48 : 120;
    this._maxVisible = opts.isMobile ? MAX_VISIBLE_BASEMAP_TILES.mobile : MAX_VISIBLE_BASEMAP_TILES.desktop;
    this._requestRepaint = opts.requestRepaint;
  }

  /**
   * Switch tile source (scheme or key change). Every texture, mesh and
   * in-flight load of the old source is disposed / discarded; tiles of the new
   * source load for the current view on the next render.
   */
  setTemplate(template: string | null): void {
    if (template === this._template) return;
    this._template = template;
    this._clearAll();
    this._requestRepaint();
  }

  get template(): string | null {
    return this._template;
  }

  /** Number of live basemap textures (tests / leak checks). */
  get textureCount(): number {
    return this._textures.size;
  }

  /** Color multiplier for every tile (1 = unchanged). */
  setTint(tint: number): void {
    if (tint === this._tint) return;
    this._tint = tint;
    for (const mesh of [...this._meshes.values(), ...this._fallback.values()]) {
      (mesh.material as THREE.MeshBasicMaterial).color.setScalar(tint);
    }
    this._requestRepaint();
  }

  private _computeTiles(cam: RadarCamera): TileCoord[] {
    // Tiles touching the visible ground, nearest first, capped: under a 3D pitch the
    // bounding box reached the old 64-tile cap (and that cap dropped tiles in x order).
    return visibleTiles(cam, MIN_BASE_ZOOM, MAX_BASE_ZOOM, this._maxVisible);
  }

  update(cam: RadarCamera): void {
    const tiles = this._computeTiles(cam);
    const key = tiles.map((t) => `${t.z}/${t.x}/${t.y}`).join(',');
    if (key !== this._key) {
      this._key = key;
      this._visible = tiles;
      this._rebuildMeshes();
    }
    this._assignTextures();
    this._updateFallback();
  }

  /** Keys of the stand-in tiles currently drawn (tests). */
  get fallbackKeys(): string[] {
    return [...this._fallback.keys()];
  }

  private _texKey(z: number, x: number, y: number): string {
    return `${z}/${x}/${y}`;
  }

  private _rebuildMeshes(): void {
    // Remove meshes no longer visible.
    const wanted = new Set(this._visible.map((t) => this._texKey(t.z, t.x, t.y)));
    for (const [k, mesh] of this._meshes) {
      if (!wanted.has(k)) {
        this._removeMesh(mesh);
        this._meshes.delete(k);
      }
    }
    for (const { z, x, y } of this._visible) {
      const k = this._texKey(z, x, y);
      if (this._meshes.has(k)) continue;
      const mesh = this._makeMesh(z, x, y, 0, null); // beneath radar meshes (renderOrder >= 1)
      mesh.visible = false;
      this._meshes.set(k, mesh);
      this._load(z, x, y);
    }
  }

  private _makeMesh(z: number, x: number, y: number, renderOrder: number, tex: THREE.Texture | null): THREE.Mesh {
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      opacity: 1,
    });
    mat.color.setScalar(this._tint);
    mat.map = tex;
    const mesh = new THREE.Mesh(buildGroundQuad(z, x, y), mat);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    this._scene.add(mesh);
    return mesh;
  }

  private _removeMesh(mesh: THREE.Mesh): void {
    this._scene.remove(mesh);
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }

  /**
   * Which loaded tiles stand in for the wanted tiles still loading: the nearest
   * loaded ancestor (up to MAX_FALLBACK_UP levels) plus any loaded children
   * one level down. Wanted tiles draw over them as they arrive.
   */
  private _wantedFallback(): Map<string, { z: number; x: number; y: number; order: number }> {
    const out = new Map<string, { z: number; x: number; y: number; order: number }>();
    for (const { z, x, y } of this._visible) {
      if (this._textures.has(this._texKey(z, x, y))) continue;
      for (let dz = 1; dz <= MAX_FALLBACK_UP && z - dz >= MIN_BASE_ZOOM; dz++) {
        const az = z - dz;
        const ax = x >> dz;
        const ay = y >> dz;
        const k = this._texKey(az, ax, ay);
        if (this._textures.has(k)) {
          out.set(k, { z: az, x: ax, y: ay, order: fallbackOrder(dz) });
          break;
        }
      }
      if (z + 1 > MAX_BASE_ZOOM) continue;
      for (let i = 0; i < 4; i++) {
        const cx = x * 2 + (i & 1);
        const cy = y * 2 + (i >> 1);
        const k = this._texKey(z + 1, cx, cy);
        if (this._textures.has(k)) out.set(k, { z: z + 1, x: cx, y: cy, order: fallbackOrder(0) });
      }
    }
    return out;
  }

  private _updateFallback(): void {
    const wanted = this._wantedFallback();
    for (const [k, mesh] of this._fallback) {
      if (!wanted.has(k)) {
        this._removeMesh(mesh);
        this._fallback.delete(k);
      }
    }
    const now = Date.now();
    for (const [k, t] of wanted) {
      const entry = this._textures.get(k);
      if (!entry) continue;
      entry.lu = now;
      if (this._fallback.has(k)) continue;
      this._fallback.set(k, this._makeMesh(t.z, t.x, t.y, t.order, entry.tex));
    }
  }

  private _assignTextures(): void {
    for (const { z, x, y } of this._visible) {
      const k = this._texKey(z, x, y);
      const mesh = this._meshes.get(k);
      const entry = this._textures.get(k);
      if (mesh && entry) {
        entry.lu = Date.now();
        const mat = mesh.material as THREE.MeshBasicMaterial;
        if (mat.map !== entry.tex) {
          mat.map = entry.tex;
          mat.needsUpdate = true;
        }
        mesh.visible = true;
      } else if (mesh && !entry) {
        this._load(z, x, y);
      }
    }
  }

  private async _load(z: number, x: number, y: number): Promise<void> {
    if (!this._template) return; // source not known yet (config loading)
    const template = this._template;
    const k = this._texKey(z, x, y);
    if (this._textures.has(k) || this._loading.has(k)) return;
    const failed = this._failed.get(k);
    if (failed && Date.now() < failed.retryAt) return;
    this._loading.add(k);
    const gen = this._generation;
    const tex = await loadRasterTexture(tileUrl(template, z, x, y));
    if (gen !== this._generation) {
      // Template changed (or layer disposed) while loading: drop the stale tile.
      tex?.dispose();
      return;
    }
    this._loading.delete(k);
    if (!tex) {
      const n = (this._failed.get(k)?.n ?? 0) + 1;
      this._failed.set(k, { n, retryAt: Date.now() + tileRetryDelayMs(n) });
      return;
    }
    this._failed.delete(k);
    // The view moved on while it loaded (fast zoom / pan): don't cache it.
    if (!this._meshes.has(k)) {
      tex.dispose();
      return;
    }
    this._textures.set(k, { tex, lu: Date.now() });
    this._evict();
    this._requestRepaint();
  }

  private _evict(): void {
    if (this._textures.size <= this._maxTextures) return;
    const arr = [...this._textures.entries()].sort((a, b) => a[1].lu - b[1].lu);
    const visibleKeys = new Set(this._visible.map((t) => this._texKey(t.z, t.x, t.y)));
    for (const k of this._fallback.keys()) visibleKeys.add(k);
    for (const [k, e] of arr) {
      if (this._textures.size <= this._maxTextures) break;
      if (visibleKeys.has(k)) continue;
      e.tex.dispose();
      this._textures.delete(k);
    }
  }

  private _clearAll(): void {
    for (const mesh of [...this._meshes.values(), ...this._fallback.values()]) this._removeMesh(mesh);
    this._meshes.clear();
    this._fallback.clear();
    for (const [, e] of this._textures) e.tex.dispose();
    this._textures.clear();
    this._loading.clear();
    this._failed.clear();
    this._generation++;
    this._key = '';
    this._visible = [];
  }

  dispose(): void {
    this._clearAll();
  }
}

/**
 * RadarScene — three.js renderer/scene for the atlas radar tiles.
 *
 * Ported from frontend/radar-layer.js. The MapLibre CustomLayerInterface is
 * replaced by a self-contained RadarCamera (projection matrix) + a host-driven
 * render loop, and browser-only texture decode is replaced by the raw-byte
 * atlas/motion endpoints uploaded straight into DataTextures.
 *
 * Modes:
 *   'composite' — single-band 256×256 composite tiles (server-side fmax over
 *                 all 33 MRMS levels), motion-advected between frames
 *   '3d'        — 20 stacked planes per tile, one per level altitude
 *   'volume'    — ray-marched volumetric rendering through the atlas cube
 *
 * Composite mode loads /composite-raw tiles; 3D/volume load the 8-band
 * /levels-raw tiles, only while one of those modes is active.
 *
 * Composite mode also loads a per-frame low-res full-CONUS overview
 * (/overview-raw). Any tile whose composite texture for the current frame isn't
 * loaded yet renders from the overview instead, and a background mesh renders
 * the overview everywhere outside the visible tile set, so panning/zooming
 * never shows empty areas. Each screen area is drawn by exactly one mesh
 * (tile *or* overview), so nothing is alpha-blended twice.
 */
import * as THREE from 'three';

import type { WarningPolygon } from '../alerts/alerts.utils';
import { BasemapLayer } from './BasemapLayer';
import { createColorRampData } from './colors';
import { radarGLTheme, type RadarGLTheme } from './radarTheme';
import {
  ATLAS_WIDTH,
  BAND_BYTES,
  COMPOSITE_HEIGHT,
  loadAtlasTexels,
  loadMotionTexels,
  loadOverviewTexels,
  loadProductTexels,
} from './decode';
import { lngLatToMercator, metersToMercatorAlt } from './mercator';
import { SectionWall, type WallSection } from './SectionWall';
import { WarningsLayer } from './WarningsLayer';
import {
  frameKey,
  LEVEL_HEIGHTS_M,
  levelHeightFractions,
  lonLatToTileFraction,
  MAX_ATLAS_BYTES,
  MAX_ATLAS_TEXTURES,
  NUM_BANDS,
  MAX_COMPOSITE_TEXTURES,
  overviewFactor,
  overviewPixel,
  productFrameRef,
  tilePixel,
  tileCacheTarget,
  tileSetMercatorRect,
  tileKindForMode,
  type FrameRef,
  type OverviewBounds,
  type TileKind,
} from './radar.utils';
import type { RadarCamera } from './RadarCamera';
import { buildProductLut, isCategorical, REFLECTIVITY, type ProductId, type RadarProduct } from './radarProducts.utils';
import { RADAR_FRAG, RADAR_VERT, VOLUME_FRAG, VOLUME_VERT } from './shaders';
import type { TileCoord, TimestampEntry, ViewMode } from './types';
import { RequestLimiter } from './requestLimiter';
import { lodTiles, MAX_VISIBLE_RADAR_TILES, tileRect, visibleTiles } from './tileSelection';
import { nearestEchoInRaster, type NearestEcho } from './radarQuiet.utils';

const RADAR_TILE_MIN_ZOOM = 3;
const RADAR_TILE_MAX_ZOOM = 8;
/** Composite tiles kept while 3D / volume renders from the atlas cache (64 KB each: 4 MB). */
const COMPOSITE_KEEP_IN_ATLAS_MODE = 64;
/** Concurrent radar tile fetches (atlas tiles are up to 1.25 MB). */
const MAX_TILE_REQUESTS = { mobile: 6, desktop: 12 } as const;
/** Concurrent overview fetches, the newest frame's aside. */
const MAX_OVERVIEW_REQUESTS = 3;
/** The loop's other overviews start this long after the newest one's at the latest, whatever the tiles do. */
export const OVERVIEW_REST_MAX_WAIT_MS = 10_000;

/**
 * Textures a cache has disposed. A material still pointing at one would make
 * three.js silently re-upload it on the next draw (GPU memory the LRU no
 * longer counts), so materials drop such references (`RadarScene._updateMaterials`).
 */
const _disposedTextures = new WeakSet<THREE.Texture>();

export function isDisposedTexture(t: THREE.Texture | null | undefined): boolean {
  return !!t && _disposedTextures.has(t);
}

function disposeTexture(t: THREE.Texture): void {
  _disposedTextures.add(t);
  t.dispose();
}

interface SceneOptions {
  camera: RadarCamera;
  apiBase: string;
  isMobile: boolean;
  basemapTemplate: string | null;
  requestRepaint: () => void;
  /** Called when tile/overview data finishes loading (readout re-sample). */
  onDataLoaded?: () => void;
}

/** Bands (levels) an atlas texture holds: up to the tile's highest echo, 0 for the placeholder of a tile without any. */
function bandsOf(tex: THREE.DataTexture): number {
  const data = tex.image.data as ArrayLike<number> | null;
  return Math.floor((data?.length ?? 0) / BAND_BYTES);
}

/**
 * Bands stacked in one column, or side by side in two (lower half, upper half) when one would be taller than the GPU
 * takes: 20 bands are 5120 rows, and some stop at 4096 (the tile would stay blank).
 */
export function atlasLayout(data: Uint8Array<ArrayBuffer>, maxTextureSize: number): { data: Uint8Array<ArrayBuffer>; width: number; height: number } {
  const rows = data.length / ATLAS_WIDTH;
  if (rows <= maxTextureSize) return { data, width: ATLAS_WIDTH, height: rows };
  const height = Math.ceil(data.length / BAND_BYTES / 2) * (BAND_BYTES / ATLAS_WIDTH);
  const out = new Uint8Array(height * ATLAS_WIDTH * 2);
  for (let r = 0; r < rows; r++) {
    const col = r >= height ? 1 : 0;
    out.set(data.subarray(r * ATLAS_WIDTH, (r + 1) * ATLAS_WIDTH), ((r - col * height) * 2 + col) * ATLAS_WIDTH);
  }
  return { data: out, width: ATLAS_WIDTH * 2, height };
}

/** Row `r` of the bands (0 = first row of the lowest one) in either layout. */
export function atlasRow({ data, width, height }: { data: Uint8Array; width: number; height: number }, r: number): Uint8Array {
  const col = r >= height ? 1 : 0;
  const at = (r - col * height) * width + col * ATLAS_WIDTH;
  return data.subarray(at, at + ATLAS_WIDTH);
}

function now(): number {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now()
    : Date.now();
}

function buildTileGeometry(z: number, x: number, y: number, mz: number): THREE.BufferGeometry {
  const n = 2 ** z;
  const mx0 = x / n;
  const mx1 = (x + 1) / n;
  const my0 = y / n;
  const my1 = (y + 1) / n;
  const positions = new Float32Array([
    mx0, my0, mz,
    mx1, my0, mz,
    mx0, my1, mz,
    mx1, my1, mz,
  ]);
  const uvs = new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  return geo;
}

// ── Tile texture cache ───────────────────────────────────────────────────────

interface TileEntry {
  t: THREE.DataTexture;
  lu: number;
  z: number;
}

const _dataMemo = new WeakMap<object, boolean>();

/** True if any element is non-zero (memoised per array object). */
function arrayHasData(data: ArrayLike<number>): boolean {
  const hit = _dataMemo.get(data as object);
  if (hit !== undefined) return hit;
  let any = false;
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== 0) {
      any = true;
      break;
    }
  }
  _dataMemo.set(data as object, any);
  return any;
}

/** Codes must not blend into other codes: nearest texel for a categorical product, else linear. */
function dataFilter(categorical: boolean): THREE.MagnificationTextureFilter {
  return categorical ? THREE.NearestFilter : THREE.LinearFilter;
}

export class TileTextureCache {
  private _textures = new Map<string, TileEntry>();
  private _loading = new Map<string, Promise<THREE.DataTexture | null>>();
  private _aborts = new Map<string, { ctrl: AbortController; z: number; x: number; y: number }>();
  /** Keys never evicted (the frames on screen for the visible tiles). */
  private _pinned = new Set<string>();
  private _bytes = 0;
  /** 2D product the composite-kind cache holds (atlas: always reflectivity). */
  private _product: ProductId = REFLECTIVITY;
  private _filter: THREE.MagnificationTextureFilter = THREE.LinearFilter;

  constructor(
    private _opts: {
      kind: TileKind;
      apiBase: string;
      onLoad: () => void;
      maxTextures: number;
      /** Limit on `bytes` as well (atlas tiles differ in size). */
      maxBytes?: number;
      limiter: RequestLimiter;
      /** Whether a tile is still wanted when its bytes arrive (else it is dropped, not cached). */
      wanted?: (z: number, x: number, y: number) => boolean;
      /** Tallest / widest texture the GPU takes (atlas tiles that exceed it get two columns). */
      maxTextureSize?: () => number;
    },
  ) {}

  /** Bytes of texel data held (GPU texture memory; the same again in JS for `image.data`). */
  get bytes(): number {
    return this._bytes;
  }

  get size(): number {
    return this._textures.size;
  }

  get maxTextures(): number {
    return this._opts.maxTextures;
  }

  /** Frames of `tilesPerFrame` tiles the caps hold, at the average size of the tiles loaded so far (none yet: the largest). */
  framesThatFit(tilesPerFrame: number): number {
    const n = Math.max(1, tilesPerFrame);
    const byCount = Math.floor(this._opts.maxTextures / n);
    if (this._opts.maxBytes == null) return byCount;
    const size = this._textures.size;
    const avg = size > 0 ? Math.max(1, this._bytes / size) : NUM_BANDS * BAND_BYTES;
    return Math.min(byCount, Math.floor(this._opts.maxBytes / (avg * n)));
  }

  /** Keys for frames × tiles that must not be evicted. */
  pinKeys(frames: readonly (FrameRef | undefined)[], tiles: readonly TileCoord[]): void {
    const next = new Set<string>();
    for (const f of frames) {
      if (!f?.timestamp) continue;
      for (const t of tiles) {
        const k = this._key(f, t.z, t.x, t.y);
        if (k) next.add(k);
      }
    }
    this._pinned = next;
  }

  unpinAll(): void {
    this._pinned = new Set();
  }

  /** Abort in-flight / queued fetches of tiles no longer wanted. */
  abortUnwanted(wanted: (z: number, x: number, y: number) => boolean): void {
    for (const [k, a] of this._aborts) {
      if (!wanted(a.z, a.x, a.y)) {
        a.ctrl.abort();
        this._aborts.delete(k);
      }
    }
  }

  get product(): ProductId {
    return this._product;
  }

  /** Switch the product this cache holds; drops the previous product's tiles. `categorical`: its bytes are codes. */
  setProduct(product: ProductId, categorical = false): void {
    if (this._opts.kind !== 'composite' || product === this._product) return;
    this._product = product;
    this._filter = dataFilter(categorical);
    this.clear();
  }

  /** The frame ref to fetch this cache's tiles with; null when the frame has none (no such product, no levels). */
  private _ref(frame: FrameRef): FrameRef | null {
    if (this._opts.kind === 'atlas' && frame.has_volume === false) return null;
    return productFrameRef(frame, this._product);
  }

  /** Whether the frame carries this cache's product (atlas: its levels). */
  available(frame: FrameRef): boolean {
    return this._ref(frame) != null;
  }

  /**
   * Keyed by product + timestamp + rev (the product's rev for non-reflectivity)
   * so a rebuilt frame or re-fetched product is re-fetched. Null when the frame
   * doesn't carry the product.
   */
  private _key(frame: FrameRef, z: number, x: number, y: number): string | null {
    const ref = this._ref(frame);
    return ref ? `${this._product}|${frameKey(ref)}/${z}/${x}/${y}` : null;
  }

  setMaxTextures(n: number): void {
    this._opts.maxTextures = n;
    this._evict();
  }

  has(frame: FrameRef, z: number, x: number, y: number): boolean {
    const k = this._key(frame, z, x, y);
    return k != null && this._textures.has(k);
  }

  get(frame: FrameRef, z: number, x: number, y: number): THREE.DataTexture | null {
    const k = this._key(frame, z, x, y);
    const e = k != null ? this._textures.get(k) : undefined;
    if (e) {
      e.lu = now();
      return e.t;
    }
    return null;
  }

  /**
   * Raw byte under a fractional tile position (the strongest of the levels in an
   * atlas tile), or null if the tile isn't loaded. Does not touch LRU order.
   */
  sampleAt(frame: FrameRef, z: number, x: number, y: number, fx: number, fy: number): number | null {
    const k = this._key(frame, z, x, y);
    const e = k != null ? this._textures.get(k) : undefined;
    const img = e?.t.image as { data?: Uint8Array; width?: number; height?: number } | undefined;
    if (!img?.data || !img.width) return null;
    const bands = this._opts.kind === 'atlas' && e ? bandsOf(e.t) : 0;
    if (bands > 0) {
      const { px, py } = tilePixel(fx, fy, ATLAS_WIDTH);
      const atlas = { data: img.data, width: img.width, height: img.height ?? 0 };
      let best = 0;
      for (let b = 0; b < bands; b++) best = Math.max(best, atlasRow(atlas, b * ATLAS_WIDTH + py)[px] ?? 0);
      return best;
    }
    const { px, py } = tilePixel(fx, fy, img.width);
    const v = img.data[py * img.width + px];
    return v === undefined ? null : v;
  }

  /**
   * Whether a loaded tile has any non-zero byte (null when not loaded). The scan
   * is memoised per texel array, so repeated calls are O(1).
   */
  tileHasData(frame: FrameRef, z: number, x: number, y: number): boolean | null {
    const k = this._key(frame, z, x, y);
    const e = k != null ? this._textures.get(k) : undefined;
    const data = (e?.t.image as { data?: ArrayLike<number> } | undefined)?.data;
    if (!data) return null;
    return arrayHasData(data);
  }

  async load(frame: FrameRef, z: number, x: number, y: number): Promise<THREE.DataTexture | null> {
    const ref = this._ref(frame);
    const k = this._key(frame, z, x, y);
    // Frame without this product: nothing to fetch (no 404s).
    if (!ref || k == null) return null;
    const existing = this._textures.get(k);
    if (existing) return existing.t;
    const inflight = this._loading.get(k);
    if (inflight) return inflight;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) this._aborts.set(k, { ctrl, z, x, y });
    const p = this._doLoad(k, ref, z, x, y, ctrl?.signal);
    this._loading.set(k, p);
    try {
      return await p;
    } finally {
      this._loading.delete(k);
      if (this._aborts.get(k)?.ctrl === ctrl) this._aborts.delete(k);
    }
  }

  private async _doLoad(
    k: string,
    frame: FrameRef,
    z: number,
    x: number,
    y: number,
    signal?: AbortSignal,
  ): Promise<THREE.DataTexture | null> {
    const composite = this._opts.kind === 'composite';
    const product = this._product;
    const data = await this._opts.limiter.run(
      (sig) =>
        composite
          ? loadProductTexels(this._opts.apiBase, product, frame, z, x, y, sig)
          : loadAtlasTexels(this._opts.apiBase, frame, z, x, y, sig),
      signal,
    );
    // Dropped if the product changed while this tile was in flight, or the view moved on.
    if (!data || product !== this._product || signal?.aborted) return null;
    if (this._opts.wanted && !this._opts.wanted(z, x, y)) return null;
    // R8 single-channel (WebGL2): 64 KB per composite tile, 64 KB per band of an atlas tile. A tile
    // without echo is a single texel.
    const empty = data.length === 1;
    const layout = empty
      ? { data, width: 1, height: 1 }
      : composite
        ? { data, width: ATLAS_WIDTH, height: COMPOSITE_HEIGHT }
        : atlasLayout(data, this._opts.maxTextureSize?.() ?? Infinity);
    const tex = new THREE.DataTexture(layout.data, layout.width, layout.height, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = this._filter;
    tex.minFilter = this._filter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    // The bytes from /levels-raw and /composite-raw are row-major north-first, and
    // the shader's sampleBand already inverts via (1.0 - uv.y), so the DataTexture must NOT be
    // flipped — flipY=true here mirrors each tile north↔south (radar offset bug).
    tex.flipY = false;
    tex.needsUpdate = true;
    this._textures.set(k, { t: tex, lu: now(), z });
    this._bytes += layout.data.byteLength;
    this._evict();
    this._opts.onLoad();
    return tex;
  }

  private _drop(k: string, e: TileEntry): void {
    const data = (e.t.image as { data?: { byteLength?: number } } | undefined)?.data;
    this._bytes -= data?.byteLength ?? 0;
    disposeTexture(e.t);
    this._textures.delete(k);
  }

  private _over(): boolean {
    return this._textures.size > this._opts.maxTextures || this._bytes > (this._opts.maxBytes ?? Infinity);
  }

  /** LRU eviction down to the caps, never touching pinned keys (pinned alone may exceed it: bounded by the visible-tile cap). */
  private _evict(): void {
    if (!this._over()) return;
    const arr = [...this._textures.entries()].sort((a, b) => a[1].lu - b[1].lu);
    for (const [k, e] of arr) {
      if (!this._over()) break;
      if (this._pinned.has(k)) continue;
      this._drop(k, e);
    }
  }

  evictByZ(keepZs: Set<number>): void {
    for (const [k, e] of this._textures) {
      if (!keepZs.has(e.z)) this._drop(k, e);
    }
    this.abortUnwanted((z) => keepZs.has(z));
  }

  clear(): void {
    for (const [, a] of this._aborts) a.ctrl.abort();
    this._aborts.clear();
    for (const [, e] of this._textures) disposeTexture(e.t);
    this._textures.clear();
    this._bytes = 0;
  }
}

// ── Motion texture cache ─────────────────────────────────────────────────────

class MotionTextureCache {
  private _textures = new Map<string, { t: THREE.DataTexture; lu: number }>();
  private _loading = new Map<string, Promise<THREE.DataTexture | null>>();

  constructor(
    private _opts: { apiBase: string; onLoad: () => void; maxTextures: number },
  ) {}

  /** Keyed by timestamp + motion_rev so a recomputed motion field is re-fetched. */
  private _key(frame: FrameRef): string {
    return `${frame.timestamp}@${frame.motion_rev ?? 0}`;
  }

  has(frame: FrameRef): boolean {
    return this._textures.has(this._key(frame));
  }

  get(frame: FrameRef): THREE.DataTexture | null {
    const e = this._textures.get(this._key(frame));
    if (e) {
      e.lu = now();
      return e.t;
    }
    return null;
  }

  async load(frame: FrameRef): Promise<THREE.DataTexture | null> {
    const k = this._key(frame);
    const existing = this._textures.get(k);
    if (existing) return existing.t;
    const inflight = this._loading.get(k);
    if (inflight) return inflight;
    const p = this._doLoad(k, frame);
    this._loading.set(k, p);
    try {
      return await p;
    } finally {
      this._loading.delete(k);
    }
  }

  private async _doLoad(k: string, frame: FrameRef): Promise<THREE.DataTexture | null> {
    const m = await loadMotionTexels(this._opts.apiBase, frame);
    if (!m) return null;
    // RGB → RGBA (three DataTexture RGBFormat is removed in WebGL2); pad alpha.
    const rgba = new Uint8Array(m.width * m.height * 4);
    for (let i = 0, j = 0; i < m.width * m.height; i++, j += 3) {
      const o = i * 4;
      rgba[o] = m.data[j];
      rgba[o + 1] = m.data[j + 1];
      rgba[o + 2] = m.data[j + 2];
      rgba[o + 3] = 255;
    }
    const tex = new THREE.DataTexture(rgba, m.width, m.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.flipY = true;
    tex.needsUpdate = true;
    this._textures.set(k, { t: tex, lu: now() });
    this._evict();
    this._opts.onLoad();
    return tex;
  }

  private _evict(): void {
    if (this._textures.size <= this._opts.maxTextures) return;
    const arr = [...this._textures.entries()].sort((a, b) => a[1].lu - b[1].lu);
    for (const [k, e] of arr.slice(0, arr.length - this._opts.maxTextures)) {
      disposeTexture(e.t);
      this._textures.delete(k);
    }
  }

  clear(): void {
    for (const [, e] of this._textures) disposeTexture(e.t);
    this._textures.clear();
  }
}

// ── Overview texture cache ───────────────────────────────────────────────────

interface OverviewEntry {
  t: THREE.DataTexture;
  bounds: THREE.Vector4; // west, south, east, north (outer edges, degrees)
  lu: number;
}

/** `now`: outside the limiter; `front`: the next free slot; `queue`: in turn. */
type OverviewPriority = 'now' | 'front' | 'queue';

interface OverviewLoad {
  promise: Promise<OverviewEntry | null>;
  ctrl: AbortController;
}

/** One low-res overview texture per frame; disposed when its frame leaves the loop. */
class OverviewTextureCache {
  private _textures = new Map<string, OverviewEntry>();
  /** Queued and in-flight loads. */
  private _loading = new Map<string, OverviewLoad>();
  private _product: ProductId = REFLECTIVITY;
  private _filter: THREE.MagnificationTextureFilter = THREE.LinearFilter;
  private _limiter = new RequestLimiter(MAX_OVERVIEW_REQUESTS);

  constructor(
    private _opts: { apiBase: string; factor: number; onLoad: () => void; maxTextures: number },
  ) {}

  /** Abort queued and in-flight loads (all, or those `drop` selects); they can be requested again at once. */
  abortLoads(drop: (key: string) => boolean = () => true): void {
    for (const [k, l] of this._loading) {
      if (!drop(k)) continue;
      this._loading.delete(k);
      l.ctrl.abort();
    }
  }

  /** Switch product; drops the previous product's overviews. `categorical`: its bytes are codes. */
  setProduct(product: ProductId, categorical = false): void {
    if (product === this._product) return;
    this._product = product;
    this._filter = dataFilter(categorical);
    this.clear();
  }

  /** Product + frame (product rev) key, or null when the frame lacks the product. */
  key(frame: FrameRef): string | null {
    const ref = productFrameRef(frame, this._product);
    return ref ? `${this._product}|${frameKey(ref)}` : null;
  }

  get(frame: FrameRef): OverviewEntry | null {
    const k = this.key(frame);
    const e = k != null ? this._textures.get(k) : undefined;
    if (e) e.lu = now();
    return e ?? null;
  }

  /** The loaded overview raster of a frame (raw bytes, size, outer edges), or null. */
  raster(frame: FrameRef): { key: string; data: ArrayLike<number>; width: number; height: number; bounds: OverviewBounds } | null {
    const k = this.key(frame);
    const e = k != null ? this._textures.get(k) : undefined;
    const img = e?.t.image as { data?: ArrayLike<number>; width?: number; height?: number } | undefined;
    if (k == null || !e || !img?.data || !img.width || !img.height) return null;
    const b = e.bounds;
    return { key: k, data: img.data, width: img.width, height: img.height, bounds: { west: b.x, south: b.y, east: b.z, north: b.w } };
  }

  /** Raw overview byte at a lon/lat, or null if not loaded / outside the raster. */
  sampleAt(frame: FrameRef, lon: number, lat: number): number | null {
    const k = this.key(frame);
    const e = k != null ? this._textures.get(k) : undefined;
    const img = e?.t.image as { data?: ArrayLike<number>; width?: number; height?: number } | undefined;
    if (!e || !img?.data || !img.width || !img.height) return null;
    const p = overviewPixel(
      lon,
      lat,
      { west: e.bounds.x, south: e.bounds.y, east: e.bounds.z, north: e.bounds.w },
      img.width,
      img.height,
    );
    if (!p) return null;
    const v = img.data[p.py * img.width + p.px];
    return v === undefined ? null : v;
  }

  async load(frame: FrameRef, priority: OverviewPriority = 'queue'): Promise<OverviewEntry | null> {
    const ref = productFrameRef(frame, this._product);
    const k = this.key(frame);
    if (!ref || k == null) return null;
    const existing = this._textures.get(k);
    if (existing) return existing;
    const inflight = this._loading.get(k);
    if (inflight) {
      if (priority !== 'queue') this._limiter.prioritize(inflight.ctrl.signal);
      return inflight.promise;
    }
    const ctrl = new AbortController();
    const load: OverviewLoad = { ctrl, promise: this._doLoad(k, ref, ctrl.signal, priority) };
    this._loading.set(k, load);
    try {
      return await load.promise;
    } finally {
      // Not if it was aborted and requested again meanwhile.
      if (this._loading.get(k) === load) this._loading.delete(k);
    }
  }

  private async _doLoad(
    k: string,
    frame: FrameRef,
    signal: AbortSignal,
    priority: OverviewPriority,
  ): Promise<OverviewEntry | null> {
    const product = this._product;
    const fetchTexels = () => loadOverviewTexels(this._opts.apiBase, frame, this._opts.factor, product, signal);
    const o = await (priority === 'now' ? fetchTexels() : this._limiter.run(fetchTexels, signal, priority === 'front'));
    // Aborted: product switch, frame out of the loop, disposed.
    if (!o || signal.aborted) return null;
    const tex = new THREE.DataTexture(o.data, o.width, o.height, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = this._filter;
    tex.minFilter = this._filter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.flipY = false; // row 0 = north, sampled with t.y = (north - lat) / (north - south)
    tex.needsUpdate = true;
    const b = o.bounds;
    const entry = { t: tex, bounds: new THREE.Vector4(b.west, b.south, b.east, b.north), lu: now() };
    this._textures.set(k, entry);
    this._evict();
    this._opts.onLoad();
    return entry;
  }

  setMaxTextures(n: number): void {
    this._opts.maxTextures = n;
    this._evict();
  }

  /** Dispose overviews of frames no longer in the loop (or superseded revs), and abort their loads. */
  retain(frames: readonly FrameRef[]): void {
    const keys = new Set<string>();
    for (const f of frames) {
      const k = this.key(f);
      if (k != null) keys.add(k);
    }
    this.abortLoads((k) => !keys.has(k));
    for (const [k, e] of this._textures) {
      if (!keys.has(k)) {
        disposeTexture(e.t);
        this._textures.delete(k);
      }
    }
  }

  private _evict(): void {
    if (this._textures.size <= this._opts.maxTextures) return;
    const arr = [...this._textures.entries()].sort((a, b) => a[1].lu - b[1].lu);
    for (const [k, e] of arr.slice(0, arr.length - this._opts.maxTextures)) {
      disposeTexture(e.t);
      this._textures.delete(k);
    }
  }

  clear(): void {
    this.abortLoads();
    for (const [, e] of this._textures) disposeTexture(e.t);
    this._textures.clear();
  }
}

// Geographic extent of the background overview mesh (a bit beyond the MRMS grid).
const OVERVIEW_MESH_BOUNDS = { west: -131, south: 19, east: -59, north: 56 };
/** The same as a mercator rect: 3D asks for no tiles outside it. */
const RADAR_AREA = (() => {
  const nw = lngLatToMercator(OVERVIEW_MESH_BOUNDS.west, OVERVIEW_MESH_BOUNDS.north);
  const se = lngLatToMercator(OVERVIEW_MESH_BOUNDS.east, OVERVIEW_MESH_BOUNDS.south);
  return { x0: nw.x, y0: nw.y, x1: se.x, y1: se.y };
})();

// ── Radar scene ──────────────────────────────────────────────────────────────

/** The volume shader's lookup from a cell of the finest zoom `z` to the tile covering it (`u_pages`). */
export function buildPageTable(
  tiles: readonly TileCoord[],
  z: number,
  minX: number,
  minY: number,
  numX: number,
  numY: number,
): THREE.DataTexture {
  const data = new Uint8Array(numX * numY * 4);
  tiles.forEach((t, col) => {
    const up = z - t.z;
    const size = 2 ** up;
    for (let y = t.y * size - minY; y < (t.y + 1) * size - minY; y++) {
      for (let x = t.x * size - minX; x < (t.x + 1) * size - minX; x++) {
        data.set([col, up, 255, 255], (y * numX + x) * 4);
      }
    }
  });
  const tex = new THREE.DataTexture(data, numX, numY, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

export class RadarScene {
  private _cam: RadarCamera;
  private _apiBase: string;
  private _isMobile: boolean;
  private _requestRepaint: () => void;

  private _maxMotionTextures: number;
  /** Rows kept per level in the packed volume texture (phones: every other row). */
  private _volumeBandRows: number;

  private _mode: ViewMode = 'composite';
  private _opacity = 0.8;
  private _vertExag = 1.0;
  private _dbzMin = -30.0;
  private _dbzMax = 100.0;
  /** Active 2D product (composite mode); null = reflectivity (legacy dBZ path). */
  private _product: RadarProduct | null = null;
  private _productLutTex: THREE.DataTexture | null = null;

  private _frameA = 0;
  private _frameB = 0;
  private _timeMix = 0;
  private _timestamps: TimestampEntry[] = [];

  private _tileLoadGen = 0;

  /** Single-band composite tiles (composite mode). */
  private _compositeCache: TileTextureCache;
  /** Multi-level atlas tiles (3D / volume modes only). */
  private _atlasCache: TileTextureCache;
  /** Low-res full-CONUS overview per frame (composite mode only). */
  private _overviewCache: OverviewTextureCache;
  /** Full-CONUS background mesh drawing the overview outside the tile set. */
  private _overviewMesh: THREE.Mesh | null = null;
  /** Frames whose overviews were requested (or are held in `_overviewRest`); '' = none. */
  private _overviewPrefetchKey = '';
  /** The loop's other overviews, held back until the on-screen tiles have settled. */
  private _overviewRest: {
    frames: TimestampEntry[];
    /** `ensureTextures` calls in progress since. */
    waiting: number;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private _disposed = false;
  private _motionCache: MotionTextureCache;
  private _motionBounds = new THREE.Vector4(-130, 20, -60, 55);
  private _maxDispDeg = 0.5;

  private _visibleTiles: TileCoord[] = [];
  private _pendingTiles: TileCoord[] | null = null;
  private _pendingTilesTimer: ReturnType<typeof setTimeout> | null = null;

  private _renderer: THREE.WebGLRenderer | null = null;
  private _scene: THREE.Scene | null = null;
  private _camera: THREE.Camera | null = null;
  private _colorRampTex: THREE.DataTexture | null = null;
  private _tileMeshes = new Map<string, THREE.Mesh>();
  private _staleMeshes: THREE.Mesh[] = [];
  private _stalePurgeTimer: ReturnType<typeof setTimeout> | null = null;
  private _dummyTex: THREE.DataTexture | null = null;
  private _currentMatrix: Float32Array | null = null;
  private _camPosVec = new THREE.Vector3();

  private _basemap: BasemapLayer | null = null;
  /** NWS warning polygons, above the radar. */
  private _warnings: WarningsLayer | null = null;
  private _pendingWarnings: readonly WarningPolygon[] = [];
  /** The vertical slice standing on the map (3D / volume). */
  private _wall: SectionWall | null = null;
  private _pendingSection: WallSection | null = null;

  // Volume resources
  private _volAtlasDataA: Uint8Array<ArrayBuffer> | null = null;
  private _volAtlasDataB: Uint8Array<ArrayBuffer> | null = null;
  private _volAtlasA: THREE.DataTexture | null = null;
  private _volAtlasB: THREE.DataTexture | null = null;
  /** Which tile covers each cell (`buildPageTable`). */
  private _volPages: THREE.DataTexture | null = null;
  private _volLastKeyA = '';
  private _volLastKeyB = '';

  constructor(opts: SceneOptions) {
    this._cam = opts.camera;
    this._apiBase = opts.apiBase;
    this._isMobile = opts.isMobile;
    this._requestRepaint = opts.requestRepaint;
    this._onDataLoaded = opts.onDataLoaded;

    this._maxMotionTextures = this._isMobile ? 20 : 40;
    this._volumeBandRows = this._isMobile ? 128 : 256;

    const onTileLoad = () => {
      this._tileLoadGen++;
      this._checkPendingReady();
      this._requestRepaint();
      this._onDataLoaded?.();
    };
    const limiter = new RequestLimiter(this._isMobile ? MAX_TILE_REQUESTS.mobile : MAX_TILE_REQUESTS.desktop);
    const wanted = (z: number, x: number, y: number) => this._tileWanted(z, x, y);
    this._compositeCache = new TileTextureCache({
      kind: 'composite',
      apiBase: this._apiBase,
      onLoad: onTileLoad,
      maxTextures: this._isMobile ? MAX_COMPOSITE_TEXTURES.mobile : MAX_COMPOSITE_TEXTURES.desktop,
      limiter,
      wanted,
    });
    this._atlasCache = new TileTextureCache({
      kind: 'atlas',
      apiBase: this._apiBase,
      onLoad: onTileLoad,
      maxTextures: this._isMobile ? MAX_ATLAS_TEXTURES.mobile : MAX_ATLAS_TEXTURES.desktop,
      maxBytes: this._isMobile ? MAX_ATLAS_BYTES.mobile : MAX_ATLAS_BYTES.desktop,
      maxTextureSize: () => this._renderer?.capabilities.maxTextureSize ?? 4096,
      limiter,
      wanted,
    });
    this._overviewCache = new OverviewTextureCache({
      apiBase: this._apiBase,
      factor: overviewFactor(this._isMobile),
      onLoad: () => {
        // A pending zoom/pan can be applied now that the overview covers it.
        if (this._pendingTiles && this._hasOverview()) this._applyPendingTiles();
        this._requestRepaint();
        this._onDataLoaded?.();
      },
      maxTextures: 32,
    });
    this._motionCache = new MotionTextureCache({
      apiBase: this._apiBase,
      onLoad: () => this._requestRepaint(),
      maxTextures: this._maxMotionTextures,
    });

    this._basemapTemplate = opts.basemapTemplate;
  }

  private _basemapTemplate: string | null;
  private _onDataLoaded?: () => void;

  /**
   * Raw composite byte at a lon/lat for the frame being shown (frame A). Uses
   * the loaded composite tile at the current visible-tile zoom, else the
   * overview (composite mode) or the strongest level of the 3D tile. Null when nothing is loaded or the point is
   * outside data coverage. Decode with `decodeReflectivity`.
   */
  sampleAt(
    lng: number,
    lat: number,
  ): { byte: number; source: 'tile' | 'overview'; product: ProductId } | null {
    const frame = this._timestamps[this._frameA];
    if (!frame?.timestamp) return null;
    // The composite cache holds the active product; a frame without it reads "—".
    if (!this._compositeCache.available(frame)) return null;
    const product = this._compositeCache.product;
    // 3D tile sets hold several zooms: composite tiles may be loaded for any of them.
    for (const z of new Set(this._visibleTiles.map((v) => v.z))) {
      const t = lonLatToTileFraction(lng, lat, z);
      if (t) {
        const byte = this._compositeCache.sampleAt(frame, t.z, t.x, t.y, t.fx, t.fy);
        if (byte != null) return { byte, source: 'tile', product };
      }
    }
    if (this._mode !== 'composite') {
      for (const { z, x, y } of this._visibleTiles) {
        const t = lonLatToTileFraction(lng, lat, z);
        if (t?.x !== x || t.y !== y) continue;
        const byte = this._atlasCache.sampleAt(frame, z, x, y, t.fx, t.fy);
        if (byte != null) return { byte, source: 'tile', product };
      }
      return null;
    }
    const byte = this._overviewCache.sampleAt(frame, lng, lat);
    return byte != null ? { byte, source: 'overview', product } : null;
  }

  /** Newest frame of the loop (timestamp set), or undefined. */
  private _newestFrame(): TimestampEntry | undefined {
    for (let i = this._timestamps.length - 1; i >= 0; i--) {
      if (this._timestamps[i].timestamp) return this._timestamps[i];
    }
    return undefined;
  }

  /** Timestamp (ISO) of the newest frame in the loop, or null. */
  newestFrameTime(): string | null {
    return this._newestFrame()?.timestamp ?? null;
  }

  private _echoMemo: { key: string; result: NearestEcho | null } | null = null;

  /**
   * Nearest overview pixel ≥ `minByte` (reflectivity: dBZ = byte / 2 − 30)
   * within `maxKm` of lon/lat in the NEWEST frame of the loop (not the frame on
   * screen, so playback doesn't change the answer): distance, bearing and the
   * strongest echo within `maxKm`. Null when there is none; undefined when it
   * can't be known: not reflectivity in composite mode, or the newest frame's
   * overview isn't loaded. One pass over the raster (~380 k bytes on mobile,
   * 1.5 M on web), memoized per frame + arguments.
   */
  nearestEcho(lon: number, lat: number, maxKm: number, minByte: number): NearestEcho | null | undefined {
    if (this._mode !== 'composite' || this.productId !== REFLECTIVITY) return undefined;
    const frame = this._newestFrame();
    if (!frame) return undefined;
    const r = this._overviewCache.raster(frame);
    if (!r) return undefined;
    const key = `${r.key}|${lon.toFixed(4)},${lat.toFixed(4)}|${maxKm}|${minByte}`;
    if (this._echoMemo?.key === key) return this._echoMemo.result;
    const result = nearestEchoInRaster(r.data, r.width, r.height, r.bounds, lon, lat, maxKm, minByte);
    this._echoMemo = { key, result };
    return result;
  }

  /**
   * Whether the active 2D product has any data in the visible tiles for the
   * frame being shown, from already-loaded tile bytes (no network). 'unknown'
   * until every visible tile has loaded; 'unavailable' when the frame lacks the
   * product; always 'unknown' outside composite mode or for reflectivity.
   */
  productCoverage(): 'data' | 'empty' | 'unavailable' | 'unknown' {
    if (this._mode !== 'composite' || this.productId === REFLECTIVITY) return 'unknown';
    const frame = this._timestamps[this._frameA];
    if (!frame?.timestamp) return 'unknown';
    if (!this._compositeCache.available(frame)) return 'unavailable';
    if (this._visibleTiles.length === 0) return 'unknown';
    for (const t of this._visibleTiles) {
      const has = this._compositeCache.tileHasData(frame, t.z, t.x, t.y);
      if (has === true) return 'data';
      if (has === null) return 'unknown';
    }
    return 'empty';
  }

  /** Id of the 2D product being rendered in composite mode. */
  get productId(): ProductId {
    return this._product?.id ?? REFLECTIVITY;
  }

  /**
   * Select the 2D product (composite mode). Reflectivity keeps its original
   * dBZ shader path; other products render through a registry-built LUT. The
   * previous product's tiles and overviews are dropped (same texture budget).
   */
  setProduct(product: RadarProduct | null): void {
    const next = product && product.id !== REFLECTIVITY ? product : null;
    if ((next?.id ?? REFLECTIVITY) === this.productId) {
      this._product = next; // same id: refresh the registry entry
      return;
    }
    this._product = next;
    this._productLutTex?.dispose();
    this._productLutTex = next ? this._buildProductLutTexture(next) : null;
    const categorical = isCategorical(next);
    this._compositeCache.setProduct(this.productId, categorical);
    this._cancelOverviewPrefetch();
    this._overviewCache.setProduct(this.productId, categorical);
    // Fresh meshes: the old ones still reference the previous product's tiles.
    this._clearMeshes();
    this._rebuildMeshes();
    this._prefetchOverviews();
    this._loadOnScreenOverview();
    this._requestRepaint();
    this._onDataLoaded?.();
  }

  /** Whether frame A carries the active product (always true outside composite). */
  private _productAvailable(frame: FrameRef | undefined): boolean {
    if (!frame?.timestamp) return false;
    return this._tileCache.available(frame);
  }

  // ── Public API ─────────────────────────────────────────────────────────

  setTimestamps(ts: TimestampEntry[]): void {
    this._timestamps = ts;
    this._updateTileCacheSize();
    this._pinOnScreen();
    // Overviews are disposed with their frame (or when the frame is rebuilt).
    this._overviewCache.setMaxTextures(Math.max(2, ts.length));
    this._overviewCache.retain(ts.filter((e) => e.timestamp));
    this._prefetchOverviews();
  }

  /** Whether a frame has an overview of the active product. */
  private _overviewExists(e: TimestampEntry | undefined): e is TimestampEntry {
    return !!e?.timestamp && e.has_composite !== false && this._compositeCache.available(e);
  }

  /**
   * Composite mode: the newest frame's overview now; the rest of the loop once
   * the on-screen tiles have settled (`ensureTextures`), or after
   * `OVERVIEW_REST_MAX_WAIT_MS`, so they don't compete with the visible tiles.
   */
  private _prefetchOverviews(): void {
    if (this._disposed || this._mode !== 'composite') return;
    const frames = this._timestamps.filter((e) => this._overviewExists(e));
    if (!frames.length) {
      this._cancelOverviewPrefetch();
      return;
    }
    const key = frames.map((f) => this._overviewCache.key(f)).join(',');
    if (key === this._overviewPrefetchKey) return;
    this._overviewPrefetchKey = key;
    void this._overviewCache.load(frames[frames.length - 1], 'now');
    if (this._overviewRest) clearTimeout(this._overviewRest.timer);
    this._overviewRest = {
      frames: frames.slice(0, -1).reverse(),
      waiting: 0,
      timer: setTimeout(() => this._startOverviewRest(), OVERVIEW_REST_MAX_WAIT_MS),
    };
  }

  /** Queue the held-back overviews, newest first. */
  private _startOverviewRest(): void {
    const rest = this._overviewRest;
    if (!rest) return;
    clearTimeout(rest.timer);
    this._overviewRest = null;
    for (const f of rest.frames) void this._overviewCache.load(f);
  }

  /** Drop held-back, queued and in-flight overview loads; the next `_prefetchOverviews` starts over. */
  private _cancelOverviewPrefetch(): void {
    if (this._overviewRest) clearTimeout(this._overviewRest.timer);
    this._overviewRest = null;
    this._overviewPrefetchKey = '';
    this._overviewCache.abortLoads();
  }

  /** The frame on screen doesn't wait for its turn in the overview queue. */
  private _loadOnScreenOverview(): void {
    if (this._disposed || this._mode !== 'composite') return;
    const f = this._timestamps[this._frameA];
    if (this._overviewExists(f)) void this._overviewCache.load(f, 'front');
  }

  /** Whether the current frame's overview is loaded (composite mode). */
  private _hasOverview(): boolean {
    if (this._mode !== 'composite') return false;
    const f = this._timestamps[this._frameA];
    if (!f?.timestamp) return false;
    // A frame without the product draws nothing, so new tiles can swap in now.
    if (!this._compositeCache.available(f)) return true;
    return !!this._overviewCache.get(f);
  }

  /** The tile cache the current mode renders from. */
  private get _tileCache(): TileTextureCache {
    return tileKindForMode(this._mode) === 'composite' ? this._compositeCache : this._atlasCache;
  }

  setMotionConfig(bounds: { west: number; south: number; east: number; north: number } | undefined, maxDispDeg?: number): void {
    if (bounds) {
      this._motionBounds.set(bounds.west, bounds.south, bounds.east, bounds.north);
    }
    if (maxDispDeg != null) this._maxDispDeg = maxDispDeg;
  }

  /** Chrome-like GL colors for the active scheme. Safe before `init`. */
  setTheme(theme: RadarGLTheme): void {
    this._theme = theme;
    this._renderer?.setClearColor(theme.clearColor, 1);
    this._warnings?.setHaloColor(theme.warningHalo);
    this._wall?.setTheme(theme);
    this._basemap?.setTint(theme.basemapTint);
    this._requestRepaint();
  }

  private _theme: RadarGLTheme = radarGLTheme('dark');

  setBasemapTemplate(template: string | null): void {
    this._basemapTemplate = template;
    this._basemap?.setTemplate(template);
  }

  async ensureMotion(frameIdx: number): Promise<void> {
    const entry = this._timestamps[frameIdx];
    if (!entry?.has_motion || !entry?.timestamp) return;
    await this._motionCache.load(entry);
  }

  hasMotionForFrame(frameIdx: number): boolean {
    const entry = this._timestamps[frameIdx];
    if (!entry?.has_motion) return true;
    return this._motionCache.has(entry);
  }

  prefetchMotion(startIdx: number, count: number): void {
    const len = this._timestamps.length;
    if (len === 0) return;
    for (let i = 0; i < count; i++) {
      const idx = (startIdx + i) % len;
      const entry = this._timestamps[idx];
      if (entry?.has_motion && entry?.timestamp) {
        this._motionCache.load(entry);
      }
    }
  }

  setAnimation(frameA: number, frameB: number, mix: number): void {
    const framesChanged = frameA !== this._frameA || frameB !== this._frameB;
    this._frameA = frameA;
    this._frameB = frameB;
    this._timeMix = mix;
    if (framesChanged) {
      this._pinOnScreen();
      this._loadOnScreenOverview();
    }
    this._requestRepaint();
  }

  /** Visible + pending tile sets (what the view needs now). */
  private _wantedTileSets(): TileCoord[][] {
    return this._pendingTiles ? [this._visibleTiles, this._pendingTiles] : [this._visibleTiles];
  }

  private _tileWanted(z: number, x: number, y: number): boolean {
    for (const set of this._wantedTileSets()) {
      for (const t of set) if (t.z === z && t.x === x && t.y === y) return true;
    }
    return false;
  }

  /**
   * Pin frames A and B of the visible (and pending) tiles in the active cache
   * so prefetch arrivals can never evict what is on screen; unpin the other.
   */
  private _pinOnScreen(): void {
    const tiles = this._wantedTileSets().flat();
    const frames = [this._timestamps[this._frameA], this._timestamps[this._frameB]];
    const active = this._tileCache;
    active.pinKeys(frames, tiles);
    (active === this._compositeCache ? this._atlasCache : this._compositeCache).unpinAll();
  }

  /** Texture memory held by the radar caches (bytes; JS keeps the same again as `image.data`). */
  memoryStats(): { compositeBytes: number; atlasBytes: number; compositeTiles: number; atlasTiles: number; meshes: number; staleMeshes: number } {
    return {
      compositeBytes: this._compositeCache.bytes,
      atlasBytes: this._atlasCache.bytes,
      compositeTiles: this._compositeCache.size,
      atlasTiles: this._atlasCache.size,
      meshes: this._tileMeshes.size,
      staleMeshes: this._staleMeshes.length,
    };
  }

  setMode(mode: ViewMode): void {
    const prevKind = tileKindForMode(this._mode);
    this._mode = mode;
    this._wall?.setEnabled(mode !== 'composite');
    // Atlas tiles are up to 20× larger than composite tiles: free them when leaving
    // 3D/volume. Composite tiles are kept (small) so switching back is instant.
    if (prevKind === 'atlas' && tileKindForMode(mode) === 'composite') this._atlasCache.clear();
    // 3D / volume renders from the atlas: keep only a few composite tiles (instant switch back near here).
    if (tileKindForMode(mode) === 'atlas') {
      this._compositeCache.unpinAll();
      this._compositeCache.setMaxTextures(COMPOSITE_KEEP_IN_ATLAS_MODE);
    }
    this._updateTileCacheSize();
    this._pinOnScreen();
    // 3D / volume doesn't draw overviews: leave the network to the atlas tiles.
    if (mode !== 'composite') this._cancelOverviewPrefetch();
    this._prefetchOverviews();
    this._loadOnScreenOverview();
    this._rebuildMeshes();
    this._requestRepaint();
  }

  setOpacity(val: number): void {
    this._opacity = val;
    this._requestRepaint();
  }

  setVerticalExaggeration(val: number): void {
    if (val === this._vertExag) return;
    this._vertExag = val;
    this._wall?.setVerticalExaggeration(val);
    if (this._mode === 'composite') return; // flat: the next 3D rebuild uses it
    this._rebuildMeshes();
    this._requestRepaint();
  }

  setDbzRange(min: number, max: number): void {
    this._dbzMin = min;
    this._dbzMax = max;
    this._requestRepaint();
  }

  updateVisibleTiles(): void {
    const tiles = this._computeVisibleTiles();
    if (tiles.length === 0) return;

    if (this._pendingTilesTimer) clearTimeout(this._pendingTilesTimer);

    if (this._tileMeshes.size === 0) {
      this._pendingTiles = null;
      this._visibleTiles = tiles;
      this._updateTileCacheSize();
      this._pinOnScreen();
      this._rebuildMeshes();
      return;
    }

    if (this._tilesKey(tiles) === this._tilesKey(this._visibleTiles)) {
      this._pendingTiles = null;
      return;
    }

    this._pendingTiles = tiles;
    this._updateTileCacheSize();
    // Zooming / panning quickly: stop fetching tiles of sets the view has already left.
    this._tileCache.abortUnwanted((z, x, y) => this._tileWanted(z, x, y));
    this._pinOnScreen();
    if (this._hasOverview()) {
      // The overview covers new tiles until their textures arrive: swap now.
      this._startPrefetchPending();
      this._applyPendingTiles();
      return;
    }
    this._pendingTilesTimer = setTimeout(() => this._applyPendingTiles(), 3000);
    this._startPrefetchPending();
    this._checkPendingReady();
  }

  private _updateTileCacheSize(): void {
    const n = Math.max(this._visibleTiles.length, this._pendingTiles?.length || 0);
    const kind = tileKindForMode(this._mode);
    const target = tileCacheTarget({
      kind,
      visibleTiles: n,
      frameCount: this._timestamps.length,
      isMobile: this._isMobile,
    });
    this._tileCache.setMaxTextures(target);
  }

  private _computeVisibleTiles(): TileCoord[] {
    const caps = this._isMobile ? MAX_VISIBLE_RADAR_TILES.mobile : MAX_VISIBLE_RADAR_TILES.desktop;
    const cap = caps[this._mode];
    if (this._mode === 'composite') return visibleTiles(this._cam, RADAR_TILE_MIN_ZOOM, RADAR_TILE_MAX_ZOOM, cap);
    return lodTiles(this._cam, RADAR_TILE_MIN_ZOOM, RADAR_TILE_MAX_ZOOM, cap, RADAR_AREA);
  }

  private _tilesKey(tiles: TileCoord[]): string {
    return tiles.map((t) => `${t.z}/${t.x}/${t.y}`).join(',');
  }

  private _startPrefetchPending(): void {
    if (!this._pendingTiles || !this._timestamps.length) return;
    const fA = this._timestamps[this._frameA];
    const fB = this._timestamps[this._frameB];
    if (!fA?.timestamp) return;
    for (const { z, x, y } of this._pendingTiles) {
      this._tileCache.load(fA, z, x, y);
      if (fB?.timestamp && fB.timestamp !== fA.timestamp) this._tileCache.load(fB, z, x, y);
    }
  }

  private _checkPendingReady(): void {
    if (!this._pendingTiles || !this._timestamps.length) return;
    const fA = this._timestamps[this._frameA];
    if (!fA?.timestamp) return;
    if (!this._productAvailable(fA)) {
      this._applyPendingTiles();
      return;
    }
    for (const { z, x, y } of this._pendingTiles) {
      if (!this._tileCache.has(fA, z, x, y)) {
        this._tileCache.load(fA, z, x, y);
        return;
      }
    }
    this._applyPendingTiles();
  }

  private _applyPendingTiles(): void {
    if (!this._pendingTiles) return;
    if (this._pendingTilesTimer) clearTimeout(this._pendingTilesTimer);
    this._visibleTiles = this._pendingTiles;
    this._pendingTiles = null;
    this._updateTileCacheSize();
    this._pinOnScreen();
    this._rebuildMeshes();
  }

  async ensureTextures(frameA: number, frameB: number): Promise<void> {
    if (!this._timestamps.length) return;
    const fA = this._timestamps[frameA];
    const fB = this._timestamps[frameB];
    if (!fA?.timestamp) return;
    const distinctB = !!fB?.timestamp && fB.timestamp !== fA.timestamp;
    const promises: Promise<unknown>[] = [];
    const tileSets = this._pendingTiles
      ? [this._visibleTiles, this._pendingTiles]
      : [this._visibleTiles];
    for (const tiles of tileSets) {
      for (const { z, x, y } of tiles) {
        promises.push(this._tileCache.load(fA, z, x, y));
        if (distinctB) promises.push(this._tileCache.load(fB, z, x, y));
      }
    }
    // Loaded, failed or aborted: the last call in progress releases the other overviews.
    const rest = this._overviewRest;
    if (rest) rest.waiting += 1;
    try {
      await Promise.all(promises);
    } finally {
      if (rest) {
        rest.waiting -= 1;
        if (rest.waiting === 0 && rest === this._overviewRest) this._startOverviewRest();
      }
    }
  }

  prefetchFrames(startIdx: number, count: number): void {
    const len = this._timestamps.length;
    if (len === 0) return;
    const tileSets = this._pendingTiles
      ? [this._visibleTiles, this._pendingTiles]
      : [this._visibleTiles];
    // Only prefetch what fits next to the two frames on screen: past that, the
    // prefetched tiles would evict each other (wasted fetches, memory churn).
    const perFrame = Math.max(1, tileSets.reduce((n, t) => n + t.length, 0));
    count = Math.min(count, Math.max(0, this._tileCache.framesThatFit(perFrame) - 2));
    for (let i = 0; i < count; i++) {
      const idx = (startIdx + i) % len;
      const frame = this._timestamps[idx];
      if (!frame?.timestamp) continue;
      for (const tiles of tileSets) {
        for (const { z, x, y } of tiles) this._tileCache.load(frame, z, x, y);
      }
    }
  }

  hasTexturesForFrame(frameIdx: number): boolean {
    const frame = this._timestamps[frameIdx];
    if (!frame?.timestamp) return false;
    // A frame without the active product renders nothing: don't stall the loop.
    if (!this._productAvailable(frame)) return true;
    for (const { z, x, y } of this._visibleTiles) {
      if (!this._tileCache.has(frame, z, x, y)) return false;
    }
    return true;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────

  init(renderer: THREE.WebGLRenderer): void {
    this._renderer = renderer;
    this._renderer.autoClear = false;
    this._renderer.setClearColor(this._theme.clearColor, 1);
    this._scene = new THREE.Scene();

    this._camera = new THREE.Camera();
    this._camera.matrixWorldInverse.identity();
    this._camera.matrixWorldNeedsUpdate = false;

    this._colorRampTex = this._buildColorRampTexture();
    this._dummyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    this._dummyTex.needsUpdate = true;


    this._basemap = new BasemapLayer(this._scene, {
      template: this._basemapTemplate,
      isMobile: this._isMobile,
      requestRepaint: this._requestRepaint,
      tint: this._theme.basemapTint,
    });
    this._warnings = new WarningsLayer(this._scene);
    this._warnings.setHaloColor(this._theme.warningHalo);
    this._warnings.setWarnings(this._pendingWarnings);
    this._wall = new SectionWall(this._scene, this._colorRampTex);
    this._wall.setTheme(this._theme);
    this._wall.setVerticalExaggeration(this._vertExag);
    this._wall.setEnabled(this._mode !== 'composite');
    this._wall.set(this._pendingSection);
  }

  /** The vertical slice to stand on the map in 3D / volume (null = none). Safe before `init`. */
  setSection(section: WallSection | null): void {
    this._pendingSection = section;
    this._wall?.set(section);
    if (this._mode !== 'composite') this._requestRepaint();
  }

  /** Warning polygons to draw (empty = none). Safe before `init`. */
  setWarnings(warnings: readonly WarningPolygon[]): void {
    this._pendingWarnings = warnings;
    if (this._warnings?.setWarnings(warnings)) this._requestRepaint();
  }

  resize(width: number, height: number, dpr: number): void {
    if (!this._renderer) return;
    this._renderer.setPixelRatio(1); // we pre-multiply size by dpr ourselves
    this._renderer.setSize(Math.round(width * dpr), Math.round(height * dpr), false);
    this._warnings?.setViewport(Math.round(width * dpr), Math.round(height * dpr), dpr);
    this._wall?.setViewport(Math.round(width * dpr), Math.round(height * dpr), dpr);
  }

  render(): void {
    if (!this._renderer || !this._scene || !this._camera) return;

    const proj = this._cam.getProjMatrix();
    this._currentMatrix = proj.elements as unknown as Float32Array;
    this._camera.projectionMatrix.copy(proj);
    this._camera.projectionMatrixInverse.copy(proj).invert();

    // Basemap first (renderOrder 0), then radar (renderOrder >= 1).
    this._basemap?.update(this._cam);

    if (this._timestamps.length) this._updateMaterials();
    if (this._mode !== 'composite') this._wall?.update(this._extractCameraPosition(), proj);

    this._renderer.clear();
    this._renderer.render(this._scene, this._camera);
  }

  dispose(): void {
    this._disposed = true;
    this._cancelOverviewPrefetch();
    this._compositeCache.clear();
    this._atlasCache.clear();
    this._overviewCache.clear();
    this._motionCache.clear();
    this._clearMeshes();
    this._disposeVolumeResources();
    this._basemap?.dispose();
    this._warnings?.dispose();
    this._warnings = null;
    this._wall?.dispose();
    this._wall = null;
    this._colorRampTex?.dispose();
    this._productLutTex?.dispose();
    this._dummyTex?.dispose();
  }

  // ── three.js helpers ───────────────────────────────────────────────────

  private _buildColorRampTexture(): THREE.DataTexture {
    const data = createColorRampData();
    const tex = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * 256×1 product LUT. Nearest filtering: the shader reads the exact entry of
   * the nearest byte, so hard ramp steps aren't blended across.
   */
  private _buildProductLutTexture(product: RadarProduct): THREE.DataTexture {
    const tex = new THREE.DataTexture(buildProductLut(product), 256, 1, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  // ── Mesh management ────────────────────────────────────────────────────

  private _rebuildMeshes(): void {
    if (!this._scene) return;

    // Keep at most one generation of stale meshes (the set just replaced): a
    // fast zoom / pan in 3D (no overview fallback) otherwise piled up every
    // replaced set (a mesh per level and tile), all still drawn and holding textures.
    this._purgeStale();
    for (const [, mesh] of this._tileMeshes) {
      this._staleMeshes.push(mesh);
    }
    this._tileMeshes.clear();

    if (this._mode !== 'volume') {
      this._disposeVolumeResources();
    }

    if (this._mode === 'volume') {
      this._buildVolumeMesh();
    } else {
      // Drawn in the order added: level by level, so a tile's low levels never cover its neighbour's high ones.
      const bands = this._mode === 'composite' ? [-1] : LEVEL_HEIGHTS_M.map((_, i) => i);
      for (const band of bands) {
        const mz = band < 0 ? 0 : metersToMercatorAlt(LEVEL_HEIGHTS_M[band] * this._vertExag);
        for (const { z, x, y } of this._visibleTiles) this._addTileMesh(z, x, y, mz, band);
      }
    }

    this._syncOverviewMesh();
    this._pruneCrossZoomTiles();

    if (this._hasOverview()) {
      // New meshes fall back to the overview, so stale meshes (other zoom /
      // position) can go now; keeping them would draw areas twice.
      this._purgeStale();
      return;
    }
    if (this._stalePurgeTimer) clearTimeout(this._stalePurgeTimer);
    this._stalePurgeTimer = setTimeout(() => this._purgeStale(), 3000);
  }

  /** Create/remove the full-CONUS overview background mesh for the current mode. */
  private _syncOverviewMesh(): void {
    if (!this._scene) return;
    if (this._mode !== 'composite') {
      if (this._overviewMesh) {
        this._overviewMesh.geometry.dispose();
        (this._overviewMesh.material as THREE.Material).dispose();
        this._scene.remove(this._overviewMesh);
        this._overviewMesh = null;
      }
      return;
    }
    if (!this._overviewMesh) {
      const b = OVERVIEW_MESH_BOUNDS;
      const p0 = lngLatToMercator(b.west, b.north);
      const p1 = lngLatToMercator(b.east, b.south);
      const positions = new Float32Array([
        p0.x, p0.y, 0, p1.x, p0.y, 0, p0.x, p1.y, 0, p1.x, p1.y, 0,
      ]);
      // uv = world mercator (x, 1 - y): the shader then treats it as tile z=0.
      const uvs = new Float32Array([p0.x, 1 - p0.y, p1.x, 1 - p0.y, p0.x, 1 - p1.y, p1.x, 1 - p1.y]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex([0, 2, 1, 1, 2, 3]);
      const mesh = new THREE.Mesh(geo, this._createRadarMaterial(0, 0, 0, -1));
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      mesh.visible = false;
      this._scene.add(mesh);
      this._overviewMesh = mesh;
    }
    const rect = tileSetMercatorRect(this._visibleTiles);
    const u = (this._overviewMesh.material as THREE.ShaderMaterial).uniforms;
    (u.u_excludeRect.value as THREE.Vector4).set(...(rect ?? [1, 0, 0, 0]));
  }

  private _pruneCrossZoomTiles(): void {
    const keep = new Set<number>();
    for (const t of this._visibleTiles) keep.add(t.z);
    if (this._pendingTiles) for (const t of this._pendingTiles) keep.add(t.z);
    if (keep.size > 0) {
      this._compositeCache.evictByZ(keep);
      this._atlasCache.evictByZ(keep);
    }
  }

  private _disposeVolumeResources(): void {
    if (this._volAtlasA) {
      this._volAtlasA.dispose();
      this._volAtlasA = null;
    }
    if (this._volAtlasB) {
      this._volAtlasB.dispose();
      this._volAtlasB = null;
    }
    this._volAtlasDataA = null;
    this._volAtlasDataB = null;
    this._volPages?.dispose();
    this._volPages = null;
    this._volLastKeyA = '';
    this._volLastKeyB = '';
  }

  private _addTileMesh(z: number, x: number, y: number, mz: number, tiltIndex: number): void {
    if (!this._scene) return;
    const geo = buildTileGeometry(z, x, y, mz);
    const mat = this._createRadarMaterial(z, x, y, tiltIndex);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.userData = { z, x, y, band: tiltIndex };
    this._scene.add(mesh);
    this._tileMeshes.set(`${z}/${x}/${y}/${tiltIndex}`, mesh);
  }

  private _createRadarMaterial(z: number, x: number, y: number, tiltIndex: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: RADAR_VERT,
      fragmentShader: RADAR_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        u_tex0: { value: this._dummyTex },
        u_tex1: { value: this._dummyTex },
        u_bands0: { value: 0 },
        u_bands1: { value: 0 },
        u_colorRamp: { value: this._colorRampTex },
        u_timeMix: { value: 0 },
        u_opacity: { value: this._opacity },
        u_tiltIndex: { value: tiltIndex },
        u_dbzMin: { value: this._dbzMin },
        u_dbzMax: { value: this._dbzMax },
        u_motionTex: { value: this._dummyTex },
        u_hasMotion: { value: 0.0 },
        u_tileX: { value: x },
        u_tileY: { value: y },
        u_tileZ: { value: z },
        u_motionBounds: { value: this._motionBounds },
        u_maxDispDeg: { value: this._maxDispDeg },
        u_ovTex0: { value: this._dummyTex },
        u_ovTex1: { value: this._dummyTex },
        u_ovBounds0: { value: new THREE.Vector4(0, 0, 1, 1) },
        u_ovBounds1: { value: new THREE.Vector4(0, 0, 1, 1) },
        u_useOverview: { value: 0.0 },
        u_excludeRect: { value: new THREE.Vector4(1, 0, 0, 0) }, // disabled
        u_productMode: { value: 0.0 },
        u_productLut: { value: this._productLutTex ?? this._dummyTex },
        ...this._wall?.cutUniforms,
      },
    });
  }

  private _buildVolumeMesh(): void {
    if (!this._scene) return;
    const tiles = this._visibleTiles;
    if (tiles.length === 0) return;

    const z = Math.max(...tiles.map((t) => t.z));
    const n = 2 ** z;
    const rects = tiles.map(tileRect);
    const minX = Math.round(Math.min(...rects.map((r) => r.x0)) * n);
    const maxX = Math.round(Math.max(...rects.map((r) => r.x1)) * n) - 1;
    const minY = Math.round(Math.min(...rects.map((r) => r.y0)) * n);
    const maxY = Math.round(Math.max(...rects.map((r) => r.y1)) * n) - 1;
    const numX = maxX - minX + 1;
    const numY = maxY - minY + 1;
    // A column per tile, a few spare so that small changes of the set don't reallocate the textures.
    const cols = Math.ceil(tiles.length / 4) * 4;

    this._volPages?.dispose();
    this._volPages = buildPageTable(tiles, z, minX, minY, numX, numY);
    this._volLastKeyA = '';
    this._volLastKeyB = '';

    const aw = cols * 256;
    const maxTex = this._renderer?.capabilities.maxTextureSize ?? 4096;
    if (NUM_BANDS * this._volumeBandRows > maxTex) this._volumeBandRows = 128;
    const ah = NUM_BANDS * this._volumeBandRows;
    if (Math.max(aw, ah) > maxTex) {
      // Wider than the GPU allows (would fail to upload): draw nothing rather than crash.
      this._disposeVolumeResources();
      return;
    }
    const needResize =
      !this._volAtlasA ||
      this._volAtlasA.image.width !== aw ||
      this._volAtlasA.image.height !== ah;

    if (needResize) {
      if (this._volAtlasA) this._volAtlasA.dispose();
      if (this._volAtlasB) this._volAtlasB.dispose();

      const format = THREE.RedFormat;
      this._volAtlasDataA = new Uint8Array(aw * ah);
      this._volAtlasDataB = new Uint8Array(aw * ah);

      this._volAtlasA = new THREE.DataTexture(this._volAtlasDataA, aw, ah, format, THREE.UnsignedByteType);
      this._volAtlasA.flipY = false;
      this._volAtlasA.magFilter = THREE.LinearFilter;
      this._volAtlasA.minFilter = THREE.LinearFilter;
      this._volAtlasA.wrapS = THREE.ClampToEdgeWrapping;
      this._volAtlasA.wrapT = THREE.ClampToEdgeWrapping;
      this._volAtlasA.generateMipmaps = false;
      this._volAtlasA.needsUpdate = true;

      this._volAtlasB = new THREE.DataTexture(this._volAtlasDataB, aw, ah, format, THREE.UnsignedByteType);
      this._volAtlasB.flipY = false;
      this._volAtlasB.magFilter = THREE.LinearFilter;
      this._volAtlasB.minFilter = THREE.LinearFilter;
      this._volAtlasB.wrapS = THREE.ClampToEdgeWrapping;
      this._volAtlasB.wrapT = THREE.ClampToEdgeWrapping;
      this._volAtlasB.generateMipmaps = false;
      this._volAtlasB.needsUpdate = true;
    }

    const mzMax = metersToMercatorAlt(LEVEL_HEIGHTS_M[NUM_BANDS - 1] * this._vertExag);
    const mx0 = minX / n;
    const my0 = minY / n;
    const mx1 = (maxX + 1) / n;
    const my1 = (maxY + 1) / n;

    const geo = new THREE.BoxGeometry(mx1 - mx0, my1 - my0, mzMax);
    geo.translate((mx0 + mx1) / 2, (my0 + my1) / 2, mzMax / 2);

    const mat = new THREE.ShaderMaterial({
      vertexShader: VOLUME_VERT,
      fragmentShader: VOLUME_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      // The projection flips y, so this is the far side of the box: also there when the camera is inside it (zoomed in,
      // the box is up to 18 km × the vertical scale tall).
      side: THREE.FrontSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        u_cameraPos: { value: new THREE.Vector3() },
        u_tex0: { value: this._volAtlasA },
        u_tex1: { value: this._volAtlasB },
        u_colorRamp: { value: this._colorRampTex },
        u_timeMix: { value: 0 },
        u_opacity: { value: this._opacity },
        u_dbzMin: { value: this._dbzMin },
        u_dbzMax: { value: this._dbzMax },
        u_boxMin: { value: new THREE.Vector3(mx0, my0, 0) },
        u_boxMax: { value: new THREE.Vector3(mx1, my1, mzMax) },
        u_steps: { value: 48.0 },
        u_tileZoom: { value: z },
        u_tileOrigin: { value: new THREE.Vector2(minX, minY) },
        u_tileCount: { value: new THREE.Vector2(numX, numY) },
        u_numAtlasCols: { value: cols },
        u_pages: { value: this._volPages },
        u_bandRows: { value: this._volumeBandRows },
        // Real level altitudes as fractions of the box top (non-uniform spacing).
        u_levelFrac: { value: levelHeightFractions() },
        ...this._wall?.cutUniforms,
      },
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.userData = { isVolume: true };
    this._scene.add(mesh);
    this._tileMeshes.set('volume', mesh);
  }

  private _updateMaterials(): void {
    if (!this._timestamps.length) return;
    const entryA = this._timestamps[this._frameA];
    const entryB = this._timestamps[this._frameB];
    if (!entryA?.timestamp) return;
    const distinctB = !!entryB?.timestamp && entryB.timestamp !== entryA.timestamp;

    if (this._mode === 'volume') {
      this._updateVolumeMaterial(entryA, distinctB && this._productAvailable(entryB) ? entryB : undefined);
      return;
    }

    // Generic product path (composite mode, non-reflectivity products).
    const product = this._mode === 'composite' ? this._product : null;
    const productMode = product ? 1.0 : 0.0;
    const productLut = this._productLutTex ?? this._dummyTex;

    // Frame A doesn't carry the product: draw nothing for this frame.
    if (!this._productAvailable(entryA)) {
      for (const [, mesh] of this._tileMeshes) mesh.visible = false;
      if (this._overviewMesh) this._overviewMesh.visible = false;
      if (this._staleMeshes.length > 0) this._purgeStale();
      return;
    }

    // interpolate "none" (accumulations): show frame A only, no advection/blend.
    const step = product?.interpolate === 'none';
    const blendB = distinctB && !step;

    const motionTex = !step && entryA.has_motion ? this._motionCache.get(entryA) : null;
    const hasMotion = motionTex ? 1.0 : 0.0;

    // Overview fallback (composite only): current frame's overview, plus the
    // next frame's when loaded so the fallback animates/advects like tiles.
    const ovA = this._mode === 'composite' ? this._overviewCache.get(entryA) : null;
    const ovB = ovA && blendB ? this._overviewCache.get(entryB) : null;
    const applyOverview = (u: Record<string, THREE.IUniform>) => {
      if (!ovA) return;
      u.u_ovTex0.value = ovA.t;
      u.u_ovBounds0.value = ovA.bounds;
      u.u_ovTex1.value = (ovB ?? ovA).t;
      u.u_ovBounds1.value = (ovB ?? ovA).bounds;
    };

    let allTextured = true;
    for (const [, mesh] of this._tileMeshes) {
      const ud = mesh.userData as { z: number; x: number; y: number; band: number };
      const texA = this._tileCache.get(entryA, ud.z, ud.x, ud.y);
      const u = (mesh.material as THREE.ShaderMaterial).uniforms;

      if (texA) {
        const texB = blendB ? this._tileCache.get(entryB, ud.z, ud.x, ud.y) : null;
        u.u_tex0.value = texA;
        u.u_tex1.value = texB || texA;
        u.u_timeMix.value = texB ? this._timeMix : 0;
        u.u_useOverview.value = 0.0;
        const bandsA = bandsOf(texA);
        const bandsB = texB ? bandsOf(texB) : bandsA;
        u.u_bands0.value = bandsA;
        u.u_bands1.value = bandsB;
        // A level above both frames' highest echo has nothing to draw (composite: band -1).
        mesh.visible = ud.band < Math.max(bandsA, bandsB);
      } else if (ovA) {
        // Tile for this frame not loaded yet: draw this area from the overview.
        allTextured = false;
        applyOverview(u);
        u.u_timeMix.value = ovB ? this._timeMix : 0;
        u.u_useOverview.value = 1.0;
        mesh.visible = true;
      } else {
        allTextured = false;
        u.u_useOverview.value = 0.0;
        // Keep showing the last texture while the new frame loads, unless the cache has disposed it.
        if (isDisposedTexture(u.u_tex0.value) || isDisposedTexture(u.u_tex1.value)) {
          u.u_tex0.value = this._dummyTex;
          u.u_tex1.value = this._dummyTex;
        }
        if (u.u_tex0.value === this._dummyTex) {
          mesh.visible = false;
        }
      }

      u.u_opacity.value = this._opacity;
      u.u_dbzMin.value = this._dbzMin;
      u.u_dbzMax.value = this._dbzMax;
      u.u_motionTex.value = motionTex || this._dummyTex;
      u.u_hasMotion.value = hasMotion;
      u.u_maxDispDeg.value = this._maxDispDeg;
      u.u_productMode.value = productMode;
      u.u_productLut.value = productLut;
    }

    if (this._overviewMesh) {
      const u = (this._overviewMesh.material as THREE.ShaderMaterial).uniforms;
      this._overviewMesh.visible = !!ovA;
      if (ovA) {
        applyOverview(u);
        u.u_useOverview.value = 1.0;
        u.u_timeMix.value = ovB ? this._timeMix : 0;
        u.u_opacity.value = this._opacity;
        u.u_dbzMin.value = this._dbzMin;
        u.u_dbzMax.value = this._dbzMax;
        u.u_motionTex.value = motionTex || this._dummyTex;
        u.u_hasMotion.value = hasMotion;
        u.u_maxDispDeg.value = this._maxDispDeg;
        u.u_productMode.value = productMode;
        u.u_productLut.value = productLut;
      }
    }

    if ((allTextured || ovA) && this._staleMeshes.length > 0) {
      this._purgeStale();
    }
    // Stale meshes are not updated: hide any whose texture was evicted (never re-upload it).
    for (const mesh of this._staleMeshes) {
      const u = (mesh.material as THREE.ShaderMaterial).uniforms;
      if (isDisposedTexture(u.u_tex0?.value) || isDisposedTexture(u.u_tex1?.value)) mesh.visible = false;
    }
  }

  private _updateVolumeMaterial(frameA: FrameRef, frameB: FrameRef | undefined): void {
    const volMesh = this._tileMeshes.get('volume');
    if (!volMesh || !this._volAtlasA) return;

    const u = (volMesh.material as THREE.ShaderMaterial).uniforms;

    const cam = this._extractCameraPosition();
    if (cam) (u.u_cameraPos.value as THREE.Vector3).copy(cam);

    u.u_opacity.value = this._opacity;
    u.u_dbzMin.value = this._dbzMin;
    u.u_dbzMax.value = this._dbzMax;
    u.u_timeMix.value = frameB ? this._timeMix : 0;

    const gen = this._tileLoadGen;
    const keyA = `${frameKey(frameA)}|${gen}`;
    if (this._volLastKeyA !== keyA && this._volAtlasDataA) {
      const any = this._drawVolAtlas(this._volAtlasDataA, frameA);
      this._volAtlasA.needsUpdate = true;
      this._volLastKeyA = keyA;
      volMesh.visible = any;
    }

    if (frameB && this._volAtlasB && this._volAtlasDataB) {
      const keyB = `${frameKey(frameB)}|${gen}`;
      if (this._volLastKeyB !== keyB) {
        this._drawVolAtlas(this._volAtlasDataB, frameB);
        this._volAtlasB.needsUpdate = true;
        this._volLastKeyB = keyB;
      }
    }

    if (volMesh.visible && this._staleMeshes.length > 0) {
      this._purgeStale();
    }
  }

  private _drawVolAtlas(dstArr: Uint8Array, frame: FrameRef): boolean {
    if (!this._volAtlasA) return false;
    const aw = this._volAtlasA.image.width;
    const ah = this._volAtlasA.image.height;
    dstArr.fill(0);
    let anyDrawn = false;
    const rows = this._volumeBandRows;
    const yStride = 256 / rows;
    for (const [col, { z, x, y }] of this._visibleTiles.entries()) {
      const tex = this._atlasCache.get(frame, z, x, y);
      const src = tex?.image?.data as Uint8Array | undefined;
      if (!tex || !src) continue;
      const colOffset = col * 256;
      for (let row = 0; row < bandsOf(tex) * rows; row++) {
        dstArr.set(atlasRow({ data: src, width: tex.image.width, height: tex.image.height }, row * yStride), row * aw + colOffset);
      }
      anyDrawn = true;
    }
    return anyDrawn;
  }

  private _extractCameraPosition(): THREE.Vector3 | null {
    if (!this._currentMatrix) return null;
    const m = this._currentMatrix;
    const a00 = m[0], a01 = m[4], a02 = m[8], b0 = -m[12];
    const a10 = m[1], a11 = m[5], a12 = m[9], b1 = -m[13];
    const a20 = m[3], a21 = m[7], a22 = m[11], b2 = -m[15];
    const det =
      a00 * (a11 * a22 - a12 * a21) -
      a01 * (a10 * a22 - a12 * a20) +
      a02 * (a10 * a21 - a11 * a20);
    if (Math.abs(det) < 1e-20) return null;
    const invDet = 1 / det;
    const cx = (b0 * (a11 * a22 - a12 * a21) - a01 * (b1 * a22 - a12 * b2) + a02 * (b1 * a21 - a11 * b2)) * invDet;
    const cy = (a00 * (b1 * a22 - a12 * b2) - b0 * (a10 * a22 - a12 * a20) + a02 * (a10 * b2 - b1 * a20)) * invDet;
    const cz = (a00 * (a11 * b2 - b1 * a21) - a01 * (a10 * b2 - b1 * a20) + b0 * (a10 * a21 - a11 * a20)) * invDet;
    return this._camPosVec.set(cx, cy, cz);
  }

  private _purgeStale(): void {
    for (const mesh of this._staleMeshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this._scene?.remove(mesh);
    }
    this._staleMeshes.length = 0;
    if (this._stalePurgeTimer) clearTimeout(this._stalePurgeTimer);
  }

  private _clearMeshes(): void {
    this._purgeStale();
    for (const [, mesh] of this._tileMeshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this._scene?.remove(mesh);
    }
    this._tileMeshes.clear();
    if (this._overviewMesh) {
      this._overviewMesh.geometry.dispose();
      (this._overviewMesh.material as THREE.Material).dispose();
      this._scene?.remove(this._overviewMesh);
      this._overviewMesh = null;
    }
  }
}

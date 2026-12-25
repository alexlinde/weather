/**
 * Composite / atlas / motion fetch + decode.
 *
 * Both web and native consume the backend's *raw byte* endpoints
 * (`/api/radar/composite-raw/...bin`, `/api/radar/levels-raw/...bin`,
 * `/api/radar/motion-raw/...bin`) so there is no PNG/canvas decode anywhere —
 * the bytes upload straight into a DataTexture. URLs carry the frame rev
 * (`?v=`) so rebuilt frames never hit a stale immutable cache entry.
 */
import { atlasTileUrl, motionUrl, NUM_BANDS, overviewUrl, productTileUrl, type FrameRef } from './radar.utils';

export const TILE_SIZE_PX = 256;
export const ATLAS_WIDTH = 256;
/** One level of an atlas tile. */
export const BAND_BYTES = ATLAS_WIDTH * 256;
export const COMPOSITE_HEIGHT = 256; // single band

export interface MotionTexels {
  data: Uint8Array<ArrayBuffer>; // RGB, row-major
  width: number;
  height: number;
}

/**
 * Log a real load failure; aborts are silent (on native the abort error isn't
 * named AbortError, so the signal decides). One string, since that is all Sentry
 * keeps, without the URL: tile coordinates tell where the user is.
 */
function logLoadFailure(label: string, err: unknown, signal?: AbortSignal): void {
  const e = err as { name?: unknown; message?: unknown } | null | undefined;
  if (signal?.aborted || e?.name === 'AbortError') return;
  const detail = String(e?.message ?? err).replace(/\b[a-z][a-z\d+.-]*:\/\/\S+|\/api\/\S+/gi, '<url>');
  // eslint-disable-next-line no-console
  console.warn(`${label} load failed: ${String(e?.name ?? 'Error')}: ${detail}`);
}

async function loadBytes(
  url: string,
  minBytes: number,
  label: string,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength < minBytes) return null;
    return new Uint8Array(buf);
  } catch (err) {
    logLoadFailure(label, err, signal);
    return null;
  }
}

/**
 * Fetch a single-channel 256×256 2D product tile as raw uint8 (reflectivity:
 * the 33-level composite). `frame` is the product frame ref (product rev).
 */
export function loadProductTexels(
  apiBase: string,
  product: string,
  frame: FrameRef,
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | null> {
  return loadBytes(productTileUrl(apiBase, product, frame, z, x, y), ATLAS_WIDTH * COMPOSITE_HEIGHT, product, signal);
}

/** A tile without echo: one zero texel, so it costs no memory. */
const emptyTexels = () => new Uint8Array(1);

/**
 * Fetch an atlas tile as raw uint8: stacked 256×256 bands from the lowest level up
 * to the highest one with echo (`LEVEL_HEIGHTS_M`), none for a tile without echo.
 */
export function loadAtlasTexels(
  apiBase: string,
  frame: FrameRef,
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | null> {
  return loadBytes(atlasTileUrl(apiBase, frame, z, x, y), 0, 'atlas', signal).then((data) => {
    if (!data || data.length % BAND_BYTES !== 0 || data.length > NUM_BANDS * BAND_BYTES) return null;
    return data.length === 0 ? emptyTexels() : data;
  });
}

/** Fetch the RGB motion field for a frame as raw uint8 + dimensions. */
export async function loadMotionTexels(
  apiBase: string,
  frame: FrameRef,
  signal?: AbortSignal,
): Promise<MotionTexels | null> {
  try {
    const res = await fetch(motionUrl(apiBase, frame), { signal });
    if (!res.ok) return null;
    const width = parseInt(res.headers.get('X-Width') ?? '0', 10);
    const height = parseInt(res.headers.get('X-Height') ?? '0', 10);
    const buf = await res.arrayBuffer();
    if (!width || !height || buf.byteLength < width * height * 3) return null;
    return { data: new Uint8Array(buf), width, height };
  } catch (err) {
    logLoadFailure('motion', err, signal);
    return null;
  }
}

export interface OverviewTexels {
  data: Uint8Array<ArrayBuffer>; // R8, row-major, north-first
  width: number;
  height: number;
  bounds: { west: number; south: number; east: number; north: number };
}

/** Fetch the low-resolution full-CONUS raster (max-pooled) of a product for a frame. */
export async function loadOverviewTexels(
  apiBase: string,
  frame: FrameRef,
  factor: number,
  product = 'reflectivity',
  signal?: AbortSignal,
): Promise<OverviewTexels | null> {
  try {
    const res = await fetch(overviewUrl(apiBase, frame, factor, product), { signal });
    if (!res.ok) return null;
    const h = (k: string) => parseFloat(res.headers.get(k) ?? 'NaN');
    const width = h('X-Width');
    const height = h('X-Height');
    const bounds = { west: h('X-West'), south: h('X-South'), east: h('X-East'), north: h('X-North') };
    const buf = await res.arrayBuffer();
    if (!width || !height || buf.byteLength < width * height) return null;
    if (![bounds.west, bounds.south, bounds.east, bounds.north].every(Number.isFinite)) return null;
    return { data: new Uint8Array(buf), width, height, bounds };
  } catch (err) {
    logLoadFailure('overview', err, signal);
    return null;
  }
}

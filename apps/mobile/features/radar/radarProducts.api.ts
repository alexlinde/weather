/**
 * GET /api/radar/products — the product registry. Fetched once per API base
 * and cached for the session (the registry only changes with a deploy).
 */
import type { RadarProduct, RadarProductsResponse } from './radarProducts.utils';

const cache = new Map<string, Promise<RadarProduct[]>>();

async function doFetch(apiBase: string): Promise<RadarProduct[]> {
  const res = await fetch(`${apiBase}/api/radar/products`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as RadarProductsResponse;
  if (!Array.isArray(body?.products)) throw new Error('Malformed product registry');
  return body.products;
}

export function fetchRadarProducts(apiBase: string): Promise<RadarProduct[]> {
  let p = cache.get(apiBase);
  if (!p) {
    p = doFetch(apiBase);
    cache.set(apiBase, p);
    // A failed fetch is retried on the next call instead of being cached.
    p.catch(() => cache.delete(apiBase));
  }
  return p;
}

/** Test helper. */
export function _resetRadarProductsCache(): void {
  cache.clear();
}

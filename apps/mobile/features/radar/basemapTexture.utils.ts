/** Pure helpers for the native basemap tile cache (tested on their own). */

/** True when a tile download really returned an image: HTTP 200 and an image/* content type. */
export function isImageResponse(status: number, headers: Record<string, string | undefined>): boolean {
  if (status !== 200) return false;
  const type = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
  return /^image\//i.test(type.trim());
}

/**
 * File name for a tile URL: its path after the host (".../basemap/streets-v2-dark/6/10/24.png" →
 * "streets-v2-dark_6_10_24.png"), keeping only safe characters; query strings (keys) are dropped.
 */
export function tileCacheName(url: string): string {
  const noQuery = url.split('?')[0];
  const path = noQuery.replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/^\/(api\/basemap\/|maps\/)?/, '');
  const safe = path.replace(/[^A-Za-z0-9.-]+/g, '_').replace(/^_+/, '');
  return safe.endsWith('.png') ? safe : `${safe}.png`;
}

/** Retry delay after the n-th consecutive failure of a tile (ms): 2 s doubling to 60 s. */
export function tileRetryDelayMs(failures: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, failures - 1));
}

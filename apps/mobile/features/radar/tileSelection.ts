/**
 * Which slippy tiles a view needs, bounded.
 *
 * The old selection took every tile in the lng/lat bounding box of the visible
 * ground. Under a 3D pitch that box explodes: at pitch 70° on a phone the top
 * of the screen sees ground ~18 screen heights away, and the box held up to
 * ~700 z7/z8 tiles (×8 meshes and a 512 KB atlas texture each per frame) —
 * the iOS out-of-memory path. Here a tile must intersect the actual visible
 * ground quadrilateral, and at most `maxTiles` are kept, nearest to the focus
 * point (the ground under the lower middle of the screen) first, so the far
 * horizon is what gets dropped.
 */
import type { RadarCamera } from './RadarCamera';
import type { TileCoord } from './types';

export interface MercPoint {
  x: number;
  y: number;
}

/** Visible radar tiles per view mode (atlas tiles are 512 KB each, ×2 frames on screen). */
export const MAX_VISIBLE_RADAR_TILES = {
  mobile: { composite: 32, '3d': 20, volume: 12 },
  desktop: { composite: 96, '3d': 48, volume: 24 },
} as const;

/** Visible basemap tiles (512 px RGBA = 1 MB of GPU memory each). */
export const MAX_VISIBLE_BASEMAP_TILES = { mobile: 40, desktop: 80 } as const;

/** Separating-axis test: does the axis-aligned rect overlap the convex polygon? */
export function rectIntersectsConvex(
  rect: { x0: number; y0: number; x1: number; y1: number },
  poly: readonly MercPoint[],
): boolean {
  if (poly.length < 3) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  if (maxX < rect.x0 || minX > rect.x1 || maxY < rect.y0 || minY > rect.y1) return false;
  const corners: MercPoint[] = [
    { x: rect.x0, y: rect.y0 },
    { x: rect.x1, y: rect.y0 },
    { x: rect.x1, y: rect.y1 },
    { x: rect.x0, y: rect.y1 },
  ];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const nx = -(b.y - a.y);
    const ny = b.x - a.x;
    if (nx === 0 && ny === 0) continue;
    let pMin = Infinity;
    let pMax = -Infinity;
    for (const p of poly) {
      const d = p.x * nx + p.y * ny;
      pMin = Math.min(pMin, d);
      pMax = Math.max(pMax, d);
    }
    let rMin = Infinity;
    let rMax = -Infinity;
    for (const c of corners) {
      const d = c.x * nx + c.y * ny;
      rMin = Math.min(rMin, d);
      rMax = Math.max(rMax, d);
    }
    if (rMax < pMin || rMin > pMax) return false;
  }
  return true;
}

/**
 * Tiles at zoom `z` overlapping the ground polygon `poly` (mercator [0,1]),
 * nearest to `focus` first, at most `maxTiles`. Returned in (x, y) order so the
 * set key is stable.
 */
export function selectTiles(
  poly: readonly MercPoint[],
  z: number,
  focus: MercPoint,
  maxTiles: number,
): TileCoord[] {
  const n = 2 ** z;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX + maxX + minY + maxY)) return [];
  const tx0 = Math.max(0, Math.floor(minX * n));
  const tx1 = Math.min(n - 1, Math.floor(maxX * n));
  const ty0 = Math.max(0, Math.floor(minY * n));
  const ty1 = Math.min(n - 1, Math.floor(maxY * n));
  const found: { t: TileCoord; d: number }[] = [];
  // Bound the scan itself (a degenerate polygon could span the world at high zoom).
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 65536) return [];
  for (let x = tx0; x <= tx1; x++) {
    for (let y = ty0; y <= ty1; y++) {
      const rect = { x0: x / n, y0: y / n, x1: (x + 1) / n, y1: (y + 1) / n };
      if (!rectIntersectsConvex(rect, poly)) continue;
      const cx = (x + 0.5) / n;
      const cy = (y + 0.5) / n;
      found.push({ t: { z, x, y }, d: Math.hypot(cx - focus.x, cy - focus.y) });
    }
  }
  found.sort((a, b) => a.d - b.d);
  const kept = found.slice(0, Math.max(0, maxTiles)).map((f) => f.t);
  kept.sort((a, b) => a.x - b.x || a.y - b.y);
  return kept;
}

/** Tiles a camera needs at its rounded zoom clamped to [minZ, maxZ], at most `maxTiles`. */
export function visibleTiles(cam: RadarCamera, minZ: number, maxZ: number, maxTiles: number): TileCoord[] {
  const poly = cam.footprint();
  if (!poly) return [];
  const z = Math.max(minZ, Math.min(maxZ, Math.round(cam.getZoom())));
  const focus =
    cam.unprojectToMercator(cam.width / 2, cam.height * 0.7) ??
    cam.unprojectToMercator(cam.width / 2, cam.height) ?? {
      x: (poly[2].x + poly[3].x) / 2,
      y: (poly[2].y + poly[3].y) / 2,
    };
  return selectTiles(poly, z, focus, maxTiles);
}

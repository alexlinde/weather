/**
 * Which slippy tiles a view needs, bounded.
 *
 * The old selection took every tile in the lng/lat bounding box of the visible
 * ground. Under a 3D pitch that box explodes: at pitch 70° on a phone the top
 * of the screen sees ground ~18 screen heights away, and the box held up to
 * ~700 z7/z8 tiles (a mesh per level and an atlas texture each per frame) —
 * the iOS out-of-memory path. Here a tile must intersect the actual visible
 * ground quadrilateral, and there are at most `maxTiles`: the 2D map keeps the
 * nearest to the focus point (the ground under the lower middle of the screen);
 * 3D, volume and the basemap take coarser tiles with distance (`lodTiles`), so
 * the far horizon stays covered.
 */
import type { RadarCamera } from './RadarCamera';
import type { TileCoord } from './types';

export interface MercPoint {
  x: number;
  y: number;
}

/** Visible radar tiles per view mode (atlas tiles are up to 1.25 MB each, ×2 frames on screen). */
export const MAX_VISIBLE_RADAR_TILES = {
  mobile: { composite: 32, '3d': 20, volume: 16 },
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

/** Mercator rect of a tile. */
export function tileRect(t: TileCoord): { x0: number; y0: number; x1: number; y1: number } {
  const n = 2 ** t.z;
  return { x0: t.x / n, y0: t.y / n, x1: (t.x + 1) / n, y1: (t.y + 1) / n };
}

/** A tile is split when it falls short of the zoom its distance calls for by more than this. */
const LOD_SPLIT = 0.5;
/** Zoom levels lost per doubling of the distance: 1 keeps the sharpness on screen even; steeper ones only to fit a cap. */
const LOD_FALLOFFS = [1, 1.25, 1.5, 2, 3];

/**
 * Tiles for a tilted view, coarser with distance: the camera's rounded zoom at the
 * screen center and nearer, one level less each time the distance doubles, so a tile
 * covers about the same screen width everywhere. The whole visible ground is always
 * covered: where that takes more than `maxTiles`, the distance gets coarser faster.
 * Tiles outside `bounds` (mercator) are left out. Sorted, so the set key is stable.
 */
export function lodTiles(
  cam: RadarCamera,
  minZ: number,
  maxZ: number,
  maxTiles: number,
  bounds?: { x0: number; y0: number; x1: number; y1: number },
): TileCoord[] {
  const poly = cam.footprint();
  if (!poly) return [];
  const top = Math.max(minZ, Math.min(maxZ, Math.round(cam.getZoom())));
  const eye = cam.eye();

  interface Node {
    t: TileCoord;
    /** log2 of the distance to the camera, 0 at the screen center. */
    far: number;
  }
  const node = (t: TileCoord): Node | null => {
    const r = tileRect(t);
    if (bounds && (r.x1 <= bounds.x0 || r.x0 >= bounds.x1 || r.y1 <= bounds.y0 || r.y0 >= bounds.y1)) return null;
    if (!rectIntersectsConvex(r, poly)) return null;
    const dx = Math.max(r.x0 - eye.x, 0, eye.x - r.x1);
    const dy = Math.max(r.y0 - eye.y, 0, eye.y - r.y1);
    return { t, far: Math.max(0, Math.log2(Math.hypot(dx, dy, eye.h) / eye.distance)) };
  };
  const roots = selectTiles(poly, minZ, poly[3], maxTiles).map(node).filter((n) => n !== null);

  let tiles: TileCoord[] = [];
  for (const falloff of LOD_FALLOFFS) {
    const lack = (n: Node) => top - falloff * n.far - n.t.z;
    const open = [...roots];
    let capped = false;
    tiles = [];
    while (open.length > 0) {
      // The tile that falls short most first, so a cap that can't be met leaves the set even.
      let i = 0;
      for (let k = 1; k < open.length; k++) if (lack(open[k]) > lack(open[i])) i = k;
      const [n] = open.splice(i, 1);
      if (n.t.z >= top || lack(n) <= LOD_SPLIT) {
        tiles.push(n.t);
        continue;
      }
      const { z, x, y } = n.t;
      const children = [0, 1, 2, 3]
        .map((c) => node({ z: z + 1, x: x * 2 + (c & 1), y: y * 2 + (c >> 1) }))
        .filter((c) => c !== null);
      if (tiles.length + open.length + children.length <= maxTiles) {
        open.push(...children);
      } else {
        capped = true;
        tiles.push(n.t);
      }
    }
    if (!capped) break;
  }
  return tiles.sort((a, b) => a.z - b.z || a.x - b.x || a.y - b.y);
}

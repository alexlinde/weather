import { describe, expect, it, jest } from '@jest/globals';

import { RadarCamera } from './RadarCamera';
import { RequestLimiter } from './requestLimiter';
import { lodTiles, MAX_VISIBLE_BASEMAP_TILES, MAX_VISIBLE_RADAR_TILES, rectIntersectsConvex, visibleTiles } from './tileSelection';

const mockPendingFetches: { z: number; x: number; y: number; signal?: AbortSignal; resolve: (v: unknown) => void }[] = [];

jest.mock('./decode', () => ({
  ATLAS_WIDTH: 256,
  BAND_BYTES: 256 * 256,
  COMPOSITE_HEIGHT: 256,
  loadAtlasTexels: (_api: string, _f: unknown, z: number, x: number, y: number, signal?: AbortSignal) =>
    new Promise<unknown>((resolve) => {
      mockPendingFetches.push({ z, x, y, signal, resolve });
      signal?.addEventListener('abort', () => resolve(null));
    }),
  loadProductTexels: () => Promise.resolve(null),
  loadMotionTexels: () => Promise.resolve(null),
  loadOverviewTexels: () => Promise.resolve(null),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { atlasLayout, atlasRow, TileTextureCache, buildPageTable, isDisposedTexture } = require('./RadarScene') as typeof import('./RadarScene');

const tick = () => new Promise((r) => setTimeout(r, 0));

function phoneCam(zoom: number, pitch: number, w = 430, h = 932): RadarCamera {
  const c = new RadarCamera();
  c.setViewport(w, h, 3);
  c.jumpTo({ center: { lng: -97.5, lat: 35.5 }, zoom, pitch, bearing: 30 });
  return c;
}

describe('visible tile selection (3D memory bound)', () => {
  it('caps a pitched phone view that used to need ~700 tiles', () => {
    const cap = MAX_VISIBLE_RADAR_TILES.mobile['3d'];
    for (const zoom of [6, 7, 8, 9]) {
      const tiles = visibleTiles(phoneCam(zoom, 70), 3, 8, cap);
      expect(tiles.length).toBeGreaterThan(0);
      expect(tiles.length).toBeLessThanOrEqual(cap);
    }
  });

  it('keeps the tiles under the lower screen (near the viewer) when capping', () => {
    const cam = phoneCam(8, 70);
    const tiles = visibleTiles(cam, 3, 8, 12);
    const m = cam.unprojectToMercator(215, 932 * 0.85)!;
    const n = 2 ** 8;
    expect(tiles).toContainEqual({ z: 8, x: Math.floor(m.x * n), y: Math.floor(m.y * n) });
  });

  it('a flat view keeps every tile on screen (no change for 2D)', () => {
    const cam = phoneCam(7, 0);
    const tiles = visibleTiles(cam, 3, 8, 1000);
    // Every screen sample's tile is in the set.
    const n = 2 ** 7;
    for (let sx = 0; sx <= 430; sx += 43) {
      for (let sy = 0; sy <= 932; sy += 93.2) {
        const m = cam.unprojectToMercator(sx, sy)!;
        expect(tiles).toContainEqual({ z: 7, x: Math.floor(m.x * n), y: Math.floor(m.y * n) });
      }
    }
    expect(tiles.length).toBeLessThanOrEqual(MAX_VISIBLE_RADAR_TILES.mobile.composite);
  });

  it('caps basemap tiles under pitch too', () => {
    expect(lodTiles(phoneCam(9, 70), 2, 16, MAX_VISIBLE_BASEMAP_TILES.mobile).length).toBeLessThanOrEqual(
      MAX_VISIBLE_BASEMAP_TILES.mobile,
    );
  });

  it('rect / convex polygon overlap', () => {
    const tri = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    expect(rectIntersectsConvex({ x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.2 }, tri)).toBe(true);
    expect(rectIntersectsConvex({ x0: 0.8, y0: 0.8, x1: 0.9, y1: 0.9 }, tri)).toBe(false);
  });
});

describe('tiles of a tilted view (coarser with distance)', () => {
  const at = (tiles: { z: number; x: number; y: number }[], m: { x: number; y: number }) =>
    tiles.filter((t) => Math.floor(m.x * 2 ** t.z) === t.x && Math.floor(m.y * 2 ** t.z) === t.y);

  it.each([
    ['3d', 6, 70],
    ['3d', 7, 65],
    ['3d', 8, 70],
    ['3d', 10, 70],
    ['volume', 7.4, 70],
    ['volume', 8, 70],
  ] as const)('%s at zoom %s, pitch %s: one tile for every visible ground point, within the cap', (mode, zoom, pitch) => {
    const cam = phoneCam(zoom, pitch);
    const cap = MAX_VISIBLE_RADAR_TILES.mobile[mode];
    const tiles = lodTiles(cam, 3, 8, cap);
    expect(tiles.length).toBeLessThanOrEqual(cap);
    // From just under the horizon to the bottom edge.
    for (let sy = 40; sy <= 931; sy += 27) {
      for (let sx = 1; sx < 430; sx += 39) {
        const m = cam.unprojectToMercator(sx, sy);
        if (m) expect(at(tiles, m)).toHaveLength(1);
      }
    }
    // Full sharpness from the screen center down, coarser at the top.
    const top = Math.min(8, Math.round(zoom));
    expect(at(tiles, cam.unprojectToMercator(215, 600)!)[0].z).toBe(top);
    expect(at(tiles, cam.unprojectToMercator(215, 40)!)[0].z).toBeLessThan(top);
  });

  it('is the plain tile set for a flat view', () => {
    for (const zoom of [5, 6.6, 8]) {
      const cam = phoneCam(zoom, 0);
      expect(lodTiles(cam, 3, 8, 20)).toEqual(visibleTiles(cam, 3, 8, 20));
    }
  });

  it('leaves out tiles outside the radar area', () => {
    const cam = phoneCam(6, 70);
    const all = lodTiles(cam, 3, 8, 20);
    const m = cam.unprojectToMercator(215, 466)!;
    const west = lodTiles(cam, 3, 8, 20, { x0: 0, y0: 0, x1: m.x, y1: 1 });
    expect(west.length).toBeGreaterThan(0);
    expect(west.length).toBeLessThan(all.length);
    expect(west.every((t) => t.x / 2 ** t.z < m.x)).toBe(true);
  });

  it('the volume lookup names the column and coarseness of the tile over each cell', () => {
    // z5 tile (2, 2) beside two z6 tiles of its right-hand neighbour.
    const tiles = [{ z: 5, x: 2, y: 2 }, { z: 6, x: 6, y: 4 }, { z: 6, x: 6, y: 5 }];
    const { image } = buildPageTable(tiles, 6, 4, 4, 4, 2);
    const cell = (x: number, y: number) => [...(image.data as Uint8Array).slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 3)];
    expect([cell(0, 0), cell(1, 1)]).toEqual([[0, 1, 255], [0, 1, 255]]);
    expect(cell(2, 0)).toEqual([1, 0, 255]);
    expect(cell(2, 1)).toEqual([2, 0, 255]);
    expect(cell(3, 0)).toEqual([0, 0, 0]);
  });
});

describe('RequestLimiter', () => {
  it('runs at most max tasks and skips queued tasks that were aborted', async () => {
    const lim = new RequestLimiter(2);
    const resolvers: (() => void)[] = [];
    let started = 0;
    const task = () =>
      new Promise<number>((r) => {
        started += 1;
        resolvers.push(() => r(1));
      });
    const ctrl = new AbortController();
    const p1 = lim.run(task);
    lim.run(task);
    const p3 = lim.run(task, ctrl.signal);
    const p4 = lim.run(task);
    expect(started).toBe(2);
    ctrl.abort();
    resolvers[0]();
    await p1;
    await tick();
    expect(await p3).toBeNull();
    expect(started).toBe(3); // p3 skipped, p4 started
    resolvers[2]();
    expect(await p4).toBe(1);
  });

  it('front and prioritize go ahead of the queue', async () => {
    const lim = new RequestLimiter(1);
    const order: string[] = [];
    const task = (name: string) => async () => {
      order.push(name);
      return name;
    };
    const c = new AbortController();
    const all = [
      lim.run(task('a')),
      lim.run(task('b')),
      lim.run(task('c'), c.signal),
      lim.run(task('front'), undefined, true),
    ];
    lim.prioritize(c.signal);
    lim.prioritize(new AbortController().signal); // unknown: no-op
    await Promise.all(all);
    expect(order).toEqual(['a', 'c', 'front', 'b']);
  });
});

describe('atlasLayout', () => {
  const bands = (n: number) => {
    const d = new Uint8Array(n * 65536);
    for (let r = 0; r < n * 256; r++) d.fill(r % 251, r * 256, (r + 1) * 256);
    return d;
  };

  it('keeps one column while it fits', () => {
    const d = bands(16);
    expect(atlasLayout(d, 4096)).toEqual({ data: d, width: 256, height: 4096 });
    expect(atlasLayout(bands(20), 16384).height).toBe(5120);
  });

  it.each([19, 20])('puts %i bands side by side for a 4096 GPU, every row readable at its place', (n) => {
    const d = bands(n);
    const l = atlasLayout(d, 4096);
    expect([l.width, l.height]).toEqual([512, 2560]);
    for (const r of [0, 255, 2559, 2560, n * 256 - 1]) {
      expect(atlasRow(l, r)).toEqual(d.subarray(r * 256, (r + 1) * 256));
      expect(atlasRow({ data: d, width: 256, height: n * 256 }, r)).toEqual(d.subarray(r * 256, (r + 1) * 256));
    }
  });
});

describe('TileTextureCache memory', () => {
  const frame = (i: number) => ({ timestamp: `2026-12-12T00:${String(i).padStart(2, '0')}:00Z` });

  function cache(max: number, wanted?: (z: number, x: number, y: number) => boolean, maxBytes?: number) {
    return new TileTextureCache({
      kind: 'atlas',
      apiBase: 'http://x',
      onLoad: () => {},
      maxTextures: max,
      maxBytes,
      limiter: new RequestLimiter(100),
      wanted,
    });
  }

  async function arrive() {
    for (const f of mockPendingFetches.splice(0)) f.resolve(new Uint8Array(256 * 2048));
    await tick();
    await tick();
  }

  it('counts bytes, evicts LRU but never the pinned on-screen frames, and flags disposed textures', async () => {
    const c = cache(2);
    const tiles = [{ z: 8, x: 1, y: 1 }];
    c.pinKeys([frame(0), frame(1)], tiles);
    void c.load(frame(0), 8, 1, 1);
    void c.load(frame(1), 8, 1, 1);
    await arrive();
    const t0 = c.get(frame(0), 8, 1, 1)!;
    const t1 = c.get(frame(1), 8, 1, 1)!;
    expect(c.bytes).toBe(2 * 256 * 2048);
    // A prefetch arrives: the cache is full of pinned tiles, so it stays over cap rather than evict them.
    void c.load(frame(2), 8, 1, 1);
    await arrive();
    expect(c.has(frame(0), 8, 1, 1)).toBe(true);
    expect(c.has(frame(1), 8, 1, 1)).toBe(true);
    // Unpinned: the least recently used goes, and is marked disposed.
    c.unpinAll();
    void c.load(frame(3), 8, 1, 1);
    await arrive();
    expect(c.size).toBe(2);
    expect(c.bytes).toBe(2 * 256 * 2048);
    // The prefetch that found no room was dropped; then one of the old frames went, flagged disposed.
    expect(c.has(frame(2), 8, 1, 1)).toBe(false);
    expect(c.has(frame(3), 8, 1, 1)).toBe(true);
    expect([isDisposedTexture(t0), isDisposedTexture(t1)].filter(Boolean)).toHaveLength(1);
  });

  it('limits atlas tiles by bytes: tiles without echo cost nothing, tall ones push out the oldest', async () => {
    const band = 256 * 256;
    const c = cache(100, undefined, 10 * band);
    const put = async (i: number, texels: number) => {
      void c.load(frame(i), 8, 1, 1);
      mockPendingFetches.splice(0).forEach((f) => f.resolve(new Uint8Array(texels)));
      await tick();
      await tick();
    };
    expect(c.framesThatFit(1)).toBe(0); // nothing loaded: assumes full tiles
    await put(0, 6 * band);
    expect(c.framesThatFit(1)).toBe(1);
    for (let i = 1; i <= 20; i++) await put(i, 1);
    expect(c.size).toBe(21);
    expect(c.framesThatFit(1)).toBeGreaterThan(30);
    const empty = c.get(frame(1), 8, 1, 1)!;
    expect([empty.image.width, empty.image.height]).toEqual([1, 1]);
    expect(c.sampleAt(frame(1), 8, 1, 1, 0.7, 0.7)).toBe(0);
    await put(30, 6 * band);
    expect(c.has(frame(0), 8, 1, 1)).toBe(false);
    expect(c.get(frame(30), 8, 1, 1)!.image.height).toBe(6 * 256);
    expect(c.bytes).toBeLessThanOrEqual(10 * band);
  });

  it('reads the strongest level above a point, in one or two columns', async () => {
    const band = 256 * 256;
    const data = new Uint8Array(6 * band);
    const at = 10 * 256 + 20; // row 10, column 20
    data[band + at] = 90;
    data[4 * band + at] = 140;
    data[5 * band + at] = 60;
    data[5 * band + at + 1] = 200; // the pixel beside it
    for (const maxTextureSize of [16384, 1024]) {
      const c = new TileTextureCache({
        kind: 'atlas',
        apiBase: 'http://x',
        onLoad: () => {},
        maxTextures: 10,
        maxTextureSize: () => maxTextureSize,
        limiter: new RequestLimiter(100),
      });
      void c.load(frame(0), 8, 1, 1);
      mockPendingFetches.splice(0).forEach((f) => f.resolve(data.slice()));
      await tick();
      await tick();
      expect(c.get(frame(0), 8, 1, 1)!.image.width).toBe(maxTextureSize > 2048 ? 256 : 512);
      expect(c.sampleAt(frame(0), 8, 1, 1, 20 / 255, 10 / 255)).toBe(140);
      expect(c.sampleAt(frame(0), 8, 1, 1, 0.9, 0.9)).toBe(0);
    }
  });

  it('asks for no 3D tiles of a frame without its levels', async () => {
    const c = cache(10);
    const bare = { ...frame(0), has_volume: false };
    expect(c.available(bare)).toBe(false);
    expect(await c.load(bare, 8, 1, 1)).toBeNull();
    expect(mockPendingFetches).toHaveLength(0);
    expect(c.available({ ...frame(1), has_volume: true })).toBe(true);
  });

  it('drops tiles the view no longer wants and aborts their fetches', async () => {
    let wantedX = 1;
    const c = cache(10, (_z, x) => x === wantedX);
    void c.load(frame(0), 8, 1, 1);
    void c.load(frame(0), 8, 2, 1);
    wantedX = 2;
    c.abortUnwanted((_z, x) => x === wantedX);
    expect(mockPendingFetches.find((f) => f.x === 1)?.signal?.aborted).toBe(true);
    await arrive();
    expect(c.has(frame(0), 8, 1, 1)).toBe(false);
    expect(c.has(frame(0), 8, 2, 1)).toBe(true);
    wantedX = 3;
    void c.load(frame(1), 8, 2, 1);
    await arrive(); // arrives after the view moved on: not cached
    expect(c.has(frame(1), 8, 2, 1)).toBe(false);
  });
});

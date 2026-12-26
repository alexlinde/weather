/** RadarScene's overview loading: newest at once, the rest after the visible tiles, at most 3 at a time. */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { LinearFilter, NearestFilter } from 'three';

import { RadarCamera } from './RadarCamera';
import type { RadarProduct } from './radarProducts.utils';
import type { TimestampEntry } from './types';

interface MockLoad {
  product: string;
  time: string;
  signal?: AbortSignal;
  finish: (ok?: boolean) => void;
}
const mockTiles: MockLoad[] = [];
const mockOverviews: MockLoad[] = [];

function mockLoad<T>(list: MockLoad[], product: string, time: string, value: () => T, signal?: AbortSignal) {
  return new Promise<T | null>((resolve) => {
    list.push({ product, time, signal, finish: (ok = true) => resolve(ok ? value() : null) });
    signal?.addEventListener('abort', () => resolve(null));
  });
}

jest.mock('./decode', () => ({
  ATLAS_WIDTH: 256,
  BAND_BYTES: 256 * 256,
  COMPOSITE_HEIGHT: 256,
  loadAtlasTexels: (_a: string, f: { timestamp: string }, _z: number, _x: number, _y: number, s?: AbortSignal) =>
    mockLoad(mockTiles, 'atlas', f.timestamp, () => new Uint8Array(256 * 2048), s),
  loadProductTexels: (_a: string, p: string, f: { timestamp: string }, _z: number, _x: number, _y: number, s?: AbortSignal) =>
    mockLoad(mockTiles, p, f.timestamp, () => new Uint8Array(256 * 256), s),
  loadMotionTexels: () => Promise.resolve(null),
  loadOverviewTexels: (_a: string, f: { timestamp: string }, _factor: number, p: string, s?: AbortSignal) =>
    mockLoad(
      mockOverviews,
      p,
      f.timestamp,
      () => ({ data: new Uint8Array(4), width: 2, height: 2, bounds: { west: -130, south: 20, east: -60, north: 55 } }),
      s,
    ),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { RadarScene, OVERVIEW_REST_MAX_WAIT_MS } = require('./RadarScene') as typeof import('./RadarScene');

const MESH = { id: 'MESH', ramp: [], interpolate: 'none' } as unknown as RadarProduct;
const TYPE = {
  id: 'preciptype', ramp: [], interpolate: 'none', categories: [{ codes: [3], label: 'Snow', r: 0, g: 0, b: 255 }],
} as unknown as RadarProduct;
jest.mock('./radarProducts.utils', () => ({
  ...(jest.requireActual('./radarProducts.utils') as object),
  buildProductLut: () => new Uint8Array(256 * 4),
}));

const time = (i: number) => `2026-12-12T00:${String(i).padStart(2, '0')}:00Z`;
const frames = (from: number, to: number): TimestampEntry[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    timestamp: time(from + i),
    products: { MESH: 1, preciptype: 1 },
  })) as unknown as TimestampEntry[];

/** Let settled loads propagate (fake timers leave promises alone). */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const requested = (product = 'reflectivity') => mockOverviews.filter((o) => o.product === product).map((o) => o.time);
const pending = () => mockOverviews.filter((o) => !o.signal?.aborted);

let scene: InstanceType<typeof RadarScene>;

function makeScene(sized = true) {
  const camera = new RadarCamera();
  if (sized) {
    camera.setViewport(390, 300, 3);
    camera.jumpTo({ center: { lng: -97.5, lat: 35.5 }, zoom: 7 });
  }
  return new RadarScene({ camera, apiBase: 'http://x', isMobile: true, basemapTemplate: null, requestRepaint: () => {} });
}

/** Finish every tile load, including those the limiter starts on the way. */
async function finishTiles(ok = true) {
  for (let n = 0; n < mockTiles.length; n++) {
    mockTiles[n].finish(ok);
    await flush();
  }
}
/** Finish every overview load in turn; returns the most that ran at once. */
async function finishOverviews(from = 0) {
  let peak = 0;
  for (let n = from; n < mockOverviews.length; n++) {
    peak = Math.max(peak, mockOverviews.length - n);
    mockOverviews[n].finish();
    await flush();
  }
  return peak;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockTiles.length = 0;
  mockOverviews.length = 0;
  scene = makeScene();
});
afterEach(() => {
  scene.dispose();
  jest.useRealTimers();
});

describe('overview prefetch', () => {
  it('loads the newest at once and the rest only after the on-screen tiles, 3 at a time, newest first', async () => {
    scene.setTimestamps(frames(0, 9));
    expect(requested()).toEqual([time(9)]);
    scene.updateVisibleTiles();
    void scene.ensureTextures(9, 0);
    mockOverviews[0].finish();
    await flush();
    expect(mockTiles.length).toBeGreaterThan(0);
    expect(requested()).toEqual([time(9)]);
    mockTiles[0].finish();
    await flush();
    expect(requested()).toEqual([time(9)]); // some tiles are still loading
    await finishTiles();
    expect(requested()).toEqual([time(9), time(8), time(7), time(6)]);
    expect(await finishOverviews(1)).toBe(3);
    expect(requested()).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map(time));
  });

  it('starts the rest when the tiles fail', async () => {
    scene.setTimestamps(frames(0, 4));
    scene.updateVisibleTiles();
    void scene.ensureTextures(4, 0);
    await finishTiles(false);
    expect(requested()).toHaveLength(4);
  });

  it('starts the rest with no visible tiles', async () => {
    scene.dispose();
    scene = makeScene(false);
    scene.setTimestamps(frames(0, 4));
    void scene.ensureTextures(4, 0);
    await flush();
    expect(mockTiles).toHaveLength(0);
    expect(requested()).toHaveLength(4);
  });

  it('starts the rest after a while when the tiles hang or are never requested', async () => {
    scene.setTimestamps(frames(0, 4));
    scene.updateVisibleTiles();
    void scene.ensureTextures(4, 0);
    jest.advanceTimersByTime(OVERVIEW_REST_MAX_WAIT_MS - 1);
    expect(requested()).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(requested()).toHaveLength(4);
  });

  it('the frame on screen goes ahead of the queue', async () => {
    scene.setTimestamps(frames(0, 9));
    void scene.ensureTextures(9, 0); // no visible tiles yet: the rest starts
    await flush();
    expect(requested()).toEqual([9, 8, 7, 6].map(time));
    scene.setAnimation(2, 3, 0);
    expect(requested()).toHaveLength(4); // still at most 3 besides the newest
    mockOverviews[1].finish();
    await flush();
    expect(requested()[4]).toBe(time(2));
    mockOverviews[2].finish();
    await flush();
    expect(requested()[5]).toBe(time(5)); // then the queue goes on
  });

  it('the frame on screen loads even while the rest is held back', () => {
    scene.setTimestamps(frames(0, 9));
    scene.setAnimation(4, 5, 0);
    expect(requested()).toEqual([time(9), time(4)]);
  });
});

describe('overviews no longer needed', () => {
  async function queueRest() {
    scene.setTimestamps(frames(0, 9));
    void scene.ensureTextures(9, 0);
    await flush();
    expect(requested()).toHaveLength(4);
  }

  it('product switch: aborts in-flight loads, never runs queued ones, loads the new product', async () => {
    await queueRest();
    scene.setAnimation(9, 0, 0);
    scene.setProduct(MESH);
    expect(mockOverviews.slice(0, 4).every((o) => o.signal?.aborted)).toBe(true);
    expect(requested('MESH')).toEqual([time(9)]);
    void scene.ensureTextures(9, 0);
    await flush();
    await finishOverviews(4);
    expect(requested()).toHaveLength(4);
    expect(requested('MESH')).toHaveLength(10);
  });

  it('a product switch while held back: the old tiles settling does not release the new product early', async () => {
    scene.setTimestamps(frames(0, 9));
    scene.updateVisibleTiles();
    void scene.ensureTextures(9, 0);
    scene.setAnimation(9, 0, 0);
    scene.setProduct(MESH);
    void scene.ensureTextures(9, 0);
    await flush(); // the reflectivity tiles are aborted, MESH tiles are loading
    expect(requested('MESH')).toEqual([time(9)]);
    await finishTiles();
    expect(requested('MESH')).toHaveLength(4);
    expect(requested()).toEqual([time(9)]);
  });

  it('a categorical product gets nearest-filtered tiles and overviews, the others linear', async () => {
    const made: { kind: string; filter: number }[] = [];
    const record = (kind: string) => () => {
      const holder = scene as unknown as Record<string, { _textures: Map<string, { t: { magFilter: number; minFilter: number } }> }>;
      for (const e of holder[kind]._textures.values()) {
        expect(e.t.minFilter).toBe(e.t.magFilter);
        made.push({ kind, filter: e.t.magFilter });
      }
    };
    const filtersFor = async (product: RadarProduct | null) => {
      made.length = 0;
      mockTiles.length = 0;
      mockOverviews.length = 0;
      scene.setProduct(product);
      void scene.ensureTextures(9, 0);
      await flush();
      await finishTiles();
      await finishOverviews();
      record('_compositeCache')();
      record('_overviewCache')();
      expect(new Set(made.map((m) => m.kind)).size).toBe(2);
      return [...new Set(made.map((m) => m.filter))];
    };
    scene.setTimestamps(frames(0, 9));
    scene.updateVisibleTiles();
    scene.setAnimation(9, 0, 0);
    expect(await filtersFor(TYPE)).toEqual([NearestFilter]);
    expect(await filtersFor(MESH)).toEqual([LinearFilter]);
    expect(await filtersFor(TYPE)).toEqual([NearestFilter]);
    expect(await filtersFor(null)).toEqual([LinearFilter]);
  });

  it('switching back at once loads again (an aborted prefetch is not done)', async () => {
    await queueRest();
    scene.setAnimation(9, 0, 0);
    scene.setProduct(MESH);
    scene.setProduct(null);
    void scene.ensureTextures(9, 0);
    await flush();
    await finishOverviews(4);
    const again = pending().filter((o) => o.product === 'reflectivity').map((o) => o.time);
    expect([...again].sort()).toEqual(frames(0, 9).map((f) => f.timestamp));
  });

  it('refresh: frames that left the loop are dropped, the others still load once', async () => {
    await queueRest(); // 9 now; 8, 7, 6 running; 5 … 0 queued
    scene.setTimestamps(frames(7, 12));
    expect(mockOverviews.find((o) => o.time === time(6))?.signal?.aborted).toBe(true);
    expect(mockOverviews.find((o) => o.time === time(8))?.signal?.aborted).toBe(false);
    expect(requested()).toContain(time(12));
    void scene.ensureTextures(5, 0);
    await flush();
    await finishOverviews();
    expect([...requested()].sort()).toEqual([6, 7, 8, 9, 10, 11, 12].map(time));
  });

  it('an unchanged refresh keeps the held-back overviews', async () => {
    scene.setTimestamps(frames(0, 4));
    scene.setTimestamps(frames(0, 4));
    expect(requested()).toHaveLength(1);
    void scene.ensureTextures(4, 0);
    await flush();
    expect(requested()).toHaveLength(4);
  });

  it('3D stops them; back in 2D they load again', async () => {
    await queueRest();
    scene.setAnimation(9, 0, 0);
    scene.setMode('3d');
    expect(pending()).toHaveLength(0);
    void scene.ensureTextures(9, 0);
    jest.advanceTimersByTime(OVERVIEW_REST_MAX_WAIT_MS);
    await flush();
    expect(mockOverviews).toHaveLength(4);
    scene.setMode('composite');
    expect(mockOverviews).toHaveLength(5);
    void scene.ensureTextures(9, 0);
    await flush();
    await finishOverviews(4);
    expect(pending()).toHaveLength(10);
  });

  it('dispose aborts everything and starts nothing more', async () => {
    await queueRest();
    scene.dispose();
    scene.setAnimation(3, 4, 0);
    jest.advanceTimersByTime(OVERVIEW_REST_MAX_WAIT_MS);
    await flush();
    expect(mockOverviews).toHaveLength(4);
    expect(pending()).toHaveLength(0);
  });
});

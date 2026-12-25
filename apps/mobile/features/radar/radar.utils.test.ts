import { describe, expect, it } from '@jest/globals';

import {
  atlasTileUrl,
  compositeTileUrl,
  formatCoord,
  formatCoordNsew,
  formatFrameAge,
  frameKey,
  LEVEL_HEIGHTS_M,
  NUM_BANDS,
  levelHeightFractions,
  lonLatToOverviewUV,
  motionUrl,
  overviewFactor,
  overviewUrl,
  tileSetMercatorRect,
  tileUvToLonLat,
  tileCacheTarget,
  tileKindForMode,
  lonLatToTileFraction,
  tilePixel,
  overviewPixel,
  productFrameRef,
  productTileUrl,
  haversineKm,
  haversineMi,
  initialBearingDeg,
  compassLabel,
} from './radar.utils';

describe('readout sampling math', () => {
  it('lonLatToTileFraction round-trips with tileUvToLonLat', () => {
    const t = lonLatToTileFraction(-98.3, 39.2, 6)!;
    const back = tileUvToLonLat(t.z, t.x, t.y, t.fx, 1 - t.fy);
    expect(back.lon).toBeCloseTo(-98.3, 6);
    expect(back.lat).toBeCloseTo(39.2, 6);
  });

  it('puts the world corners in tile 0/0', () => {
    const t = lonLatToTileFraction(-180, 85, 3)!;
    expect([t.x, t.y]).toEqual([0, 0]);
    expect(lonLatToTileFraction(0, 90, 3)).toBeNull();
  });

  it('maps fractions to inclusive pixels', () => {
    expect(tilePixel(0, 0)).toEqual({ px: 0, py: 0 });
    expect(tilePixel(1, 1)).toEqual({ px: 255, py: 255 });
    expect(tilePixel(0.5, 0.25)).toEqual({ px: 128, py: 64 });
  });

  it('looks up overview pixels and rejects outside bounds', () => {
    const b = { west: -130, south: 20, east: -60, north: 55 };
    expect(overviewPixel(-130, 55, b, 100, 50)).toEqual({ px: 0, py: 0 });
    expect(overviewPixel(-60, 20, b, 100, 50)).toEqual({ px: 99, py: 49 });
    expect(overviewPixel(-95, 37.5, b, 100, 50)).toEqual({ px: 50, py: 25 });
    expect(overviewPixel(-140, 40, b, 100, 50)).toBeNull();
  });

});

describe('product frame refs and URLs', () => {
  const frame = { timestamp: '2026-12-09T17:52:39Z', rev: 11, motion_rev: 3, products: { mesh: 42 } };

  it('reflectivity uses the frame itself; products their own rev; missing = null', () => {
    expect(productFrameRef(frame, 'reflectivity')).toBe(frame);
    expect(productFrameRef(frame, 'mesh')).toEqual({ timestamp: frame.timestamp, rev: 42, motion_rev: 3 });
    expect(productFrameRef(frame, 'vil')).toBeNull();
    expect(productFrameRef({ timestamp: 't' }, 'vil')).toBeNull();
  });

  it('reflectivity stays on composite-raw; products use product-raw with the product rev', () => {
    expect(productTileUrl('', 'reflectivity', frame, 6, 1, 2)).toBe(
      compositeTileUrl('', frame, 6, 1, 2),
    );
    const ref = productFrameRef(frame, 'mesh')!;
    expect(productTileUrl('http://h', 'mesh', ref, 6, 1, 2)).toBe(
      'http://h/api/radar/product-raw/mesh/2026-12-09T17%3A52%3A39Z/6/1/2.bin?v=42',
    );
  });

  it('overview URLs carry the product and its rev', () => {
    expect(overviewUrl('', { timestamp: 't', rev: 42 }, 4, 'mesh')).toBe(
      '/api/radar/overview-raw/t.bin?factor=4&product=mesh&v=42',
    );
    expect(overviewUrl('', { timestamp: 't', rev: 9 }, 8, 'reflectivity')).toBe(
      '/api/radar/overview-raw/t.bin?factor=8&v=9',
    );
  });
});

describe('geo helpers', () => {
  it('haversine: 1 degree of latitude is ~111.2 km', () => {
    expect(haversineKm(40, -100, 41, -100)).toBeCloseTo(111.2, 0);
    expect(haversineMi(40, -100, 41, -100)).toBeCloseTo(69.1, 0);
    expect(haversineKm(10, 10, 10, 10)).toBe(0);
  });

  it('bearing: cardinal directions', () => {
    expect(initialBearingDeg(0, 0, 1, 0)).toBeCloseTo(0, 6);
    expect(initialBearingDeg(0, 0, 0, 1)).toBeCloseTo(90, 6);
    expect(initialBearingDeg(0, 0, -1, 0)).toBeCloseTo(180, 6);
    expect(initialBearingDeg(0, 0, 0, -1)).toBeCloseTo(270, 6);
  });

  it('compass label has 16 points and wraps', () => {
    expect(compassLabel(0)).toBe('N');
    expect(compassLabel(359)).toBe('N');
    expect(compassLabel(90)).toBe('E');
    expect(compassLabel(202.5)).toBe('SSW');
    expect(compassLabel(315)).toBe('NW');
    expect(compassLabel(-90)).toBe('W');
  });
});

describe('level heights', () => {
  it('are the MRMS level names in km', () => {
    // LEVELS_3D in backend/tiles.py.
    const names = [
      '00.50', '00.75', '01.00', '01.50', '02.00', '02.50', '03.00', '03.50', '04.00', '04.50',
      '05.00', '06.00', '07.00', '08.00', '09.00', '10.00', '11.00', '13.00', '15.00', '18.00',
    ];
    expect([...LEVEL_HEIGHTS_M]).toEqual(names.map((n) => parseFloat(n) * 1000));
  });

  it('normalise to the top level', () => {
    const f = levelHeightFractions();
    expect(f).toHaveLength(NUM_BANDS);
    expect(f[NUM_BANDS - 1]).toBe(1);
    expect(f[0]).toBeCloseTo(500 / 18000);
    for (let i = 1; i < f.length; i++) expect(f[i]).toBeGreaterThan(f[i - 1]);
  });
});

describe('tile URLs', () => {
  const frame = { timestamp: '2026-12-08T23:08:36Z', rev: 1765235316000, motion_rev: 42 };

  it('carry the frame rev so rebuilt frames bypass immutable caches', () => {
    expect(compositeTileUrl('http://h', frame, 4, 3, 6)).toBe(
      'http://h/api/radar/composite-raw/2026-12-08T23%3A08%3A36Z/4/3/6.bin?v=1765235316000',
    );
    expect(atlasTileUrl('', frame, 5, 1, 2)).toBe(
      '/api/radar/levels-raw/2026-12-08T23%3A08%3A36Z/5/1/2.bin?v=1765235316000',
    );
    expect(motionUrl('', frame)).toBe('/api/radar/motion-raw/2026-12-08T23%3A08%3A36Z.bin?v=42');
  });

  it('omit the query without a rev', () => {
    expect(compositeTileUrl('', { timestamp: 't' }, 4, 0, 0)).toBe('/api/radar/composite-raw/t/4/0/0.bin');
  });

  it('frame keys change with the rev', () => {
    expect(frameKey({ timestamp: 't', rev: 1 })).not.toBe(frameKey({ timestamp: 't', rev: 2 }));
    expect(frameKey({ timestamp: 't' })).toBe('t@0');
  });
});

describe('tileCacheTarget', () => {
  it('fits the whole loop for composite tiles', () => {
    expect(tileCacheTarget({ kind: 'composite', visibleTiles: 12, frameCount: 30, isMobile: false })).toBe(360);
    expect(tileCacheTarget({ kind: 'composite', visibleTiles: 12, frameCount: 30, isMobile: true })).toBe(360);
  });

  it('caps composite tiles', () => {
    expect(tileCacheTarget({ kind: 'composite', visibleTiles: 40, frameCount: 30, isMobile: true })).toBe(450);
    expect(tileCacheTarget({ kind: 'composite', visibleTiles: 40, frameCount: 30, isMobile: false })).toBe(900);
  });

  it('aims for the whole loop for atlas tiles too (their bytes are capped apart)', () => {
    expect(tileCacheTarget({ kind: 'atlas', visibleTiles: 12, frameCount: 30, isMobile: false })).toBe(360);
    expect(tileCacheTarget({ kind: 'atlas', visibleTiles: 20, frameCount: 30, isMobile: true })).toBe(300);
    expect(tileCacheTarget({ kind: 'atlas', visibleTiles: 1, frameCount: 10, isMobile: true })).toBe(24);
  });

  it('maps modes to tile kinds', () => {
    expect(tileKindForMode('composite')).toBe('composite');
    expect(tileKindForMode('3d')).toBe('atlas');
    expect(tileKindForMode('volume')).toBe('atlas');
  });
});

describe('overview', () => {
  // Server bounds for factor 8 on the 0.01° MRMS grid (outer edges, padded last row).
  const b = { west: -130, east: -60, north: 55, south: 55 - 438 * 0.08 };

  it('picks a coarser raster on mobile', () => {
    expect(overviewFactor(true)).toBe(8);
    expect(overviewFactor(false)).toBe(4);
  });

  it('builds a versioned URL', () => {
    expect(overviewUrl('', { timestamp: 't', rev: 9 }, 8)).toBe('/api/radar/overview-raw/t.bin?factor=8&v=9');
    expect(overviewUrl('', { timestamp: 't' }, 4)).toBe('/api/radar/overview-raw/t.bin?factor=4');
  });

  it('maps lon/lat to texel centres of the max-pooled blocks', () => {
    // Block (row 10, col 20) spans cells 80..87 × 160..167; its centre:
    const lon = -130 + (20 + 0.5) * 0.08;
    const lat = 55 - (10 + 0.5) * 0.08;
    const uv = lonLatToOverviewUV(lon, lat, b);
    expect(uv).not.toBeNull();
    expect(uv!.u * 875).toBeCloseTo(20.5, 6);
    expect(uv!.v * 438).toBeCloseTo(10.5, 6);
  });

  it('is north-first and null outside', () => {
    expect(lonLatToOverviewUV(-130, 55, b)).toEqual({ u: 0, v: 0 });
    expect(lonLatToOverviewUV(-140, 40, b)).toBeNull();
    expect(lonLatToOverviewUV(-100, 60, b)).toBeNull();
  });

  it('tile uv → lon/lat matches slippy-map tile edges', () => {
    // z4 tile (3, 6): NW corner is uv (0, 1).
    const nw = tileUvToLonLat(4, 3, 6, 0, 1);
    expect(nw.lon).toBeCloseTo(-112.5, 9);
    expect(nw.lat).toBeCloseTo(40.979898, 5);
    // z=0 with uv = world mercator (background mesh) round-trips the same point.
    const mx = 3 / 16;
    const my = 6 / 16;
    const w = tileUvToLonLat(0, 0, 0, mx, 1 - my);
    expect(w.lon).toBeCloseTo(nw.lon, 9);
    expect(w.lat).toBeCloseTo(nw.lat, 9);
  });

  it('computes the mercator rect of the visible tile set', () => {
    const rect = tileSetMercatorRect([
      { z: 4, x: 3, y: 6 },
      { z: 4, x: 4, y: 5 },
    ]);
    expect(rect).toEqual([3 / 16, 5 / 16, 5 / 16, 7 / 16]);
    expect(tileSetMercatorRect([])).toBeNull();
  });
});

describe('formatFrameAge', () => {
  const t0 = Date.parse('2026-01-01T12:00:00Z');
  const at = (sec: number) => formatFrameAge('2026-01-01T12:00:00Z', t0 + sec * 1000);
  it('reads now for fresh or future frames', () => {
    expect(at(0)).toBe('now');
    expect(at(60)).toBe('now');
    expect(at(-30)).toBe('now');
  });
  it('formats minutes and hours', () => {
    expect(at(120)).toBe('2 min ago');
    expect(at(10 * 60)).toBe('10 min ago');
    expect(at(64 * 60)).toBe('1 h 4 min ago');
    expect(at(120 * 60)).toBe('2 h ago');
  });
  it('is empty for missing or bad input', () => {
    expect(formatFrameAge(null, t0)).toBe('');
    expect(formatFrameAge('nope', t0)).toBe('');
  });
});

describe('readout precision', () => {
  it('formats coordinates with 2 decimals, 3 past z9', () => {
    expect(formatCoord(35.12345, -96.98765, 7)).toBe('35.12, -96.99');
    expect(formatCoord(35.12345, -96.98765, 9)).toBe('35.12, -96.99');
    expect(formatCoord(35.12345, -96.98765, 9.5)).toBe('35.123, -96.988');
  });

  it('spells out the hemispheres for a shared image, longitude wrapped', () => {
    expect(formatCoordNsew(39.1, -94.58, 7)).toBe('39.10°N, 94.58°W');
    expect(formatCoordNsew(-33.8688, 151.2093, 9.5)).toBe('33.869°S, 151.209°E');
    expect(formatCoordNsew(52, 181, 7)).toBe('52.00°N, 179.00°W');
  });
});

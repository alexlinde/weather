import { describe, expect, it } from '@jest/globals';

import {
  atlasTileUrl,
  compositeTileUrl,
  frameKey,
  LEVEL_HEIGHTS_M,
  levelHeightFractions,
  motionUrl,
  tileCacheTarget,
  tileKindForMode,
} from './radar.utils';

describe('level heights', () => {
  it('are the MRMS level names in km', () => {
    const names = ['00.50', '01.00', '01.50', '02.50', '04.00', '07.00', '10.00', '19.00'];
    expect([...LEVEL_HEIGHTS_M]).toEqual(names.map((n) => parseFloat(n) * 1000));
  });

  it('normalise to the top level', () => {
    const f = levelHeightFractions();
    expect(f).toHaveLength(8);
    expect(f[7]).toBe(1);
    expect(f[0]).toBeCloseTo(500 / 19000);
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
      '/api/radar/atlas-raw/2026-12-08T23%3A08%3A36Z/5/1/2.bin?v=1765235316000',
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

  it('keeps the 6-frame window for atlas tiles', () => {
    expect(tileCacheTarget({ kind: 'atlas', visibleTiles: 12, frameCount: 30, isMobile: false })).toBe(72);
    expect(tileCacheTarget({ kind: 'atlas', visibleTiles: 20, frameCount: 30, isMobile: true })).toBe(80);
    expect(tileCacheTarget({ kind: 'atlas', visibleTiles: 1, frameCount: 30, isMobile: true })).toBe(24);
  });

  it('maps modes to tile kinds', () => {
    expect(tileKindForMode('composite')).toBe('composite');
    expect(tileKindForMode('3d')).toBe('atlas');
    expect(tileKindForMode('volume')).toBe('atlas');
  });
});

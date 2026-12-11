import { describe, it, expect } from '@jest/globals';

import { cameraForBounds, lngLatToMercator, TILE_SIZE } from './mercator';
import { parseRadarParams, radarHref, radarRouteParams, resolveAlertTarget } from './radarRoute.utils';

describe('parseRadarParams', () => {
  it('reads lat, lon, z, product and alert', () => {
    expect(parseRadarParams({ lat: '39.32', lon: '-120.18', z: '8.5', product: 'MESH', alert: 'urn:oid:2.49.0.1.840.0.abc' })).toEqual({
      center: { lng: -120.18, lat: 39.32 },
      zoom: 8.5,
      product: 'MESH',
      alertId: 'urn:oid:2.49.0.1.840.0.abc',
    });
  });

  it('drops invalid values and clamps zoom', () => {
    expect(parseRadarParams({ lat: 'abc', lon: '-120', z: '40', product: 'bad id!' })).toEqual({ zoom: 11 });
    expect(parseRadarParams({ lat: '95', lon: '10' })).toEqual({});
    expect(parseRadarParams({ lat: '40' })).toEqual({}); // lon missing
    expect(parseRadarParams({ z: '0' })).toEqual({ zoom: 2.5 });
    expect(parseRadarParams({ alert: '' })).toEqual({});
  });

  it('takes the first of repeated params', () => {
    expect(parseRadarParams({ lat: ['10', '20'], lon: ['30', '40'] }).center).toEqual({ lng: 30, lat: 10 });
  });
});

describe('radarRouteParams / radarHref', () => {
  it('rounds and round-trips through the parser', () => {
    const view = { center: { lng: -120.123456, lat: 39.987654 }, zoom: 7.12345, product: 'VIL' };
    const params = radarRouteParams(view);
    expect(params).toEqual({ lat: '39.9877', lon: '-120.1235', z: '7.12', product: 'VIL' });
    const back = parseRadarParams(params);
    expect(back.center?.lat).toBeCloseTo(39.9877, 4);
    expect(back.zoom).toBe(7.12);
    expect(back.product).toBe('VIL');
  });

  it('builds hrefs and encodes alert ids', () => {
    expect(radarHref({})).toBe('/radar');
    expect(radarHref({ alertId: 'urn:oid:1.2&x' })).toBe('/radar?alert=urn%3Aoid%3A1.2%26x');
  });
});

describe('resolveAlertTarget (fit to alert)', () => {
  const warning = {
    id: 'w1',
    polygons: [
      [
        [
          [-100, 35],
          [-99, 35],
          [-99, 36],
          [-100, 36],
          [-100, 35],
        ],
      ],
    ],
  };

  it('fits to the warning polygon', () => {
    expect(resolveAlertTarget('w1', [warning], { lng: 0, lat: 0 })).toEqual({
      kind: 'bounds',
      bounds: { west: -100, south: 35, east: -99, north: 36 },
    });
  });

  it('falls back to the location for an alert without a polygon', () => {
    expect(resolveAlertTarget('watch', [warning], { lng: -120, lat: 39 })).toEqual({
      kind: 'point',
      center: { lng: -120, lat: 39 },
    });
    expect(resolveAlertTarget('watch', [warning], null)).toBeNull();
  });
});

describe('cameraForBounds', () => {
  it('centers on the box and fits it inside the padded viewport', () => {
    const b = { west: -100, south: 35, east: -99, north: 36 };
    const { center, zoom } = cameraForBounds(b, 400, 300, { padding: 20, maxZoom: 20 });
    expect(center.lng).toBeCloseTo(-99.5, 6);
    expect(center.lat).toBeGreaterThan(35);
    expect(center.lat).toBeLessThan(36);
    const nw = lngLatToMercator(-100, 36);
    const se = lngLatToMercator(-99, 35);
    const world = TILE_SIZE * 2 ** zoom;
    const w = (se.x - nw.x) * world;
    const h = (se.y - nw.y) * world;
    // The limiting dimension fills the padded viewport exactly; the other fits.
    expect(Math.max(w / 360, h / 260)).toBeCloseTo(1, 6);
    expect(w).toBeLessThanOrEqual(360 + 1e-6);
    expect(h).toBeLessThanOrEqual(260 + 1e-6);
  });

  it('clamps zoom for tiny and huge boxes', () => {
    expect(cameraForBounds({ west: 1, south: 1, east: 1, north: 1 }, 400, 300).zoom).toBe(10);
    expect(cameraForBounds({ west: -170, south: -80, east: 170, north: 80 }, 400, 300).zoom).toBe(2.5);
  });
});

describe('dashboard gestures', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { panPointers } = require('./useRadarGestures') as typeof import('./useRadarGestures');
  it('needs two fingers to pan the native dashboard map, one elsewhere', () => {
    expect(panPointers('page', 'ios')).toBe(2);
    expect(panPointers('page', 'web')).toBe(1);
    expect(panPointers('map', 'ios')).toBe(1);
  });
});

describe('cameraForBounds with per-side padding', () => {
  it('centers the box in the area left free by the chrome', () => {
    const b = { west: -100, south: 35, east: -99, north: 36 };
    const pad = { top: 60, right: 20, bottom: 300, left: 20 };
    const { center, zoom } = cameraForBounds(b, 400, 800, { padding: pad, maxZoom: 20 });
    const c = lngLatToMercator(center.lng, center.lat);
    const world = TILE_SIZE * 2 ** zoom;
    const nw = lngLatToMercator(-100, 36);
    const se = lngLatToMercator(-99, 35);
    // screen y of the box edges (viewport center = camera center at y 400)
    const top = 400 + (nw.y - c.y) * world;
    const bottom = 400 + (se.y - c.y) * world;
    expect(top).toBeGreaterThanOrEqual(60 - 1e-6);
    expect(bottom).toBeLessThanOrEqual(800 - 300 + 1e-6);
    expect((top + bottom) / 2).toBeCloseTo((60 + 500) / 2, 6);
  });
});

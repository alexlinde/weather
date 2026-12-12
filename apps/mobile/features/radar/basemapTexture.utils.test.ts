import { describe, expect, it } from '@jest/globals';

import { isImageResponse, tileCacheName, tileRetryDelayMs } from './basemapTexture.utils';

describe('isImageResponse', () => {
  it('accepts only a 200 with an image content type (any header case)', () => {
    expect(isImageResponse(200, { 'Content-Type': 'image/png' })).toBe(true);
    expect(isImageResponse(200, { 'content-type': 'image/jpeg; charset=binary' })).toBe(true);
    expect(isImageResponse(502, { 'Content-Type': 'text/html' })).toBe(false); // backend restarting during a deploy
    expect(isImageResponse(429, { 'Content-Type': 'application/json' })).toBe(false);
    expect(isImageResponse(200, { 'Content-Type': 'text/html' })).toBe(false);
    expect(isImageResponse(200, {})).toBe(false);
  });
});

describe('tileCacheName', () => {
  it('names files after the tile path, without host or query', () => {
    expect(tileCacheName('https://wx.somefamilies.com/api/basemap/streets-v2-dark/6/10/24.png')).toBe(
      'streets-v2-dark_6_10_24.png',
    );
    expect(tileCacheName('https://api.maptiler.com/maps/streets-v2-light/7/21/48.png?key=SECRET')).toBe(
      'streets-v2-light_7_21_48.png',
    );
  });
});

describe('tileRetryDelayMs', () => {
  it('backs off from 2 s, doubling, capped at 60 s', () => {
    expect(tileRetryDelayMs(1)).toBe(2000);
    expect(tileRetryDelayMs(2)).toBe(4000);
    expect(tileRetryDelayMs(10)).toBe(60000);
  });
});

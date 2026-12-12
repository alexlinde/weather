import { describe, it, expect } from '@jest/globals';

import { RadarCamera } from './RadarCamera';

function cam(pitch: number, bearing = 0) {
  const c = new RadarCamera();
  c.setViewport(400, 300, 1);
  c.jumpTo({ center: { lng: -98, lat: 39 }, zoom: 6, pitch, bearing });
  return c;
}

describe('RadarCamera bearing', () => {
  it('bearing 90 puts east at the top of the screen', () => {
    const p = cam(0, 90).project(-97, 39)!;
    expect(p.x).toBeCloseTo(200, 1);
    expect(p.y).toBeLessThan(150);
  });
});

describe('RadarCamera.project', () => {
  it('maps the center to the viewport center', () => {
    const p = cam(0).project(-98, 39)!;
    expect(p.x).toBeCloseTo(200, 3);
    expect(p.y).toBeCloseTo(150, 3);
  });

  it.each([
    [0, 0],
    [50, 0],
    [40, 30],
  ])('round-trips unproject(project(p)) at pitch %d bearing %d', (pitch, bearing) => {
    const c = cam(pitch, bearing);
    for (const [x, y] of [[100, 200], [300, 220], [200, 150], [50, 280]]) {
      const ll = c.unproject(x, y)!;
      const s = c.project(ll.lng, ll.lat)!;
      expect(s.x).toBeCloseTo(x, 3);
      expect(s.y).toBeCloseTo(y, 3);
      const back = c.unproject(s.x, s.y)!;
      expect(back.lng).toBeCloseTo(ll.lng, 6);
      expect(back.lat).toBeCloseTo(ll.lat, 6);
    }
  });

  it('returns null for points outside the viewport', () => {
    expect(cam(0).project(-60, 39)).toBeNull();
  });
});

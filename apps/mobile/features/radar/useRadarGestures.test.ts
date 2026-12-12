import { describe, expect, it } from '@jest/globals';

import { bearingDeltaDeg, MAX_ZOOM_STEP_LOG2, MIN_SPAN_PX, twoFingerStep, wrapAngle } from './radarGestureMath';
import { RadarCamera } from './RadarCamera';
import { panPointers, rotationAllowed, scrollLockApplies } from './useRadarGestures';

describe('dashboard map gesture modes', () => {
  it('locks the page scroll only for the native dashboard map', () => {
    expect(scrollLockApplies('page', 'ios')).toBe(true);
    expect(scrollLockApplies('page', 'android')).toBe(true);
    // Web never locks: a mouse drag does not scroll the page, touch uses pan-y.
    expect(scrollLockApplies('page', 'web')).toBe(false);
    expect(scrollLockApplies('map', 'ios')).toBe(false);
  });

  it('moves with two fingers on a native page, one elsewhere', () => {
    expect(panPointers('page', 'ios')).toBe(2);
    expect(panPointers('page', 'web')).toBe(1);
    expect(panPointers('map', 'ios')).toBe(1);
  });
});

describe('rotationAllowed', () => {
  it('keeps 2D north-up and allows rotation in 3D and volume', () => {
    expect(rotationAllowed('composite')).toBe(false);
    expect(rotationAllowed('3d')).toBe(true);
    expect(rotationAllowed('volume')).toBe(true);
  });
});

describe('twoFingerStep', () => {
  it('measures centroid, zoom and angle between two snapshots of the same fingers', () => {
    const s = twoFingerStep({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 100 })!;
    expect(s.from).toEqual({ x: 50, y: 0 });
    expect(s.to).toEqual({ x: 50, y: 50 });
    expect(s.dZoom).toBeCloseTo(Math.log2(Math.hypot(100, 100) / 100));
    expect(s.dAngle).toBeCloseTo(Math.PI / 4); // clockwise on screen (y down)
    expect(s.span).toBeCloseTo(Math.hypot(100, 100));
  });

  it('wraps the angle across ±π', () => {
    const s = twoFingerStep({ x: 0, y: 0 }, { x: -100, y: 1 }, { x: 0, y: 0 }, { x: -100, y: -1 })!;
    expect(Math.abs(s.dAngle)).toBeLessThan(0.05);
  });

  it('pans only when the fingers are nearly on top of each other', () => {
    const s = twoFingerStep({ x: 0, y: 0 }, { x: MIN_SPAN_PX / 2, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 60 })!;
    expect(s.dZoom).toBe(0);
    expect(s.dAngle).toBe(0);
  });

  it('clamps zoom steps and drops impossible twist steps', () => {
    const s = twoFingerStep({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: 1000, y: 0 })!;
    expect(s.dZoom).toBe(MAX_ZOOM_STEP_LOG2);
    const t = twoFingerStep({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: -100, y: 10 })!;
    expect(t.dAngle).toBe(0);
  });

  it('returns null for non-finite input', () => {
    expect(twoFingerStep({ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeNull();
  });

  it('turns the map with the fingers', () => {
    expect(bearingDeltaDeg(Math.PI / 2)).toBeCloseTo(-90);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(NaN)).toBe(0);
  });
});

describe('RadarCamera.applyGesture', () => {
  function cam(pitch = 0, bearing = 0) {
    const c = new RadarCamera();
    c.setViewport(400, 800, 1);
    c.jumpTo({ center: { lng: -97, lat: 35 }, zoom: 7, pitch, bearing });
    return c;
  }

  it('rotates and zooms about the centroid in one update (both fingers stay put on a flat map)', () => {
    const c = cam();
    const a = c.unproject(100, 400)!;
    const b = c.unproject(300, 400)!;
    // Fingers (100,400)-(300,400) → (200,300)-(200,700): centroid (200,500), span 400, +90°.
    c.applyGesture({ from: { x: 200, y: 400 }, to: { x: 200, y: 500 }, dZoom: 1, dBearingDeg: -90, dPitchDeg: 0 });
    const pa = c.project(a.lng, a.lat)!;
    const pb = c.project(b.lng, b.lat)!;
    expect(pa.x).toBeCloseTo(200, 0);
    expect(pa.y).toBeCloseTo(300, 0);
    expect(pb.x).toBeCloseTo(200, 0);
    expect(pb.y).toBeCloseTo(700, 0);
  });

  it('keeps the centroid ground point while zooming a pitched, rotated view', () => {
    const c = cam(55, 40);
    const g = c.unproject(180, 520)!;
    c.applyGesture({ from: { x: 180, y: 520 }, to: { x: 190, y: 510 }, dZoom: 0.3, dBearingDeg: 5, dPitchDeg: 0 });
    const p = c.project(g.lng, g.lat)!;
    expect(p.x).toBeCloseTo(190, 0);
    expect(p.y).toBeCloseTo(510, 0);
  });

  it('ignores non-finite steps', () => {
    const c = cam();
    c.applyGesture({ from: { x: NaN, y: 0 }, to: { x: 0, y: 0 }, dZoom: NaN, dBearingDeg: Infinity, dPitchDeg: NaN });
    expect(c.zoom).toBe(7);
    expect(c.bearing).toBe(0);
    expect(Number.isFinite(c.center.lng)).toBe(true);
  });
});

import { describe, expect, it } from '@jest/globals';

import { RadarCamera } from './RadarCamera';
import {
  DOUBLE_TAP_MS,
  PIN_LONG_PRESS_MS,
  RadarGestureController,
  type CameraStep,
  type DragHandles,
  type GestureSink,
  type TouchPoint,
} from './RadarGestureController';
import type { ViewMode } from './types';

const W = 400;
const H = 800;
const DEG = Math.PI / 180;

/** A controller wired to a real camera, fake timers and a manual frame clock. */
function harness(
  opts: { mode?: 'map' | 'page'; os?: string; viewMode?: ViewMode; pitch?: number; autoFlush?: boolean; cancelOnFinish?: boolean; handles?: DragHandles } = {},
) {
  const cam = new RadarCamera();
  cam.setViewport(W, H, 1);
  cam.jumpTo({ center: { lng: -97.5, lat: 35.5 }, zoom: 7, pitch: opts.pitch ?? 0, bearing: 0 });
  let t = 0;
  let timers: { id: number; fn: () => void; at: number }[] = [];
  let nextTimer = 1;
  const log = {
    steps: [] as CameraStep[],
    pins: [] as { x: number; y: number; drop: boolean }[],
    zooms: [] as { x: number; y: number; dz: number }[],
    interaction: [] as boolean[],
    claims: 0,
    finishes: [] as boolean[],
    flushRequests: 0,
  };
  const sink: GestureSink = {
    applyCamera: (s) => {
      log.steps.push(s);
      cam.applyGesture(s);
    },
    zoomAt: (x, y, dz) => log.zooms.push({ x, y, dz }),
    placePin: (x, y, drop) => log.pins.push({ x, y, drop }),
    viewMode: () => opts.viewMode ?? 'composite',
    setInteraction: (a) => log.interaction.push(a),
    claim: () => {
      log.claims += 1;
    },
    finish: (claimed) => {
      log.finishes.push(claimed);
      // RNGH web: failing / ending the gesture delivers onTouchesCancelled synchronously.
      if (opts.cancelOnFinish) gc.cancel();
    },
    requestFlush: () => {
      log.flushRequests += 1;
      if (opts.autoFlush !== false) gc.flush();
    },
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.push({ id, fn, at: t + ms });
      return id;
    },
    clearTimer: (h) => {
      timers = timers.filter((x) => x.id !== h);
    },
  };
  const gc = new RadarGestureController(sink, { mode: opts.mode ?? 'map', os: opts.os ?? 'ios', handles: opts.handles });
  const touches = new Map<number, TouchPoint>();
  const all = () => [...touches.values()].map((p) => ({ ...p }));
  const advance = (ms: number) => {
    t += ms;
    for (;;) {
      const due = timers.filter((x) => x.at <= t).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((x) => x !== due);
      due.fn();
    }
  };
  const api = {
    cam,
    gc,
    log,
    advance,
    down(id: number, x: number, y: number) {
      touches.set(id, { id, x, y });
      gc.down(all(), t);
    },
    move(pos: Record<number, [number, number]>) {
      for (const [id, [x, y]] of Object.entries(pos)) touches.set(Number(id), { id: Number(id), x, y });
      gc.move(all(), t);
    },
    up(id: number) {
      const before = all();
      touches.delete(id);
      gc.up([id], before, t);
    },
    cancel() {
      touches.clear();
      gc.cancel();
    },
    ground(x: number, y: number) {
      const g = cam.unproject(x, y);
      if (!g) throw new Error('no ground');
      return g;
    },
    screen(g: { lng: number; lat: number }) {
      const p = cam.project(g.lng, g.lat);
      if (!p) throw new Error('off screen');
      return p;
    },
    snapshot() {
      return { lng: cam.center.lng, lat: cam.center.lat, zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch };
    },
  };
  return api;
}

function expectNear(p: { x: number; y: number }, q: { x: number; y: number }, tol = 0.5) {
  expect(Math.abs(p.x - q.x)).toBeLessThan(tol);
  expect(Math.abs(p.y - q.y)).toBeLessThan(tol);
}

describe('RadarGestureController: pan', () => {
  it('one finger keeps the map point under it', () => {
    const h = harness();
    h.down(1, 100, 300);
    const g = h.ground(100, 300);
    for (let i = 1; i <= 20; i++) h.move({ 1: [100 + i * 5, 300 + i * 3] });
    expectNear(h.screen(g), { x: 200, y: 360 });
    expect(h.log.claims).toBe(1);
  });

  it('ignores tiny wobble (pan slop) and then catches up exactly', () => {
    const h = harness();
    h.down(1, 100, 300);
    const g = h.ground(100, 300);
    h.move({ 1: [102, 301] });
    expect(h.log.steps).toHaveLength(0);
    h.move({ 1: [130, 300] });
    expectNear(h.screen(g), { x: 130, y: 300 });
  });

  it('coalesces many touch moves into one camera step per flush', () => {
    const h = harness({ autoFlush: false });
    h.down(1, 100, 300);
    const g = h.ground(100, 300);
    for (let i = 1; i <= 8; i++) h.move({ 1: [100 + i * 10, 300] });
    expect(h.log.steps).toHaveLength(0);
    expect(h.log.flushRequests).toBe(8);
    h.gc.flush();
    expect(h.log.steps).toHaveLength(1);
    expectNear(h.screen(g), { x: 180, y: 300 });
  });

  it('a huge single jump moves the center at most two screens and stays finite', () => {
    const h = harness();
    h.down(1, 100, 300);
    h.move({ 1: [110, 300] });
    const before = h.cam.getCenter();
    h.move({ 1: [1e7, 300] });
    const s = h.snapshot();
    expect(Number.isFinite(s.lng) && Number.isFinite(s.lat)).toBe(true);
    // 2 screens at zoom 7: 2 * hypot(400, 800) px / (512 * 2^7) px per world ≈ 0.027 world ≈ 9.8° of lng.
    expect(Math.abs(s.lng - before.lng)).toBeLessThan(10);
  });
});

describe('RadarGestureController: pinch', () => {
  it('pinch about a fixed centroid zooms by the distance ratio and keeps the centroid point', () => {
    const h = harness();
    const c = h.ground(200, 400);
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    for (let i = 1; i <= 10; i++) h.move({ 1: [150 - i * 5, 400], 2: [250 + i * 5, 400] });
    expect(h.cam.zoom).toBeCloseTo(8, 6);
    expectNear(h.screen(c), { x: 200, y: 400 });
  });

  it('pinch while moving the centroid keeps both fingers on their map points (2D)', () => {
    const h = harness();
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    const gA = h.ground(150, 400);
    const gB = h.ground(250, 400);
    for (let i = 1; i <= 10; i++) h.move({ 1: [150 - i * 2 + i * 6, 400 + i * 4], 2: [250 + i * 2 + i * 6, 400 + i * 4] });
    expectNear(h.screen(gA), { x: 190, y: 440 }, 1);
    expectNear(h.screen(gB), { x: 330, y: 440 }, 1);
  });

  it('a second finger landing 30 ms after the first does not jump the map', () => {
    const h = harness();
    h.down(1, 100, 300);
    h.move({ 1: [120, 300] });
    h.advance(30);
    const before = h.snapshot();
    h.down(2, 300, 500);
    expect(h.snapshot()).toEqual(before);
    // The first move after the landing is a small step, not a jump to the centroid.
    h.move({ 1: [121, 300], 2: [301, 500] });
    const after = h.snapshot();
    expect(Math.abs(after.zoom - before.zoom)).toBeLessThan(1e-9);
    const moved = h.screen({ lng: before.lng, lat: before.lat });
    expectNear(moved, { x: 201, y: 400 }, 0.6);
  });

  it('one finger lifting mid-pinch applies nothing, then the remaining finger pans', () => {
    const h = harness();
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    for (let i = 1; i <= 5; i++) h.move({ 1: [150 - i * 5, 400], 2: [250 + i * 5, 400] });
    const before = h.snapshot();
    h.up(2);
    expect(h.snapshot()).toEqual(before);
    const g = h.ground(125, 400);
    for (let i = 1; i <= 10; i++) h.move({ 1: [125 + i * 5, 400 - i * 2] });
    expect(h.cam.zoom).toBeCloseTo(before.zoom, 9);
    expectNear(h.screen(g), { x: 175, y: 380 });
  });

  it('the finger coming back re-bases (no jump) and pinching resumes', () => {
    const h = harness();
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    h.move({ 1: [140, 400], 2: [260, 400] });
    h.up(2);
    h.move({ 1: [150, 400] });
    const before = h.snapshot();
    h.down(2, 350, 420);
    expect(h.snapshot()).toEqual(before);
    const z0 = h.cam.zoom;
    // Zoom follows the distance ratio from the new reference, whatever the old pinch had.
    for (let i = 1; i <= 10; i++) h.move({ 1: [150 - i * 10, 400], 2: [350 + i * 10, 420] });
    expect(h.cam.zoom - z0).toBeCloseTo(Math.log2(Math.hypot(400, 20) / Math.hypot(200, 20)), 6);
  });

  it('three fingers: the third landing / lifting never jumps; the first two drive', () => {
    const h = harness();
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    h.move({ 1: [145, 400], 2: [255, 400] });
    let before = h.snapshot();
    h.down(3, 200, 600);
    expect(h.snapshot()).toEqual(before);
    h.move({ 1: [140, 400], 2: [260, 400], 3: [210, 650] });
    expect(h.cam.zoom).toBeCloseTo(7 + Math.log2(120 / 100), 6);
    before = h.snapshot();
    h.up(3);
    expect(h.snapshot()).toEqual(before);
    h.up(1);
    expect(h.snapshot()).toEqual(before);
  });

  it('cancel applies nothing and forgets the touches', () => {
    const h = harness({ autoFlush: false });
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    h.move({ 1: [100, 400], 2: [300, 400] });
    const before = h.snapshot();
    h.cancel();
    h.gc.flush();
    expect(h.snapshot()).toEqual(before);
    expect(h.gc.touchCount).toBe(0);
    expect(h.log.finishes.length).toBeGreaterThan(0);
  });

  it('ignores NaN / Infinity coordinates without throwing', () => {
    const h = harness();
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    expect(() => h.move({ 1: [NaN, 400], 2: [Infinity, 400] })).not.toThrow();
    expect(() => h.move({ 1: [150, 400], 2: [150, 400] })).not.toThrow(); // zero distance
    const s = h.snapshot();
    expect([s.lng, s.lat, s.zoom, s.bearing].every(Number.isFinite)).toBe(true);
  });
});

describe('RadarGestureController: rotation and tilt', () => {
  function twist(h: ReturnType<typeof harness>, steps: { scale: number; rotDeg: number }[], r0 = 100) {
    const cx = 200;
    const cy = 400;
    h.down(1, cx - r0, cy);
    h.down(2, cx + r0, cy);
    const bearings: number[] = [];
    for (const { scale, rotDeg } of steps) {
      const r = r0 * scale;
      const a = rotDeg * DEG;
      h.move({
        1: [cx - r * Math.cos(a), cy - r * Math.sin(a)],
        2: [cx + r * Math.cos(a), cy + r * Math.sin(a)],
      });
      bearings.push(h.cam.bearing);
    }
    return bearings;
  }

  it('natural pinches with 10-25 degrees of drift never rotate (3D)', () => {
    for (const drift of [10, 18, 25]) {
      const h = harness({ viewMode: '3d', pitch: 50 });
      const steps = Array.from({ length: 30 }, (_, i) => ({ scale: 1 + (i + 1) * 0.04, rotDeg: ((i + 1) / 30) * drift }));
      twist(h, steps);
      expect(h.cam.bearing).toBe(0);
      expect(h.cam.zoom).toBeGreaterThan(7.5);
    }
  });

  it('a deliberate 40 degree twist rotates past the threshold without a jump (3D)', () => {
    const h = harness({ viewMode: '3d', pitch: 50 });
    const steps = Array.from({ length: 40 }, (_, i) => ({ scale: 1, rotDeg: i + 1 }));
    const bearings = twist(h, steps);
    // Engaged after 30°: follows the remaining ~10° (fingers clockwise → bearing decreases).
    const turned = 360 - h.cam.bearing;
    expect(turned).toBeGreaterThan(7);
    expect(turned).toBeLessThan(11);
    for (let i = 1; i < bearings.length; i++) {
      const d = Math.abs(((bearings[i] - bearings[i - 1] + 540) % 360) - 180);
      expect(d).toBeLessThan(1.5);
    }
  });

  it('2D never rotates', () => {
    const h = harness({ viewMode: 'composite' });
    twist(h, Array.from({ length: 90 }, (_, i) => ({ scale: 1, rotDeg: i + 1 })));
    expect(h.cam.bearing).toBe(0);
  });

  it('the dashboard (page mode) never rotates, even in 3D', () => {
    const h = harness({ mode: 'page', viewMode: '3d', pitch: 50 });
    twist(h, Array.from({ length: 90 }, (_, i) => ({ scale: 1, rotDeg: i + 1 })));
    expect(h.cam.bearing).toBe(0);
  });

  it('two fingers moving up together tilt (3D) and nothing else', () => {
    const h = harness({ viewMode: '3d', pitch: 40 });
    h.down(1, 150, 500);
    h.down(2, 250, 500);
    const before = h.snapshot();
    for (let i = 1; i <= 20; i++) h.move({ 1: [150, 500 - i * 3], 2: [250, 500 - i * 3] });
    const s = h.snapshot();
    expect(s.pitch).toBeGreaterThan(before.pitch + 10);
    expect(s.zoom).toBe(before.zoom);
    expect(s.bearing).toBe(before.bearing);
    expect(s.lng).toBe(before.lng);
    expect(s.lat).toBe(before.lat);
  });

  it('keeps the tilt class for the gesture: a later spread does not zoom', () => {
    const h = harness({ viewMode: '3d', pitch: 40 });
    h.down(1, 150, 500);
    h.down(2, 250, 500);
    for (let i = 1; i <= 10; i++) h.move({ 1: [150, 500 - i * 3], 2: [250, 500 - i * 3] });
    const z = h.cam.zoom;
    h.move({ 1: [100, 470], 2: [300, 470] });
    expect(h.cam.zoom).toBe(z);
  });

  it('a vertical two-finger drag in 2D pans instead of tilting', () => {
    const h = harness({ viewMode: 'composite' });
    h.down(1, 150, 500);
    h.down(2, 250, 500);
    const g = h.ground(200, 500);
    for (let i = 1; i <= 10; i++) h.move({ 1: [150, 500 - i * 3], 2: [250, 500 - i * 3] });
    expect(h.cam.pitch).toBe(0);
    expectNear(h.screen(g), { x: 200, y: 470 });
  });
});

describe('RadarGestureController: taps and the pin', () => {
  it('a tap drops the pin after the double-tap window (map mode)', () => {
    const h = harness();
    h.down(1, 120, 220);
    h.advance(80);
    h.up(1);
    expect(h.log.pins).toHaveLength(0);
    h.advance(DOUBLE_TAP_MS);
    expect(h.log.pins).toEqual([{ x: 120, y: 220, drop: true }]);
    expect(h.log.steps).toHaveLength(0);
  });

  it('the cancel RNGH delivers after the gesture is failed on lift keeps the tap and the double tap', () => {
    const h = harness({ cancelOnFinish: true });
    h.down(1, 120, 220);
    h.up(1);
    h.advance(DOUBLE_TAP_MS + 1);
    expect(h.log.pins).toHaveLength(1);
    h.down(1, 120, 220);
    h.up(1);
    h.advance(100);
    h.down(1, 121, 221);
    h.up(1);
    expect(h.log.zooms).toHaveLength(1);
  });

  it('a tap drops the pin at once on the dashboard (no double tap there)', () => {
    const h = harness({ mode: 'page' });
    h.down(1, 120, 220);
    h.advance(80);
    h.up(1);
    expect(h.log.pins).toHaveLength(1);
  });

  it('double tap zooms in and drops no pin', () => {
    const h = harness();
    h.down(1, 120, 220);
    h.advance(60);
    h.up(1);
    h.advance(100);
    h.down(1, 124, 223);
    h.advance(60);
    h.up(1);
    h.advance(1000);
    expect(h.log.zooms).toEqual([{ x: 124, y: 223, dz: 1 }]);
    expect(h.log.pins).toHaveLength(0);
  });

  it('two-finger tap zooms out; not after the fingers pinched', () => {
    const h = harness();
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    h.advance(100);
    h.up(1);
    h.up(2);
    expect(h.log.zooms).toEqual([{ x: 200, y: 400, dz: -1 }]);
    const p = harness();
    p.down(1, 150, 400);
    p.down(2, 250, 400);
    p.move({ 1: [146, 400], 2: [254, 400] });
    p.advance(100);
    p.up(1);
    p.up(2);
    expect(p.log.zooms).toHaveLength(0);
  });

  it('a two-finger twist never drops the pin when the fingers lift one by one', () => {
    const h = harness({ viewMode: '3d', pitch: 50 });
    h.down(1, 150, 400);
    h.down(2, 250, 400);
    h.move({ 1: [152, 395], 2: [248, 405] });
    h.up(2);
    h.advance(50);
    h.up(1);
    h.advance(1000);
    expect(h.log.pins).toHaveLength(0);
  });

  it('long press then drag moves the pin and never the camera', () => {
    const h = harness();
    h.down(1, 100, 300);
    h.advance(PIN_LONG_PRESS_MS + 10);
    expect(h.log.pins).toEqual([{ x: 100, y: 300, drop: true }]);
    const before = h.snapshot();
    h.move({ 1: [150, 320] });
    h.move({ 1: [180, 340] });
    expect(h.snapshot()).toEqual(before);
    expect(h.log.pins.at(-1)).toEqual({ x: 180, y: 340, drop: false });
    h.up(1);
    h.advance(1000);
    expect(h.log.pins).toHaveLength(3);
  });

  it('moving before the long-press delay pans and drops no pin', () => {
    const h = harness();
    h.down(1, 100, 300);
    h.advance(100);
    h.move({ 1: [140, 300] });
    h.advance(PIN_LONG_PRESS_MS);
    h.up(1);
    h.advance(1000);
    expect(h.log.pins).toHaveLength(0);
    expect(h.log.steps.length).toBeGreaterThan(0);
  });
});

describe('RadarGestureController: dashboard page mode', () => {
  it('native: one finger never moves the map or locks the page', () => {
    const h = harness({ mode: 'page', os: 'ios' });
    h.down(1, 200, 300);
    for (let i = 1; i <= 10; i++) h.move({ 1: [200, 300 + i * 10] });
    h.up(1);
    expect(h.log.steps).toHaveLength(0);
    expect(h.log.interaction).toEqual([]);
    expect(h.log.finishes).toEqual([false]); // never claimed: RNGH fails it, the page keeps scrolling
  });

  it('native: two fingers lock the page, pan / pinch, and release exactly once on lift', () => {
    const h = harness({ mode: 'page', os: 'ios' });
    h.down(1, 150, 300);
    h.down(2, 250, 300);
    expect(h.log.interaction).toEqual([true]);
    const g = h.ground(200, 300);
    for (let i = 1; i <= 5; i++) h.move({ 1: [150 + i * 4, 300], 2: [250 + i * 4, 300] });
    expectNear(h.screen(g), { x: 220, y: 300 });
    h.up(1);
    // The remaining finger keeps panning while the page is locked.
    h.move({ 2: [280, 320] });
    h.up(2);
    expect(h.log.interaction).toEqual([true, false]);
    expect(h.log.finishes).toEqual([true]);
  });

  it('native: cancel releases the page lock', () => {
    const h = harness({ mode: 'page', os: 'ios' });
    h.down(1, 150, 300);
    h.down(2, 250, 300);
    h.cancel();
    expect(h.log.interaction).toEqual([true, false]);
  });

  it('native: long press drags the pin with the page locked', () => {
    const h = harness({ mode: 'page', os: 'ios' });
    h.down(1, 150, 300);
    h.advance(PIN_LONG_PRESS_MS + 1);
    expect(h.log.interaction).toEqual([true]);
    h.move({ 1: [170, 300] });
    h.up(1);
    expect(h.log.interaction).toEqual([true, false]);
    expect(h.log.steps).toHaveLength(0);
  });

  it('web: one pointer (mouse drag) pans and nothing locks', () => {
    const h = harness({ mode: 'page', os: 'web' });
    h.down(1, 100, 300);
    const g = h.ground(100, 300);
    h.move({ 1: [160, 300] });
    expectNear(h.screen(g), { x: 160, y: 300 });
    h.up(1);
    expect(h.log.interaction).toEqual([]);
  });
});

describe('RadarGestureController: drag handles', () => {
  /** Handles at (100, 300) and (300, 300); everything else is map. */
  function withHandle(mode: 'map' | 'page' = 'map') {
    const log: string[] = [];
    const h = harness({
      mode,
      handles: {
        grab: (_id, x, y) => Math.hypot(x - 100, y - 300) < 26 || Math.hypot(x - 300, y - 300) < 26,
        drag: (touches) => log.push(`drag ${touches.map((p) => `${p.id}:${p.x},${p.y}`).join(' ')}`),
        drop: (id) => log.push(`drop ${id}`),
      },
    });
    return { h, log };
  }

  it('drags the handle and leaves the map still', () => {
    const { h, log } = withHandle();
    const before = h.snapshot();
    h.down(1, 105, 300);
    h.advance(PIN_LONG_PRESS_MS + 50); // holding a handle is not a long press
    h.move({ 1: [106, 301] });
    expect(log).toEqual([]);
    h.move({ 1: [150, 340] });
    h.up(1);
    h.advance(DOUBLE_TAP_MS + 50);
    expect(log).toEqual(['drag 1:150,340', 'drop 1']);
    expect(h.snapshot()).toEqual(before);
    expect(h.log.pins).toEqual([]);
    expect(h.log.claims).toBe(1);
    expect(h.log.finishes).toEqual([true]);
  });

  it('pans everywhere else', () => {
    const { h, log } = withHandle();
    h.down(1, 200, 300);
    h.move({ 1: [260, 300] });
    h.up(1);
    expect(log).toEqual([]);
    expect(h.log.steps.length).toBeGreaterThan(0);
  });

  it('a second finger drops the handle and zooms the map without a jump', () => {
    const { h, log } = withHandle();
    h.down(1, 100, 300);
    h.move({ 1: [140, 300] });
    h.down(2, 240, 300);
    const g = h.ground(190, 300);
    h.move({ 1: [120, 300], 2: [260, 300] });
    expect(log).toEqual(['drag 1:140,300', 'drop 1']);
    expectNear(h.screen(g), { x: 190, y: 300 });
    expect(h.snapshot().zoom).toBeGreaterThan(7);
    h.up(2);
    h.move({ 1: [150, 330] }); // the finger left over pans
    h.up(1);
    expect(log).toEqual(['drag 1:140,300', 'drop 1']);
  });

  it('two fingers drag two handles, together or in the same event, and the map stays still', () => {
    const { h, log } = withHandle();
    const before = h.snapshot();
    h.down(1, 100, 300);
    h.down(2, 300, 300);
    h.move({ 1: [80, 250], 2: [330, 350] });
    h.up(1);
    h.move({ 2: [340, 360] }); // the finger left over keeps its handle
    h.down(3, 105, 300); // and the other handle can be taken again
    h.move({ 2: [350, 360], 3: [120, 300] });
    h.up(3);
    h.up(2);
    h.advance(DOUBLE_TAP_MS + 50);
    expect(log).toEqual([
      'drag 1:80,250 2:330,350',
      'drop 1',
      'drag 2:340,360',
      'drag 2:350,360 3:120,300',
      'drop 3',
      'drop 2',
    ]);
    expect(h.snapshot()).toEqual(before);
    expect(h.log.zooms).toEqual([]);
    expect(h.log.pins).toEqual([]);
  });

  it('both fingers landing in one event take both handles; a two-finger tap on them does not zoom', () => {
    const { h, log } = withHandle();
    const touches = [{ id: 1, x: 100, y: 300 }, { id: 2, x: 300, y: 300 }];
    h.gc.down(touches, 0);
    h.gc.up([1, 2], [], 50);
    expect(log).toEqual(['drop 1', 'drop 2']);
    expect(h.log.zooms).toEqual([]);
  });

  it('a third finger, or one off the handles, goes back to moving the map', () => {
    const { h, log } = withHandle();
    h.down(1, 100, 300);
    h.down(2, 300, 300);
    h.down(3, 200, 600);
    expect(log).toEqual(['drop 1', 'drop 2']);
    h.move({ 1: [90, 300], 2: [310, 300] });
    expect(h.snapshot().zoom).toBeGreaterThan(7);
  });

  it('a tap on a handle still drops a pin, and a cancel lets go', () => {
    const { h, log } = withHandle();
    h.down(1, 100, 300);
    h.advance(50);
    h.up(1);
    h.advance(DOUBLE_TAP_MS + 50);
    expect(h.log.pins).toHaveLength(1);
    expect(log).toEqual(['drop 1']);
    h.down(1, 100, 300);
    h.move({ 1: [150, 300] });
    h.cancel();
    expect(log).toEqual(['drop 1', 'drag 1:150,300', 'drop 1']);
  });
});

import { beforeEach, describe, expect, it } from '@jest/globals';

import fixture from './radarProducts.fixture.json';
import type { RadarProductsResponse } from './radarProducts.utils';
import { formatProductValue } from './radarProducts.utils';
import { formatTimestamp } from './RadarEngine';
import { legendStrip, productForUnits } from './radarLegendStrip.utils';
import { radarKeyAction } from './radarKeys.utils';
import {
  bearingAfterRotation,
  classifyTwoFinger,
  RotationLock,
  ROTATE_THRESHOLD_ZOOMED_RAD,
  defaultPitch,
  isDefaultOrientation,
  MAX_PITCH,
  normalizeBearing,
  pitchAfterDrag,
} from './radarOrientation.utils';
import { escapeTarget, toggled3dMode, useRadarScreenUiStore } from './radarScreenUi.store';
import {
  frameTimeLabel,
  indexAtFraction,
  stepFrameIndex,
  timelineTicks,
} from './radarTimeline.utils';

const products = (fixture as RadarProductsResponse).products;
const byId = (id: string) => products.find((p) => p.id === id)!;

/** `n` frames every `stepMin` minutes starting at a local round hour + `startMin`. */
function loop(n: number, stepMin = 2, startMin = 3) {
  const start = new Date(2026, 11, 11, 13, startMin).getTime();
  return Array.from({ length: n }, (_, i) => ({
    timestamp: new Date(start + i * stepMin * 60_000).toISOString(),
    is_gap: false,
  }));
}

describe('timeline ticks', () => {
  it('has one tick per frame for a normal loop, gap frames flagged', () => {
    const ts = loop(30);
    ts[10].is_gap = true;
    const ticks = timelineTicks(ts);
    expect(ticks).toHaveLength(30);
    expect(ticks[0].frac).toBe(0);
    expect(ticks[29].frac).toBe(1);
    expect(ticks.filter((t) => t.gap).map((t) => t.index)).toEqual([10]);
  });

  it('switches to 10-minute ticks for long loops, keeping gaps', () => {
    const ts = loop(120, 2, 0); // 4 h
    ts[7].is_gap = true;
    const ticks = timelineTicks(ts);
    expect(ticks.length).toBeLessThan(40);
    expect(ticks.some((t) => t.index === 7 && t.gap)).toBe(true);
  });

  it('handles empty and single-frame loops', () => {
    expect(timelineTicks([])).toEqual([]);
    expect(timelineTicks(loop(1))).toEqual([{ frac: 1, index: 0, gap: false }]);
  });
});

describe('frame stepping and scrubbing', () => {
  it('clamps steps to the loop', () => {
    expect(stepFrameIndex(5, 1, 30)).toBe(6);
    expect(stepFrameIndex(29, 1, 30)).toBe(29);
    expect(stepFrameIndex(0, -1, 30)).toBe(0);
    expect(stepFrameIndex(3, 1, 0)).toBe(0);
  });

  it('maps a scrubber fraction to the nearest frame', () => {
    expect(indexAtFraction(0, 30)).toBe(0);
    expect(indexAtFraction(1, 30)).toBe(29);
    expect(indexAtFraction(0.5, 31)).toBe(15);
    expect(indexAtFraction(-0.2, 30)).toBe(0);
    expect(indexAtFraction(1.4, 30)).toBe(29);
  });

  it('annotates gap frames', () => {
    const t = '2026-12-11T14:08:00Z';
    expect(frameTimeLabel({ timestamp: t, isGap: true, gapMinutes: 4 })).toBe(`${formatTimestamp(t)} (+4m)`);
    expect(frameTimeLabel({ timestamp: t, isGap: false, gapMinutes: 2 })).toBe(formatTimestamp(t));
  });
});

describe('legend strip', () => {
  it('reflectivity: 5-dBZ blocks from 5 to 75, labels every 10 dBZ', () => {
    const s = legendStrip(null);
    expect(s.units).toBe('dBZ');
    expect(s.blocks).toHaveLength(14);
    expect(s.ticks.map((t) => t.label)).toEqual(['10', '20', '30', '40', '50', '60', '70']);
    expect(s.ticks[0].frac).toBeCloseTo(5 / 70);
    expect(legendStrip(byId('reflectivity'))).toEqual(s);
  });

  it.each([
    ['mesh', 'in'],
    ['vil', 'kg/m²'],
    ['echotop18', 'kft'],
    ['qpe1h', 'in'],
  ])('%s: one interval per registry tick, in %s', (id, units) => {
    const p = byId(id);
    const s = legendStrip(p);
    expect(s.units).toBe(units);
    expect(s.ticks.map((t) => t.label)).toEqual(p.legend.map((t) => t.label));
    expect(s.ticks[1].frac).toBeCloseTo(1 / p.legend.length);
    expect(s.blocks).toHaveLength(p.legend.length * 4);
    expect(s.blocks.every((b) => b.startsWith('rgb('))).toBe(true);
  });

  it('a categorical product has swatches and no scale', () => {
    const s = legendStrip(productForUnits(byId('preciptype'), 'm'));
    expect(s.blocks).toEqual([]);
    expect(s.ticks).toEqual([]);
    expect(s.swatches?.map((r) => r.label)).toEqual(['Rain', 'Convective rain', 'Snow', 'Rain and hail']);
    expect(legendStrip(byId('vil')).swatches).toBeUndefined();
  });

  it('rotation keeps the registry units', () => {
    const p = byId('rotation60');
    expect(legendStrip(p).units).toBe(p.display_units);
  });

  it('metric units show QPE and MESH in mm (legend and readout)', () => {
    const qpe = productForUnits(byId('qpe1h'), 'm');
    expect(qpe.display_units).toBe('mm');
    expect(legendStrip(qpe).ticks.map((t) => t.label)).toEqual(['2.5', '5', '10', '25', '50', '75', '100']);
    expect(legendStrip(productForUnits(byId('mesh'), 'm')).units).toBe('mm');
    // byte b → offset + (b-1)·scale mm
    const b = 1 + Math.round((25.4 - qpe.codec.offset) / qpe.codec.scale);
    expect(formatProductValue(qpe, b)).toMatch(/^25\.\d mm$/);
    expect(productForUnits(byId('qpe1h'), 'e')).toBe(byId('qpe1h'));
    expect(productForUnits(byId('vil'), 'm')).toBe(byId('vil'));
    expect(productForUnits(null, 'm')).toBeNull();
    // British: metric for amounts, so QPE and MESH read in mm too.
    expect(productForUnits(byId('qpe1h'), 'h').display_units).toBe('mm');
    expect(productForUnits(byId('mesh'), 'h').display_units).toBe('mm');
  });
});

describe('keyboard shortcuts', () => {
  it('maps the radar keys', () => {
    expect(radarKeyAction({ key: ' ' })).toEqual({ type: 'togglePlay' });
    expect(radarKeyAction({ key: 'ArrowLeft' })).toEqual({ type: 'step', delta: -1 });
    expect(radarKeyAction({ key: 'ArrowRight' })).toEqual({ type: 'step', delta: 1 });
    expect(radarKeyAction({ key: '1' })).toEqual({ type: 'product', index: 0 });
    expect(radarKeyAction({ key: '6' })).toEqual({ type: 'product', index: 5 });
    expect(radarKeyAction({ key: '7' })).toEqual({ type: 'product', index: 6 });
    expect(products).toHaveLength(7);
    expect(radarKeyAction({ key: 'l' })).toEqual({ type: 'toggleLayers' });
    expect(radarKeyAction({ key: 'L' })).toEqual({ type: 'toggleLayers' });
    expect(radarKeyAction({ key: 'Escape' })).toEqual({ type: 'escape' });
  });

  it('ignores other keys, modifiers and typing', () => {
    expect(radarKeyAction({ key: '8' })).toBeNull();
    expect(radarKeyAction({ key: 'x' })).toBeNull();
    expect(radarKeyAction({ key: 'l', metaKey: true })).toBeNull();
    expect(radarKeyAction({ key: 'ArrowLeft', ctrlKey: true })).toBeNull();
    expect(radarKeyAction({ key: ' ', targetTag: 'input' })).toBeNull();
    expect(radarKeyAction({ key: '1', targetEditable: true })).toBeNull();
  });
});

describe('rotation lock', () => {
  const deg = (d: number) => (d * Math.PI) / 180;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  /**
   * Feed a two-finger gesture as RNGH delivers it: per step a pinch update
   * (scale), a touch move (finger span) and a rotation update (radians since
   * the start). Returns the total bearing change applied (degrees).
   */
  function run(steps: { scale: number; rotDeg: number; span?: number }[], lock = new RotationLock()): number {
    let applied = 0;
    for (const st of steps) {
      lock.noteScale(st.scale);
      if (st.span) lock.noteSpan(st.span);
      applied += lock.update(deg(st.rotDeg));
    }
    return (applied * 180) / Math.PI;
  }

  /** A pinch from scale 1 to `to` over `n` steps whose fingers drift `drift` degrees (with jitter). */
  function pinch(to: number, drift: number, n = 40, span0 = 120): { scale: number; rotDeg: number; span: number }[] {
    return Array.from({ length: n }, (_, i) => {
      const t = (i + 1) / n;
      const jitter = i % 2 === 0 ? 2 : -2;
      return { scale: lerp(1, to, t), rotDeg: drift * t + jitter, span: span0 * lerp(1, to, t) };
    });
  }

  it('a pinch-out to 2.5x whose fingers drift 10-25 degrees never rotates', () => {
    for (const drift of [10, 15, 20, 25, -25]) {
      expect(run(pinch(2.5, drift))).toBe(0);
    }
  });

  it('a pinch-in to 0.4x with drift does not rotate either', () => {
    expect(run(pinch(0.4, 25, 40, 300))).toBe(0);
  });

  it('drift that front-loads the twist before the zoom registers does not rotate', () => {
    // RNGH can deliver the twist before the pinch has reported much scale.
    const steps = [
      { scale: 1.0, rotDeg: 8, span: 90 },
      { scale: 1.05, rotDeg: 15, span: 95 },
      { scale: 1.12, rotDeg: 19, span: 100 },
      { scale: 1.3, rotDeg: 24, span: 117 },
      { scale: 1.8, rotDeg: 30, span: 160 },
      { scale: 2.5, rotDeg: 38, span: 225 },
    ];
    expect(run(steps)).toBe(0);
  });

  it('once the pinch has zoomed, only a large twist (> 45 degrees) rotates', () => {
    const lock = new RotationLock();
    run(pinch(2, 10), lock);
    expect(lock.zoomLatched).toBe(true);
    expect(run([{ scale: 2, rotDeg: 44 }], lock)).toBe(0);
    expect(lock.engaged).toBe(false);
    expect(run([{ scale: 2, rotDeg: 50 }, { scale: 2, rotDeg: 70 }], lock)).toBeCloseTo(20, 5);
  });

  it('the zoom latch holds even if the fingers come back to the start span', () => {
    const lock = new RotationLock();
    run([...pinch(1.6, 5), ...pinch(1, 5)].map((st, i) => (i >= 40 ? { ...st, scale: 1.6 - (st.scale - 1) } : st)), lock);
    expect(lock.zoomLatched).toBe(true);
    expect(run([{ scale: 1, rotDeg: 30 }], lock)).toBe(0);
  });

  it('a deliberate twist with little scale change rotates, following the fingers without a jump', () => {
    const steps = Array.from({ length: 30 }, (_, i) => ({ scale: 1 + 0.002 * i, rotDeg: 2 * (i + 1), span: 180 }));
    // Engages past 30 degrees (at 32), then follows the remaining 28 degrees.
    expect(run(steps)).toBeCloseTo(60 - 32, 5);
    expect(run(steps.map((st) => ({ ...st, rotDeg: -st.rotDeg })))).toBeCloseTo(-(60 - 32), 5);
  });

  it('a twist first keeps rotating when the user then zooms', () => {
    const lock = new RotationLock();
    run([{ scale: 1, rotDeg: 10, span: 200 }, { scale: 1.02, rotDeg: 31, span: 200 }], lock);
    expect(lock.engaged).toBe(true);
    expect(run([{ scale: 2, rotDeg: 41 }, { scale: 3, rotDeg: 46 }], lock)).toBeCloseTo(15, 5);
  });

  it('fingers close together need a larger angle (finger travel, not just angle)', () => {
    // 40 px apart: 25 px of arc is ~72 degrees.
    expect(run([{ scale: 1.02, rotDeg: 30, span: 40 }])).toBe(0);
    const lock = new RotationLock();
    lock.noteSpan(40);
    expect(lock.threshold()).toBeGreaterThan(ROTATE_THRESHOLD_ZOOMED_RAD);
    // Wide apart, the 20 degree floor applies.
    const wide = new RotationLock();
    wide.noteSpan(400);
    expect(wide.threshold()).toBeCloseTo(deg(30), 5);
  });

  it('reset starts a fresh gesture', () => {
    const lock = new RotationLock();
    run(pinch(2.5, 0), lock);
    lock.reset();
    expect(lock.zoomLatched).toBe(false);
    expect(run([{ scale: 1, rotDeg: 31, span: 200 }, { scale: 1, rotDeg: 41, span: 200 }], lock)).toBeCloseTo(10, 5);
  });
});

describe('orientation gestures', () => {
  it('normalizes bearing and rotates with the fingers', () => {
    expect(normalizeBearing(-10)).toBe(350);
    expect(normalizeBearing(370)).toBe(10);
    expect(bearingAfterRotation(0, Math.PI / 2)).toBeCloseTo(270);
    expect(bearingAfterRotation(350, -Math.PI / 18)).toBeCloseTo(0);
  });

  it('tilts only in 3D / volume, clamped to [0, max]', () => {
    expect(pitchAfterDrag(0, -100, 'composite')).toBe(0);
    expect(pitchAfterDrag(50, -100, '3d')).toBe(MAX_PITCH);
    expect(pitchAfterDrag(50, 1000, 'volume')).toBe(0);
    expect(pitchAfterDrag(50, -10, '3d')).toBeCloseTo(53);
  });

  it('classifies two-finger gestures', () => {
    expect(classifyTwoFinger(2, 4, 1, 0)).toBeNull();
    expect(classifyTwoFinger(3, -40, 1.01, 0.01)).toBe('tilt');
    expect(classifyTwoFinger(40, 5, 1, 0)).toBe('zoomRotate');
    expect(classifyTwoFinger(0, -40, 1.3, 0)).toBe('zoomRotate');
    expect(classifyTwoFinger(0, -40, 1, 0.3)).toBe('zoomRotate');
  });

  it('knows the default orientation per mode (reset button)', () => {
    expect(defaultPitch('composite')).toBe(0);
    expect(defaultPitch('3d')).toBe(50);
    expect(isDefaultOrientation(0, 0, 'composite')).toBe(true);
    expect(isDefaultOrientation(359.8, 0, 'composite')).toBe(true);
    expect(isDefaultOrientation(15, 0, 'composite')).toBe(false);
    expect(isDefaultOrientation(0, 50, '3d')).toBe(true);
    expect(isDefaultOrientation(0, 30, 'volume')).toBe(false);
  });
});

describe('radar screen UI state', () => {
  beforeEach(() => useRadarScreenUiStore.getState().reset());

  it('opens, toggles and closes the layers panel; Esc closes it before the screen', () => {
    const s = useRadarScreenUiStore.getState;
    expect(s().layersOpen).toBe(false);
    expect(escapeTarget(s().layersOpen)).toBe('screen');
    s().toggleLayers();
    expect(s().layersOpen).toBe(true);
    expect(escapeTarget(s().layersOpen)).toBe('layers');
    expect(escapeTarget(true, true)).toBe('layers');
    expect(escapeTarget(false, true)).toBe('section');
    s().closeLayers();
    expect(s().layersOpen).toBe(false);
  });

  it('2D/3D toggles between composite and the chosen 3D style', () => {
    expect(toggled3dMode('composite', '3d')).toBe('3d');
    expect(toggled3dMode('composite', 'volume')).toBe('volume');
    expect(toggled3dMode('volume', 'volume')).toBe('composite');
    useRadarScreenUiStore.getState().setStyle3d('volume');
    expect(useRadarScreenUiStore.getState().style3d).toBe('volume');
  });
});

describe('rotation lock: finger-lift re-base jumps', () => {
  const deg = (d: number) => (d * Math.PI) / 180;
  it('drops a single implausible step (iOS re-basing when a finger lifts) but keeps following real steps', () => {
    const lock = new RotationLock();
    lock.noteSpan(200);
    lock.update(deg(31)); // engages
    expect(lock.update(deg(36))).toBeCloseTo(deg(5));
    expect(lock.update(deg(-14))).toBe(0); // 50° in one update: artifact
    expect(lock.update(deg(-12))).toBeCloseTo(deg(2)); // continues from the new base, no snap
  });

  it('rebase continues from the new value without a step', () => {
    const lock = new RotationLock();
    lock.noteSpan(200);
    lock.update(deg(31));
    lock.rebase(deg(-40));
    expect(lock.update(deg(-38))).toBeCloseTo(deg(2));
  });
});

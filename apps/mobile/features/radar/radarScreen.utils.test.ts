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
  labelStepMinutes,
  stepFrameIndex,
  timelineLabels,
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

describe('timeline labels', () => {
  it('picks the label step from the loop span', () => {
    expect(labelStepMinutes(180 * 60_000)).toBe(60);
    expect(labelStepMinutes(58 * 60_000)).toBe(30);
    expect(labelStepMinutes(20 * 60_000)).toBe(15);
  });

  it('labels round local times between frames, clear of the edges', () => {
    // 13:03 → 14:01 (30 frames, 2 min): 13:30 and 14:00 are inside.
    const ts = loop(30);
    const labels = timelineLabels(ts, 300, { reserveEndPx: 0 });
    const expected = [new Date(2026, 11, 11, 13, 30), new Date(2026, 11, 11, 14, 0)].map((d) =>
      formatTimestamp(d.toISOString()),
    );
    expect(labels.map((l) => l.text)).toEqual(expected);
    // 13:30 is 27 min after 13:03 → between frame 13 and 14.
    expect(labels[0].frac).toBeCloseTo(13.5 / 29, 5);
  });

  it('drops labels in the reserved "now" area and ones too close together', () => {
    const ts = loop(30);
    expect(timelineLabels(ts, 300).map((l) => l.text)).toHaveLength(1); // 14:00 sits at the right end
    expect(timelineLabels(ts, 60, { reserveEndPx: 0, minSpacingPx: 44 }).length).toBeLessThanOrEqual(1);
    expect(timelineLabels(ts, 0)).toEqual([]);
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
  });
});

describe('keyboard shortcuts', () => {
  it('maps the radar keys', () => {
    expect(radarKeyAction({ key: ' ' })).toEqual({ type: 'togglePlay' });
    expect(radarKeyAction({ key: 'ArrowLeft' })).toEqual({ type: 'step', delta: -1 });
    expect(radarKeyAction({ key: 'ArrowRight' })).toEqual({ type: 'step', delta: 1 });
    expect(radarKeyAction({ key: '1' })).toEqual({ type: 'product', index: 0 });
    expect(radarKeyAction({ key: '6' })).toEqual({ type: 'product', index: 5 });
    expect(radarKeyAction({ key: 'l' })).toEqual({ type: 'toggleLayers' });
    expect(radarKeyAction({ key: 'L' })).toEqual({ type: 'toggleLayers' });
    expect(radarKeyAction({ key: 'Escape' })).toEqual({ type: 'escape' });
  });

  it('ignores other keys, modifiers and typing', () => {
    expect(radarKeyAction({ key: '7' })).toBeNull();
    expect(radarKeyAction({ key: 'x' })).toBeNull();
    expect(radarKeyAction({ key: 'l', metaKey: true })).toBeNull();
    expect(radarKeyAction({ key: 'ArrowLeft', ctrlKey: true })).toBeNull();
    expect(radarKeyAction({ key: ' ', targetTag: 'input' })).toBeNull();
    expect(radarKeyAction({ key: '1', targetEditable: true })).toBeNull();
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
    s().closeLayers();
    expect(s().layersOpen).toBe(false);
    s().toggleLegend();
    expect(s().legendOpen).toBe(true);
  });

  it('2D/3D toggles between composite and the chosen 3D style', () => {
    expect(toggled3dMode('composite', '3d')).toBe('3d');
    expect(toggled3dMode('composite', 'volume')).toBe('volume');
    expect(toggled3dMode('volume', 'volume')).toBe('composite');
    useRadarScreenUiStore.getState().setStyle3d('volume');
    expect(useRadarScreenUiStore.getState().style3d).toBe('volume');
  });
});

import { describe, expect, it } from '@jest/globals';
import * as THREE from 'three';

import type { WarningPolygon } from '../alerts/alerts.utils';
import { buildWarningGeometry, WarningsLayer } from './WarningsLayer';

const SQUARE = [
  [-97, 35],
  [-96, 35],
  [-96, 36],
  [-97, 36],
  [-97, 35],
];
const HOLE = [
  [-96.8, 35.2],
  [-96.8, 35.8],
  [-96.2, 35.8],
  [-96.2, 35.2],
];

function w(id: string, event: string, polygons: number[][][][]): WarningPolygon {
  return { id, event, severity: 'Severe', areaDesc: '', polygons };
}

describe('buildWarningGeometry', () => {
  it('makes one quad per outline segment and a triangulated fill', () => {
    const { fill, lines } = buildWarningGeometry([w('a', 'Tornado Warning', [[SQUARE]])]);
    // 4 segments (closing duplicate dropped) x 4 vertices, 6 indices each.
    expect(lines.getAttribute('position').count).toBe(16);
    expect(lines.getIndex()!.count).toBe(24);
    // Square: 4 vertices, 2 triangles.
    expect(fill.getAttribute('position').count).toBe(4);
    expect(fill.getIndex()!.count).toBe(6);
    // Vertices are in normalized Mercator space.
    const x = fill.getAttribute('position').getX(0);
    expect(x).toBeGreaterThan(0.2);
    expect(x).toBeLessThan(0.25);
  });

  it('triangulates holes and outlines them', () => {
    const { fill, lines } = buildWarningGeometry([w('a', 'Severe Thunderstorm Warning', [[SQUARE, HOLE]])]);
    expect(fill.getAttribute('position').count).toBe(8);
    // A square with a square hole needs 8 triangles.
    expect(fill.getIndex()!.count).toBe(24);
    expect(lines.getAttribute('position').count).toBe(32);
  });

  it('draws tornado warnings last (on top) and in red', () => {
    const { lines } = buildWarningGeometry([
      w('tor', 'Tornado Warning', [[SQUARE]]),
      w('svr', 'Severe Thunderstorm Warning', [[SQUARE]]),
    ]);
    const col = lines.getAttribute('a_color');
    const last = col.count - 1;
    expect([col.getX(last), col.getY(last), col.getZ(last)]).toEqual([1, 0, 0]);
    expect(col.getY(0)).toBeCloseTo(0xa5 / 255); // orange (#FFA500) first
  });

  it('handles empty input', () => {
    const { fill, lines } = buildWarningGeometry([]);
    expect(fill.getAttribute('position').count).toBe(0);
    expect(lines.getAttribute('position').count).toBe(0);
  });
});

describe('WarningsLayer', () => {
  it('adds three meshes above the radar and rebuilds only on change', () => {
    const scene = new THREE.Scene();
    const layer = new WarningsLayer(scene);
    expect(scene.children).toHaveLength(3);
    expect(scene.children.every((m) => m.renderOrder > 1 && !m.visible)).toBe(true);
    const ws = [w('a', 'Tornado Warning', [[SQUARE]])];
    expect(layer.setWarnings(ws)).toBe(true);
    expect(layer.setWarnings([...ws])).toBe(false);
    expect(scene.children.every((m) => m.visible)).toBe(true);
    expect(layer.setWarnings([])).toBe(true);
    expect(scene.children.every((m) => !m.visible)).toBe(true);
    layer.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

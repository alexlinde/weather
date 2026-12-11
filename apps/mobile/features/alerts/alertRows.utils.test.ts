import { describe, it, expect } from '@jest/globals';

import {
  alertHref,
  findAlert,
  polygonsBounds,
  sortBySeverity,
  truncateAlertRows,
  type PointAlert,
  type WarningPolygon,
} from './alerts.utils';

const pa = (id: string, severity: string, over: Partial<PointAlert> = {}): PointAlert => ({
  id,
  event: 'Winter Storm Warning',
  severity,
  urgency: 'Expected',
  areaDesc: 'Area',
  references: [],
  parameters: {},
  ...over,
});

describe('truncateAlertRows', () => {
  it('shows up to two rows and counts the rest', () => {
    expect(truncateAlertRows([1])).toEqual({ visible: [1], more: 0 });
    expect(truncateAlertRows([1, 2])).toEqual({ visible: [1, 2], more: 0 });
    expect(truncateAlertRows([1, 2, 3, 4, 5])).toEqual({ visible: [1, 2], more: 3 });
    expect(truncateAlertRows([1, 2, 3], 1)).toEqual({ visible: [1], more: 2 });
    expect(truncateAlertRows([])).toEqual({ visible: [], more: 0 });
  });
});

describe('sortBySeverity', () => {
  it('orders Extreme > Severe > Moderate > Minor, stable otherwise', () => {
    const out = sortBySeverity([pa('a', 'Minor'), pa('b', 'Severe'), pa('c', 'Extreme'), pa('d', 'Severe')]);
    expect(out.map((a) => a.id)).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('polygonsBounds', () => {
  it('covers the outer rings of every polygon', () => {
    expect(
      polygonsBounds([
        [[[-100, 35], [-99, 35], [-99, 36]]],
        [[[-98, 34], [-97.5, 34.5], [-98, 34.2]], [[-200, -90]]], // hole ignored
      ]),
    ).toEqual({ west: -100, south: 34, east: -97.5, north: 36 });
    expect(polygonsBounds([])).toBeNull();
  });
});

describe('findAlert', () => {
  const warning: WarningPolygon = {
    id: 'w1',
    event: 'Tornado Warning',
    severity: 'Extreme',
    areaDesc: 'X County',
    polygons: [[[[-100, 35], [-99, 35], [-99, 36]]]],
    parameters: {},
  };

  it('prefers the point alert (full text) and notes a polygon', () => {
    const a = findAlert('w1', [[pa('w1', 'Extreme', { description: 'Take cover' })]], [warning]);
    expect(a?.description).toBe('Take cover');
    expect(a?.hasPolygon).toBe(true);
  });

  it('falls back to the warning, then null', () => {
    const a = findAlert('w1', [[]], [warning]);
    expect(a?.event).toBe('Tornado Warning');
    expect(a?.hasPolygon).toBe(true);
    expect(a && 'polygons' in a).toBe(false);
    expect(findAlert('x', [[pa('y', 'Minor')]], [warning])).toBeNull();
    expect(findAlert('y', [[pa('y', 'Minor')]], [])?.hasPolygon).toBe(false);
  });

  it('builds the detail route', () => {
    expect(alertHref('urn:oid:2.49/x')).toBe('/alert?id=urn%3Aoid%3A2.49%2Fx');
  });
});

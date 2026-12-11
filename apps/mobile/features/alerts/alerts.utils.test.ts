import { describe, expect, it } from '@jest/globals';

import {
  alertColor,
  formatAlertTime,
  formatUntil,
  pointInMultiPolygon,
  pointInPolygon,
  pointInRing,
  sortByPriority,
  warningDetails,
  warningsAtPoint,
  type WarningPolygon,
} from './alerts.utils';

const SQUARE = [
  [-97, 35],
  [-96, 35],
  [-96, 36],
  [-97, 36],
  [-97, 35],
];
const HOLE = [
  [-96.8, 35.2],
  [-96.2, 35.2],
  [-96.2, 35.8],
  [-96.8, 35.8],
];
// Concave "L": the notch (upper right) is outside.
const L_SHAPE = [
  [0, 0],
  [2, 0],
  [2, 1],
  [1, 1],
  [1, 2],
  [0, 2],
];

function warning(id: string, event: string, polygons: number[][][][], extra: Partial<WarningPolygon> = {}): WarningPolygon {
  return { id, event, severity: 'Severe', areaDesc: '', polygons, ...extra };
}

describe('point in polygon', () => {
  it('handles a simple ring, open or closed', () => {
    expect(pointInRing(-96.5, 35.5, SQUARE)).toBe(true);
    expect(pointInRing(-96.5, 35.5, SQUARE.slice(0, -1))).toBe(true);
    expect(pointInRing(-95.5, 35.5, SQUARE)).toBe(false);
    expect(pointInRing(-96.5, 36.5, SQUARE)).toBe(false);
  });

  it('handles concave rings', () => {
    expect(pointInRing(0.5, 1.5, L_SHAPE)).toBe(true);
    expect(pointInRing(1.5, 0.5, L_SHAPE)).toBe(true);
    expect(pointInRing(1.5, 1.5, L_SHAPE)).toBe(false);
  });

  it('excludes holes', () => {
    expect(pointInPolygon(-96.9, 35.5, [SQUARE, HOLE])).toBe(true);
    expect(pointInPolygon(-96.5, 35.5, [SQUARE, HOLE])).toBe(false);
    expect(pointInPolygon(-96.5, 35.5, [])).toBe(false);
  });

  it('checks every polygon of a MultiPolygon', () => {
    const far = SQUARE.map(([x, y]) => [x + 10, y]);
    expect(pointInMultiPolygon(-86.5, 35.5, [[SQUARE], [far]])).toBe(true);
    expect(pointInMultiPolygon(-90, 35.5, [[SQUARE], [far]])).toBe(false);
  });

  it('returns the warnings at a point, most important first', () => {
    const ws = [
      warning('svr', 'Severe Thunderstorm Warning', [[SQUARE]]),
      warning('ffw', 'Flash Flood Warning', [[SQUARE.map(([x, y]) => [x + 5, y])]]),
      warning('tor', 'Tornado Warning', [[SQUARE]]),
    ];
    expect(warningsAtPoint(ws, -96.5, 35.5).map((w) => w.id)).toEqual(['tor', 'svr']);
    expect(warningsAtPoint(ws, -80, 35.5)).toEqual([]);
  });
});

describe('colors', () => {
  it('uses the NWS hazard colors for the polygon events', () => {
    expect(alertColor('Tornado Warning')).toBe('#FF0000');
    expect(alertColor('Severe Thunderstorm Warning')).toBe('#FFA500');
    expect(alertColor('Flash Flood Warning')).toBe('#00FF00');
    expect(alertColor('Special Marine Warning')).toBe('#FFA500');
    expect(alertColor('Snow Squall Warning')).toBe('#C71585');
    expect(alertColor('Dust Storm Warning')).toBe('#FFE4C4');
    expect(alertColor('Extreme Wind Warning')).toBe('#FF8C00');
    expect(alertColor('Tornado Watch')).toBe('#FFFF00');
    expect(alertColor('Winter Storm Warning')).toBe('#FF69B4');
  });

  it('falls back to severity, then gray', () => {
    expect(alertColor('Made Up Warning', 'Extreme')).toBe('#FF0000');
    expect(alertColor('Made Up Statement', 'Minor')).toBe('#87CEEB');
    expect(alertColor('Made Up Statement')).toBe('#C0C0C0');
  });

  it('sorts by priority, stable', () => {
    const items = [{ event: 'Flash Flood Warning' }, { event: 'Tornado Warning' }, { event: 'Other' }, { event: 'Severe Thunderstorm Warning' }];
    expect(sortByPriority(items).map((i) => i.event)).toEqual([
      'Tornado Warning',
      'Severe Thunderstorm Warning',
      'Flash Flood Warning',
      'Other',
    ]);
  });
});

describe('display', () => {
  it('formats local times', () => {
    const d = new Date(2026, 11, 11, 16, 5);
    expect(formatAlertTime(d.toISOString())).toBe('4:05 PM');
    expect(formatAlertTime(new Date(2026, 11, 11, 0, 30).toISOString())).toBe('12:30 AM');
    expect(formatAlertTime(null)).toBeNull();
    expect(formatAlertTime('nope')).toBeNull();
  });

  it('prefers ends over expires and adds the weekday when not today', () => {
    const now = new Date(2026, 11, 11, 12, 0);
    const ends = new Date(2026, 11, 11, 16, 5).toISOString();
    const expires = new Date(2026, 11, 11, 13, 0).toISOString();
    expect(formatUntil({ ends, expires }, now)).toBe('until 4:05 PM');
    expect(formatUntil({ ends: null, expires }, now)).toBe('until 1:00 PM');
    expect(formatUntil({ ends: new Date(2026, 11, 12, 9, 0).toISOString() }, now)).toBe('until Sat 9:00 AM');
    expect(formatUntil({}, now)).toBeNull();
  });

  it('summarises impact parameters', () => {
    expect(
      warningDetails({
        tornadoDetection: 'RADAR INDICATED',
        maxHailSize: '1.00',
        maxWindGust: '60 MPH',
        tornadoDamageThreat: 'CONSIDERABLE',
      }),
    ).toEqual(['Tornado radar indicated', 'Hail 1.00 in', 'Wind 60 mph', 'Considerable damage threat']);
    expect(warningDetails({ maxHailSize: '0.75', thunderstormDamageThreat: 'DESTRUCTIVE' })).toEqual([
      'Hail 0.75 in',
      'Destructive damage threat',
    ]);
    expect(warningDetails({ flashFloodDetection: 'OBSERVED' })).toEqual(['Flash flood observed']);
    expect(warningDetails(undefined)).toEqual([]);
  });
});

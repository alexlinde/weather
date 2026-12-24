import { describe, expect, it } from '@jest/globals';

import type { SavedLocation } from '../locations/locations.store';
import { computeLocationMarkers, LABEL_MIN_ZOOM, shortLabel } from './locationMarkers.utils';

const loc = (id: string, name: string, lat: number | null, lon: number | null): SavedLocation => ({
  id,
  name,
  context: null,
  lat,
  lon,
  stationId: null,
  isHome: id === 'home',
  city: null, isCurrent: id === 'current',
});

// Projects lon -> x, lat -> y; anything with lon > 0 is "off-screen".
const project = (lng: number, lat: number) => (lng > 0 ? null : { x: lng + 200, y: lat });

const locs = [
  loc('home', 'Home', 40, -100),
  loc('a', 'A Very Long Place Name', 41, -101),
  loc('far', 'Far', 40, 50),
  loc('nocoords', 'Pending', null, null),
];

describe('computeLocationMarkers', () => {
  it('drops locations without coordinates or outside the viewport', () => {
    const m = computeLocationMarkers(locs, 'home', project, 10);
    expect(m.map((x) => x.id).sort()).toEqual(['a', 'home']);
  });

  it('labels the selected location always, others only when zoomed in', () => {
    const low = computeLocationMarkers(locs, 'home', project, LABEL_MIN_ZOOM - 1);
    expect(low.find((x) => x.id === 'home')?.showLabel).toBe(true);
    expect(low.find((x) => x.id === 'a')?.showLabel).toBe(false);
    const high = computeLocationMarkers(locs, 'home', project, LABEL_MIN_ZOOM);
    expect(high.find((x) => x.id === 'a')?.showLabel).toBe(true);
  });

  it('never labels the current location, selected or zoomed in', () => {
    const withCurrent = [...locs, loc('current', 'Current location', 39, -99)];
    for (const zoom of [LABEL_MIN_ZOOM - 1, LABEL_MIN_ZOOM + 3]) {
      const m = computeLocationMarkers(withCurrent, 'current', project, zoom).find((x) => x.id === 'current')!;
      expect(m).toMatchObject({ current: true, selected: true, showLabel: false });
    }
    const home = computeLocationMarkers(withCurrent, 'current', project, 10).find((x) => x.id === 'home')!;
    expect(home.current).toBe(false);
  });

  it('puts the selected marker last so it draws on top', () => {
    const m = computeLocationMarkers(locs, 'home', project, 10);
    expect(m[m.length - 1].id).toBe('home');
    expect(m[m.length - 1].selected).toBe(true);
  });

  it('uses projected coordinates and a short label', () => {
    const m = computeLocationMarkers(locs, null, project, 10);
    const a = m.find((x) => x.id === 'a')!;
    expect(a).toMatchObject({ x: 99, y: 41, selected: false });
    expect(a.label).toBe(shortLabel('A Very Long Place Name'));
    expect(a.label.length).toBeLessThanOrEqual(12);
  });
});

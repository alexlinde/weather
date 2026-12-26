import { describe, expect, it, jest } from '@jest/globals';
import type { SliceSuggestion } from '@weather-cloud/shared';

import { RadarCamera } from './RadarCamera';
import { defaultLine, moveLine } from './radarSection.utils';
import {
  inBox,
  revealMove,
  sameLine,
  shortPlace,
  suggestionLabel,
  suggestionLine,
  visibleBox,
  type RevealView,
  type ScreenRect,
} from './radarSliceSuggest.utils';

const HOME = { lng: -120.18, lat: 39.33 };
const RECT: ScreenRect = { left: 20, top: 120, right: 300, bottom: 400 };

const suggestion = (over: Partial<SliceSuggestion> = {}): SliceSuggestion => ({
  id: 's1',
  kind: 'core',
  lat1: 39,
  lon1: -121,
  lat2: 39,
  lon2: -120,
  length_km: 86,
  max_dbz: 52.4,
  top18_m: 4000,
  score: 1,
  ...over,
});

describe('suggestion labels', () => {
  it('names each kind, with the strength where it has one', () => {
    expect(suggestionLabel(suggestion(), 'pin')).toBe('Strongest core · 52 dBZ');
    expect(suggestionLabel(suggestion({ kind: 'across', max_dbz: 45 }), 'pin')).toBe('Across storm · 45 dBZ');
    expect(suggestionLabel(suggestion({ kind: 'across', max_dbz: null }), 'pin')).toBe('Across storm');
    expect(suggestionLabel(suggestion({ kind: 'band' }), 'pin')).toBe('Across the band');
    expect(suggestionLabel(suggestion({ kind: 'place_terrain' }), 'Truckee')).toBe('Over Truckee, across the terrain');
    expect(suggestionLabel(suggestion({ kind: 'place_flow' }), 'pin')).toBe('Over pin, along the flow');
  });

  it('shortens a long place name at a word', () => {
    expect(shortPlace('Truckee, CA')).toBe('Truckee');
    expect(shortPlace('South Lake Tahoe')).toBe('South Lake…');
    expect(shortPlace('Llanfairpwllgwyngyll')).toBe('Llanfairpwllg…');
    expect(shortPlace('South Lake Tahoe').length).toBeLessThanOrEqual(14);
  });
});

describe('sameLine', () => {
  const line = suggestionLine(suggestion());
  it('takes a line within a few percent, either way round', () => {
    expect(sameLine(line, line)).toBe(true);
    expect(sameLine(line, { a: line.b, b: line.a })).toBe(true);
    expect(sameLine(line, { a: { lng: -121.01, lat: 39.005 }, b: line.b })).toBe(true);
    expect(sameLine(line, { a: { lng: -121.1, lat: 39 }, b: line.b })).toBe(false);
  });
});

describe('visibleBox', () => {
  const camera = new RadarCamera();
  camera.setViewport(375, 667, 1);
  camera.jumpTo({ center: HOME, zoom: 8 });
  const unproject = (x: number, y: number) => camera.unproject(x, y);

  it('is the part of the map in the rect', () => {
    const box = visibleBox(RECT, unproject)!;
    expect(inBox(camera.unproject(160, 260)!, box)).toBe(true);
    expect(inBox(camera.unproject(160, 500)!, box)).toBe(false);
    expect(box.west).toBeLessThan(box.east);
    expect(box.south).toBeLessThan(box.north);
  });

  it('is nothing for a sliver, and starts below the sky', () => {
    expect(visibleBox({ ...RECT, bottom: 150 }, unproject)).toBeNull();
    const skyAbove = (x: number, y: number) => (y < 200 ? null : unproject(x, y));
    expect(visibleBox(RECT, skyAbove)!.north).toBeCloseTo(unproject(20, 200)!.lat, 5);
    expect(visibleBox(RECT, () => null)).toBeNull();
  });
});

describe('revealMove', () => {
  const view = (): RevealView & { camera: RadarCamera } => {
    const camera = new RadarCamera();
    camera.setViewport(375, 667, 1);
    camera.jumpTo({ center: HOME, zoom: 8 });
    return {
      camera,
      width: 375,
      height: 667,
      zoom: 8,
      project: (p) => camera.projectUnclipped(p.lng, p.lat),
      unproject: (x, y) => camera.unproject(x, y),
    };
  };

  it('stays put for a line already in view', () => {
    const v = view();
    const line = defaultLine(v.camera.unproject(160, 260)!, 8, 200);
    expect(revealMove(line, RECT, v)).toBeNull();
  });

  it('pans just far enough', () => {
    const v = view();
    const line = defaultLine(v.camera.unproject(160, 520)!, 8, 200);
    const move = revealMove(line, RECT, v) as { center: typeof HOME };
    v.camera.jumpTo({ center: move.center });
    const a = v.camera.project(line.a.lng, line.a.lat)!;
    expect(a.y).toBeCloseTo(RECT.bottom, 0);
    expect(a.x).toBeCloseTo(100, 0);
  });

  it('fits a line longer than the view, without zooming in', () => {
    const v = view();
    const line = moveLine(defaultLine(HOME, 8, 800), HOME);
    const move = revealMove(line, RECT, v);
    expect(move).toMatchObject({ maxZoom: 8, padding: { top: 120, left: 20, right: 75, bottom: 267 } });
  });

  it('fits when an end is behind the camera', () => {
    const unseen = { ...view(), project: jest.fn(() => null) };
    expect(revealMove(defaultLine(HOME, 8, 200), RECT, unseen)).toHaveProperty('bounds');
  });
});

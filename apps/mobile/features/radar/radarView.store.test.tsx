import { describe, it, expect, beforeEach, jest } from '@jest/globals';

import { createRadarReadoutStore, linkSharedPin } from './radarReadout.store';
import { frameIndexForTime, RADAR_VIEW_DEFAULTS, useRadarViewStore } from './radarView.store';
import { applySharedFrame, applySharedView } from './useRadarController';
import type { RadarController } from './RadarController';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const v = () => useRadarViewStore.getState();

beforeEach(() => v().reset());

describe('radarView store', () => {
  it('records camera, frame (null = latest), play state, mode and style', () => {
    v().setCamera({ lng: -100, lat: 40 }, 7.5);
    v().setFrame('2026-12-11T20:00:00Z', false);
    v().setPlaying(true);
    v().setViewMode('3d');
    v().setStyle({ preset: 'severe', dbzMin: 40, opacity: 0.95 });
    expect(v()).toMatchObject({
      center: { lng: -100, lat: 40 },
      zoom: 7.5,
      frameTime: '2026-12-11T20:00:00Z',
      playing: true,
      viewMode: '3d',
      preset: 'severe',
      dbzMin: 40,
      dbzMax: 75,
      opacity: 0.95,
    });
    v().setFrame('2026-12-11T20:02:00Z', true);
    expect(v().frameTime).toBeNull();
  });

  it('finds a frame by timestamp', () => {
    const ts = [{ timestamp: 'a' }, { timestamp: 'b' }];
    expect(frameIndexForTime(ts, 'b')).toBe(1);
    expect(frameIndexForTime(ts, 'z')).toBe(-1);
    expect(frameIndexForTime(ts, null)).toBe(-1);
  });
});

describe('shared pin (carries over between views)', () => {
  it('a pin dropped in one view shows in another; hover stays per view', () => {
    const dashboard = createRadarReadoutStore({ sharedPin: true });
    const unlink = linkSharedPin(dashboard);
    dashboard.getState().setPin({ lng: -97, lat: 35 });
    dashboard.getState().setHover({ lng: 1, lat: 2 });
    expect(dashboard.getState().pin).toEqual({ lng: -97, lat: 35 });

    // The radar screen mounts later and starts with the same pin, no hover.
    const screen = createRadarReadoutStore({ sharedPin: true });
    const unlinkScreen = linkSharedPin(screen);
    expect(screen.getState().pin).toEqual({ lng: -97, lat: 35 });
    expect(screen.getState().hover).toBeNull();

    // Moving / clearing it there updates the dashboard.
    screen.getState().setPin({ lng: -96, lat: 36 });
    expect(dashboard.getState().pin).toEqual({ lng: -96, lat: 36 });
    screen.getState().clearPin();
    expect(dashboard.getState().pin).toBeNull();
    unlinkScreen();
    unlink();
  });

  it('per-view stores (no sharedPin) stay independent', () => {
    const a = createRadarReadoutStore();
    a.getState().setPin({ lng: 1, lat: 1 });
    expect(v().pin).toBeNull();
  });
});

/** Minimal controller double for the apply helpers. */
function fakeController(over: Partial<Record<string, unknown>> = {}) {
  const engine = {
    viewMode: 'composite',
    activePreset: 'all',
    opacity: 0.8,
    dbzMin: 5,
    dbzMax: 75,
    verticalExaggeration: 1,
    playing: false,
    timestamps: [{ timestamp: 't0' }, { timestamp: 't1' }, { timestamp: 't2' }],
    current: 2,
    switchPreset: jest.fn(function (this: { activePreset: string }, k: string) {
      this.activePreset = k;
    }),
    setOpacity: jest.fn(),
    setDbzRange: jest.fn(),
    setVerticalExaggeration: jest.fn(),
    play: jest.fn(),
    setFrameIndex: jest.fn(),
    getCurrentFrameIndex() {
      return this.current;
    },
    ...over,
  };
  const controller = { engine, setViewMode: jest.fn(), requestRender: jest.fn() };
  return { controller: controller as unknown as RadarController, engine, raw: controller };
}

describe('applying the shared view to a newly mounted / refocused view', () => {
  it('applies mode, preset, opacity, dBZ range and vertical scale', () => {
    const { controller, engine, raw } = fakeController();
    applySharedView(controller, {
      ...RADAR_VIEW_DEFAULTS,
      viewMode: 'volume',
      preset: 'custom',
      opacity: 0.5,
      dbzMin: 20,
      dbzMax: 60,
      verticalExaggeration: 3,
    });
    expect(raw.setViewMode).toHaveBeenCalledWith('volume');
    expect(engine.switchPreset).toHaveBeenCalledWith('custom');
    expect(engine.setOpacity).toHaveBeenCalledWith(0.5);
    expect(engine.setDbzRange).toHaveBeenCalledWith(20, 60);
    expect(engine.setVerticalExaggeration).toHaveBeenCalledWith(3);
  });

  it('seeks to the paused frame, or plays', () => {
    const a = fakeController();
    expect(applySharedFrame(a.controller, { frameTime: 't1', playing: false })).toBe(true);
    expect(a.engine.setFrameIndex).toHaveBeenCalledWith(1);

    const b = fakeController();
    applySharedFrame(b.controller, { frameTime: null, playing: false });
    expect(b.engine.setFrameIndex).not.toHaveBeenCalled(); // already on the latest

    const c = fakeController();
    applySharedFrame(c.controller, { frameTime: 'gone', playing: true });
    expect(c.engine.play).toHaveBeenCalled();
  });

  it('waits for timestamps', () => {
    const { controller, engine } = fakeController({ timestamps: [] });
    expect(applySharedFrame(controller, { frameTime: 't1', playing: false })).toBe(false);
    expect(engine.setFrameIndex).not.toHaveBeenCalled();
  });
});

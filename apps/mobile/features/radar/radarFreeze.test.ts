import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockDelete = jest.fn(async (..._a: unknown[]) => undefined);
const mockSnapshot = jest.fn<(gl: unknown, options: { framebuffer?: unknown }) => Promise<{ localUri: string }>>();
jest.mock('expo-file-system/legacy', () => ({ deleteAsync: (...a: unknown[]) => mockDelete(...a) }));
jest.mock('expo-gl', () => ({
  GLView: { takeSnapshotAsync: (gl: unknown, options: { framebuffer?: unknown }) => mockSnapshot(gl, options) },
}));

import type { ExpoWebGLRenderingContext } from 'expo-gl';
import type { WebGLRenderer } from 'three';
import { snapshotFrame } from './glSnapshot.native';
import { RadarController } from './RadarController';
import { RadarEngine } from './RadarEngine';

describe('RadarEngine.hold', () => {
  let ticks: ((t: number) => void)[] = [];
  const tick = (t: number) => ticks.splice(0).forEach((cb) => cb(t));
  beforeEach(() => {
    ticks = [];
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => ticks.push(cb));
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps a playing loop on its frame, still playing, until every hold is released', () => {
    const engine = new RadarEngine({ apiBase: '', isMobile: true });
    engine.timestamps = Array.from({ length: 5 }, (_, i) => ({ timestamp: `2026-01-01T00:0${i}:00Z` })) as typeof engine.timestamps;
    engine.play();
    const at = engine.currentAnimationTime;
    const first = engine.hold();
    const second = engine.hold();
    for (const t of [16, 1000, 2000]) tick(t);
    first();
    first(); // releasing twice counts once
    tick(3000);
    expect(engine.playing).toBe(true);
    expect(engine.currentAnimationTime).toBe(at);
    second();
    expect(ticks).toHaveLength(1);
    engine.destroy();
  });
});

describe('snapshotFrame', () => {
  const makeGl = () => {
    const calls: string[] = [];
    const gl = new Proxy({} as Record<string, unknown>, {
      get: (_t, name) =>
        typeof name === 'symbol' || /^[A-Z]/.test(name) ? name : (..._a: unknown[]) => (calls.push(name), name.startsWith('create') ? { id: 7 } : undefined),
    });
    return { calls, gl: gl as unknown as ExpoWebGLRenderingContext };
  };
  const renderer = {
    getDrawingBufferSize: (v: { set: (x: number, y: number) => unknown }) => v.set(30, 20),
  } as unknown as WebGLRenderer;

  it('draws, reads a resolved framebuffer and deletes GL objects and the file', async () => {
    const { calls, gl } = makeGl();
    mockSnapshot.mockResolvedValue({ localUri: 'file:///a.png' });
    const shot = await snapshotFrame(gl, renderer, () => calls.push('render'));
    expect(calls.indexOf('render')).toBeLessThan(calls.indexOf('blitFramebuffer'));
    expect(mockSnapshot).toHaveBeenCalledTimes(1);
    expect(mockSnapshot.mock.calls[0]![1]).toMatchObject({ framebuffer: { id: 7 }, rect: { x: 0, y: 0, width: 30, height: 20 } });
    expect(calls.slice(-2)).toEqual(['deleteFramebuffer', 'deleteRenderbuffer']);
    shot.dispose();
    expect(mockDelete).toHaveBeenCalledWith('file:///a.png', { idempotent: true });
  });

  it('deletes the GL objects when the snapshot fails', async () => {
    const { calls, gl } = makeGl();
    mockSnapshot.mockRejectedValue(new Error('no'));
    await expect(snapshotFrame(gl, renderer, () => undefined)).rejects.toThrow('no');
    expect(calls.slice(-2)).toEqual(['deleteFramebuffer', 'deleteRenderbuffer']);
  });
});

describe('RadarController.freeze', () => {
  it('draws the still at once, then holds camera, gestures and drawing until the release', async () => {
    let ticks: ((t: number) => void)[] = [];
    const tick = () => ticks.splice(0).forEach((cb) => cb(0));
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => ticks.push(cb));
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const controller = new RadarController({ apiBase: '', isMobile: true, config: null });
    const draw = jest.spyOn(controller.scene, 'render').mockImplementation(() => undefined);
    jest.spyOn(controller.scene, 'init').mockImplementation(() => undefined);
    jest.spyOn(controller.engine, 'start').mockResolvedValue(undefined);
    const removeStill = jest.fn();
    const sync = jest.fn();
    controller.initGL({
      renderer: { dispose: () => undefined } as unknown as WebGLRenderer,
      width: 390,
      height: 844,
      pixelRatio: 3,
      endFrame: () => undefined,
      sync,
      freeze: async (render) => (render(), removeStill),
    });
    tick();
    expect(sync).toHaveBeenCalledTimes(1); // the loop does not run ahead of the GL thread
    draw.mockClear();

    const frozen = controller.freeze();
    expect(draw).toHaveBeenCalledTimes(1);
    const release = await frozen;
    const at = controller.lngLatToScreen(-98.5, 39.5);
    const flush = jest.fn(() => controller.panBy(0, 0, 50, 0));
    controller.requestGestureFlush(flush);
    tick();
    expect(flush).not.toHaveBeenCalled();
    expect(controller.lngLatToScreen(-98.5, 39.5)).toEqual(at);

    release();
    release(); // twice counts once
    expect(removeStill).toHaveBeenCalled();
    tick();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(controller.lngLatToScreen(-98.5, 39.5)).not.toEqual(at);
    controller.dispose();
    ticks = [];
    jest.restoreAllMocks();
  });
});

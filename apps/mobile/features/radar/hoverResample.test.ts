import { describe, expect, it, jest } from '@jest/globals';

import { createHoverResampler } from './hoverResample';
import type { ReadoutPoint } from './radarReadout.store';

function setup() {
  let listener: () => void = () => {};
  let zoom = 1;
  const unsub = jest.fn();
  const source = {
    screenToLngLat: (x: number, y: number): ReadoutPoint => ({ lng: x * zoom, lat: y * zoom }),
    onViewChange: (l: () => void) => {
      listener = l;
      return unsub;
    },
  };
  const frames: (() => void)[] = [];
  const setHover = jest.fn<(p: ReadoutPoint | null) => void>();
  const r = createHoverResampler(
    source,
    setHover,
    (cb) => frames.push(cb),
    (id) => {
      frames[id - 1] = () => {};
    },
  );
  return {
    r,
    setHover,
    unsub,
    fire: () => listener(),
    setZoom: (z: number) => (zoom = z),
    flush: () => frames.splice(0).forEach((f) => f()),
    frames,
  };
}

describe('createHoverResampler', () => {
  it('samples on move and re-samples the same cursor after a view change', () => {
    const t = setup();
    t.r.move(10, 20);
    expect(t.setHover).toHaveBeenLastCalledWith({ lng: 10, lat: 20 });
    t.setZoom(2);
    t.fire();
    expect(t.setHover).toHaveBeenCalledTimes(1); // deferred to the frame
    t.flush();
    expect(t.setHover).toHaveBeenLastCalledWith({ lng: 20, lat: 40 });
  });

  it('coalesces multiple view changes into one sample per frame', () => {
    const t = setup();
    t.r.move(1, 1);
    t.fire();
    t.fire();
    t.fire();
    expect(t.frames).toHaveLength(1);
    t.flush();
    expect(t.setHover).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the cursor is not over the map', () => {
    const t = setup();
    t.fire();
    expect(t.frames).toHaveLength(0);
    t.r.move(1, 1);
    t.r.leave();
    expect(t.setHover).toHaveBeenLastCalledWith(null);
    t.fire();
    t.flush();
    expect(t.setHover).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending sample on leave and unsubscribes on dispose', () => {
    const t = setup();
    t.r.move(1, 1);
    t.fire();
    t.r.leave();
    t.flush();
    expect(t.setHover).toHaveBeenLastCalledWith(null);
    t.r.dispose();
    expect(t.unsub).toHaveBeenCalled();
  });
});

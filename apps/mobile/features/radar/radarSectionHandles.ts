/**
 * Dragging the slice line: which handle a finger landed on (an end, or the
 * middle one that moves the whole line) and where it takes it. Fed by
 * `RadarGestureController` through `DragHandles`.
 */
import type { LngLat } from './mercator';
import type { DragHandles } from './RadarGestureController';
import { useRadarSectionStore } from './radarSection.store';
import { limitEnd, lineMiddle, MIN_SECTION_KM, moveLine, sectionLengthKm } from './radarSection.utils';

/** A finger this close (px) to a handle takes it. */
export const HANDLE_HIT_PX = 26;

type Handle = 'a' | 'b' | 'mid';

export interface HandleProjection {
  /** lng/lat to screen px with the live camera, or null when off-screen. */
  project: (lng: number, lat: number) => { x: number; y: number } | null;
  unproject: (x: number, y: number) => LngLat | null;
}

export function createSectionHandles(view: HandleProjection): DragHandles {
  let held: { handle: Handle; dx: number; dy: number } | null = null;
  const store = useRadarSectionStore;
  return {
    grab(x, y) {
      held = null;
      const { line } = store.getState();
      if (!line) return false;
      let best = HANDLE_HIT_PX;
      // The ends come first: on a short line they win over the middle.
      const handles: [Handle, LngLat][] = [['a', line.a], ['b', line.b], ['mid', lineMiddle(line)]];
      for (const [handle, ll] of handles) {
        const p = view.project(ll.lng, ll.lat);
        if (!p) continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < best) {
          best = d;
          held = { handle, dx: p.x - x, dy: p.y - y };
        }
      }
      return held !== null;
    },
    drag(x, y) {
      const { line, setLine, setDragging } = store.getState();
      if (!held || !line) return;
      // Keep the finger's offset from the handle, so it doesn't jump under the finger.
      const to = view.unproject(x + held.dx, y + held.dy);
      if (!to) return;
      setDragging(true);
      if (held.handle === 'mid') return setLine(moveLine(line, to));
      const fixed = held.handle === 'a' ? line.b : line.a;
      const end = limitEnd(fixed, to);
      if (sectionLengthKm({ a: fixed, b: end }) < MIN_SECTION_KM) return;
      setLine(held.handle === 'a' ? { a: end, b: fixed } : { a: fixed, b: end });
    },
    drop() {
      held = null;
      store.getState().setDragging(false);
    },
  };
}

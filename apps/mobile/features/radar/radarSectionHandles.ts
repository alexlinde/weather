/**
 * Dragging the slice line: which handle a finger landed on (an end, or the
 * middle one that moves the whole line) and where it takes it. Two fingers can
 * hold both ends at once. Fed by
 * `RadarGestureController` through `DragHandles`.
 */
import type { LngLat } from './mercator';
import type { DragHandles } from './RadarGestureController';
import { useRadarSectionStore } from './radarSection.store';
import { limitEnd, limitLine, lineMiddle, MIN_SECTION_KM, moveLine, sectionLengthKm, type SectionLine } from './radarSection.utils';

/** A finger this close (px) to a handle takes it. */
export const HANDLE_HIT_PX = 26;

type Handle = 'a' | 'b' | 'mid';

export interface HandleProjection {
  /** lng/lat to screen px with the live camera, or null when off-screen. */
  project: (lng: number, lat: number) => { x: number; y: number } | null;
  unproject: (x: number, y: number) => LngLat | null;
}

export function createSectionHandles(view: HandleProjection): DragHandles {
  /** Finger id -> its handle, and the handle's offset from the finger (so it doesn't jump under it). */
  const held = new Map<number, { handle: Handle; dx: number; dy: number }>();
  const store = useRadarSectionStore;
  return {
    grab(id, x, y) {
      const { line } = store.getState();
      if (!line) return false;
      const taken = [...held.values()].map((h) => h.handle);
      if (taken.includes('mid')) return false;
      // The ends come first: on a short line they win over the middle.
      const handles: [Handle, LngLat][] = [['a', line.a], ['b', line.b]];
      if (taken.length === 0) handles.push(['mid', lineMiddle(line)]);
      let best = HANDLE_HIT_PX;
      for (const [handle, ll] of handles) {
        const p = taken.includes(handle) ? null : view.project(ll.lng, ll.lat);
        if (!p) continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < best) {
          best = d;
          held.set(id, { handle, dx: p.x - x, dy: p.y - y });
        }
      }
      return held.has(id);
    },
    drag(touches) {
      const { line, setLine, setDragging } = store.getState();
      if (!line) return;
      const to: Partial<Record<Handle, LngLat>> = {};
      for (const t of touches) {
        const h = held.get(t.id);
        const at = h && view.unproject(t.x + h.dx, t.y + h.dy);
        if (at) to[h.handle] = at;
      }
      if (!to.a && !to.b && !to.mid) return;
      setDragging(true);
      if (to.mid) return setLine(moveLine(line, to.mid));
      let next: SectionLine;
      if (to.a && to.b) next = limitLine({ a: to.a, b: to.b });
      else if (to.a) next = { a: limitEnd(line.b, to.a), b: line.b };
      else next = { a: line.a, b: limitEnd(line.a, to.b!) };
      if (sectionLengthKm(next) >= MIN_SECTION_KM) setLine(next);
    },
    drop(id) {
      held.delete(id);
      if (held.size === 0) store.getState().setDragging(false);
    },
  };
}

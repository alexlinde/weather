/**
 * Web hover readout: remembers the last cursor position (canvas px) and
 * re-projects it to lng/lat whenever the view changes (wheel zoom, pan, new
 * tiles, frame advance), at most once per animation frame, and only while the
 * cursor is over the map.
 */
import type { ReadoutPoint } from './radarReadout.store';

interface HoverSource {
  screenToLngLat(x: number, y: number): ReadoutPoint | null;
  onViewChange(listener: () => void): () => void;
}

export interface HoverResampler {
  /** Cursor moved over the map: sample immediately and remember the position. */
  move(x: number, y: number): void;
  /** Cursor left the map (or a drag began): clear the hover and stop re-sampling. */
  leave(): void;
  dispose(): void;
}

export function createHoverResampler(
  source: HoverSource,
  setHover: (p: ReadoutPoint | null) => void,
  raf: (cb: () => void) => number,
  cancelRaf: (id: number) => void,
): HoverResampler {
  let cursor: { x: number; y: number } | null = null;
  let pending: number | null = null;

  const sample = () => {
    if (!cursor) return;
    setHover(source.screenToLngLat(cursor.x, cursor.y));
  };

  const unsubscribe = source.onViewChange(() => {
    if (!cursor || pending !== null) return;
    pending = raf(() => {
      pending = null;
      sample();
    });
  });

  const cancel = () => {
    if (pending !== null) cancelRaf(pending);
    pending = null;
  };

  return {
    move(x, y) {
      cursor = { x, y };
      sample();
    },
    leave() {
      cursor = null;
      cancel();
      setHover(null);
    },
    dispose() {
      cursor = null;
      cancel();
      unsubscribe();
    },
  };
}

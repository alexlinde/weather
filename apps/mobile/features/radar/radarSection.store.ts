/**
 * Vertical slice state of the radar screen (session only): the line on the map,
 * whether a finger is moving it, and the point being read in the slice. The
 * line overlay, the gesture handles and the panel all work from here.
 */
import { create } from 'zustand';

import type { SectionLine } from './radarSection.utils';

export interface SectionProbe {
  /** Fraction along the line (0 = A). */
  t: number;
  /** Meters above sea level. */
  heightM: number;
}

export interface RadarSectionState {
  /** null: the slice is closed. */
  line: SectionLine | null;
  dragging: boolean;
  probe: SectionProbe | null;
  open: (line: SectionLine) => void;
  /** Move the line (no-op when closed). */
  setLine: (line: SectionLine) => void;
  setDragging: (dragging: boolean) => void;
  setProbe: (probe: SectionProbe | null) => void;
  close: () => void;
}

const CLOSED = { line: null, dragging: false, probe: null };

export const useRadarSectionStore = create<RadarSectionState>((set, get) => ({
  ...CLOSED,
  open: (line) => set({ ...CLOSED, line }),
  setLine: (line) => {
    if (get().line) set({ line, probe: null });
  },
  setDragging: (dragging) => {
    if (get().dragging !== dragging) set({ dragging });
  },
  setProbe: (probe) => set({ probe }),
  close: () => set(CLOSED),
}));

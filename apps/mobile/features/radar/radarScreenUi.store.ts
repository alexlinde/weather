/**
 * Radar screen chrome state (session only): the Layers panel and the 3D style the 2D/3D button switches to (Stacked =
 * `3d`, Volume = `volume`; chosen in the Layers panel).
 */
import { create } from 'zustand';

import type { ViewMode } from './types';

export type Style3d = Exclude<ViewMode, 'composite'>;

export interface RadarScreenUiState {
  layersOpen: boolean;
  style3d: Style3d;
  toggleLayers: () => void;
  closeLayers: () => void;
  setStyle3d: (s: Style3d) => void;
  reset: () => void;
}

const DEFAULTS = { layersOpen: false, style3d: '3d' as Style3d };

export const useRadarScreenUiStore = create<RadarScreenUiState>((set) => ({
  ...DEFAULTS,
  toggleLayers: () => set((s) => ({ layersOpen: !s.layersOpen })),
  closeLayers: () => set({ layersOpen: false }),
  setStyle3d: (style3d) => set({ style3d }),
  reset: () => set({ ...DEFAULTS }),
}));

/** Mode the 2D/3D button switches to: composite ↔ the chosen 3D style. */
export function toggled3dMode(mode: ViewMode, style3d: Style3d): ViewMode {
  return mode === 'composite' ? style3d : 'composite';
}

/** What Esc does: close the Layers panel first, then the vertical slice, else the screen. */
export function escapeTarget(layersOpen: boolean, sectionOpen = false): 'layers' | 'section' | 'screen' {
  if (layersOpen) return 'layers';
  return sectionOpen ? 'section' : 'screen';
}

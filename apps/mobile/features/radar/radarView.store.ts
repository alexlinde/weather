/**
 * Shared radar view state: what the user is looking at, carried between the
 * dashboard map and the radar screen (`/radar`).
 *
 * Each mounted radar view has its own GL context and its own RadarController
 * (a three.js scene cannot be shared between WebGL contexts), so the views
 * share this state instead: the active (focused) view publishes camera, frame,
 * play state, mode, preset / opacity / dBZ range and the pin here; a view that
 * mounts or regains focus applies it. The product is shared through
 * `radarProduct.store.ts` (persisted) and the warnings toggle through
 * `warnings.store.ts`. Session only (not persisted).
 */
import { create } from 'zustand';

import type { LngLat } from './mercator';
import type { ReadoutPoint } from './radarReadout.store';
import type { PresetKey, TimestampEntry, ViewMode } from './types';

export interface RadarViewSnapshot {
  /** Camera center and zoom; null until a view has published one. */
  center: LngLat | null;
  zoom: number | null;
  viewMode: ViewMode;
  preset: PresetKey;
  opacity: number;
  verticalExaggeration: number;
  /** The vertical scale is automatic (`useWallScale`): the slider has not been moved since the last reset. */
  autoScale: boolean;
  dbzMin: number;
  dbzMax: number;
  /** Timestamp of the frame shown while paused; null = follow the latest frame. */
  frameTime: string | null;
  playing: boolean;
  /** Dropped readout pin (shared by every view; hover stays per view). */
  pin: ReadoutPoint | null;
  /**
   * Saved location the camera was last centered for. A dashboard map that
   * mounts for a different location starts at that location instead of the
   * shared camera.
   */
  locationKey: string | null;
}

export interface RadarViewState extends RadarViewSnapshot {
  setCamera: (center: LngLat, zoom: number) => void;
  /** Record the frame shown; `isLatest` stores null so the view follows new frames. */
  setFrame: (timestamp: string | null, isLatest: boolean) => void;
  setPlaying: (playing: boolean) => void;
  setViewMode: (mode: ViewMode) => void;
  setStyle: (s: Partial<Pick<RadarViewSnapshot, 'preset' | 'opacity' | 'verticalExaggeration' | 'autoScale' | 'dbzMin' | 'dbzMax'>>) => void;
  setPin: (p: ReadoutPoint) => void;
  /** Center on a saved location: camera (zoom kept by the caller) + its key. */
  centerOnLocation: (key: string | null, center: LngLat, zoom: number) => void;
  clearPin: () => void;
  /** Test helper. */
  reset: () => void;
}

export const RADAR_VIEW_DEFAULTS: RadarViewSnapshot = {
  center: null,
  zoom: null,
  viewMode: 'composite',
  preset: 'all',
  opacity: 0.8,
  verticalExaggeration: 1,
  autoScale: true,
  dbzMin: 5,
  dbzMax: 75,
  frameTime: null,
  playing: false,
  pin: null,
  locationKey: null,
};

export const useRadarViewStore = create<RadarViewState>((set, get) => ({
  ...RADAR_VIEW_DEFAULTS,
  setCamera: (center, zoom) => {
    const s = get();
    if (s.center && s.center.lng === center.lng && s.center.lat === center.lat && s.zoom === zoom) return;
    set({ center: { lng: center.lng, lat: center.lat }, zoom });
  },
  setFrame: (timestamp, isLatest) => {
    const frameTime = isLatest ? null : timestamp;
    if (get().frameTime !== frameTime) set({ frameTime });
  },
  setPlaying: (playing) => {
    if (get().playing !== playing) set({ playing });
  },
  setViewMode: (viewMode) => {
    if (get().viewMode !== viewMode) set({ viewMode });
  },
  setStyle: (s) => set(s),
  setPin: (p) => set({ pin: { lng: p.lng, lat: p.lat } }),
  centerOnLocation: (key, center, zoom) =>
    set({ locationKey: key, center: { lng: center.lng, lat: center.lat }, zoom }),
  clearPin: () => set({ pin: null }),
  reset: () => set({ ...RADAR_VIEW_DEFAULTS }),
}));

/** Index of the frame with this timestamp, or -1 (null / not in the list). */
export function frameIndexForTime(timestamps: readonly Pick<TimestampEntry, 'timestamp'>[], time: string | null): number {
  if (!time) return -1;
  return timestamps.findIndex((t) => t.timestamp === time);
}

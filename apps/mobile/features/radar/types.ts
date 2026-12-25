/**
 * Shared types for the radar feature (mirrors the backend /api/radar contract).
 */

export type ViewMode = 'composite' | '3d' | 'volume';
export type PresetKey = 'all' | 'precip' | 'severe' | 'custom';

import type { ProductId } from './radarProducts.utils';

/** Controller actions the radar chrome calls (from `useRadarController`). */
export interface RadarControlsActions {
  togglePlay: () => void;
  seek: (idx: number) => void;
  setMode: (mode: ViewMode) => void;
  setPreset: (key: PresetKey) => void;
  setOpacity: (val: number) => void;
  setVerticalExaggeration: (val: number) => void;
  setDbzRange: (min: number, max: number) => void;
  setProduct?: (id: ProductId) => void;
  toggleWarnings?: () => void;
}

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** One entry from GET /api/radar/timestamps. */
export interface TimestampEntry {
  timestamp: string;
  bounds?: GeoBounds;
  has_motion?: boolean;
  gap_before_s?: number | null;
  is_gap?: boolean;
  /** Frame revision; bumped when the server rebuilds the frame (tile URLs carry it). */
  rev?: number;
  /** Motion-field revision; bumped when the motion field is (re)computed. */
  motion_rev?: number;
  has_composite?: boolean;
  /** All MRMS levels are stored, so the frame has vertical slices. */
  has_volume?: boolean;
  /** MRMS levels (of `total_levels`, 33) natively published by NOAA for this frame. */
  native_levels?: number;
  total_levels?: number;
  /** Levels contributing to the composite: native + carried forward. */
  composite_levels?: number;
  /** Display levels (of 8) native / present incl. carry-forward — 3D/volume. */
  native_tilts?: number;
  total_tilts?: number;
  /** Attached MRMS products for this frame: {product id: rev}. Reflectivity isn't listed. */
  products?: Record<string, number>;
}

export interface GapInfo {
  expected_cadence_s: number;
  gap_count: number;
  max_gap_s: number;
}

export interface TimestampsResponse {
  timestamps: TimestampEntry[];
  count: number;
  motion?: { max_disp_deg: number };
  gap_info?: GapInfo;
}

export interface RadarConfig {
  stadia_api_key: string;
  maptiler_api_key: string;
  default_station: string;
}

/** Emitted to the host UI whenever the active animation frame changes. */
export interface FrameUpdate {
  index: number;
  total: number;
  timestamp: string | null;
  formattedTime: string;
  isGap: boolean;
  gapMinutes: number | null;
}

export interface PresetValues {
  dbzMin: number;
  dbzMax: number;
  intensity: number;
}

/** A tile address in the slippy-map / atlas scheme. */
export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

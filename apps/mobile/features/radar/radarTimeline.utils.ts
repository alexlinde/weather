/**
 * Pure helpers for the radar screen timeline (`components/RadarTimeline.tsx`):
 * tick marks, time labels, frame stepping and scrubber position math. Positions
 * are fractions of the scrubber width by frame index (frames are evenly spaced
 * on the scrubber, so ticks line up with the frames the scrubber can select);
 * time labels are interpolated between the frames around them.
 */
import { formatTimestamp } from './RadarEngine';
import { hapticTick } from '../../shared/lib/haptics';
import type { FrameUpdate, TimestampEntry, ViewMode } from './types';

export interface TimelineTick {
  /** 0 = oldest frame, 1 = newest. */
  frac: number;
  index: number;
  /** The frame follows a data gap (`is_gap`). */
  gap: boolean;
}

/** Above this many frames, ticks are drawn per 10 minutes instead of per frame. */
export const MAX_FRAME_TICKS = 60;

const TEN_MIN_MS = 10 * 60_000;

function frac(i: number, n: number): number {
  return n <= 1 ? 1 : i / (n - 1);
}

/**
 * One tick per frame (≤ 60 frames), else one per 10-minute boundary crossed;
 * gap frames always get a tick, flagged.
 */
export function timelineTicks(
  timestamps: readonly Pick<TimestampEntry, 'timestamp' | 'is_gap'>[],
  maxFrameTicks = MAX_FRAME_TICKS,
): TimelineTick[] {
  const n = timestamps.length;
  if (n === 0) return [];
  const perFrame = n <= maxFrameTicks;
  const ticks: TimelineTick[] = [];
  let lastBucket = NaN;
  for (let i = 0; i < n; i++) {
    const gap = !!timestamps[i].is_gap;
    const bucket = Math.floor(Date.parse(timestamps[i].timestamp) / TEN_MIN_MS);
    if (perFrame || gap || bucket !== lastBucket) ticks.push({ frac: frac(i, n), index: i, gap });
    lastBucket = bucket;
  }
  return ticks;
}

/** Step the frame index by ±n, clamped to the loop (no wrap). */
export function stepFrameIndex(index: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, index + delta));
}

/** Frame index for a scrubber position (fraction of its width). */
export function indexAtFraction(f: number, total: number): number {
  if (total <= 1) return 0;
  const c = Math.max(0, Math.min(1, f));
  return Math.round(c * (total - 1));
}

/** Frame time with the gap annotation: "14:08 (+4m)" on a gap frame. */
export function frameTimeLabel(frame: Pick<FrameUpdate, 'timestamp' | 'isGap' | 'gapMinutes'>): string {
  const t = formatTimestamp(frame.timestamp);
  return frame.isGap && frame.gapMinutes ? `${t} (+${frame.gapMinutes}m)` : t;
}

export function modeLabel(mode: ViewMode): string {
  return mode === 'composite' ? '2D' : mode === '3d' ? '3D' : 'Volume';
}

/**
 * Frame stepping shared by the dashboard map and the radar screen: one frame back / forward
 * through the controller's `seek`, with a haptic tick. At a loop end it is a no-op unless the
 * loop is playing (then it pauses on that frame via the seek).
 */
export function makeRadarStep(
  frame: Pick<FrameUpdate, 'index' | 'total'>,
  playing: boolean,
  seek: (index: number) => void,
): (delta: -1 | 1) => void {
  return (delta) => {
    const next = stepFrameIndex(frame.index, delta, frame.total);
    if (next === frame.index && !playing) return;
    seek(next);
    hapticTick();
  };
}

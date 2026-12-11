/**
 * Pure helpers for the radar screen timeline (`components/RadarTimeline.tsx`):
 * tick marks, time labels, frame stepping and scrubber position math. Positions
 * are fractions of the scrubber width by frame index (frames are evenly spaced
 * on the scrubber, so ticks line up with the frames the scrubber can select);
 * time labels are interpolated between the frames around them.
 */
import { formatTimestamp } from './RadarEngine';
import type { FrameUpdate, TimestampEntry } from './types';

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

export interface TimelineLabel {
  frac: number;
  text: string;
}

/** Label step for a loop span: hours for ≥ 2 h, half hours for ≥ 40 min, else 15 min. */
export function labelStepMinutes(spanMs: number): number {
  const min = spanMs / 60_000;
  if (min >= 120) return 60;
  if (min >= 40) return 30;
  return 15;
}

/**
 * Local clock-time labels ("14:00", "14:30") on round times inside the loop,
 * positioned between the frames around them. Labels closer than `minSpacingPx`
 * to the previous one, to the left edge, or within `reserveEndPx` of the right
 * end (where the "now" marker sits) are dropped.
 */
export function timelineLabels(
  timestamps: readonly Pick<TimestampEntry, 'timestamp'>[],
  widthPx: number,
  opts: { minSpacingPx?: number; reserveEndPx?: number; edgePx?: number } = {},
): TimelineLabel[] {
  const n = timestamps.length;
  if (n < 2 || !(widthPx > 0)) return [];
  const minSpacing = opts.minSpacingPx ?? 44;
  const reserveEnd = opts.reserveEndPx ?? 36;
  const edge = opts.edgePx ?? 18;
  const times = timestamps.map((t) => Date.parse(t.timestamp));
  const first = times[0];
  const last = times[n - 1];
  if (!(last > first)) return [];
  const stepMs = labelStepMinutes(last - first) * 60_000;
  // Round times in local time (zones with :30 / :45 offsets included).
  const offsetMs = new Date(first).getTimezoneOffset() * 60_000;
  let c = Math.ceil((first - offsetMs) / stepMs) * stepMs + offsetMs;
  const out: TimelineLabel[] = [];
  let lastX = -Infinity;
  let i = 0;
  for (; c <= last; c += stepMs) {
    while (i < n - 2 && times[i + 1] < c) i++;
    const t0 = times[i];
    const t1 = times[i + 1];
    const f = frac(i + (t1 > t0 ? Math.min(1, Math.max(0, (c - t0) / (t1 - t0))) : 0), n);
    const x = f * widthPx;
    if (x < edge || x > widthPx - reserveEnd || x - lastX < minSpacing) continue;
    out.push({ frac: f, text: formatTimestamp(new Date(c).toISOString()) });
    lastX = x;
  }
  return out;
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

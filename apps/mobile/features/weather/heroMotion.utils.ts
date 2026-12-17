/**
 * Pure rules behind the hero's motion cues (see `useChangeFlash`, `HeroModule`): which way a polled value moved,
 * and how stale the observation is.
 */

/** A value's change between polls: `up` / `down` for numbers, `changed` for anything else, null for no change. */
export type ChangeDirection = 'up' | 'down' | 'changed' | null;

/** First number in a display value ("−3", "29.92", "SSW 12 G 20" → 12); U+2212 counts as a minus. Null when none. */
export function leadingNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const m = /([-−]?)(\d+(?:\.\d+)?)/.exec(value);
  if (!m) return null;
  const n = parseFloat(m[2]);
  return m[1] ? -n : n;
}

/**
 * How a displayed value changed between two polls. Numbers compare numerically (a rise is `up`); when both are
 * numbers and equal but the text differs ("SSW 12" → "W 12"), or either side is not a number ("Calm", "—"), any
 * text difference is `changed`. Same text → null.
 */
export function changeDirection(
  prev: string | number | null | undefined,
  next: string | number | null | undefined,
): ChangeDirection {
  const a = prev ?? null;
  const b = next ?? null;
  if (a === b) return null;
  const pa = leadingNumber(a);
  const pb = leadingNumber(b);
  if (pa !== null && pb !== null && pa !== pb) return pb > pa ? 'up' : 'down';
  return String(a) === String(b) ? null : 'changed';
}

/** Observation age thresholds (ms): the age text turns the warning color past 15 min, and pulses past 30. */
export const STALE_AFTER_MS = 15 * 60_000;
export const OLD_AFTER_MS = 30 * 60_000;

export type Staleness = 'fresh' | 'stale' | 'old';

/** Staleness of an observation (epoch in s) at `nowMs`; unknown epoch → fresh (nothing to flag). */
export function staleness(observationEpoch: number | null | undefined, nowMs: number): Staleness {
  if (observationEpoch === null || observationEpoch === undefined) return 'fresh';
  const age = nowMs - observationEpoch * 1000;
  if (age > OLD_AFTER_MS) return 'old';
  if (age > STALE_AFTER_MS) return 'stale';
  return 'fresh';
}

/** Whole minutes since the observation (the pulse fires once per new minute); null when unknown. */
export function ageMinutes(observationEpoch: number | null | undefined, nowMs: number): number | null {
  if (observationEpoch === null || observationEpoch === undefined) return null;
  return Math.max(0, Math.floor((nowMs - observationEpoch * 1000) / 60_000));
}

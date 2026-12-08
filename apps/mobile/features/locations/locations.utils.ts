import type { CurrentObservation } from '@weather-cloud/shared';
import type { SavedLocation } from './locations.store';

/** "just now" (< 1 min), "N min ago", "N h ago". Future/invalid times read as "just now". */
export function formatUpdatedAgo(observationEpoch: number | null | undefined, nowMs: number): string | null {
  if (observationEpoch === null || observationEpoch === undefined || !Number.isFinite(observationEpoch)) {
    return null;
  }
  const minutes = Math.floor((nowMs - observationEpoch * 1000) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

/**
 * One-line description of where a location's data comes from, e.g.
 * `Station: Park Slope · 0.3 mi · updated 3 min ago` or
 * `Your station · KCATRUCK306 · updated just now`.
 */
export function formatSourceLine(
  location: Pick<SavedLocation, 'stationId'>,
  current: Pick<CurrentObservation, 'stationId' | 'neighborhood' | 'distanceMi' | 'observationEpoch'>,
  nowMs: number,
): string {
  const parts: string[] = [];
  if (location.stationId) {
    parts.push('Your station', location.stationId);
  } else {
    parts.push(`Station: ${current.neighborhood ?? current.stationId}`);
    if (typeof current.distanceMi === 'number') parts.push(`${current.distanceMi.toFixed(1)} mi`);
  }
  const ago = formatUpdatedAgo(current.observationEpoch, nowMs);
  if (ago) parts.push(`updated ${ago}`);
  return parts.join(' · ');
}

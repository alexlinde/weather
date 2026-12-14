import type { CurrentObservation } from '@weather-cloud/shared';

/** An observation older than this is "not reporting" (matches the backend's 30 min station rule). */
export const STATION_FRESH_S = 30 * 60;

/** The station picker route for a location. */
export function stationHref(locationId: string): `/station?locationId=${string}` {
  return `/station?locationId=${encodeURIComponent(locationId)}`;
}

/** True when an observation is recent (≤ 30 min) and has a temperature, i.e. usable on the dashboard. */
export function isReportingObservation(
  obs: Pick<CurrentObservation, 'observationEpoch' | 'temp'>,
  nowMs: number,
): boolean {
  const epoch = obs.observationEpoch;
  if (obs.temp === null || obs.temp === undefined) return false;
  if (epoch === null || epoch === undefined || !Number.isFinite(epoch)) return false;
  return nowMs / 1000 - epoch <= STATION_FRESH_S;
}

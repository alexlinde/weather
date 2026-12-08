import {
  CurrentObservationResponseSchema,
  ForecastResponseSchema,
  HistoryResponseSchema,
  type CurrentObservation,
  type ForecastDay,
  type HistoryDay,
} from '@weather-cloud/shared';
import { apiFetch } from '../../shared/lib/api-client';
import type { Units } from './weather.utils';

/**
 * How to resolve the current observation:
 * - `{ stationId }` — a pinned personal weather station.
 * - `{ lat, lon }` — the backend picks the nearest fresh, QC-passing station
 *   (404 if none is nearby); the response carries `distanceMi`.
 */
export type CurrentQuery = { stationId: string } | { lat: number; lon: number };

export async function getCurrentObservation(
  query: CurrentQuery,
  units: Units,
): Promise<CurrentObservation> {
  const params: Record<string, string> =
    'stationId' in query
      ? { stationId: query.stationId, units }
      : { lat: query.lat.toString(), lon: query.lon.toString(), units };
  const raw = await apiFetch('/api/weather/current', params);
  const parsed = CurrentObservationResponseSchema.parse(raw);
  return parsed.data;
}

export async function getForecast(
  lat: number,
  lon: number,
  units: Units,
): Promise<ForecastDay[]> {
  const raw = await apiFetch('/api/weather/forecast', {
    lat: lat.toString(),
    lon: lon.toString(),
    units,
  });
  const parsed = ForecastResponseSchema.parse(raw);
  return parsed.data;
}

export async function getHistory(
  stationId: string,
  units: Units,
): Promise<HistoryDay[]> {
  const raw = await apiFetch('/api/weather/history', { stationId, units });
  const parsed = HistoryResponseSchema.parse(raw);
  return parsed.data;
}

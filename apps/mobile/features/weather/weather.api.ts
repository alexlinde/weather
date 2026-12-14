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
 * - `{ stationId }` — that personal weather station, whatever its age.
 * - `{ lat, lon }` — the backend picks the nearest fresh, QC-passing station
 *   (404 if none is nearby); the response carries `distanceMi`.
 * - `{ stationId, lat, lon }` — pinned with fallback: the station if it is
 *   reporting, else the nearest reporting one, returned with `fallbackFrom`.
 */
export type CurrentQuery =
  | { stationId: string; lat?: undefined; lon?: undefined }
  | { stationId?: undefined; lat: number; lon: number }
  | { stationId: string; lat: number; lon: number };

/** Query parameters for a `CurrentQuery`. */
export function currentQueryParams(query: CurrentQuery, units: Units): Record<string, string> {
  const params: Record<string, string> = { units };
  if (query.stationId !== undefined) params.stationId = query.stationId;
  if (query.lat !== undefined && query.lon !== undefined) {
    params.lat = query.lat.toString();
    params.lon = query.lon.toString();
  }
  return params;
}

export async function getCurrentObservation(
  query: CurrentQuery,
  units: Units,
): Promise<CurrentObservation> {
  const raw = await apiFetch('/api/weather/current', currentQueryParams(query, units));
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

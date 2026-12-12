import { HourlyForecastResponseSchema, type HourlyForecastResponse } from '@weather-cloud/shared';
import { apiFetch } from '../../shared/lib/api-client';
import type { Units } from '../weather/weather.utils';

export interface HourlyQuery {
  lat: number;
  lon: number;
  units: Units;
  /** Station for the observed overlay (the dashboard's current station); null for none. */
  stationId: string | null;
}

/** GET /api/weather/hourly — NWS hourly forecast plus the station's observed hours. */
export async function getHourly(q: HourlyQuery): Promise<HourlyForecastResponse> {
  const params: Record<string, string> = { lat: q.lat.toFixed(4), lon: q.lon.toFixed(4), units: q.units };
  if (q.stationId) params.stationId = q.stationId;
  const raw = await apiFetch('/api/weather/hourly', params);
  return HourlyForecastResponseSchema.parse(raw);
}

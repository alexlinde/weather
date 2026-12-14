import { NearbyStationsResponseSchema, type NearbyStation } from '@weather-cloud/shared';
import { apiFetch } from '../../shared/lib/api-client';
import type { Units } from '../weather/weather.utils';

/** Up to 8 nearby QC-passing personal weather stations, nearest first, each flagged `reporting`. */
export async function getNearbyStations(lat: number, lon: number, units: Units): Promise<NearbyStation[]> {
  const raw = await apiFetch('/api/weather/stations/near', {
    lat: lat.toString(),
    lon: lon.toString(),
    units,
  });
  return NearbyStationsResponseSchema.parse(raw).data;
}

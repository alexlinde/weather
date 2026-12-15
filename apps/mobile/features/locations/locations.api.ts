import { LocationSearchResponseSchema, type LocationResult } from '@weather-cloud/shared';
import { apiFetch } from '../../shared/lib/api-client';

/** Minimum query length accepted by the backend search endpoint. */
export const MIN_SEARCH_QUERY_LENGTH = 2;

/**
 * Geocode a free-text query (city, ZIP, address) via the backend.
 * Queries shorter than {@link MIN_SEARCH_QUERY_LENGTH} (after trimming)
 * resolve to `[]` without a network call.
 */
export async function searchLocations(query: string): Promise<LocationResult[]> {
  const q = query.trim();
  if (q.length < MIN_SEARCH_QUERY_LENGTH) return [];
  const raw = await apiFetch('/api/weather/locations/search', { query: q });
  const parsed = LocationSearchResponseSchema.parse(raw);
  return parsed.data;
}

/**
 * Reverse geocode a point via the backend (`/api/weather/locations/point`): the
 * place there (its lat/lon are the requested point), or null when there is none.
 */
export async function reverseGeocode(lat: number, lon: number): Promise<LocationResult | null> {
  const raw = await apiFetch('/api/weather/locations/point', { lat: lat.toString(), lon: lon.toString() });
  return LocationSearchResponseSchema.parse(raw).data[0] ?? null;
}

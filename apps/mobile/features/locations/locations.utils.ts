import type { SavedLocation } from './locations.store';

/**
 * What a location is called on screen: the current location's place once known
 * ("Flushing" of "Flushing, Queens", the text of its row in the Locations list), else its name.
 */
export function displayName(location: Pick<SavedLocation, 'name' | 'context' | 'isCurrent'>): string {
  return (location.isCurrent && location.context?.split(',')[0].trim()) || location.name;
}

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

const EARTH_RADIUS_KM = 6371;

/** Great-circle distance in km (haversine). */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** "39.33, −120.18": a place without a name. */
export function formatCoords(lat: number, lon: number): string {
  const f = (v: number) => v.toFixed(2).replace('-', '−');
  return `${f(lat)}, ${f(lon)}`;
}

/**
 * Short place text from a geocoder result: the name plus the first context part
 * that differs from it ("Truckee" + "California, United States" → "Truckee, California").
 */
export function placeText(result: { name: string; context?: string | null }): string {
  const name = result.name.trim();
  const parts = (result.context ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && p !== name);
  if (!name) return parts.slice(0, 2).join(', ');
  return parts.length > 0 ? `${name}, ${parts[0]}` : name;
}

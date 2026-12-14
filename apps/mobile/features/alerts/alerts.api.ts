/**
 * NWS alerts via the backend proxy (never api.weather.gov directly).
 * - GET /api/alerts/active: warning polygons for the radar map.
 * - GET /api/alerts/point:  all alerts affecting a point (dashboard banner).
 */
import { apiFetch } from '../../shared/lib/api-client';
import { fetchJson } from '../../shared/lib/fetchWithTimeout';
import type { ActiveWarningsResponse, PointAlertsResponse } from './alerts.utils';

/** The radar takes an explicit API base (like its other endpoints). */
export async function getActiveWarnings(apiBase: string): Promise<ActiveWarningsResponse> {
  const body = await fetchJson<ActiveWarningsResponse>(`${apiBase}/api/alerts/active`);
  if (!Array.isArray(body?.alerts)) throw new Error('Malformed warnings response');
  return body;
}

export async function getPointAlerts(lat: number, lon: number): Promise<PointAlertsResponse> {
  const body = await apiFetch<PointAlertsResponse>('/api/alerts/point', {
    lat: lat.toFixed(3),
    lon: lon.toFixed(3),
  });
  if (!Array.isArray(body?.alerts)) throw new Error('Malformed alerts response');
  return body;
}

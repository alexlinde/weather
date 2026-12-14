import { API_BASE_URL } from './constants';
import { APIError, fetchJson } from './fetchWithTimeout';

export { APIError };

/** GET a backend JSON endpoint (15 s timeout covering the body; non-2xx → `APIError`). */
export async function apiFetch<T>(path: string, params?: Record<string, string>): Promise<T> {
  const url = new URL(`${API_BASE_URL}${path}`);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
  }
  return fetchJson<T>(url.toString(), { headers: { Accept: 'application/json' } });
}

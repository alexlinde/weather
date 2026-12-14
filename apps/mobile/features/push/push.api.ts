/**
 * Push registration via the backend (/api/push/*). Native only; the backend
 * talks to the Expo push service.
 */
import type { ApiComponents } from '@weather-cloud/shared';
import { API_BASE_URL } from '../../shared/lib/constants';
import { fetchJson } from '../../shared/lib/fetchWithTimeout';
import type { RegisterRequest } from './push.utils';

type RegisterResponse = ApiComponents['schemas']['RegisterResponse'];
type UnregisterResponse = ApiComponents['schemas']['UnregisterResponse'];
type TestPushResponse = ApiComponents['schemas']['TestPushResponse'];

/** Non-2xx throws `APIError` (FastAPI `{detail}`); 15 s timeout. */
function send<T>(method: 'POST' | 'DELETE', path: string, body: unknown): Promise<T> {
  return fetchJson<T>(`${API_BASE_URL}${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function registerPush(req: RegisterRequest): Promise<RegisterResponse> {
  return send<RegisterResponse>('POST', '/api/push/register', req);
}

export function unregisterPush(token: string): Promise<UnregisterResponse> {
  return send<UnregisterResponse>('DELETE', '/api/push/register', { token });
}

export function sendTestPush(token: string): Promise<TestPushResponse> {
  return send<TestPushResponse>('POST', '/api/push/test', { token });
}

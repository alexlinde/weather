/**
 * Push registration via the backend (/api/push/*). Native only; the backend
 * talks to the Expo push service.
 */
import type { ApiComponents } from '@weather-cloud/shared';
import { APIError } from '../../shared/lib/api-client';
import { API_BASE_URL } from '../../shared/lib/constants';
import type { RegisterRequest } from './push.utils';

type RegisterResponse = ApiComponents['schemas']['RegisterResponse'];
type UnregisterResponse = ApiComponents['schemas']['UnregisterResponse'];
type TestPushResponse = ApiComponents['schemas']['TestPushResponse'];

async function send<T>(method: 'POST' | 'DELETE', path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { detail?: unknown };
      if (typeof json.detail === 'string' && json.detail) message = json.detail;
    } catch {
      // ignore
    }
    throw new APIError(message, res.status);
  }
  return res.json() as Promise<T>;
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

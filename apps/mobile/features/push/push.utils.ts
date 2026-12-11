/**
 * Push notifications: pure helpers (no native modules).
 */
import type { ApiComponents } from '@weather-cloud/shared';
import type { SavedLocation } from '../locations/locations.store';

export type PushLocation = ApiComponents['schemas']['PushLocation'];
export type RegisterRequest = ApiComponents['schemas']['RegisterRequest'];

/** Backend caps (backend/push.py). */
export const MAX_PUSH_LOCATIONS = 25;
export const MAX_NAME_LENGTH = 80;

/** Saved locations the backend can watch: those with coordinates (home gets
 * them from its first observation), capped at MAX_PUSH_LOCATIONS. */
export function toPushLocations(locations: readonly SavedLocation[]): PushLocation[] {
  const out: PushLocation[] = [];
  for (const l of locations) {
    if (l.lat === null || l.lon === null) continue;
    const name = l.name.trim().slice(0, MAX_NAME_LENGTH) || 'Location';
    out.push({ id: l.id, name, lat: l.lat, lon: l.lon });
    if (out.length >= MAX_PUSH_LOCATIONS) break;
  }
  return out;
}

/** Stable key for "did the registered locations change" (add, remove, rename, move). */
export function pushSignature(locations: readonly PushLocation[]): string {
  return locations
    .map((l) => `${l.id}|${l.name}|${l.lat.toFixed(3)}|${l.lon.toFixed(3)}`)
    .join(';');
}

export interface AlertNotificationData {
  alertId: string;
  locationId: string;
}

/** The `data` the backend attaches to alert notifications, or null (e.g. the test push). */
export function parseAlertNotificationData(data: unknown): AlertNotificationData | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.alertId !== 'string' || !d.alertId) return null;
  if (typeof d.locationId !== 'string' || !d.locationId) return null;
  return { alertId: d.alertId, locationId: d.locationId };
}

interface ConstantsLike {
  expoConfig?: { extra?: { eas?: { projectId?: unknown } | null } | null } | null;
  easConfig?: { projectId?: unknown } | null;
}

/** EAS projectId written by `eas init` (app config `extra.eas.projectId`), or null. */
export function resolveProjectId(constants: ConstantsLike): string | null {
  const id = constants.expoConfig?.extra?.eas?.projectId ?? constants.easConfig?.projectId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

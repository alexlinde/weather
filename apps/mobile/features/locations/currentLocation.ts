/**
 * Device location for the built-in current location (and the welcome screen's
 * "Use current location"). expo-location on iOS; `navigator.geolocation` on web.
 * Permission is never requested unless the caller asks (`prompt`).
 */
import * as Location from 'expo-location';
import { CURRENT_ID, useLocationsStore } from './locations.store';
import { reverseGeocode } from './locations.api';
import { placeText } from './locations.utils';
import { useWeatherStore } from '../weather/weather.store';
import { useCurrentLocationStore, type LocationPermission } from './currentLocation.store';

/** A last known position younger than this is good enough to start with. */
export const LAST_KNOWN_MAX_AGE_MS = 10 * 60 * 1000;
/** Give up on a fresh fix after this long. */
export const FIX_TIMEOUT_MS = 15_000;

export interface Fix {
  lat: number;
  lon: number;
}

export type FixResult =
  | { status: 'ok'; fix: Fix }
  | { status: 'denied' }
  | { status: 'error'; message: string };

function toPermission(status: string | undefined): LocationPermission {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  if (status === 'undetermined') return 'undetermined';
  return 'unknown';
}

/**
 * Check (and, with `prompt`, request when undetermined) foreground permission;
 * records it in the store. Errors (e.g. no Permissions API in this browser) read
 * as `unknown`.
 */
export async function ensurePermission(prompt: boolean): Promise<LocationPermission> {
  let permission: LocationPermission;
  try {
    permission = toPermission((await Location.getForegroundPermissionsAsync()).status);
    if (prompt && permission !== 'granted' && permission !== 'denied') {
      permission = toPermission((await Location.requestForegroundPermissionsAsync()).status);
    }
  } catch {
    permission = 'unknown';
  }
  useCurrentLocationStore.setState({ permission, checked: true });
  return permission;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Could not find your location')), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function toFix(pos: Location.LocationObject | null): Fix | null {
  const lat = pos?.coords.latitude;
  const lon = pos?.coords.longitude;
  return typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
    ? { lat, lon }
    : null;
}

async function lastKnownFix(): Promise<Fix | null> {
  try {
    return toFix(await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }));
  } catch {
    return null;
  }
}

async function freshFix(): Promise<Fix> {
  const pos = await withTimeout(
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
    FIX_TIMEOUT_MS,
  );
  const fix = toFix(pos);
  if (!fix) throw new Error('Could not find your location');
  return fix;
}

/** A place lookup is in flight (one at a time). */
let lookingUp = false;
/** The stored point the geocoder answered without a city: not asked again this session. */
let noCityAt: string | null = null;

/**
 * Look up the current location's place text and city for its stored coordinates,
 * when the city is missing (new fix, failed lookup, state from before the field).
 * Best effort: a failure is retried on the next fix.
 */
function lookUpPlace(): void {
  const stored = () => useLocationsStore.getState().locations.find((l) => l.id === CURRENT_ID);
  const { lat = null, lon = null, city = null } = stored() ?? {};
  if (lookingUp || lat === null || lon === null || city !== null) return;
  const key = `${lat},${lon}`;
  if (key === noCityAt) return;
  lookingUp = true;
  reverseGeocode(lat, lon)
    .then((r) => {
      if (!r?.city?.trim()) noCityAt = key;
      if (r) useLocationsStore.getState().setCurrentContext(lat, lon, placeText(r), r.city ?? null);
    })
    .catch(() => undefined)
    .finally(() => {
      lookingUp = false;
      // Moved on meanwhile: that fix's own lookup was skipped, do it now.
      const now = stored();
      if (now && (now.lat !== lat || now.lon !== lon)) lookUpPlace();
    });
}

/**
 * Apply a device fix to the current location. Written only when it has no
 * coordinates yet or moved ≥ `CURRENT_MOVE_KM` (no refetch / push churn); if it is
 * selected, its weather is then force-refetched. Either way the place is looked up
 * when its city is missing. Returns whether the coordinates changed.
 */
export function applyCurrentFix(fix: Fix): boolean {
  const locations = useLocationsStore.getState();
  const moved = locations.setCurrentCoordinates(fix.lat, fix.lon);
  lookUpPlace();
  if (!moved) return false;
  const { selectedId, locations: list } = useLocationsStore.getState();
  const updated = list.find((l) => l.id === CURRENT_ID);
  if (updated && selectedId === CURRENT_ID) {
    void useWeatherStore.getState().fetchLocation(updated, { force: true });
  }
  return true;
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Could not find your location';
}

/** Web: a denial can surface only as a GeolocationPositionError (code 1) from the fix itself. */
function isPermissionDenied(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 1;
}

let inFlight: Promise<void> | null = null;

/** Test helper. */
export function __resetCurrentLocationForTests(): void {
  inFlight = null;
  lookingUp = false;
  noCityAt = null;
  useCurrentLocationStore.setState({ permission: 'unknown', checked: false, locating: false, error: null });
}

/**
 * Refresh the current location: check permission (request it only with
 * `prompt`), then apply the last known position (if recent) and a fresh
 * Balanced fix. One fix at a time; overlapping calls share it.
 */
export async function refreshCurrentLocation(opts: { prompt?: boolean } = {}): Promise<void> {
  const permission = await ensurePermission(opts.prompt ?? false);
  // `unknown` (web without a Permissions API) may still work: the browser asks itself
  // when prompting was requested; otherwise don't trigger a browser prompt on our own.
  if (permission !== 'granted' && !(permission === 'unknown' && opts.prompt)) return;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    useCurrentLocationStore.setState({ locating: true, error: null });
    try {
      const last = await lastKnownFix();
      if (last) applyCurrentFix(last);
      applyCurrentFix(await freshFix());
      useCurrentLocationStore.setState({ locating: false, error: null });
    } catch (err) {
      useCurrentLocationStore.setState({
        locating: false,
        error: errorText(err),
        // Web: a denial can surface only here (GeolocationPositionError.PERMISSION_DENIED).
        ...(isPermissionDenied(err) ? { permission: 'denied' as const } : {}),
      });
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/**
 * One fix for the welcome screen ("Use current location"): requests permission
 * if needed, then the last known position (if recent) or a fresh fix. The fix
 * also updates the current location.
 */
export async function getDeviceFix(): Promise<FixResult> {
  const permission = await ensurePermission(true);
  if (permission === 'denied' || permission === 'undetermined') return { status: 'denied' };
  try {
    const fix = (await lastKnownFix()) ?? (await freshFix());
    applyCurrentFix(fix);
    return { status: 'ok', fix };
  } catch (err) {
    if (isPermissionDenied(err)) {
      useCurrentLocationStore.setState({ permission: 'denied' });
      return { status: 'denied' };
    }
    return { status: 'error', message: errorText(err) };
  }
}

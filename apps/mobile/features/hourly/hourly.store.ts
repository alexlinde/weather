import { create } from 'zustand';
import type { HourlyForecast } from '@weather-cloud/shared';
import { getHourly, type HourlyQuery } from './hourly.api';
import { useLocationsStore } from '../locations/locations.store';
import { isStaleInFlight } from '../../shared/lib/fetchWithTimeout';

/** Data younger than this is reused for the same query unless forced. */
export const HOURLY_FRESH_MS = 10 * 60 * 1000;
/** How often the section re-checks freshness while mounted. */
export const HOURLY_POLL_MS = 5 * 60 * 1000;

export interface LocationHourly {
  data: HourlyForecast | null;
  /** False outside NWS coverage; null until known. */
  covered: boolean | null;
  loading: boolean;
  /** Set when the last load failed; prior data is kept. */
  error: string | null;
  fetchedAt: number | null;
  /** Query key the data belongs to (see `queryKey`). */
  key: string | null;
  /** The last query, for refresh(). */
  query: HourlyQuery | null;
  /** Epoch ms the current load started (a load past `STALE_IN_FLIGHT_MS` is dead). */
  loadingSince?: number | null;
}

export const EMPTY_LOCATION_HOURLY: LocationHourly = {
  data: null,
  covered: null,
  loading: false,
  error: null,
  fetchedAt: null,
  key: null,
  query: null,
};

export function pointKey(lat: number, lon: number): string {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}

export function queryKey(q: HourlyQuery): string {
  return `${pointKey(q.lat, q.lon)}|${q.units}|${q.stationId ?? ''}`;
}

export interface HourlyState {
  byLocation: Record<string, LocationHourly>;
  fetchHourly: (locationId: string, query: HourlyQuery, opts?: { force?: boolean }) => Promise<void>;
  /** Force-refetch a location's last query (pull to refresh). */
  refresh: (locationId: string) => Promise<void>;
}

let requestCounter = 0;
const latestRequest = new Map<string, number>();

/** Test helper. */
export function __resetHourlyRequestsForTests(): void {
  requestCounter = 0;
  latestRequest.clear();
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Hourly forecast unavailable';
}

export const useHourlyStore = create<HourlyState>()((set, get) => {
  const patch = (id: string, p: Partial<LocationHourly>) =>
    set((s) => ({
      byLocation: { ...s.byLocation, [id]: { ...(s.byLocation[id] ?? EMPTY_LOCATION_HOURLY), ...p } },
    }));

  return {
    byLocation: {},

    fetchHourly: async (locationId, query, opts = {}) => {
      const key = queryKey(query);
      const entry = get().byLocation[locationId];
      const fresh = entry?.key === key && entry.fetchedAt !== null && Date.now() - entry.fetchedAt < HOURLY_FRESH_MS;
      const sameQueryRunning =
        entry?.loading &&
        entry.query &&
        queryKey(entry.query) === key &&
        (entry.loadingSince == null || !isStaleInFlight(entry.loadingSince));
      if (!opts.force && (fresh || sameQueryRunning)) return;

      const req = ++requestCounter;
      latestRequest.set(locationId, req);
      // Another point drops the old data at once; other units / station keep it
      // on screen (it carries its own units) until the new data lands.
      const samePoint = entry?.query && pointKey(entry.query.lat, entry.query.lon) === pointKey(query.lat, query.lon);
      const loadingSince = Date.now();
      patch(
        locationId,
        samePoint ? { loading: true, loadingSince, query } : { ...EMPTY_LOCATION_HOURLY, loading: true, loadingSince, query },
      );
      try {
        const res = await getHourly(query);
        if (latestRequest.get(locationId) !== req) return;
        patch(locationId, {
          data: res.data,
          covered: res.covered,
          loading: false,
          error: null,
          fetchedAt: Date.now(),
          key,
        });
      } catch (err) {
        if (latestRequest.get(locationId) !== req) return;
        patch(locationId, { loading: false, error: errorMessage(err) });
      }
    },

    refresh: async (locationId) => {
      const q = get().byLocation[locationId]?.query;
      if (q) await get().fetchHourly(locationId, q, { force: true });
    },
  };
});

// Drop data for removed locations.
useLocationsStore.subscribe((state, prev) => {
  if (state.locations === prev.locations) return;
  const ids = new Set(state.locations.map((l) => l.id));
  const byLocation = useHourlyStore.getState().byLocation;
  const removed = Object.keys(byLocation).filter((id) => !ids.has(id));
  if (removed.length === 0) return;
  const next = { ...byLocation };
  for (const id of removed) {
    delete next[id];
    latestRequest.delete(id);
  }
  useHourlyStore.setState({ byLocation: next });
});

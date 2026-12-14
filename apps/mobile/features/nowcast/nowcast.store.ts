import { create } from 'zustand';
import type { NowcastResponse } from '@weather-cloud/shared';
import { getLatestFrameTimestamp, getNowcast } from './nowcast.api';
import { isStaleInFlight } from '../../shared/lib/fetchWithTimeout';

/** A nowcast younger than this is reused for the same point unless forced. */
export const NOWCAST_FRESH_MS = 2 * 60 * 1000;
/** How often the card checks for a new radar frame. */
export const NOWCAST_POLL_MS = 60 * 1000;

export interface LocationNowcast {
  data: NowcastResponse | null;
  loading: boolean;
  /** Set when the last load failed; prior data is kept. */
  error: string | null;
  /** Epoch ms of the last successful load. */
  fetchedAt: number | null;
  /** "lat,lon" the data was fetched for (a moved location refetches). */
  point: string | null;
  /** Epoch ms the current load started (a load past `STALE_IN_FLIGHT_MS` is dead). */
  loadingSince?: number | null;
}

export const EMPTY_LOCATION_NOWCAST: LocationNowcast = {
  data: null,
  loading: false,
  error: null,
  fetchedAt: null,
  point: null,
};

export interface FetchNowcastOptions {
  /** Ignore freshness (e.g. a new radar frame was published). */
  force?: boolean;
}

export interface NowcastState {
  byLocation: Record<string, LocationNowcast>;
  fetchNowcast: (locationId: string, lat: number, lon: number, opts?: FetchNowcastOptions) => Promise<void>;
  /** Refetch if the backend has a newer radar frame than the stored nowcast. */
  refreshIfNewFrame: (locationId: string, lat: number, lon: number) => Promise<void>;
}

// Request bookkeeping (never rendered): only the newest request per location applies.
let requestCounter = 0;
const latestRequest = new Map<string, number>();

/** Test helper. */
export function __resetNowcastRequestsForTests(): void {
  requestCounter = 0;
  latestRequest.clear();
}

export function pointKey(lat: number, lon: number): string {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Nowcast unavailable';
}

export const useNowcastStore = create<NowcastState>()((set, get) => {
  const patch = (id: string, p: Partial<LocationNowcast>) =>
    set((s) => ({
      byLocation: { ...s.byLocation, [id]: { ...(s.byLocation[id] ?? EMPTY_LOCATION_NOWCAST), ...p } },
    }));

  return {
    byLocation: {},

    fetchNowcast: async (locationId, lat, lon, opts = {}) => {
      const point = pointKey(lat, lon);
      const entry = get().byLocation[locationId];
      const fresh =
        entry?.point === point &&
        entry.fetchedAt !== null &&
        Date.now() - entry.fetchedAt < NOWCAST_FRESH_MS;
      const samePointRunning = entry?.loading && entry.point === point && (entry.loadingSince == null || !isStaleInFlight(entry.loadingSince));
      if (!opts.force && (fresh || samePointRunning)) return;

      const req = ++requestCounter;
      latestRequest.set(locationId, req);
      // A different point invalidates the old data immediately.
      const loadingSince = Date.now();
      patch(
        locationId,
        entry?.point === point
          ? { loading: true, loadingSince }
          : { ...EMPTY_LOCATION_NOWCAST, loading: true, loadingSince, point },
      );
      try {
        const data = await getNowcast(lat, lon);
        if (latestRequest.get(locationId) !== req) return;
        patch(locationId, { data, loading: false, error: null, fetchedAt: Date.now(), point });
      } catch (err) {
        if (latestRequest.get(locationId) !== req) return;
        patch(locationId, { loading: false, error: errorMessage(err) });
      }
    },

    refreshIfNewFrame: async (locationId, lat, lon) => {
      let latest: string | null;
      try {
        latest = await getLatestFrameTimestamp();
      } catch {
        return; // keep what we have; the next poll retries
      }
      const entry = get().byLocation[locationId];
      const point = pointKey(lat, lon);
      if (latest === null) return;
      if (entry?.data?.frame_timestamp === latest && entry.point === point) return;
      await get().fetchNowcast(locationId, lat, lon, { force: true });
    },
  };
});

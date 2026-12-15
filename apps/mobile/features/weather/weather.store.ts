import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { getPersistStorage } from '../../shared/lib/persist-storage';
import { isStaleInFlight } from '../../shared/lib/fetchWithTimeout';
import type { CurrentObservation, ForecastDay, HistoryDay } from '@weather-cloud/shared';
import { getCurrentObservation, getForecast, getHistory, type CurrentQuery } from './weather.api';
import { isUnits, type Units } from './weather.utils';
import {
  useLocationsStore,
  selectSelectedLocation,
  type SavedLocation,
} from '../locations/locations.store';

/** Data younger than this is not refetched unless forced. */
export const FRESH_MS = 5 * 60 * 1000;
/** The dashboard re-requests the selected location this often while focused (non-forced). */
export const WEATHER_POLL_MS = 10 * 60 * 1000;
/** The full-screen loading state offers a Retry after this long. */
export const LOADING_RETRY_AFTER_MS = 10_000;
/** The full-screen error state (nothing loaded) retries this often while focused. */
export const ERROR_RETRY_MS = 30_000;

export const WEATHER_STORAGE_KEY = 'weather.prefs';

export interface LocationWeather {
  current: CurrentObservation | null;
  forecast: ForecastDay[];
  history: HistoryDay[];
  /** Units the stored data is expressed in (null until something has loaded). */
  units: Units | null;
  loading: boolean;
  /** Set when the current observation could not be loaded. Prior data is kept. */
  error: string | null;
  /** Epoch ms of the last successful current-observation load; null = never / stale. */
  lastUpdated: number | null;
}

export const EMPTY_LOCATION_WEATHER: LocationWeather = {
  current: null,
  forecast: [],
  history: [],
  units: null,
  loading: false,
  error: null,
  lastUpdated: null,
};

export interface FetchLocationOptions {
  /** Ignore freshness and any in-flight request (the newer request wins). */
  force?: boolean;
}

export interface WeatherState {
  /** Global display units; persisted. */
  units: Units;
  /** True once the persisted `units` preference has been loaded (or loading failed). */
  hasHydrated: boolean;
  byLocation: Record<string, LocationWeather>;

  fetchLocation: (location: SavedLocation, opts?: FetchLocationOptions) => Promise<void>;
  /** Force-refetch the currently selected location. */
  refreshSelected: () => Promise<void>;
  /** Set units; when they change, mark every location stale and force-refetch the selected one. */
  setUnits: (units: Units) => void;
}

// Per-location request bookkeeping (not state: never rendered).
// `latestRequest[id]` is the sequence number of the newest request for `id`;
// a result is applied only if it is still the newest and units are unchanged.
let requestCounter = 0;
const latestRequest = new Map<string, number>();
/**
 * id → units and start time of the in-flight request for that location. One
 * older than `STALE_IN_FLIGHT_MS` is treated as dead (a non-forced call
 * replaces it; the newer request wins via `latestRequest`).
 */
const inFlight = new Map<string, { units: Units; startedAt: number }>();

/** Test helper: reset module-level request bookkeeping. */
export function __resetWeatherRequestsForTests(): void {
  requestCounter = 0;
  latestRequest.clear();
  inFlight.clear();
}

/**
 * The current-observation query for a location: pinned with coordinates →
 * pinned with fallback (`{stationId, lat, lon}`); pinned without coordinates
 * (home before its first observation) → `{stationId}`; automatic → `{lat, lon}`;
 * null when the location can't be resolved.
 */
export function currentQueryFor(
  location: Pick<SavedLocation, 'stationId' | 'lat' | 'lon'>,
): CurrentQuery | null {
  const { lat, lon } = location;
  if (location.stationId) {
    return lat !== null && lon !== null
      ? { stationId: location.stationId, lat, lon }
      : { stationId: location.stationId };
  }
  return lat !== null && lon !== null ? { lat, lon } : null;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export const useWeatherStore = create<WeatherState>()(
  persist(
    (set, get) => {
      const patch = (id: string, partial: Partial<LocationWeather>) =>
        set((s) => ({
          byLocation: {
            ...s.byLocation,
            [id]: { ...(s.byLocation[id] ?? EMPTY_LOCATION_WEATHER), ...partial },
          },
        }));

      return {
        units: 'e',
        hasHydrated: false,
        byLocation: {},

        fetchLocation: async (location, opts) => {
          const id = location.id;
          const force = opts?.force ?? false;
          // The current location without a device fix has nothing to fetch (the
          // dashboard shows its locating state); its first fix triggers the fetch.
          if (location.isCurrent && (location.lat === null || location.lon === null)) return;
          const units = get().units;
          const prior = get().byLocation[id];

          if (!force) {
            // An in-flight request in other units will be discarded, so don't defer to it;
            // nor to one that has stalled past every timeout.
            const running = inFlight.get(id);
            if (running && running.units === units && !isStaleInFlight(running.startedAt)) return;
            if (
              prior?.lastUpdated != null &&
              prior.units === units &&
              Date.now() - prior.lastUpdated < FRESH_MS
            ) {
              return;
            }
          }

          const seq = ++requestCounter;
          latestRequest.set(id, seq);
          inFlight.set(id, { units, startedAt: Date.now() });
          patch(id, { loading: true, error: null });

          const isCurrentRequest = () => latestRequest.get(id) === seq;
          const isApplicable = () => isCurrentRequest() && get().units === units;

          const query = currentQueryFor(location);

          let current: CurrentObservation | null = null;
          let currentError: string | null = null;
          try {
            if (!query) throw new Error('Location has no station or coordinates');
            current = await getCurrentObservation(query, units);
          } catch (err) {
            currentError = errorMessage(err, 'Failed to fetch current conditions');
          }

          // Fill in a pinned location's (e.g. home's) coordinates from its station;
          // never from a fallback station (its coordinates are not the pinned one's).
          // Only while this is still the newest request and the location is still
          // that station without coordinates (e.g. the welcome screen may have set
          // home elsewhere meanwhile).
          if (current && location.stationId && !current.fallbackFrom && isCurrentRequest()) {
            const live = useLocationsStore.getState().locations.find((l) => l.id === id);
            if (live && live.stationId === location.stationId && (live.lat === null || live.lon === null)) {
              useLocationsStore.getState().setCoordinates(id, current.lat, current.lon);
            }
          }

          const lat = location.lat ?? current?.lat ?? null;
          const lon = location.lon ?? current?.lon ?? null;
          const [forecastRes, historyRes] = await Promise.allSettled([
            // Forecast needs only coordinates, so it is attempted even when the
            // current observation failed (e.g. no fresh station near a place).
            lat !== null && lon !== null && isApplicable()
              ? getForecast(lat, lon, units)
              : Promise.reject(new Error('skipped')),
            current && isApplicable()
              ? getHistory(current.stationId, units)
              : Promise.reject(new Error('skipped')),
          ]);

          if (!isCurrentRequest()) return; // a newer request owns this location now
          inFlight.delete(id);
          if (get().units !== units) {
            // Units changed mid-flight: discard the result entirely.
            patch(id, { loading: false });
            return;
          }

          const before = get().byLocation[id] ?? EMPTY_LOCATION_WEATHER;
          // Prior values may only be kept if they are in the same units.
          const keep = before.units === units ? before : EMPTY_LOCATION_WEATHER;
          const forecast = forecastRes.status === 'fulfilled' ? forecastRes.value : keep.forecast;
          const gotAnything = current !== null || forecastRes.status === 'fulfilled';

          if (current) {
            patch(id, {
              current,
              forecast,
              history: historyRes.status === 'fulfilled' ? historyRes.value : keep.history,
              units,
              loading: false,
              error: null,
              lastUpdated: Date.now(),
            });
          } else if (gotAnything) {
            // Current failed but the forecast loaded: show it, keep the error,
            // leave lastUpdated untouched so the next visit retries.
            patch(id, {
              current: keep.current,
              forecast,
              history: keep.history,
              units,
              loading: false,
              error: currentError,
            });
          } else {
            patch(id, { loading: false, error: currentError });
          }
        },

        refreshSelected: async () => {
          const location = selectSelectedLocation(useLocationsStore.getState());
          if (location) await get().fetchLocation(location, { force: true });
        },

        setUnits: (units) => {
          if (!isUnits(units) || units === get().units) return;
          set((s) => {
            const byLocation: Record<string, LocationWeather> = {};
            for (const [id, w] of Object.entries(s.byLocation)) {
              byLocation[id] = { ...w, lastUpdated: null };
            }
            return { units, byLocation };
          });
          void get().refreshSelected();
        },
      };
    },
    {
      name: WEATHER_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s) => ({ units: s.units }),
      merge: (persisted, current) => {
        const u = (persisted as { units?: unknown } | undefined)?.units;
        // Unknown persisted values fall back to the default ('e').
        return { ...current, units: isUnits(u) ? u : current.units };
      },
      onRehydrateStorage: () => () => {
        useWeatherStore.setState({ hasHydrated: true });
      },
    },
  ),
);

/** Ids whose coordinates moved (both before and after known, and different); a first fill-in is not a move. */
export function movedLocationIds(prev: readonly SavedLocation[], next: readonly SavedLocation[]): string[] {
  const before = new Map(prev.map((l) => [l.id, l]));
  const out: string[] = [];
  for (const l of next) {
    const p = before.get(l.id);
    if (!p || p.lat === null || p.lon === null || l.lat === null || l.lon === null) continue;
    if (p.lat !== l.lat || p.lon !== l.lon) out.push(l.id);
  }
  return out;
}

// Drop cached data (and invalidate in-flight requests) for removed locations.
// A moved location (the current location after a new fix, home set elsewhere)
// must not show the old place's weather: its in-flight request is invalidated,
// and its data is dropped, or, while it is selected, kept on screen only as
// stale (lastUpdated null) until the refetch that the mover starts lands.
useLocationsStore.subscribe((state, prev) => {
  if (state.locations === prev.locations) return;
  const ids = new Set(state.locations.map((l) => l.id));
  const byLocation = useWeatherStore.getState().byLocation;
  const removed = Object.keys(byLocation).filter((id) => !ids.has(id));
  for (const id of inFlight.keys()) {
    if (!ids.has(id)) removed.push(id);
  }
  const moved = movedLocationIds(prev.locations, state.locations);
  if (removed.length === 0 && moved.length === 0) return;
  const next = { ...byLocation };
  for (const id of [...removed, ...moved]) {
    latestRequest.delete(id);
    inFlight.delete(id);
  }
  for (const id of removed) delete next[id];
  for (const id of moved) {
    const entry = next[id];
    if (!entry) continue;
    if (id === state.selectedId) next[id] = { ...entry, loading: false, lastUpdated: null };
    else delete next[id];
  }
  useWeatherStore.setState({ byLocation: next });
});

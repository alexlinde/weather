import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { z } from 'zod';
import { getPersistStorage } from '../../shared/lib/persist-storage';
import { isStaleInFlight } from '../../shared/lib/fetchWithTimeout';
import {
  CurrentObservationSchema,
  ForecastDaySchema,
  HistoryDaySchema,
  UnitsSchema,
  type CurrentObservation,
  type ForecastDay,
  type HistoryDay,
} from '@weather-cloud/shared';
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
/** Persisted weather older than this is not restored on launch. */
export const RESTORE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface LocationWeather {
  current: CurrentObservation | null;
  forecast: ForecastDay[];
  history: HistoryDay[];
  /** Units the stored data is expressed in (null until something has loaded). */
  units: Units | null;
  loading: boolean;
  /** Set when the current observation could not be loaded. Prior data is kept. */
  error: string | null;
  /** Epoch ms of the last successful current-observation load; null = never / stale (restored data is stale). */
  lastUpdated: number | null;
  /** Epoch ms when data (current or forecast) last loaded; kept on restore (age cap). */
  fetchedAt: number | null;
  /**
   * Coordinates the data was fetched for (the location's, else the observation's); null when
   * unknown or no longer valid (a moved location's stale data). Only entries with coordinates
   * are persisted, and restored only while the location still has exactly these coordinates.
   */
  coords: { lat: number; lon: number } | null;
}

export const EMPTY_LOCATION_WEATHER: LocationWeather = {
  current: null,
  forecast: [],
  history: [],
  units: null,
  loading: false,
  error: null,
  lastUpdated: null,
  fetchedAt: null,
  coords: null,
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

          const coords = lat !== null && lon !== null ? { lat, lon } : null;
          if (current) {
            patch(id, {
              current,
              forecast,
              history: historyRes.status === 'fulfilled' ? historyRes.value : keep.history,
              units,
              loading: false,
              error: null,
              lastUpdated: Date.now(),
              fetchedAt: Date.now(),
              coords,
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
              fetchedAt: Date.now(),
              coords,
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
      // 2: per-location data persisted (1 held only `units`; its `units` still loads).
      version: 2,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s): PersistedWeather => ({ units: s.units, byLocation: persistableEntries(s) }),
      // Accept any version: `units` is read the same way, `byLocation` is validated entry by entry.
      migrate: (persisted) => persisted as PersistedWeather,
      merge: (persisted, current) => {
        const p = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as {
          units?: unknown;
          byLocation?: unknown;
        };
        // Unknown persisted values fall back to the default ('e').
        const units = isUnits(p.units) ? p.units : current.units;
        pendingRestore = validRestoredEntries(p.byLocation, units, Date.now());
        return { ...current, units };
      },
      onRehydrateStorage: () => () => {
        useWeatherStore.setState({ hasHydrated: true });
        applyPendingRestore();
      },
    },
  ),
);

// ---------------------------------------------------------------------------
// Persisted per-location data (offline cold start)
// ---------------------------------------------------------------------------

const CoordsSchema = z.object({ lat: z.number(), lon: z.number() });

/** One persisted location entry: data only, never loading / error / freshness state. */
const PersistedEntrySchema = z.object({
  current: CurrentObservationSchema.nullable(),
  forecast: z.array(ForecastDaySchema),
  history: z.array(HistoryDaySchema),
  units: UnitsSchema,
  fetchedAt: z.number(),
  coords: CoordsSchema,
});
type PersistedEntry = z.infer<typeof PersistedEntrySchema>;

interface PersistedWeather {
  units: Units;
  byLocation: Record<string, PersistedEntry>;
}

/**
 * Restored entries waiting for the locations store: validated for shape, units and
 * age in `merge`, checked against the saved locations once both stores have hydrated
 * (`applyPendingRestore`). Null when there is nothing pending.
 */
let pendingRestore: Record<string, PersistedEntry> | null = null;

/** Test helper: drop restored entries that have not been applied yet. */
export function __resetPendingRestoreForTests(): void {
  pendingRestore = null;
}

function sameCoords(a: { lat: number; lon: number }, lat: number | null, lon: number | null): boolean {
  return lat !== null && lon !== null && Math.abs(a.lat - lat) < 1e-6 && Math.abs(a.lon - lon) < 1e-6;
}

/**
 * The entries to persist: data in the global units, with known coordinates and less than
 * `RESTORE_MAX_AGE_MS` old, for saved locations only (all ids while the locations store
 * has not hydrated). Restored entries not yet applied are carried over unchanged.
 */
function persistableEntries(s: Pick<WeatherState, 'units' | 'byLocation'>): Record<string, PersistedEntry> {
  const locations = useLocationsStore.getState();
  const ids = locations.hasHydrated ? new Set(locations.locations.map((l) => l.id)) : null;
  const now = Date.now();
  const out: Record<string, PersistedEntry> = { ...(pendingRestore ?? {}) };
  for (const [id, w] of Object.entries(s.byLocation)) {
    if (ids && !ids.has(id)) continue;
    if (w.units !== s.units || w.coords === null || w.fetchedAt === null) continue;
    if (now - w.fetchedAt > RESTORE_MAX_AGE_MS) continue;
    if (w.current === null && w.forecast.length === 0) continue;
    out[id] = {
      current: w.current,
      forecast: w.forecast,
      history: w.history,
      units: w.units,
      fetchedAt: w.fetchedAt,
      coords: w.coords,
    };
  }
  return out;
}

/** Persisted entries that parse, are in `units` and are at most `RESTORE_MAX_AGE_MS` old. */
export function validRestoredEntries(raw: unknown, units: Units, now: number): Record<string, PersistedEntry> {
  const out: Record<string, PersistedEntry> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [id, value] of Object.entries(raw)) {
    const parsed = PersistedEntrySchema.safeParse(value);
    if (!parsed.success) continue;
    const e = parsed.data;
    if (e.units !== units) continue;
    if (now - e.fetchedAt > RESTORE_MAX_AGE_MS || e.fetchedAt > now + 60_000) continue;
    if (e.current === null && e.forecast.length === 0) continue;
    out[id] = e;
  }
  return out;
}

/**
 * Once both persisted stores have hydrated: restore pending entries for saved
 * locations whose coordinates are still exactly the ones the data was fetched
 * for (a removed or moved location never shows another place's weather). Restored
 * data is never fresh (`lastUpdated` null): the first fetch always refetches.
 */
function applyPendingRestore(): void {
  if (pendingRestore === null) return;
  if (!useWeatherStore.getState().hasHydrated || !useLocationsStore.getState().hasHydrated) return;
  const pending = pendingRestore;
  pendingRestore = null;
  const state = useWeatherStore.getState();
  const byLocation = { ...state.byLocation };
  let changed = false;
  for (const location of useLocationsStore.getState().locations) {
    const e = pending[location.id];
    if (!e || byLocation[location.id]) continue; // a fetch already owns it
    if (e.units !== state.units || !sameCoords(e.coords, location.lat, location.lon)) continue;
    byLocation[location.id] = { ...EMPTY_LOCATION_WEATHER, ...e, lastUpdated: null };
    changed = true;
  }
  // Also persists again, without the dropped entries.
  useWeatherStore.setState(changed ? { byLocation } : {});
}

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
  if (state.hasHydrated && !prev.hasHydrated) applyPendingRestore();
  if (state.locations === prev.locations) return;
  const ids = new Set(state.locations.map((l) => l.id));
  const byLocation = useWeatherStore.getState().byLocation;
  const removed = Object.keys(byLocation).filter((id) => !ids.has(id));
  for (const id of inFlight.keys()) {
    if (!ids.has(id)) removed.push(id);
  }
  const moved = movedLocationIds(prev.locations, state.locations);
  // Data fetched for other coordinates than the location's now (e.g. the current
  // location's first fix this session, after data restored for an older fix that
  // was not persisted) counts as moved too.
  for (const l of state.locations) {
    const coords = byLocation[l.id]?.coords;
    if (coords && l.lat !== null && l.lon !== null && !sameCoords(coords, l.lat, l.lon) && !moved.includes(l.id)) {
      moved.push(l.id);
    }
  }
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
    // coords null: the old place's data is neither persisted nor re-checked.
    if (id === state.selectedId) next[id] = { ...entry, loading: false, lastUpdated: null, coords: null };
    else delete next[id];
  }
  useWeatherStore.setState({ byLocation: next });
});

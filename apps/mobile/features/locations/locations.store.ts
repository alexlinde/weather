import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { getPersistStorage } from '../../shared/lib/persist-storage';
import type { LocationResult } from '@weather-cloud/shared';
import { DEFAULT_STATION_ID } from '../../shared/lib/constants';

/**
 * A user-saved location.
 * - `stationId` set   → pinned personal weather station.
 * - `stationId` null  → nearest-station mode, resolved by the backend from lat/lon.
 * Home starts with null lat/lon; they are filled in from its first observation.
 */
export interface SavedLocation {
  id: string;
  name: string;
  context: string | null;
  lat: number | null;
  lon: number | null;
  stationId: string | null;
  isHome: boolean;
}

export const HOME_ID = 'home';

/** Two locations closer than this (in degrees, on both axes) are the same place. */
export const DEDUPE_DEGREES = 0.01;

export const LOCATIONS_STORAGE_KEY = 'weather.locations';

export function makeHomeLocation(): SavedLocation {
  return {
    id: HOME_ID,
    name: 'Home',
    context: null,
    lat: null,
    lon: null,
    stationId: DEFAULT_STATION_ID,
    isHome: true,
  };
}

interface PersistedLocations {
  locations: SavedLocation[];
  selectedId: string;
}

export interface LocationsState extends PersistedLocations {
  /** True once persisted state has been loaded (or loading failed). */
  hasHydrated: boolean;

  /** Save a search result and select it. Returns the id (of an existing near-duplicate if any). */
  addLocation: (result: LocationResult) => string;
  /** Remove a location. Home cannot be removed. Removing the selected one selects home. */
  removeLocation: (id: string) => void;
  /** Rename a location. Returns false (no-op) if the trimmed name is empty or the id is unknown. */
  renameLocation: (id: string, name: string) => boolean;
  /** Select a location. Unknown ids are ignored. */
  selectLocation: (id: string) => void;
  /** Set a location's coordinates (e.g. home's, from its first observation). No-op if unchanged. */
  setCoordinates: (id: string, lat: number, lon: number) => void;
  /**
   * Pin a station (trimmed, uppercased) or go automatic (`null`: nearest reporting
   * station, needs coordinates). Returns false (no-op) for an unknown id, an empty
   * id, or automatic without coordinates; true otherwise (including unchanged).
   */
  setStation: (id: string, stationId: string | null) => boolean;
}

/** Canonical form of a typed station id ("kcatruck306 " → "KCATRUCK306"); null when empty. */
export function normalizeStationId(raw: string): string | null {
  const id = raw.trim().toUpperCase();
  return id ? id : null;
}

function generateId(): string {
  return `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function sanitizeLocation(raw: unknown): SavedLocation | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.name !== 'string' || !r.name.trim()) return null;
  const lat = isFiniteNumber(r.lat) ? r.lat : null;
  const lon = isFiniteNumber(r.lon) ? r.lon : null;
  return {
    id: r.id,
    name: r.name,
    context: typeof r.context === 'string' ? r.context : null,
    // Coordinates are meaningful only as a pair.
    lat: lat !== null && lon !== null ? lat : null,
    lon: lat !== null && lon !== null ? lon : null,
    stationId: typeof r.stationId === 'string' && r.stationId ? r.stationId : null,
    isHome: r.id === HOME_ID,
  };
}

/**
 * Repair persisted (possibly stale or corrupt) state so the invariants hold:
 * every entry is well-formed, ids are unique, home exists (first) and is the
 * only `isHome`, every non-home location is resolvable (station or lat/lon),
 * and `selectedId` refers to an existing location.
 */
export function repairLocations(persisted: unknown): PersistedLocations {
  const p = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as {
    locations?: unknown;
    selectedId?: unknown;
  };
  const rawList = Array.isArray(p.locations) ? p.locations : [];
  const seen = new Set<string>();
  const locations: SavedLocation[] = [];
  for (const raw of rawList) {
    const loc = sanitizeLocation(raw);
    if (!loc || seen.has(loc.id)) continue;
    if (!loc.isHome && loc.stationId === null && loc.lat === null) continue;
    seen.add(loc.id);
    locations.push(loc);
  }

  const homeIdx = locations.findIndex((l) => l.id === HOME_ID);
  if (homeIdx === -1) {
    locations.unshift(makeHomeLocation());
  } else {
    const [home] = locations.splice(homeIdx, 1);
    // Home must always resolve to something.
    if (home.stationId === null && home.lat === null) home.stationId = DEFAULT_STATION_ID;
    locations.unshift(home);
  }

  const selectedId =
    typeof p.selectedId === 'string' && locations.some((l) => l.id === p.selectedId)
      ? p.selectedId
      : HOME_ID;

  return { locations, selectedId };
}

function isNear(loc: SavedLocation, lat: number, lon: number): boolean {
  return (
    loc.lat !== null &&
    loc.lon !== null &&
    Math.abs(loc.lat - lat) < DEDUPE_DEGREES &&
    Math.abs(loc.lon - lon) < DEDUPE_DEGREES
  );
}

export const useLocationsStore = create<LocationsState>()(
  persist(
    (set, get) => ({
      locations: [makeHomeLocation()],
      selectedId: HOME_ID,
      hasHydrated: false,

      addLocation: (result) => {
        const existing = get().locations.find((l) => isNear(l, result.lat, result.lon));
        if (existing) {
          set({ selectedId: existing.id });
          return existing.id;
        }
        const name = result.name.trim() || `${result.lat.toFixed(2)}, ${result.lon.toFixed(2)}`;
        const loc: SavedLocation = {
          id: generateId(),
          name,
          context: result.context ?? null,
          lat: result.lat,
          lon: result.lon,
          stationId: null,
          isHome: false,
        };
        set((s) => ({ locations: [...s.locations, loc], selectedId: loc.id }));
        return loc.id;
      },

      removeLocation: (id) => {
        if (id === HOME_ID) return;
        const { locations, selectedId } = get();
        if (!locations.some((l) => l.id === id)) return;
        set({
          locations: locations.filter((l) => l.id !== id),
          selectedId: selectedId === id ? HOME_ID : selectedId,
        });
      },

      renameLocation: (id, name) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        const { locations } = get();
        const target = locations.find((l) => l.id === id);
        if (!target) return false;
        if (target.name !== trimmed) {
          set({ locations: locations.map((l) => (l.id === id ? { ...l, name: trimmed } : l)) });
        }
        return true;
      },

      selectLocation: (id) => {
        const { locations, selectedId } = get();
        if (id === selectedId || !locations.some((l) => l.id === id)) return;
        set({ selectedId: id });
      },

      setCoordinates: (id, lat, lon) => {
        if (!isFiniteNumber(lat) || !isFiniteNumber(lon)) return;
        const { locations } = get();
        const target = locations.find((l) => l.id === id);
        if (!target || (target.lat === lat && target.lon === lon)) return;
        set({ locations: locations.map((l) => (l.id === id ? { ...l, lat, lon } : l)) });
      },

      setStation: (id, stationId) => {
        const { locations } = get();
        const target = locations.find((l) => l.id === id);
        if (!target) return false;
        let next: string | null = null;
        if (stationId !== null) {
          next = normalizeStationId(stationId);
          if (next === null) return false;
        } else if (target.lat === null || target.lon === null) {
          return false; // automatic resolves from coordinates
        }
        if (target.stationId !== next) {
          set({ locations: locations.map((l) => (l.id === id ? { ...l, stationId: next } : l)) });
        }
        return true;
      },
    }),
    {
      name: LOCATIONS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s): PersistedLocations => ({ locations: s.locations, selectedId: s.selectedId }),
      merge: (persisted, current) => ({ ...current, ...repairLocations(persisted) }),
      onRehydrateStorage: () => () => {
        // Runs on success and on failure; either way the app can proceed.
        useLocationsStore.setState({ hasHydrated: true });
      },
    },
  ),
);

/** The selected location (invariant: always exists after repair; falls back to the first). */
export function selectSelectedLocation(s: LocationsState): SavedLocation {
  return s.locations.find((l) => l.id === s.selectedId) ?? s.locations[0];
}

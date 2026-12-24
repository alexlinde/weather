import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { getPersistStorage } from '../../shared/lib/persist-storage';
import type { LocationResult } from '@weather-cloud/shared';
import { DEFAULT_STATION_ID } from '../../shared/lib/constants';
import { distanceKm } from './locations.utils';

/**
 * A saved location.
 * - `stationId` set   → pinned personal weather station.
 * - `stationId` null  → nearest-station mode, resolved by the backend from lat/lon.
 * Two built-ins: home (first; starts pinned to the default station with null lat/lon,
 * filled in from its first observation or set on the welcome screen) and the current
 * location (second; always automatic, coordinates from the device, null until a fix).
 */
export interface SavedLocation {
  id: string;
  name: string;
  context: string | null;
  /** City of the current location's fix (reverse geocoded); null for every other location. See `displayName`. */
  city: string | null;
  lat: number | null;
  lon: number | null;
  stationId: string | null;
  isHome: boolean;
  /** The built-in device location (`CURRENT_ID`). */
  isCurrent: boolean;
}

export const HOME_ID = 'home';
export const CURRENT_ID = 'current';
export const CURRENT_LOCATION_NAME = 'Current location';
/** The current location's coordinates are rewritten only when the device moved this far. */
export const CURRENT_MOVE_KM = 1;

/** Two locations closer than this (in degrees, on both axes) are the same place. */
export const DEDUPE_DEGREES = 0.01;

export const LOCATIONS_STORAGE_KEY = 'weather.locations';

export function makeHomeLocation(): SavedLocation {
  return {
    id: HOME_ID,
    name: 'Home',
    context: null,
    city: null,
    lat: null,
    lon: null,
    stationId: DEFAULT_STATION_ID,
    isHome: true,
    isCurrent: false,
  };
}

export function makeCurrentLocation(): SavedLocation {
  return {
    id: CURRENT_ID,
    name: CURRENT_LOCATION_NAME,
    context: null,
    city: null,
    lat: null,
    lon: null,
    stationId: null,
    isHome: false,
    isCurrent: true,
  };
}

/** The two built-ins, in order (a fresh install's list). */
export function makeDefaultLocations(): SavedLocation[] {
  return [makeHomeLocation(), makeCurrentLocation()];
}

export interface HomeUpdate {
  lat: number;
  lon: number;
  /** Place text shown for home (Settings → Home location). */
  context: string | null;
  /** Pinned station, or null for automatic (nearest reporting station). */
  stationId: string | null;
}

interface PersistedLocations {
  locations: SavedLocation[];
  selectedId: string;
  /** The first-run home setup was completed or skipped. */
  onboarded: boolean;
}

export interface LocationsState extends PersistedLocations {
  /** True once persisted state has been loaded (or loading failed). */
  hasHydrated: boolean;

  /** Save a search result and select it. Returns the id (of an existing near-duplicate if any). */
  addLocation: (result: LocationResult) => string;
  /** Remove a location. The built-ins cannot be removed. Removing the selected one selects home. */
  removeLocation: (id: string) => void;
  /**
   * Rename a location. Returns false (no-op) if the trimmed name is empty, the id is
   * unknown or it is the current location.
   */
  renameLocation: (id: string, name: string) => boolean;
  /** Select a location. Unknown ids are ignored. */
  selectLocation: (id: string) => void;
  /** Set a location's coordinates (e.g. home's, from its first observation). No-op if unchanged. */
  setCoordinates: (id: string, lat: number, lon: number) => void;
  /**
   * Pin a station (trimmed, uppercased) or go automatic (`null`: nearest reporting
   * station, needs coordinates). Returns false (no-op) for an unknown id, an empty
   * id, automatic without coordinates, or a pin on the current location (always
   * automatic); true otherwise (including unchanged).
   */
  setStation: (id: string, stationId: string | null) => boolean;
  /**
   * Set home's place (welcome screen): coordinates, place text and station, then
   * select home and mark onboarding done, in one update. Home keeps its name.
   * Returns false (no-op) for non-finite coordinates or an empty station id.
   */
  setHome: (update: HomeUpdate) => boolean;
  /** First-run home setup done (or skipped). */
  completeOnboarding: () => void;
  /**
   * A device fix for the current location. Written only when it has no
   * coordinates yet or moved at least `CURRENT_MOVE_KM`; a move clears the place
   * text and city (see `setCurrentContext`). Returns true when written.
   */
  setCurrentCoordinates: (lat: number, lon: number) => boolean;
  /** The current location's place text and city (reverse geocoded), for the fix at lat/lon only. */
  setCurrentContext: (lat: number, lon: number, context: string | null, city: string | null) => void;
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

/** Trimmed text, or null when empty. */
function textOrNull(v: string | null | undefined): string | null {
  return v?.trim() || null;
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
    // Absent in state from before the field; looked up again on the next fix.
    city: r.id === CURRENT_ID && lat !== null && lon !== null && typeof r.city === 'string' ? textOrNull(r.city) : null,
    // Coordinates are meaningful only as a pair.
    lat: lat !== null && lon !== null ? lat : null,
    lon: lat !== null && lon !== null ? lon : null,
    stationId: typeof r.stationId === 'string' && r.stationId ? r.stationId : null,
    isHome: r.id === HOME_ID,
    isCurrent: r.id === CURRENT_ID,
  };
}

/**
 * Repair persisted (possibly stale or corrupt) state so the invariants hold:
 * every entry is well-formed, ids are unique, home exists (first) and is the
 * only `isHome`, the current location exists (second; automatic, fixed name),
 * every other location is resolvable (station or lat/lon), and `selectedId`
 * refers to an existing location. `onboarded` defaults to true for installs
 * that already have saved locations (state from before the welcome screen) and
 * false for a fresh install (nothing persisted).
 */
export function repairLocations(persisted: unknown): PersistedLocations {
  const p = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as {
    locations?: unknown;
    selectedId?: unknown;
    onboarded?: unknown;
  };
  const rawList = Array.isArray(p.locations) ? p.locations : [];
  const seen = new Set<string>();
  const locations: SavedLocation[] = [];
  for (const raw of rawList) {
    const loc = sanitizeLocation(raw);
    if (!loc || seen.has(loc.id)) continue;
    if (!loc.isHome && !loc.isCurrent && loc.stationId === null && loc.lat === null) continue;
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

  const currentIdx = locations.findIndex((l) => l.id === CURRENT_ID);
  const current =
    currentIdx === -1
      ? makeCurrentLocation()
      : { ...locations.splice(currentIdx, 1)[0], name: CURRENT_LOCATION_NAME, stationId: null };
  locations.splice(1, 0, current);

  const selectedId =
    typeof p.selectedId === 'string' && locations.some((l) => l.id === p.selectedId)
      ? p.selectedId
      : HOME_ID;

  const onboarded = typeof p.onboarded === 'boolean' ? p.onboarded : Array.isArray(p.locations);

  return { locations, selectedId, onboarded };
}

/** Same place for dedupe; the current location never counts (saving where you are is legitimate). */
function isNear(loc: SavedLocation, lat: number, lon: number): boolean {
  return (
    !loc.isCurrent &&
    loc.lat !== null &&
    loc.lon !== null &&
    Math.abs(loc.lat - lat) < DEDUPE_DEGREES &&
    Math.abs(loc.lon - lon) < DEDUPE_DEGREES
  );
}

export const useLocationsStore = create<LocationsState>()(
  persist(
    (set, get) => ({
      locations: makeDefaultLocations(),
      selectedId: HOME_ID,
      onboarded: false,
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
          city: null,
          lat: result.lat,
          lon: result.lon,
          stationId: null,
          isHome: false,
          isCurrent: false,
        };
        set((s) => ({ locations: [...s.locations, loc], selectedId: loc.id }));
        return loc.id;
      },

      removeLocation: (id) => {
        if (id === HOME_ID || id === CURRENT_ID) return;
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
        if (!target || target.isCurrent) return false;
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
          if (target.isCurrent) return false; // always automatic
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

      setHome: ({ lat, lon, context, stationId }) => {
        if (!isFiniteNumber(lat) || !isFiniteNumber(lon)) return false;
        let station: string | null = null;
        if (stationId !== null) {
          station = normalizeStationId(stationId);
          if (station === null) return false;
        }
        const ctx = textOrNull(context);
        set((s) => ({
          locations: s.locations.map((l) =>
            l.id === HOME_ID ? { ...l, lat, lon, context: ctx, stationId: station } : l,
          ),
          selectedId: HOME_ID,
          onboarded: true,
        }));
        return true;
      },

      completeOnboarding: () => {
        if (!get().onboarded) set({ onboarded: true });
      },

      setCurrentCoordinates: (lat, lon) => {
        if (!isFiniteNumber(lat) || !isFiniteNumber(lon)) return false;
        const { locations } = get();
        const current = locations.find((l) => l.id === CURRENT_ID);
        if (!current) return false;
        if (
          current.lat !== null &&
          current.lon !== null &&
          distanceKm(current.lat, current.lon, lat, lon) < CURRENT_MOVE_KM
        ) {
          return false;
        }
        set({
          locations: locations.map((l) => (l.id === CURRENT_ID ? { ...l, lat, lon, context: null, city: null } : l)),
        });
        return true;
      },

      setCurrentContext: (lat, lon, context, city) => {
        const { locations } = get();
        const current = locations.find((l) => l.id === CURRENT_ID);
        // A later fix moved it on: this place text belongs to the old one.
        if (!current || current.lat !== lat || current.lon !== lon) return;
        const next = { context: textOrNull(context), city: textOrNull(city) };
        if (current.context === next.context && current.city === next.city) return;
        set({ locations: locations.map((l) => (l.id === CURRENT_ID ? { ...l, ...next } : l)) });
      },
    }),
    {
      name: LOCATIONS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s): PersistedLocations => ({
        locations: s.locations,
        selectedId: s.selectedId,
        onboarded: s.onboarded,
      }),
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

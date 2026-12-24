import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LocationResult } from '@weather-cloud/shared';
import {
  useLocationsStore,
  makeHomeLocation,
  makeCurrentLocation,
  makeDefaultLocations,
  repairLocations,
  selectSelectedLocation,
  HOME_ID,
  CURRENT_ID,
  LOCATIONS_STORAGE_KEY,
} from './locations.store';
import { DEFAULT_STATION_ID } from '../../shared/lib/constants';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

function result(overrides: Partial<LocationResult> = {}): LocationResult {
  return {
    name: 'Reno',
    context: 'Nevada, United States',
    lat: 39.5296,
    lon: -119.8138,
    timezone: 'America/Los_Angeles',
    placeId: 'abc',
    ...overrides,
  };
}

const state = () => useLocationsStore.getState();

async function waitForHydration(): Promise<void> {
  if (useLocationsStore.persist.hasHydrated()) return;
  await new Promise<void>((resolve) => {
    const unsub = useLocationsStore.persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}

describe('locations store', () => {
  beforeEach(async () => {
    await waitForHydration();
    useLocationsStore.setState({ locations: [makeHomeLocation()], selectedId: HOME_ID });
    await AsyncStorage.clear();
  });

  it('seeds a single selected home location pinned to the default station', () => {
    expect(state().hasHydrated).toBe(true);
    expect(state().locations).toEqual([
      {
        id: 'home',
        name: 'Home',
        context: null,
        city: null,
        lat: null,
        lon: null,
        stationId: DEFAULT_STATION_ID,
        isHome: true, isCurrent: false,
      },
    ]);
    expect(state().selectedId).toBe('home');
    expect(selectSelectedLocation(state()).id).toBe('home');
  });

  describe('addLocation', () => {
    it('adds a nearest-station location and selects it', () => {
      // A geocoded city is not kept: an added location shows its own name.
      const id = state().addLocation(result({ city: 'Reno City' }));
      expect(id).not.toBe(HOME_ID);
      expect(state().selectedId).toBe(id);
      expect(state().locations).toHaveLength(2);
      expect(state().locations[1]).toEqual({
        id,
        name: 'Reno',
        context: 'Nevada, United States',
        city: null,
        lat: 39.5296,
        lon: -119.8138,
        stationId: null,
        isHome: false, isCurrent: false,
      });
    });

    it('generates unique ids', () => {
      const a = state().addLocation(result());
      const b = state().addLocation(result({ name: 'Tahoe', lat: 39.1, lon: -120.0 }));
      expect(a).not.toBe(b);
    });

    it('dedupes a nearby result: selects the existing location instead of adding', () => {
      const first = state().addLocation(result());
      state().selectLocation(HOME_ID);
      const again = state().addLocation(result({ name: 'Reno, NV', lat: 39.535, lon: -119.81 }));
      expect(again).toBe(first);
      expect(state().locations).toHaveLength(2);
      expect(state().selectedId).toBe(first);
    });

    it('dedupes against home once its coordinates are known', () => {
      state().setCoordinates(HOME_ID, 39.33, -120.18);
      const id = state().addLocation(result({ name: 'Truckee', lat: 39.328, lon: -120.183 }));
      expect(id).toBe(HOME_ID);
      expect(state().locations).toHaveLength(1);
    });

    it('does not dedupe locations farther apart than the threshold', () => {
      state().addLocation(result());
      state().addLocation(result({ name: 'Sparks', lat: 39.5349, lon: -119.7527 }));
      expect(state().locations).toHaveLength(3);
    });

    it('stores a null context when the result has none', () => {
      const id = state().addLocation(result({ context: null }));
      expect(state().locations.find((l) => l.id === id)?.context).toBeNull();
    });
  });

  describe('removeLocation', () => {
    it('cannot remove home', () => {
      state().removeLocation(HOME_ID);
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID]);
    });

    it('removes a location and reselects home if it was selected', () => {
      const id = state().addLocation(result());
      state().removeLocation(id);
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID]);
      expect(state().selectedId).toBe(HOME_ID);
    });

    it('keeps the selection when removing a non-selected location', () => {
      const a = state().addLocation(result());
      const b = state().addLocation(result({ name: 'Tahoe', lat: 39.1, lon: -120.0 }));
      state().removeLocation(a);
      expect(state().selectedId).toBe(b);
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID, b]);
    });
  });

  describe('renameLocation', () => {
    it('trims and applies a valid name', () => {
      const id = state().addLocation(result());
      expect(state().renameLocation(id, '  Biggest Little City  ')).toBe(true);
      expect(state().locations.find((l) => l.id === id)?.name).toBe('Biggest Little City');
    });

    it('rejects empty/whitespace names and unknown ids', () => {
      expect(state().renameLocation(HOME_ID, '   ')).toBe(false);
      expect(state().locations[0].name).toBe('Home');
      expect(state().renameLocation('nope', 'X')).toBe(false);
    });

    it('can rename home', () => {
      expect(state().renameLocation(HOME_ID, 'Cabin')).toBe(true);
      expect(state().locations[0]).toMatchObject({ name: 'Cabin', isHome: true, isCurrent: false });
    });
  });

  describe('selectLocation', () => {
    it('ignores unknown ids', () => {
      state().selectLocation('missing');
      expect(state().selectedId).toBe(HOME_ID);
    });
  });

  describe('setCoordinates', () => {
    it('fills in coordinates', () => {
      state().setCoordinates(HOME_ID, 39.33, -120.18);
      expect(state().locations[0]).toMatchObject({ lat: 39.33, lon: -120.18 });
    });

    it('is a no-op (same state reference) when unchanged', () => {
      state().setCoordinates(HOME_ID, 39.33, -120.18);
      const before = state().locations;
      state().setCoordinates(HOME_ID, 39.33, -120.18);
      expect(state().locations).toBe(before);
    });

    it('ignores unknown ids and non-finite values', () => {
      const before = state().locations;
      state().setCoordinates('missing', 1, 2);
      state().setCoordinates(HOME_ID, Number.NaN, 2);
      expect(state().locations).toBe(before);
    });
  });

  describe('setStation', () => {
    const reno = () => state().locations.find((l) => l.name === 'Reno')!;

    it('pins a station, trimmed and uppercased', () => {
      const id = state().addLocation(result());
      expect(state().setStation(id, '  knvreno99 ')).toBe(true);
      expect(reno().stationId).toBe('KNVRENO99');
    });

    it('goes automatic only with coordinates', () => {
      // Home has no coordinates yet.
      expect(state().setStation(HOME_ID, null)).toBe(false);
      expect(state().locations[0].stationId).toBe(DEFAULT_STATION_ID);
      state().setCoordinates(HOME_ID, 39.33, -120.18);
      expect(state().setStation(HOME_ID, null)).toBe(true);
      expect(state().locations[0].stationId).toBeNull();
    });

    it('rejects an empty id or an unknown location', () => {
      expect(state().setStation(HOME_ID, '   ')).toBe(false);
      expect(state().setStation('missing', 'KX1')).toBe(false);
      expect(state().locations[0].stationId).toBe(DEFAULT_STATION_ID);
    });

    it('is a no-op (no new state) when unchanged', () => {
      const before = state().locations;
      expect(state().setStation(HOME_ID, DEFAULT_STATION_ID.toLowerCase())).toBe(true);
      expect(state().locations).toBe(before);
    });

    it('a location set to automatic survives repair', () => {
      const id = state().addLocation(result());
      state().setStation(id, 'KX1');
      state().setStation(id, null);
      const repaired = repairLocations({ locations: state().locations, selectedId: id });
      expect(repaired.locations.find((l) => l.id === id)).toMatchObject({ stationId: null, lat: 39.5296 });
      state().setCoordinates(HOME_ID, 39.33, -120.18);
      state().setStation(HOME_ID, null);
      expect(repairLocations({ locations: state().locations }).locations[0]).toMatchObject({ stationId: null });
    });
  });

  describe('persistence', () => {
    it('persists only locations, selectedId and onboarded, with version 1', async () => {
      const id = state().addLocation(result());
      const raw = await AsyncStorage.getItem(LOCATIONS_STORAGE_KEY);
      expect(raw).not.toBeNull();
      const stored = JSON.parse(raw as string) as {
        state: Record<string, unknown>;
        version: number;
      };
      expect(stored.version).toBe(1);
      expect(Object.keys(stored.state).sort()).toEqual(['locations', 'onboarded', 'selectedId']);
      expect(stored.state.selectedId).toBe(id);
    });

    it('round-trips through storage on rehydrate', async () => {
      const id = state().addLocation(result());
      state().renameLocation(id, 'Reno!');
      const saved = state().locations;
      useLocationsStore.setState({ locations: [makeHomeLocation()], selectedId: HOME_ID });
      // Restore what was saved before the reset above overwrote it.
      await AsyncStorage.setItem(
        LOCATIONS_STORAGE_KEY,
        JSON.stringify({ state: { locations: saved, selectedId: id, onboarded: true }, version: 1 }),
      );
      await useLocationsStore.persist.rehydrate();
      // A v1 list without the current location gets it inserted after home.
      expect(state().locations).toEqual([saved[0], makeCurrentLocation(), ...saved.slice(1)]);
      expect(state().selectedId).toBe(id);
      expect(state().hasHydrated).toBe(true);
    });

    it('repairs a missing home and a dangling selectedId on rehydrate', async () => {
      const other = {
        id: 'loc_x',
        name: 'Reno',
        context: null,
        lat: 39.5,
        lon: -119.8,
        stationId: null,
        isHome: true, isCurrent: false, // wrong: only `home` may be home
      };
      await AsyncStorage.setItem(
        LOCATIONS_STORAGE_KEY,
        JSON.stringify({ state: { locations: [other], selectedId: 'gone' }, version: 1 }),
      );
      await useLocationsStore.persist.rehydrate();
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID, CURRENT_ID, 'loc_x']);
      expect(state().locations[2].isHome).toBe(false);
      expect(state().selectedId).toBe(HOME_ID);
    });
  });

  describe('repairLocations', () => {
    it('seeds home and the current location from nothing (fresh install: not onboarded)', () => {
      expect(repairLocations(undefined)).toEqual({
        locations: [makeHomeLocation(), makeCurrentLocation()],
        selectedId: HOME_ID,
        onboarded: false,
      });
    });

    it('treats a v1 state (locations, no onboarded flag) as onboarded and adds the current location', () => {
      const v1 = {
        locations: [
          { id: 'home', name: 'Home', context: null, lat: 39.3, lon: -120.2, stationId: 'KX1', isHome: true },
          { id: 'a', name: 'A', context: null, lat: 1, lon: 2, stationId: null, isHome: false },
        ],
        selectedId: 'a',
      };
      const repaired = repairLocations(v1);
      expect(repaired.onboarded).toBe(true);
      expect(repaired.locations.map((l) => l.id)).toEqual([HOME_ID, CURRENT_ID, 'a']);
      expect(repaired.locations[1]).toEqual(makeCurrentLocation());
      expect(repaired.selectedId).toBe('a');
    });

    it('keeps a persisted onboarded flag', () => {
      expect(repairLocations({ locations: [], onboarded: false }).onboarded).toBe(false);
      expect(repairLocations({ onboarded: true }).onboarded).toBe(true);
    });

    it('moves the current location to index 1 with its fixed name, automatic, coordinates kept', () => {
      const repaired = repairLocations({
        locations: [
          { id: 'a', name: 'A', context: null, lat: 1, lon: 2, stationId: null },
          { id: CURRENT_ID, name: 'Renamed', context: 'Reno, Nevada', lat: 39.5, lon: -119.8, stationId: 'KX9' },
          makeHomeLocation(),
        ],
        selectedId: CURRENT_ID,
      });
      expect(repaired.locations.map((l) => l.id)).toEqual([HOME_ID, CURRENT_ID, 'a']);
      expect(repaired.locations[1]).toEqual({
        ...makeCurrentLocation(),
        context: 'Reno, Nevada',
        lat: 39.5,
        lon: -119.8,
      });
      expect(repaired.selectedId).toBe(CURRENT_ID);
    });

    it('keeps the current location without coordinates (exempt from the resolvable rule)', () => {
      const repaired = repairLocations({ locations: [makeHomeLocation(), makeCurrentLocation()] });
      expect(repaired.locations).toEqual(makeDefaultLocations());
    });

    it("keeps the current location's city, null when absent, malformed or without coordinates, and on other locations", () => {
      const at = { lat: 39.5, lon: -119.8 };
      const cityOf = (over: Record<string, unknown>, id: string = CURRENT_ID) =>
        repairLocations({ locations: [{ ...makeCurrentLocation(), ...at, id, ...over }] }).locations.find((l) => l.id === id)?.city;
      expect(cityOf({ city: 'Reno' })).toBe('Reno');
      expect(cityOf({ city: undefined })).toBeNull(); // state from before the field
      expect(cityOf({ city: 7 })).toBeNull();
      expect(cityOf({ city: '  ' })).toBeNull();
      expect(cityOf({ city: 'Reno', lat: null })).toBeNull();
      expect(cityOf({ city: 'Reno' }, HOME_ID)).toBeNull();
      expect(cityOf({ city: 'Reno' }, 'a')).toBeNull();
    });

    it('drops malformed, duplicate and unresolvable entries and moves home first', () => {
      const home = { ...makeHomeLocation(), lat: 39.3, lon: -120.2 };
      const good = { id: 'a', name: 'A', context: null, lat: 1, lon: 2, stationId: null, isHome: false, isCurrent: false };
      const repaired = repairLocations({
        locations: [
          good,
          null,
          { id: 'b', name: '' },
          { ...good, name: 'dup' },
          { id: 'c', name: 'C', lat: null, lon: null, stationId: null },
          { id: 'd', name: 'D', lat: 5, lon: null, stationId: 'KXYZ1' },
          home,
        ],
        selectedId: 'a',
      });
      expect(repaired.locations.map((l) => l.id)).toEqual([HOME_ID, CURRENT_ID, 'a', 'd']);
      expect(repaired.locations[0]).toEqual(home);
      // Half a coordinate pair is discarded.
      expect(repaired.locations[3]).toMatchObject({ lat: null, lon: null, stationId: 'KXYZ1' });
      expect(repaired.selectedId).toBe('a');
    });
  });

  describe('built-in current location', () => {
    beforeEach(() => {
      useLocationsStore.setState({ locations: makeDefaultLocations(), selectedId: HOME_ID, onboarded: true });
    });
    const cur = () => state().locations.find((l) => l.id === CURRENT_ID)!;

    it('cannot be removed, renamed or pinned', () => {
      state().removeLocation(CURRENT_ID);
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID, CURRENT_ID]);
      expect(state().renameLocation(CURRENT_ID, 'Here')).toBe(false);
      expect(cur().name).toBe('Current location');
      state().setCurrentCoordinates(39.5, -119.8);
      expect(state().setStation(CURRENT_ID, 'KX1')).toBe(false);
      expect(cur().stationId).toBeNull();
      expect(state().setStation(CURRENT_ID, null)).toBe(true);
    });

    it('addLocation does not dedupe against it', () => {
      state().setCurrentCoordinates(39.5296, -119.8138);
      const id = state().addLocation(result());
      expect(id).not.toBe(CURRENT_ID);
      expect(state().locations).toHaveLength(3);
      expect(state().selectedId).toBe(id);
    });

    it('setCurrentCoordinates writes the first fix, then only moves of at least 1 km', () => {
      expect(state().setCurrentCoordinates(39.5, -119.8)).toBe(true);
      expect(cur()).toMatchObject({ lat: 39.5, lon: -119.8 });
      const before = state().locations;
      // ~0.55 km north: ignored.
      expect(state().setCurrentCoordinates(39.505, -119.8)).toBe(false);
      expect(state().locations).toBe(before);
      // ~1.1 km north: written.
      expect(state().setCurrentCoordinates(39.51, -119.8)).toBe(true);
      expect(cur()).toMatchObject({ lat: 39.51, lon: -119.8 });
    });

    it('a move clears the place text and city; setCurrentContext applies only to the matching fix', () => {
      state().setCurrentCoordinates(39.5, -119.8);
      state().setCurrentContext(39.5, -119.8, 'Midtown, Nevada', ' Reno ');
      expect(cur()).toMatchObject({ context: 'Midtown, Nevada', city: 'Reno' });
      const before = state().locations;
      state().setCurrentContext(39.5, -119.8, 'Midtown, Nevada', 'Reno'); // unchanged
      expect(state().locations).toBe(before);
      state().setCurrentCoordinates(39.505, -119.8); // < 1 km: kept
      expect(cur().city).toBe('Reno');
      state().setCurrentCoordinates(39.33, -120.18);
      expect(cur()).toMatchObject({ context: null, city: null });
      state().setCurrentContext(39.5, -119.8, 'Midtown, Nevada', 'Reno'); // stale lookup
      expect(cur()).toMatchObject({ context: null, city: null });
      state().setCurrentContext(39.33, -120.18, 'Church Street, California', 'Truckee');
      expect(cur()).toMatchObject({ context: 'Church Street, California', city: 'Truckee' });
    });

    it('ignores non-finite fixes', () => {
      expect(state().setCurrentCoordinates(Number.NaN, 1)).toBe(false);
      expect(cur().lat).toBeNull();
    });

    it('removing the selected added location still selects home', () => {
      const id = state().addLocation(result());
      state().removeLocation(id);
      expect(state().selectedId).toBe(HOME_ID);
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID, CURRENT_ID]);
    });
  });

  describe('setHome / completeOnboarding', () => {
    beforeEach(() => {
      useLocationsStore.setState({ locations: makeDefaultLocations(), selectedId: CURRENT_ID, onboarded: false });
    });
    const home = () => state().locations[0];

    it('sets coordinates, place text and station, selects home and completes onboarding in one update', () => {
      const listener = jest.fn();
      const unsub = useLocationsStore.subscribe(listener);
      expect(
        state().setHome({ lat: 39.33, lon: -120.18, context: ' Truckee, California ', stationId: 'ktrk12 ' }),
      ).toBe(true);
      unsub();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(home()).toEqual({
        ...makeHomeLocation(),
        lat: 39.33,
        lon: -120.18,
        context: 'Truckee, California',
        stationId: 'KTRK12',
      });
      expect(state().selectedId).toBe(HOME_ID);
      expect(state().onboarded).toBe(true);
    });

    it('keeps a renamed home name and allows automatic', () => {
      state().renameLocation(HOME_ID, 'Cabin');
      expect(state().setHome({ lat: 1, lon: 2, context: null, stationId: null })).toBe(true);
      expect(home()).toMatchObject({ name: 'Cabin', stationId: null, lat: 1, lon: 2, context: null });
    });

    it('rejects non-finite coordinates and an empty station id', () => {
      expect(state().setHome({ lat: Number.NaN, lon: 2, context: null, stationId: null })).toBe(false);
      expect(state().setHome({ lat: 1, lon: 2, context: null, stationId: '  ' })).toBe(false);
      expect(home()).toEqual(makeHomeLocation());
      expect(state().onboarded).toBe(false);
    });

    it('completeOnboarding keeps home as it is', () => {
      state().completeOnboarding();
      expect(state().onboarded).toBe(true);
      expect(home()).toEqual(makeHomeLocation());
      expect(state().selectedId).toBe(CURRENT_ID);
    });
  });
});

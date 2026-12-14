import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LocationResult } from '@weather-cloud/shared';
import {
  useLocationsStore,
  makeHomeLocation,
  repairLocations,
  selectSelectedLocation,
  HOME_ID,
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
        lat: null,
        lon: null,
        stationId: DEFAULT_STATION_ID,
        isHome: true,
      },
    ]);
    expect(state().selectedId).toBe('home');
    expect(selectSelectedLocation(state()).id).toBe('home');
  });

  describe('addLocation', () => {
    it('adds a nearest-station location and selects it', () => {
      const id = state().addLocation(result());
      expect(id).not.toBe(HOME_ID);
      expect(state().selectedId).toBe(id);
      expect(state().locations).toHaveLength(2);
      expect(state().locations[1]).toEqual({
        id,
        name: 'Reno',
        context: 'Nevada, United States',
        lat: 39.5296,
        lon: -119.8138,
        stationId: null,
        isHome: false,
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
      expect(state().locations[0]).toMatchObject({ name: 'Cabin', isHome: true });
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
    it('persists only locations and selectedId, with version 1', async () => {
      const id = state().addLocation(result());
      const raw = await AsyncStorage.getItem(LOCATIONS_STORAGE_KEY);
      expect(raw).not.toBeNull();
      const stored = JSON.parse(raw as string) as {
        state: Record<string, unknown>;
        version: number;
      };
      expect(stored.version).toBe(1);
      expect(Object.keys(stored.state).sort()).toEqual(['locations', 'selectedId']);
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
        JSON.stringify({ state: { locations: saved, selectedId: id }, version: 1 }),
      );
      await useLocationsStore.persist.rehydrate();
      expect(state().locations).toEqual(saved);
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
        isHome: true, // wrong: only `home` may be home
      };
      await AsyncStorage.setItem(
        LOCATIONS_STORAGE_KEY,
        JSON.stringify({ state: { locations: [other], selectedId: 'gone' }, version: 1 }),
      );
      await useLocationsStore.persist.rehydrate();
      expect(state().locations.map((l) => l.id)).toEqual([HOME_ID, 'loc_x']);
      expect(state().locations[1].isHome).toBe(false);
      expect(state().selectedId).toBe(HOME_ID);
    });
  });

  describe('repairLocations', () => {
    it('seeds home from nothing', () => {
      expect(repairLocations(undefined)).toEqual({
        locations: [makeHomeLocation()],
        selectedId: HOME_ID,
      });
    });

    it('drops malformed, duplicate and unresolvable entries and moves home first', () => {
      const home = { ...makeHomeLocation(), lat: 39.3, lon: -120.2 };
      const good = { id: 'a', name: 'A', context: null, lat: 1, lon: 2, stationId: null, isHome: false };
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
      expect(repaired.locations.map((l) => l.id)).toEqual([HOME_ID, 'a', 'd']);
      expect(repaired.locations[0]).toEqual(home);
      // Half a coordinate pair is discarded.
      expect(repaired.locations[2]).toMatchObject({ lat: null, lon: null, stationId: 'KXYZ1' });
      expect(repaired.selectedId).toBe('a');
    });
  });
});

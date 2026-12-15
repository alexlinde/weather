import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import type { CurrentObservation, ForecastDay, HistoryDay } from '@weather-cloud/shared';
import * as api from './weather.api';
import {
  currentQueryFor,
  useWeatherStore,
  FRESH_MS,
  EMPTY_LOCATION_WEATHER,
  __resetWeatherRequestsForTests,
} from './weather.store';
import { STALE_IN_FLIGHT_MS } from '../../shared/lib/fetchWithTimeout';
import {
  useLocationsStore,
  makeHomeLocation,
  makeCurrentLocation,
  HOME_ID,
  CURRENT_ID,
  type SavedLocation,
} from '../locations/locations.store';
import type { Units } from './weather.utils';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('./weather.api');

const mockApi = jest.mocked(api);

function obs(overrides: Partial<CurrentObservation> = {}): CurrentObservation {
  return {
    stationId: 'KCATRUCK306',
    neighborhood: 'Tahoe Donner',
    observationTime: '2026-12-08T10:00:00Z',
    observationEpoch: 1796724000,
    lat: 39.34,
    lon: -120.23,
    temp: 30,
    feelsLike: 25,
    dewPoint: 20,
    humidity: 60,
    pressure: 30.1,
    precipRate: 0,
    precipTotal: 0,
    windSpeed: 5,
    windDir: 180,
    windGust: 8,
    uv: 1,
    solarRadiation: 100,
    units: 'e',
    distanceMi: null,
    ...overrides,
  };
}

function day(tempHigh: number): ForecastDay {
  return {
    dayOfWeek: 'Tuesday',
    validDate: '2026-12-08',
    dayIcon: 32,
    dayPhrase: 'Sunny',
    dayPrecipChance: 0,
    dayTemp: tempHigh,
    dayHumidity: 30,
    dayWindSpeed: 5,
    dayWindDir: 'S',
    nightIcon: 31,
    nightPhrase: 'Clear',
    nightPrecipChance: 0,
    nightTemp: tempHigh - 20,
    nightHumidity: 50,
    nightWindSpeed: 3,
    nightWindDir: 'S',
    tempHigh,
    tempLow: tempHigh - 20,
    sunrise: null,
    sunset: null,
    moonPhase: null,
  };
}

function hist(tempHigh: number): HistoryDay {
  return {
    date: '2026-12-07',
    tempHigh,
    tempLow: tempHigh - 20,
    tempAvg: tempHigh - 10,
    precipTotal: 0,
    humidityHigh: 80,
    humidityLow: 30,
    windSpeedAvg: 3,
    windSpeedHigh: 10,
    pressureMax: 30.2,
    pressureMin: 30.0,
  };
}

const reno: SavedLocation = {
  id: 'reno',
  name: 'Reno',
  context: 'Nevada',
  lat: 39.53,
  lon: -119.81,
  stationId: null,
  isHome: false, isCurrent: false,
};

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const weatherOf = (id: string) => useWeatherStore.getState().byLocation[id];
const home = () => useLocationsStore.getState().locations[0];

function setDefaultMocks(units: Units = 'e') {
  mockApi.getCurrentObservation.mockImplementation(async (q) =>
    q.stationId !== undefined
      ? obs({ units })
      : obs({ stationId: 'KNVRENO99', lat: q.lat + 0.01, lon: q.lon, distanceMi: 0.8, units }),
  );
  mockApi.getForecast.mockResolvedValue([day(50)]);
  mockApi.getHistory.mockResolvedValue([hist(45)]);
}

describe('weather store', () => {
  let now = 1_800_000_000_000;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    __resetWeatherRequestsForTests();
    useLocationsStore.setState({ locations: [makeHomeLocation(), reno], selectedId: HOME_ID });
    useWeatherStore.setState({ units: 'e', byLocation: {} });
    setDefaultMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('fetches a pinned location by station id, then forecast by its coords and history by station', async () => {
    await useWeatherStore.getState().fetchLocation(home());

    expect(mockApi.getCurrentObservation).toHaveBeenCalledWith({ stationId: 'KCATRUCK306' }, 'e');
    // Home has no coordinates yet → forecast uses the observation's.
    expect(mockApi.getForecast).toHaveBeenCalledWith(39.34, -120.23, 'e');
    expect(mockApi.getHistory).toHaveBeenCalledWith('KCATRUCK306', 'e');
    expect(weatherOf(HOME_ID)).toEqual({
      current: obs(),
      forecast: [day(50)],
      history: [hist(45)],
      units: 'e',
      loading: false,
      error: null,
      lastUpdated: now,
    });
  });

  it('writes home coordinates back from its first observation', async () => {
    await useWeatherStore.getState().fetchLocation(home());
    expect(home()).toMatchObject({ lat: 39.34, lon: -120.23 });
  });

  it('fetches a nearest-station location by lat/lon; history follows the resolved station', async () => {
    await useWeatherStore.getState().fetchLocation(reno);

    expect(mockApi.getCurrentObservation).toHaveBeenCalledWith({ lat: 39.53, lon: -119.81 }, 'e');
    // Forecast uses the location's own coordinates, not the station's.
    expect(mockApi.getForecast).toHaveBeenCalledWith(39.53, -119.81, 'e');
    expect(mockApi.getHistory).toHaveBeenCalledWith('KNVRENO99', 'e');
    expect(weatherOf('reno').current?.distanceMi).toBe(0.8);
    // Location coordinates are not overwritten with the station's.
    expect(useLocationsStore.getState().locations[1]).toEqual(reno);
  });

  it('shows loading while fetching and keeps prior data visible (stale-while-revalidate)', async () => {
    await useWeatherStore.getState().fetchLocation(reno);
    const prior = weatherOf('reno');

    const d = deferred<CurrentObservation>();
    mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
    const p = useWeatherStore.getState().fetchLocation(reno, { force: true });
    expect(weatherOf('reno')).toMatchObject({ loading: true, current: prior.current, forecast: prior.forecast });

    d.resolve(obs({ stationId: 'KNVRENO99', temp: 40 }));
    await p;
    expect(weatherOf('reno')).toMatchObject({ loading: false, error: null });
    expect(weatherOf('reno').current?.temp).toBe(40);
  });

  describe('freshness', () => {
    it('skips a refetch within 5 minutes unless forced', async () => {
      await useWeatherStore.getState().fetchLocation(reno);
      now += FRESH_MS - 1;
      await useWeatherStore.getState().fetchLocation(reno);
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(1);

      await useWeatherStore.getState().fetchLocation(reno, { force: true });
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(2);
    });

    it('refetches once data is 5 minutes old', async () => {
      await useWeatherStore.getState().fetchLocation(reno);
      now += FRESH_MS;
      await useWeatherStore.getState().fetchLocation(reno);
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(2);
    });

    it('does not start a second unforced fetch while one is in flight', async () => {
      const d = deferred<CurrentObservation>();
      mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
      const p = useWeatherStore.getState().fetchLocation(reno);
      await useWeatherStore.getState().fetchLocation(reno);
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(1);
      d.resolve(obs());
      await p;
    });

    it('freshness is tracked per location', async () => {
      await useWeatherStore.getState().fetchLocation(reno);
      await useWeatherStore.getState().fetchLocation(home());
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(2);
    });
  });

  describe('errors and partial failures', () => {
    it('scopes a current-observation failure to its location and keeps prior data', async () => {
      await useWeatherStore.getState().fetchLocation(home());
      await useWeatherStore.getState().fetchLocation(reno);
      const priorReno = weatherOf('reno');
      const priorHome = weatherOf(HOME_ID);

      mockApi.getCurrentObservation.mockRejectedValueOnce(new Error('No fresh station nearby'));
      mockApi.getForecast.mockRejectedValueOnce(new Error('forecast down'));
      await useWeatherStore.getState().fetchLocation(reno, { force: true });

      expect(weatherOf('reno')).toEqual({
        ...priorReno,
        loading: false,
        error: 'No fresh station nearby',
      });
      expect(weatherOf(HOME_ID)).toBe(priorHome);
    });

    it('still fetches the forecast for a location with coordinates when current fails', async () => {
      mockApi.getCurrentObservation.mockRejectedValueOnce(new Error('No fresh station nearby'));
      await useWeatherStore.getState().fetchLocation(reno);

      expect(mockApi.getForecast).toHaveBeenCalledWith(39.53, -119.81, 'e');
      expect(mockApi.getHistory).not.toHaveBeenCalled();
      expect(weatherOf('reno')).toMatchObject({
        current: null,
        forecast: [day(50)],
        history: [],
        error: 'No fresh station nearby',
        loading: false,
        lastUpdated: null, // so the next visit retries
      });
    });

    it('does not attempt forecast/history when current fails and the location has no coordinates', async () => {
      mockApi.getCurrentObservation.mockRejectedValueOnce(new Error('HTTP 502'));
      await useWeatherStore.getState().fetchLocation(home());
      expect(mockApi.getForecast).not.toHaveBeenCalled();
      expect(mockApi.getHistory).not.toHaveBeenCalled();
      expect(weatherOf(HOME_ID)).toMatchObject({ current: null, error: 'HTTP 502', loading: false });
    });

    it('shows current + forecast when only history fails (keeping prior history)', async () => {
      await useWeatherStore.getState().fetchLocation(reno);
      mockApi.getHistory.mockRejectedValueOnce(new Error('history down'));
      mockApi.getForecast.mockResolvedValueOnce([day(60)]);
      now += FRESH_MS;
      await useWeatherStore.getState().fetchLocation(reno);
      expect(weatherOf('reno')).toMatchObject({
        forecast: [day(60)],
        history: [hist(45)],
        error: null,
        lastUpdated: now,
      });
      expect(weatherOf('reno').current).not.toBeNull();
    });

    it('a failed retry can be retried immediately (no freshness lockout)', async () => {
      mockApi.getCurrentObservation.mockRejectedValueOnce(new Error('boom'));
      await useWeatherStore.getState().fetchLocation(home());
      await useWeatherStore.getState().fetchLocation(home());
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(2);
      expect(weatherOf(HOME_ID).error).toBeNull();
    });
  });

  describe('race safety', () => {
    it('discards a result when units change mid-flight', async () => {
      const d = deferred<CurrentObservation>();
      mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
      const p = useWeatherStore.getState().fetchLocation(reno);

      useWeatherStore.setState({ units: 'm' });
      d.resolve(obs({ temp: 99 }));
      await p;

      expect(weatherOf('reno')).toMatchObject({ current: null, loading: false, lastUpdated: null });
      expect(mockApi.getForecast).not.toHaveBeenCalled();
    });

    it('discards an older result when a newer fetch for the same location started', async () => {
      const older = deferred<CurrentObservation>();
      const newer = deferred<CurrentObservation>();
      mockApi.getCurrentObservation
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise);

      const p1 = useWeatherStore.getState().fetchLocation(reno);
      const p2 = useWeatherStore.getState().fetchLocation(reno, { force: true });

      newer.resolve(obs({ temp: 2 }));
      await p2;
      older.resolve(obs({ temp: 1 }));
      await p1;

      expect(weatherOf('reno').current?.temp).toBe(2);
      expect(weatherOf('reno').loading).toBe(false);
    });

    it('a stale in-flight request does not clear loading for the newer one', async () => {
      const older = deferred<CurrentObservation>();
      const newer = deferred<CurrentObservation>();
      mockApi.getCurrentObservation
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise);

      const p1 = useWeatherStore.getState().fetchLocation(reno);
      const p2 = useWeatherStore.getState().fetchLocation(reno, { force: true });
      older.resolve(obs({ temp: 1 }));
      await p1;
      expect(weatherOf('reno')).toMatchObject({ loading: true, current: null });

      newer.resolve(obs({ temp: 2 }));
      await p2;
      expect(weatherOf('reno')).toMatchObject({ loading: false });
      expect(weatherOf('reno').current?.temp).toBe(2);
    });

    it('drops data and in-flight results for a removed location', async () => {
      useLocationsStore.setState({ locations: [makeHomeLocation(), reno] });
      await useWeatherStore.getState().fetchLocation(reno);
      expect(weatherOf('reno')).toBeDefined();

      const d = deferred<CurrentObservation>();
      mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
      const p = useWeatherStore.getState().fetchLocation(reno, { force: true });
      useLocationsStore.getState().removeLocation('reno');
      expect(weatherOf('reno')).toBeUndefined();

      d.resolve(obs());
      await p;
      expect(weatherOf('reno')).toBeUndefined();
    });
  });

  describe('setUnits: switching', () => {
    it('switches units, marks every location stale and force-refetches only the selected one', async () => {
      await useWeatherStore.getState().fetchLocation(home());
      await useWeatherStore.getState().fetchLocation(reno);
      jest.clearAllMocks();
      setDefaultMocks('m');

      useWeatherStore.getState().setUnits('m');
      expect(useWeatherStore.getState().units).toBe('m');
      expect(weatherOf('reno').lastUpdated).toBeNull();
      expect(weatherOf(HOME_ID).lastUpdated).toBeNull();
      // Old-unit data stays visible, labelled with its own units.
      expect(weatherOf('reno').units).toBe('e');

      await flush();
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(1);
      // Home has its coordinates by now: pinned with fallback.
      expect(mockApi.getCurrentObservation).toHaveBeenCalledWith(
        { stationId: 'KCATRUCK306', lat: 39.34, lon: -120.23 },
        'm',
      );
      expect(weatherOf(HOME_ID)).toMatchObject({ units: 'm', loading: false, lastUpdated: now });

      // The other location refetches (in the new units) when next visited.
      await useWeatherStore.getState().fetchLocation(reno);
      expect(mockApi.getCurrentObservation).toHaveBeenLastCalledWith({ lat: 39.53, lon: -119.81 }, 'm');
    });

    it('does not keep prior data in other units when a fetch partially fails', async () => {
      await useWeatherStore.getState().fetchLocation(reno);
      useWeatherStore.setState({ units: 'm' });
      mockApi.getHistory.mockRejectedValueOnce(new Error('history down'));
      await useWeatherStore.getState().fetchLocation(reno);
      expect(weatherOf('reno')).toMatchObject({ units: 'm', history: [] });
    });

    it('refetches an unselected location whose in-flight request was in the old units', async () => {
      const d = deferred<CurrentObservation>();
      mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
      const p = useWeatherStore.getState().fetchLocation(reno);
      useWeatherStore.getState().setUnits('m'); // refetches home (selected)
      await useWeatherStore.getState().fetchLocation(reno); // not blocked by the 'e' request
      expect(mockApi.getCurrentObservation).toHaveBeenLastCalledWith({ lat: 39.53, lon: -119.81 }, 'm');
      d.resolve(obs());
      await p;
      expect(weatherOf('reno').units).toBe('m');
    });
  });

  describe('setUnits', () => {
    it('sets British, marks every location stale and force-refetches the selected one in h', async () => {
      await useWeatherStore.getState().fetchLocation(home());
      await useWeatherStore.getState().fetchLocation(reno);
      jest.clearAllMocks();
      setDefaultMocks('h');

      useWeatherStore.getState().setUnits('h');
      expect(useWeatherStore.getState().units).toBe('h');
      expect(weatherOf('reno').lastUpdated).toBeNull();
      expect(weatherOf(HOME_ID).lastUpdated).toBeNull();
      await flush();
      expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(1);
      // Home has its coordinates by now: pinned with fallback.
      expect(mockApi.getCurrentObservation).toHaveBeenCalledWith(
        { stationId: 'KCATRUCK306', lat: 39.34, lon: -120.23 },
        'h',
      );
      expect(weatherOf(HOME_ID)).toMatchObject({ units: 'h', loading: false, lastUpdated: now });
    });

    it('does nothing when the units are unchanged', async () => {
      await useWeatherStore.getState().fetchLocation(home());
      jest.clearAllMocks();
      const before = weatherOf(HOME_ID).lastUpdated;
      useWeatherStore.getState().setUnits('e');
      await flush();
      expect(mockApi.getCurrentObservation).not.toHaveBeenCalled();
      expect(weatherOf(HOME_ID).lastUpdated).toBe(before);
    });
  });

  describe('persisted units', () => {
    const merge = (persisted: unknown) => {
      const opts = useWeatherStore.persist.getOptions();
      return opts.merge!(persisted, useWeatherStore.getState()).units;
    };

    it('loads e, m and h, and falls back to the current default for anything else', () => {
      useWeatherStore.setState({ units: 'e' });
      expect(merge({ units: 'm' })).toBe('m');
      expect(merge({ units: 'e' })).toBe('e');
      expect(merge({ units: 'h' })).toBe('h');
      expect(merge({ units: 'uk_hybrid' })).toBe('e');
      expect(merge({ units: 42 })).toBe('e');
      expect(merge(undefined)).toBe('e');
    });
  });

  it('refreshSelected force-refetches the selected location', async () => {
    useLocationsStore.getState().selectLocation('reno');
    await useWeatherStore.getState().fetchLocation(reno);
    await useWeatherStore.getState().refreshSelected();
    expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(2);
  });

  it('exposes an empty default for locations with no data', () => {
    expect(EMPTY_LOCATION_WEATHER).toEqual({
      current: null,
      forecast: [],
      history: [],
      units: null,
      loading: false,
      error: null,
      lastUpdated: null,
    });
  });

  it('replaces an in-flight request stalled past STALE_IN_FLIGHT_MS; the dead one never applies', async () => {
    const d = deferred<CurrentObservation>();
    mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
    const p1 = useWeatherStore.getState().fetchLocation(reno);
    // Still young: a non-forced call defers to it.
    now += 10_000;
    await useWeatherStore.getState().fetchLocation(reno);
    expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(1);
    // Past the stale threshold: a non-forced call starts a new request.
    now += STALE_IN_FLIGHT_MS;
    mockApi.getCurrentObservation.mockResolvedValueOnce(obs({ stationId: 'KNVRENO99', temp: 41 }));
    await useWeatherStore.getState().fetchLocation(reno);
    expect(mockApi.getCurrentObservation).toHaveBeenCalledTimes(2);
    expect(weatherOf('reno')).toMatchObject({ loading: false, error: null });
    expect(weatherOf('reno').current?.temp).toBe(41);
    // The dead request finally lands: ignored.
    d.resolve(obs({ stationId: 'KNVRENO99', temp: 10 }));
    await p1;
    expect(weatherOf('reno').current?.temp).toBe(41);
  });

  describe('station query', () => {
    it('picks pinned-with-fallback, pinned, or automatic', () => {
      expect(currentQueryFor({ stationId: 'KX1', lat: 1, lon: 2 })).toEqual({ stationId: 'KX1', lat: 1, lon: 2 });
      expect(currentQueryFor({ stationId: 'KX1', lat: null, lon: null })).toEqual({ stationId: 'KX1' });
      expect(currentQueryFor({ stationId: null, lat: 1, lon: 2 })).toEqual({ lat: 1, lon: 2 });
      expect(currentQueryFor({ stationId: null, lat: null, lon: null })).toBeNull();
    });

    it('sends the pinned station with coordinates once home has them', async () => {
      await useWeatherStore.getState().fetchLocation(home());
      expect(mockApi.getCurrentObservation).toHaveBeenLastCalledWith({ stationId: 'KCATRUCK306' }, 'e');
      await useWeatherStore.getState().fetchLocation(home(), { force: true });
      expect(mockApi.getCurrentObservation).toHaveBeenLastCalledWith(
        { stationId: 'KCATRUCK306', lat: 39.34, lon: -120.23 },
        'e',
      );
    });

    it('a pinned non-home location is fetched with its coordinates', async () => {
      const pinned: SavedLocation = { ...reno, stationId: 'KNVRENO7' };
      await useWeatherStore.getState().fetchLocation(pinned);
      expect(mockApi.getCurrentObservation).toHaveBeenCalledWith(
        { stationId: 'KNVRENO7', lat: 39.53, lon: -119.81 },
        'e',
      );
    });

    it("never fills home's coordinates from a fallback observation", async () => {
      mockApi.getCurrentObservation.mockResolvedValueOnce(
        obs({ stationId: 'KNVRENO99', lat: 40, lon: -119, fallbackFrom: 'KCATRUCK306' }),
      );
      await useWeatherStore.getState().fetchLocation(home());
      expect(home()).toMatchObject({ lat: null, lon: null });
      expect(weatherOf(HOME_ID).current?.fallbackFrom).toBe('KCATRUCK306');
    });
  });

  describe('moved locations and the current location', () => {
    it('does nothing for the current location without a fix (no error)', async () => {
      await useWeatherStore.getState().fetchLocation(makeCurrentLocation(), { force: true });
      expect(mockApi.getCurrentObservation).not.toHaveBeenCalled();
      expect(weatherOf(CURRENT_ID)).toBeUndefined();
    });

    it('fetches the current location by lat/lon once it has a fix', async () => {
      const cur = { ...makeCurrentLocation(), lat: 39.5, lon: -119.8 };
      await useWeatherStore.getState().fetchLocation(cur);
      expect(mockApi.getCurrentObservation).toHaveBeenCalledWith({ lat: 39.5, lon: -119.8 }, 'e');
    });

    it('drops data of an unselected location that moved, and ignores its in-flight result', async () => {
      useLocationsStore.setState({ locations: [makeHomeLocation(), { ...makeCurrentLocation(), lat: 39.5, lon: -119.8 }] });
      const cur = () => useLocationsStore.getState().locations[1];
      await useWeatherStore.getState().fetchLocation(cur());
      expect(weatherOf(CURRENT_ID)?.current).not.toBeNull();

      const d = deferred<CurrentObservation>();
      mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
      const p = useWeatherStore.getState().fetchLocation(cur(), { force: true });
      useLocationsStore.getState().setCurrentCoordinates(39.33, -120.18);
      expect(weatherOf(CURRENT_ID)).toBeUndefined();
      d.resolve(obs({ stationId: 'KOLD' }));
      await p;
      expect(weatherOf(CURRENT_ID)).toBeUndefined();
    });

    it('keeps the selected moved location visible but stale until its refetch lands', async () => {
      useLocationsStore.setState({
        locations: [makeHomeLocation(), { ...makeCurrentLocation(), lat: 39.5, lon: -119.8 }],
        selectedId: CURRENT_ID,
      });
      const cur = () => useLocationsStore.getState().locations[1];
      await useWeatherStore.getState().fetchLocation(cur());
      useLocationsStore.getState().setCurrentCoordinates(39.33, -120.18);
      expect(weatherOf(CURRENT_ID)).toMatchObject({ lastUpdated: null, loading: false });
      expect(weatherOf(CURRENT_ID).current).not.toBeNull();
      // Non-forced fetch now refetches (no longer fresh), at the new point.
      await useWeatherStore.getState().fetchLocation(cur());
      expect(mockApi.getCurrentObservation).toHaveBeenLastCalledWith({ lat: 39.33, lon: -120.18 }, 'e');
      expect(weatherOf(CURRENT_ID).lastUpdated).toBe(now);
    });

    it('filling in coordinates for the first time is not a move', async () => {
      await useWeatherStore.getState().fetchLocation(reno);
      useLocationsStore.getState().setCoordinates(HOME_ID, 39.34, -120.23);
      expect(weatherOf('reno')).toBeDefined();
    });

    it("an old pinned-home request never overwrites coordinates set meanwhile (welcome screen)", async () => {
      const d = deferred<CurrentObservation>();
      mockApi.getCurrentObservation.mockReturnValueOnce(d.promise);
      const p = useWeatherStore.getState().fetchLocation(home());
      useLocationsStore.getState().setHome({ lat: 40, lon: -105, context: 'Boulder, Colorado', stationId: 'KCOBOULD1' });
      d.resolve(obs());
      await p;
      expect(home()).toMatchObject({ lat: 40, lon: -105, stationId: 'KCOBOULD1' });
    });
  });
});

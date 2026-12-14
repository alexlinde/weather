import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import * as api from './hourly.api';
import {
  EMPTY_LOCATION_HOURLY,
  HOURLY_FRESH_MS,
  __resetHourlyRequestsForTests,
  queryKey,
  useHourlyStore,
} from './hourly.store';
import { STALE_IN_FLIGHT_MS } from '../../shared/lib/fetchWithTimeout';
import { makeHourly } from './hourly.fixture';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('./hourly.api');
const mockApi = jest.mocked(api);

const Q = { lat: 39.3655, lon: -120.1571, units: 'e' as const, stationId: 'KCATRUCK306' };

function entry(id: string) {
  return useHourlyStore.getState().byLocation[id] ?? EMPTY_LOCATION_HOURLY;
}

describe('hourly store', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetHourlyRequestsForTests();
    useHourlyStore.setState({ byLocation: {} });
  });

  it('fetches and stores per location', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await useHourlyStore.getState().fetchHourly('home', Q);
    expect(mockApi.getHourly).toHaveBeenCalledWith(Q);
    expect(entry('home')).toMatchObject({ covered: true, loading: false, error: null, key: queryKey(Q) });
    expect(entry('home').data?.office).toBe('REV');
  });

  it('reuses fresh data for the same query and refetches when stale or changed', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await useHourlyStore.getState().fetchHourly('home', Q);
    await useHourlyStore.getState().fetchHourly('home', Q);
    expect(mockApi.getHourly).toHaveBeenCalledTimes(1);
    useHourlyStore.setState((s) => ({
      byLocation: { home: { ...s.byLocation.home, fetchedAt: Date.now() - HOURLY_FRESH_MS - 1 } },
    }));
    await useHourlyStore.getState().fetchHourly('home', Q);
    expect(mockApi.getHourly).toHaveBeenCalledTimes(2);
    await useHourlyStore.getState().fetchHourly('home', { ...Q, units: 'm' });
    expect(mockApi.getHourly).toHaveBeenCalledTimes(3);
  });

  it('keeps data for the same point while loading, drops it for another point', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await useHourlyStore.getState().fetchHourly('home', Q);
    let resolve: (v: Awaited<ReturnType<typeof api.getHourly>>) => void = () => {};
    mockApi.getHourly.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const p = useHourlyStore.getState().fetchHourly('home', { ...Q, stationId: null });
    expect(entry('home').data).not.toBeNull();
    expect(entry('home').loading).toBe(true);
    resolve({ covered: true, data: makeHourly({ stationId: null, observed: null }) });
    await p;
    expect(entry('home').data?.stationId).toBeNull();
    mockApi.getHourly.mockReturnValueOnce(new Promise(() => {}));
    void useHourlyStore.getState().fetchHourly('home', { ...Q, lat: 40.67, lon: -73.986 });
    expect(entry('home').data).toBeNull();
  });

  it('records outside coverage', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: false, data: null });
    await useHourlyStore.getState().fetchHourly('london', { ...Q, lat: 51.5, lon: -0.12 });
    expect(entry('london')).toMatchObject({ covered: false, data: null, error: null });
  });

  it('keeps prior data on error', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await useHourlyStore.getState().fetchHourly('home', Q);
    mockApi.getHourly.mockRejectedValue(new Error('HTTP 502'));
    await useHourlyStore.getState().fetchHourly('home', Q, { force: true });
    expect(entry('home').error).toBe('HTTP 502');
    expect(entry('home').data).not.toBeNull();
  });

  it('ignores an older response that lands after a newer one', async () => {
    let first: (v: Awaited<ReturnType<typeof api.getHourly>>) => void = () => {};
    mockApi.getHourly.mockReturnValueOnce(new Promise((r) => (first = r)));
    const p1 = useHourlyStore.getState().fetchHourly('home', Q);
    mockApi.getHourly.mockResolvedValueOnce({ covered: true, data: makeHourly({ office: 'NEW' }) });
    await useHourlyStore.getState().fetchHourly('home', { ...Q, units: 'm' });
    first({ covered: true, data: makeHourly({ office: 'OLD' }) });
    await p1;
    expect(entry('home').data?.office).toBe('NEW');
  });

  it('refresh forces the last query', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await useHourlyStore.getState().fetchHourly('home', Q);
    await useHourlyStore.getState().refresh('home');
    expect(mockApi.getHourly).toHaveBeenCalledTimes(2);
    await useHourlyStore.getState().refresh('nobody');
    expect(mockApi.getHourly).toHaveBeenCalledTimes(2);
  });

  it('treats a same-query load older than STALE_IN_FLIGHT_MS as dead and replaces it', async () => {
    let t = 1_800_000_000_000;
    const spy = jest.spyOn(Date, 'now').mockImplementation(() => t);
    try {
      let first: (v: Awaited<ReturnType<typeof api.getHourly>>) => void = () => {};
      mockApi.getHourly.mockReturnValueOnce(new Promise((r) => (first = r)));
      const p1 = useHourlyStore.getState().fetchHourly('home', Q);
      t += 10_000;
      await useHourlyStore.getState().fetchHourly('home', Q);
      expect(mockApi.getHourly).toHaveBeenCalledTimes(1);
      t += STALE_IN_FLIGHT_MS;
      mockApi.getHourly.mockResolvedValueOnce({ covered: true, data: makeHourly({ office: 'NEW' }) });
      await useHourlyStore.getState().fetchHourly('home', Q);
      expect(mockApi.getHourly).toHaveBeenCalledTimes(2);
      expect(entry('home')).toMatchObject({ loading: false });
      first({ covered: true, data: makeHourly({ office: 'OLD' }) });
      await p1;
      expect(entry('home').data?.office).toBe('NEW');
    } finally {
      spy.mockRestore();
    }
  });
});

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import * as api from './nowcast.api';
import {
  useNowcastStore,
  EMPTY_LOCATION_NOWCAST,
  NOWCAST_FRESH_MS,
  __resetNowcastRequestsForTests,
} from './nowcast.store';
import { STALE_IN_FLIGHT_MS } from '../../shared/lib/fetchWithTimeout';
import { makeNowcast } from './nowcast.fixture';

jest.mock('./nowcast.api');
const mockApi = jest.mocked(api);

function entry(id: string) {
  return useNowcastStore.getState().byLocation[id] ?? EMPTY_LOCATION_NOWCAST;
}

describe('nowcast store', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetNowcastRequestsForTests();
    useNowcastStore.setState({ byLocation: {} });
  });

  it('fetches and stores a nowcast per location', async () => {
    mockApi.getNowcast.mockResolvedValue(makeNowcast());
    await useNowcastStore.getState().fetchNowcast('home', 38.5, -98);
    expect(mockApi.getNowcast).toHaveBeenCalledWith(38.5, -98);
    expect(entry('home').data?.summary).toBe('Rain starting in ~13 min');
    expect(entry('home').loading).toBe(false);
    expect(entry('home').error).toBeNull();
    expect(entry('other').data).toBeNull();
  });

  it('reuses fresh data for the same point, refetches when forced or moved', async () => {
    mockApi.getNowcast.mockResolvedValue(makeNowcast());
    const { fetchNowcast } = useNowcastStore.getState();
    await fetchNowcast('home', 38.5, -98);
    await fetchNowcast('home', 38.5, -98);
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(1);
    await fetchNowcast('home', 38.5, -98, { force: true });
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(2);
    await fetchNowcast('home', 40, -105);
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(3);
  });

  it('refetches once data is stale', async () => {
    mockApi.getNowcast.mockResolvedValue(makeNowcast());
    const { fetchNowcast } = useNowcastStore.getState();
    await fetchNowcast('home', 38.5, -98);
    useNowcastStore.setState((s) => ({
      byLocation: { home: { ...s.byLocation.home, fetchedAt: Date.now() - NOWCAST_FRESH_MS - 1 } },
    }));
    await fetchNowcast('home', 38.5, -98);
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(2);
  });

  it('keeps prior data and records the error on failure', async () => {
    mockApi.getNowcast.mockResolvedValueOnce(makeNowcast());
    await useNowcastStore.getState().fetchNowcast('home', 38.5, -98);
    mockApi.getNowcast.mockRejectedValueOnce(new Error('No radar frame yet'));
    await useNowcastStore.getState().fetchNowcast('home', 38.5, -98, { force: true });
    expect(entry('home').error).toBe('No radar frame yet');
    expect(entry('home').data).not.toBeNull();
  });

  it('ignores a superseded response', async () => {
    let resolveFirst: (v: ReturnType<typeof makeNowcast>) => void = () => {};
    mockApi.getNowcast
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(makeNowcast({ summary: 'second' }));
    const { fetchNowcast } = useNowcastStore.getState();
    const first = fetchNowcast('home', 38.5, -98);
    await fetchNowcast('home', 38.5, -98, { force: true });
    resolveFirst(makeNowcast({ summary: 'first' }));
    await first;
    expect(entry('home').data?.summary).toBe('second');
  });

  it('refreshes only when a newer radar frame exists', async () => {
    mockApi.getNowcast.mockResolvedValue(makeNowcast());
    await useNowcastStore.getState().fetchNowcast('home', 38.5, -98);
    mockApi.getLatestFrameTimestamp.mockResolvedValueOnce('2026-12-09T20:14:36Z');
    await useNowcastStore.getState().refreshIfNewFrame('home', 38.5, -98);
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(1);
    mockApi.getLatestFrameTimestamp.mockResolvedValueOnce('2026-12-09T20:16:40Z');
    await useNowcastStore.getState().refreshIfNewFrame('home', 38.5, -98);
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(2);
    mockApi.getLatestFrameTimestamp.mockRejectedValueOnce(new Error('down'));
    await useNowcastStore.getState().refreshIfNewFrame('home', 38.5, -98);
    expect(mockApi.getNowcast).toHaveBeenCalledTimes(2);
  });

  it('treats a same-point load older than STALE_IN_FLIGHT_MS as dead and replaces it', async () => {
    let t = 1_800_000_000_000;
    const spy = jest.spyOn(Date, 'now').mockImplementation(() => t);
    try {
      let resolveFirst: (v: ReturnType<typeof makeNowcast>) => void = () => {};
      mockApi.getNowcast.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
      const { fetchNowcast } = useNowcastStore.getState();
      const first = fetchNowcast('home', 38.5, -98);
      t += 10_000;
      await fetchNowcast('home', 38.5, -98);
      expect(mockApi.getNowcast).toHaveBeenCalledTimes(1);
      t += STALE_IN_FLIGHT_MS;
      mockApi.getNowcast.mockResolvedValueOnce(makeNowcast({ summary: 'second' }));
      await fetchNowcast('home', 38.5, -98);
      expect(mockApi.getNowcast).toHaveBeenCalledTimes(2);
      resolveFirst(makeNowcast({ summary: 'first' }));
      await first;
      expect(entry('home').data?.summary).toBe('second');
      expect(entry('home').loading).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

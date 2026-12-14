import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ActiveWarningsResponse } from './alerts.utils';
import {
  _resetWarningsInflight,
  selectVisibleWarnings,
  useWarningsStore,
  WARNINGS_STORAGE_KEY,
} from './warnings.store';
import { STALE_IN_FLIGHT_MS } from '../../shared/lib/fetchWithTimeout';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const body: ActiveWarningsResponse = {
  alerts: [
    {
      id: 'tor',
      event: 'Tornado Warning',
      severity: 'Extreme',
      areaDesc: 'X',
      polygons: [[[[-97, 35], [-96, 35], [-96, 36], [-97, 35]]]],
    },
  ],
  updated: '2026-12-11T18:00:00Z',
  stale: false,
};

const state = () => useWarningsStore.getState();
const g = globalThis as { fetch: unknown };
let prevFetch: unknown;

function mockFetch(impl: () => Promise<unknown>) {
  const fn = jest.fn(impl);
  g.fetch = fn;
  return fn;
}

describe('warnings.store', () => {
  beforeEach(() => {
    prevFetch = g.fetch;
    _resetWarningsInflight();
    useWarningsStore.setState({ enabled: true, warnings: [], updated: null, stale: false, error: null, loadedAt: 0 });
  });
  afterEach(() => {
    g.fetch = prevFetch;
  });

  it('defaults to enabled and toggles', () => {
    expect(state().enabled).toBe(true);
    state().toggle();
    expect(state().enabled).toBe(false);
    state().setEnabled(true);
    expect(state().enabled).toBe(true);
  });

  it('persists only the toggle', async () => {
    useWarningsStore.setState({ warnings: body.alerts });
    state().setEnabled(false);
    await new Promise((r) => setTimeout(r, 0));
    const raw = await AsyncStorage.getItem(WARNINGS_STORAGE_KEY);
    expect(JSON.parse(raw ?? '{}').state).toEqual({ enabled: false });
  });

  it('loads warnings and shares concurrent requests', async () => {
    const fetchMock = mockFetch(async () => ({ ok: true, json: async () => body }));
    await Promise.all([state().load('http://api'), state().load('http://api')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('http://api/api/alerts/active');
    expect(state().warnings.map((w) => w.id)).toEqual(['tor']);
    expect(state().updated).toBe(body.updated);
    // A second non-forced load right away is skipped; a forced one goes out.
    await state().load('http://api');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await state().load('http://api', { force: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous warnings on failure', async () => {
    useWarningsStore.setState({ warnings: body.alerts });
    mockFetch(async () => ({ ok: false, status: 502, json: async () => ({}) }));
    await state().load('http://api', { force: true });
    expect(state().error).toBe('HTTP 502');
    expect(state().warnings).toHaveLength(1);
  });

  it('records a stale response', async () => {
    mockFetch(async () => ({ ok: true, json: async () => ({ ...body, stale: true }) }));
    await state().load('http://api');
    expect(state().stale).toBe(true);
  });

  it('hides warnings while disabled', () => {
    expect(selectVisibleWarnings({ enabled: true, warnings: body.alerts })).toHaveLength(1);
    expect(selectVisibleWarnings({ enabled: false, warnings: body.alerts })).toEqual([]);
  });

  it('replaces a shared request older than STALE_IN_FLIGHT_MS; the dead one never applies or clears', async () => {
    let t = 1_800_000_000_000;
    const spy = jest.spyOn(Date, 'now').mockImplementation(() => t);
    try {
      let resolveFirst: (v: unknown) => void = () => {};
      const fetchMock = mockFetch(() => new Promise((r) => (resolveFirst = r)));
      const first = state().load('http://api');
      t += 10_000;
      void state().load('http://api');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      t += STALE_IN_FLIGHT_MS;
      let resolveSecond: (v: unknown) => void = () => {};
      fetchMock.mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)));
      const second = state().load('http://api');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      // The dead request lands first: dropped, and the newer one is still shared.
      resolveFirst({ ok: true, json: async () => ({ ...body, updated: 'old' }) });
      await first;
      expect(state().updated).toBeNull();
      expect(state().load('http://api')).toBe(second);
      resolveSecond({ ok: true, json: async () => body });
      await second;
      expect(state().updated).toBe(body.updated);
    } finally {
      spy.mockRestore();
    }
  });
});

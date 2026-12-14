import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import * as api from './alerts.api';
import type { PointAlert, PointAlertsResponse } from './alerts.utils';
import { _resetPointAlertsInflight, pointKey, usePointAlertsStore } from './pointAlerts.store';
import { STALE_IN_FLIGHT_MS } from '../../shared/lib/fetchWithTimeout';

jest.mock('./alerts.api');
const mockApi = jest.mocked(api);

const pa = (id: string): PointAlert => ({
  id,
  event: 'Wind Advisory',
  severity: 'Moderate',
  urgency: 'Expected',
  areaDesc: '',
  references: [],
  parameters: {},
});
const res = (ids: string[]): PointAlertsResponse => ({ alerts: ids.map(pa) }) as PointAlertsResponse;
const KEY = pointKey(39.3, -120.2);
const entry = () => usePointAlertsStore.getState().byPoint[KEY];
const load = () => usePointAlertsStore.getState().load(39.3, -120.2);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

describe('pointAlerts.store', () => {
  let t = 1_800_000_000_000;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockImplementation(() => t);
    _resetPointAlertsInflight();
    usePointAlertsStore.setState({ byPoint: {} });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shares concurrent loads of a point', async () => {
    mockApi.getPointAlerts.mockResolvedValue(res(['a']));
    await Promise.all([load(), load()]);
    expect(mockApi.getPointAlerts).toHaveBeenCalledTimes(1);
    expect(entry()).toMatchObject({ error: null, loadedAt: t });
    expect(entry().alerts.map((a) => a.id)).toEqual(['a']);
  });

  it('records a failed first load with loadedAt 0, and keeps old alerts on a later failure', async () => {
    mockApi.getPointAlerts.mockRejectedValueOnce(new Error('Request timed out'));
    await load();
    expect(entry()).toMatchObject({ alerts: [], loadedAt: 0, error: 'Request timed out' });
    mockApi.getPointAlerts.mockResolvedValueOnce(res(['a']));
    await load();
    mockApi.getPointAlerts.mockRejectedValueOnce(new Error('down'));
    await load();
    expect(entry()).toMatchObject({ error: 'down', loadedAt: t });
    expect(entry().alerts).toHaveLength(1);
  });

  it('replaces a request older than STALE_IN_FLIGHT_MS; the dead one never applies or clears', async () => {
    const d1 = deferred<PointAlertsResponse>();
    const d2 = deferred<PointAlertsResponse>();
    mockApi.getPointAlerts.mockReturnValueOnce(d1.promise).mockReturnValueOnce(d2.promise);
    const first = load();
    t += 10_000;
    expect(load()).toBe(first);
    t += STALE_IN_FLIGHT_MS;
    const second = load();
    expect(second).not.toBe(first);
    expect(mockApi.getPointAlerts).toHaveBeenCalledTimes(2);
    d1.resolve(res(['old']));
    await first;
    expect(entry()).toBeUndefined();
    expect(load()).toBe(second); // still shared: the dead request did not clear it
    d2.resolve(res(['new']));
    await second;
    expect(entry().alerts.map((a) => a.id)).toEqual(['new']);
  });
});

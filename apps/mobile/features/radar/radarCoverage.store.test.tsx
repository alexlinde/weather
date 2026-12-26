import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';

import type { RadarController } from './RadarController';
import { blindNote, pinInfo } from './radarPinInfo';
import { COVERAGE_DELAY_MS, useRadarCoverage, useRadarCoverageStore } from './radarCoverage.store';

const mockFetch = jest.fn<(path: string, params?: Record<string, string>) => Promise<unknown>>();
jest.mock('../../shared/lib/api-client', () => ({ apiFetch: (p: string, q?: Record<string, string>) => mockFetch(p, q) }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const TRUCKEE = { ground_m: 1805, lowest_m: 2750, gap_m: 945, freezing_m: 2032, may_miss_precip: true };

beforeEach(() => {
  jest.useFakeTimers();
  mockFetch.mockReset().mockResolvedValue(TRUCKEE);
  useRadarCoverageStore.setState({ byPlace: {} });
});
afterEach(() => {
  jest.useRealTimers();
});

const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

it('asks once the pin rests, and once per place', async () => {
  const at = (lng: number) => ({ lat: 39.328, lng });
  const h = await renderHook((p: { lat: number; lng: number }) => useRadarCoverage(p), { initialProps: at(-120.1) });
  await wait(COVERAGE_DELAY_MS - 50);
  await h.rerender(at(-120.183));
  await wait(COVERAGE_DELAY_MS - 50);
  expect(mockFetch).not.toHaveBeenCalled();
  expect(h.result.current).toBeNull();
  await wait(50);
  expect(mockFetch.mock.calls).toEqual([['/api/radar/coverage', { lat: '39.33', lon: '-120.18' }]]);
  expect(h.result.current).toEqual(TRUCKEE);
  await h.rerender(at(-120.1));
  await h.rerender(at(-120.182)); // the same 0.01° cell as before
  await wait(COVERAGE_DELAY_MS);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('a failure leaves the card without the line', async () => {
  mockFetch.mockRejectedValue(new Error('offline'));
  const h = await renderHook(() => useRadarCoverage({ lat: 39.33, lng: -120.18 }));
  await wait(COVERAGE_DELAY_MS);
  expect(h.result.current).toBeNull();
});

it('names the blind layer, unless it is thin', () => {
  expect(blindNote(TRUCKEE, 'e')).toBe("Radar can't see the lowest 3,100 ft");
  expect(blindNote(TRUCKEE, 'm')).toBe("Radar can't see the lowest 950 m");
  expect(blindNote({ ...TRUCKEE, gap_m: 300 }, 'e')).toBeNull();
  expect(blindNote({ ...TRUCKEE, lowest_m: null, gap_m: null }, 'e')).toBe('No radar covers this spot');
  expect(blindNote(null, 'e')).toBeNull();
});

it('is on the pin card only where a layer that shows precipitation has nothing', () => {
  const blind = (product: string, byte: number | null) => {
    const controller = { camera: { zoom: 7 }, sampleAt: () => (byte == null ? null : { product, byte }) } as unknown as RadarController;
    return pinInfo(controller, null, { lat: 39.33, lng: -120.18 }, { units: 'e', location: undefined, warnings: [], coverage: TRUCKEE }).blind;
  };
  const note = "Radar can't see the lowest 3,100 ft";
  expect([blind('reflectivity', 0), blind('preciptype', 0)]).toEqual([note, note]);
  expect([blind('reflectivity', 120), blind('reflectivity', null), blind('mesh', 0)]).toEqual([null, null, null]);
});

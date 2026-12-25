import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { loadAtlasTexels, loadMotionTexels, loadOverviewTexels, loadProductTexels } from './decode';

const frame = { timestamp: '2026-12-12T00:00:00Z' };
const API = 'https://api.example';
const loaders = {
  MESH: (s?: AbortSignal) => loadProductTexels(API, 'MESH', frame, 8, 71, 98, s),
  atlas: (s?: AbortSignal) => loadAtlasTexels(API, frame, 8, 71, 98, s),
  motion: (s?: AbortSignal) => loadMotionTexels(API, frame, s),
  overview: (s?: AbortSignal) => loadOverviewTexels(API, frame, 4, 'MESH', s),
};

const realFetch = globalThis.fetch;
const fetchMock = jest.fn<typeof fetch>();
let warn: jest.SpiedFunction<typeof console.warn>;

beforeEach(() => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  globalThis.fetch = realFetch;
  warn.mockRestore();
});

describe.each(Object.entries(loaders))('%s load failures', (label, load) => {
  it('an abort is silent, whatever the error is called', async () => {
    const ctrl = new AbortController();
    fetchMock.mockImplementation(async () => {
      ctrl.abort();
      throw new Error('Fetch request has been canceled'); // native: not an AbortError
    });
    expect(await load(ctrl.signal)).toBeNull();
    fetchMock.mockRejectedValue(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    expect(await load()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a real failure is one string with the error, without the URL', async () => {
    fetchMock.mockImplementation(async (url) => {
      throw new TypeError(`Network request failed: ${String(url)}`);
    });
    expect(await load(new AbortController().signal)).toBeNull();
    expect(warn.mock.calls).toEqual([[`${label} load failed: TypeError: Network request failed: <url>`]]);
  });
});

describe('atlas tiles', () => {
  const body = (bytes: number) => {
    fetchMock.mockImplementation(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(bytes) }) as unknown as Response);
  };

  it.each([
    [0, 1], // no echo: one zero texel
    [3 * 65536, 3 * 65536],
    [20 * 65536, 20 * 65536],
  ])('takes a body of %i bytes', async (bytes, length) => {
    body(bytes);
    expect((await loaders.atlas()) as Uint8Array).toHaveLength(length);
  });

  it.each([100, 21 * 65536])('refuses a body of %i bytes', async (bytes) => {
    body(bytes);
    expect(await loaders.atlas()).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { APIError, fetchJson, fetchWithTimeout, isStaleInFlight, STALE_IN_FLIGHT_MS, TIMEOUT_MESSAGE, TimeoutError } from './fetchWithTimeout';

const g = globalThis as { fetch: unknown };
let prevFetch: unknown;

/** A fetch that honours its signal (rejects with AbortError) and otherwise never settles unless `respond` is called. */
function hangingFetch() {
  const calls: { url: string; signal: AbortSignal; respond: (r: unknown) => void }[] = [];
  const fn = jest.fn(
    (url: string, init: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        calls.push({ url, signal: init.signal, respond: resolve });
        init.signal.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
  );
  g.fetch = fn;
  return { fn, calls };
}

describe('fetchWithTimeout', () => {
  beforeEach(() => {
    prevFetch = g.fetch;
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    g.fetch = prevFetch;
  });

  it('times out while waiting for headers with a TimeoutError and aborts the request', async () => {
    const { calls } = hangingFetch();
    const p = fetchJson('http://x/a', { timeoutMs: 1000 });
    const assertion = expect(p).rejects.toMatchObject({ name: 'TimeoutError', message: TIMEOUT_MESSAGE });
    await jest.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(calls[0].signal.aborted).toBe(true);
  });

  it('times out when the body stalls after the headers arrived', async () => {
    const { calls } = hangingFetch();
    const p = fetchJson('http://x/a', { timeoutMs: 1000 });
    const assertion = expect(p).rejects.toBeInstanceOf(TimeoutError);
    await jest.advanceTimersByTimeAsync(10);
    // Headers arrive; the body never does (and ignores the abort).
    calls[0].respond({ ok: true, status: 200, json: () => new Promise(() => {}) });
    await jest.advanceTimersByTimeAsync(990);
    await assertion;
  });

  it('a caller abort rejects with AbortError (not a timeout) and aborts the request', async () => {
    const { calls } = hangingFetch();
    const outer = new AbortController();
    const p = fetchWithTimeout('http://x/a', (r) => r.json(), { signal: outer.signal, timeoutMs: 1000 });
    const assertion = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    outer.abort();
    await assertion;
    expect(calls[0].signal.aborted).toBe(true);
  });

  it('rejects at once for an already-aborted signal', async () => {
    const { fn } = hangingFetch();
    const outer = new AbortController();
    outer.abort();
    await expect(fetchJson('http://x/a', { signal: outer.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('cleans up the timer and the caller-signal listener after success', async () => {
    g.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ a: 1 }) }));
    const outer = new AbortController();
    const remove = jest.spyOn(outer.signal, 'removeEventListener');
    await expect(fetchJson('http://x/a', { signal: outer.signal })).resolves.toEqual({ a: 1 });
    expect(jest.getTimerCount()).toBe(0);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('non-2xx throws APIError with the FastAPI detail, else HTTP <status>', async () => {
    g.fetch = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({ detail: 'No station nearby' }) }));
    await expect(fetchJson('http://x/a')).rejects.toEqual(new APIError('No station nearby', 404));
    g.fetch = jest.fn(async () => ({ ok: false, status: 502, json: async () => { throw new Error('html'); } }));
    const err = await fetchJson('http://x/a').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(err).toMatchObject({ message: 'HTTP 502', statusCode: 502 });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes method, headers and body through with its own signal', async () => {
    const fn = jest.fn(async (_url: string, _init: unknown) => ({ ok: true, status: 200, json: async () => ({}) }));
    g.fetch = fn;
    await fetchJson('http://x/a', { method: 'POST', headers: { A: 'b' }, body: '{}' });
    expect(fn.mock.calls[0][0]).toBe('http://x/a');
    expect(fn.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { A: 'b' }, body: '{}', signal: expect.anything() });
  });
});

describe('isStaleInFlight', () => {
  it('is true only past the threshold', () => {
    expect(isStaleInFlight(0, STALE_IN_FLIGHT_MS)).toBe(false);
    expect(isStaleInFlight(0, STALE_IN_FLIGHT_MS + 1)).toBe(true);
  });
});

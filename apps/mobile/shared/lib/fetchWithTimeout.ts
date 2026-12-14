/**
 * Fetch with a timeout that covers the whole exchange (headers AND body).
 *
 * iOS only fails a request after 60 s with no data at all; a trickle keeps it
 * alive for minutes, so every app request goes through here. The timeout
 * aborts the request and rejects with a `TimeoutError` (not an `AbortError`),
 * so callers that ignore their own aborts still surface it. A caller-supplied
 * signal is linked by hand (Hermes may lack `AbortSignal.any` / `.timeout`).
 */

/** Default per-request budget, headers and body together. */
export const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * An in-flight request older than this is treated as dead by the stores'
 * dedupe guards (a non-forced call then starts a new one; the newer wins).
 * Covers two sequential timed requests plus slack.
 */
export const STALE_IN_FLIGHT_MS = 2 * DEFAULT_TIMEOUT_MS + 5_000;

export const TIMEOUT_MESSAGE = 'Request timed out — check your connection';

export class TimeoutError extends Error {
  constructor(message: string = TIMEOUT_MESSAGE) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function isTimeoutError(err: unknown): err is TimeoutError {
  return err instanceof TimeoutError;
}

export interface TimedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Caller abort: rejects with the fetch's own AbortError (callers treat it as silent). */
  signal?: AbortSignal;
  timeoutMs?: number;
}

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

/**
 * Run `fetch(url)` and then `read(response)` inside one timed window. `read`
 * must consume the body (e.g. `r => r.json()`); a stall anywhere aborts.
 */
export async function fetchWithTimeout<T>(
  url: string,
  read: (res: Response) => Promise<T>,
  opts: TimedFetchOptions = {},
): Promise<T> {
  const { signal: outer, timeoutMs = DEFAULT_TIMEOUT_MS, ...init } = opts;
  if (outer?.aborted) throw abortError();

  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rejectRace: ((e: Error) => void) | null = null;

  const onOuterAbort = () => {
    controller.abort();
    rejectRace?.(abortError());
  };
  outer?.addEventListener('abort', onOuterAbort);

  // Race the work against the timer/abort so we settle even if the fetch
  // polyfill ignores the signal mid-body.
  const guard = new Promise<never>((_, reject) => {
    rejectRace = reject;
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new TimeoutError());
    }, timeoutMs);
  });

  const work = (async () => {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return read(res);
  })();
  // The loser of the race must not produce an unhandled rejection.
  work.catch(() => {});

  try {
    return await Promise.race([work, guard]);
  } catch (err) {
    if (timedOut) throw new TimeoutError();
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
    rejectRace = null;
  }
}

/** Non-2xx response; message from FastAPI's `{detail}` (or `{error}`) when present. */
export class APIError extends Error {
  constructor(
    message: string,
    public statusCode: number,
  ) {
    super(message);
    this.name = 'APIError';
  }
}

async function errorMessage(res: Response): Promise<string> {
  let message = `HTTP ${res.status}`;
  try {
    // Backend (FastAPI) reports errors as {detail: string}; keep {error} for
    // compatibility with older proxy responses.
    const json = (await res.json()) as { error?: unknown; detail?: unknown };
    if (typeof json.detail === 'string' && json.detail) message = json.detail;
    else if (typeof json.error === 'string' && json.error) message = json.error;
  } catch {
    // ignore
  }
  return message;
}

/**
 * Fetch JSON with the timeout covering the body. Non-2xx throws `APIError`
 * (FastAPI `{detail}` message when present, else "HTTP <status>").
 */
export function fetchJson<T>(url: string, opts: TimedFetchOptions = {}): Promise<T> {
  return fetchWithTimeout<T>(
    url,
    async (res) => {
      if (!res.ok) throw new APIError(await errorMessage(res), res.status);
      return (await res.json()) as T;
    },
    opts,
  );
}

/** True once a request started at `startedAt` has run longer than `STALE_IN_FLIGHT_MS` (treat it as dead). */
export function isStaleInFlight(startedAt: number, now: number = Date.now()): boolean {
  return now - startedAt > STALE_IN_FLIGHT_MS;
}

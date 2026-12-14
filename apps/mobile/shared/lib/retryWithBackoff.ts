/**
 * Retry a task until it succeeds, with exponential backoff (2 s, 4 s, 8 s …
 * capped at 60 s by default). Used for one-shot loads that must eventually
 * succeed (radar `/api/config`, the product registry).
 */

export const RETRY_BASE_MS = 2_000;
export const RETRY_MAX_MS = 60_000;

/** Delay before retry number `attempt` (0-based): base · 2^attempt, capped. */
export function backoffDelayMs(attempt: number, baseMs = RETRY_BASE_MS, maxMs = RETRY_MAX_MS): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
}

export interface RetryHandle {
  /** Stop retrying (pending timer cleared; a running attempt's result is ignored). */
  cancel(): void;
  /** Try again now, resetting the backoff (no-op once done / cancelled / while an attempt runs). */
  retryNow(): void;
  readonly done: boolean;
}

/**
 * Start `task` now; while it resolves false or rejects, schedule another
 * attempt after `backoffDelayMs(n)`. Stops at the first true.
 */
export function retryWithBackoff(
  task: () => Promise<boolean>,
  opts: { baseMs?: number; maxMs?: number } = {},
): RetryHandle {
  let attempt = 0;
  let done = false;
  let cancelled = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    if (done || cancelled || running) return;
    timer = null;
    running = true;
    let p: Promise<boolean>;
    try {
      p = task();
    } catch {
      p = Promise.resolve(false);
    }
    p.then(
      (ok) => ok,
      () => false,
    ).then((ok) => {
      running = false;
      if (cancelled) return;
      if (ok) {
        done = true;
        return;
      }
      timer = setTimeout(run, backoffDelayMs(attempt++, opts.baseMs, opts.maxMs));
    });
  };

  run();

  return {
    cancel() {
      cancelled = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    retryNow() {
      if (done || cancelled || running) return;
      if (timer) clearTimeout(timer);
      attempt = 0;
      run();
    },
    get done() {
      return done;
    },
  };
}

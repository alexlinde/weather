import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { backoffDelayMs, retryWithBackoff } from './retryWithBackoff';

describe('backoffDelayMs', () => {
  it('doubles from 2 s and caps at 60 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map((n) => backoffDelayMs(n))).toEqual([
      2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000,
    ]);
  });
});

describe('retryWithBackoff', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('retries failures (false or rejection) on the backoff schedule until success', async () => {
    const results: (boolean | Error)[] = [false, new Error('timeout'), false, true];
    const task = jest.fn(async () => {
      const r = results.shift();
      if (r instanceof Error) throw r;
      return r ?? true;
    });
    const h = retryWithBackoff(task);
    await jest.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1999);
    expect(task).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(8000);
    expect(task).toHaveBeenCalledTimes(4);
    expect(h.done).toBe(true);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(task).toHaveBeenCalledTimes(4);
  });

  it('cancel stops pending retries', async () => {
    const task = jest.fn(async () => false);
    const h = retryWithBackoff(task);
    await jest.advanceTimersByTimeAsync(0);
    h.cancel();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(task).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('retryNow runs at once and resets the backoff; no-op once done', async () => {
    const task = jest.fn(async () => false);
    const h = retryWithBackoff(task);
    await jest.advanceTimersByTimeAsync(2000 + 4000); // attempts at 0, 2 s, 6 s → next in 8 s
    expect(task).toHaveBeenCalledTimes(3);
    h.retryNow();
    await jest.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(4);
    await jest.advanceTimersByTimeAsync(2000);
    expect(task).toHaveBeenCalledTimes(5);
    task.mockImplementation(async () => true);
    h.retryNow();
    await jest.advanceTimersByTimeAsync(0);
    expect(h.done).toBe(true);
    h.retryNow();
    await jest.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(6);
  });
});

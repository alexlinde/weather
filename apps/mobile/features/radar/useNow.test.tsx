import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';

import { useNow } from './useNow';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-25T18:31:05Z'));
});
afterEach(() => {
  jest.useRealTimers();
});

it('gives views mounted at different moments the same time, before and after a tick', async () => {
  const a = await renderHook(() => useNow());
  await act(async () => jest.advanceTimersByTime(20_000));
  const b = await renderHook(() => useNow());
  expect(b.result.current).toBe(a.result.current);
  await act(async () => jest.advanceTimersByTime(6_000)); // 18:31:31
  expect(a.result.current).toBe(Date.parse('2026-12-25T18:31:30Z'));
  expect(b.result.current).toBe(a.result.current);
});

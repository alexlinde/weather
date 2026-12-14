import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { useAppForeground } from './useAppForeground';

let listener: ((s: AppStateStatus) => void) | null = null;
const remove = jest.fn();

beforeEach(() => {
  listener = null;
  remove.mockClear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
    listener = fn as (s: AppStateStatus) => void;
    return { remove } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('useAppForeground', () => {
  it('fires on background/inactive → active only, with the latest callback', async () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender, unmount } = await renderHook(({ cb }: { cb: () => void }) => useAppForeground(cb), {
      initialProps: { cb: first },
    });
    listener?.('active'); // active → active: nothing
    expect(first).not.toHaveBeenCalled();
    listener?.('background');
    listener?.('active');
    expect(first).toHaveBeenCalledTimes(1);
    await rerender({ cb: second });
    listener?.('inactive');
    listener?.('active');
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    await unmount();
    expect(remove).toHaveBeenCalled();
  });
});

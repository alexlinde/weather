import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/**
 * Calls `callback` when the app returns to the foreground (`background` /
 * `inactive` → `active`; RN-web maps this to page visibility). The latest
 * callback is used, so it need not be memoized.
 */
export function useAppForeground(callback: () => void): void {
  const ref = useRef(callback);
  ref.current = callback;

  useEffect(() => {
    let prev: AppStateStatus | string | null | undefined = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      const wasAway = prev === 'background' || prev === 'inactive';
      prev = next;
      if (wasAway && next === 'active') ref.current();
    });
    return () => sub.remove();
  }, []);
}

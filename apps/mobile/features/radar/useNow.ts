import { useEffect, useState } from 'react';

const tick = (intervalMs: number) => Math.floor(Date.now() / intervalMs) * intervalMs;

/**
 * Current time in ms, in steps of `intervalMs` (default 30 s) of the wall clock,
 * so every label on screen has the same time whenever it was mounted.
 */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => tick(intervalMs));
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const arm = () => {
      setNow(tick(intervalMs));
      id = setTimeout(arm, intervalMs - (Date.now() % intervalMs));
    };
    arm();
    return () => clearTimeout(id);
  }, [intervalMs]);
  return now;
}

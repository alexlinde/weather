/**
 * Radar warning polygons: the persisted "Warnings" toggle (default on) and the
 * active warnings from /api/alerts/active (session only). Shared by every
 * radar instance; concurrent loads share one request.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';
import { isStaleInFlight } from '../../shared/lib/fetchWithTimeout';
import { getActiveWarnings } from './alerts.api';
import type { WarningPolygon } from './alerts.utils';

export const WARNINGS_STORAGE_KEY = 'weather.radar.warnings';
export const WARNINGS_REFRESH_MS = 60_000;
/** A non-forced load within this window of the last success is skipped. */
const MIN_RELOAD_MS = 30_000;

interface WarningsState {
  enabled: boolean;
  warnings: WarningPolygon[];
  /** Server fetch time (ISO) of the data shown. */
  updated: string | null;
  /** The backend served its last good copy (api.weather.gov failing). */
  stale: boolean;
  error: string | null;
  /** Date.now() of the last successful load (0 = never). */
  loadedAt: number;
  setEnabled: (enabled: boolean) => void;
  toggle: () => void;
  load: (apiBase: string, opts?: { force?: boolean }) => Promise<void>;
}

/**
 * The shared request. One older than `STALE_IN_FLIGHT_MS` is dead: the next
 * load starts a new one, and only the current request applies its result or
 * clears `inflight` (a late dead one is dropped).
 */
let inflight: { promise: Promise<void>; startedAt: number } | null = null;

export const useWarningsStore = create<WarningsState>()(
  persist(
    (set, get) => ({
      enabled: true,
      warnings: [],
      updated: null,
      stale: false,
      error: null,
      loadedAt: 0,
      setEnabled: (enabled) => {
        if (get().enabled !== enabled) set({ enabled });
      },
      toggle: () => set({ enabled: !get().enabled }),
      load: (apiBase, opts) => {
        if (inflight && !isStaleInFlight(inflight.startedAt)) return inflight.promise;
        if (!opts?.force && Date.now() - get().loadedAt < MIN_RELOAD_MS) return Promise.resolve();
        const entry = { promise: Promise.resolve(), startedAt: Date.now() };
        inflight = entry;
        const isCurrent = () => inflight === entry;
        entry.promise = (async () => {
          try {
            const res = await getActiveWarnings(apiBase);
            if (!isCurrent()) return;
            set({
              warnings: res.alerts,
              updated: res.updated,
              stale: res.stale ?? false,
              error: null,
              loadedAt: Date.now(),
            });
          } catch (err) {
            if (!isCurrent()) return;
            // Keep the previous polygons; they are at most a few minutes old.
            set({ error: err instanceof Error ? err.message : String(err) });
          } finally {
            if (isCurrent()) inflight = null;
          }
        })();
        return entry.promise;
      },
    }),
    {
      name: WARNINGS_STORAGE_KEY,
      storage: createJSONStorage(() => getPersistStorage()),
      partialize: (s) => ({ enabled: s.enabled }),
      merge: (persisted, current) => {
        const e = (persisted as { enabled?: unknown } | undefined)?.enabled;
        return { ...current, enabled: typeof e === 'boolean' ? e : current.enabled };
      },
    },
  ),
);

/** Polygons to draw: none while the toggle is off. */
export function selectVisibleWarnings(s: Pick<WarningsState, 'enabled' | 'warnings'>): WarningPolygon[] {
  return s.enabled ? s.warnings : EMPTY;
}
const EMPTY: WarningPolygon[] = [];

/** Test helper. */
export function _resetWarningsInflight(): void {
  inflight = null;
}

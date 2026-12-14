/**
 * Dashboard alerts: active NWS alerts per point (rounded to 3 decimals, the
 * backend's cache key), from /api/alerts/point. Session only.
 */
import { create } from 'zustand';

import { isStaleInFlight } from '../../shared/lib/fetchWithTimeout';
import { getPointAlerts } from './alerts.api';
import type { PointAlert } from './alerts.utils';

export const POINT_ALERTS_REFRESH_MS = 120_000;

export interface PointAlertsEntry {
  alerts: PointAlert[];
  stale: boolean;
  error: string | null;
  loadedAt: number;
}

interface PointAlertsState {
  byPoint: Record<string, PointAlertsEntry>;
  /** Dashboard: all alert rows shown (the header pill toggles it). Session only. */
  rowsExpanded: boolean;
  setRowsExpanded: (expanded: boolean) => void;
  load: (lat: number, lon: number) => Promise<void>;
}

export function pointKey(lat: number, lon: number): string {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}

interface Inflight {
  promise: Promise<void>;
  startedAt: number;
}

/**
 * Shared request per point. One older than `STALE_IN_FLIGHT_MS` is dead: the
 * next load starts a new one, and only the request currently in the map may
 * apply its result or clear the entry (a late dead one is dropped).
 */
const inflight = new Map<string, Inflight>();

export const usePointAlertsStore = create<PointAlertsState>((set, get) => ({
  byPoint: {},
  rowsExpanded: false,
  setRowsExpanded: (rowsExpanded) => set({ rowsExpanded }),
  load: (lat, lon) => {
    const key = pointKey(lat, lon);
    const running = inflight.get(key);
    if (running && !isStaleInFlight(running.startedAt)) return running.promise;
    // Registered before the request starts so `isCurrent` holds even if it fails synchronously.
    const entry: Inflight = { promise: Promise.resolve(), startedAt: Date.now() };
    inflight.set(key, entry);
    const isCurrent = () => inflight.get(key) === entry;
    entry.promise = (async () => {
      try {
        const res = await getPointAlerts(lat, lon);
        if (!isCurrent()) return;
        set({
          byPoint: {
            ...get().byPoint,
            [key]: { alerts: res.alerts, stale: res.stale ?? false, error: null, loadedAt: Date.now() },
          },
        });
      } catch (err) {
        if (!isCurrent()) return;
        const prev = get().byPoint[key];
        set({
          byPoint: {
            ...get().byPoint,
            [key]: {
              alerts: prev?.alerts ?? [],
              stale: prev?.stale ?? false,
              loadedAt: prev?.loadedAt ?? 0,
              error: err instanceof Error ? err.message : String(err),
            },
          },
        });
      } finally {
        if (isCurrent()) inflight.delete(key);
      }
    })();
    return entry.promise;
  },
}));

/** Test helper. */
export function _resetPointAlertsInflight(): void {
  inflight.clear();
}

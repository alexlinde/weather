/**
 * Dashboard radar setting (persisted; Settings → Dashboard radar): Auto
 * (compact when the weather is quiet, see `radarQuiet.utils.ts`), Always full,
 * or Compact (always; the chevron still expands it).
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';
import type { DashboardRadarMode } from './radarQuiet.utils';

export const DASHBOARD_RADAR_STORAGE_KEY = 'weather.radar.dashboard';

export function isDashboardRadarMode(v: unknown): v is DashboardRadarMode {
  return v === 'auto' || v === 'full' || v === 'compact';
}

interface DashboardRadarState {
  mode: DashboardRadarMode;
  setMode: (mode: DashboardRadarMode) => void;
}

export const useDashboardRadarStore = create<DashboardRadarState>()(
  persist(
    (set) => ({
      mode: 'auto',
      setMode: (mode) => set({ mode }),
    }),
    {
      name: DASHBOARD_RADAR_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s) => ({ mode: s.mode }),
      merge: (persisted, current) => {
        const m = (persisted as { mode?: unknown } | undefined)?.mode;
        return { ...current, mode: isDashboardRadarMode(m) ? m : current.mode };
      },
    },
  ),
);

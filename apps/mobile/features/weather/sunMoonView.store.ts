/** Sun & moon module: the 24-hour dial (2D) or the sky dome (3D), chosen with the button in its title row (persisted). */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';

export const SUN_MOON_VIEW_STORAGE_KEY = 'weather.sunMoonView';

export type SunMoonView = '2d' | '3d';

interface SunMoonViewState {
  view: SunMoonView;
  toggle: () => void;
}

export const useSunMoonViewStore = create<SunMoonViewState>()(
  persist(
    (set) => ({
      view: '2d',
      toggle: () => set((s) => ({ view: s.view === '3d' ? '2d' : '3d' })),
    }),
    {
      name: SUN_MOON_VIEW_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s) => ({ view: s.view }),
      merge: (persisted, current) => {
        const v = (persisted as { view?: unknown } | undefined)?.view;
        return { ...current, view: v === '2d' || v === '3d' ? v : current.view };
      },
    },
  ),
);

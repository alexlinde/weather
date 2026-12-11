import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { getPersistStorage } from '../lib/persist-storage';

/** Appearance setting: follow the OS, or force light / dark. */
export type AppearanceMode = 'system' | 'light' | 'dark';

export const APPEARANCE_MODES: readonly AppearanceMode[] = ['system', 'light', 'dark'];

/** Storage key; also read by the pre-paint script in `app/+html.tsx`. */
export const APPEARANCE_STORAGE_KEY = 'appearance.prefs';

export interface AppearanceState {
  mode: AppearanceMode;
  /** True once the persisted mode has been loaded (or loading failed). */
  hasHydrated: boolean;
  setMode: (mode: AppearanceMode) => void;
}

export function isAppearanceMode(v: unknown): v is AppearanceMode {
  return v === 'system' || v === 'light' || v === 'dark';
}

export const useAppearanceStore = create<AppearanceState>()(
  persist(
    (set) => ({
      mode: 'system',
      hasHydrated: false,
      setMode: (mode) => set({ mode }),
    }),
    {
      name: APPEARANCE_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s) => ({ mode: s.mode }),
      merge: (persisted, current) => {
        const m = (persisted as { mode?: unknown } | undefined)?.mode;
        return { ...current, mode: isAppearanceMode(m) ? m : current.mode };
      },
      onRehydrateStorage: () => () => {
        useAppearanceStore.setState({ hasHydrated: true });
      },
    },
  ),
);

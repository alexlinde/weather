import { useEffect } from 'react';
import { useAppForeground } from '../../shared/lib/useAppForeground';
import { CURRENT_ID, useLocationsStore } from './locations.store';
import { refreshCurrentLocation } from './currentLocation';

/**
 * Keeps the built-in current location's coordinates fresh. Mount once (app
 * root). After the locations store hydrates: a fix on start and on return to
 * the foreground (never prompting: no fix while permission is undetermined),
 * and when the current location becomes selected, which requests permission
 * if undetermined (the user chose it).
 */
export function useCurrentLocation(): void {
  const hydrated = useLocationsStore((s) => s.hasHydrated);

  useEffect(() => {
    if (!hydrated) return;
    void refreshCurrentLocation();
    return useLocationsStore.subscribe((state, prev) => {
      if (state.selectedId === CURRENT_ID && prev.selectedId !== CURRENT_ID) {
        void refreshCurrentLocation({ prompt: true });
      }
    });
  }, [hydrated]);

  useAppForeground(() => {
    if (useLocationsStore.getState().hasHydrated) void refreshCurrentLocation();
  });
}

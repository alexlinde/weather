import { useEffect } from 'react';

import { useLocationsStore } from '../locations/locations.store';
import { usePushStore } from './push.store';
import { pushSignature, toPushLocations } from './push.utils';
import { PUSH_SUPPORTED } from './pushDevice';

export const PUSH_SYNC_DEBOUNCE_MS = 2000;

/**
 * Keeps the backend registration in step with the saved locations: once both
 * stores have hydrated (launch) and whenever a location is added, removed,
 * renamed or gets coordinates, re-registers after a short debounce. No-op
 * when push is off (and on web).
 */
export function usePushSync(): void {
  const enabled = usePushStore((s) => s.enabled);
  const pushHydrated = usePushStore((s) => s.hasHydrated);
  const locationsHydrated = useLocationsStore((s) => s.hasHydrated);
  const signature = useLocationsStore((s) => pushSignature(toPushLocations(s.locations)));

  useEffect(() => {
    if (!PUSH_SUPPORTED || !enabled || !pushHydrated || !locationsHydrated) return;
    const timer = setTimeout(() => void usePushStore.getState().sync(), PUSH_SYNC_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [enabled, pushHydrated, locationsHydrated, signature]);
}

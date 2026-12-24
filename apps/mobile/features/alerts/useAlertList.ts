import { useCallback, useEffect } from 'react';

import { useLocationsStore } from '../locations/locations.store';
import type { PointAlert } from './alerts.utils';
import { decideAlertList, useHiddenAlertsStore } from './hiddenAlerts.store';
import { pointKey, usePointAlertsStore } from './pointAlerts.store';

/**
 * Whether the location's alert list is hidden, and the header pill's toggle.
 * `alerts` are those at `lat` / `lon` (from `usePointAlerts`). Hidden until the
 * stored choice is read, so rows never flash and then disappear.
 */
export function useAlertList(
  locationId: string,
  lat: number | null | undefined,
  lon: number | null | undefined,
  alerts: readonly PointAlert[],
): { hidden: boolean; toggle: () => void } {
  const hasHydrated = useHiddenAlertsStore((s) => s.hasHydrated);
  const remembered = useHiddenAlertsStore((s) => s.byLocation[locationId]);
  const reconcile = useHiddenAlertsStore((s) => s.reconcile);
  const key = lat != null && lon != null ? pointKey(lat, lon) : null;
  // The stored entry, so the effect runs per load, not per render (`alerts` is re-sorted each time).
  const entry = usePointAlertsStore((s) => (key ? s.byPoint[key] : undefined));
  const loaded = entry !== undefined && entry.loadedAt > 0;
  // Decided during render: a new alert shows on the frame it arrives.
  const hidden = !hasHydrated || decideAlertList(remembered, alerts).hidden;

  useEffect(() => {
    if (!hasHydrated || !loaded) return;
    const ids = useLocationsStore.getState().locations.map((l) => l.id);
    reconcile(locationId, entry.alerts, ids);
  }, [hasHydrated, loaded, entry, locationId, reconcile]);

  const toggle = useCallback(() => {
    const store = useHiddenAlertsStore.getState();
    if (hidden) store.show(locationId);
    else store.hide(locationId, alerts);
  }, [hidden, locationId, alerts]);

  return { hidden, toggle };
}

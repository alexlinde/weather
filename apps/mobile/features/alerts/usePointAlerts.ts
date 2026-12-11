import { useEffect } from 'react';

import { sortBySeverity, type PointAlert } from './alerts.utils';
import { POINT_ALERTS_REFRESH_MS, pointKey, usePointAlertsStore } from './pointAlerts.store';

const NONE: PointAlert[] = [];

/**
 * Active NWS alerts at a point, most severe first. Loads on mount / point
 * change and refreshes every 2 min. Mount once per screen.
 */
export function usePointAlerts(lat: number | null | undefined, lon: number | null | undefined): PointAlert[] {
  const key = lat != null && lon != null ? pointKey(lat, lon) : null;
  const alerts = usePointAlertsStore((s) => (key ? s.byPoint[key]?.alerts : undefined)) ?? NONE;
  const load = usePointAlertsStore((s) => s.load);

  useEffect(() => {
    if (lat == null || lon == null) return;
    void load(lat, lon);
    const id = setInterval(() => void load(lat, lon), POINT_ALERTS_REFRESH_MS);
    return () => clearInterval(id);
    // Keyed on the rounded point: tiny coordinate changes do not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, load]);

  return alerts.length > 1 ? sortBySeverity(alerts) : alerts;
}

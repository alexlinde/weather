import { useEffect } from 'react';

import { useAppForeground } from '../../shared/lib/useAppForeground';
import { sortBySeverity, type PointAlert } from './alerts.utils';
import { POINT_ALERTS_REFRESH_MS, pointKey, usePointAlertsStore } from './pointAlerts.store';

const NONE: PointAlert[] = [];

/**
 * Active NWS alerts at a point, most severe first. Loads on mount / point
 * change, refreshes every 2 min and on return to the foreground. Mount once
 * per screen.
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

  useAppForeground(() => {
    if (lat != null && lon != null) void load(lat, lon);
  });

  return alerts.length > 1 ? sortBySeverity(alerts) : alerts;
}

/**
 * True when alerts at the point could not be loaded and never have been
 * (a failed first load must not look like "no alerts"). Read-only: pair with
 * `usePointAlerts`, which does the loading.
 */
export function usePointAlertsUnavailable(lat: number | null | undefined, lon: number | null | undefined): boolean {
  const key = lat != null && lon != null ? pointKey(lat, lon) : null;
  return usePointAlertsStore((s) => {
    const e = key ? s.byPoint[key] : undefined;
    return e != null && e.error != null && e.loadedAt === 0;
  });
}

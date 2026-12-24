/**
 * Dashboard: the alert list the user hid (header pill), per location id and
 * kept across restarts. The remembered ids decide when the list opens again by
 * itself: see `decideAlertList`. Alerts are shown unless a location is in here.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';
import type { PointAlert } from './alerts.utils';

export const HIDDEN_ALERTS_STORAGE_KEY = 'weather.hiddenAlerts';

type AlertIdentity = Pick<PointAlert, 'id' | 'references'>;

/** Alert ids by location id; a location without an entry shows its alerts. */
type HiddenByLocation = Record<string, string[]>;

/** The ids to remember for a hidden list: the alerts and the earlier ones they update (so a chain stays known). */
function idsOf(alerts: readonly AlertIdentity[]): string[] {
  return [...new Set(alerts.flatMap((a) => [a.id, ...(a.references ?? [])]))].sort();
}

/**
 * Whether the list stays hidden for the alerts of a successful load, and what
 * to remember from now on (null: forget, the list is shown).
 *
 * New = neither its id nor any id it references is remembered (NWS issues a new
 * id for every routine text update, so an update is not new). A new alert opens
 * the list. Otherwise it stays hidden, remembering only what is still in force
 * (and what those reference); with no alerts left there is nothing to hide.
 */
export function decideAlertList(
  remembered: readonly string[] | undefined,
  alerts: readonly AlertIdentity[],
): { hidden: boolean; remembered: string[] | null } {
  const shown = { hidden: false, remembered: null };
  if (!remembered || alerts.length === 0) return shown;
  const known = new Set(remembered);
  const isNew = (a: AlertIdentity) => !known.has(a.id) && !(a.references ?? []).some((id) => known.has(id));
  return alerts.some(isNew) ? shown : { hidden: true, remembered: idsOf(alerts) };
}

interface HiddenAlertsState {
  byLocation: HiddenByLocation;
  hasHydrated: boolean;
  /** Hide the list, remembering the alerts in force. */
  hide: (locationId: string, alerts: readonly AlertIdentity[]) => void;
  show: (locationId: string) => void;
  /**
   * Apply a successful load (never call it for a failed or pending one), and
   * drop locations that no longer exist.
   */
  reconcile: (locationId: string, alerts: readonly AlertIdentity[], locationIds: readonly string[]) => void;
}

function sanitize(persisted: unknown): HiddenByLocation {
  const raw = (persisted as { byLocation?: unknown } | null | undefined)?.byLocation;
  if (typeof raw !== 'object' || raw === null) return {};
  const out: HiddenByLocation = {};
  for (const [key, ids] of Object.entries(raw)) {
    if (Array.isArray(ids)) out[key] = ids.filter((id): id is string => typeof id === 'string');
  }
  return out;
}

export const useHiddenAlertsStore = create<HiddenAlertsState>()(
  persist(
    (set, get) => ({
      byLocation: {},
      hasHydrated: false,

      hide: (locationId, alerts) =>
        set({ byLocation: { ...get().byLocation, [locationId]: idsOf(alerts) } }),

      show: (locationId) => {
        const { [locationId]: removed, ...rest } = get().byLocation;
        if (removed) set({ byLocation: rest });
      },

      reconcile: (locationId, alerts, locationIds) => {
        const { byLocation, hasHydrated } = get();
        if (!hasHydrated) return;
        const next: HiddenByLocation = {};
        let changed = false;
        for (const [key, ids] of Object.entries(byLocation)) {
          const kept =
            !locationIds.includes(key) ? null : key === locationId ? decideAlertList(ids, alerts).remembered : ids;
          if (kept) next[key] = kept;
          if (!kept || kept.join('\n') !== ids.join('\n')) changed = true;
        }
        if (changed) set({ byLocation: next });
      },
    }),
    {
      name: HIDDEN_ALERTS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s) => ({ byLocation: s.byLocation }),
      merge: (persisted, current) => ({ ...current, byLocation: sanitize(persisted) }),
      onRehydrateStorage: () => () => {
        useHiddenAlertsStore.setState({ hasHydrated: true });
      },
    },
  ),
);

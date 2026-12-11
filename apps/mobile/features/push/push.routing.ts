import { usePointAlertsStore } from '../alerts/pointAlerts.store';
import { useLocationsStore } from '../locations/locations.store';
import type { AlertNotificationData } from './push.utils';

interface RouterLike {
  navigate: (href: '/') => void;
}

/**
 * A tapped alert notification: select its location (if still saved), ask the
 * AlertBanner to expand that alert, and show the dashboard. Call only after
 * the locations store has hydrated, or the selection is overwritten.
 */
export function openAlertFromNotification(data: AlertNotificationData, router: RouterLike): void {
  const locations = useLocationsStore.getState();
  if (locations.locations.some((l) => l.id === data.locationId)) {
    locations.selectLocation(data.locationId);
  }
  usePointAlertsStore.getState().expandAlert(data.alertId);
  router.navigate('/');
}

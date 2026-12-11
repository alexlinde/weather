import { alertHref } from '../alerts/alerts.utils';
import { useLocationsStore } from '../locations/locations.store';
import type { AlertNotificationData } from './push.utils';

interface RouterLike {
  navigate: (href: `/alert?id=${string}`) => void;
}

/**
 * A tapped alert notification: select its location (if still saved) and open
 * that alert's detail (`/alert?id=`), which offers "Show on radar". Call only
 * after the locations store has hydrated, or the selection is overwritten.
 */
export function openAlertFromNotification(data: AlertNotificationData, router: RouterLike): void {
  const locations = useLocationsStore.getState();
  if (locations.locations.some((l) => l.id === data.locationId)) {
    locations.selectLocation(data.locationId);
  }
  router.navigate(alertHref(data.alertId));
}

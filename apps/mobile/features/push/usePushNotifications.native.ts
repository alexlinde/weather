import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { useLocationsStore } from '../locations/locations.store';
import { openAlertFromNotification } from './push.routing';
import { parseAlertNotificationData, type AlertNotificationData } from './push.utils';
import { usePushSync } from './usePushSync';

// Foreground notifications show as a banner (and in the list) with sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Notification ids already routed (the cold-start response is also reported
// by getLastNotificationResponseAsync on later mounts).
const handled = new Set<string>();

/**
 * App-wide push wiring, mounted once in the root layout: keeps the backend
 * registration in sync, and routes taps on alert notifications (also from a
 * cold start) to the dashboard with that location selected and the alert
 * expanded.
 */
export function usePushNotifications(): void {
  usePushSync();
  const hydrated = useLocationsStore((s) => s.hasHydrated);
  const [pending, setPending] = useState<AlertNotificationData | null>(null);

  useEffect(() => {
    let active = true;
    const handle = (response: Notifications.NotificationResponse | null) => {
      if (!active || !response) return;
      if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const id = response.notification.request.identifier;
      if (handled.has(id)) return;
      handled.add(id);
      const data = parseAlertNotificationData(response.notification.request.content.data);
      if (data) setPending(data);
    };
    Notifications.getLastNotificationResponseAsync()
      .then(handle)
      .catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!pending || !hydrated) return;
    openAlertFromNotification(pending, router);
    setPending(null);
  }, [pending, hydrated]);
}

/** Test helper. */
export function _resetHandledNotifications(): void {
  handled.clear();
}

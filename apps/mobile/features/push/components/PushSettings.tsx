import { ActivityIndicator, Switch, Text, TouchableOpacity, View } from 'react-native';

import { useLocationsStore } from '../../locations/locations.store';
import { pushUnavailable, usePushStore, type PushStatus } from '../push.store';
import { toPushLocations } from '../push.utils';
import { PUSH_SUPPORTED, openNotificationSettings } from '../pushDevice';

const UNAVAILABLE_TEXT: Readonly<Record<string, string>> = {
  'no-project': 'Push is not configured for this build: run `eas init`, then rebuild the app.',
  'not-device': 'Push notifications need a physical device (not a simulator).',
};

function statusText(status: PushStatus, count: number, error: string | null): string | null {
  switch (status) {
    case 'working':
      return 'Setting up…';
    case 'enabled':
      return count === 0
        ? 'On. No saved location has coordinates yet.'
        : `On for ${count} location${count === 1 ? '' : 's'}.`;
    case 'denied':
      return 'Notifications are blocked for this app. Allow them in Settings, then turn this on again.';
    case 'error':
      return `Could not register: ${error ?? 'unknown error'}`;
    case 'no-project':
    case 'not-device':
      return UNAVAILABLE_TEXT[status];
    default:
      return null;
  }
}

/**
 * Locations screen: the push alerts switch, its state, and a test button.
 * Hidden on web (push is native only).
 */
export function PushSettings({ testID = 'push-settings' }: { testID?: string }) {
  const enabled = usePushStore((s) => s.enabled);
  const status = usePushStore((s) => s.status);
  const error = usePushStore((s) => s.error);
  const testState = usePushStore((s) => s.testState);
  const testError = usePushStore((s) => s.testError);
  const enable = usePushStore((s) => s.enable);
  const disable = usePushStore((s) => s.disable);
  const sendTest = usePushStore((s) => s.sendTest);
  const count = useLocationsStore((s) => toPushLocations(s.locations).length);

  if (!PUSH_SUPPORTED) return null;
  const unavailable = pushUnavailable();
  const shown: PushStatus = unavailable ?? status;
  const text = statusText(shown, count, error);
  const working = status === 'working';

  return (
    <View className="mx-4 mb-3 rounded border border-border bg-surface px-3 py-3" testID={testID}>
      <View className="flex-row items-center gap-3">
        <Text className="flex-1 text-text-primary font-mono text-sm">
          Alert me about warnings, watches & advisories
        </Text>
        {working && <ActivityIndicator color="#f5c842" testID="push-working" />}
        <Switch
          value={enabled && !unavailable}
          disabled={unavailable !== null || working}
          onValueChange={(on) => void (on ? enable() : disable())}
          trackColor={{ true: '#f5c842', false: '#1e1e1e' }}
          testID="push-switch"
        />
      </View>
      {text && (
        <Text
          className={`mt-2 font-mono text-xs ${shown === 'error' || shown === 'denied' ? 'text-red-400' : 'text-text-secondary'}`}
          testID="push-status"
        >
          {text}
        </Text>
      )}
      {shown === 'denied' && (
        <TouchableOpacity onPress={openNotificationSettings} testID="push-open-settings">
          <Text className="mt-1 text-accent font-mono text-xs">Open Settings</Text>
        </TouchableOpacity>
      )}
      {enabled && status === 'enabled' && (
        <View className="mt-2 flex-row items-center gap-3">
          <TouchableOpacity
            onPress={() => void sendTest()}
            disabled={testState === 'sending'}
            testID="push-test"
          >
            <Text className="text-accent font-mono text-sm">
              {testState === 'sending' ? 'Sending…' : 'Send test notification'}
            </Text>
          </TouchableOpacity>
          {testState === 'sent' && (
            <Text className="text-text-secondary font-mono text-xs" testID="push-test-result">
              Sent
            </Text>
          )}
          {testState === 'error' && (
            <Text className="text-red-400 font-mono text-xs" testID="push-test-result">
              {testError ?? 'Failed'}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

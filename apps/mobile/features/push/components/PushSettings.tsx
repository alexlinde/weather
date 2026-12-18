import { ActivityIndicator, Switch, Text, TouchableOpacity, View } from 'react-native';

import { useLocationsStore } from '../../locations/locations.store';
import { pushUnavailable, usePushStore, type PushStatus } from '../push.store';
import { isPushStatusProblem, pushStatusText } from '../pushStatus.utils';
import { toPushLocations } from '../push.utils';
import { useTheme } from '../../../shared/theme/theme';
import { PUSH_SUPPORTED, openNotificationSettings } from '../pushDevice';

/**
 * Settings screen: the push alerts switch, its state, and a test button.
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
  const { colors } = useTheme();
  const count = useLocationsStore((s) => toPushLocations(s.locations).length);

  if (!PUSH_SUPPORTED) return null;
  const unavailable = pushUnavailable();
  const shown: PushStatus = unavailable ?? status;
  const text = pushStatusText(shown, count, error);
  const working = status === 'working';

  return (
    <View className="mx-4 mb-3 rounded-lg bg-surface p-3" testID={testID}>
      <View className="flex-row items-center gap-3">
        <Text className="flex-1 text-body text-text-1">
          Alert me about warnings, watches & advisories
        </Text>
        {working && <ActivityIndicator color={colors.accent} testID="push-working" />}
        <Switch
          value={enabled && !unavailable}
          disabled={unavailable !== null || working}
          onValueChange={(on) => void (on ? enable() : disable())}
          trackColor={{ true: colors.accent, false: colors.border }}
          accessibilityLabel="Alert me about warnings, watches and advisories"
          testID="push-switch"
        />
      </View>
      {text && (
        <Text
          className={`mt-2 text-label ${isPushStatusProblem(shown) ? 'text-danger' : 'text-text-2'}`}
          testID="push-status"
        >
          {text}
        </Text>
      )}
      {shown === 'denied' && (
        <TouchableOpacity onPress={openNotificationSettings} className="min-h-[44px] justify-center" testID="push-open-settings">
          <Text className="text-label font-medium text-accent">Open Settings</Text>
        </TouchableOpacity>
      )}
      {enabled && status === 'enabled' && (
        <View className="mt-2 flex-row items-center gap-3">
          <TouchableOpacity
            onPress={() => void sendTest()}
            disabled={testState === 'sending'}
            className="min-h-[44px] justify-center"
            testID="push-test"
          >
            <Text className="text-body font-medium text-accent">
              {testState === 'sending' ? 'Sending…' : 'Send test notification'}
            </Text>
          </TouchableOpacity>
          {testState === 'sent' && (
            <Text className="text-label text-text-2" testID="push-test-result">
              Sent
            </Text>
          )}
          {testState === 'error' && (
            <Text className="text-label text-danger" testID="push-test-result">
              {testError ?? 'Failed'}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

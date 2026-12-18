import { Button, HStack, Section, Spacer, Text, Toggle } from '@expo/ui/swift-ui';
import { disabled, font, foregroundStyle, listRowBackground } from '@expo/ui/swift-ui/modifiers';

import { useLocationsStore } from '../../locations/locations.store';
import { pushUnavailable, usePushStore, type PushStatus } from '../push.store';
import { isPushStatusProblem, pushStatusText } from '../pushStatus.utils';
import { toPushLocations } from '../push.utils';
import { useTheme } from '../../../shared/theme/theme';
import { PUSH_SUPPORTED, openNotificationSettings } from '../pushDevice';

/**
 * iOS Settings form: the push alerts section (SwiftUI, inside the settings `Form`). Same behavior as
 * the React Native `PushSettings`: a `Toggle` (disabled while setting up or when push is unavailable),
 * the status as the section footer, Open Settings when blocked, Send test notification when on.
 */
export function PushSection() {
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
  const row = listRowBackground(colors.surface);
  const sending = testState === 'sending';

  return (
    <Section
      title="Alerts"
      footer={
        text ? (
          <Text
            modifiers={[font({ textStyle: 'footnote' }), foregroundStyle(isPushStatusProblem(shown) ? colors.danger : colors['text-2'])]}
            testID="push-status"
          >
            {text}
          </Text>
        ) : undefined
      }
    >
      <Toggle
        isOn={enabled && !unavailable}
        onIsOnChange={(on) => void (on ? enable() : disable())}
        modifiers={[row, disabled(unavailable !== null || working)]}
        testID="push-switch"
      >
        <Text modifiers={[foregroundStyle(colors['text-1'])]}>Alert me about warnings, watches & advisories</Text>
      </Toggle>
      {shown === 'denied' ? (
        <Button onPress={openNotificationSettings} modifiers={[row]} testID="push-open-settings">
          <Text modifiers={[foregroundStyle(colors.accent)]}>Open Settings</Text>
        </Button>
      ) : null}
      {enabled && status === 'enabled' ? (
        <Button onPress={() => void sendTest()} modifiers={[row, disabled(sending)]} testID="push-test">
          <HStack>
            <Text modifiers={[foregroundStyle(colors.accent)]}>{sending ? 'Sending…' : 'Send test notification'}</Text>
            <Spacer />
            {testState === 'sent' ? (
              <Text modifiers={[foregroundStyle(colors['text-2'])]} testID="push-test-result">
                Sent
              </Text>
            ) : null}
            {testState === 'error' ? (
              <Text modifiers={[foregroundStyle(colors.danger)]} testID="push-test-result">
                {testError ?? 'Failed'}
              </Text>
            ) : null}
          </HStack>
        </Button>
      ) : null}
    </Section>
  );
}

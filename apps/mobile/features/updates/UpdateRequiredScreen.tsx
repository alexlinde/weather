import { Linking, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '../../shared/ui/Icon';

export const TESTFLIGHT_APP_URL = 'itms-beta://';
export const TESTFLIGHT_WEB_URL = 'https://testflight.apple.com';

/** Open the TestFlight app, falling back to its web page when it can't be opened. */
export async function openTestFlight(): Promise<void> {
  try {
    await Linking.openURL(TESTFLIGHT_APP_URL);
  } catch {
    await Linking.openURL(TESTFLIGHT_WEB_URL).catch(() => undefined);
  }
}

/** Blocking full-screen notice for builds older than the backend's `minAppVersion`. */
export function UpdateRequiredScreen() {
  return (
    <View className="flex-1 items-center justify-center bg-bg px-8" testID="update-required">
      <Icon name="alert-outline" size={40} role="text-3" />
      <Text className="mt-4 text-center text-title font-semibold text-text-1" accessibilityRole="header">
        Update required
      </Text>
      <Text className="mt-2 text-center text-body text-text-2" testID="update-required-message">
        This version of Wx is no longer supported. Update from TestFlight to keep getting weather and alerts.
      </Text>
      <TouchableOpacity
        onPress={() => void openTestFlight()}
        className="mt-6 rounded-lg bg-accent px-5 py-3"
        accessibilityRole="button"
        testID="update-required-button"
      >
        <Text className="text-body font-semibold text-on-accent">Open TestFlight</Text>
      </TouchableOpacity>
    </View>
  );
}

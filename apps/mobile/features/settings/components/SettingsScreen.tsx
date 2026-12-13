import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DisplaySettings } from './DisplaySettings';
import { PushSettings } from '../../push/components/PushSettings';
import { Icon } from '../../../shared/ui/Icon';
import { closeModal, SHEET_ACTION } from '../../../shared/lib/closeModal';

/** Settings sheet (`/settings`, gear on the dashboard): display, alerts, help. */
export function SettingsScreen() {
  const router = useRouter();
  return (
    <SafeAreaView className="flex-1 bg-bg" testID="settings-screen">
      <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
        <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
          Settings
        </Text>
        <TouchableOpacity
          onPress={() => closeModal(router)}
          className={SHEET_ACTION}
          accessibilityRole="button"
          testID="settings-done"
        >
          <Text className="text-body font-semibold text-accent">Done</Text>
        </TouchableOpacity>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="pt-2 pb-6">
        <DisplaySettings />
        <PushSettings />
        <View className="mx-4 mb-3 rounded-lg bg-surface px-3">
          <TouchableOpacity
            className="min-h-[44px] flex-row items-center justify-between"
            onPress={() => router.push('/help')}
            accessibilityRole="button"
            accessibilityLabel="Help: the radar map and the pressure arrow"
            testID="settings-help"
          >
            <Text className="text-body text-text-1">Help</Text>
            <Icon name="chevron-right" size={20} role="text-3" />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

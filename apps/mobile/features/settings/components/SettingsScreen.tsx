import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DisplaySettings } from './DisplaySettings';
import { PushSettings } from '../../push/components/PushSettings';
import { Icon } from '../../../shared/ui/Icon';
import { closeModal, SHEET_ACTION } from '../../../shared/lib/closeModal';
import { TNUM } from '../../../shared/theme/theme';
import { HOME_ID, useLocationsStore } from '../../locations/locations.store';
import { stationHref } from '../../stations/stations.utils';

/** Home's weather station (pinned id or Automatic); opens the station picker. */
function StationSettings() {
  const router = useRouter();
  const homeStation = useLocationsStore((s) => s.locations.find((l) => l.id === HOME_ID)?.stationId ?? null);
  const value = homeStation ?? 'Automatic';
  return (
    <View className="mx-4 mb-3 rounded-lg bg-surface px-3" testID="station-settings">
      <TouchableOpacity
        className="min-h-[44px] flex-row items-center justify-between gap-2"
        onPress={() => router.push(stationHref(HOME_ID))}
        accessibilityRole="button"
        accessibilityLabel={`Home station: ${value}, change`}
        testID="settings-home-station"
      >
        <Text className="text-body text-text-1">Home station</Text>
        <View className="shrink flex-row items-center gap-1">
          <Text style={TNUM} className="shrink text-body text-text-2" numberOfLines={1} testID="settings-home-station-value">
            {value}
          </Text>
          <Icon name="chevron-right" size={20} role="text-3" />
        </View>
      </TouchableOpacity>
    </View>
  );
}

/** Settings sheet (`/settings`, gear on the dashboard): display, home station, alerts, help. */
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
        <StationSettings />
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

import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DisplaySettings } from './DisplaySettings';
import { VersionFooter } from './VersionFooter';
import { PushSettings } from '../../push/components/PushSettings';
import { Icon } from '../../../shared/ui/Icon';
import { SheetHeader } from '../../../shared/ui/SheetHeader';
import { SHEET_EDGES } from '../../../shared/lib/closeModal';
import { TNUM } from '../../../shared/theme/theme';
import { HOME_ID, useLocationsStore } from '../../locations/locations.store';
import { stationHref } from '../../stations/stations.utils';

/** One settings row: label, value (one line) and a chevron; opens another sheet. */
function SettingsLinkRow({ label, value, onPress, testID }: { label: string; value: string; onPress: () => void; testID: string }) {
  return (
    <TouchableOpacity
      className="min-h-[44px] flex-row items-center justify-between gap-2"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}, change`}
      testID={testID}
    >
      <Text className="text-body text-text-1">{label}</Text>
      <View className="shrink flex-row items-center gap-1">
        <Text style={TNUM} className="shrink text-body text-text-2" numberOfLines={1} testID={`${testID}-value`}>
          {value}
        </Text>
        <Icon name="chevron-right" size={20} role="text-3" />
      </View>
    </TouchableOpacity>
  );
}

/** Home's place (opens the home setup as a sheet) and weather station (pinned id or Automatic; opens the picker). */
function HomeSettings() {
  const router = useRouter();
  const home = useLocationsStore((s) => s.locations.find((l) => l.id === HOME_ID));
  const place = home?.context ?? 'Not set';
  const station = home?.stationId ?? 'Automatic';
  return (
    <View className="mx-4 mb-3 rounded-lg bg-surface px-3" testID="station-settings">
      <SettingsLinkRow
        label="Home location"
        value={place}
        onPress={() => router.push({ pathname: '/welcome', params: { mode: 'edit' } })}
        testID="settings-home-location"
      />
      <View className="h-px bg-border" />
      <SettingsLinkRow
        label="Home station"
        value={station}
        onPress={() => router.push(stationHref(HOME_ID))}
        testID="settings-home-station"
      />
    </View>
  );
}

/**
 * Settings sheet (`/settings`, gear on the dashboard): display, home location and station, alerts, help, version.
 * Web layout (React Native); iOS is the SwiftUI form in `SettingsScreen.native.tsx`.
 */
export function SettingsScreen() {
  const router = useRouter();
  return (
    <SafeAreaView className="flex-1 bg-bg" edges={SHEET_EDGES} testID="settings-screen">
      <SheetHeader title="Settings" doneTestID="settings-done" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="pt-2 pb-6">
        <DisplaySettings />
        <HomeSettings />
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
        <VersionFooter />
      </ScrollView>
    </SafeAreaView>
  );
}

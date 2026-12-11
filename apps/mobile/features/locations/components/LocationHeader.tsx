import { Pressable, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Icon } from '../../../shared/ui/Icon';

interface LocationHeaderProps {
  name: string;
  /** Active alerts at the location; the pill shows only when > 0. */
  alertCount?: number;
  /** Color of the most important alert (data color, from alerts.utils). */
  alertColor?: string;
  onAlertsPress?: () => void;
  testID?: string;
}

/**
 * Dashboard header: the location name is the switcher (opens the Locations
 * screen), then settings (also on the Locations screen) and an alert count pill.
 */
export function LocationHeader({ name, alertCount = 0, alertColor, onAlertsPress, testID }: LocationHeaderProps) {
  const router = useRouter();
  return (
    <View className="h-11 flex-row items-center pl-4 pr-1" testID={testID}>
      <Pressable
        onPress={() => router.push('/locations')}
        className="min-h-[44px] flex-1 flex-row items-center gap-1"
        accessibilityRole="button"
        accessibilityLabel={`${name}. Switch location`}
        testID="location-header-switcher"
      >
        <Text className="shrink text-title font-semibold text-text-1" numberOfLines={1} testID="location-header-name">
          {name}
        </Text>
        <Icon name="chevron-down" size={22} role="text-2" />
      </Pressable>
      {alertCount > 0 && (
        <TouchableOpacity
          onPress={onAlertsPress}
          className="mr-1 min-h-[32px] flex-row items-center gap-1 rounded-full border border-border bg-surface px-2.5"
          hitSlop={{ top: 6, bottom: 6 }}
          accessibilityRole="button"
          accessibilityLabel={`${alertCount} active alert${alertCount === 1 ? '' : 's'}`}
          testID="location-header-alerts"
        >
          <Icon name="alert" size={16} color={alertColor} />
          <Text className="font-mono text-label text-text-1">{alertCount}</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity
        onPress={() => router.push('/locations')}
        className="h-11 w-11 items-center justify-center"
        accessibilityRole="button"
        accessibilityLabel="Settings"
        testID="settings-button"
      >
        <Icon name="cog-outline" size={22} role="text-2" />
      </TouchableOpacity>
    </View>
  );
}

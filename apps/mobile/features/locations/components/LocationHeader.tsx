import { Pressable, TouchableOpacity, View } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import { TNUM } from '../../../shared/theme/theme';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { DURATION, EASING, useMotionOK } from '../../../shared/ui/motion';

import { Icon } from '../../../shared/ui/Icon';
import { CURRENT_LOCATION_NAME } from '../locations.store';

interface LocationHeaderProps {
  /** Shown name (`displayName`: the place for the current location). */
  name: string;
  /** The device location is selected: marked with the icon of its row in the Locations list. */
  isCurrent?: boolean;
  /** Active alerts at the location; the pill shows only when > 0. */
  alertCount?: number;
  /** Color of the most important alert (data color, from alerts.utils). */
  alertColor?: string;
  /** The alert rows are shown (not hidden by the user). */
  alertsExpanded?: boolean;
  /** Hides or shows the alert rows. */
  onToggleAlerts?: () => void;
  testID?: string;
}

/** The pill's chevron: points down while the list is hidden, turns 180° when it is shown (instant with Reduce Motion). */
function PillChevron({ expanded }: { expanded: boolean }) {
  const ok = useMotionOK();
  const turn = useSharedValue(expanded ? 180 : 0);
  useEffect(() => {
    const to = expanded ? 180 : 0;
    turn.value = ok ? withTiming(to, { duration: DURATION.base, easing: EASING }) : to;
  }, [expanded, ok, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
  return (
    <Animated.View style={style} testID={`location-header-alerts-chevron-${expanded ? 'up' : 'down'}`}>
      <Icon name="chevron-down" size={16} role="text-2" />
    </Animated.View>
  );
}

/**
 * Dashboard header: the location name is the switcher (opens the Locations
 * sheet), an alert count pill and the settings gear (opens the Settings sheet).
 * The pill hides or shows the whole alert list.
 */
export function LocationHeader({
  name,
  isCurrent = false,
  alertCount = 0,
  alertColor,
  alertsExpanded = true,
  onToggleAlerts,
  testID,
}: LocationHeaderProps) {
  const router = useRouter();
  // "Truckee, current location"; just the name while the place is unknown.
  const spokenName = isCurrent && name !== CURRENT_LOCATION_NAME ? `${name}, current location` : name;
  const plural = alertCount === 1 ? '' : 's';
  return (
    <View className="h-11 flex-row items-center pl-4 pr-1" testID={testID}>
      <Pressable
        onPress={() => router.push('/locations')}
        className="min-h-[44px] flex-1 flex-row items-center gap-1"
        accessibilityRole="button"
        accessibilityLabel={`${spokenName}. Switch location`}
        testID="location-header-switcher"
      >
        {isCurrent && (
          <View testID="location-header-current-icon">
            <Icon name="crosshairs-gps" size={16} role="accent" />
          </View>
        )}
        <DenseText className="shrink text-title font-semibold text-text-1" numberOfLines={1} testID="location-header-name">
          {name}
        </DenseText>
        <Icon name="chevron-down" size={22} role="text-2" />
      </Pressable>
      {alertCount > 0 && (
        <TouchableOpacity
          onPress={onToggleAlerts}
          className="mr-1 h-7 flex-row items-center gap-1 rounded-full border border-border bg-surface pl-2 pr-2"
          hitSlop={{ top: 8, bottom: 8 }}
          accessibilityRole="button"
          accessibilityState={{ expanded: alertsExpanded }}
          accessibilityLabel={`${alertCount} active alert${plural}, ${alertsExpanded ? 'hide' : 'show'}`}
          testID="location-header-alerts"
        >
          <Icon name="alert" size={16} color={alertColor} />
          <DenseText style={TNUM} className="text-label text-text-1">{alertCount}</DenseText>
          <PillChevron expanded={alertsExpanded} />
        </TouchableOpacity>
      )}
      <TouchableOpacity
        onPress={() => router.push('/settings')}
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

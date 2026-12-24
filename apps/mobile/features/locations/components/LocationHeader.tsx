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
  /** Shown name (`displayName`: the city for the current location). */
  name: string;
  /** The device location is selected: marked with the icon of its row in the Locations list. */
  isCurrent?: boolean;
  /** Active alerts at the location; the pill shows only when > 0. */
  alertCount?: number;
  /** Color of the most important alert (data color, from alerts.utils). */
  alertColor?: string;
  /** Alerts beyond this many are hidden until expanded (default 2, as `AlertRows`). */
  alertRowsMax?: number;
  /** The alert rows show every alert. */
  alertsExpanded?: boolean;
  /** Toggles the alert rows' expansion (only offered when some are hidden). */
  onToggleAlerts?: () => void;
  testID?: string;
}

/** The pill's chevron: points down, turns 180° when the list is expanded (instant with Reduce Motion). */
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
 * The pill toggles the expanded alert list when rows are hidden; with every
 * alert already shown it is a plain badge.
 */
export function LocationHeader({
  name,
  isCurrent = false,
  alertCount = 0,
  alertColor,
  alertRowsMax = 2,
  alertsExpanded = false,
  onToggleAlerts,
  testID,
}: LocationHeaderProps) {
  const router = useRouter();
  const expandable = alertCount > alertRowsMax;
  const pillClass = 'mr-1 h-7 flex-row items-center gap-1 rounded-full border border-border bg-surface pl-2';
  const pillContent = (
    <>
      <Icon name="alert" size={16} color={alertColor} />
      <DenseText style={TNUM} className="text-label text-text-1">{alertCount}</DenseText>
      {expandable && <PillChevron expanded={alertsExpanded} />}
    </>
  );
  // "Truckee, current location"; just the name while the city is unknown.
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
      {alertCount > 0 &&
        (expandable ? (
          <TouchableOpacity
            onPress={onToggleAlerts}
            className={`${pillClass} pr-2`}
            hitSlop={{ top: 8, bottom: 8 }}
            accessibilityRole="button"
            accessibilityState={{ expanded: alertsExpanded }}
            accessibilityLabel={`${alertCount} active alert${plural}, ${alertsExpanded ? 'show fewer' : 'show all'}`}
            testID="location-header-alerts"
          >
            {pillContent}
          </TouchableOpacity>
        ) : (
          <View
            className={`${pillClass} pr-2.5`}
            accessible
            accessibilityLabel={`${alertCount} active alert${plural}`}
            testID="location-header-alerts"
          >
            {pillContent}
          </View>
        ))}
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

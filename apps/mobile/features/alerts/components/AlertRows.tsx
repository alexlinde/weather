import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Icon } from '../../../shared/ui/Icon';
import { alertColor, alertHref, formatUntil, truncateAlertRows, type PointAlert } from '../alerts.utils';

interface AlertRowsProps {
  /** Alerts at the location, most severe first. */
  alerts: readonly PointAlert[];
  /** Rows shown before "N more" (default 2). */
  max?: number;
  testID?: string;
}

/**
 * Compact alert rows under the header: event · until, colored by hazard; tap
 * opens the alert detail. At most `max` rows, then "N more" (expands in place).
 * Renders nothing without alerts.
 */
export function AlertRows({ alerts, max = 2, testID = 'alert-rows' }: AlertRowsProps) {
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);
  if (alerts.length === 0) return null;
  const { visible, more } = showAll ? { visible: [...alerts], more: 0 } : truncateAlertRows(alerts, max);

  return (
    <View className="mx-4 mb-1 overflow-hidden rounded-lg bg-surface" testID={testID}>
      {visible.map((a, i) => {
        const color = alertColor(a.event, a.severity);
        const until = formatUntil(a);
        return (
          <Pressable
            key={a.id}
            onPress={() => router.push(alertHref(a.id))}
            className={`min-h-[36px] flex-row items-center gap-2 pr-2 ${i > 0 ? 'border-t border-border' : ''}`}
            accessibilityRole="button"
            accessibilityLabel={`${a.event}${until ? `, ${until}` : ''}. Open details`}
            testID={`${testID}-item-${i}`}
          >
            <View style={{ width: 4, alignSelf: 'stretch', backgroundColor: color }} />
            <Icon name="alert" size={16} color={color} />
            <Text className="flex-1 text-label font-semibold text-text-1" numberOfLines={1} testID={`${testID}-item-${i}-event`}>
              {a.event}
              {until ? <Text className="font-normal text-text-2">{` · ${until}`}</Text> : null}
            </Text>
            <Icon name="chevron-right" size={18} role="text-3" />
          </Pressable>
        );
      })}
      {more > 0 && (
        <Pressable
          onPress={() => setShowAll(true)}
          className="min-h-[32px] flex-row items-center border-t border-border pl-3"
          accessibilityRole="button"
          accessibilityLabel={`Show ${more} more alert${more === 1 ? '' : 's'}`}
          testID={`${testID}-more`}
        >
          <Text className="text-label font-medium text-accent">{`${more} more`}</Text>
        </Pressable>
      )}
    </View>
  );
}

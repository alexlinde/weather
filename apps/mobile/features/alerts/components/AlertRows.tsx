import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Icon } from '../../../shared/ui/Icon';
import { alertColor, alertHref, formatUntil, truncateAlertRows, type PointAlert } from '../alerts.utils';

interface AlertRowsProps {
  /** Alerts at the location, most severe first. */
  alerts: readonly PointAlert[];
  /** Rows shown while collapsed (default 2). */
  max?: number;
  /** Show every alert (driven by the header pill, which carries the count). */
  expanded?: boolean;
  testID?: string;
}

/**
 * Compact alert rows under the header (36 pt each): hazard bar and icon,
 * event, right-aligned until-time; tap opens the alert detail. At most `max`
 * rows unless `expanded`; there is no "N more" row (the header pill has the
 * count and toggles the expansion). Renders nothing without alerts.
 */
export function AlertRows({ alerts, max = 2, expanded = false, testID = 'alert-rows' }: AlertRowsProps) {
  const router = useRouter();
  if (alerts.length === 0) return null;
  const visible = expanded ? [...alerts] : truncateAlertRows(alerts, max).visible;

  return (
    <View className="mx-4 overflow-hidden rounded-lg bg-surface" testID={testID}>
      {visible.map((a, i) => {
        const color = alertColor(a.event, a.severity);
        const until = formatUntil(a);
        return (
          <Pressable
            key={a.id}
            onPress={() => router.push(alertHref(a.id))}
            className={`h-9 flex-row items-center gap-2 pr-2 ${i > 0 ? 'border-t border-border' : ''}`}
            accessibilityRole="button"
            accessibilityLabel={`${a.event}${until ? `, ${until}` : ''}. Open details`}
            testID={`${testID}-item-${i}`}
          >
            <View style={{ width: 3, alignSelf: 'stretch', backgroundColor: color }} />
            <Icon name="alert" size={16} color={color} />
            <Text className="flex-1 text-label font-semibold text-text-1" numberOfLines={1} testID={`${testID}-item-${i}-event`}>
              {a.event}
            </Text>
            {until ? (
              <Text className="shrink-0 text-right text-label text-text-2" numberOfLines={1} testID={`${testID}-item-${i}-until`}>
                {until}
              </Text>
            ) : null}
            <Icon name="chevron-right" size={18} role="text-3" />
          </Pressable>
        );
      })}
    </View>
  );
}

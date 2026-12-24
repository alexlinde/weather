import { useRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import { useRouter } from 'expo-router';
import Animated from 'react-native-reanimated';
import { fadeIn, fadeOut, linearLayout, useMotionOK } from '../../../shared/ui/motion';

import { Icon } from '../../../shared/ui/Icon';
import { useTheme } from '../../../shared/theme/theme';
import { alertColor, alertHref, formatUntil, type PointAlert } from '../alerts.utils';

interface AlertRowsProps {
  /** Alerts at the location, most severe first. */
  alerts: readonly PointAlert[];
  /** The user hid the list (header pill, which carries the count): no rows. */
  hidden?: boolean;
  /**
   * Alerts could not be loaded and never have been: with no alerts, one muted
   * "Alerts unavailable" row (tap retries via `onRetry`) instead of nothing.
   */
  unavailable?: boolean;
  onRetry?: () => void;
  testID?: string;
}

/** `rounded-lg`, for the animated card: `Animated.View` ignores `className` on web. rem is 14 pt on native. */
const CARD_RADIUS = Platform.OS === 'web' ? 8 : 7;

/**
 * Compact alert rows under the header (36 pt each): hazard bar and icon,
 * event, right-aligned until-time; tap opens the alert detail. Every alert gets
 * a row unless `hidden` (the header pill has the count and toggles that).
 * Renders nothing without alerts, except one "Alerts unavailable" row when
 * `unavailable` (which can't be hidden).
 */
export function AlertRows({
  alerts,
  hidden = false,
  unavailable = false,
  onRetry,
  testID = 'alert-rows',
}: AlertRowsProps) {
  const router = useRouter();
  const motion = useMotionOK();
  const { colors } = useTheme();
  // Rows fade in only when they come back from hidden, never on a first load.
  const wasHidden = useRef(false);
  if (hidden && alerts.length > 0) wasHidden.current = true;
  if (alerts.length === 0) {
    if (!unavailable) return null;
    return (
      <View className="mx-4 overflow-hidden rounded-lg bg-surface" testID={testID}>
        <Pressable
          onPress={onRetry}
          disabled={!onRetry}
          className="h-9 flex-row items-center gap-2 px-2"
          accessibilityRole="button"
          accessibilityLabel="Alerts unavailable. Tap to retry"
          testID="alerts-unavailable"
        >
          <Icon name="alert-outline" size={16} role="text-3" />
          <DenseText className="flex-1 text-label text-text-2" numberOfLines={1}>
            Alerts unavailable
          </DenseText>
          {onRetry ? <Icon name="refresh" size={16} role="text-3" /> : null}
        </Pressable>
      </View>
    );
  }
  const visible = hidden ? [] : alerts;

  // The card stays mounted while hidden: it collapses (layout transition) as the rows fade.
  return (
    <View className="mx-4">
      <Animated.View
        style={{ overflow: 'hidden', borderRadius: CARD_RADIUS, backgroundColor: colors.surface }}
        layout={linearLayout(motion)}
        testID={testID}
      >
        {visible.map((a, i) => {
          const color = alertColor(a.event, a.severity);
          const until = formatUntil(a);
          return (
            <Animated.View
              key={a.id}
              entering={wasHidden.current ? fadeIn(motion) : undefined}
              exiting={fadeOut(motion)}
            >
              <Pressable
                onPress={() => router.push(alertHref(a.id))}
                className={`h-9 flex-row items-center gap-2 pr-2 ${i > 0 ? 'border-t border-border' : ''}`}
                accessibilityRole="button"
                accessibilityLabel={`${a.event}${until ? `, ${until}` : ''}. Open details`}
                testID={`${testID}-item-${i}`}
              >
                <View style={{ width: 3, alignSelf: 'stretch', backgroundColor: color }} />
                <Icon name="alert" size={16} color={color} />
                <DenseText className="flex-1 text-label font-semibold text-text-1" numberOfLines={1} testID={`${testID}-item-${i}-event`}>
                  {a.event}
                </DenseText>
                {until ? (
                  <DenseText className="shrink-0 text-right text-label text-text-2" numberOfLines={1} testID={`${testID}-item-${i}-until`}>
                    {until}
                  </DenseText>
                ) : null}
                <Icon name="chevron-right" size={18} role="text-3" />
              </Pressable>
            </Animated.View>
          );
        })}
      </Animated.View>
    </View>
  );
}

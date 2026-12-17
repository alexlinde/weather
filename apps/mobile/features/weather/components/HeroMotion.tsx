/**
 * Motion cues for the hero (decoration only: values are already on screen when these start).
 * - `ChangeFlash`: a tint behind a value that a poll changed, fading out over 600 ms (warm = rise, cool = fall,
 *   neutral = other change). Skipped on the first render and whenever `resetKey` changes (location, units, station).
 * - `useStalePulse`: one slow opacity dip each time the observation's age gains a minute, only once it is old.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useTheme, withAlpha } from '../../../shared/theme/theme';
import { EASING, useMotionOK } from '../../../shared/ui/motion';
import { changeDirection, type ChangeDirection, type Staleness } from '../heroMotion.utils';

const FLASH_MS = 600;
const PULSE_HALF_MS = 700;

function flashColor(dir: Exclude<ChangeDirection, null>, colors: ReturnType<typeof useTheme>['colors']): string {
  if (dir === 'up') return withAlpha(colors.warning, 0.3);
  if (dir === 'down') return withAlpha(colors.precip, 0.3);
  return withAlpha(colors['text-3'], 0.22);
}

interface ChangeFlashProps {
  /** The displayed value (compared with the previous render's). */
  value: string | number | null | undefined;
  /** Changing it (location, units, station) resets the comparison without a flash. */
  resetKey: string;
  testID?: string;
}

/** Absolutely positioned tint behind its parent's content; render it as the parent's first child. */
export function ChangeFlash({ value, resetKey, testID }: ChangeFlashProps) {
  const { colors } = useTheme();
  const ok = useMotionOK();
  const prev = useRef<{ key: string; value: ChangeFlashProps['value'] } | null>(null);
  const opacity = useSharedValue(0);
  const color = useSharedValue('transparent');
  // Read at flash time: a scheme switch alone must not flash.
  const colorsRef = useRef(colors);
  colorsRef.current = colors;

  useEffect(() => {
    const last = prev.current;
    prev.current = { key: resetKey, value };
    if (!last || last.key !== resetKey || !ok) return;
    const dir = changeDirection(last.value, value);
    if (!dir) return;
    color.value = flashColor(dir, colorsRef.current);
    opacity.value = 1;
    opacity.value = withTiming(0, { duration: FLASH_MS, easing: EASING });
  }, [value, resetKey, ok, opacity, color]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.value, backgroundColor: color.value }));
  return <Animated.View pointerEvents="none" style={[styles.flash, style]} testID={testID} />;
}

/** Opacity style for the station line: one dip per new age minute while `level` is `old`; steady otherwise. */
export function useStalePulse(level: Staleness, minute: number | null) {
  const ok = useMotionOK();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (level !== 'old' || !ok || minute === null) {
      opacity.value = 1;
      return;
    }
    opacity.value = withSequence(
      withTiming(0.35, { duration: PULSE_HALF_MS, easing: EASING }),
      withTiming(1, { duration: PULSE_HALF_MS, easing: EASING }),
    );
  }, [level, minute, ok, opacity]);
  return useAnimatedStyle(() => ({ opacity: opacity.value }));
}

/** Station-line wrapper carrying the pulse style. */
export function PulseView({ style, children }: { style: ReturnType<typeof useStalePulse>; children: ReactNode }) {
  return <Animated.View style={[styles.shrink, style]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  flash: { position: 'absolute', top: -1, bottom: -1, left: -4, right: 0, borderRadius: 4 },
  shrink: { flexShrink: 1 },
});

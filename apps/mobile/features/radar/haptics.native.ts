/**
 * Light haptic ticks for radar interactions (pin drop, frame step). Native
 * only; `haptics.ts` is the web no-op. Failures (no Taptic Engine, simulator)
 * are ignored.
 */
import * as Haptics from 'expo-haptics';

export function hapticTick(): void {
  Haptics.selectionAsync().catch(() => {});
}

export function hapticPin(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

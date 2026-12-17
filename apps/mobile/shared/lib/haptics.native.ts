/**
 * Haptics (native only; `haptics.ts` is the web no-op). Fire only on a direct user action (scrub, pin, frame step),
 * never on passive updates. Failures (no Taptic Engine, simulator) are ignored.
 */
import * as Haptics from 'expo-haptics';

/** Selection tick: a scrubbed value or a stepped frame changed. */
export function hapticTick(): void {
  Haptics.selectionAsync().catch(() => {});
}

/** Light impact: a pin dropped. */
export function hapticPin(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** Medium impact: a scrub crossed a boundary ("now", midnight). */
export function hapticMark(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}

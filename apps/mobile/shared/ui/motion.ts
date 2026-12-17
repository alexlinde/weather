/**
 * Motion tokens and the Reduce Motion gate.
 *
 * Iron rule: a new value is in the tree on the first frame. Motion only
 * decorates (color, opacity, transform); it never delays data or blocks
 * interaction. With Reduce Motion on, every animation is skipped (instant).
 * Nothing animates in or around the radar map (its own GL context).
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { Easing, FadeIn, FadeOut, LinearTransition, useReducedMotion } from 'react-native-reanimated';

/** Durations (ms): fast for small state changes, base for show / hide, slow for size changes. */
export const DURATION = { fast: 120, base: 180, slow: 240 } as const;

/** The one easing curve (decelerate). */
export const EASING = Easing.out(Easing.cubic);

const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';

function webPrefersReduced(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCE_QUERY).matches;
}

/**
 * True when motion may play: false when the system asks for reduced motion
 * (iOS Reduce Motion, web `prefers-reduced-motion`). Follows changes while
 * mounted (reanimated's `useReducedMotion` only reads the launch value).
 */
export function useMotionOK(): boolean {
  const reducedAtLaunch = useReducedMotion();
  const [reduced, setReduced] = useState<boolean>(() => reducedAtLaunch || webPrefersReduced());

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      const mq = window.matchMedia(REDUCE_QUERY);
      const onChange = () => setReduced(mq.matches);
      onChange();
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((on) => {
        if (alive) setReduced(on);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (on: boolean) => setReduced(on));
    return () => {
      alive = false;
      sub?.remove();
    };
  }, []);

  return !reduced;
}

/** Layout-animation builders for `Animated.View` `entering` / `exiting` / `layout`; undefined (instant) without motion. */
export function fadeIn(ok: boolean, duration: number = DURATION.base) {
  return ok ? FadeIn.duration(duration).easing(EASING) : undefined;
}

export function fadeOut(ok: boolean, duration: number = DURATION.fast) {
  return ok ? FadeOut.duration(duration).easing(EASING) : undefined;
}

/**
 * Native only: on web reanimated's layout transition animates from the last measured rect, and a view
 * measured while its screen was hidden (e.g. the dashboard under the /alert modal) has a 0×0 rect at the
 * top-left, so it "zoomed in" from the corner on return. Web changes size instantly; fades still run.
 */
export function linearLayout(ok: boolean, duration: number = DURATION.base) {
  return ok && Platform.OS !== 'web' ? LinearTransition.duration(duration).easing(EASING) : undefined;
}

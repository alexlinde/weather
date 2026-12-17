/**
 * Minimal stand-in for `react-native-reanimated` under Jest (installed by `jest.setup.ts`). Reanimated 4's own mock
 * imports its web build, which needs a DOM the React Native Jest environment does not have. Covers what the app
 * uses: `Animated.View`, `createAnimatedComponent`, shared values (set at once), `useAnimatedStyle` /
 * `useAnimatedProps` (evaluated on render), `withTiming` / `withSequence` / `withDelay` (jump to the final value),
 * `Easing`, layout-animation builders (no-ops) and `useReducedMotion` (false).
 */
import { forwardRef, useRef, type ComponentType } from 'react';
import { View } from 'react-native';

type Builder = {
  duration: (ms: number) => Builder;
  easing: (e: unknown) => Builder;
  delay: (ms: number) => Builder;
  reduceMotion: (r: unknown) => Builder;
};
function builder(): Builder {
  const b: Builder = { duration: () => b, easing: () => b, delay: () => b, reduceMotion: () => b };
  return b;
}

/** Drops the animation props an RN host component would not understand. */
function createAnimatedComponent<P extends object>(Component: ComponentType<P>) {
  const Wrapped = forwardRef<unknown, P & { entering?: unknown; exiting?: unknown; layout?: unknown; animatedProps?: object }>(
    (props, ref) => {
      const { entering: _e, exiting: _x, layout: _l, animatedProps, ...rest } = props;
      const Any = Component as unknown as ComponentType<Record<string, unknown>>;
      return <Any ref={ref} {...(rest as Record<string, unknown>)} {...(animatedProps ?? {})} />;
    },
  );
  Wrapped.displayName = `Animated(${Component.displayName ?? Component.name ?? 'Component'})`;
  return Wrapped;
}

const AnimatedView = createAnimatedComponent(View);

export function useSharedValue<T>(initial: T): { value: T } {
  return useRef({ value: initial }).current;
}
export const useAnimatedStyle = <T,>(fn: () => T): T => fn();
export const useAnimatedProps = <T,>(fn: () => T): T => fn();
export const useDerivedValue = <T,>(fn: () => T): { value: T } => ({ value: fn() });
export const withTiming = <T,>(to: T): T => to;
export const withDelay = <T,>(_ms: number, to: T): T => to;
export const withSequence = <T,>(...values: T[]): T => values[values.length - 1];
export const cancelAnimation = (): void => {};
export const useReducedMotion = (): boolean => false;
export const runOnJS = <A extends unknown[], R>(fn: (...a: A) => R) => fn;

const ease = (t: number) => t;
export const Easing = {
  linear: ease,
  ease,
  quad: ease,
  cubic: ease,
  in: () => ease,
  out: () => ease,
  inOut: () => ease,
  bezier: () => ease,
};

export const ReduceMotion = { System: 'system', Always: 'always', Never: 'never' } as const;
export const FadeIn = builder();
export const FadeOut = builder();
export const LinearTransition = builder();

const Animated = { View: AnimatedView, createAnimatedComponent };
export { createAnimatedComponent };
export default Animated;

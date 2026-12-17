import { describe, it, expect } from '@jest/globals';
import { Text } from 'react-native';
import Animated from 'react-native-reanimated';
import { render, screen } from '@testing-library/react-native';
import { DURATION, fadeIn, fadeOut, linearLayout, useMotionOK } from './motion';

function Probe() {
  const ok = useMotionOK();
  return (
    <Animated.View entering={fadeIn(ok)} exiting={fadeOut(ok)} layout={linearLayout(ok)} testID="probe">
      <Text testID="probe-ok">{String(ok)}</Text>
    </Animated.View>
  );
}

describe('motion', () => {
  it('keeps durations short', () => {
    expect([DURATION.fast, DURATION.base, DURATION.slow]).toEqual([120, 180, 240]);
  });

  it('returns no layout animation without motion', () => {
    expect(fadeIn(false)).toBeUndefined();
    expect(fadeOut(false)).toBeUndefined();
    expect(linearLayout(false)).toBeUndefined();
    expect(fadeIn(true)).toBeDefined();
  });

  it('renders reanimated views with layout animations under Jest', async () => {
    await render(<Probe />);
    expect(screen.getByTestId('probe')).toBeTruthy();
    expect(await screen.findByTestId('probe-ok')).toBeTruthy();
  });
});

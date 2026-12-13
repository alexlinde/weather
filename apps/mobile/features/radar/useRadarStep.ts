/**
 * Frame stepping shared by the dashboard map and the radar screen: one frame
 * back / forward through the controller's `seek`, with a haptic tick. At a
 * loop end it is a no-op unless the loop is playing (then it pauses on that
 * frame via the seek).
 */
import { hapticTick } from './haptics';
import { stepFrameIndex } from './radarTimeline.utils';
import type { FrameUpdate } from './types';

export function useRadarStep(
  frame: Pick<FrameUpdate, 'index' | 'total'>,
  playing: boolean,
  seek: (index: number) => void,
): (delta: -1 | 1) => void {
  return (delta) => {
    const next = stepFrameIndex(frame.index, delta, frame.total);
    if (next === frame.index && !playing) return;
    seek(next);
    hapticTick();
  };
}

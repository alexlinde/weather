/**
 * Re-render trigger for readout UI: bumps whenever the camera/viewport changes,
 * tile data finishes loading, or the displayed frame changes (so the sampled
 * value and pin position stay current while the animation plays).
 */
import { useEffect, useState } from 'react';

import type { RadarController } from './RadarController';

export function useRadarViewTick(controller: RadarController | null, frameIndex: number): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!controller) return;
    return controller.onViewChange(() => setTick((t) => t + 1));
  }, [controller]);

  // Frame changes re-sample; the value itself is derived in render.
  useEffect(() => {
    setTick((t) => t + 1);
  }, [frameIndex]);

  return tick;
}

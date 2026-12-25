/**
 * Automatic vertical scale of the 3D view: true scale, or `WALL_SCALE` while a
 * slice is open (at true scale one of 60 miles is a sliver). Once the slider is
 * moved the scale is the user's, whatever its value, until the view is reset.
 * It follows the slice in 2D too, so 3D starts at the right scale.
 */
import { useEffect } from 'react';

import { RADAR_VIEW_DEFAULTS, useRadarViewStore } from './radarView.store';

export const WALL_SCALE = 5;

export function useWallScale(sectionOpen: boolean, setAutoScale: (v: number) => void): void {
  const auto = useRadarViewStore((s) => s.autoScale);
  useEffect(() => {
    if (auto) setAutoScale(sectionOpen ? WALL_SCALE : RADAR_VIEW_DEFAULTS.verticalExaggeration);
  }, [auto, sectionOpen, setAutoScale]);
  // Leaving the screen closes the slice: true scale for the dashboard map (this screen's GL is going away).
  useEffect(
    () => () => {
      const v = useRadarViewStore.getState();
      if (v.autoScale) v.setStyle({ verticalExaggeration: RADAR_VIEW_DEFAULTS.verticalExaggeration });
    },
    [],
  );
}

/** The slice of the vertical slice line for the frame being shown. */
import { useEffect, useMemo, useState } from 'react';

import { SectionLoader, type SectionView } from './radarSection.api';
import { useRadarSectionStore } from './radarSection.store';
import type { TimestampEntry } from './types';

export interface RadarSection {
  /** What the panel draws; null while the slice is closed. */
  view: SectionView | null;
  /** The loaded slice of one frame, for a shared picture (`SectionLoader.exact`). */
  exact: (timestamp: string) => SectionView | null;
}

export function useRadarSection(
  apiBase: string,
  frames: readonly TimestampEntry[],
  index: number,
): RadarSection {
  const line = useRadarSectionStore((s) => s.line);
  const dragging = useRadarSectionStore((s) => s.dragging);
  const [, redraw] = useState(0);
  const loader = useMemo(() => new SectionLoader(apiBase, () => redraw((n) => n + 1)), [apiBase]);
  useEffect(() => () => loader.dispose(), [loader]);
  useEffect(() => {
    loader.update(line ? { line, dragging, frames, index } : null);
    redraw((n) => n + 1);
  }, [loader, line, dragging, frames, index]);
  return { view: line ? loader.view() : null, exact: (timestamp) => loader.exact(timestamp) };
}

/** The slice to draw for the frame being shown; null while the slice is closed. */
import { useEffect, useMemo, useState } from 'react';

import { SectionLoader, type SectionView } from './radarSection.api';
import { useRadarSectionStore } from './radarSection.store';
import type { TimestampEntry } from './types';

export function useRadarSection(
  apiBase: string,
  frames: readonly TimestampEntry[],
  index: number,
): SectionView | null {
  const line = useRadarSectionStore((s) => s.line);
  const dragging = useRadarSectionStore((s) => s.dragging);
  const [, redraw] = useState(0);
  const loader = useMemo(() => new SectionLoader(apiBase, () => redraw((n) => n + 1)), [apiBase]);
  useEffect(() => () => loader.dispose(), [loader]);
  useEffect(() => {
    loader.update(line ? { line, dragging, frames, index } : null);
    redraw((n) => n + 1);
  }, [loader, line, dragging, frames, index]);
  return line ? loader.view() : null;
}

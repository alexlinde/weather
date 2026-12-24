/**
 * Context between a shareable dashboard module (`ShareableModule`) and what is
 * inside it: `SectionHeader` shows the share button when it exists, and content
 * that a plain view capture cannot handle (the GL map) registers a source.
 */
import { createContext, useContext, useEffect, useRef } from 'react';

import type { CaptionWhen } from './shareCaption.utils';

/** What a module's content adds to its image, for the time of one capture. */
export interface CaptureHold {
  /** The instant the image shows (default: the module's own `when`, else now). */
  when?: CaptionWhen;
  /** Attribution line of the image (map data). */
  credit?: string;
  /** Undo the preparation. Always called, also after a failure. */
  release: () => void;
}

export type CaptureSource = () => Promise<CaptureHold>;

export interface ShareModule {
  /** Module name as in its title ("Hourly forecast"). */
  title: string;
  /** The live view is being captured: capture-hidden controls are invisible. */
  capturing: boolean;
  share: () => void;
  setSource: (source: CaptureSource | null) => void;
}

export const ShareModuleContext = createContext<ShareModule | null>(null);

/** The enclosing shareable module, or null (always on web): then no share button is shown. */
export function useShareModule(): ShareModule | null {
  return useContext(ShareModuleContext);
}

/**
 * Prepare content for a capture of the enclosing module (the radar map puts a
 * still of its current frame over the GL surface). No-op outside one.
 */
export function useCaptureSource(source: CaptureSource): void {
  const setSource = useShareModule()?.setSource;
  const latest = useRef(source);
  latest.current = source;
  useEffect(() => {
    if (!setSource) return;
    setSource(() => latest.current());
    return () => setSource(null);
  }, [setSource]);
}

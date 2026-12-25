/**
 * Context between a shareable module (`ShareableModule`) and what is
 * inside it: `SectionHeader` shows the share button when it exists, and content
 * that a plain view capture cannot handle (the GL map) registers a source.
 */
import { createContext, useContext, useEffect, useRef, type ComponentRef, type ReactNode, type RefObject } from 'react';
import type { View } from 'react-native';

import type { CaptionWhen } from './shareCaption.utils';

/** A mounted `View`. */
export type ViewHandle = ComponentRef<typeof View>;

/** Fixed-height content above or below the picture (the radar screen's layer name and color legend, its vertical slice). */
export interface CaptureStrip {
  height: number;
  /** `onReady`: call it once the content is final (it may measure itself first); the image waits for it. */
  render: (onReady: () => void) => ReactNode;
}

/** What a module's content adds to its image, for the time of one capture. */
export interface CaptureHold {
  /** Replaces the module's place (the map shows somewhere else). */
  place?: string;
  /** The instant the image shows (default: the module's own `when`, else now). */
  when?: CaptionWhen;
  /** Attribution line of the image (map data). */
  credit?: string;
  header?: CaptureStrip;
  /** Between the picture and the caption. */
  footer?: CaptureStrip;
  /** The strips and the caption cover the picture's top and bottom, so the image is as large as the view. */
  cover?: boolean;
  /** Drawn over the picture, in the image only. */
  overlay?: ReactNode;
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
  /** The last share failed (shown for a moment, see `ShareNotice`). */
  failed: boolean;
  /** Attach to a view inside the module to picture only that view (default: the whole module). */
  area: RefObject<ViewHandle | null>;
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

/** Ref for the one view inside the enclosing module that its image shows; undefined outside one. */
export function useCaptureArea(): RefObject<ViewHandle | null> | undefined {
  return useShareModule()?.area;
}

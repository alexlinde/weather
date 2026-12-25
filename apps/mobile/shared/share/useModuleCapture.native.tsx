/**
 * Native capture (`react-native-view-shot`): first the live module (its
 * capture-hidden controls are scaled away meanwhile), then an off-screen card
 * with that picture and the caption, so the caption never touches the screen.
 */
import { useCallback, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { captureRef, releaseCapture } from 'react-native-view-shot';

import { nextFrames } from './nextFrames';
import { ShareCard, type ShareCardProps } from './ShareCard';
import type { Caption } from './shareCaption.utils';
import type { CaptureStrip, ViewHandle } from './shareContext';

export interface CaptureRequest {
  root: RefObject<ViewHandle | null>;
  caption: Caption;
  fileName: string;
  header?: CaptureStrip;
  footer?: CaptureStrip;
  cover?: boolean;
  overlay?: ReactNode;
  /** The live view has been read: controls may show again. */
  onCaptured: () => void;
}

export interface ModuleCapture {
  /** Resolves with the image's file URI. */
  capture: (request: CaptureRequest) => Promise<string>;
  /** The off-screen card while it is needed. */
  host: ReactNode;
}

const SHARE_DIR = `${FileSystem.cacheDirectory ?? ''}share/`;
const PNG = { format: 'png', result: 'tmpfile' } as const;

const fileUri = (path: string) => (path.startsWith('file://') ? path : `file://${path}`);

function sizeOf(view: ViewHandle): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => view.measure((_x, _y, width, height) => resolve({ width, height })));
}

/**
 * Give the capture its file name. The folder is emptied first: at most one
 * shared image is kept (an activity may still read it after the sheet closes).
 * A copy, because the temp folder is read-only for expo-file-system.
 */
async function saveToShareDir(path: string, fileName: string): Promise<string> {
  await FileSystem.deleteAsync(SHARE_DIR, { idempotent: true });
  await FileSystem.makeDirectoryAsync(SHARE_DIR, { intermediates: true });
  const to = `${SHARE_DIR}${fileName}`;
  try {
    await FileSystem.copyAsync({ from: fileUri(path), to });
  } finally {
    releaseCapture(path);
  }
  return to;
}

export function useModuleCapture(): ModuleCapture {
  const [card, setCard] = useState<ShareCardProps | null>(null);
  const cardRef = useRef<ViewHandle>(null);

  const capture = useCallback(async ({ root, caption, fileName, header, footer, cover, overlay, onCaptured }: CaptureRequest): Promise<string> => {
    await nextFrames(2); // the hidden controls are committed
    if (!root.current) throw new Error('module is not mounted');
    const size = await sizeOf(root.current);
    const shot = await captureRef(root, PNG);
    onCaptured();
    try {
      await new Promise<void>((resolve, reject) => {
        setCard({
          ...size,
          uri: fileUri(shot),
          caption,
          header,
          footer,
          cover,
          overlay,
          onReady: resolve,
          onError: () => reject(new Error('captured image did not load')),
        });
      });
      await nextFrames(2);
      return await saveToShareDir(await captureRef(cardRef, PNG), fileName);
    } finally {
      setCard(null);
      releaseCapture(shot);
    }
  }, []);

  return { capture, host: card ? <ShareCard ref={cardRef} {...card} /> : null };
}

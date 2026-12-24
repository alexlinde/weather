/**
 * A dashboard module that can be shared as an image. Owns the captured view and
 * the share flow; `SectionHeader` (or the hero) shows the button through the
 * context. Children keep their place in the tree in every state: the radar map
 * inside must never remount (GL context).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Share, Text, View } from 'react-native';

import { reportShareError } from './reportShareError';
import { useShareStore } from './share.store';
import { buildCaption, shareFileName } from './shareCaption.utils';
import { ShareModuleContext, type CaptureHold, type CaptureSource } from './shareContext';
import type { ShareableModuleProps } from './shareableModuleTypes';
import { useModuleCapture, type ViewHandle } from './useModuleCapture.native';

/** React Native's `Share` takes files on iOS only; elsewhere there is no button. */
const canShareFiles = () => Platform.OS === 'ios';

const CAPTURE_TIMEOUT_MS = 15_000;
const NOTICE_MS = 4000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('capture timed out')), CAPTURE_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Run the content's capture source; one that finishes after the timeout is released at once. */
async function prepare(source: CaptureSource | null): Promise<CaptureHold | null> {
  if (!source) return null;
  const pending = source();
  try {
    return await withTimeout(pending);
  } catch (err) {
    pending.then((late) => late.release(), () => undefined);
    throw err;
  }
}

export function ShareableModule({ title, place, offsetMin, when, children, testID }: ShareableModuleProps) {
  const root = useRef<ViewHandle>(null);
  const source = useRef<CaptureSource | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [failed, setFailed] = useState(false);
  const { capture, host } = useModuleCapture();
  const info = useRef({ title, place, offsetMin, when });
  info.current = { title, place, offsetMin, when };

  useEffect(() => {
    if (!failed) return;
    const id = setTimeout(() => setFailed(false), NOTICE_MS);
    return () => clearTimeout(id);
  }, [failed]);

  const share = useCallback(async () => {
    const m = info.current;
    if (!useShareStore.getState().begin(m.title)) return;
    const startedAt = Date.now();
    let hold: CaptureHold | null = null;
    const release = () => {
      hold?.release();
      hold = null;
      setCapturing(false);
    };
    setFailed(false);
    setCapturing(true);
    try {
      hold = await prepare(source.current);
      const url = await withTimeout(
        capture({
          root,
          caption: buildCaption(m.place, hold?.when ?? m.when ?? { ms: startedAt }, m.offsetMin, hold?.credit),
          fileName: shareFileName(m.title),
          onCaptured: release,
        }),
      );
      await Share.share({ url }); // dismissing the sheet resolves too
    } catch (err) {
      reportShareError(m.title, err);
      setFailed(true);
    } finally {
      release();
      useShareStore.getState().end();
    }
  }, [capture]);

  const setSource = useCallback((s: CaptureSource | null) => {
    source.current = s;
  }, []);
  const context = useMemo(
    () => (canShareFiles() ? { title, capturing, share: () => void share(), setSource } : null),
    [title, capturing, share, setSource],
  );

  return (
    <ShareModuleContext.Provider value={context}>
      <View testID={testID}>
        {/* The page color: rounded corners would otherwise blend with nothing in the picture. */}
        <View ref={root} collapsable={false} className="bg-bg">
          {children}
        </View>
        {failed ? (
          <View
            className="absolute right-[42px] top-0 rounded-full border border-border bg-surface-2 px-3 py-1"
            accessibilityLiveRegion="polite"
            testID="share-notice"
          >
            <Text className="text-label text-text-1" maxFontSizeMultiplier={1.2}>
              Couldn’t create the image
            </Text>
          </View>
        ) : null}
        {host}
      </View>
    </ShareModuleContext.Provider>
  );
}

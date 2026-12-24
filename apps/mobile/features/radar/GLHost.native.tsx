/**
 * Native GL host (iOS/Android): an expo-gl GLView whose context drives an
 * expo-three renderer. Native uses this; web uses GLHost.tsx (a WebGL2 canvas).
 */
import * as Sentry from '@sentry/react-native';
import { useRef, useState } from 'react';
import { AppState, Image, PixelRatio, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - expo-three ships loose types
import { Renderer } from 'expo-three';
import type * as THREE from 'three';

import type { GLHostProps } from './glHostTypes';
import { quietPixelStorei } from './glPixelStorei';
import { snapshotFrame } from './glSnapshot.native';

/** A picture of the current frame, shown over the GL view while the map is captured. */
interface StillFrame {
  uri: string;
  onLoad: () => void;
  onError: () => void;
}

export function GLHost({ onCreated, onResize, style }: GLHostProps) {
  // expo-gl resizes the drawing buffer on layout (GLView.layoutSubviews); the renderer and camera must
  // follow, or a resized view (the dashboard map going compact) draws the old viewport into the new buffer.
  const size = useRef<{ width: number; height: number } | null>(null);
  const created = useRef(false);
  const [still, setStill] = useState<StillFrame | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const prev = size.current;
    size.current = { width, height };
    if (!created.current || (prev && prev.width === width && prev.height === height)) return;
    onResize?.(width, height, PixelRatio.get());
  };
  // Masked in Sentry error replays: the map is centred on the user's location.
  return (
    <Sentry.Mask style={style}>
    <GLView
      style={{ flex: 1 }}
      onLayout={onLayout}
      onContextCreate={(gl: ExpoWebGLRenderingContext) => {
        const pixelRatio = PixelRatio.get();
        const bufW = gl.drawingBufferWidth;
        const bufH = gl.drawingBufferHeight;
        const width = bufW / pixelRatio;
        const height = bufH / pixelRatio;

        quietPixelStorei(gl);
        const renderer = new Renderer({ gl, alpha: true }) as unknown as THREE.WebGLRenderer;
        renderer.setSize(bufW, bufH, false);

        created.current = true;
        onCreated({
          renderer,
          width,
          height,
          pixelRatio,
          endFrame: () => gl.endFrameEXP(),
          // expo-gl runs nothing while the app is inactive: waiting then would block until it is back.
          sync: () => {
            if (AppState.currentState === 'active') gl.flushEXP();
          },
          freeze: async (render) => {
            const shot = await snapshotFrame(gl, renderer, render);
            const unfreeze = () => {
              setStill(null);
              shot.dispose();
            };
            try {
              await new Promise<void>((resolve, reject) => {
                setStill({ uri: shot.uri, onLoad: resolve, onError: () => reject(new Error('map still did not load')) });
              });
            } catch (err) {
              unfreeze();
              throw err;
            }
            return unfreeze;
          },
        });
        // A layout that landed before the context: apply it now.
        const s = size.current;
        if (s && (Math.abs(s.width - width) > 0.5 || Math.abs(s.height - height) > 0.5)) {
          onResize?.(s.width, s.height, pixelRatio);
        }
      }}
    />
    {still ? (
      <Image
        source={{ uri: still.uri }}
        style={StyleSheet.absoluteFill}
        fadeDuration={0}
        onLoad={still.onLoad}
        onError={still.onError}
        testID="radar-still"
      />
    ) : null}
    </Sentry.Mask>
  );
}

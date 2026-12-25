/**
 * Radar map touch handling: ONE RNGH `Gesture.Manual()` feeds the raw touch
 * stream (tracked by id) to `RadarGestureController`, which turns it into
 * camera updates, pin taps and zoom taps. See RadarGestureController.ts for
 * the model (re-basing on every touch-set change, rotation lock, tilt class,
 * page mode). There are no simultaneous Pan / Pinch / Rotation recognizers any
 * more: they tracked fingers separately, re-based differently when a finger
 * lifted, and moved the camera independently (the iOS "fighting" and jumps).
 *
 * Camera steps are coalesced: touch moves only record positions; the
 * controller's render loop runs one flush per frame (`requestGestureFlush`).
 * No React state is touched per touch event (`onInteraction` fires once per
 * lock transition).
 *
 * Web extras live in the GL host: wheel / ctrl+wheel zoom, and (radar screen)
 * right-button drag rotates (3D / volume only) and tilts — `onRightDrag` here.
 * RNGH ignores non-left mouse buttons for the manual gesture.
 *
 * Handlers run on the JS thread (`runOnJS(true)`) so they can call straight
 * into the controller's camera math.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import {
  Gesture,
  type GestureTouchEvent,
  type LegacyGestureStateManager as GestureStateManagerType,
} from 'react-native-gesture-handler';

import type { RadarController } from './RadarController';
import type { RadarReadoutStore } from './radarReadout.store';
import { hapticPin } from '../../shared/lib/haptics';
import { RadarGestureController, type GestureSink, type TouchPoint } from './RadarGestureController';
import { createSectionHandles } from './radarSectionHandles';
import { bearingAfterRotation, pitchAfterDrag } from './radarOrientation.utils';
import type { ViewMode } from './types';

export { PIN_LONG_PRESS_MS } from './RadarGestureController';

/** Web right-drag: degrees of bearing per px of horizontal movement. */
const RIGHT_DRAG_BEARING_PER_PX = 0.4;

export type RadarGestureMode = 'map' | 'page';

/** Fingers needed before a native page-mode map moves (one finger scrolls the page). */
export function panPointers(mode: RadarGestureMode, os: string = Platform.OS): number {
  return mode === 'page' && os !== 'web' ? 2 : 1;
}

/** Whether map gestures lock the page scroll (native page mode only). */
export function scrollLockApplies(mode: RadarGestureMode, os: string = Platform.OS): boolean {
  return mode === 'page' && os !== 'web';
}

/** Rotation (two-finger twist, web right-drag) only in 3D / volume; 2D radar stays north-up. */
export function rotationAllowed(viewMode: ViewMode): boolean {
  return viewMode !== 'composite';
}

function points(touches: readonly { id: number; x: number; y: number }[] | undefined): TouchPoint[] {
  if (!touches) return [];
  const out: TouchPoint[] = [];
  for (const t of touches) out.push({ id: t.id, x: t.x, y: t.y });
  return out;
}

function now(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

export function useRadarGestures(
  controller: RadarController | null,
  readout: RadarReadoutStore,
  opts: { mode?: RadarGestureMode; onInteraction?: (active: boolean) => void } = {},
) {
  const mode = opts.mode ?? 'map';
  const onInteractionRef = useRef(opts.onInteraction);
  onInteractionRef.current = opts.onInteraction;

  const built = useMemo(() => {
    let manager: GestureStateManagerType | null = null;
    const lockable = scrollLockApplies(mode);
    const sink: GestureSink = {
      applyCamera: (step) => controller?.applyGesture(step),
      zoomAt: (x, y, dz) => controller?.zoomAround(x, y, dz),
      placePin: (x, y, drop) => {
        if (!controller) return;
        const ll = controller.screenToLngLat(x, y);
        if (!ll) return;
        readout.getState().setPin(ll);
        if (drop) hapticPin();
      },
      viewMode: () => controller?.engine.viewMode ?? 'composite',
      setInteraction: (active) => {
        if (lockable) onInteractionRef.current?.(active);
      },
      claim: () => {
        try {
          manager?.activate();
        } catch {
          // gesture already finished
        }
      },
      finish: (claimed) => {
        const m = manager;
        manager = null;
        try {
          if (claimed) m?.end();
          else m?.fail();
        } catch {
          // gesture already finished
        }
      },
      requestFlush: () => {
        if (controller) controller.requestGestureFlush(flush);
        else flush();
      },
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
    // The slice line is drawn (and dragged) on the radar screen only.
    const handles =
      mode === 'map' && controller
        ? createSectionHandles({
            project: (lng, lat) => controller.camera.project(lng, lat),
            unproject: (x, y) => controller.screenToLngLat(x, y),
          })
        : undefined;
    const gc = new RadarGestureController(sink, { mode, os: Platform.OS, handles });
    const flush = () => gc.flush();

    const gesture = Gesture.Manual()
      .onTouchesDown((e: GestureTouchEvent, m: GestureStateManagerType) => {
        manager = m;
        gc.down(points(e.allTouches), now());
      })
      .onTouchesMove((e: GestureTouchEvent, m: GestureStateManagerType) => {
        manager = m;
        gc.move(points(e.allTouches), now());
      })
      .onTouchesUp((e: GestureTouchEvent, m: GestureStateManagerType) => {
        manager = m;
        gc.up(
          (e.changedTouches ?? []).map((t) => t.id),
          points(e.allTouches),
          now(),
        );
      })
      .onTouchesCancelled((_e: GestureTouchEvent, m: GestureStateManagerType) => {
        manager = m;
        gc.cancel();
      })
      .onFinalize(() => {
        // Fail-safe: RNGH ended / cancelled the gesture while we still tracked touches.
        if (gc.touchCount > 0 || gc.interacting) {
          manager = null;
          gc.cancel();
        }
      })
      .runOnJS(true);

    // Web, radar screen: right-button drag rotates (x, 3D / volume only) and tilts (y, 3D / volume only).
    const onRightDrag =
      mode === 'map'
        ? (dx: number, dy: number) => {
            if (!controller) return;
            const cam = controller.camera;
            const vm = controller.engine.viewMode;
            controller.setOrientation({
              bearing: rotationAllowed(vm)
                ? bearingAfterRotation(cam.bearing, (-dx * RIGHT_DRAG_BEARING_PER_PX * Math.PI) / 180)
                : cam.bearing,
              pitch: pitchAfterDrag(cam.pitch, dy, vm),
            });
          }
        : undefined;

    return { gesture, onRightDrag, gc };
  }, [controller, readout, mode]);

  // Never leave the page locked behind an unmounted or rebuilt map.
  useEffect(() => () => built.gc.reset(), [built]);

  return built;
}

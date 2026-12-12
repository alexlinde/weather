/**
 * Touch gestures → camera transforms, replacing MapLibre's built-in handlers.
 * One finger pans and pinch zooms about the focal point.
 *
 * Radar screen (`map` mode) only: two-finger rotate turns the bearing (every
 * view mode); a mostly vertical two-finger drag tilts (pitch, 3D / volume only —
 * composite stays flat); double-tap zooms in, a two-finger tap zooms out; on
 * web a right-button drag rotates (x) and tilts (y). A two-finger gesture is
 * classified once it moves (`classifyTwoFinger`): a tilt suppresses zoom and
 * rotation until the fingers lift. The dashboard map (`page` mode) keeps
 * pan / pinch / tap / long-press only.
 *
 * Readout gestures: a tap drops/moves the pin; a long-press then drag moves it.
 * Composition: `Race(pinDrag, Simultaneous(pan, pinch), tap)`. The first gesture to
 * activate wins and cancels the others:
 *  - holding still ~350 ms activates pinDrag (pan/tap cancelled),
 *  - moving earlier fails pinDrag and the pan activates (tap never fires),
 *  - a quick touch with no movement activates only the tap on release.
 * (`Exclusive` was tried first: on web the tap never fired because it waited on
 * the pan, which does not fail on a stationary press.)
 *
 * Modes:
 *  - `map` (radar screen): one finger pans, as above.
 *  - `page` (dashboard map inside a scroll view): a one-finger vertical swipe
 *    must scroll the page, so on native the pan needs two fingers (pinch
 *    zooms; tap and long-press-drag still work with one). On web the pan stays
 *    one-pointer (mouse drag) and the surface uses `touch-action: pan-y`, so a
 *    vertical touch swipe scrolls the page while a horizontal drag pans.
 *    `onInteraction(true/false)` brackets every active map gesture so the
 *    parent can lock its scroll view meanwhile.
 *
 * Two-finger gestures never drop the pin (`TouchSequence`): the tap and the
 * long-press drag act only when no second pointer touched during the sequence.
 * On iOS both could otherwise fire at the end of / during a twist or pinch:
 * the tap and long-press recognizers track the centroid of all touches, which
 * a twist keeps still, and RNGH's `activateAfterLongPress` forces the pan
 * ACTIVE after the delay whatever `maxPointers` says.
 *
 * Rotation lock: `RotationLock` (radarOrientation.utils.ts) decides when a
 * twist turns the map; a pinch that zooms latches it to a high threshold.
 *
 * Handlers run on the JS thread (`runOnJS(true)`) so they can call straight into
 * the controller's camera math.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { Gesture, MouseButton, type GestureTouchEvent } from 'react-native-gesture-handler';

import type { RadarController } from './RadarController';
import type { RadarReadoutStore } from './radarReadout.store';
import { hapticPin } from './haptics';
import {
  bearingAfterRotation,
  classifyTwoFinger,
  pitchAfterDrag,
  RotationLock,
} from './radarOrientation.utils';
import { TouchSequence } from './touchSequence';
import type { ViewMode } from './types';

/** Web right-drag: degrees of bearing per px of horizontal movement. */
const RIGHT_DRAG_BEARING_PER_PX = 0.4;

export const PIN_LONG_PRESS_MS = 350;
/**
 * Two-finger updates are applied only while two fingers are down. When one lifts, iOS recomputes the
 * pinch scale / rotation from the remaining finger, so the last updates jump (the map "snapped" after a
 * pinch); a finger coming back re-bases instead of jumping. A single update larger than these is a
 * re-base artifact, never a real gesture step, and is dropped (rotation: `MAX_ROTATION_STEP_RAD` in
 * radarOrientation.utils.ts).
 */
export const MAX_ZOOM_STEP_LOG2 = 1;
/** Largest believable two-finger vertical move between tilt updates (px). */
export const MAX_TILT_STEP_PX = 80;

export type RadarGestureMode = 'map' | 'page';

/** Pointers needed to pan: two on a native page (one finger scrolls the page). */
export function panPointers(mode: RadarGestureMode, os: string = Platform.OS): number {
  return mode === 'page' && os !== 'web' ? 2 : 1;
}

/** Distance between the first two touches (px), or 0 with fewer than two. */
export function touchSpan(touches: readonly { x: number; y: number }[]): number {
  if (touches.length < 2) return 0;
  return Math.hypot(touches[1].x - touches[0].x, touches[1].y - touches[0].y);
}

/** Whether map gestures lock the page scroll (native page mode only). */
export function scrollLockApplies(mode: RadarGestureMode, os: string = Platform.OS): boolean {
  return mode === 'page' && os !== 'web';
}

export function useRadarGestures(
  controller: RadarController | null,
  readout: RadarReadoutStore,
  opts: { mode?: RadarGestureMode; onInteraction?: (active: boolean) => void } = {},
) {
  const mode = opts.mode ?? 'map';
  const state = useRef({
    lastX: 0,
    lastY: 0,
    lastScale: 1,
    rotationLock: new RotationLock(),
    /** Fewer than two fingers since the two-finger gesture began: ignore pinch / rotate updates. */
    twoSuspended: false,
    /** A finger came back: the next pinch / rotate update only re-bases. */
    pinchRebase: false,
    rotateRebase: false,
    /** The pan's finger count changed: the next pan update only re-bases. */
    panRebase: false,
    /** Last pinch focal point (null until the pinch's first update). */
    focalX: null as number | null,
    focalY: null as number | null,
    seq: new TouchSequence(),
    lastTiltY: 0,
    twoScale: 1,
    twoRotation: 0,
    twoMode: null as 'tilt' | 'zoomRotate' | null,
    active: 0,
    release: () => {},
  });
  const onInteractionRef = useRef(opts.onInteraction);
  onInteractionRef.current = opts.onInteraction;

  // Never leave the page locked behind an unmounted or rebuilt map.
  useEffect(() => () => state.current.release(), [controller, readout, mode]);

  return useMemo(() => {
    const s = state.current;
    // The page scroll lock only matters on native, where a two-finger map pan
    // would also scroll the page. On web a mouse drag never scrolls the page
    // and touch uses `touch-action: pan-y`, so nothing is locked there.
    let panTracking = false;
    let pinchTracking = false;
    let dragTracking = false;
    const lockable = scrollLockApplies(mode);
    const begin = () => {
      if (!lockable) return;
      s.active += 1;
      if (s.active === 1) onInteractionRef.current?.(true);
    };
    const end = () => {
      if (s.active === 0) return;
      s.active -= 1;
      if (s.active === 0) onInteractionRef.current?.(false);
    };
    // Fail-safe: whatever the gesture callbacks did, the lock is released once
    // no finger is left on the map (onFinalize is not reliably delivered).
    const release = () => {
      s.twoMode = null;
      panTracking = false;
      pinchTracking = false;
      dragTracking = false;
      if (s.active === 0) return;
      s.active = 0;
      onInteractionRef.current?.(false);
    };
    s.release = release;
    const onTouchesUp = (e: { numberOfTouches: number; changedTouches: unknown[] }) => {
      if (e.numberOfTouches - e.changedTouches.length < 2) s.twoSuspended = true;
      if (e.numberOfTouches <= e.changedTouches.length) release();
    };
    // Every gesture sees the same touches: any of them can record the sequence.
    const onTouchesDown = (e: GestureTouchEvent) => {
      // First pointer(s) of a new sequence: forget the previous gesture.
      if (e.numberOfTouches <= e.changedTouches.length) {
        s.rotationLock.reset();
        s.twoSuspended = false;
      } else if (s.twoSuspended && e.numberOfTouches >= 2) {
        // A second finger came back mid-gesture: resume, re-basing scale and rotation.
        s.twoSuspended = false;
        s.pinchRebase = true;
        s.rotateRebase = true;
      }
      s.seq.down(e.numberOfTouches, e.changedTouches.length);
    };
    const pointers = panPointers(mode);

    const placePin = (x: number, y: number, drop = false) => {
      if (!controller) return;
      const ll = controller.screenToLngLat(x, y);
      if (!ll) return;
      readout.getState().setPin(ll);
      if (drop) hapticPin();
    };
    const orient = mode === 'map';

    const pan = Gesture.Pan()
      .minPointers(pointers)
      .maxPointers(pointers)
      .onBegin((e) => {
        s.lastX = e.x;
        s.lastY = e.y;
      })
      .onStart((e) => {
        s.lastX = e.x;
        s.lastY = e.y;
        panTracking = true;
        begin();
      })
      .onUpdate((e) => {
        if (!controller) return;
        // iOS keeps a pan that began with one finger running when a second lands, tracking the two-finger
        // centroid: it then fought the pinch, and jumped when a finger lifted. Move only with the pan's own
        // finger count; re-base (no move) when it returns to that count.
        if (!panStepAllowed(e.numberOfPointers, pointers)) {
          s.panRebase = true;
          return;
        }
        if (s.panRebase) {
          s.panRebase = false;
          s.lastX = e.x;
          s.lastY = e.y;
          return;
        }
        controller.panBy(s.lastX, s.lastY, e.x, e.y);
        s.lastX = e.x;
        s.lastY = e.y;
      })
      .onFinalize(() => {
        if (panTracking) end();
        panTracking = false;
      })
      .onTouchesDown(onTouchesDown)
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    const pinch = Gesture.Pinch()
      .onBegin(() => {
        s.lastScale = 1;
        s.twoScale = 1;
        s.twoRotation = 0;
        s.twoMode = null;
        s.rotationLock.reset();
        s.twoSuspended = false;
        s.pinchRebase = false;
        s.rotateRebase = false;
        s.focalX = null;
        s.focalY = null;
      })
      .onStart(() => {
        pinchTracking = true;
        s.seq.markMulti();
        begin();
      })
      .onFinalize(() => {
        if (pinchTracking) end();
        pinchTracking = false;
      })
      .onUpdate((e) => {
        if (!controller || e.scale <= 0) return;
        if (!twoFingerStepAllowed(s.twoSuspended, e.numberOfPointers)) return;
        if (s.pinchRebase || s.focalX === null || Math.abs(Math.log2(e.scale / s.lastScale)) > MAX_ZOOM_STEP_LOG2) {
          s.pinchRebase = false;
          s.lastScale = e.scale;
          s.focalX = e.focalX;
          s.focalY = e.focalY;
          return;
        }
        const fx0 = s.focalX;
        const fy0 = s.focalY ?? e.focalY;
        s.focalX = e.focalX;
        s.focalY = e.focalY;
        s.twoScale = e.scale;
        s.rotationLock.noteScale(e.scale);
        if (orient && s.twoMode === 'tilt') {
          s.lastScale = e.scale;
          return;
        }
        // Radar screen: the pinch also pans with its focal point (the one-finger pan is idle with two fingers
        // down). The dashboard map's two-finger pan already does this, so only in map mode.
        if (orient) controller.panBy(fx0, fy0, e.focalX, e.focalY);
        const dZoom = Math.log2(e.scale / s.lastScale);
        if (dZoom !== 0) s.seq.markMoved();
        controller.zoomAround(e.focalX, e.focalY, dZoom);
        s.lastScale = e.scale;
      })
      .onTouchesDown(onTouchesDown)
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    const tap = Gesture.Tap()
      .maxDuration(300)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (success && s.seq.singleTapAllowed(e.numberOfPointers)) placePin(e.x, e.y, true);
      })
      .onTouchesDown(onTouchesDown)
      .runOnJS(true);

    // Pan that only activates after a long press (fails if the finger moves first).
    // One finger only: a second pointer fails it, and a forced activation
    // during a two-finger gesture (see the header) is ignored.
    let dragAllowed = false;
    const pinDrag = Gesture.Pan()
      .maxPointers(1)
      .activateAfterLongPress(PIN_LONG_PRESS_MS)
      .onTouchesDown((e, manager) => {
        onTouchesDown(e);
        if (e.numberOfTouches > 1) {
          dragAllowed = false;
          manager.fail();
        }
      })
      .onStart((e) => {
        dragAllowed = s.seq.singleTapAllowed(e.numberOfPointers);
        if (!dragAllowed) return;
        dragTracking = true;
        begin();
        placePin(e.x, e.y, true);
      })
      .onUpdate((e) => {
        if (dragAllowed && s.seq.singleTapAllowed(e.numberOfPointers)) placePin(e.x, e.y);
      })
      .onFinalize(() => {
        if (dragTracking) end();
        dragTracking = false;
        dragAllowed = false;
      })
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    if (!orient) return Gesture.Race(pinDrag, Gesture.Simultaneous(pan, pinch), tap);

    const noteSpan = (e: GestureTouchEvent) => {
      const span = touchSpan(e.allTouches);
      if (span > 0) s.rotationLock.noteSpan(span);
    };
    const rotation = Gesture.Rotation()
      .onStart(() => s.seq.markMulti())
      .onUpdate((e) => {
        if (!controller) return;
        // 2D (composite) stays north-up: rotation is for looking around a storm in 3D / volume.
        if (!rotationAllowed(controller.engine.viewMode)) return;
        if (!twoFingerStepAllowed(s.twoSuspended, e.numberOfPointers)) return;
        if (s.rotateRebase) {
          s.rotateRebase = false;
          s.rotationLock.rebase(e.rotation);
          return;
        }
        s.twoRotation = e.rotation;
        if (s.twoMode === 'tilt') return;
        // Rotation lock: no turning until the twist passes the threshold; then follow from there (no jump).
        const d = s.rotationLock.update(e.rotation);
        if (d === 0) return;
        s.seq.markMoved();
        controller.setOrientation({ bearing: bearingAfterRotation(controller.camera.bearing, d) });
      })
      .onTouchesDown((e) => {
        onTouchesDown(e);
        noteSpan(e);
      })
      .onTouchesMove(noteSpan)
      .runOnJS(true);

    const tilt = Gesture.Pan()
      .minPointers(2)
      .maxPointers(2)
      .onBegin(() => {
        s.lastTiltY = 0;
      })
      .onUpdate((e) => {
        if (!controller) return;
        // Same finger-lift guard as pinch / rotate: the translation jumps when one finger lifts.
        if (!twoFingerStepAllowed(s.twoSuspended, e.numberOfPointers)) {
          s.lastTiltY = e.translationY;
          return;
        }
        if (s.twoMode === null) s.twoMode = classifyTwoFinger(e.translationX, e.translationY, s.twoScale, s.twoRotation);
        const dy = e.translationY - s.lastTiltY;
        s.lastTiltY = e.translationY;
        if (s.twoMode !== 'tilt') return;
        // A finger returning re-bases the translation: a jump this large in one update is not a drag.
        if (Math.abs(dy) > MAX_TILT_STEP_PX) return;
        s.seq.markMulti();
        if (dy !== 0) s.seq.markMoved();
        const mode3 = controller.engine.viewMode;
        controller.setOrientation({ pitch: pitchAfterDrag(controller.camera.pitch, dy, mode3) });
      })
      .onFinalize(() => {
        s.twoMode = null;
      })
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    // Web: right-button drag rotates (x) and tilts (y, 3D / volume only).
    const rightDrag = Gesture.Pan()
      .mouseButton(MouseButton.RIGHT)
      .onBegin((e) => {
        s.lastX = e.x;
        s.lastY = e.y;
      })
      .onUpdate((e) => {
        if (!controller) return;
        const dx = e.x - s.lastX;
        const dy = e.y - s.lastY;
        s.lastX = e.x;
        s.lastY = e.y;
        const cam = controller.camera;
        controller.setOrientation({
          bearing: rotationAllowed(controller.engine.viewMode)
            ? bearingAfterRotation(cam.bearing, ((-dx * RIGHT_DRAG_BEARING_PER_PX) * Math.PI) / 180)
            : cam.bearing,
          pitch: pitchAfterDrag(cam.pitch, dy, controller.engine.viewMode),
        });
      })
      .runOnJS(true);

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDistance(20)
      .onEnd((e, success) => {
        if (success && s.seq.singleTapAllowed(e.numberOfPointers)) controller?.zoomAround(e.x, e.y, 1);
      })
      .runOnJS(true);

    const twoFingerTap = Gesture.Tap()
      .minPointers(2)
      .maxDuration(250)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (success && s.seq.twoFingerTapAllowed()) controller?.zoomAround(e.x, e.y, -1);
      })
      .onTouchesDown(onTouchesDown)
      .runOnJS(true);

    return Gesture.Race(
      pinDrag,
      Gesture.Simultaneous(pan, pinch, rotation, tilt, rightDrag),
      Gesture.Exclusive(twoFingerTap, doubleTap, tap),
    );
  }, [controller, readout, mode]);
}

/** Pinch / rotate steps apply only with two fingers down and no lift since the gesture began. */
export function twoFingerStepAllowed(suspended: boolean, numberOfPointers: number | undefined): boolean {
  return !suspended && (numberOfPointers === undefined || numberOfPointers >= 2);
}

/** Rotation (two-finger twist, web right-drag) only in 3D / volume; 2D radar stays north-up. */
export function rotationAllowed(viewMode: ViewMode): boolean {
  return viewMode !== 'composite';
}

/** The pan moves the map only with its own finger count (1 on the radar screen, 2 on the dashboard map, native). */
export function panStepAllowed(numberOfPointers: number | undefined, pointers: number): boolean {
  return numberOfPointers === undefined || numberOfPointers === pointers;
}

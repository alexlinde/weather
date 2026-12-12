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
 * Handlers run on the JS thread (`runOnJS(true)`) so they can call straight into
 * the controller's camera math.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { Gesture, MouseButton } from 'react-native-gesture-handler';

import type { RadarController } from './RadarController';
import type { RadarReadoutStore } from './radarReadout.store';
import { hapticPin } from './haptics';
import {
  bearingAfterRotation,
  classifyTwoFinger,
  pitchAfterDrag,
  rotationEngaged,
} from './radarOrientation.utils';

/** Web right-drag: degrees of bearing per px of horizontal movement. */
const RIGHT_DRAG_BEARING_PER_PX = 0.4;

export const PIN_LONG_PRESS_MS = 350;

export type RadarGestureMode = 'map' | 'page';

/** Pointers needed to pan: two on a native page (one finger scrolls the page). */
export function panPointers(mode: RadarGestureMode, os: string = Platform.OS): number {
  return mode === 'page' && os !== 'web' ? 2 : 1;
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
    lastRotation: 0,
    rotating: false,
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
      if (e.numberOfTouches <= e.changedTouches.length) release();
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
        controller.panBy(s.lastX, s.lastY, e.x, e.y);
        s.lastX = e.x;
        s.lastY = e.y;
      })
      .onFinalize(() => {
        if (panTracking) end();
        panTracking = false;
      })
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    const pinch = Gesture.Pinch()
      .onBegin(() => {
        s.lastScale = 1;
        s.twoScale = 1;
        s.twoRotation = 0;
        s.twoMode = null;
      })
      .onStart(() => {
        pinchTracking = true;
        begin();
      })
      .onFinalize(() => {
        if (pinchTracking) end();
        pinchTracking = false;
      })
      .onUpdate((e) => {
        if (!controller || e.scale <= 0) return;
        s.twoScale = e.scale;
        if (orient && s.twoMode === 'tilt') {
          s.lastScale = e.scale;
          return;
        }
        const dZoom = Math.log2(e.scale / s.lastScale);
        controller.zoomAround(e.focalX, e.focalY, dZoom);
        s.lastScale = e.scale;
      })
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    const tap = Gesture.Tap()
      .maxDuration(300)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (success) placePin(e.x, e.y, true);
      })
      .runOnJS(true);

    // Pan that only activates after a long press (fails if the finger moves first).
    const pinDrag = Gesture.Pan()
      .maxPointers(1)
      .activateAfterLongPress(PIN_LONG_PRESS_MS)
      .onStart((e) => {
        dragTracking = true;
        begin();
        placePin(e.x, e.y, true);
      })
      .onUpdate((e) => placePin(e.x, e.y))
      .onFinalize(() => {
        if (dragTracking) end();
        dragTracking = false;
      })
      .onTouchesUp(onTouchesUp)
      .runOnJS(true);

    if (!orient) return Gesture.Race(pinDrag, Gesture.Simultaneous(pan, pinch), tap);

    const rotation = Gesture.Rotation()
      .onBegin(() => {
        s.lastRotation = 0;
        s.rotating = false;
      })
      .onUpdate((e) => {
        if (!controller) return;
        s.twoRotation = e.rotation;
        if (s.twoMode === 'tilt') return;
        // Rotation lock: no turning until the twist passes the threshold; then follow from there (no jump).
        if (!s.rotating) {
          if (!rotationEngaged(e.rotation, s.twoScale)) return;
          s.rotating = true;
          s.lastRotation = e.rotation;
          return;
        }
        const d = e.rotation - s.lastRotation;
        s.lastRotation = e.rotation;
        controller.setOrientation({ bearing: bearingAfterRotation(controller.camera.bearing, d) });
      })
      .onFinalize(() => {
        s.rotating = false;
      })
      .runOnJS(true);

    const tilt = Gesture.Pan()
      .minPointers(2)
      .maxPointers(2)
      .onBegin(() => {
        s.lastTiltY = 0;
      })
      .onUpdate((e) => {
        if (!controller) return;
        if (s.twoMode === null) s.twoMode = classifyTwoFinger(e.translationX, e.translationY, s.twoScale, s.twoRotation);
        const dy = e.translationY - s.lastTiltY;
        s.lastTiltY = e.translationY;
        if (s.twoMode !== 'tilt') return;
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
          bearing: bearingAfterRotation(cam.bearing, ((-dx * RIGHT_DRAG_BEARING_PER_PX) * Math.PI) / 180),
          pitch: pitchAfterDrag(cam.pitch, dy, controller.engine.viewMode),
        });
      })
      .runOnJS(true);

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDistance(20)
      .onEnd((e, success) => {
        if (success) controller?.zoomAround(e.x, e.y, 1);
      })
      .runOnJS(true);

    const twoFingerTap = Gesture.Tap()
      .minPointers(2)
      .maxDuration(250)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (success) controller?.zoomAround(e.x, e.y, -1);
      })
      .runOnJS(true);

    return Gesture.Race(
      pinDrag,
      Gesture.Simultaneous(pan, pinch, rotation, tilt, rightDrag),
      Gesture.Exclusive(twoFingerTap, doubleTap, tap),
    );
  }, [controller, readout, mode]);
}

/**
 * Touch gestures → camera transforms, replacing MapLibre's built-in handlers.
 * One finger pans and pinch zooms about the focal point. Rotation (bearing) and
 * user-driven pitch are intentionally disabled — the only camera tilt is the
 * automatic pitch applied when switching to 3D/volume view modes.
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
 * Handlers run on the JS thread (`runOnJS(true)`) so they can call straight into
 * the controller's camera math.
 */
import { useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';

import type { RadarController } from './RadarController';
import type { RadarReadoutStore } from './radarReadout.store';

export const PIN_LONG_PRESS_MS = 350;

export function useRadarGestures(controller: RadarController | null, readout: RadarReadoutStore) {
  const state = useRef({
    lastX: 0,
    lastY: 0,
    lastScale: 1,
  });

  return useMemo(() => {
    const s = state.current;

    const placePin = (x: number, y: number) => {
      if (!controller) return;
      const ll = controller.screenToLngLat(x, y);
      if (ll) readout.getState().setPin(ll);
    };

    const pan = Gesture.Pan()
      .maxPointers(1)
      .onBegin((e) => {
        s.lastX = e.x;
        s.lastY = e.y;
      })
      .onUpdate((e) => {
        if (!controller) return;
        controller.panBy(s.lastX, s.lastY, e.x, e.y);
        s.lastX = e.x;
        s.lastY = e.y;
      })
      .runOnJS(true);

    const pinch = Gesture.Pinch()
      .onBegin(() => {
        s.lastScale = 1;
      })
      .onUpdate((e) => {
        if (!controller || e.scale <= 0) return;
        const dZoom = Math.log2(e.scale / s.lastScale);
        controller.zoomAround(e.focalX, e.focalY, dZoom);
        s.lastScale = e.scale;
      })
      .runOnJS(true);

    const tap = Gesture.Tap()
      .maxDuration(300)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (success) placePin(e.x, e.y);
      })
      .runOnJS(true);

    // Pan that only activates after a long press (fails if the finger moves first).
    const pinDrag = Gesture.Pan()
      .maxPointers(1)
      .activateAfterLongPress(PIN_LONG_PRESS_MS)
      .onStart((e) => placePin(e.x, e.y))
      .onUpdate((e) => placePin(e.x, e.y))
      .runOnJS(true);

    return Gesture.Race(pinDrag, Gesture.Simultaneous(pan, pinch), tap);
  }, [controller, readout]);
}

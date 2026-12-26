/**
 * Asks for suggested slice lines while the slice is open: when it opens, when
 * the map has come to rest somewhere else, when the pin moves, and when a newer frame arrives.
 * Never per played frame or while something is being dragged.
 */
import { useCallback, useEffect, useRef } from 'react';

import { lngLatToMercator, TILE_SIZE, type LngLat } from './mercator';
import type { RadarController } from './RadarController';
import { useRadarSectionStore } from './radarSection.store';
import { useSliceSuggestStore } from './radarSliceSuggest.store';
import { inBox, visibleBox, type ScreenRect } from './radarSliceSuggest.utils';

export const SUGGEST_REST_MS = 600;

/** A move of this share of the view's smaller side asks again. */
const MOVED_SHARE = 0.2;
const ZOOMED = 0.4;
const TURNED_DEG = 20;
const TILTED_DEG = 15;

interface View {
  center: LngLat;
  zoom: number;
  bearing: number;
  pitch: number;
}

const viewOf = ({ camera }: RadarController): View => ({
  center: camera.getCenter(),
  zoom: camera.getZoom(),
  bearing: camera.bearing,
  pitch: camera.pitch,
});

function changed(a: View, b: View, minSidePx: number): boolean {
  const p = lngLatToMercator(a.center.lng, a.center.lat);
  const q = lngLatToMercator(b.center.lng, b.center.lat);
  const movedPx = Math.hypot(q.x - p.x, q.y - p.y) * TILE_SIZE * 2 ** b.zoom;
  return (
    movedPx >= MOVED_SHARE * minSidePx ||
    Math.abs(a.zoom - b.zoom) >= ZOOMED ||
    Math.abs(((b.bearing - a.bearing + 540) % 360) - 180) >= TURNED_DEG ||
    Math.abs(a.pitch - b.pitch) >= TILTED_DEG
  );
}

export interface SliceSuggestionsInput {
  apiBase: string;
  controller: RadarController;
  open: boolean;
  /** Newest frame with all levels; null until the loop is known. */
  timestamp: string | null;
  /** The dropped pin. */
  pin: LngLat | null;
  /** The part of the screen that shows the map (not under the bars). */
  rect: () => ScreenRect;
  place: () => { at: LngLat | null; label: string };
}

/** Returns `keep`: call it after moving the camera to a suggestion, so that move doesn't replace the suggestions. */
export function useSliceSuggestions(input: SliceSuggestionsInput): () => void {
  const { controller, open, timestamp, pin } = input;
  const latest = useRef(input);
  latest.current = input;
  /** The view, frame and pin last asked about. */
  const asked = useRef<{ view: View; timestamp: string; pin: LngLat | null } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(function fire() {
      const { apiBase, controller: c, open: isOpen, timestamp: newest, pin: pinNow, rect, place } = latest.current;
      if (!isOpen || !newest || c.disposed) return;
      if (useRadarSectionStore.getState().dragging) {
        timer.current = setTimeout(fire, SUGGEST_REST_MS);
        return;
      }
      const view = viewOf(c);
      const last = asked.current;
      const samePin = last?.pin?.lng === pinNow?.lng && last?.pin?.lat === pinNow?.lat;
      if (last && samePin && last.timestamp === newest && !changed(last.view, view, Math.min(c.camera.width, c.camera.height))) return;
      const box = visibleBox(rect(), (x, y) => c.screenToLngLat(x, y));
      if (!box) return;
      asked.current = { view, timestamp: newest, pin: pinNow };
      const { at, label } = place();
      void useSliceSuggestStore.getState().load({
        apiBase,
        timestamp: newest,
        box,
        at: at && inBox(at, box) ? at : null,
        place: label,
      });
    }, SUGGEST_REST_MS);
  }, []);

  useEffect(() => {
    if (open) return;
    asked.current = null;
    useSliceSuggestStore.getState().reset();
  }, [open]);

  useEffect(() => {
    if (open && timestamp) schedule();
  }, [open, timestamp, pin?.lng, pin?.lat, schedule]);

  useEffect(() => {
    if (!open) return;
    // Listeners also fire for loaded data: only the camera moving restarts the wait.
    let seen = JSON.stringify(viewOf(controller));
    return controller.onViewChange(() => {
      const now = JSON.stringify(viewOf(controller));
      if (now === seen) return;
      seen = now;
      schedule();
    });
  }, [controller, open, schedule]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      useSliceSuggestStore.getState().reset();
    },
    [],
  );

  return useCallback(() => {
    if (asked.current) asked.current = { ...asked.current, view: viewOf(latest.current.controller) };
  }, []);
}

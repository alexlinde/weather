/**
 * Projection / visibility logic for the saved-location markers drawn on the
 * radar map. Pure: the camera is passed in as a `project` function.
 */
import type { SavedLocation } from '../locations/locations.store';

export interface LocationMarker {
  id: string;
  label: string;
  x: number;
  y: number;
  selected: boolean;
  /** The built-in device location: an arrow pin, never a text label. */
  current: boolean;
  /** Whether to draw the text label next to the dot. */
  showLabel: boolean;
}

/** Non-selected locations are labelled from this zoom up. */
export const LABEL_MIN_ZOOM = 8;
export const MAX_LABEL_CHARS = 12;

export function shortLabel(name: string): string {
  const n = name.trim();
  return n.length > MAX_LABEL_CHARS ? `${n.slice(0, MAX_LABEL_CHARS - 1)}…` : n;
}

/**
 * Markers for the locations that have coordinates and project inside the
 * viewport. The selected location is always labelled and sorted last, so it
 * draws on top. The current location is never labelled ("Current location"
 * truncated to "Current loca…"): its arrow pin identifies it.
 */
export function computeLocationMarkers(
  locations: readonly SavedLocation[],
  selectedId: string | null,
  project: (lng: number, lat: number) => { x: number; y: number } | null,
  zoom: number,
): LocationMarker[] {
  const out: LocationMarker[] = [];
  for (const loc of locations) {
    if (loc.lat == null || loc.lon == null) continue;
    const pt = project(loc.lon, loc.lat);
    if (!pt) continue;
    const selected = loc.id === selectedId;
    const current = loc.isCurrent;
    out.push({
      id: loc.id,
      label: shortLabel(loc.name),
      x: pt.x,
      y: pt.y,
      selected,
      current,
      showLabel: !current && (selected || zoom >= LABEL_MIN_ZOOM),
    });
  }
  return out.sort((a, b) => Number(a.selected) - Number(b.selected));
}

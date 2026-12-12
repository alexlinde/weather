/**
 * Camera orientation helpers for the radar screen gestures: two-finger rotate
 * (bearing, every mode), two-finger vertical drag (pitch, 3D / volume only;
 * composite stays flat), and the reset-north / tilt button.
 */
import type { ViewMode } from './types';

/** Pitch the camera eases to when entering 3D / volume (`RadarController.setViewMode`). */
export const DEFAULT_3D_PITCH = 50;
/** Same cap as `RadarCamera`. */
export const MAX_PITCH = 70;
/** Degrees of pitch per px of vertical two-finger drag. */
export const PITCH_DEG_PER_PX = 0.3;

export function defaultPitch(mode: ViewMode): number {
  return mode === 'composite' ? 0 : DEFAULT_3D_PITCH;
}

/** Bearing in [0, 360). */
export function normalizeBearing(deg: number): number {
  const b = ((deg % 360) + 360) % 360;
  return b === 360 ? 0 : b;
}

/**
 * Bearing after a rotation gesture step (`dRad`, clockwise positive as RNGH
 * reports it): the map turns with the fingers.
 */
export function bearingAfterRotation(bearing: number, dRad: number): number {
  return normalizeBearing(bearing - (dRad * 180) / Math.PI);
}

/**
 * Pitch after a vertical two-finger drag step (`dyPx`, down positive):
 * dragging up tilts toward the horizon. Clamped to [0, MAX_PITCH]; composite
 * mode stays flat (0).
 */
export function pitchAfterDrag(pitch: number, dyPx: number, mode: ViewMode): number {
  if (mode === 'composite') return 0;
  return Math.max(0, Math.min(MAX_PITCH, pitch - dyPx * PITCH_DEG_PER_PX));
}

/**
 * Classify a two-finger gesture once it has moved: a mostly vertical,
 * parallel drag without much pinch is a tilt; anything else zooms/rotates.
 * Returns null while undecided (too little movement).
 */
export function classifyTwoFinger(
  tx: number,
  ty: number,
  scale: number,
  rotationRad: number,
): 'tilt' | 'zoomRotate' | null {
  const pinch = Math.abs(Math.log2(scale > 0 ? scale : 1));
  const rot = Math.abs(rotationRad);
  if (pinch > 0.08 || rot > 0.1) return 'zoomRotate';
  if (Math.abs(ty) < 12 && Math.abs(tx) < 12) return null;
  return Math.abs(ty) > 1.5 * Math.abs(tx) ? 'tilt' : 'zoomRotate';
}

/** Twist (radians) a pinch must pass before it rotates the map: ~20° from rest, ~35° once a zoom is under way. */
export const ROTATE_THRESHOLD_RAD = (20 * Math.PI) / 180;
export const ROTATE_THRESHOLD_ZOOMING_RAD = (35 * Math.PI) / 180;
/** Pinch scale change (|log2|) that counts as "already zooming" (~10 %). */
const ZOOMING_LOG2 = 0.15;

/**
 * Rotation lock for two-finger gestures (as Apple / Google Maps and MapLibre do):
 * the map starts turning only once the twist passes the threshold, and a higher
 * one applies when the pinch is already zooming, so a zoom does not drift the
 * bearing. Once engaged it stays engaged until the fingers lift.
 */
export function rotationEngaged(rotationRad: number, scale: number): boolean {
  const zooming = Math.abs(Math.log2(scale > 0 ? scale : 1)) > ZOOMING_LOG2;
  return Math.abs(rotationRad) > (zooming ? ROTATE_THRESHOLD_ZOOMING_RAD : ROTATE_THRESHOLD_RAD);
}

/** True when bearing is north (±0.5°) and pitch is the mode's default (±1°). */
export function isDefaultOrientation(bearing: number, pitch: number, mode: ViewMode): boolean {
  const b = normalizeBearing(bearing);
  const northish = b < 0.5 || b > 359.5;
  return northish && Math.abs(pitch - defaultPitch(mode)) < 1;
}

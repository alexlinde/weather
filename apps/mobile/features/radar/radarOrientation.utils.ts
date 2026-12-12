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

const DEG = Math.PI / 180;
/** Twist from the gesture start before the map turns, while the pinch has not zoomed (30°; 20° rotated during natural pinches on device). */
export const ROTATE_THRESHOLD_RAD = 30 * DEG;
/** Twist needed once the pinch has clearly zoomed (latched for the rest of the gesture): ~45°. */
export const ROTATE_THRESHOLD_ZOOMED_RAD = 45 * DEG;
/** Zoom (|log2 scale|, max so far) after which the gesture counts as a zoom: ~10 %. */
export const ZOOM_LATCH_LOG2 = 0.14;
/**
 * Finger travel (px along the circle the two fingers span) a twist must make
 * before it can rotate (MapLibre's rule): with fingers close together a few px
 * of drift is a large angle, so the angular threshold grows as the span shrinks.
 */
export const ROTATE_ARC_PX = 25;

/**
 * Rotation lock for a two-finger gesture (one instance per gesture; `reset`
 * when the fingers go down). Mirrors Apple Maps / MapLibre:
 *  - the map turns only once the twist since the gesture began passes
 *    `ROTATE_THRESHOLD_RAD` and the finger-span arc threshold;
 *  - once the pinch has zoomed past `ZOOM_LATCH_LOG2` without rotating, the
 *    gesture is a zoom: rotation then needs `ROTATE_THRESHOLD_ZOOMED_RAD`,
 *    even if the fingers come back to the starting span (the latch uses the
 *    largest zoom so far, so a pinch in-and-out cannot lower it);
 *  - once engaged it stays engaged until the fingers lift and follows the
 *    fingers from the engage point (no jump).
 * Inputs may arrive in any order (RNGH delivers pinch and rotation updates
 * separately): scale and span are remembered, rotation decides.
 */
/** Largest believable rotation change between two updates (larger = re-base artifact). */
export const MAX_ROTATION_STEP_RAD = 30 * DEG;

export class RotationLock {
  private _engaged = false;
  private _zoomed = false;
  private _maxZoomLog2 = 0;
  private _minSpan = Infinity;
  private _last = 0;

  reset(): void {
    this._engaged = false;
    this._zoomed = false;
    this._maxZoomLog2 = 0;
    this._minSpan = Infinity;
    this._last = 0;
  }

  get engaged(): boolean {
    return this._engaged;
  }

  /** True once the gesture has been classified as a zoom (higher rotation threshold). */
  get zoomLatched(): boolean {
    return this._zoomed;
  }

  /** Pinch scale since the gesture began (1 = none). */
  noteScale(scale: number): void {
    if (!(scale > 0)) return;
    this._maxZoomLog2 = Math.max(this._maxZoomLog2, Math.abs(Math.log2(scale)));
    if (!this._engaged && this._maxZoomLog2 >= ZOOM_LATCH_LOG2) this._zoomed = true;
  }

  /** Distance between the two fingers (px), when known. */
  noteSpan(px: number): void {
    if (px > 0) this._minSpan = Math.min(this._minSpan, px);
  }

  /** Current angular threshold (radians). */
  threshold(): number {
    const base = this._zoomed ? ROTATE_THRESHOLD_ZOOMED_RAD : ROTATE_THRESHOLD_RAD;
    const arc = Number.isFinite(this._minSpan) ? (2 * ROTATE_ARC_PX) / this._minSpan : 0;
    return Math.max(base, arc);
  }

  /**
   * Feed the rotation since the gesture began (radians); returns the step to
   * apply to the bearing (0 while locked).
   */
  update(rotationRad: number): number {
    if (!this._engaged) {
      if (Math.abs(rotationRad) <= this.threshold()) return 0;
      this._engaged = true;
      this._last = rotationRad;
      return 0;
    }
    const d = rotationRad - this._last;
    this._last = rotationRad;
    // A jump this large in one update is iOS re-basing the rotation (a finger lifted or came back), not a twist.
    return Math.abs(d) > MAX_ROTATION_STEP_RAD ? 0 : d;
  }

  /** A finger came back mid-gesture: continue from this rotation value without a step, and without re-locking. */
  rebase(rotationRad: number): void {
    this._last = rotationRad;
  }
}

/** True when bearing is north (±0.5°) and pitch is the mode's default (±1°). */
export function isDefaultOrientation(bearing: number, pitch: number, mode: ViewMode): boolean {
  const b = normalizeBearing(bearing);
  const northish = b < 0.5 || b > 359.5;
  return northish && Math.abs(pitch - defaultPitch(mode)) < 1;
}

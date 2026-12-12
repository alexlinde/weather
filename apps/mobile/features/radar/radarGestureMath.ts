/**
 * Pure math for the radar camera gesture controller (`RadarGestureController`).
 *
 * Everything works on raw touch points tracked by identifier. A step is always
 * computed between two snapshots of the SAME touch set (same ids): the
 * controller re-bases whenever the set changes, so these functions never see a
 * finger appear or vanish between `prev` and `cur`.
 */

export interface Point {
  x: number;
  y: number;
}

/** Fingers closer than this (px) give no usable distance ratio or angle: such a step only pans. */
export const MIN_SPAN_PX = 8;
/** Largest zoom change applied from one step (log2): anything larger is clamped. */
export const MAX_ZOOM_STEP_LOG2 = 1;
/** A twist step above this (radians) is not believable between two samples of the same fingers: no rotation that step. */
export const MAX_ANGLE_STEP_RAD = (60 * Math.PI) / 180;

function finitePoint(p: Point | undefined): p is Point {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/** Angle wrapped into (-π, π]. */
export function wrapAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = rad % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

export function centroid(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * One two-finger step from the previous positions of fingers A, B to their
 * current positions (same fingers).
 *
 * - `from` / `to`: previous and current centroid. The camera keeps the map
 *   point under `from` under `to` (pan), and zooms / rotates about it.
 * - `dZoom`: log2 of the distance ratio, clamped to ±MAX_ZOOM_STEP_LOG2;
 *   0 when either span is under MIN_SPAN_PX.
 * - `dAngle`: change of the A→B direction (radians, screen coordinates, so
 *   positive = clockwise on screen); 0 when a span is tiny or the step is
 *   larger than MAX_ANGLE_STEP_RAD.
 * - `span`: current finger distance (px).
 *
 * Returns null when any input is not finite (the caller re-bases).
 *
 * With these three applied about the centroid, the map points under both
 * fingers stay under both fingers exactly on a flat (unpitched) map when
 * rotation is applied: two point correspondences fix a similarity transform
 * (pan + scale + rotation), which is exactly what the camera can do. When
 * rotation is locked (2D, or below the rotation threshold) only the centroid
 * point is exact and the fingers keep their distance ratio.
 */
export function twoFingerStep(
  prevA: Point,
  prevB: Point,
  curA: Point,
  curB: Point,
): { from: Point; to: Point; dZoom: number; dAngle: number; span: number } | null {
  if (!finitePoint(prevA) || !finitePoint(prevB) || !finitePoint(curA) || !finitePoint(curB)) return null;
  const from = centroid(prevA, prevB);
  const to = centroid(curA, curB);
  const pdx = prevB.x - prevA.x;
  const pdy = prevB.y - prevA.y;
  const cdx = curB.x - curA.x;
  const cdy = curB.y - curA.y;
  const prevSpan = Math.hypot(pdx, pdy);
  const span = Math.hypot(cdx, cdy);
  if (prevSpan < MIN_SPAN_PX || span < MIN_SPAN_PX) return { from, to, dZoom: 0, dAngle: 0, span };
  const dZoomRaw = Math.log2(span / prevSpan);
  const dZoom = Number.isFinite(dZoomRaw) ? clamp(dZoomRaw, -MAX_ZOOM_STEP_LOG2, MAX_ZOOM_STEP_LOG2) : 0;
  const dAngleRaw = wrapAngle(Math.atan2(cdy, cdx) - Math.atan2(pdy, pdx));
  const dAngle = Math.abs(dAngleRaw) > MAX_ANGLE_STEP_RAD ? 0 : dAngleRaw;
  return { from, to, dZoom, dAngle, span };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Camera bearing (degrees) after the fingers turned by `dAngle` (radians, clockwise positive): the map turns with them. */
export function bearingDeltaDeg(dAngle: number): number {
  return (-dAngle * 180) / Math.PI;
}

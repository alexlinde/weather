/**
 * RadarGestureController — the single camera gesture controller for the radar
 * map (the MapLibre / Mapbox / Apple Maps pattern). Pure: no React Native, no
 * RNGH; `useRadarGestures` feeds it the raw touch stream of one RNGH
 * `Gesture.Manual()` and gives it a `GestureSink` to act through.
 *
 * Touches → camera:
 *  - The controller tracks every touch by id. Camera steps are computed from a
 *    reference snapshot (`ref`, the positions at the last applied step) to the
 *    current positions of the SAME touch set.
 *  - Any change in the set (finger down, up, cancel, ids differ) first applies
 *    what is pending for the old set, then re-bases: `ref` = the new set's
 *    current positions, and nothing is applied for that event. A delta is never
 *    computed across different touch sets, so a finger lifting or landing
 *    cannot make the map jump.
 *  - One touch pans (the map point under the finger stays under it).
 *  - Two (or more: the two earliest) touches: centroid move + distance ratio +
 *    angle change → ONE camera step about the centroid (`radarGestureMath`):
 *    the map point under the previous centroid lands under the current one,
 *    zoom by the ratio, rotate by the angle when the rotation lock allows.
 *  - Coalescing: touch moves only record positions and `requestFlush()`; the
 *    owner calls `flush()` once per render tick (RadarController's frame loop),
 *    which applies one camera step for everything since the last tick.
 *
 * Rotation (radar screen, 3D / volume only; 2D stays north-up): `RotationLock`
 * fed with the gesture's cumulative twist, scale and finger span; engages once
 * and follows from the engage point. Tilt (radar screen, 3D / volume): the
 * two-finger gesture is classified once it has moved (`classifyTwoFinger` on
 * the cumulative translation / scale / twist); until then nothing moves; a tilt
 * changes only the pitch, for the rest of the touch sequence.
 *
 * Taps from the same stream: tap drops the pin (one finger, no second finger
 * in the sequence, ≤ TAP_SLOP_PX of travel); in `map` mode it waits
 * DOUBLE_TAP_MS for a second tap, which zooms in instead. Two-finger tap zooms
 * out (map mode, fingers did not move the map). Long press (PIN_LONG_PRESS_MS,
 * one finger, still) then drag moves the pin.
 *
 * Handles (`GestureOptions.handles`: the slice line): a single finger landing on
 * one drags it instead of the map, from PAN_SLOP_PX of travel, once per flush.
 * It has no long press; a tap on a handle is still a tap. A second finger landing
 * on another handle drags that one too; anywhere else it drops the handle and
 * turns the gesture into a camera gesture.
 *
 * `page` mode (dashboard map in a scroll view), native: one finger never moves
 * the camera (the page scrolls); the map takes the gesture when a second
 * finger lands or a long press fires: `setInteraction(true)` locks the page
 * scroll until every finger is up or the touches are cancelled. Web page mode
 * pans with one pointer (mouse drag; touch-action: pan-y lets the browser
 * scroll vertical swipes). Page mode has no rotate, tilt, double-tap or
 * two-finger tap.
 *
 * Every entry point is wrapped so a bad event can never throw into RNGH.
 */
import { classifyTwoFinger, PITCH_DEG_PER_PX, RotationLock } from './radarOrientation.utils';
import { bearingDeltaDeg, distance, twoFingerStep, type Point } from './radarGestureMath';
import type { ViewMode } from './types';

export const PIN_LONG_PRESS_MS = 350;
/** Max travel (px) of a tap / long press / two-finger tap. */
export const TAP_SLOP_PX = 10;
/** Max duration of a one-finger tap (ms). */
export const TAP_MAX_MS = 300;
/** Max duration of a two-finger tap (ms). */
export const TWO_FINGER_TAP_MAX_MS = 250;
/** Second tap must end within this of the first tap ending (ms); the pin waits this long in map mode. */
export const DOUBLE_TAP_MS = 350;
/** Max distance between the two taps of a double tap (px). */
export const DOUBLE_TAP_SLOP_PX = 30;
/** The first one-finger pan of a sequence waits for this much travel (px), then catches up. */
export const PAN_SLOP_PX = 4;

export interface TouchPoint {
  id: number;
  x: number;
  y: number;
}

/** One camera update. `from`/`to`: keep the map point under `from` under `to`. */
export interface CameraStep {
  from?: Point;
  to?: Point;
  dZoom: number;
  dBearingDeg: number;
  dPitchDeg: number;
}

export interface GestureSink {
  applyCamera(step: CameraStep): void;
  /** Taps: animated or not, zoom by `dZoom` about a screen point. */
  zoomAt(x: number, y: number, dZoom: number): void;
  placePin(x: number, y: number, drop: boolean): void;
  viewMode(): ViewMode;
  /** The map owns the gesture (true) / released it (false): page-scroll lock. Called once per transition. */
  setInteraction(active: boolean): void;
  /** Claim the touch stream (activate the RNGH gesture). */
  claim(): void;
  /** All fingers up: end (claimed) or fail (never claimed) the RNGH gesture. */
  finish(claimed: boolean): void;
  /** Ask for `flush()` on the next render tick. */
  requestFlush(): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** Things drawn on the map that fingers can drag, one each. */
export interface DragHandles {
  /** Finger `id` landed: true when it is on a free handle, which the following `drag`s move. */
  grab(id: number, x: number, y: number): boolean;
  /** Every finger holding a handle, with its current position. */
  drag(touches: readonly TouchPoint[]): void;
  /** Finger `id` let go of its handle. */
  drop(id: number): void;
}

export interface GestureOptions {
  mode: 'map' | 'page';
  /** 'web' or a native OS name. */
  os: string;
  handles?: DragHandles;
}

interface Tracked {
  x: number;
  y: number;
  downX: number;
  downY: number;
}

export class RadarGestureController {
  private readonly _touches = new Map<number, Tracked>();
  private _ref: Map<number, Point> | null = null;
  private _pending = false;

  // Sequence state (first finger down → last finger up).
  private _seqStart = 0;
  private _maxTouches = 0;
  private _travel = 0;
  private _multi = false;
  private _moved = false;
  private _panSlopPassed = false;
  private _engaged = true;
  private _claimed = false;
  private _interacting = false;
  private _twoClass: 'tilt' | 'zoomRotate' | null = null;
  private _cumZoomLog2 = 0;
  private _cumRotation = 0;
  private _cumTx = 0;
  private _cumTy = 0;
  private readonly _rotationLock = new RotationLock();
  private _longPressTimer: unknown = null;
  private _pinDrag = false;
  /** Fingers holding a handle: all of them, or none. */
  private readonly _held = new Set<number>();
  private _firstDown: Point = { x: 0, y: 0 };
  private _twoDown: Point | null = null;

  // Double tap.
  private _lastTap: { x: number; y: number; t: number } | null = null;
  private _pinTimer: unknown = null;

  constructor(
    private readonly _sink: GestureSink,
    private readonly _opts: GestureOptions,
  ) {}

  private get _orient(): boolean {
    return this._opts.mode === 'map';
  }

  private get _pageNative(): boolean {
    return this._opts.mode === 'page' && this._opts.os !== 'web';
  }

  /** Whether the map currently owns the gesture (page-scroll lock held). */
  get interacting(): boolean {
    return this._interacting;
  }

  get touchCount(): number {
    return this._touches.size;
  }

  // ── Touch events ──────────────────────────────────────────────────────

  /** Pointer(s) went down. `all`: every touch down now (including the new ones). */
  down(all: readonly TouchPoint[], now: number): void {
    this._guard(() => {
      if (this._touches.size === 0) this._startSequence(all, now);
      this._rebase(all);
      const n = this._touches.size;
      this._maxTouches = Math.max(this._maxTouches, n);
      if (n >= 2) {
        if (!this._multi) this._twoDown = this._centroidOfFirstTwo();
        this._multi = true;
        this._cancelLongPress();
        if (this._pinDrag) this._pinDrag = false; // a second finger turns a pin drag into a camera gesture
        if (this._syncHandles()) {
          this._moved = true; // not a two-finger tap
          this._claim();
          return;
        }
        this._engage();
      }
    });
  }

  /** Pointer(s) moved. `all`: every touch down now with current positions. */
  move(all: readonly TouchPoint[], _now: number): void {
    this._guard(() => {
      if (this._touches.size === 0) return;
      if (!this._sameSet(all)) {
        // Missed a down / up: never compute a delta across sets.
        this._rebase(all);
        this._syncHandles();
        return;
      }
      for (const t of all) {
        const tr = this._touches.get(t.id);
        if (!tr || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
        tr.x = t.x;
        tr.y = t.y;
        this._travel = Math.max(this._travel, Math.hypot(t.x - tr.downX, t.y - tr.downY));
      }
      if (this._travel > TAP_SLOP_PX) this._cancelLongPress();
      if (this._pinDrag) {
        const only = this._single();
        if (only && this._touches.size === 1) this._sink.placePin(only.x, only.y, false);
        return;
      }
      this._pending = true;
      this._sink.requestFlush();
    });
  }

  /** Pointer(s) lifted. `liftedIds`: the touches that went up; `all`: touches still down afterwards (may include the lifted ones). */
  up(liftedIds: readonly number[], all: readonly TouchPoint[], now: number): void {
    this._guard(() => {
      if (this._touches.size === 0) return;
      const lifted = new Set(liftedIds);
      const lastPos = this._single();
      this.flush();
      const remaining = all.filter((t) => !lifted.has(t.id) && this._touches.has(t.id));
      // Ids we track that the event no longer lists are gone too.
      if (remaining.length === 0) {
        this._endSequence(lastPos, now);
        return;
      }
      this._rebase(remaining);
      this._syncHandles();
    });
  }

  /** The system cancelled the touches (or the gesture was cancelled): forget everything, apply nothing. */
  cancel(): void {
    this._guard(() => {
      // No sequence in progress: nothing to cancel. (Failing the RNGH gesture after the last finger
      // lifted delivers a cancel; it must not drop the tap's pending pin / double-tap window.)
      if (this._touches.size === 0 && !this._interacting && !this._pinDrag) return;
      this._pending = false;
      this._touches.clear();
      this._ref = null;
      this._cancelLongPress();
      this._clearPinTimer();
      this._lastTap = null;
      this._pinDrag = false;
      this._dropHandles();
      this._release();
      this._finishGesture();
    });
  }

  /** Release everything (unmount, controller change): also drops a pending tap. */
  reset(): void {
    this.cancel();
    this._clearPinTimer();
    this._lastTap = null;
  }

  // ── Coalesced camera step ─────────────────────────────────────────────

  /** Apply one camera step for all moves since the last flush (call once per render tick). */
  flush(): void {
    this._guard(() => {
      if (!this._pending) return;
      this._pending = false;
      const ref = this._ref;
      if (!ref || this._pinDrag) return this._resetRef();
      const n = this._touches.size;
      if (n === 0) return;
      if (this._held.size > 0) return this._flushHandles();
      if (!this._engaged) return this._resetRef();
      if (n === 1) return this._flushOne(ref);
      this._flushTwo(ref);
    });
  }

  private _flushHandles(): void {
    if (!this._panSlopPassed) {
      const still = (t: Tracked) => Math.hypot(t.x - t.downX, t.y - t.downY) < PAN_SLOP_PX;
      if ([...this._touches.values()].every(still)) return;
      this._panSlopPassed = true;
    }
    this._claim();
    this._opts.handles?.drag([...this._touches].map(([id, t]) => ({ id, x: t.x, y: t.y })));
    this._resetRef();
  }

  /** After a touch-set change while handles are held: true while every finger still holds one, else none does. */
  private _syncHandles(): boolean {
    if (this._held.size === 0) return false;
    for (const id of [...this._held]) {
      if (this._touches.has(id)) continue;
      this._held.delete(id);
      this._opts.handles?.drop(id);
    }
    for (const [id, t] of this._touches) {
      if (this._held.has(id) || this._grab(id, t)) continue;
      this._dropHandles();
      return false;
    }
    return this._held.size > 0;
  }

  private _grab(id: number, p: Point): boolean {
    if (!this._opts.handles?.grab(id, p.x, p.y)) return false;
    this._held.add(id);
    return true;
  }

  private _dropHandles(): void {
    for (const id of this._held) this._opts.handles?.drop(id);
    this._held.clear();
  }

  private _flushOne(ref: Map<number, Point>): void {
    const [id, t] = this._touches.entries().next().value as [number, Tracked];
    const r = ref.get(id);
    if (!r) return this._resetRef();
    if (!this._panSlopPassed) {
      // Hold until the finger clearly moves (taps stay still), then catch up from the reference.
      if (Math.hypot(t.x - t.downX, t.y - t.downY) < PAN_SLOP_PX) return;
      this._panSlopPassed = true;
    }
    if (t.x === r.x && t.y === r.y) return;
    this._claim();
    this._sink.applyCamera({ from: { x: r.x, y: r.y }, to: { x: t.x, y: t.y }, dZoom: 0, dBearingDeg: 0, dPitchDeg: 0 });
    this._resetRef();
  }

  private _flushTwo(ref: Map<number, Point>): void {
    const it = this._touches.entries();
    const [idA, a] = it.next().value as [number, Tracked];
    const [idB, b] = it.next().value as [number, Tracked];
    const ra = ref.get(idA);
    const rb = ref.get(idB);
    if (!ra || !rb) return this._resetRef();
    const step = twoFingerStep(ra, rb, a, b);
    this._resetRef();
    if (!step) return;
    const dx = step.to.x - step.from.x;
    const dy = step.to.y - step.from.y;
    this._cumZoomLog2 += step.dZoom;
    this._cumRotation += step.dAngle;
    this._cumTx += dx;
    this._cumTy += dy;
    this._rotationLock.noteScale(2 ** this._cumZoomLog2);
    this._rotationLock.noteSpan(step.span);

    const mode = this._sink.viewMode();
    const threeD = this._orient && mode !== 'composite';
    if (this._twoClass === null) {
      this._twoClass = threeD
        ? classifyTwoFinger(this._cumTx, this._cumTy, 2 ** this._cumZoomLog2, this._cumRotation)
        : 'zoomRotate';
      if (this._twoClass === null) return; // undecided: hold (no movement yet)
    }
    if (this._twoClass === 'tilt') {
      if (!threeD || dy === 0) return;
      this._moved = true;
      this._sink.applyCamera({ dZoom: 0, dBearingDeg: 0, dPitchDeg: -dy * PITCH_DEG_PER_PX });
      return;
    }
    let dBearingDeg = 0;
    if (threeD) {
      const d = this._rotationLock.update(this._cumRotation);
      if (d !== 0) dBearingDeg = bearingDeltaDeg(d);
    }
    if (dx === 0 && dy === 0 && step.dZoom === 0 && dBearingDeg === 0) return;
    this._moved = true;
    this._sink.applyCamera({ from: step.from, to: step.to, dZoom: step.dZoom, dBearingDeg, dPitchDeg: 0 });
  }

  // ── Sequence bookkeeping ───────────────────────────────────────────────

  private _startSequence(all: readonly TouchPoint[], now: number): void {
    this._seqStart = now;
    this._maxTouches = 0;
    this._travel = 0;
    this._multi = false;
    this._moved = false;
    this._panSlopPassed = false;
    this._engaged = !this._pageNative;
    this._claimed = false;
    this._twoClass = null;
    this._cumZoomLog2 = 0;
    this._cumRotation = 0;
    this._cumTx = 0;
    this._cumTy = 0;
    this._rotationLock.reset();
    this._pinDrag = false;
    this._twoDown = null;
    const first = all[0];
    this._firstDown = first ? { x: first.x, y: first.y } : { x: 0, y: 0 };
    this._cancelLongPress();
    this._dropHandles();
    if (first) this._grab(first.id, first); // other fingers of the same event: `down` syncs them
    if (all.length === 1 && this._held.size === 0) {
      this._longPressTimer = this._sink.setTimer(() => this._onLongPress(), PIN_LONG_PRESS_MS);
    }
  }

  private _onLongPress(): void {
    this._guard(() => {
      this._longPressTimer = null;
      if (this._multi || this._touches.size !== 1 || this._travel > TAP_SLOP_PX) return;
      const t = this._single();
      if (!t) return;
      this._clearPinTimer();
      this._lastTap = null;
      this._pinDrag = true;
      this._pending = false;
      this._claim();
      this._acquire();
      this._sink.placePin(t.x, t.y, true);
    });
  }

  private _endSequence(lastPos: Point | null, now: number): void {
    const duration = now - this._seqStart;
    const wasPinDrag = this._pinDrag;
    this._touches.clear();
    this._ref = null;
    this._pending = false;
    this._pinDrag = false;
    this._dropHandles();
    this._cancelLongPress();
    if (!wasPinDrag) {
      if (this._maxTouches === 1 && !this._multi && this._travel <= TAP_SLOP_PX && duration <= TAP_MAX_MS) {
        this._onTap(lastPos ?? this._firstDown, now);
      } else if (
        this._orient &&
        this._maxTouches === 2 &&
        !this._moved &&
        this._travel <= TAP_SLOP_PX &&
        duration <= TWO_FINGER_TAP_MAX_MS
      ) {
        const c = this._twoDown ?? this._firstDown;
        this._sink.zoomAt(c.x, c.y, -1);
      }
    }
    this._release();
    this._finishGesture();
  }

  private _onTap(p: Point, now: number): void {
    if (!this._orient) {
      this._sink.placePin(p.x, p.y, true);
      return;
    }
    const last = this._lastTap;
    if (last && now - last.t <= DOUBLE_TAP_MS && distance(last, p) <= DOUBLE_TAP_SLOP_PX) {
      this._clearPinTimer();
      this._lastTap = null;
      this._sink.zoomAt(p.x, p.y, 1);
      return;
    }
    // Wait for a possible second tap; then drop the pin.
    this._clearPinTimer();
    this._lastTap = { x: p.x, y: p.y, t: now };
    this._pinTimer = this._sink.setTimer(() => {
      this._guard(() => {
        this._pinTimer = null;
        this._lastTap = null;
        this._sink.placePin(p.x, p.y, true);
      });
    }, DOUBLE_TAP_MS);
  }

  /** The map takes the gesture (page mode: second finger). */
  private _engage(): void {
    this._engaged = true;
    this._claim();
    this._acquire();
  }

  private _acquire(): void {
    if (this._opts.mode !== 'page' || this._interacting) return;
    this._interacting = true;
    this._sink.setInteraction(true);
  }

  private _release(): void {
    if (!this._interacting) return;
    this._interacting = false;
    this._sink.setInteraction(false);
  }

  private _claim(): void {
    if (this._claimed) return;
    this._claimed = true;
    this._sink.claim();
  }

  private _finishGesture(): void {
    const claimed = this._claimed;
    this._claimed = false;
    this._sink.finish(claimed);
  }

  // ── Touch set helpers ──────────────────────────────────────────────────

  /** Set the tracked touches to `all` (keeping down positions of known ids) and re-base the reference. */
  private _rebase(all: readonly TouchPoint[]): void {
    // Apply what the old set still owes before switching.
    if (this._pending && this._ref) this.flush();
    const next = new Map<number, Tracked>();
    // Keep arrival order: known ids first (in their order), then new ones.
    for (const [id, tr] of this._touches) {
      const t = all.find((p) => p.id === id);
      if (t && Number.isFinite(t.x) && Number.isFinite(t.y)) next.set(id, { ...tr, x: t.x, y: t.y });
    }
    for (const t of all) {
      if (next.has(t.id) || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
      next.set(t.id, { x: t.x, y: t.y, downX: t.x, downY: t.y });
    }
    this._touches.clear();
    for (const [id, tr] of next) this._touches.set(id, tr);
    this._pending = false;
    this._resetRef();
  }

  private _resetRef(): void {
    const ref = new Map<number, Point>();
    for (const [id, t] of this._touches) ref.set(id, { x: t.x, y: t.y });
    this._ref = ref;
  }

  private _sameSet(all: readonly TouchPoint[]): boolean {
    if (all.length !== this._touches.size) return false;
    for (const t of all) if (!this._touches.has(t.id)) return false;
    return true;
  }

  private _single(): Point | null {
    const first = this._touches.values().next().value as Tracked | undefined;
    return first ? { x: first.x, y: first.y } : null;
  }

  private _centroidOfFirstTwo(): Point | null {
    const it = this._touches.values();
    const a = it.next().value as Tracked | undefined;
    const b = it.next().value as Tracked | undefined;
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  }

  private _cancelLongPress(): void {
    if (this._longPressTimer != null) this._sink.clearTimer(this._longPressTimer);
    this._longPressTimer = null;
  }

  private _clearPinTimer(): void {
    if (this._pinTimer != null) this._sink.clearTimer(this._pinTimer);
    this._pinTimer = null;
  }

  private _guard(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      // Never throw into the gesture system; drop the gesture state instead.
      // eslint-disable-next-line no-console
      console.warn('radar gesture error', err);
      this._pending = false;
      this._ref = null;
    }
  }
}

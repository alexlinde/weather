/**
 * TouchSequence — what happened since the first finger went down, so the tap
 * gestures can tell a genuine tap from the tail end of a two-finger gesture.
 *
 * Why: on iOS the RNGH tap recognizer tracks the centroid of all touches. A
 * two-finger twist keeps the centroid still (under `maxDistance`), and if both
 * fingers landed in the same touch event the tap counts one "tap", so the
 * first finger lifting ends the tap successfully and a pin dropped at the
 * centroid after a rotate. Fed from every gesture's touch callbacks (they all
 * see the same touches), this records whether a second pointer ever touched
 * and whether a two-finger gesture moved the map.
 */
export class TouchSequence {
  private _multi = false;
  private _moved = false;

  /** A pointer went down: `numberOfTouches` held now, `changed` of them new. */
  down(numberOfTouches: number, changed: number): void {
    // Only new pointers down: a fresh sequence.
    if (numberOfTouches <= changed) {
      this._multi = false;
      this._moved = false;
    }
    if (numberOfTouches >= 2) this._multi = true;
  }

  /** A two-pointer gesture is under way (pinch / rotation / tilt activated). */
  markMulti(): void {
    this._multi = true;
  }

  /** A two-finger gesture changed the camera (zoom, rotation, tilt). */
  markMoved(): void {
    this._moved = true;
  }

  get multi(): boolean {
    return this._multi;
  }

  get moved(): boolean {
    return this._moved;
  }

  /** One-finger tap (pin drop, double-tap zoom): never after a second pointer touched. */
  singleTapAllowed(numberOfPointers: number): boolean {
    return !this._multi && numberOfPointers <= 1;
  }

  /** Two-finger tap (zoom out): only if the fingers did not pinch, rotate or tilt the map. */
  twoFingerTapAllowed(): boolean {
    return !this._moved;
  }
}

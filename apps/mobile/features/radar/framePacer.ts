/**
 * Keeps the render loop from running ahead of the GL thread. `endFrameEXP()`
 * only queues a frame, so where the GL thread needs longer per frame than a
 * display frame the queue grows without bound: the picture lags ever further
 * behind, and a snapshot (sharing) waits for all of it. `sync` waits until the
 * queue is empty. Where frames keep up that wait is about zero, and it is made
 * less and less often (at most every `MAX_INTERVAL` frames).
 */
const MAX_INTERVAL = 32;
/** A longer wait means the GL thread is behind (half a 60 Hz frame). */
const SLOW_MS = 8;

export class FramePacer {
  private _interval = 1;
  private _since = 0;

  /** Call after each submitted frame. */
  frame(sync: () => void, now: () => number = () => performance.now()): void {
    this._since += 1;
    if (this._since < this._interval) return;
    this._since = 0;
    const start = now();
    sync();
    this._interval = now() - start > SLOW_MS ? 1 : Math.min(MAX_INTERVAL, this._interval * 2);
  }
}

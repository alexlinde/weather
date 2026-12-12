/**
 * FrameLag — publishes a value a fixed number of render-loop ticks after it
 * was captured. The radar controller uses it on native to hand overlays the
 * camera a GL frame was drawn with once that frame is actually on screen.
 * Pure (no timers): the owner calls `tick` once per render-loop iteration.
 */
export class FrameLag<T> {
  private _tick = 0;
  private _queue: { value: T; due: number }[] = [];
  private _dirty = false;

  constructor(readonly lag: number) {}

  /** Something changed: capture a value at the end of the next tick. */
  mark(): void {
    this._dirty = true;
  }

  get pending(): boolean {
    return this._dirty || this._queue.length > 0;
  }

  /**
   * One render-loop tick (after the frame is submitted). `capture` reads the
   * value the frame was drawn with; returns the newest value now due, or null.
   */
  tick(capture: () => T): T | null {
    this._tick += 1;
    if (this._dirty) {
      this._dirty = false;
      this._queue.push({ value: capture(), due: this._tick + this.lag });
    }
    let ready: T | null = null;
    while (this._queue.length > 0 && this._queue[0].due <= this._tick) {
      ready = this._queue.shift()!.value;
    }
    return ready;
  }

  /** Drop everything queued (the caller publishes the current value itself). */
  clear(): void {
    this._dirty = false;
    this._queue = [];
  }
}

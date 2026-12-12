/**
 * RequestLimiter — runs at most `max` async tasks at once (FIFO queue). Radar
 * tile fetches go through it so a pitched 3D view or a fast zoom through levels
 * cannot put hundreds of 512 KB atlas responses in flight at the same time
 * (every in-flight body is buffered natively and then copied into JS).
 *
 * A queued task whose AbortSignal fires before it starts never runs (resolves
 * null); a running task gets the signal and is expected to stop (fetch does).
 */
export class RequestLimiter {
  private _running = 0;
  private _queue: { run: () => void; signal?: AbortSignal; drop: () => void }[] = [];

  constructor(readonly max: number) {}

  get running(): number {
    return this._running;
  }

  get queued(): number {
    return this._queue.length;
  }

  run<T>(task: (signal?: AbortSignal) => Promise<T | null>, signal?: AbortSignal): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
      const start = () => {
        if (signal?.aborted) {
          resolve(null);
          this._next();
          return;
        }
        this._running += 1;
        let p: Promise<T | null>;
        try {
          p = task(signal);
        } catch {
          p = Promise.resolve(null);
        }
        p.then(resolve, () => resolve(null)).finally(() => {
          this._running -= 1;
          this._next();
        });
      };
      if (this._running < this.max) start();
      else this._queue.push({ run: start, signal, drop: () => resolve(null) });
    });
  }

  private _next(): void {
    while (this._running < this.max && this._queue.length > 0) {
      const item = this._queue.shift()!;
      if (item.signal?.aborted) {
        item.drop();
        continue;
      }
      item.run();
      return;
    }
  }
}

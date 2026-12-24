import { describe, expect, it } from '@jest/globals';

import { FramePacer } from './framePacer';

/** Submit `n` frames that each need `costMs` on the GL thread; returns the frames after which the pacer waited. */
function run(pacer: FramePacer, n: number, costMs: number): number[] {
  let t = 0;
  let queued = 0;
  const waits: number[] = [];
  for (let i = 1; i <= n; i++) {
    queued += 1;
    pacer.frame(
      () => {
        t += queued * costMs;
        queued = 0;
        waits.push(i);
      },
      () => t,
    );
  }
  return waits;
}

describe('FramePacer', () => {
  it('waits for every frame while the GL thread is slow', () => {
    expect(run(new FramePacer(), 5, 700)).toEqual([1, 2, 3, 4, 5]);
  });

  it('backs off to one check in 32 frames while frames keep up', () => {
    expect(run(new FramePacer(), 130, 0.05)).toEqual([1, 3, 7, 15, 31, 63, 95, 127]);
  });

  it('returns to waiting for each frame once it slows down', () => {
    const pacer = new FramePacer();
    run(pacer, 63, 0);
    expect(run(pacer, 34, 50)).toEqual([32, 33, 34]);
  });
});

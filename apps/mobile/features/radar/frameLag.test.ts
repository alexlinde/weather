import { describe, expect, it } from '@jest/globals';

import { FrameLag } from './frameLag';

describe('FrameLag (native overlay sync)', () => {
  it('publishes the value captured at a frame `lag` ticks later', () => {
    const lag = new FrameLag<number>(1);
    let cam = 10;
    lag.mark();
    expect(lag.tick(() => cam)).toBeNull(); // frame drawn with 10, not on screen yet
    cam = 11;
    lag.mark();
    expect(lag.tick(() => cam)).toBe(10); // now 10 is presented
    expect(lag.tick(() => cam)).toBe(11);
    expect(lag.tick(() => cam)).toBeNull(); // nothing new
  });

  it('captures once per tick however many changes arrive (one overlay update per frame)', () => {
    const lag = new FrameLag<number>(0);
    let captures = 0;
    for (let i = 0; i < 5; i++) lag.mark();
    expect(lag.tick(() => ++captures)).toBe(1);
    expect(captures).toBe(1);
  });

  it('clear drops pending values', () => {
    const lag = new FrameLag<string>(2);
    lag.mark();
    lag.tick(() => 'a');
    expect(lag.pending).toBe(true);
    lag.clear();
    expect(lag.pending).toBe(false);
    expect(lag.tick(() => 'b')).toBeNull();
    expect(lag.tick(() => 'b')).toBeNull();
  });
});

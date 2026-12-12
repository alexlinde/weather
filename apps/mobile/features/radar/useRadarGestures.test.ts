import { describe, expect, it } from '@jest/globals';

import { TouchSequence } from './touchSequence';
import { panPointers, panStepAllowed, rotationAllowed, scrollLockApplies, touchSpan, twoFingerStepAllowed } from './useRadarGestures';

describe('dashboard map gesture modes', () => {
  it('locks the page scroll only for the native dashboard map', () => {
    expect(scrollLockApplies('page', 'ios')).toBe(true);
    expect(scrollLockApplies('page', 'android')).toBe(true);
    // Web never locks: a mouse drag does not scroll the page, touch uses pan-y.
    expect(scrollLockApplies('page', 'web')).toBe(false);
    expect(scrollLockApplies('map', 'ios')).toBe(false);
  });

  it('pans with two fingers on a native page, one elsewhere', () => {
    expect(panPointers('page', 'ios')).toBe(2);
    expect(panPointers('page', 'web')).toBe(1);
    expect(panPointers('map', 'ios')).toBe(1);
  });
});

describe('touch sequence: two-finger gestures never drop the pin', () => {
  it('allows a genuine one-finger tap', () => {
    const seq = new TouchSequence();
    seq.down(1, 1);
    expect(seq.singleTapAllowed(1)).toBe(true);
  });

  it('blocks the tap / long-press after a two-finger twist (fingers landing together)', () => {
    const seq = new TouchSequence();
    seq.down(2, 2);
    seq.markMulti(); // rotation activated
    seq.markMoved();
    // iOS: the first finger lifting ends the centroid tap "successfully".
    expect(seq.singleTapAllowed(1)).toBe(false);
    expect(seq.singleTapAllowed(2)).toBe(false);
  });

  it('blocks it when the second finger lands later, even if no gesture activated', () => {
    const seq = new TouchSequence();
    seq.down(1, 1);
    seq.down(2, 1);
    expect(seq.singleTapAllowed(1)).toBe(false);
  });

  it('blocks it from the event pointer count alone', () => {
    const seq = new TouchSequence();
    seq.down(1, 1);
    expect(seq.singleTapAllowed(2)).toBe(false);
  });

  it('resets on the next sequence', () => {
    const seq = new TouchSequence();
    seq.down(2, 2);
    seq.markMoved();
    seq.down(1, 1);
    expect(seq.singleTapAllowed(1)).toBe(true);
    expect(seq.twoFingerTapAllowed()).toBe(true);
  });

  it('two-finger tap zooms out only if the fingers did not pinch / rotate / tilt the map', () => {
    const seq = new TouchSequence();
    seq.down(2, 2);
    expect(seq.twoFingerTapAllowed()).toBe(true);
    seq.markMoved();
    expect(seq.twoFingerTapAllowed()).toBe(false);
  });
});

describe('touchSpan', () => {
  it('measures the first two touches', () => {
    expect(touchSpan([{ x: 0, y: 0 }])).toBe(0);
    expect(touchSpan([{ x: 0, y: 0 }, { x: 30, y: 40 }])).toBe(50);
  });
});

describe('twoFingerStepAllowed', () => {
  it('applies pinch / rotate steps only with two fingers down and no lift since the gesture began', () => {
    expect(twoFingerStepAllowed(false, 2)).toBe(true);
    expect(twoFingerStepAllowed(false, undefined)).toBe(true);
    expect(twoFingerStepAllowed(false, 1)).toBe(false);
    expect(twoFingerStepAllowed(true, 2)).toBe(false);
  });
});

describe('rotationAllowed', () => {
  it('keeps 2D north-up and allows rotation in 3D and volume', () => {
    expect(rotationAllowed('composite')).toBe(false);
    expect(rotationAllowed('3d')).toBe(true);
    expect(rotationAllowed('volume')).toBe(true);
  });
});

describe('panStepAllowed', () => {
  it('moves the map only with the pan\'s own finger count (a pinch must not also pan)', () => {
    expect(panStepAllowed(1, 1)).toBe(true);
    expect(panStepAllowed(2, 1)).toBe(false);
    expect(panStepAllowed(2, 2)).toBe(true);
    expect(panStepAllowed(1, 2)).toBe(false);
    expect(panStepAllowed(undefined, 1)).toBe(true);
  });
});

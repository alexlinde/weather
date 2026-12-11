import { describe, expect, it } from '@jest/globals';

import { panPointers, scrollLockApplies } from './useRadarGestures';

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

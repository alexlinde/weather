import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../shared/lib/haptics', () => ({ hapticTick: jest.fn() }));

import { makeRadarStep } from './radarTimeline.utils';


describe('makeRadarStep', () => {
  it('seeks and ticks; no-op at a loop end unless playing', () => {
    const seek = jest.fn();
    const { hapticTick } = jest.requireMock('../../shared/lib/haptics') as { hapticTick: ReturnType<typeof jest.fn> };
    hapticTick.mockClear();
    makeRadarStep({ index: 2, total: 5 }, false, seek)(1);
    expect(seek).toHaveBeenLastCalledWith(3);
    expect(hapticTick).toHaveBeenCalledTimes(1);
    makeRadarStep({ index: 4, total: 5 }, false, seek)(1);
    expect(seek).toHaveBeenCalledTimes(1);
    expect(hapticTick).toHaveBeenCalledTimes(1);
    makeRadarStep({ index: 4, total: 5 }, true, seek)(1);
    expect(seek).toHaveBeenLastCalledWith(4);
    expect(hapticTick).toHaveBeenCalledTimes(2);
  });
});

import { describe, it, expect } from '@jest/globals';
import { formatUpdatedAgo, formatSourceLine } from './locations.utils';

const NOW = 1_700_000_000_000;
const ago = (sec: number) => NOW / 1000 - sec;

describe('formatUpdatedAgo', () => {
  it('returns null when unknown', () => {
    expect(formatUpdatedAgo(null, NOW)).toBeNull();
    expect(formatUpdatedAgo(undefined, NOW)).toBeNull();
  });
  it('just now under a minute (and for future times)', () => {
    expect(formatUpdatedAgo(ago(59), NOW)).toBe('just now');
    expect(formatUpdatedAgo(ago(-30), NOW)).toBe('just now');
  });
  it('minutes', () => {
    expect(formatUpdatedAgo(ago(60), NOW)).toBe('1 min ago');
    expect(formatUpdatedAgo(ago(3 * 60 + 10), NOW)).toBe('3 min ago');
    expect(formatUpdatedAgo(ago(59 * 60), NOW)).toBe('59 min ago');
  });
  it('hours', () => {
    expect(formatUpdatedAgo(ago(3600), NOW)).toBe('1 h ago');
    expect(formatUpdatedAgo(ago(5 * 3600 + 100), NOW)).toBe('5 h ago');
  });
});

describe('formatSourceLine', () => {
  it('nearest station with distance', () => {
    expect(
      formatSourceLine(
        { stationId: null },
        { stationId: 'KNY1', neighborhood: 'Park Slope', distanceMi: 0.31, observationEpoch: ago(180) },
        NOW,
      ),
    ).toBe('Station: Park Slope · 0.3 mi · updated 3 min ago');
  });
  it('falls back to station id and omits missing parts', () => {
    expect(
      formatSourceLine(
        { stationId: null },
        { stationId: 'KNY1', neighborhood: null, distanceMi: null, observationEpoch: null },
        NOW,
      ),
    ).toBe('Station: KNY1');
  });
  it('pinned station', () => {
    expect(
      formatSourceLine(
        { stationId: 'KCATRUCK306' },
        { stationId: 'KCATRUCK306', neighborhood: 'X', observationEpoch: ago(180) },
        NOW,
      ),
    ).toBe('Your station · KCATRUCK306 · updated 3 min ago');
  });
});

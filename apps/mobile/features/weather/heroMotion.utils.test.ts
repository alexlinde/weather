import { describe, it, expect } from '@jest/globals';
import { OLD_AFTER_MS, STALE_AFTER_MS, ageMinutes, changeDirection, leadingNumber, staleness } from './heroMotion.utils';

describe('leadingNumber', () => {
  it('reads the first number, with U+2212 or hyphen minus', () => {
    expect(leadingNumber('29.92')).toBe(29.92);
    expect(leadingNumber('−3')).toBe(-3);
    expect(leadingNumber('-3')).toBe(-3);
    expect(leadingNumber('SSW 12 G 20')).toBe(12);
    expect(leadingNumber(68)).toBe(68);
    expect(leadingNumber('Calm')).toBeNull();
    expect(leadingNumber(null)).toBeNull();
  });
});

describe('changeDirection', () => {
  it('is up / down for numeric changes', () => {
    expect(changeDirection('68', '69')).toBe('up');
    expect(changeDirection('1', '−1')).toBe('down');
    expect(changeDirection('29.92', '29.89')).toBe('down');
    expect(changeDirection(42, 43)).toBe('up');
  });

  it('is changed for non-numeric or same-number text changes', () => {
    expect(changeDirection('Calm', 'SSW 5')).toBe('changed');
    expect(changeDirection('SSW 12', 'W 12')).toBe('changed');
    expect(changeDirection(null, '0.12')).toBe('changed');
    expect(changeDirection('0.12', null)).toBe('changed');
  });

  it('is null without a change', () => {
    expect(changeDirection('68', '68')).toBeNull();
    expect(changeDirection(null, undefined)).toBeNull();
  });
});

describe('staleness', () => {
  const now = 1_000_000_000_000;
  const epochAgo = (ms: number) => (now - ms) / 1000;

  it('is fresh up to 15 min, stale to 30 min, old after', () => {
    expect(staleness(epochAgo(STALE_AFTER_MS), now)).toBe('fresh');
    expect(staleness(epochAgo(STALE_AFTER_MS + 1000), now)).toBe('stale');
    expect(staleness(epochAgo(OLD_AFTER_MS), now)).toBe('stale');
    expect(staleness(epochAgo(OLD_AFTER_MS + 1000), now)).toBe('old');
    expect(staleness(null, now)).toBe('fresh');
  });

  it('counts whole minutes of age', () => {
    expect(ageMinutes(epochAgo(31 * 60_000 + 59_000), now)).toBe(31);
    expect(ageMinutes(null, now)).toBeNull();
  });
});

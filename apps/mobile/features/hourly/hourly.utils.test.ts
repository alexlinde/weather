import { describe, it, expect } from '@jest/globals';
import { FIXTURE_NOW, makeHourly } from './hourly.fixture';
import {
  FUTURE_HOURS,
  PAST_HOURS,
  buildModel,
  formatDiff,
  hourLabel,
  lineText,
  linePath,
  localClock,
  niceScale,
  observedLine,
  leaveResetsSelection,
  parseLocal,
  precipMax,
  readout,
  shortHourLabel,
  slotAt,
  sourceLine,
  tempScale,
  windMax,
} from './hourly.utils';

const HOUR = 3_600_000;

describe('time helpers', () => {
  it('parses local wall time and the instant', () => {
    const t = parseLocal('2026-12-11T21:00:00-08:00');
    expect(t).toEqual({ ms: Date.parse('2026-12-12T05:00:00Z'), hour: 21, dow: 'Fri', date: '2026-12-11' });
    expect(parseLocal('2026-12-12T05:00:00Z')?.hour).toBe(5);
    expect(parseLocal('nope')).toBeNull();
  });

  it('labels hours', () => {
    expect(hourLabel(0)).toBe('12 AM');
    expect(hourLabel(14)).toBe('2 PM');
    expect(shortHourLabel(12)).toBe('12p');
    expect(shortHourLabel(6)).toBe('6a');
  });

  it('formats a UTC time at the location offset', () => {
    expect(localClock('2026-12-12T11:30:41+00:00', -480)).toBe('3:30 AM');
    expect(localClock(null, -480)).toBeNull();
  });
});

describe('buildModel', () => {
  it('spans PAST_HOURS back to FUTURE_HOURS ahead with forecast and observed per slot', () => {
    const m = buildModel(makeHourly(), FIXTURE_NOW)!;
    expect(m.slots).toHaveLength(PAST_HOURS + FUTURE_HOURS + 1);
    expect(m.startMs).toBe(Date.parse('2026-12-12T08:00:00Z'));
    expect(m.nowIndex).toBe(PAST_HOURS);
    const now = m.slots[m.nowIndex];
    expect(now.local).toMatchObject({ hour: 12, dow: 'Sat' });
    expect(now.fc?.temp).toBe(27.5);
    expect(now.obs?.temp).toBe(24.5);
    expect(m.slots[0].obs).not.toBeNull();
    expect(m.slots[m.nowIndex + 1].obs).toBeNull(); // nothing observed in the future
    expect(m.hasObserved).toBe(true);
  });

  it('keeps empty slots where the grid has no hours, with local times', () => {
    const data = makeHourly();
    const m = buildModel({ ...data, hours: data.hours.slice(0, 40) }, FIXTURE_NOW)!;
    const last = m.slots[m.slots.length - 1];
    expect(last.fc).toBeNull();
    expect(last.local).toMatchObject({ hour: 12, dow: 'Mon' });
  });

  it('is null when no forecast hour is in the window', () => {
    expect(buildModel(makeHourly({ hours: [] }), FIXTURE_NOW)).toBeNull();
    expect(buildModel(makeHourly(), FIXTURE_NOW + 10 * 24 * HOUR)).toBeNull();
  });

  it('handles a missing observed history', () => {
    const m = buildModel(makeHourly({ observed: null }), FIXTURE_NOW)!;
    expect(m.hasObserved).toBe(false);
    expect(m.slots.every((s) => s.obs === null)).toBe(true);
  });
});

describe('scales and paths', () => {
  it('builds a nice scale with 3–5 ticks', () => {
    expect(niceScale([12, 31])).toEqual({ min: 10, max: 35, ticks: [10, 15, 20, 25, 30, 35] .filter((t) => t <= 35) });
    const s = niceScale([-3.2, 1.4])!;
    expect(s.min).toBeLessThanOrEqual(-3.2);
    expect(s.max).toBeGreaterThanOrEqual(1.4);
    expect(niceScale([])).toBeNull();
  });

  it('covers NWS and observed values', () => {
    const m = buildModel(makeHourly(), FIXTURE_NOW)!;
    const t = tempScale(m)!;
    expect(t.min).toBeLessThanOrEqual(8);
    expect(t.max).toBeGreaterThanOrEqual(20 + 63 / 2);
    expect(precipMax(m, 'e')).toBe(0.04);
    expect(precipMax(m, 'm')).toBe(1);
    expect(windMax(m, 'e')).toBe(15);
  });

  it('breaks lines at gaps', () => {
    expect(linePath([{ x: 0, y: 1 }, { x: 1, y: 2 }, { x: 2, y: null }, { x: 3, y: 4 }])).toBe('M0.0 1.0L1.0 2.0M3.0 4.0');
    expect(linePath([{ x: 0, y: null }])).toBe('');
  });

  it('maps a fraction to a slot', () => {
    expect(slotAt(-1, 61)).toBe(0);
    expect(slotAt(0.5, 61)).toBe(30);
    expect(slotAt(2, 61)).toBe(60);
  });
});

describe('readout', () => {
  it('formats differences with a typographic minus', () => {
    expect(formatDiff(18.4, 21)).toBe('−3°');
    expect(formatDiff(22, 21)).toBe('+1°');
    expect(formatDiff(21.2, 20.8)).toBe('0°');
  });

  it('reads the current hour: observed vs NWS with the difference', () => {
    const data = makeHourly();
    const m = buildModel(data, FIXTURE_NOW)!;
    const r = readout(m, m.nowIndex, data);
    expect(r.title).toBe('Now · 12 PM');
    const [temp, dew, precip, wind] = r.lines;
    expect(lineText(temp)).toBe('obs 25° · NWS 28° (−3°)');
    expect(lineText(dew)).toBe('obs 8° · NWS 10° (−2°)');
    expect(lineText(precip)).toBe('60% · 0.12 in / 6 h · obs 0.01 in');
    expect(precip.parts.find((p) => p.text === '0.12')?.mono).toBe(true);
    expect(precip.parts.find((p) => p.text.includes(' in'))?.mono).toBe(false);
    expect(lineText(wind)).toBe('obs SSW 5 G 11 · NWS SW 8 G 15 mph');
  });

  it('shows the NWS period amount: rain, then snow with its liquid equivalent', () => {
    const data = makeHourly();
    const m = buildModel(data, FIXTURE_NOW)!;
    const rainIdx = m.slots.findIndex((s) => s.ms === Date.parse('2026-12-12T20:00:00Z')) + 2; // 22Z
    expect(m.slots[rainIdx].obs).toBeNull();
    expect(lineText(readout(m, rainIdx, data).lines[2])).toBe('60% · 0.12 in / 6 h');
    const snowIdx = m.slots.findIndex((s) => s.ms === Date.parse('2026-12-13T01:00:00Z'));
    const r = readout(m, snowIdx, data);
    expect(r.title).toBe('Sat · 5 PM');
    expect(lineText(r.lines[0])).toBe('NWS 30°');
    expect(lineText(r.lines[2])).toBe('60% · snow 1.2 in / 6 h (0.12 in liquid)');
  });

  it('uses dashes for missing data', () => {
    const data = makeHourly();
    const m = buildModel({ ...data, hours: data.hours.slice(0, 40) }, FIXTURE_NOW)!;
    const r = readout(m, m.slots.length - 1, data);
    expect(r.lines.map(lineText)).toEqual(['—', '—', '—', '—']);
  });

  it('metric units', () => {
    const data = makeHourly({ units: 'm' });
    const m = buildModel(data, FIXTURE_NOW)!;
    const r = readout(m, m.nowIndex, data);
    expect(lineText(r.lines[2])).toBe('60% · 0.1 mm / 6 h · obs 0.0 mm');
    expect(lineText(r.lines[3])).toMatch(/km\/h$/);
  });
});

describe('source lines', () => {
  it('names the office, update time and station', () => {
    const data = makeHourly();
    expect(sourceLine(data)).toBe('NWS REV · updated 3:30 AM');
    expect(sourceLine({ ...data, stale: true })).toBe('NWS REV · updated 3:30 AM · offline copy');
    expect(observedLine(data, true)).toBeNull();
    expect(observedLine({ ...data, observedStale: true }, true)).toBe('Observed: KCATRUCK306 · offline copy');
    expect(observedLine({ ...data, observed: null }, false)).toBe('Observed: KCATRUCK306 unavailable');
    expect(observedLine({ ...data, stationId: null, observed: null }, false)).toBe('No station for the observed overlay');
    expect(observedLine(data, false)).toBe('Observed: KCATRUCK306 · no recent hours');
  });
});

describe('leaveResetsSelection', () => {
  it('resets on a mouse leaving, keeps the tapped hour when a finger or pen lifts', () => {
    expect(leaveResetsSelection('mouse')).toBe(true);
    expect(leaveResetsSelection('touch')).toBe(false);
    expect(leaveResetsSelection('pen')).toBe(false);
    expect(leaveResetsSelection(undefined)).toBe(false);
  });
});

import { describe, it, expect } from '@jest/globals';
import { FIXTURE_NOW, makeHourly } from './hourly.fixture';
import {
  FUTURE_HOURS,
  PAST_HOURS,
  buildModel,
  gustMargin,
  cellText,
  deltaIsStrong,
  formatDelta,
  formatPrecip,
  hasObservedOverlay,
  periodRange,
  readoutSpeech,
  scrubHaptic,
  relativeHours,
  tempDelta,
  windCell,
  hourLabel,
  linePath,
  localClock,
  niceScale,
  observedLine,
  parseLocal,
  precipMax,
  readout,
  shortHourLabel,
  slotAt,
  sourceLine,
  tempScale,
  touchIntent,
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

describe('readout formatting', () => {
  it('Δ is obs − NWS of the rounded values with a typographic minus and explicit plus', () => {
    expect(formatDelta(tempDelta(18.4, 21))).toBe('−3°');
    expect(formatDelta(tempDelta(22, 21))).toBe('+1°');
    expect(formatDelta(tempDelta(21.2, 20.8))).toBe('0°');
    expect(tempDelta(24.4, 20.6)).toBe(3); // 24 − 21, not 3.8
  });

  it('flags Δ from 5 °F / 3 °C', () => {
    expect(deltaIsStrong(4, 'e')).toBe(false);
    expect(deltaIsStrong(-5, 'e')).toBe(true);
    expect(deltaIsStrong(2, 'm')).toBe(false);
    expect(deltaIsStrong(-3, 'm')).toBe(true);
  });

  it('formats hourly precipitation: decimals, zero, tiny', () => {
    expect(formatPrecip(0.12, 'e')).toBe('0.12');
    expect(formatPrecip(0.3, 'm')).toBe('0.3');
    expect(formatPrecip(0, 'e')).toBe('0');
    expect(formatPrecip(0.004, 'e')).toBe('<0.01');
    expect(formatPrecip(0.005, 'e')).toBe('0.01');
    expect(formatPrecip(0.04, 'm')).toBe('<0.1');
    expect(formatPrecip(0.05, 'm')).toBe('0.1');
  });

  it('formats wind: direction, Calm, gust only when it beats the speed by 5 mph / 8 km/h', () => {
    expect([gustMargin('e'), gustMargin('m'), gustMargin('h')]).toEqual([5, 8, 5]);
    expect(windCell(8, 13, 90, 'h')?.gust).toBe('13'); // British: +5 mph
    expect(windCell(12, 24, 205, 'e')).toEqual({ text: '12', dir: 'SSW', gust: '24' });
    expect(cellText(windCell(12, 24, 205, 'e')!)).toBe('SSW 12 G 24');
    expect(windCell(0.4, 2, 90, 'e')).toEqual({ text: 'Calm', zero: true });
    expect(windCell(0, 2, 90, 'e')?.text).toBe('Calm');
    expect(windCell(8, 12, 90, 'e')).toEqual({ text: '8', dir: 'E' }); // gust +4
    expect(windCell(8, 13, 90, 'e')?.gust).toBe('13'); // +5
    expect(windCell(20, 27, 90, 'm')?.gust).toBeUndefined(); // +7 km/h
    expect(windCell(20, 28, 90, 'm')?.gust).toBe('28'); // +8
    expect(windCell(null, 10, 90, 'e')).toBeNull();
    expect(windCell(5, null, null, 'e')).toEqual({ text: '5' });
  });

  it('writes a period range with the meridiem once when shared', () => {
    expect(periodRange(0, 6)).toBe('12–6 AM');
    expect(periodRange(6, 6)).toBe('6 AM–12 PM');
    expect(periodRange(12, 6)).toBe('12–6 PM');
    expect(periodRange(18, 6)).toBe('6 PM–12 AM');
  });
});

describe('readout', () => {
  const at = (data: ReturnType<typeof makeHourly>, utc: string) => {
    const m = buildModel(data, FIXTURE_NOW)!;
    return { m, i: m.slots.findIndex((s) => s.ms === Date.parse(utc)) };
  };

  it('reads the now hour: structured cells, Δ, and the partial-hour note', () => {
    const data = makeHourly();
    const m = buildModel(data, FIXTURE_NOW)!;
    const r = readout(m, m.nowIndex, data);
    expect([r.title, r.rel, r.kind, r.obsTo, r.showObserved]).toEqual(['Sat 12 PM', 'now', 'now', '12:45 PM', true]);
    const [temp, dew, precip, wind] = r.rows;
    expect([temp.obs?.text, temp.nws?.text, temp.delta, temp.deltaStrong]).toEqual(['25°', '28°', '−3°', false]);
    expect([dew.obs?.text, dew.nws?.text, dew.delta]).toEqual(['8°', '10°', '−2°']);
    expect([precip.unit, precip.obs?.text, precip.obs?.unit, precip.nws?.text, precip.nws?.unit]).toEqual([null, '0.01', 'in', '0.02', 'in']);
    expect(cellText(wind.obs!)).toBe('SSW 5 G 11');
    expect(cellText(wind.nws!)).toBe('SW 8 G 15');
    expect([wind.unit, wind.delta]).toEqual(['mph', null]);
    expect(r.nws).toMatchObject({ pop: '60%', weather: 'Chance light rain' });
    expect(r.nws.period).toEqual({ amount: '0.12', unit: 'in', range: '10 AM–4 PM', snow: false });
    expect(temp.a11y).toBe('Temperature: observed 25 degrees, NWS 28 degrees, station 3 degrees cooler than NWS.');
    expect(dew.a11y).toContain('station 2 degrees lower than NWS');
    expect(precip.a11y).toBe('Precipitation this hour: observed 0.01 inches, NWS 0.02 inches.');
    expect(wind.a11y).toBe('Wind: observed south-southwest 5 miles per hour gusting 11, NWS southwest 8 miles per hour gusting 15.');
    expect(r.a11yTime).toBe('Saturday 12 PM, now, observed to 12:45 PM');
  });

  it('past hours: relative time, no partial note, missing obs stay null', () => {
    const data = makeHourly();
    const { m, i } = at(data, '2026-12-12T12:00:00Z'); // 4 AM PST
    const r = readout(m, i, data);
    expect([r.title, r.rel, r.kind, r.obsTo]).toEqual(['Sat 4 AM', '8 h ago', 'past', null]);
    expect(r.rows[0].delta).toBe('−3°');
    const gap = makeHourly({ observed: makeHourly().observed!.slice(1) });
    const early = readout(buildModel(gap, FIXTURE_NOW)!, 0, gap); // first hour has no observation
    expect(early.rows[0].obs).toBeNull();
    expect(early.rows[0].delta).toBeNull();
    expect(early.rows[0].a11y).toContain('observed not available');
  });

  it('future hours are NWS only; snowy periods show snowfall', () => {
    const data = makeHourly();
    const { m, i } = at(data, '2026-12-13T01:00:00Z'); // 5 PM Sat PST
    const r = readout(m, i, data);
    expect([r.title, r.rel, r.kind]).toEqual(['Sat 5 PM', 'in 5 h', 'future']);
    expect(r.rows[0]).toMatchObject({ obs: null, delta: null, nws: { text: '30°' } });
    expect(r.rows[0].a11y).toBe('Temperature: NWS 30 degrees.');
    expect(r.snowy).toBe(true);
    expect(r.nws.period).toEqual({ amount: '1.2', unit: 'in', range: '4–10 PM', snow: true });
    expect(r.nws.a11y).toBe('NWS: 60 percent chance, snow likely. 1.2 inches of snow, 4 to 10 PM.');
  });

  it('relative hours', () => {
    const data = makeHourly();
    const m = buildModel(data, FIXTURE_NOW)!;
    expect(relativeHours(m, m.nowIndex - 1)).toEqual({ kind: 'past', rel: '1 h ago' });
    expect(relativeHours(m, m.nowIndex + 36)).toEqual({ kind: 'future', rel: 'in 36 h' });
    expect(readout(m, m.nowIndex - 1, data).a11yTime).toBe('Saturday 11 AM, 1 hour ago');
  });

  it('collapses to label | NWS for the whole session when there is no observed overlay', () => {
    const data = makeHourly({ observed: null });
    const m = buildModel(data, FIXTURE_NOW)!;
    expect(hasObservedOverlay(data, m)).toBe(false);
    for (const idx of [0, m.nowIndex, 40]) {
      const r = readout(m, idx, data);
      expect(r.showObserved).toBe(false);
      expect(r.rows.every((row) => row.delta === null)).toBe(true);
      expect(r.rows[0].a11y).not.toContain('observed');
    }
    expect(hasObservedOverlay(makeHourly({ stationId: null }), buildModel(makeHourly({ stationId: null }), FIXTURE_NOW)!)).toBe(false);
    expect(hasObservedOverlay(makeHourly({ observedStale: true }), buildModel(makeHourly(), FIXTURE_NOW)!)).toBe(true);
  });

  it('no weather text reads "No precipitation"; zero chance is flagged', () => {
    const data = makeHourly();
    const m = buildModel({ ...data, hours: data.hours.map((h) => ({ ...h, pop: 0, weather: null })) }, FIXTURE_NOW)!;
    const r = readout(m, 0, { ...data, precipPeriods: [], snowPeriods: [] });
    expect(r.nws).toMatchObject({ pop: '0%', popZero: true, weather: 'No precipitation', period: null });
  });

  it('uses dashes and nulls for missing data', () => {
    const data = makeHourly();
    const m = buildModel({ ...data, hours: data.hours.slice(0, 40) }, FIXTURE_NOW)!;
    const r = readout(m, m.slots.length - 1, data);
    expect(r.rows.every((row) => row.nws === null && row.obs === null)).toBe(true);
    expect(r.nws.pop).toBe('—');
  });

  it('metric units: mm with one decimal, snow in cm, km/h gust threshold', () => {
    const data = makeHourly({ units: 'm' });
    const m = buildModel(data, FIXTURE_NOW)!;
    const r = readout(m, m.nowIndex, data);
    expect(r.rows[2]).toMatchObject({ unit: null, obs: { text: '<0.1', unit: 'mm' }, nws: { text: '<0.1', unit: 'mm' } });
    expect(r.rows[3].unit).toBe('km/h');
    expect(r.rows[3].obs?.gust).toBeUndefined(); // 11 − 5 = 6 < 8 km/h
    expect(r.nws.period?.unit).toBe('mm');
    const { m: m2, i } = at(data, '2026-12-13T01:00:00Z');
    expect(readout(m2, i, data).nws.period).toMatchObject({ unit: 'cm', snow: true });
  });

  it('British units: mm and cm amounts, mph wind with the mph gust threshold, °C deltas', () => {
    const data = makeHourly({ units: 'h' });
    const m = buildModel(data, FIXTURE_NOW)!;
    const r = readout(m, m.nowIndex, data);
    expect(r.rows[2]).toMatchObject({ obs: { unit: 'mm' }, nws: { unit: 'mm' } });
    expect(r.rows[3].unit).toBe('mph');
    expect(r.rows[3].a11y).toMatch(/miles per hour/);
    expect(r.rows[2].a11y).toMatch(/millimeters/);
    expect(r.nws.period?.unit).toBe('mm');
    const { m: m2, i } = at(data, '2026-12-13T01:00:00Z');
    expect(readout(m2, i, data).nws.period).toMatchObject({ unit: 'cm', snow: true });
    expect(readout(m2, i, data).nws.a11y).toMatch(/centimeters of snow/);
    expect(deltaIsStrong(3, 'h')).toBe(true);
    expect(deltaIsStrong(4, 'e')).toBe(false);
    expect(formatPrecip(0.04, 'h')).toBe('<0.1');
    expect(precipMax(buildModel(makeHourly({ units: 'h' }), FIXTURE_NOW)!, 'h')).toBeGreaterThanOrEqual(1);
  });

  it('speech carries the time line, every row and the NWS line', () => {
    const data = makeHourly();
    const m = buildModel(data, FIXTURE_NOW)!;
    const s = readoutSpeech(readout(m, m.nowIndex, data));
    expect(s).toMatch(/^Saturday 12 PM, now, observed to 12:45 PM\. Temperature: .* Dew point: .* Precipitation this hour: .* Wind: .* NWS: 60 percent/);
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

describe('touchIntent', () => {
  it('is a tap until the finger has moved, then sideways scrubs and vertical scrolls', () => {
    expect(touchIntent('tap', 3, -4)).toBe('tap');
    expect(touchIntent('tap', -12, 5)).toBe('scrub');
    expect(touchIntent('tap', 5, 12)).toBe('scroll');
    expect(touchIntent('tap', 8, 8)).toBe('scroll');
  });

  it('keeps what it decided for the rest of the touch', () => {
    expect(touchIntent('scroll', 80, 12)).toBe('scroll');
    expect(touchIntent('scrub', 12, 80)).toBe('scrub');
  });
});

describe('scrubHaptic', () => {
  // Fixture: slot 12 is now (Sat 12 PM local), slot 24 is Sun midnight.
  const m = buildModel(makeHourly(), FIXTURE_NOW)!;

  it('is null without a change and a tick for an ordinary hour', () => {
    expect(m.nowIndex).toBe(12);
    expect(m.slots[24].local.hour).toBe(0);
    expect(scrubHaptic(m, 5, 5)).toBeNull();
    expect(scrubHaptic(m, 5, 6)).toBe('tick');
    expect(scrubHaptic(m, 13, 12 + 3)).toBe('tick');
  });

  it('marks reaching or passing now and midnight in either direction', () => {
    expect(scrubHaptic(m, 11, 12)).toBe('mark');
    expect(scrubHaptic(m, 13, 12)).toBe('mark');
    expect(scrubHaptic(m, 8, 16)).toBe('mark'); // skipped over now
    expect(scrubHaptic(m, 23, 24)).toBe('mark');
    expect(scrubHaptic(m, 26, 22)).toBe('mark');
  });

  it('does not mark leaving a boundary', () => {
    expect(scrubHaptic(m, 12, 13)).toBe('tick');
    expect(scrubHaptic(m, 24, 23)).toBe('tick');
  });
});

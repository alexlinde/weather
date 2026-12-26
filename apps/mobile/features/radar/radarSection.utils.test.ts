import type { SectionFacts } from '@weather-cloud/shared';
import { describe, expect, it } from '@jest/globals';

import { lngLatToMercator } from './mercator';
import {
  cellsPath,
  clipSegment,
  defaultLine,
  describeLine,
  distanceTicks,
  echoTopM,
  heightToY,
  limitEnd,
  lineMiddle,
  lineQuery,
  MAX_SECTION_KM,
  MIN_SECTION_KM,
  moveLine,
  NO_COVERAGE,
  sampleColumn,
  sampleSection,
  sampleText,
  SECTION_BANDS,
  sectionLengthKm,
  sectionPaths,
  sectionPoint,
  sectionScale,
  yToHeight,
  type SectionTexels,
  levelLabelAt,
  levelPath,
  factsSpoken,
  factsTitle,
  sectionNotes,
} from './radarSection.utils';

const TRUCKEE = { lng: -120.18, lat: 39.33 };
const RENO = { lng: -119.81, lat: 39.53 };
const dbz = (v: number) => (v + 30) * 2;

/** `rows`: levels from the lowest up, one byte per column. */
function texels(heightsM: number[], rows: number[][]): SectionTexels {
  return { data: Uint8Array.from(rows.flat()), width: rows[0].length, height: rows.length, heightsM, lengthKm: 10 };
}

describe('slice line', () => {
  it('measures like the backend (rhumb line)', () => {
    // backend/volume.py section_line gives the same lengths for these.
    expect(sectionLengthKm({ a: { lng: -121, lat: 39 }, b: { lng: -119, lat: 39 } })).toBeCloseTo(172.8, 0);
    expect(sectionLengthKm({ a: { lng: -120, lat: 38 }, b: { lng: -120, lat: 40 } })).toBeCloseTo(222.4, 0);
  });

  it('puts the fractions evenly along the distance, on the straight map line', () => {
    const line = { a: { lng: -121, lat: 37 }, b: { lng: -119, lat: 39 } };
    const p = sectionPoint(line, 0.25);
    expect(sectionLengthKm({ a: line.a, b: p }) / sectionLengthKm(line)).toBeCloseTo(0.25, 6);
    const [a, b, m] = [line.a, line.b, p].map((q) => lngLatToMercator(q.lng, q.lat));
    expect((m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x)).toBeCloseTo(0, 12);
    expect(sectionPoint(line, 1).lng).toBeCloseTo(-119, 9);
  });

  it('keeps a line within the length limits', () => {
    const far = limitEnd(TRUCKEE, { lng: -105, lat: 47 });
    const len = sectionLengthKm({ a: TRUCKEE, b: far });
    expect(len).toBeLessThanOrEqual(MAX_SECTION_KM);
    expect(len).toBeGreaterThan(MAX_SECTION_KM - 5);
    expect(limitEnd(TRUCKEE, RENO)).toEqual(RENO);
    expect(sectionLengthKm(defaultLine(TRUCKEE, 3, 390))).toBeCloseTo(MAX_SECTION_KM, 0);
    expect(sectionLengthKm(defaultLine(TRUCKEE, 16, 390))).toBeCloseTo(MIN_SECTION_KM, 1);
  });

  it('starts level through the point it was opened at, and moves as a whole', () => {
    const line = defaultLine(TRUCKEE, 8, 390);
    expect(line.a.lat).toBeCloseTo(TRUCKEE.lat, 9);
    expect(line.a.lng).toBeLessThan(line.b.lng);
    expect(lineMiddle(line).lng).toBeCloseTo(TRUCKEE.lng, 9);
    const moved = moveLine(line, RENO);
    expect(lineMiddle(moved).lat).toBeCloseTo(RENO.lat, 6);
    expect(lineMiddle(moved).lng).toBeCloseTo(RENO.lng, 6);
    // North (longer per map unit south): a maximum-length line stays legal.
    const long = moveLine(defaultLine({ lng: -100, lat: 45 }, 3, 390), { lng: -100, lat: 28 });
    expect(sectionLengthKm(long)).toBeLessThanOrEqual(MAX_SECTION_KM);
  });

  it('describes the line in the user units', () => {
    const line = { a: { lng: -121, lat: 39 }, b: { lng: -119, lat: 39 } };
    expect(describeLine(line, 'e')).toBe('107 mi, W to E');
    expect(describeLine(line, 'm')).toBe('173 km, W to E');
    expect(describeLine(line, 'h')).toBe('107 mi, W to E');
    expect(lineQuery(line)).toBe('lat1=39.0000&lon1=-121.0000&lat2=39.0000&lon2=-119.0000');
    expect(distanceTicks(172.8, 'e').map((t) => t.label)).toEqual(['25', '50', '75', '100']);
    expect(distanceTicks(172.8, 'm')[0]).toEqual({ t: 50 / 172.8, label: '50' });
  });

  it('clips the drawn line to the screen', () => {
    expect(clipSegment({ x: 10, y: 10 }, { x: 90, y: 90 }, 100, 100, 0)).toEqual([{ x: 10, y: 10 }, { x: 90, y: 90 }]);
    expect(clipSegment({ x: -100, y: 50 }, { x: 300, y: 50 }, 100, 100, 0)).toEqual([{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    expect(clipSegment({ x: -100, y: 500 }, { x: 300, y: 500 }, 100, 100, 0)).toBeNull();
  });
});

describe('slice values', () => {
  const tex = texels([1000, 2000, 4000], [
    [NO_COVERAGE, 0, dbz(20)],
    [0, dbz(40), dbz(30)],
    [0, 0, dbz(50)],
  ]);

  it('blends two levels with echo, else takes the nearer one', () => {
    expect(sampleColumn(tex, 2, 1500)).toBe(dbz(25));
    expect(sampleColumn(tex, 2, 3000)).toBe(dbz(40));
    expect(sampleColumn(tex, 1, 1400)).toBe(0); // nearer the empty level: an echo base is not smeared down
    expect(sampleColumn(tex, 1, 1600)).toBe(dbz(40));
    expect(sampleColumn(tex, 0, 1400)).toBe(NO_COVERAGE);
    expect(sampleColumn(tex, 2, 0)).toBe(dbz(20));
    expect(sampleColumn(tex, 2, 9000)).toBe(dbz(50));
  });

  it('tells ground, blind spot, no echo and echo apart', () => {
    const terrain = [500, 500, 1200];
    expect(sampleSection(tex, terrain, 1, 1100)).toEqual({ kind: 'ground' });
    expect(sampleSection(tex, terrain, 0, 900)).toEqual({ kind: 'blind' });
    expect(sampleSection(tex, terrain, 0, 3000)).toEqual({ kind: 'none' });
    expect(sampleSection(tex, terrain, 1, 2000)).toEqual({ kind: 'echo', dbz: 30 });
    expect(sampleSection(texels([1000], [[dbz(-5)]]), null, 0, 1000)).toEqual({ kind: 'none' });
  });

  it('reads out height above sea level and above the ground', () => {
    expect(sampleText({ kind: 'echo', dbz: 42.4 }, 3048, 1524)).toBe('42 dBZ · 10.0 kft (5.0 above ground)');
    expect(sampleText({ kind: 'blind' }, 3048, null)).toBe('No coverage · 10.0 kft');
    expect(sampleText({ kind: 'ground' }, 100, 1524)).toBe('Ground · 5.0 kft');
  });
});

describe('slice drawing', () => {
  it('scales to the echo top and the ground', () => {
    expect(sectionScale(0, null)).toEqual({ bottomKft: 0, topKft: 20, ticks: [5, 10, 15] });
    // The Sierra: ground from 1500 m to 2900 m.
    expect(sectionScale(0, [1524, 2900])).toMatchObject({ bottomKft: 5, topKft: 20, ticks: [10, 15] });
    expect(sectionScale(8000, null)).toEqual({ bottomKft: 0, topKft: 30, ticks: [10, 20] });
    expect(sectionScale(15000, null).topKft).toBe(60);
    expect(sectionScale(19000, null).topKft).toBe(60);
    const s = sectionScale(0, null);
    expect(yToHeight(heightToY(3000, s, 120), s, 120)).toBeCloseTo(3000);
    expect(heightToY(0, s, 120)).toBe(120);
  });

  it('finds the echo top', () => {
    expect(echoTopM(texels([1000, 2000, 3000], [[0], [dbz(20)], [1]]))).toBe(2000);
    expect(echoTopM(texels([1000], [[1]]))).toBe(0);
  });

  it('joins equal runs into one rectangle', () => {
    const grid = Uint8Array.from([0, 9, 9, 0, 9, 9, 9, 0, 0]);
    expect(cellsPath(grid, 3, 3, 2, 2, (b) => b === 9)).toBe('M2 0h4v4h-4zM0 4h2v2h-2z');
    expect(cellsPath(grid, 3, 3, 2, 2, () => false)).toBe('');
    expect(cellsPath(grid, 3, 3, 2, 2, () => true)).toBe('M0 0h6v6h-6z');
  });

  it('paints the covered area and one path per color step that occurs', () => {
    const tex = texels([1000, 5000], [[NO_COVERAGE, dbz(12)], [0, 0]]);
    const p = sectionPaths(tex, 20, 60, sectionScale(0, null));
    expect(p.echo).toHaveLength(3); // 5, 7.5 and 10 dBZ
    expect(p.echo.every((e) => e.d.startsWith('M10 '))).toBe(true);
    expect(p.seen).not.toBe('');
    expect(new Set(SECTION_BANDS.map((b) => b.color)).size).toBe(SECTION_BANDS.length);
  });
});

describe('freezing level', () => {
  const scale = { ...sectionScale(9000, [1800, 1800, 1800]), bottomKft: 0, topKft: 30 };
  const m = (kft: number) => kft * 304.8;

  it('is a line across the plot, broken where the level is unknown', () => {
    expect(levelPath([m(15), m(15), m(30)], 200, 100, scale)).toBe('M0.0 50.0L100.0 50.0L200.0 0.0');
    expect(levelPath([m(15), null, m(15)], 200, 100, scale)).toBe('M0.0 50.0M200.0 50.0');
    expect(levelPath(new Array(601).fill(m(15)), 200, 100, scale).split('L')).toHaveLength(61);
  });

  it('is named at its point nearest to B above the ground', () => {
    expect(levelLabelAt([2500, 2500, 2500], [1800, 1800, 1800], scale)).toEqual({ t: 1, heightM: 2500 });
    expect(levelLabelAt([2500, 2500, 2500], [1800, 1800, 3000], scale)).toEqual({ t: 0.5, heightM: 2500 });
    expect(levelLabelAt([300, 300, 300], [1800, 1800, 1800], scale)).toBeNull();
    expect(levelLabelAt([null, null, null], null, scale)).toBeNull();
  });
});

describe('facts', () => {
  const none = { overhang: false, bright_band: null, aloft_only: false, terrain_return_suspect: false };
  const facts = (over: Partial<SectionFacts> = {}): SectionFacts => ({
    v: 1,
    max_dbz: 52,
    max_height_m: 750,
    max_agl_m: 600,
    max_dist_km: 42.7,
    top18_m: 4000,
    top30_m: null,
    top50_m: null,
    echo_fraction: 0.44,
    beam_min_agl_m: 200,
    beam_median_agl_m: 500,
    beam_max_agl_m: 950,
    blind_fraction: 0,
    freezing_m: 2015,
    flags: none,
    ...over,
  });
  const notes = (over: Partial<SectionFacts> = {}) => sectionNotes(facts(over)).map((n) => n.text);

  it('puts the strongest echo and the top in one line', () => {
    expect(factsTitle(facts())).toBe('Max 52 dBZ at 2.5 kft · top 13 kft');
    expect(factsTitle(facts({ top18_m: null, max_height_m: null }))).toBe('Max 52 dBZ');
    expect(factsTitle(facts({ max_dbz: null }))).toBe('No echo on this line');
    expect(factsTitle(facts({ max_dbz: null }), true)).toBe('No echo on this line · Reflectivity');
    expect(factsTitle(facts({ max_dbz: null, blind_fraction: 1 }))).toBe('No radar on this line');
    expect(factsSpoken(facts())).toBe('Maximum 52 dBZ at 2.5 thousand feet above sea level, echo top 13 thousand feet');
  });

  it('says where radar starts, as one number when the ends are alike', () => {
    expect(notes()).toEqual(['Radar starts 0.7 to 3.1 kft above ground']);
    expect(notes({ beam_min_agl_m: 200, beam_median_agl_m: 230, beam_max_agl_m: 270 })).toEqual(['Radar starts 0.8 kft above ground']);
    expect(notes({ beam_min_agl_m: 0 })).toEqual(['Radar starts 0 to 3.1 kft above ground']);
    expect(notes({ beam_min_agl_m: null })).toEqual([]);
    expect(notes({ blind_fraction: 0.05 })).toEqual(['Part of this line has no radar']);
    expect(notes({ blind_fraction: 1 })).toEqual(['This line has no radar']);
  });

  it('puts a suspected terrain echo first, the other flags after the beam', () => {
    const all = { overhang: true, bright_band: true, aloft_only: true, terrain_return_suspect: true };
    expect(sectionNotes(facts({ flags: all })).map((n) => n.id)).toEqual(['terrain', 'beam', 'overhang', 'melting', 'aloft']);
    expect(sectionNotes(facts({ flags: all }))[0]).toEqual({ id: 'terrain', text: 'Possible terrain echo, not a storm', warn: true });
    expect(notes({ flags: { ...none, aloft_only: true }, beam_min_agl_m: null })).toEqual(['Echo aloft only, may not reach the ground']);
  });
});

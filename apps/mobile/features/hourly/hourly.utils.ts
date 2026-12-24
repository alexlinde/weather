import type { AmountPeriod, HourlyForecast, HourlyPoint, ObservedHour } from '@weather-cloud/shared';
import type { ColorScheme } from '../../shared/theme/theme';
import {
  MINUS,
  degToCardinal,
  formatTemp,
  imperialMeasures,
  imperialSpeed,
  isoOffsetMinutes,
  localMinutesAt,
  minutesToTimeParts,
  rainUnit,
  snowUnit,
  speedUnit,
  spokenRainUnit,
  spokenSnowUnit,
  spokenSpeedUnit,
  type Units,
} from '../weather/weather.utils';

/** Observed past shown on the chart, and NWS hours ahead. */
export const PAST_HOURS = 12;
export const FUTURE_HOURS = 48;
const HOUR_MS = 3_600_000;

/**
 * Data colors for the chart series (like radar ramps, these are data, not
 * theme roles). Rain uses the `precip` role; observed vs NWS differ by line
 * style, not color.
 */
export const SERIES_COLORS: Record<ColorScheme, { temp: string; dew: string; snow: string }> = {
  dark: { temp: '#ff9f5a', dew: '#5fd3a6', snow: '#c3b5ff' },
  light: { temp: '#c2410c', dew: '#0f7a5a', snow: '#6d4fd6' },
};

/** Dash pattern for NWS lines; observed lines are solid. */
export const NWS_DASH = '5,3';

// ── Time ────────────────────────────────────────────────────────────────────

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface LocalTime {
  ms: number;
  /** Local hour 0–23 at the location (as sent by the backend). */
  hour: number;
  /** "Sat" */
  dow: string;
  /** "2026-12-12" (local date) */
  date: string;
}

/** Parse a backend hour ("2026-12-11T21:00:00-08:00" / "...Z") keeping its local wall time; null when invalid. */
export function parseLocal(iso: string): LocalTime | null {
  const ms = Date.parse(iso);
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):/.exec(iso);
  if (!Number.isFinite(ms) || !m) return null;
  const dow = DAYS[new Date(`${m[1]}T12:00:00Z`).getUTCDay()] ?? '';
  return { ms, hour: parseInt(m[2], 10), dow, date: m[1] };
}

/** "2 PM", "12 AM" */
export function hourLabel(hour: number): string {
  return `${hour % 12 || 12} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/** Short axis label: "6a", "12p". */
export function shortHourLabel(hour: number): string {
  return `${hour % 12 || 12}${hour >= 12 ? 'p' : 'a'}`;
}

/**
 * "3:30 AM" for a UTC ISO time, at the location's UTC offset (taken from the
 * series' own times); null when unknown.
 */
export function localClock(iso: string | null | undefined, offsetMin: number | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = minutesToTimeParts(Math.floor(localMinutesAt(ms, offsetMin ?? 0)));
  return parts ? `${parts.time} ${parts.period}` : null;
}

// ── Model ───────────────────────────────────────────────────────────────────

export interface Slot {
  ms: number;
  local: LocalTime;
  fc: HourlyPoint | null;
  obs: ObservedHour | null;
}

export interface HourlyModel {
  slots: Slot[];
  startMs: number;
  endMs: number;
  nowMs: number;
  /** Index of the slot containing now. */
  nowIndex: number;
  hasObserved: boolean;
}

/**
 * Hour slots from PAST_HOURS before now to FUTURE_HOURS after, each with the
 * NWS hour and the observed hour for the same clock hour (when present).
 * Null when no forecast hour falls inside the window.
 */
export function buildModel(data: HourlyForecast, nowMs: number): HourlyModel | null {
  const fc = new Map<number, { p: HourlyPoint; local: LocalTime }>();
  for (const p of data.hours) {
    const local = parseLocal(p.time);
    if (local) fc.set(local.ms, { p, local });
  }
  const obs = new Map<number, { o: ObservedHour; local: LocalTime }>();
  for (const o of data.observed ?? []) {
    const local = parseLocal(o.time);
    if (local) obs.set(local.ms, { o, local });
  }
  const nowHour = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const startMs = nowHour - PAST_HOURS * HOUR_MS;
  const endMs = nowHour + FUTURE_HOURS * HOUR_MS;
  const slots: Slot[] = [];
  let anyFc = false;
  let hasObserved = false;
  // Local wall time for hours without data: shift from a known hour.
  const ref = [...fc.values()][0]?.local ?? [...obs.values()][0]?.local ?? null;
  for (let ms = startMs; ms <= endMs; ms += HOUR_MS) {
    const f = fc.get(ms);
    const o = obs.get(ms);
    if (f) anyFc = true;
    if (o && ms <= nowMs) hasObserved = true;
    const local = f?.local ?? o?.local ?? shiftLocal(ref, ms);
    slots.push({ ms, local, fc: f?.p ?? null, obs: o && ms <= nowMs ? o.o : null });
  }
  if (!anyFc) return null;
  return { slots, startMs, endMs, nowMs, nowIndex: PAST_HOURS, hasObserved };
}

function shiftLocal(ref: LocalTime | null, ms: number): LocalTime {
  if (!ref) {
    const d = new Date(ms);
    return { ms, hour: d.getUTCHours(), dow: DAYS[d.getUTCDay()] ?? '', date: d.toISOString().slice(0, 10) };
  }
  const hours = Math.round((ms - ref.ms) / HOUR_MS);
  const base = Date.parse(`${ref.date}T00:00:00Z`) + (ref.hour + hours) * HOUR_MS;
  const d = new Date(base);
  return { ms, hour: d.getUTCHours(), dow: DAYS[d.getUTCDay()] ?? '', date: d.toISOString().slice(0, 10) };
}

// ── Scales ──────────────────────────────────────────────────────────────────

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

const NICE_STEPS = [1, 2, 5, 10, 20, 25, 50];

/** Rounded domain and 3–6 ticks covering the values; null without values. */
export function niceScale(values: readonly number[], minSpan = 10): Scale | null {
  if (values.length === 0) return null;
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const step = NICE_STEPS.find((s) => (hi - lo) / s <= 5) ?? 100;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + 1e-9; t += step) ticks.push(t);
  return { min, max, ticks };
}

const num = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/** Temperature + dew point scale over everything drawn (NWS and observed). */
export function tempScale(model: HourlyModel): Scale | null {
  const vals: number[] = [];
  for (const s of model.slots) {
    for (const v of [s.fc?.temp, s.fc?.dewPoint, s.obs?.temp, s.obs?.dewPoint]) if (num(v)) vals.push(v);
  }
  return niceScale(vals);
}

/** Top of the precipitation amount axis (per hour): at least a light-rain rate. */
export function precipMax(model: HourlyModel, units: Units): number {
  const floor = imperialMeasures(units) ? 0.04 : 1;
  let max = floor;
  for (const s of model.slots) {
    for (const v of [s.fc?.precip, s.obs?.precip]) if (num(v) && v > max) max = v;
  }
  return max;
}

/** Top of the wind axis: max of speed and gust (NWS and observed), at least 10 mph / 15 km/h. */
export function windMax(model: HourlyModel, units: Units): number {
  let max = imperialSpeed(units) ? 10 : 15;
  for (const s of model.slots) {
    for (const v of [s.fc?.windSpeed, s.fc?.windGust, s.obs?.windSpeed, s.obs?.windGust]) if (num(v) && v > max) max = v;
  }
  return Math.ceil(max / 5) * 5;
}

/**
 * SVG path through the points, broken at nulls (gaps are not bridged).
 * Empty string when there is nothing to draw.
 */
export function linePath(points: readonly { x: number; y: number | null }[]): string {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (p.y === null || !Number.isFinite(p.y)) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** Slot index for an x offset across the plot (clamped). */
export function slotAt(fraction: number, count: number): number {
  if (count <= 1) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(fraction * (count - 1))));
}

// ── Readout ─────────────────────────────────────────────────────────────────

/** Whole difference of the rounded (displayed) values: obs − NWS. */
export function tempDelta(obs: number, nws: number): number {
  return Math.round(obs) - Math.round(nws);
}

/** "+4°", "−6°", "0°" (explicit plus, U+2212 minus). */
export function formatDelta(d: number): string {
  if (d === 0) return '0°';
  return d > 0 ? `+${d}°` : `${MINUS}${-d}°`;
}

/** Δ is flagged (weight 600, text-1) from 5 °F / 3 °C. */
export function deltaIsStrong(d: number, units: Units): boolean {
  return Math.abs(d) >= (imperialMeasures(units) ? 5 : 3);
}

/** Observed hourly amount or NWS hourly share: 2 decimals (in) / 1 (mm); "0"; "<0.01" / "<0.1" when tiny. */
export function formatPrecip(v: number, units: Units): string {
  if (v <= 0) return '0';
  if (imperialMeasures(units)) return v < 0.005 ? '<0.01' : v.toFixed(2);
  return v < 0.05 ? '<0.1' : v.toFixed(1);
}

/** A gust is only worth showing when it beats the speed by this much (5 mph / 8 km/h). */
export function gustMargin(units: Units): number {
  return imperialSpeed(units) ? 5 : 8;
}

/** A table cell: the text, plus wind parts that are styled apart; `zero` renders in text-2. */
export interface Cell {
  text: string;
  dir?: string;
  gust?: string;
  zero?: boolean;
  /** Unit shown right after the value (precip: "1.1mm"). */
  unit?: string;
}

/** "SSW 12 G 24", "Calm"; null when there is no speed. */
export function windCell(
  speed: number | null | undefined,
  gust: number | null | undefined,
  dir: number | null | undefined,
  units: Units,
): Cell | null {
  if (!num(speed)) return null;
  if (speed < 1) return { text: 'Calm', zero: true };
  const s = Math.round(speed);
  const cell: Cell = { text: String(s) };
  if (num(dir)) cell.dir = degToCardinal(dir);
  if (num(gust) && Math.round(gust) - s >= gustMargin(units)) cell.gust = String(Math.round(gust));
  return cell;
}

/** Plain text of a wind cell ("SSW 12 G 24"). */
export function cellText(c: Cell): string {
  return [c.dir, c.text, c.gust ? `G ${c.gust}` : null].filter(Boolean).join(' ');
}

const precipCell = (v: number | null | undefined, units: Units): Cell | null =>
  num(v) ? { text: formatPrecip(v, units), zero: v <= 0, unit: rainUnit(units) } : null;

const tempCell = (v: number | null | undefined): Cell | null => (num(v) ? { text: formatTemp(v) } : null);

/** Hour range of an amount period, "12–6 AM" / "6 AM–12 PM". */
export function periodRange(startHour: number, hours: number): string {
  const end = (startHour + hours) % 24;
  const a = hourLabel(startHour);
  const b = hourLabel(end);
  const [an, ap] = a.split(' ');
  const [, bp] = b.split(' ');
  return ap === bp && hours < 12 ? `${an}–${b}` : `${a}–${b}`;
}

function findPeriod(periods: readonly AmountPeriod[], ms: number): AmountPeriod | null {
  for (const p of periods) {
    const start = Date.parse(p.start);
    if (Number.isFinite(start) && start <= ms && ms < start + p.hours * HOUR_MS) return p;
  }
  return null;
}

export type ReadoutKind = 'past' | 'now' | 'future';

export interface ReadoutRow {
  key: 'temp' | 'dew' | 'precip' | 'wind';
  label: string;
  /** "in" / "mm" / "mph" / "km/h"; null for temperatures. */
  unit: string | null;
  obs: Cell | null;
  nws: Cell | null;
  /** Δ text (obs − NWS); temperature rows with both values only. */
  delta: string | null;
  deltaStrong: boolean;
  /** Screen-reader sentence for the row. */
  a11y: string;
}

export interface ReadoutNws {
  /** "90%" */
  pop: string;
  popZero: boolean;
  /** Weather text, "No precipitation" without one. */
  weather: string;
  /** The NWS period as issued, with its clock range; null without an amount. */
  period: { amount: string; unit: string; range: string; snow: boolean } | null;
  a11y: string;
}

export interface Readout {
  /** "Sat 4 AM" */
  title: string;
  /** "5 h ago" / "now" / "in 36 h" */
  rel: string;
  kind: ReadoutKind;
  /** "9:42 AM": the now hour's observation is a partial-hour average up to here. */
  obsTo: string | null;
  /** False when there is no observed overlay (the table is label | NWS for the whole session). */
  showObserved: boolean;
  /** The hour's NWS snow amount is positive (the Precip swatch turns snow-colored). */
  snowy: boolean;
  rows: ReadoutRow[];
  nws: ReadoutNws;
  /** Spoken time line. */
  a11yTime: string;
}

/** True when the observed overlay exists with recent hours (stale copies still show). */
export function hasObservedOverlay(data: HourlyForecast, model: HourlyModel): boolean {
  return Boolean(data.stationId) && data.observed !== null && data.observed !== undefined && model.hasObserved;
}

/** "5 h ago", "now", "in 36 h" for a slot index. */
export function relativeHours(model: HourlyModel, index: number): { kind: ReadoutKind; rel: string } {
  if (index === model.nowIndex) return { kind: 'now', rel: 'now' };
  const h = Math.round((model.slots[index].ms - model.slots[model.nowIndex].ms) / HOUR_MS);
  return h < 0 ? { kind: 'past', rel: `${-h} h ago` } : { kind: 'future', rel: `in ${h} h` };
}

const LONG_DOW: Record<string, string> = {
  Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday',
};
const LONG_DIR: Record<string, string> = {
  N: 'north', NNE: 'north-northeast', NE: 'northeast', ENE: 'east-northeast', E: 'east', ESE: 'east-southeast',
  SE: 'southeast', SSE: 'south-southeast', S: 'south', SSW: 'south-southwest', SW: 'southwest', WSW: 'west-southwest',
  W: 'west', WNW: 'west-northwest', NW: 'northwest', NNW: 'north-northwest',
};

const plural = (n: number, one: string, many: string) => `${n === 1 ? one : many}`;
const spokenNum = (n: number) => (n < 0 ? `minus ${-n}` : String(n));

/** Spoken value of a temperature, "minus 6 degrees". */
function spokenTemp(v: number): string {
  const r = Math.round(v);
  return `${spokenNum(r)} ${plural(Math.abs(r), 'degree', 'degrees')}`;
}

function spokenWind(c: Cell, units: Units): string {
  if (c.zero) return 'calm';
  const dir = c.dir ? `${LONG_DIR[c.dir] ?? c.dir} ` : '';
  const unit = spokenSpeedUnit(units);
  return `${dir}${c.text} ${unit}${c.gust ? ` gusting ${c.gust}` : ''}`;
}

function spokenDelta(d: number, cooler: string, warmer: string): string {
  if (d === 0) return 'station matches NWS';
  const n = Math.abs(d);
  return `station ${n} ${plural(n, 'degree', 'degrees')} ${d < 0 ? cooler : warmer} than NWS`;
}

/** One sentence per row: "Temperature: observed 41 degrees, NWS 47 degrees, station 6 degrees cooler than NWS." */
function rowSentence(
  name: string,
  obs: string | null,
  nws: string | null,
  extra: string | null,
  showObserved: boolean,
  kind: ReadoutKind,
): string {
  const parts: string[] = [];
  if (showObserved && kind !== 'future') parts.push(`observed ${obs ?? 'not available'}`);
  parts.push(`NWS ${nws ?? 'not available'}`);
  if (extra) parts.push(extra);
  return `${name}: ${parts.join(', ')}.`;
}

/** The readout for one slot: time line, table cells (obs / NWS / Δ per variable) and the NWS line. */
export function readout(model: HourlyModel, index: number, data: HourlyForecast): Readout {
  const slot = model.slots[index];
  const units = data.units;
  const { fc, obs } = slot;
  const { kind, rel } = relativeHours(model, index);
  const showObserved = hasObservedOverlay(data, model);
  const title = `${slot.local.dow} ${hourLabel(slot.local.hour)}`;
  const obsTo =
    kind === 'now' && showObserved && obs?.obsTime
      ? localClock(obs.obsTime, isoOffsetMinutes(data.hours[0]?.time))
      : null;
  const cmp = showObserved && kind !== 'future';

  const diffRow = (
    key: 'temp' | 'dew',
    label: string,
    o: number | null | undefined,
    n: number | null | undefined,
    cooler: string,
    warmer: string,
  ): ReadoutRow => {
    const d = cmp && num(o) && num(n) ? tempDelta(o, n) : null;
    const extra = d !== null ? spokenDelta(d, cooler, warmer) : null;
    return {
      key,
      label: key === 'temp' ? 'Temp' : 'Dew',
      unit: null,
      obs: tempCell(o),
      nws: tempCell(n),
      delta: d !== null ? formatDelta(d) : null,
      deltaStrong: d !== null && deltaIsStrong(d, units),
      a11y: rowSentence(
        label,
        num(o) ? spokenTemp(o) : null,
        num(n) ? spokenTemp(n) : null,
        extra,
        showObserved,
        kind,
      ),
    };
  };
  const pObs = precipCell(obs?.precip, units);
  const pNws = precipCell(fc?.precip, units);
  const wObs = windCell(obs?.windSpeed, obs?.windGust, obs?.windDir, units);
  const wNws = windCell(fc?.windSpeed, fc?.windGust, fc?.windDir, units);
  const rainU = rainUnit(units);
  const spokenPrecip = (c: Cell | null) => (c ? `${c.text.replace('<', 'under ')} ${spokenRainUnit(units)}` : null);
  const rows: ReadoutRow[] = [
    diffRow('temp', 'Temperature', obs?.temp, fc?.temp, 'cooler', 'warmer'),
    diffRow('dew', 'Dew point', obs?.dewPoint, fc?.dewPoint, 'lower', 'higher'),
    {
      key: 'precip',
      label: 'Precip',
      // The unit is on each value ("1.1mm"), not the label.
      unit: null,
      obs: pObs,
      nws: pNws,
      delta: null,
      deltaStrong: false,
      a11y: rowSentence('Precipitation this hour', spokenPrecip(pObs), spokenPrecip(pNws), null, showObserved, kind),
    },
    {
      key: 'wind',
      label: 'Wind',
      unit: speedUnit(units),
      obs: wObs,
      nws: wNws,
      delta: null,
      deltaStrong: false,
      a11y: rowSentence(
        'Wind',
        wObs ? spokenWind(wObs, units) : null,
        wNws ? spokenWind(wNws, units) : null,
        null,
        showObserved,
        kind,
      ),
    },
  ];
  // The NWS line: chance and weather for the hour, then the period amount as issued (snow when snowy).
  const snowP = findPeriod(data.snowPeriods, slot.ms);
  const rainP = findPeriod(data.precipPeriods, slot.ms);
  let period: ReadoutNws['period'] = null;
  const periodWord = (p: AmountPeriod) => {
    const start = parseLocal(p.start);
    return start ? periodRange(start.hour, p.hours) : null;
  };
  if (snowP && num(snowP.amount) && snowP.amount > 0) {
    const range = periodWord(snowP);
    if (range) period = { amount: snowP.amount.toFixed(1), unit: snowUnit(units), range, snow: true };
  } else if (rainP && num(rainP.amount) && rainP.amount > 0) {
    const range = periodWord(rainP);
    if (range) period = { amount: formatPrecip(rainP.amount, units), unit: rainU, range, snow: false };
  }
  const popN = num(fc?.pop) ? Math.round(fc.pop) : null;
  const weather = fc?.weather ?? 'No precipitation';
  const nwsLine: ReadoutNws = {
    pop: popN !== null ? `${popN}%` : '—',
    popZero: popN === 0,
    weather,
    period,
    a11y: [
      `NWS: ${popN !== null ? `${popN} percent chance` : 'chance not available'}, ${weather.toLowerCase()}.`,
      period
        ? ` ${period.amount} ${period.snow ? `${spokenSnowUnit(units)} of snow` : spokenRainUnit(units)}, ${period.range.replace('–', ' to ')}.`
        : '',
    ].join(''),
  };
  const dow = LONG_DOW[slot.local.dow] ?? slot.local.dow;
  const spokenRel = kind === 'now' ? 'now' : rel.replace(/ h /, ' hours ').replace(/ h$/, ' hours').replace('1 hours', '1 hour');
  const a11yTime = `${dow} ${hourLabel(slot.local.hour)}, ${spokenRel}${obsTo ? `, observed to ${obsTo}` : ''}`;
  return {
    title,
    rel,
    kind,
    obsTo,
    showObserved,
    snowy: (fc?.snow ?? 0) > 0,
    rows,
    nws: nwsLine,
    a11yTime,
  };
}

/** Everything the scrub element speaks for the current hour. */
export function readoutSpeech(r: Readout): string {
  return [`${r.a11yTime}.`, ...r.rows.map((row) => row.a11y), r.nws.a11y].join(' ');
}

/** "NWS REV · updated 3:30 AM" (+ " · offline copy" when stale). */
export function sourceLine(data: HourlyForecast): string {
  const offset = isoOffsetMinutes(data.hours[0]?.time);
  const updated = localClock(data.updateTime, offset);
  return [`NWS ${data.office}`, updated ? `updated ${updated}` : null, data.stale ? 'offline copy' : null]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Why the observed overlay is missing or degraded, or null when it is fine (the station id is in the
 * dashboard header, so the normal case needs no line).
 */
export function observedLine(data: HourlyForecast, hasObserved: boolean): string | null {
  if (!data.stationId) return 'No station for the observed overlay';
  if (!data.observed) return `Observed: ${data.stationId} unavailable`;
  if (!hasObserved) return `Observed: ${data.stationId} · no recent hours`;
  return data.observedStale ? `Observed: ${data.stationId} · offline copy` : null;
}

/**
 * Haptic for a scrub step from hour `prev` to hour `next`: `mark` (stronger) when the step reaches or passes "now" or
 * a local midnight, `tick` for any other change, null when the hour did not change. The hours passed are those after
 * `prev` up to and including `next` (a fast drag can skip slots and must still mark the boundary).
 */
export function scrubHaptic(model: Pick<HourlyModel, 'slots' | 'nowIndex'>, prev: number, next: number): 'mark' | 'tick' | null {
  if (prev === next) return null;
  const [lo, hi] = next > prev ? [prev + 1, next] : [next, prev - 1];
  for (let i = Math.max(0, lo); i <= Math.min(model.slots.length - 1, hi); i++) {
    if (i === model.nowIndex || model.slots[i].local.hour === 0) return 'mark';
  }
  return 'tick';
}

/** Travel (pt) before a touch counts as a drag: less than the page scroll needs to start. */
const DRAG_SLOP = 6;

/** What a touch on the chart has become: still a tap, a sideways scrub, or a vertical swipe (the page's). */
export type TouchIntent = 'tap' | 'scrub' | 'scroll';

/** Intent of a touch that has moved (dx, dy) since it landed. Once decided it keeps for the whole touch. */
export function touchIntent(current: TouchIntent, dx: number, dy: number): TouchIntent {
  if (current !== 'tap' || Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_SLOP) return current;
  return Math.abs(dx) > Math.abs(dy) ? 'scrub' : 'scroll';
}

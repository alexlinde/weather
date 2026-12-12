import type { AmountPeriod, HourlyForecast, HourlyPoint, ObservedHour } from '@weather-cloud/shared';
import type { ColorScheme } from '../../shared/theme/theme';
import {
  MINUS,
  RAIN_UNIT,
  SNOW_UNIT,
  UNIT_LABELS,
  degToCardinal,
  formatTemp,
  isoOffsetMinutes,
  localMinutesAt,
  minutesToTimeParts,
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
  const floor = units === 'e' ? 0.04 : 1;
  let max = floor;
  for (const s of model.slots) {
    for (const v of [s.fc?.precip, s.obs?.precip]) if (num(v) && v > max) max = v;
  }
  return max;
}

/** Top of the wind axis: max of speed and gust (NWS and observed), at least 10 mph / 15 km/h. */
export function windMax(model: HourlyModel, units: Units): number {
  let max = units === 'e' ? 10 : 15;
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

/** Signed whole difference with a typographic minus: "+2°", "−3°", "0°". */
export function formatDiff(a: number, b: number): string {
  const d = Math.round(a) - Math.round(b);
  if (d === 0) return '0°';
  return d > 0 ? `+${d}°` : `${MINUS}${-d}°`;
}

/** Amount text: 2 decimals in inches, 1 in mm / cm; "0" for zero. */
export function formatAmount(v: number, units: Units): string {
  if (v === 0) return '0';
  return v.toFixed(units === 'e' ? 2 : 1);
}

function findPeriod(periods: readonly AmountPeriod[], ms: number): AmountPeriod | null {
  for (const p of periods) {
    const start = Date.parse(p.start);
    if (Number.isFinite(start) && start <= ms && ms < start + p.hours * HOUR_MS) return p;
  }
  return null;
}

/** A run of readout text: numbers are mono, words and units sans. */
export interface ReadoutPart {
  text: string;
  mono: boolean;
}

export interface ReadoutLine {
  label: string;
  parts: ReadoutPart[];
  /** Difference observed − NWS, e.g. "−3°"; null when not both. */
  diff: string | null;
}

export interface Readout {
  /** "Sat · 2 PM", "Now · 2 PM" */
  title: string;
  lines: ReadoutLine[];
}

const sans = (text: string): ReadoutPart => ({ text, mono: false });
const mono = (text: string): ReadoutPart => ({ text, mono: true });

/** Plain text of a readout line (tests, accessibility). */
export function lineText(line: ReadoutLine): string {
  const body = line.parts.map((p) => p.text).join('');
  return line.diff ? `${body} (${line.diff})` : body;
}

/** Join groups of parts with " · ". */
function joinGroups(groups: ReadoutPart[][]): ReadoutPart[] {
  const out: ReadoutPart[] = [];
  groups.forEach((g, i) => {
    if (i > 0) out.push(sans(' · '));
    out.push(...g);
  });
  return out.length ? out : [sans('—')];
}

function pair(obs: number | null | undefined, fc: number | null | undefined): ReadoutPart[] {
  const groups: ReadoutPart[][] = [];
  if (num(obs)) groups.push([sans('obs '), mono(formatTemp(obs))]);
  if (num(fc)) groups.push([sans('NWS '), mono(formatTemp(fc))]);
  return joinGroups(groups);
}

function windParts(
  who: string,
  speed: number | null | undefined,
  gust: number | null | undefined,
  dir: number | null | undefined,
): ReadoutPart[] | null {
  if (!num(speed) && !num(gust)) return null;
  const s = num(speed) ? Math.round(speed) : null;
  const g = num(gust) ? Math.round(gust) : null;
  const out: ReadoutPart[] = [sans(`${who} `)];
  if (num(dir) && (s ?? 0) > 0) out.push(sans(`${degToCardinal(dir)} `));
  out.push(mono(s !== null ? String(s) : '—'));
  if (g !== null && (s === null || g > s)) out.push(sans(' G '), mono(String(g)));
  return out;
}

/** The readout for one slot: time, temperature, dew point, precipitation, wind. */
export function readout(model: HourlyModel, index: number, data: HourlyForecast): Readout {
  const slot = model.slots[index];
  const units = data.units;
  const title = `${index === model.nowIndex ? 'Now' : slot.local.dow} · ${hourLabel(slot.local.hour)}`;
  const { fc, obs } = slot;
  const both = (a: number | null | undefined, b: number | null | undefined) =>
    num(a) && num(b) ? formatDiff(a, b) : null;
  const lines: ReadoutLine[] = [
    { label: 'Temp', parts: pair(obs?.temp, fc?.temp), diff: both(obs?.temp, fc?.temp) },
    { label: 'Dew', parts: pair(obs?.dewPoint, fc?.dewPoint), diff: both(obs?.dewPoint, fc?.dewPoint) },
  ];

  // Precipitation: chance, the NWS period amount as issued (snow when any), observed.
  const precip: ReadoutPart[][] = [];
  if (num(fc?.pop)) precip.push([mono(`${Math.round(fc.pop)}`), sans('%')]);
  const snowP = findPeriod(data.snowPeriods, slot.ms);
  const rainP = findPeriod(data.precipPeriods, slot.ms);
  if (snowP && num(snowP.amount) && snowP.amount > 0) {
    const g = [sans('snow '), mono(snowP.amount.toFixed(1)), sans(` ${SNOW_UNIT[units]} / `), mono(String(snowP.hours)), sans(' h')];
    if (rainP && num(rainP.amount)) g.push(sans(' ('), mono(formatAmount(rainP.amount, units)), sans(` ${RAIN_UNIT[units]} liquid)`));
    precip.push(g);
  } else if (rainP && num(rainP.amount)) {
    precip.push([mono(formatAmount(rainP.amount, units)), sans(` ${RAIN_UNIT[units]} / `), mono(String(rainP.hours)), sans(' h')]);
  }
  if (num(obs?.precip)) precip.push([sans('obs '), mono(formatAmount(obs.precip, units)), sans(` ${RAIN_UNIT[units]}`)]);
  lines.push({ label: 'Precip', parts: joinGroups(precip), diff: null });

  const wind = [
    windParts('obs', obs?.windSpeed, obs?.windGust, obs?.windDir),
    windParts('NWS', fc?.windSpeed, fc?.windGust, fc?.windDir),
  ].filter((g): g is ReadoutPart[] => g !== null);
  const windLine = joinGroups(wind);
  if (wind.length) windLine.push(sans(` ${UNIT_LABELS[units].speed}`));
  lines.push({ label: 'Wind', parts: windLine, diff: null });
  return { title, lines };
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

/** Web: only a mouse leaving the chart resets the readout to now; a finger lift (touch / pen) keeps the tapped hour. */
export function leaveResetsSelection(pointerType: string | undefined): boolean {
  return pointerType === 'mouse';
}

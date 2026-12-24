import type { CurrentObservation, ForecastDay, Units } from '@weather-cloud/shared';

export type { Units } from '@weather-cloud/shared';

/** A MaterialCommunityIcons glyph name (`@expo/vector-icons`). */
export type ConditionIconName =
  | 'weather-tornado'
  | 'weather-hurricane'
  | 'weather-lightning'
  | 'weather-lightning-rainy'
  | 'weather-partly-lightning'
  | 'weather-snowy-rainy'
  | 'weather-rainy'
  | 'weather-pouring'
  | 'weather-partly-rainy'
  | 'weather-snowy'
  | 'weather-snowy-heavy'
  | 'weather-partly-snowy'
  | 'weather-hail'
  | 'weather-dust'
  | 'weather-fog'
  | 'weather-hazy'
  | 'weather-windy'
  | 'snowflake-thermometer'
  | 'weather-cloudy'
  | 'weather-night-partly-cloudy'
  | 'weather-partly-cloudy'
  | 'weather-night'
  | 'weather-sunny'
  | 'thermometer-high'
  | 'thermometer';

/**
 * Weather Company icon code -> condition glyph (MaterialCommunityIcons weather set).
 * Codes: https://developer.weather.com/docs/icon-codes (0-47; 44 is "not available").
 */
export const ICON_CODE_MAP: Readonly<Record<number, ConditionIconName>> = {
  0: 'weather-tornado',
  1: 'weather-hurricane',
  2: 'weather-hurricane',
  3: 'weather-lightning-rainy',
  4: 'weather-lightning-rainy',
  5: 'weather-snowy-rainy',
  6: 'weather-snowy-rainy',
  7: 'weather-snowy-rainy',
  8: 'weather-snowy-rainy',
  9: 'weather-rainy',
  10: 'weather-snowy-rainy',
  11: 'weather-rainy',
  12: 'weather-pouring',
  13: 'weather-snowy',
  14: 'weather-snowy',
  15: 'weather-snowy-heavy',
  16: 'weather-snowy',
  17: 'weather-hail',
  18: 'weather-hail',
  19: 'weather-dust',
  20: 'weather-fog',
  21: 'weather-hazy',
  22: 'weather-hazy',
  23: 'weather-windy',
  24: 'weather-windy',
  25: 'snowflake-thermometer',
  26: 'weather-cloudy',
  27: 'weather-cloudy',
  28: 'weather-cloudy',
  29: 'weather-night-partly-cloudy',
  30: 'weather-partly-cloudy',
  31: 'weather-night',
  32: 'weather-sunny',
  33: 'weather-night',
  34: 'weather-sunny',
  35: 'weather-hail',
  36: 'thermometer-high',
  37: 'weather-partly-lightning',
  38: 'weather-partly-lightning',
  39: 'weather-partly-rainy',
  40: 'weather-pouring',
  41: 'weather-partly-snowy',
  42: 'weather-snowy-heavy',
  43: 'weather-snowy-heavy',
  45: 'weather-rainy',
  46: 'weather-snowy',
  47: 'weather-lightning-rainy',
};

/** Glyph for a Weather Company icon code; null when there is no code. */
export function getWeatherIcon(iconCode: number | null | undefined): ConditionIconName | null {
  if (iconCode === null || iconCode === undefined) return null;
  return ICON_CODE_MAP[iconCode] ?? 'thermometer';
}

export interface TodayCondition {
  icon: ConditionIconName | null;
  phrase: string | null;
  /** Which daypart supplied it. */
  part: 'day' | 'night';
}

/**
 * Condition for "now" from today's forecast: the day part until sunset (the
 * Weather Company drops it, as null, later in the day), then the night part.
 * Null when neither part has anything.
 */
export function todayCondition(
  today: ForecastDay | null | undefined,
  nowMs: number,
): TodayCondition | null {
  if (!today) return null;
  const sunsetMs = parseIsoMs(today.sunset);
  const afterSunset = Number.isFinite(sunsetMs) && nowMs >= sunsetMs;
  const hasDay = today.dayIcon !== null || today.dayPhrase !== null;
  const hasNight = today.nightIcon !== null || today.nightPhrase !== null;
  if (hasDay && (!afterSunset || !hasNight)) {
    return { icon: getWeatherIcon(today.dayIcon), phrase: today.dayPhrase, part: 'day' };
  }
  if (hasNight) {
    return { icon: getWeatherIcon(today.nightIcon), phrase: today.nightPhrase, part: 'night' };
  }
  return null;
}

/**
 * Epoch ms for a Weather Company timestamp such as "2026-12-11T16:37:30-0800"
 * (offset without a colon, which Hermes' Date.parse rejects). NaN when invalid.
 */
export function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return NaN;
  return Date.parse(iso.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
}

/** Show feels-like only when it differs from the temperature by at least 1°. */
export function shouldShowFeelsLike(temp: number | null, feelsLike: number | null): boolean {
  if (feelsLike === null) return false;
  if (temp === null) return true;
  return Math.abs(feelsLike - temp) >= 1;
}

/**
 * "WNW 8 G 15 mph", "Calm", "8 mph" (no direction), or null when there is no
 * speed. Gust is shown only when it exceeds the speed.
 */
export function formatWindSummary(
  wind: Pick<CurrentObservation, 'windSpeed' | 'windGust' | 'windDir'>,
  units: Units,
): string | null {
  const speed = wind.windSpeed;
  if (speed === null) return null;
  const s = Math.round(speed);
  const gust = wind.windGust !== null ? Math.round(wind.windGust) : null;
  if (s === 0 && (gust === null || gust === 0)) return 'Calm';
  const parts: string[] = [];
  if (wind.windDir !== null) parts.push(degToCardinal(wind.windDir));
  parts.push(String(s));
  if (gust !== null && gust > s) parts.push(`G ${gust}`);
  parts.push(speedUnit(units));
  return parts.join(' ');
}

/** Round to `digits` decimals; null stays null. */
export function roundTo(n: number | null | undefined, digits = 0): number | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

const WIND_DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function degToCardinal(deg: number | null): string {
  if (deg === null) return '—';
  return WIND_DIRS[Math.round(deg / 22.5) % 16] ?? '—';
}

export function formatTime(isoString: string | null): string {
  if (!isoString) return '—';
  const match = isoString.match(/[T ](\d{2}):(\d{2})/);
  if (!match) return '—';
  const hours = parseInt(match[1], 10);
  const minutes = match[2];
  const period = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${h12}:${minutes} ${period}`;
}

export function formatDate(isoString: string | null): string {
  if (!isoString) return '—';
  const d = new Date(isoString);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/**
 * Day of month and spoken date of a calendar date as written at the location ("2026-12-24" → 24,
 * "December 24"). Read from the string, never through `Date`: the device's time zone must not shift it.
 * Null when it isn't a calendar date.
 */
export function calendarDate(ymd: string | null | undefined): { day: number; spoken: string } | null {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(ymd ?? '');
  if (!m) return null;
  const month = MONTHS[Number(m[1]) - 1];
  const day = Number(m[2]);
  if (!month || day < 1 || day > 31) return null;
  return { day, spoken: `${month} ${day}` };
}

// ── Units ───────────────────────────────────────────────────────────────────
//
// 'e' imperial, 'm' metric, 'h' British: mph and miles for speed and distance,
// metric for everything else (°C, mm rain, cm snow, hPa). Never branch on
// `units === 'e'` directly: ask per quantity with the helpers below.

/** Every units setting, in the order the settings control lists them. */
export const ALL_UNITS: readonly Units[] = ['e', 'm', 'h'];

/** True for a known units value (persisted state may hold anything). */
export function isUnits(v: unknown): v is Units {
  return v === 'e' || v === 'm' || v === 'h';
}

/** Temperature, rain, snow and pressure are imperial only in 'e'. */
export function imperialMeasures(units: Units): boolean {
  return units === 'e';
}

/** Speed and distance are imperial in 'e' and 'h' (British). */
export function imperialSpeed(units: Units): boolean {
  return units !== 'm';
}

export const tempUnit = (u: Units): '°F' | '°C' => (imperialMeasures(u) ? '°F' : '°C');
export const speedUnit = (u: Units): 'mph' | 'km/h' => (imperialSpeed(u) ? 'mph' : 'km/h');
export const distanceUnit = (u: Units): 'mi' | 'km' => (imperialSpeed(u) ? 'mi' : 'km');
export const rainUnit = (u: Units): 'in' | 'mm' => (imperialMeasures(u) ? 'in' : 'mm');
export const rainRateUnit = (u: Units): 'in/hr' | 'mm/hr' => (imperialMeasures(u) ? 'in/hr' : 'mm/hr');
export const snowUnit = (u: Units): 'in' | 'cm' => (imperialMeasures(u) ? 'in' : 'cm');
export const pressureUnit = (u: Units): 'inHg' | 'hPa' => (imperialMeasures(u) ? 'inHg' : 'hPa');

const KM_PER_MI = 1.609344;

/** A distance (given in miles) in the units' distance unit: 1 decimal under 10, whole above ("3.5 mi", "12 km"). */
export function formatDistance(miles: number, u: Units): string {
  const v = imperialSpeed(u) ? miles : miles * KM_PER_MI;
  return `${v < 10 ? v.toFixed(1) : String(Math.round(v))} ${distanceUnit(u)}`;
}

/** Spoken (screen reader) unit names. */
export const spokenTempUnit = (u: Units): string => (imperialMeasures(u) ? 'degrees Fahrenheit' : 'degrees Celsius');
export const spokenSpeedUnit = (u: Units): string => (imperialSpeed(u) ? 'miles per hour' : 'kilometers per hour');
export const spokenDistanceUnit = (u: Units): string => (imperialSpeed(u) ? 'miles' : 'kilometers');
export const spokenRainUnit = (u: Units): string => (imperialMeasures(u) ? 'inches' : 'millimeters');
export const spokenSnowUnit = (u: Units): string => (imperialMeasures(u) ? 'inches' : 'centimeters');

/** Decimals for rain amounts and rates (2 in inches, 1 in mm). */
export const rainDecimals = (u: Units): number => (imperialMeasures(u) ? 2 : 1);
/** Decimals for pressure (2 in inHg, 1 in hPa). */
export const pressureDecimals = (u: Units): number => (imperialMeasures(u) ? 2 : 1);

export interface UnitLabels {
  temp: '°F' | '°C';
  speed: 'mph' | 'km/h';
  distance: 'mi' | 'km';
  pressure: 'inHg' | 'hPa';
  precip: 'in' | 'mm';
  precipRate: 'in/hr' | 'mm/hr';
  snow: 'in' | 'cm';
}

/** All display unit labels for a units setting. */
export function unitLabels(u: Units): UnitLabels {
  return {
    temp: tempUnit(u),
    speed: speedUnit(u),
    distance: distanceUnit(u),
    pressure: pressureUnit(u),
    precip: rainUnit(u),
    precipRate: rainRateUnit(u),
    snow: snowUnit(u),
  };
}

// ── Formatting ──────────────────────────────────────────────────────────────

/** U+2212 MINUS SIGN: typographic minus for negative values. */
export const MINUS = '\u2212';

/** Rounded integer with a typographic minus ("−6"); "—" for null. */
export function formatSigned(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const r = Math.round(n);
  return r < 0 ? `${MINUS}${-r}` : String(r === 0 ? 0 : r);
}

/** Rounded temperature with a degree sign and typographic minus ("−6°"); "—" for null. */
export function formatTemp(n: number | null | undefined): string {
  const s = formatSigned(n);
  return s === '—' ? s : `${s}°`;
}

/** "7:10" / "AM" parts of a local time (no Date parsing: the offset is kept as sent); null when invalid. */
export function formatTimeParts(isoString: string | null | undefined): { time: string; period: 'AM' | 'PM' } | null {
  const t = formatTime(isoString ?? null);
  if (t === '—') return null;
  const [time, period] = t.split(' ');
  return { time, period: period as 'AM' | 'PM' };
}

/** "just now", "7 min ago", "2 h ago" since an observation epoch (s); null when unknown. */
export function observationAge(epochS: number | null | undefined, nowMs: number): string | null {
  if (epochS === null || epochS === undefined || !Number.isFinite(epochS)) return null;
  const min = Math.floor((nowMs - epochS * 1000) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} h ago`;
}

// ── Hero: observation column and data strip ─────────────────────────────────

export interface ObsLines {
  /** Wind value ("SW 8 G 15", "Calm") and its unit ("km/h", null for calm); null without a sensor. */
  wind: { value: string; unit: string | null } | null;
  /** Feels-like ("2°"), only when ≥ 1° off the temperature. */
  feels: string | null;
  /** `fallbackFrom`: the pinned station that isn't reporting (this obs is from a nearby one instead). */
  station: { id: string; distance: string | null; age: string | null; fallbackFrom: string | null };
}

/** The hero's observation column: wind (value/unit split), feels-like, station line. */
export function obsLines(
  current: Pick<
    CurrentObservation,
    | 'windSpeed'
    | 'windGust'
    | 'windDir'
    | 'temp'
    | 'feelsLike'
    | 'stationId'
    | 'observationEpoch'
    | 'distanceMi'
    | 'fallbackFrom'
  >,
  units: Units,
  nowMs: number,
): ObsLines {
  const summary = formatWindSummary(current, units);
  const unit = speedUnit(units);
  let wind: ObsLines['wind'] = null;
  if (summary === 'Calm') wind = { value: 'Calm', unit: null };
  else if (summary) wind = { value: summary.slice(0, -(unit.length + 1)), unit };
  return {
    wind,
    feels:
      shouldShowFeelsLike(current.temp, current.feelsLike) && current.feelsLike !== null
        ? formatTemp(current.feelsLike)
        : null,
    station: {
      id: current.stationId,
      distance: typeof current.distanceMi === 'number' ? formatDistance(current.distanceMi, units) : null,
      age: observationAge(current.observationEpoch, nowMs),
      fallbackFrom: current.fallbackFrom ? current.fallbackFrom : null,
    },
  };
}

export type PressureTrend = 'rising' | 'falling' | 'steady';

export interface StripCell {
  key: 'dew' | 'rh' | 'pressure' | 'rain' | 'total';
  /** Caption label, no unit ("Baro", "Rain (hr)"). */
  label: string;
  /** Mono value; null renders "—" (keeps the column). */
  value: string | null;
  /** Unit shown after the value in caption size ("inHg", "mm"); omitted for Dew / RH. */
  unit?: string;
  trend?: PressureTrend | null;
}

/**
 * The hero's data strip, fixed columns: dew, RH, pressure (+ tendency), rain
 * rate, UV. Null sensors keep their cell (shown as "—") so the columns never
 * shift; UV is the last column and is dropped when null.
 */
export function stripCells(
  current: Pick<CurrentObservation, 'dewPoint' | 'humidity' | 'pressure' | 'precipRate' | 'precipTotal'>,
  units: Units,
  opts: { trend?: PressureTrend | null } = {},
): StripCell[] {
  const l = unitLabels(units);
  const rd = rainDecimals(units);
  const cells: StripCell[] = [
    { key: 'dew', label: 'Dew', value: current.dewPoint !== null ? formatTemp(current.dewPoint) : null },
    { key: 'rh', label: 'RH', value: current.humidity !== null ? `${Math.round(current.humidity)}%` : null },
    {
      key: 'pressure',
      label: 'Baro',
      // hPa rounds to whole numbers so value + unit + trend fit the 96 pt column.
      value:
        current.pressure !== null
          ? current.pressure.toFixed(imperialMeasures(units) ? pressureDecimals(units) : 0)
          : null,
      unit: l.pressure,
      trend: current.pressure !== null ? (opts.trend ?? null) : null,
    },
    {
      key: 'rain',
      label: 'Rain (hr)',
      value: current.precipRate !== null ? Math.max(0, current.precipRate).toFixed(rd) : null,
      unit: l.precip,
    },
    {
      key: 'total',
      // The station's since-midnight total, not a rolling 24 h.
      label: 'Rain (today)',
      value: current.precipTotal !== null ? Math.max(0, current.precipTotal).toFixed(rd) : null,
      unit: l.precip,
    },
  ];
  return cells;
}

// ── 5-day range bars ────────────────────────────────────────────────────────

export interface RangeScale {
  min: number;
  max: number;
}

/** Shared scale for the 5-day high–low bars (all lows/highs), or null without data. */
export function rangeScale(days: readonly Pick<ForecastDay, 'tempHigh' | 'tempLow'>[]): RangeScale | null {
  const vals: number[] = [];
  for (const d of days) {
    if (d.tempHigh !== null) vals.push(d.tempHigh);
    if (d.tempLow !== null) vals.push(d.tempLow);
  }
  if (vals.length === 0) return null;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  return max > min ? { min, max } : { min: min - 1, max: max + 1 };
}

/**
 * Left offset and width of one day's bar as fractions (0–1) of the track. A
 * missing end (e.g. today's high after the day part drops) collapses to the
 * other one.
 */
export function rangeBar(
  day: Pick<ForecastDay, 'tempHigh' | 'tempLow'>,
  scale: RangeScale,
): { left: number; width: number } | null {
  const lo = day.tempLow ?? day.tempHigh;
  const hi = day.tempHigh ?? day.tempLow;
  if (lo === null || hi === null) return null;
  const span = scale.max - scale.min;
  const clamp = (v: number) => Math.max(0, Math.min(1, (v - scale.min) / span));
  const a = clamp(Math.min(lo, hi));
  const b = clamp(Math.max(lo, hi));
  return { left: a, width: Math.max(b - a, 0.02) };
}

/** Precip chance (%) from which rain is "in play": the 5-day rows hide lower values, the Today rows mute them. */
export const PRECIP_SIGNIFICANT_PCT = 20;

/** Precip chance worth showing on a 5-day row (≥ 20 %): the higher of day/night, else null. */
export function significantPrecip(
  day: Pick<ForecastDay, 'dayPrecipChance' | 'nightPrecipChance'>,
  threshold = PRECIP_SIGNIFICANT_PCT,
): number | null {
  const p = Math.max(day.dayPrecipChance ?? -1, day.nightPrecipChance ?? -1);
  return p >= threshold ? Math.round(p) : null;
}

// ── Today block ─────────────────────────────────────────────────────────────

export interface ForecastRow {
  /** Which day part the row shows (stable: keys and test ids). */
  part: 'today' | 'tonight' | 'tomorrow';
  /** Shown label: "Today", "Tonight", or tomorrow's 3-letter day name ("Sat"). */
  label: string;
  /** Spoken label: as `label`, but tomorrow's full day name ("Saturday"). */
  spokenLabel: string;
  icon: ConditionIconName | null;
  phrase: string | null;
  /** Precip chance (%), null when 0 or unknown (the cell stays, blank). */
  precip: number | null;
  temp: { kind: 'H' | 'L'; value: string } | null;
  /** Forecast amount for the part: snow when any is forecast (range as given), else rain; null when none. */
  amount: PrecipAmount | null;
  /** The whole row as one screen-reader sentence ("Tonight: Snow, low minus 6 degrees, 20 percent chance of precipitation, snow 1 to 3 inches"). */
  spoken: string;
}

export interface PrecipAmount {
  kind: 'rain' | 'snow';
  /** "0.25", "1–3", "<1", "~1" */
  value: string;
  /** "in" / "mm" for rain, "in" / "cm" for snow. */
  unit: string;
}

/** Rain amount text: 2 decimals in inches, 1 in mm; null for none. */
export function formatRain(v: number | null | undefined, units: Units): string | null {
  if (v === null || v === undefined || !(v > 0)) return null;
  return v.toFixed(rainDecimals(units));
}

/** Snow depth text (in / cm, 1 decimal); null for none. */
export function formatSnow(v: number | null | undefined): string | null {
  if (v === null || v === undefined || !(v > 0)) return null;
  return v.toFixed(1);
}

/** The forecast's snow range compacted: "< 1" → "<1", "~ 1" → "~1", "1-3" → "1–3"; null when blank. */
export function formatSnowRange(r: string | null | undefined): string | null {
  const t = (r ?? '').trim();
  if (!t) return null;
  return t.replace(/\s+/g, '').replace(/(\d)-(\d)/, '$1–$2');
}

/**
 * One amount for a day part: snow when any is forecast (the range when the
 * forecast gives one, else the depth), otherwise rain; null when neither.
 */
export function partAmount(
  rain: number | null | undefined,
  snow: number | null | undefined,
  snowRange: string | null | undefined,
  units: Units,
): PrecipAmount | null {
  const sn = formatSnow(snow);
  if (sn !== null) return { kind: 'snow', value: formatSnowRange(snowRange) ?? sn, unit: snowUnit(units) };
  const rn = formatRain(rain, units);
  return rn !== null ? { kind: 'rain', value: rn, unit: rainUnit(units) } : null;
}

const SPOKEN_AMOUNT_UNIT: Record<string, string> = { in: 'inches', mm: 'millimeters', cm: 'centimeters' };

/** An amount as speech: "rain 0.25 inches", "snow 1 to 3 inches", "snow less than 1 centimeters", "snow about 1 inches". */
export function spokenAmount(a: PrecipAmount): string {
  const value = a.value
    .replace(/^</, 'less than ')
    .replace(/^~/, 'about ')
    .replace(/(\d)–(\d)/, '$1 to $2');
  return `${a.kind} ${value} ${SPOKEN_AMOUNT_UNIT[a.unit] ?? a.unit}`;
}

/**
 * Text advances (pt, SF Pro at the 13 pt label size with tabular figures; units at the 12 pt caption size
 * with their leading space) used to size the Today rows' amount column. Other platform fonts are narrower.
 */
const AMOUNT_ADVANCE = { digit: 8.2, point: 3.8, unit: { in: 13.4, mm: 24.3, cm: 20.6 } as Record<string, number> };
/** Snowflake glyph (12) + gap (2) in front of a snow amount. */
export const SNOW_MARK_WIDTH = 14;
/** Amount column of the Today rows at the default text size: holds "12.5 mm" and "❄ 1–3 in" with a 7 pt gutter. */
export const AMOUNT_COLUMN_MIN = 60;
const AMOUNT_GUTTER = 7;

/** Drawn width (pt, default text size) of one amount: snow mark, value, unit. */
export function amountWidth(a: PrecipAmount): number {
  let w = a.kind === 'snow' ? SNOW_MARK_WIDTH : 0;
  for (const ch of a.value) w += ch === '.' ? AMOUNT_ADVANCE.point : AMOUNT_ADVANCE.digit;
  return w + (AMOUNT_ADVANCE.unit[a.unit] ?? 24.3);
}

/**
 * Width (pt, default text size) of the Today rows' amount column, shared by the rows so they stay aligned:
 * 0 when no row has an amount (the condition moves up to the chance), else `AMOUNT_COLUMN_MIN`, or wider
 * when an amount needs it (two-digit snow ranges: "15–25 cm").
 */
export function amountColumnWidth(rows: readonly Pick<ForecastRow, 'amount'>[]): number {
  let w = 0;
  for (const r of rows) {
    if (r.amount) w = Math.max(w, AMOUNT_COLUMN_MIN, Math.ceil(amountWidth(r.amount) + AMOUNT_GUTTER));
  }
  return w;
}

const pct = (p: number | null | undefined) => (p !== null && p !== undefined && p > 0 ? Math.round(p) : null);

/** One forecast row; `tempValue` is the raw high / low the `kind` labels. */
function forecastRow(
  r: Omit<ForecastRow, 'temp' | 'spoken'>,
  kind: 'H' | 'L',
  tempValue: number | null,
): ForecastRow {
  const spoken = [
    r.phrase,
    tempValue !== null ? `${kind === 'H' ? 'high' : 'low'} ${formatSigned(tempValue).replace(MINUS, 'minus ')} degrees` : null,
    r.precip !== null ? `${r.precip} percent chance of precipitation` : null,
    r.amount ? spokenAmount(r.amount) : null,
  ].filter(Boolean);
  return {
    ...r,
    temp: tempValue !== null ? { kind, value: formatTemp(tempValue) } : null,
    spoken: spoken.length > 0 ? `${r.spokenLabel}: ${spoken.join(', ')}` : r.spokenLabel,
  };
}

/**
 * The two forecast rows under the hairline: Today (day part, high) + Tonight
 * (night part, low) until sunset; after sunset (or once the day part has been
 * dropped) Tonight + tomorrow (`forecast[1]` day part, its high), labelled
 * with its 3-letter day name.
 */
export function forecastRows(forecast: readonly ForecastDay[], nowMs: number, units: Units = 'e'): ForecastRow[] {
  const today = forecast[0];
  if (!today) return [];
  const sunsetMs = parseIsoMs(today.sunset);
  const afterSunset = Number.isFinite(sunsetMs) && nowMs >= sunsetMs;
  const hasDay = today.dayIcon !== null || today.dayPhrase !== null;
  const tonight = forecastRow(
    {
      part: 'tonight',
      label: 'Tonight',
      spokenLabel: 'Tonight',
      icon: getWeatherIcon(today.nightIcon),
      phrase: today.nightPhrase,
      precip: pct(today.nightPrecipChance),
      amount: partAmount(today.nightRain, today.nightSnow, today.nightSnowRange, units),
    },
    'L',
    today.tempLow,
  );
  const hasNight = tonight.icon !== null || tonight.phrase !== null;
  if (!afterSunset && hasDay) {
    const day = forecastRow(
      {
        part: 'today',
        label: 'Today',
        spokenLabel: 'Today',
        icon: getWeatherIcon(today.dayIcon),
        phrase: today.dayPhrase,
        precip: pct(today.dayPrecipChance),
        amount: partAmount(today.dayRain, today.daySnow, today.daySnowRange, units),
      },
      'H',
      today.tempHigh,
    );
    return hasNight ? [day, tonight] : [day];
  }
  const rows: ForecastRow[] = hasNight ? [tonight] : [];
  const next = forecast[1];
  if (next && (next.dayIcon !== null || next.dayPhrase !== null)) {
    rows.push(
      forecastRow(
        {
          // The day name, not "Tomorrow": that is wider than the 64 pt label column.
          part: 'tomorrow',
          label: next.dayOfWeek ? next.dayOfWeek.slice(0, 3) : 'Tmrw',
          spokenLabel: next.dayOfWeek || 'Tomorrow',
          icon: getWeatherIcon(next.dayIcon),
          phrase: next.dayPhrase,
          precip: pct(next.dayPrecipChance),
          amount: partAmount(next.dayRain, next.daySnow, next.daySnowRange, units),
        },
        'H',
        next.tempHigh,
      ),
    );
  }
  return rows;
}

export type MoonIconName =
  | 'moon-new'
  | 'moon-waxing-crescent'
  | 'moon-first-quarter'
  | 'moon-waxing-gibbous'
  | 'moon-full'
  | 'moon-waning-gibbous'
  | 'moon-last-quarter'
  | 'moon-waning-crescent';

/** Moon glyph for a Weather Company phase name ("Waxing Crescent", "Full Moon", …); new moon when unknown. */
export function moonIcon(phase: string | null | undefined): MoonIconName {
  const p = (phase ?? '').toLowerCase();
  if (p.includes('full')) return 'moon-full';
  if (p.includes('first')) return 'moon-first-quarter';
  if (p.includes('last') || p.includes('third')) return 'moon-last-quarter';
  const waxing = p.includes('waxing');
  const waning = p.includes('waning');
  if (p.includes('crescent')) return waning ? 'moon-waning-crescent' : 'moon-waxing-crescent';
  if (p.includes('gibbous')) return waning ? 'moon-waning-gibbous' : 'moon-waxing-gibbous';
  if (waxing) return 'moon-waxing-crescent';
  if (waning) return 'moon-waning-crescent';
  return 'moon-new';
}

/** "Waxing Crescent" -> "Waxing crescent" (UI sentence case). */
export function sentenceCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

export interface MoonTimes {
  /** Local time parts, or null when the moon does not rise that day. */
  rise: { time: string; period: 'AM' | 'PM' } | null;
  set: { time: string; period: 'AM' | 'PM' } | null;
  /** Phase in sentence case. */
  phase: string | null;
  icon: MoonIconName;
}

/**
 * Moonrise / moonset for a forecast day. Null when the backend sent neither
 * field (older API); a day without one of the events keeps the other.
 */
export function moonTimes(
  day: Pick<ForecastDay, 'moonrise' | 'moonset' | 'moonPhase'> | null | undefined,
): MoonTimes | null {
  if (!day || (day.moonrise === undefined && day.moonset === undefined)) return null;
  return {
    rise: formatTimeParts(day.moonrise),
    set: formatTimeParts(day.moonset),
    phase: day.moonPhase ? sentenceCase(day.moonPhase) : null,
    icon: moonIcon(day.moonPhase),
  };
}

// ── Next full moon (computed; the forecast has none) ────────────────────────

/** TT − UT (Delta T), seconds: about 69–70 s in the 2020s. */
const DELTA_T_S = 70;

/**
 * UTC time (ms) of the full moon of lunation `n` (the one after the new moon
 * `n` lunations after January 2000): Meeus, Astronomical Algorithms ch. 49,
 * main periodic terms; good to a few minutes.
 */
function fullMoonMs(n: number): number {
  const k = n + 0.5;
  const T = k / 1236.85;
  const rad = Math.PI / 180;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = (2.5534 + 29.1053567 * k - 0.0000014 * T * T) * rad; // sun's anomaly
  const P = (201.5643 + 385.81693528 * k + 0.0107582 * T * T) * rad; // moon's anomaly
  const F = (160.7108 + 390.67050284 * k - 0.0016118 * T * T) * rad; // latitude argument
  const node = (124.7746 - 1.56375588 * k + 0.0020672 * T * T) * rad;
  const jde =
    2451550.09766 +
    29.530588861 * k +
    0.00015437 * T * T -
    0.40614 * Math.sin(P) +
    0.17302 * E * Math.sin(M) +
    0.01614 * Math.sin(2 * P) +
    0.01043 * Math.sin(2 * F) +
    0.00734 * E * Math.sin(P - M) -
    0.00515 * E * Math.sin(P + M) +
    0.00209 * E * E * Math.sin(2 * M) -
    0.00111 * Math.sin(P - 2 * F) -
    0.00057 * Math.sin(P + 2 * F) +
    0.00056 * E * Math.sin(2 * P + M) -
    0.00042 * Math.sin(3 * P) +
    0.00042 * E * Math.sin(M + 2 * F) +
    0.00038 * E * Math.sin(M - 2 * F) -
    0.00024 * E * Math.sin(2 * P - M) -
    0.00017 * Math.sin(node);
  return (jde - 2440587.5) * 86400000 - DELTA_T_S * 1000;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export interface FullMoon {
  /** The instant (UTC ms). */
  ms: number;
  /** Calendar date at the location: "Jan 22" and "January 22". */
  short: string;
  spoken: string;
}

/**
 * The full moon on the location's current calendar day (all day, also after the
 * instant) or the next one, dated at a UTC offset (minutes). The offset is
 * today's: across a DST change a full moon within an hour of midnight can be a
 * day off.
 */
export function nextFullMoon(nowMs: number, offsetMin: number): FullMoon {
  const localDay = (ms: number) => Math.floor((ms + offsetMin * 60000) / 86400000);
  // Start a lunation or two early, then step forward.
  let n = Math.floor((nowMs - Date.UTC(2000, 0, 6)) / (29.530588861 * 86400000)) - 2;
  let ms = fullMoonMs(n);
  while (localDay(ms) < localDay(nowMs)) ms = fullMoonMs(++n);
  const date = new Date(localDay(ms) * 86400000);
  const month = MONTHS[date.getUTCMonth()];
  const day = date.getUTCDate();
  return { ms, short: `${month.slice(0, 3)} ${day}`, spoken: `${month} ${day}` };
}

// ── Sun & moon dial ─────────────────────────────────────────────────────────

/** Minutes after local midnight from an ISO time ("…T07:10:50-0800" → 430); null when absent. */
export function isoLocalMinutes(iso: string | null | undefined): number | null {
  const m = iso ? /[T ](\d{2}):(\d{2})/.exec(iso) : null;
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

/** UTC offset in minutes from an ISO time ("-0800" / "-08:00" / "Z"); null when absent. */
export function isoOffsetMinutes(iso: string | null | undefined): number | null {
  if (!iso) return null;
  if (/Z$/.test(iso)) return 0;
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(iso);
  if (!m) return null;
  return (m[1] === '-' ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
}

/**
 * Dial angle (degrees clockwise from the top) for a time of day: noon at the
 * top, midnight at the bottom, so sunrise sits on the left and sunset on the right.
 */
export function dialAngle(minutes: number): number {
  return (((minutes / 1440) * 360 + 180) % 360 + 360) % 360;
}

export interface SunMoonDial {
  sunrise: number | null;
  sunset: number | null;
  moonrise: number | null;
  moonset: number | null;
  /** The location's current time of day (from the forecast's UTC offset), or null without one. */
  now: number | null;
}

/** Today's sun and moon events as minutes after local midnight, plus "now" at the location. */
export function sunMoonDial(
  day: Pick<ForecastDay, 'sunrise' | 'sunset' | 'moonrise' | 'moonset'> | null | undefined,
  nowMs: number,
): SunMoonDial {
  const offset = isoOffsetMinutes(day?.sunrise) ?? isoOffsetMinutes(day?.sunset);
  const now = offset === null ? null : ((((nowMs / 60000 + offset) % 1440) + 1440) % 1440);
  return {
    sunrise: isoLocalMinutes(day?.sunrise),
    sunset: isoLocalMinutes(day?.sunset),
    moonrise: isoLocalMinutes(day?.moonrise),
    moonset: isoLocalMinutes(day?.moonset),
    now,
  };
}

// ── Twilight (computed; the forecast has no twilight times) ─────────────────

const RAD = Math.PI / 180;

/**
 * UTC times (ms) when the sun's centre crosses `altitudeDeg` on the calendar
 * date `ymd` ("2026-12-11") at a location: the sunrise equation with the
 * equation of time (NOAA-grade, about a minute). -6 = civil twilight
 * (first / last light), -0.833 = sunrise / sunset. Null for an event that does
 * not happen that day (polar day or night).
 */
export function solarCrossings(
  ymd: string,
  lat: number,
  lon: number,
  altitudeDeg: number,
): { rise: number | null; set: number | null } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return { rise: null, set: null };
  const noonUtcMs = Date.UTC(+m[1], +m[2] - 1, +m[3], 12);
  const n = Math.round(noonUtcMs / 86400000 + 2440587.5 - 2451545.0 + 0.0008);
  const jStar = n - lon / 360;
  const M = ((357.5291 + 0.98560028 * jStar) % 360) * RAD;
  const C = 1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M);
  const lambda = ((M / RAD + C + 180 + 102.9372) % 360) * RAD;
  const jTransit = 2451545.0 + jStar + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * lambda);
  const sinDec = Math.sin(lambda) * Math.sin(23.4397 * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosW = (Math.sin(altitudeDeg * RAD) - Math.sin(lat * RAD) * sinDec) / (Math.cos(lat * RAD) * cosDec);
  if (cosW < -1 || cosW > 1) return { rise: null, set: null };
  const w = Math.acos(cosW) / RAD;
  const toMs = (j: number) => (j - 2440587.5) * 86400000;
  return { rise: toMs(jTransit - w / 360), set: toMs(jTransit + w / 360) };
}

/** Minutes after local midnight for a UTC time at a UTC offset (minutes). */
export function localMinutesAt(utcMs: number, offsetMin: number): number {
  return (((utcMs / 60000 + offsetMin) % 1440) + 1440) % 1440;
}

/** "6:42" + "AM" for minutes after midnight (rounded to the minute). */
export function minutesToTimeParts(minutes: number | null): { time: string; period: 'AM' | 'PM' } | null {
  if (minutes === null) return null;
  const total = Math.round(minutes) % 1440;
  const h = Math.floor(total / 60);
  const mm = String(total % 60).padStart(2, '0');
  return { time: `${h % 12 || 12}:${mm}`, period: h >= 12 ? 'PM' : 'AM' };
}

/** First and last light (civil twilight) at the location, as local minutes; null when unknown. */
export function civilTwilight(
  day: Pick<ForecastDay, 'validDate' | 'sunrise' | 'sunset'> | null | undefined,
  lat: number | null | undefined,
  lon: number | null | undefined,
): { firstLight: number | null; lastLight: number | null } {
  const offset = isoOffsetMinutes(day?.sunrise) ?? isoOffsetMinutes(day?.sunset);
  const ymd = day?.sunrise?.slice(0, 10) ?? day?.validDate;
  if (!day || lat == null || lon == null || offset === null || !ymd) return { firstLight: null, lastLight: null };
  const c = solarCrossings(ymd, lat, lon, -6);
  return {
    firstLight: c.rise === null ? null : localMinutesAt(c.rise, offset),
    lastLight: c.set === null ? null : localMinutesAt(c.set, offset),
  };
}

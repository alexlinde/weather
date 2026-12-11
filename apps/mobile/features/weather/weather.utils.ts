import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';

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
  parts.push(UNIT_LABELS[units].speed);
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

export const UNIT_LABELS = {
  e: { temp: '°F', speed: 'mph', pressure: 'inHg', precip: 'in', precipRate: 'in/hr' },
  m: { temp: '°C', speed: 'km/h', pressure: 'hPa', precip: 'mm', precipRate: 'mm/hr' },
} as const;

export type Units = 'e' | 'm';

import type { NowcastIntensity, NowcastPrecipType, NowcastResponse, NowcastStep } from '@weather-cloud/shared';

/** dBZ mapped to the chart's full bar height (and the floor of the scale). */
export const DBZ_FLOOR = 10;
export const DBZ_CEIL = 55;

const RAIN_COLORS: Record<Exclude<NowcastIntensity, 'none'>, string> = {
  light: '#3fae49',
  moderate: '#f5c842',
  heavy: '#e5533d',
};

const SNOW_COLORS: Record<Exclude<NowcastIntensity, 'none'>, string> = {
  light: '#9ecbff',
  moderate: '#5a9bff',
  heavy: '#b07cff',
};

export const DRY_COLOR = '#444444';

export function intensityColor(intensity: NowcastIntensity, type: NowcastPrecipType | null): string {
  if (intensity === 'none') return DRY_COLOR;
  return (type === 'snow' ? SNOW_COLORS : RAIN_COLORS)[intensity];
}

/** Bar height as a fraction of the chart (0 for dry steps). */
export function barHeightFraction(step: NowcastStep): number {
  if (step.intensity === 'none' || step.dbz === null) return 0;
  const f = (step.dbz - DBZ_FLOOR) / (DBZ_CEIL - DBZ_FLOOR);
  return Math.min(1, Math.max(0.12, f));
}

/** Bar opacity: confident steps are solid, uncertain ones faded. */
export function barOpacity(step: NowcastStep): number {
  return 0.35 + 0.65 * Math.min(1, Math.max(0, step.probability));
}

export function tickLabel(minutes: number, horizon: number): string {
  if (minutes === 0) return 'Now';
  return minutes === horizon ? `${minutes} min` : `${minutes}`;
}

/** Tick positions every 15 min up to the horizon (always including it). */
export function tickMinutes(horizon: number): number[] {
  const ticks: number[] = [];
  for (let m = 0; m <= horizon; m += 15) ticks.push(m);
  if (horizon > 0 && ticks[ticks.length - 1] !== horizon) ticks.push(horizon);
  return ticks;
}

const TYPE_LABELS: Record<NowcastPrecipType, string> = {
  rain: 'Rain',
  snow: 'Snow',
  hail: 'Hail',
  mix: 'Rain/snow',
};

export function precipTypeLabel(type: NowcastPrecipType | null): string | null {
  return type ? TYPE_LABELS[type] : null;
}

/** True if any step has precipitation (or a meaningful chance of it). */
export function hasPrecip(data: NowcastResponse): boolean {
  return data.steps.some((s) => s.intensity !== 'none' || s.probability >= 0.2);
}

/**
 * Precip type label to append to the summary, only when the summary does not
 * already name it ("Rain starting in ~15 min" needs no "Rain"; "Precipitation
 * starting…" gets "Snow"). Null when dry-typed.
 */
export function precipTypeSuffix(summary: string, type: NowcastPrecipType | null): string | null {
  const label = precipTypeLabel(type);
  if (!label || !type) return null;
  const s = summary.toLowerCase();
  const named = type === 'mix' ? s.includes('rain') && s.includes('snow') : s.includes(type);
  return named ? null : label;
}

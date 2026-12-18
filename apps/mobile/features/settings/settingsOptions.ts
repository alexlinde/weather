import type { AppearanceMode } from '../../shared/theme/appearance.store';
import type { DashboardRadarMode } from '../radar/radarQuiet.utils';
import { pressureUnit, rainUnit, speedUnit, tempUnit, type Units } from '../weather/weather.utils';

/** One choice of a settings picker (segmented control on web, menu picker on iOS). */
export interface SettingOption<T extends string> {
  value: T;
  label: string;
}

export const APPEARANCE_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly SettingOption<AppearanceMode>[];

/** British: miles and mph for distance and speed, metric for everything else. */
export const UNIT_OPTIONS = [
  { value: 'e', label: 'Imperial' },
  { value: 'm', label: 'Metric' },
  { value: 'h', label: 'British' },
] as const satisfies readonly SettingOption<Units>[];

/** Dashboard radar: compact when quiet (Auto), never, or always (the chevron still expands it). */
export const DASHBOARD_RADAR_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'full', label: 'Always full' },
  { value: 'compact', label: 'Compact' },
] as const satisfies readonly SettingOption<DashboardRadarMode>[];

export const DASHBOARD_RADAR_NOTES: Record<DashboardRadarMode, string> = {
  auto: 'Smaller map when no rain or snow is near',
  full: 'Full-size map always',
  compact: 'Smaller map always; tap the arrow to expand',
};

/** "°C · mph · mm · hPa": what the selected units system shows. */
export function unitsSummary(u: Units): string {
  return [tempUnit(u), speedUnit(u), rainUnit(u), pressureUnit(u)].join(' · ');
}

/** The option whose value is `value` (a native picker reports a plain string), or undefined. */
export function findOption<T extends string>(options: readonly SettingOption<T>[], value: unknown): T | undefined {
  return options.find((o) => o.value === value)?.value;
}

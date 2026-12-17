import { Text, View } from 'react-native';
import { useWeatherStore } from '../../weather/weather.store';
import { useAppearanceStore, type AppearanceMode } from '../../../shared/theme/appearance.store';
import { Segmented } from '../../../shared/ui/Segmented';
import { useDashboardRadarStore } from '../../radar/dashboardRadar.store';
import type { DashboardRadarMode } from '../../radar/radarQuiet.utils';
import { pressureUnit, rainUnit, speedUnit, tempUnit, type Units } from '../../weather/weather.utils';

const APPEARANCE_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly { value: AppearanceMode; label: string }[];

/** British: miles and mph for distance and speed, metric for everything else. */
const UNIT_OPTIONS = [
  { value: 'e', label: 'Imperial' },
  { value: 'm', label: 'Metric' },
  { value: 'h', label: 'British' },
] as const satisfies readonly { value: Units; label: string }[];

/** Dashboard radar: compact when quiet (Auto), never, or always (the chevron still expands it). */
const DASHBOARD_RADAR_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'full', label: 'Always full' },
  { value: 'compact', label: 'Compact' },
] as const satisfies readonly { value: DashboardRadarMode; label: string }[];

const DASHBOARD_RADAR_NOTES: Record<DashboardRadarMode, string> = {
  auto: 'Smaller map when no rain or snow is near',
  full: 'Full-size map always',
  compact: 'Smaller map always; tap the arrow to expand',
};

/** "°C · mph · mm · hPa": what the selected units system shows. */
export function unitsSummary(u: Units): string {
  return [tempUnit(u), speedUnit(u), rainUnit(u), pressureUnit(u)].join(' · ');
}

/** Appearance (System / Light / Dark), units (Imperial / Metric / British) and the dashboard radar size. */
export function DisplaySettings() {
  const mode = useAppearanceStore((s) => s.mode);
  const setMode = useAppearanceStore((s) => s.setMode);
  const units = useWeatherStore((s) => s.units);
  const setUnits = useWeatherStore((s) => s.setUnits);
  const radarMode = useDashboardRadarStore((s) => s.mode);
  const setRadarMode = useDashboardRadarStore((s) => s.setMode);
  return (
    <View className="mx-4 mb-3 gap-3 rounded-lg bg-surface p-3" testID="display-settings">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-body text-text-1">Appearance</Text>
        <Segmented options={APPEARANCE_OPTIONS} value={mode} onChange={setMode} label="Appearance" testID="appearance" />
      </View>
      <View className="gap-1">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-body text-text-1">Units</Text>
          <Segmented options={UNIT_OPTIONS} value={units} onChange={setUnits} label="Units" testID="units" />
        </View>
        <Text className="self-end text-caption text-text-2" testID="units-summary">
          {unitsSummary(units)}
        </Text>
      </View>
      <View className="gap-1">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-body text-text-1">Dashboard radar</Text>
          <Segmented
            options={DASHBOARD_RADAR_OPTIONS}
            value={radarMode}
            onChange={setRadarMode}
            label="Dashboard radar"
            testID="dashboard-radar"
          />
        </View>
        <Text className="self-end text-caption text-text-2" testID="dashboard-radar-note">
          {DASHBOARD_RADAR_NOTES[radarMode]}
        </Text>
      </View>
    </View>
  );
}

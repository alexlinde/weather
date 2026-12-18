import { Text, View } from 'react-native';
import { useWeatherStore } from '../../weather/weather.store';
import { useAppearanceStore } from '../../../shared/theme/appearance.store';
import { Segmented } from '../../../shared/ui/Segmented';
import { useDashboardRadarStore } from '../../radar/dashboardRadar.store';
import {
  APPEARANCE_OPTIONS,
  DASHBOARD_RADAR_NOTES,
  DASHBOARD_RADAR_OPTIONS,
  UNIT_OPTIONS,
  unitsSummary,
} from '../settingsOptions';

/**
 * Appearance (System / Light / Dark), units (Imperial / Metric / British) and the dashboard radar size.
 * Web (and the RN fallback): each setting is a label line (with its summary on the right) over a full-width
 * segmented control with equal segments, so nothing wraps at 320 px. iOS uses `SettingsScreen.native.tsx`.
 */
export function DisplaySettings() {
  const mode = useAppearanceStore((s) => s.mode);
  const setMode = useAppearanceStore((s) => s.setMode);
  const units = useWeatherStore((s) => s.units);
  const setUnits = useWeatherStore((s) => s.setUnits);
  const radarMode = useDashboardRadarStore((s) => s.mode);
  const setRadarMode = useDashboardRadarStore((s) => s.setMode);
  return (
    <View className="mx-4 mb-3 gap-4 rounded-lg bg-surface p-3" testID="display-settings">
      <View className="gap-2">
        <Text className="text-body text-text-1">Appearance</Text>
        <Segmented options={APPEARANCE_OPTIONS} value={mode} onChange={setMode} label="Appearance" testID="appearance" fill />
      </View>
      <View className="gap-2">
        <View className="flex-row items-baseline justify-between gap-2">
          <Text className="text-body text-text-1">Units</Text>
          <Text className="shrink text-right text-caption text-text-2" testID="units-summary">
            {unitsSummary(units)}
          </Text>
        </View>
        <Segmented options={UNIT_OPTIONS} value={units} onChange={setUnits} label="Units" testID="units" fill />
      </View>
      <View className="gap-2">
        <Text className="text-body text-text-1">Dashboard radar</Text>
        <Segmented
          options={DASHBOARD_RADAR_OPTIONS}
          value={radarMode}
          onChange={setRadarMode}
          label="Dashboard radar"
          testID="dashboard-radar"
          fill
        />
        <Text className="text-caption text-text-2" testID="dashboard-radar-note">
          {DASHBOARD_RADAR_NOTES[radarMode]}
        </Text>
      </View>
    </View>
  );
}

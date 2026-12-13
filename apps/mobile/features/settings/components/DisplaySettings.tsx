import { Text, View } from 'react-native';
import { useWeatherStore } from '../../weather/weather.store';
import { useAppearanceStore, type AppearanceMode } from '../../../shared/theme/appearance.store';
import { Segmented } from '../../../shared/ui/Segmented';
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

/** "°C · mph · mm · hPa": what the selected units system shows. */
export function unitsSummary(u: Units): string {
  return [tempUnit(u), speedUnit(u), rainUnit(u), pressureUnit(u)].join(' · ');
}

/** Appearance (System / Light / Dark) and units (Imperial / Metric / British). */
export function DisplaySettings() {
  const mode = useAppearanceStore((s) => s.mode);
  const setMode = useAppearanceStore((s) => s.setMode);
  const units = useWeatherStore((s) => s.units);
  const setUnits = useWeatherStore((s) => s.setUnits);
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
    </View>
  );
}

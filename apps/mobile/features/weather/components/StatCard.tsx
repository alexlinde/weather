import { View, Text } from 'react-native';

interface StatCardProps {
  label: string;
  value: string | number | null;
  unit?: string;
  sub?: string;
  testID?: string;
}

/**
 * One station measurement. Renders nothing when the value is missing: a station
 * without that sensor shows no tile rather than a dash.
 */
export function StatCard({ label, value, unit, sub, testID }: StatCardProps) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <View className="gap-0.5 rounded-lg bg-surface p-3" testID={testID}>
      <Text className="text-label font-medium text-text-2">{label}</Text>
      <View className="flex-row items-baseline">
        <Text className="font-mono text-title text-text-1">{String(value)}</Text>
        {unit ? <Text className="ml-1 text-label text-text-2">{unit}</Text> : null}
      </View>
      {sub ? <Text className="text-caption text-text-3">{sub}</Text> : null}
    </View>
  );
}

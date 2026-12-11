import { View, Text } from 'react-native';

interface UVBarProps {
  uv: number | null;
  testID?: string;
}

/** WHO UV index bands (data colors; not theme roles). */
function uvColor(uv: number): string {
  if (uv <= 2) return '#4caf50';
  if (uv <= 5) return '#e6c619';
  if (uv <= 7) return '#ff9800';
  if (uv <= 10) return '#f44336';
  return '#9c27b0';
}

export function uvLabel(uv: number): string {
  if (uv <= 2) return 'Low';
  if (uv <= 5) return 'Moderate';
  if (uv <= 7) return 'High';
  if (uv <= 10) return 'Very high';
  return 'Extreme';
}

/** UV index with a band bar. Renders nothing without a UV sensor reading. */
export function UVBar({ uv, testID }: UVBarProps) {
  if (uv === null) return null;
  const pct = Math.min((uv / 11) * 100, 100);
  return (
    <View className="gap-1 rounded-lg bg-surface p-3" testID={testID}>
      <Text className="text-label font-medium text-text-2">UV index</Text>
      <View className="flex-row items-center gap-3">
        <Text className="font-mono text-title text-text-1">{uv}</Text>
        <View className="flex-1">
          <View className="h-1.5 overflow-hidden rounded-full bg-border">
            <View className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: uvColor(uv) }} />
          </View>
          <Text className="mt-0.5 text-caption text-text-3">{uvLabel(uv)}</Text>
        </View>
      </View>
    </View>
  );
}

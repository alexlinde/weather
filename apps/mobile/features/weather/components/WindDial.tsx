import { View, Text } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { degToCardinal, type Units, UNIT_LABELS } from '../weather.utils';
import { useTheme } from '../../../shared/theme/theme';

interface WindDialProps {
  speed: number | null;
  gust: number | null;
  dir: number | null;
  units: Units;
  testID?: string;
}

/**
 * Wind speed, gust and a compass needle. The needle is drawn only when the
 * direction is known (no default "north"); nothing renders without speed or direction.
 */
export function WindDial({ speed, gust, dir, units, testID }: WindDialProps) {
  const { colors } = useTheme();
  if (speed === null && dir === null) return null;
  const cx = 24;
  const cy = 24;
  const r = 22;
  const speedUnit = UNIT_LABELS[units].speed;
  const needle =
    dir !== null
      ? {
          x2: cx + 17 * Math.sin((dir * Math.PI) / 180),
          y2: cy - 17 * Math.cos((dir * Math.PI) / 180),
        }
      : null;
  const subParts: string[] = [];
  if (dir !== null) subParts.push(`From ${degToCardinal(dir)} (${Math.round(dir)}°)`);
  if (gust !== null) subParts.push(`gust ${gust} ${speedUnit}`);

  return (
    <View className="gap-1 rounded-lg bg-surface p-3" testID={testID}>
      <Text className="text-label font-medium text-text-2">Wind</Text>
      <View className="flex-row items-center gap-3">
        <Svg width={48} height={48}>
          <Circle cx={cx} cy={cy} r={r} fill="none" stroke={colors.border} strokeWidth={1.5} />
          {/* Cardinal ticks (N longer); the text gives the direction, no 8-pt letters. */}
          {[0, 1, 2, 3].map((i) => {
            const a = (i * Math.PI) / 2;
            const inner = i === 0 ? r - 7 : r - 4;
            return (
              <Line
                key={i}
                x1={cx + inner * Math.sin(a)}
                y1={cy - inner * Math.cos(a)}
                x2={cx + r * Math.sin(a)}
                y2={cy - r * Math.cos(a)}
                stroke={colors['text-3']}
                strokeWidth={i === 0 ? 2 : 1.5}
              />
            );
          })}
          {needle && (
            <Line
              x1={cx}
              y1={cy}
              x2={needle.x2}
              y2={needle.y2}
              stroke={colors['text-1']}
              strokeWidth={2.5}
              strokeLinecap="round"
              testID="wind-needle"
            />
          )}
          <Circle cx={cx} cy={cy} r={2.5} fill={colors['text-1']} />
        </Svg>
        <View className="flex-1">
          {speed !== null && (
            <View className="flex-row items-baseline">
              <Text className="font-mono text-title text-text-1">{speed}</Text>
              <Text className="ml-1 text-label text-text-2">{speedUnit}</Text>
            </View>
          )}
          {subParts.length > 0 && <Text className="text-caption text-text-3">{subParts.join(' · ')}</Text>}
        </View>
      </View>
    </View>
  );
}

import { View, Text } from 'react-native';
import Svg, { Path, Circle, Line } from 'react-native-svg';
import { formatTime, parseIsoMs } from '../weather.utils';
import { useTheme, withAlpha } from '../../../shared/theme/theme';
import { Icon } from '../../../shared/ui/Icon';

interface SunArcProps {
  sunrise: string | null;
  sunset: string | null;
  testID?: string;
}

/** "9h 27m" between two timestamps, or null. */
export function dayLength(sunrise: string | null, sunset: string | null): string | null {
  const a = parseIsoMs(sunrise);
  const b = parseIsoMs(sunset);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  const min = Math.round((b - a) / 60000);
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

/** Daylight arc with sunrise / sunset. Renders nothing without both times. */
export function SunArc({ sunrise, sunset, testID }: SunArcProps) {
  const { colors } = useTheme();
  const riseMs = parseIsoMs(sunrise);
  const setMs = parseIsoMs(sunset);
  if (!Number.isFinite(riseMs) || !Number.isFinite(setMs)) return null;
  const nowMs = Date.now();

  let dayPct = 0;
  let isDaytime = false;
  if (nowMs >= riseMs && nowMs <= setMs) {
    dayPct = ((nowMs - riseMs) / (setMs - riseMs)) * 100;
    isDaytime = true;
  } else if (nowMs > setMs) {
    dayPct = 100;
  }

  const arcR = 38;
  const arcCx = 50;
  const arcCy = 44;
  const totalArcLen = Math.PI * arcR;
  const arcPath = `M ${arcCx - arcR} ${arcCy} A ${arcR} ${arcR} 0 0 1 ${arcCx + arcR} ${arcCy}`;
  const sunAngle = Math.PI - (dayPct / 100) * Math.PI;
  const sunX = arcCx + arcR * Math.cos(sunAngle);
  const sunY = arcCy - arcR * Math.sin(sunAngle);
  const progressDash = `${(dayPct / 100) * totalArcLen} ${totalArcLen}`;
  // The sun itself is a data mark (warm yellow), not the UI accent.
  const sun = '#f5b800';
  const length = dayLength(sunrise, sunset);

  return (
    <View className="gap-1 rounded-lg bg-surface p-3" testID={testID}>
      <Text className="text-label font-medium text-text-2">Daylight</Text>
      <View className="flex-row items-center gap-4">
        <Svg width={100} height={52} viewBox="0 0 100 52">
          <Path d={arcPath} fill="none" stroke={colors.border} strokeWidth={2} strokeLinecap="round" />
          {dayPct > 0 && (
            <Path
              d={arcPath}
              fill="none"
              stroke={sun}
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={progressDash}
            />
          )}
          <Line x1={arcCx - arcR - 6} y1={arcCy} x2={arcCx + arcR + 6} y2={arcCy} stroke={colors['text-3']} strokeWidth={1} />
          {isDaytime && (
            <>
              <Circle cx={sunX} cy={sunY} r={5} fill={sun} />
              <Circle cx={sunX} cy={sunY} r={9} fill="none" stroke={withAlpha(sun, 0.3)} strokeWidth={1} />
            </>
          )}
          {!isDaytime && <Circle cx={dayPct === 0 ? arcCx - arcR : arcCx + arcR} cy={arcCy} r={4} fill={colors['text-3']} />}
        </Svg>
        <View className="flex-1 flex-row flex-wrap gap-x-5 gap-y-1">
          <View>
            <View className="flex-row items-center gap-1">
              <Icon name="weather-sunset-up" size={16} role="text-3" />
              <Text className="text-caption text-text-3">Sunrise</Text>
            </View>
            <Text className="font-mono text-headline text-text-1" testID="sunrise-time">
              {formatTime(sunrise)}
            </Text>
          </View>
          <View>
            <View className="flex-row items-center gap-1">
              <Icon name="weather-sunset-down" size={16} role="text-3" />
              <Text className="text-caption text-text-3">Sunset</Text>
            </View>
            <Text className="font-mono text-headline text-text-1" testID="sunset-time">
              {formatTime(sunset)}
            </Text>
          </View>
          {length && (
            <View>
              <Text className="text-caption text-text-3">Day length</Text>
              <Text className="font-mono text-headline text-text-1">{length}</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

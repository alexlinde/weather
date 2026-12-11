import { View, Text } from 'react-native';
import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';
import {
  formatWindSummary,
  shouldShowFeelsLike,
  todayCondition,
  UNIT_LABELS,
  type DataItem,
  type Units,
} from '../weather.utils';
import { Icon } from '../../../shared/ui/Icon';

interface HeroModuleProps {
  current: CurrentObservation;
  units: Units;
  /** Today's forecast (day 0): condition icon/phrase and high/low. */
  today?: ForecastDay | null;
  /** Dense data line under the wind (dew point, RH, pressure, …; see `denseDataItems`). */
  dataItems?: DataItem[];
  /** Injectable clock for tests. */
  now?: number;
  testID?: string;
}

const deg = (n: number) => `${Math.round(n)}°`;

/**
 * Current conditions: temperature, condition (from today's forecast daypart),
 * high/low, feels-like + wind, and the dense data line. The location name is in
 * the dashboard header, the station id and age at the end of the data line.
 */
export function HeroModule({ current, units, today, dataItems, now, testID }: HeroModuleProps) {
  const labels = UNIT_LABELS[units];
  const condition = todayCondition(today, now ?? Date.now());
  const wind = formatWindSummary(current, units);
  const showFeels = shouldShowFeelsLike(current.temp, current.feelsLike);
  const high = today?.tempHigh ?? null;
  const low = today?.tempLow ?? null;

  return (
    <View className="px-4 pt-1 pb-1" testID={testID}>
      <View className="flex-row items-center gap-4">
        <View className="flex-row items-start">
          <Text
            className="font-mono text-display text-text-1"
            accessibilityLabel={
              current.temp !== null ? `${Math.round(current.temp)} ${labels.temp}` : 'Temperature unavailable'
            }
            testID="hero-temp"
          >
            {current.temp !== null ? Math.round(current.temp) : '—'}
          </Text>
          <Text className="mt-2 font-mono text-headline text-text-2" testID="hero-unit">
            {labels.temp}
          </Text>
        </View>

        <View className="flex-1 gap-1">
          {condition && (
            <View className="flex-row items-center gap-2" testID="hero-condition">
              {condition.icon && <Icon name={condition.icon} size={28} role="text-1" testID="hero-condition-icon" />}
              {condition.phrase ? (
                <Text className="flex-1 text-body text-text-1" numberOfLines={2} testID="hero-condition-phrase">
                  {condition.phrase}
                </Text>
              ) : null}
            </View>
          )}
          {(high !== null || low !== null) && (
            <Text className="text-label text-text-2" testID="hero-hilo">
              {high !== null && (
                <>
                  H <Text className="font-mono text-text-1">{deg(high)}</Text>
                </>
              )}
              {high !== null && low !== null ? '   ' : ''}
              {low !== null && (
                <>
                  L <Text className="font-mono text-text-1">{deg(low)}</Text>
                </>
              )}
            </Text>
          )}
        </View>
      </View>

      {(showFeels || wind) && (
        <Text className="text-label text-text-2" testID="hero-meta">
          {showFeels && current.feelsLike !== null && (
            <Text testID="hero-feels-like">
              Feels <Text className="font-mono text-text-1">{deg(current.feelsLike)}</Text>
            </Text>
          )}
          {showFeels && wind ? '  ·  ' : ''}
          {wind && (
            <Text testID="hero-wind">
              Wind <Text className="font-mono text-text-1">{wind}</Text>
            </Text>
          )}
        </Text>
      )}

      {dataItems && dataItems.length > 0 && (
        <Text className="mt-0.5 text-label text-text-2" testID="hero-data-line">
          {dataItems.map((d, i) => (
            <Text key={d.key} testID={`hero-data-${d.key}`}>
              {i > 0 ? ' · ' : ''}
              {d.label ? `${d.label} ` : ''}
              <Text className="font-mono text-text-1">{d.value}</Text>
            </Text>
          ))}
        </Text>
      )}
    </View>
  );
}

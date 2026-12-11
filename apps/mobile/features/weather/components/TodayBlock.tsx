import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon, type IconName } from '../../../shared/ui/Icon';
import { formatTime, moonTimes, todayPhrases } from '../weather.utils';

interface TodayBlockProps {
  today: ForecastDay | null;
  /** The nowcast (one line when dry, chart when wet), rendered at the bottom. */
  nowcast?: ReactNode;
  testID?: string;
}

function TimeItem({
  icon,
  arrow,
  label,
  value,
  testID,
}: {
  icon: IconName;
  arrow?: 'up' | 'down';
  label: string;
  value: string;
  testID: string;
}) {
  return (
    <View className="flex-row items-center gap-1" accessibilityLabel={`${label} ${value}`} testID={testID}>
      <View className="flex-row items-center">
        <Icon name={icon} size={16} role="text-3" />
        {arrow && <Icon name={arrow === 'up' ? 'arrow-up-thin' : 'arrow-down-thin'} size={14} role="text-3" />}
      </View>
      <Text className="font-mono text-label text-text-1">{value}</Text>
    </View>
  );
}

/**
 * Today: day and night phrases with precip chance, sunrise / sunset, the
 * moonrise / moonset line (and phase), and the next-hour nowcast.
 */
export function TodayBlock({ today, nowcast, testID }: TodayBlockProps) {
  const phrases = todayPhrases(today);
  const sunrise = today ? formatTime(today.sunrise) : '—';
  const sunset = today ? formatTime(today.sunset) : '—';
  const moon = moonTimes(today);

  return (
    <View className="mx-4 mt-2 border-t border-border pt-2" testID={testID}>
      {phrases.length > 0 && (
        <Text className="text-body text-text-1" testID="today-phrases">
          {phrases.map((p, i) => (
            <Text key={p.label}>
              {i > 0 ? '  ' : ''}
              <Text className="font-semibold">{p.label}</Text> {p.phrase}
              {p.precip !== null ? <Text className="font-mono text-precip">{` ${p.precip}%`}</Text> : null}
              {i < phrases.length - 1 ? '.' : ''}
            </Text>
          ))}
        </Text>
      )}
      {(sunrise !== '—' || sunset !== '—') && (
        <View className="mt-1 flex-row flex-wrap items-center gap-x-4" testID="today-sun">
          {sunrise !== '—' && <TimeItem icon="weather-sunset-up" label="Sunrise" value={sunrise} testID="today-sunrise" />}
          {sunset !== '—' && <TimeItem icon="weather-sunset-down" label="Sunset" value={sunset} testID="today-sunset" />}
        </View>
      )}
      {moon && (
        <View className="mt-0.5 flex-row flex-wrap items-center gap-x-4" testID="today-moon">
          {moon.rise ? (
            <TimeItem icon="moon-waxing-crescent" arrow="up" label="Moonrise" value={moon.rise} testID="today-moonrise" />
          ) : (
            <Text className="text-caption text-text-3" testID="today-no-moonrise">
              no moonrise today
            </Text>
          )}
          {moon.set ? (
            <TimeItem icon="moon-waxing-crescent" arrow="down" label="Moonset" value={moon.set} testID="today-moonset" />
          ) : (
            <Text className="text-caption text-text-3" testID="today-no-moonset">
              no moonset today
            </Text>
          )}
          {moon.phase ? (
            <View className="flex-row items-center gap-1">
              <Text className="text-caption text-text-2" testID="today-moon-phase">
                {moon.phase}
              </Text>
            </View>
          ) : null}
        </View>
      )}
      {nowcast}
    </View>
  );
}

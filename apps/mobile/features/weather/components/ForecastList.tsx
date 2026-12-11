import { Text, View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon } from '../../../shared/ui/Icon';
import { SectionHeader } from '../../../shared/ui/SectionHeader';
import { getWeatherIcon, rangeBar, rangeScale, significantPrecip } from '../weather.utils';

interface ForecastListProps {
  forecast: ForecastDay[];
  testID?: string;
}

const deg = (n: number | null) => (n !== null ? `${Math.round(n)}°` : '');

/**
 * 5-day forecast as rows: day, condition icon, precip % (only when ≥ 20 %),
 * low, a high–low bar on a scale shared by all rows, high.
 */
export function ForecastList({ forecast, testID }: ForecastListProps) {
  const scale = rangeScale(forecast);
  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="5-day forecast" />
      <View className="mx-4 rounded-lg bg-surface px-3">
        {forecast.map((day, i) => {
          const name = i === 0 ? 'Today' : day.dayOfWeek.slice(0, 3);
          const glyph = getWeatherIcon(day.dayIcon ?? day.nightIcon);
          const precip = significantPrecip(day);
          const bar = scale ? rangeBar(day, scale) : null;
          return (
            <View
              key={day.validDate}
              className={`min-h-[44px] flex-row items-center gap-2 ${i > 0 ? 'border-t border-border' : ''}`}
              accessibilityLabel={[
                name,
                day.dayPhrase ?? day.nightPhrase,
                precip !== null ? `${precip} percent precipitation` : null,
                day.tempHigh !== null ? `high ${Math.round(day.tempHigh)}` : null,
                day.tempLow !== null ? `low ${Math.round(day.tempLow)}` : null,
              ]
                .filter(Boolean)
                .join(', ')}
              testID={`forecast-row-${day.validDate}`}
            >
              <Text className="w-12 text-body font-medium text-text-1">{name}</Text>
              <View className="w-7 items-center">{glyph && <Icon name={glyph} size={22} role="text-1" />}</View>
              <Text className="w-10 font-mono text-label text-precip" testID={`forecast-precip-${day.validDate}`}>
                {precip !== null ? `${precip}%` : ''}
              </Text>
              <Text className="w-10 text-right font-mono text-body text-text-2">{deg(day.tempLow)}</Text>
              <View className="h-1.5 flex-1 rounded-full bg-border" testID={`forecast-bar-${day.validDate}`}>
                {bar && (
                  <View
                    className="absolute h-1.5 rounded-full bg-text-2"
                    style={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%` }}
                    testID={`forecast-bar-fill-${day.validDate}`}
                  />
                )}
              </View>
              <Text className="w-10 font-mono text-body text-text-1">{deg(day.tempHigh)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

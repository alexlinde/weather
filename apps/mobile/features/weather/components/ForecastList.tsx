import { Text, View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon } from '../../../shared/ui/Icon';
import { SectionHeader } from '../../../shared/ui/SectionHeader';
import {
  RAIN_UNIT,
  SNOW_UNIT,
  formatRain,
  formatSnow,
  getWeatherIcon,
  rangeBar,
  rangeScale,
  significantPrecip,
  type Units,
} from '../weather.utils';

interface ForecastListProps {
  forecast: ForecastDay[];
  /** Units the forecast was fetched in (rain in / mm, snow in / cm). */
  units?: Units;
  testID?: string;
}

const deg = (n: number | null) => (n !== null ? `${Math.round(n)}°` : '');

/**
 * 5-day forecast as rows: day, condition icon, precip % (only when ≥ 20 %),
 * the day's forecast rain and snow (blank when none; units in the column
 * header), low, a high–low bar on a scale shared by all rows, high.
 * Columns (pt, gap 6): day 44 / icon 24 / precip 32 / rain 36 / snow 32 / low 32 / bar flex / high 32.
 */
export function ForecastList({ forecast, units = 'e', testID }: ForecastListProps) {
  const scale = rangeScale(forecast);
  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="5-day forecast" />
      <View className="mx-4 rounded-lg bg-surface px-3">
        <View className="h-6 flex-row items-center gap-1.5 pt-1" testID="forecast-amount-header">
          <View className="w-11" />
          <View className="w-6" />
          <View className="w-8" />
          <View className="w-9 flex-row items-center" accessibilityLabel={`Rain, ${RAIN_UNIT[units]}`}>
            <Icon name="water" size={12} role="text-3" />
            <Text className="ml-0.5 text-caption text-text-3">{RAIN_UNIT[units]}</Text>
          </View>
          <View className="w-8 flex-row items-center" accessibilityLabel={`Snow, ${SNOW_UNIT[units]}`}>
            <Icon name="snowflake" size={12} role="text-3" />
            <Text className="ml-0.5 text-caption text-text-3">{SNOW_UNIT[units]}</Text>
          </View>
        </View>
        {forecast.map((day, i) => {
          const name = i === 0 ? 'Today' : day.dayOfWeek.slice(0, 3);
          const glyph = getWeatherIcon(day.dayIcon ?? day.nightIcon);
          const precip = significantPrecip(day);
          const bar = scale ? rangeBar(day, scale) : null;
          const rain = formatRain(day.rain, units);
          const snow = formatSnow(day.snow);
          return (
            <View
              key={day.validDate}
              className={`min-h-[44px] flex-row items-center gap-1.5 ${i > 0 ? 'border-t border-border' : ''}`}
              accessibilityLabel={[
                name,
                day.dayPhrase ?? day.nightPhrase,
                precip !== null ? `${precip} percent precipitation` : null,
                rain !== null ? `rain ${rain} ${RAIN_UNIT[units]}` : null,
                snow !== null ? `snow ${snow} ${SNOW_UNIT[units]}` : null,
                day.tempHigh !== null ? `high ${Math.round(day.tempHigh)}` : null,
                day.tempLow !== null ? `low ${Math.round(day.tempLow)}` : null,
              ]
                .filter(Boolean)
                .join(', ')}
              testID={`forecast-row-${day.validDate}`}
            >
              <Text className="w-11 text-body font-medium text-text-1" numberOfLines={1}>
                {name}
              </Text>
              <View className="w-6 items-center">{glyph && <Icon name={glyph} size={22} role="text-1" />}</View>
              <Text className="w-8 font-mono text-label text-precip" testID={`forecast-precip-${day.validDate}`}>
                {precip !== null ? `${precip}%` : ''}
              </Text>
              <Text className="w-9 font-mono text-label text-text-1" numberOfLines={1} testID={`forecast-rain-${day.validDate}`}>
                {rain ?? ''}
              </Text>
              <Text className="w-8 font-mono text-label text-text-1" numberOfLines={1} testID={`forecast-snow-${day.validDate}`}>
                {snow ?? ''}
              </Text>
              <Text className="w-8 text-right font-mono text-body text-text-2">{deg(day.tempLow)}</Text>
              <View className="h-1.5 flex-1 rounded-full bg-border" testID={`forecast-bar-${day.validDate}`}>
                {bar && (
                  <View
                    className="absolute h-1.5 rounded-full bg-text-2"
                    style={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%` }}
                    testID={`forecast-bar-fill-${day.validDate}`}
                  />
                )}
              </View>
              <Text className="w-8 font-mono text-body text-text-1">{deg(day.tempHigh)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

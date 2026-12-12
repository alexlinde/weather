import { Text, View } from 'react-native';
import { TNUM } from '../../../shared/theme/theme';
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
 * Columns (pt, gap 6): day 38 / icon 22 / precip 40 / rain 36 / snow 32 / low 38 / bar flex (min 16) / high 38.
 * Number columns (precip %, rain, snow, low) are right-aligned; the rain / snow column marks are icon-only,
 * right-aligned over the digits, with the units in the section header ("rain in · snow in").
 */
export function ForecastList({ forecast, units = 'e', testID }: ForecastListProps) {
  const scale = rangeScale(forecast);
  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader
        title="5-day forecast"
        right={
          <Text className="text-caption text-text-3" testID="forecast-amount-units">
            {`rain ${RAIN_UNIT[units]} · snow ${SNOW_UNIT[units]}`}
          </Text>
        }
      />
      <View className="mx-4 rounded-lg bg-surface px-3">
        <View className="min-h-[24px] flex-row items-center gap-1.5 py-1" testID="forecast-amount-header">
          <View className="w-[38px]" />
          <View className="w-[22px]" />
          <View className="w-10" />
          {/* Icon-only column marks, right-aligned over the last digit; the units are in the section header. */}
          <View className="w-9 flex-row items-center justify-end" accessibilityLabel={`Rain, ${RAIN_UNIT[units]}`}>
            <View className="h-4 w-3 items-center justify-center">
              <Icon name="water" size={12} role="text-3" testID="forecast-header-rain" />
            </View>
          </View>
          <View className="w-8 flex-row items-center justify-end" accessibilityLabel={`Snow, ${SNOW_UNIT[units]}`}>
            <View className="h-4 w-3 items-center justify-center">
              <Icon name="snowflake" size={12} role="text-3" testID="forecast-header-snow" />
            </View>
          </View>
        </View>
        {forecast.map((day, i) => {
          // Always the 3-letter day: the first row is today, and "Today" does not fit the column on iOS.
          const name = day.dayOfWeek.slice(0, 3);
          const spokenName = i === 0 ? 'Today' : day.dayOfWeek;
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
                spokenName,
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
              <Text className="w-[38px] text-body font-medium text-text-1" numberOfLines={1}>
                {name}
              </Text>
              <View className="w-[22px] items-center">{glyph && <Icon name={glyph} size={22} role="text-1" />}</View>
              <Text style={TNUM} className="w-10 text-right text-label text-precip" numberOfLines={1} testID={`forecast-precip-${day.validDate}`}>
                {precip !== null ? `${precip}%` : ''}
              </Text>
              <Text style={TNUM} className="w-9 text-right text-label text-text-1" numberOfLines={1} testID={`forecast-rain-${day.validDate}`}>
                {rain ?? ''}
              </Text>
              <Text style={TNUM} className="w-8 text-right text-label text-text-1" numberOfLines={1} testID={`forecast-snow-${day.validDate}`}>
                {snow ?? ''}
              </Text>
              <Text style={TNUM} className="w-[38px] text-right text-body text-text-2" numberOfLines={1}>{deg(day.tempLow)}</Text>
              <View className="h-1.5 min-w-[16px] flex-1 rounded-full bg-border" testID={`forecast-bar-${day.validDate}`}>
                {bar && (
                  <View
                    className="absolute h-1.5 rounded-full bg-text-2"
                    style={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%` }}
                    testID={`forecast-bar-fill-${day.validDate}`}
                  />
                )}
              </View>
              <Text style={TNUM} className="w-[38px] text-body text-text-1" numberOfLines={1}>{deg(day.tempHigh)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

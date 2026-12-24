import { View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { TNUM } from '../../../shared/theme/theme';
import { DenseText } from '../../../shared/ui/DenseText';
import { Icon } from '../../../shared/ui/Icon';
import { SectionHeader } from '../../../shared/ui/SectionHeader';
import {
  calendarDate,
  formatRain,
  formatSnow,
  formatTemp,
  getWeatherIcon,
  rainUnit,
  rangeBar,
  rangeScale,
  significantPrecip,
  snowUnit,
  type Units,
} from '../weather.utils';

interface ForecastListProps {
  forecast: ForecastDay[];
  /** Units the forecast was fetched in (rain in / mm, snow in / cm). */
  units?: Units;
  /** Take the height of the column (desktop): the rows share what the card beside it adds, e.g. an open nowcast legend. */
  fill?: boolean;
  testID?: string;
}

const GROW = { flexGrow: 1 } as const;

const deg = (n: number | null) => (n !== null ? formatTemp(n) : '');

/**
 * Column widths (pt at the default text size, gap 6; explicit, since Tailwind's rem widths are 14-based on
 * native). Text columns grow with the dense text scale `k` (`useDenseFontScale`), and each is a `minWidth`
 * around text without `numberOfLines`: a number can widen its cell, never ellipsize.
 */
const COL = { day: 36, icon: 22, precip: 40, rain: 34, snow: 32, temp: 38 } as const;

/**
 * 5-day forecast as rows: day (weekday with the day of month under it), condition icon, precip % (only when ≥ 20 %),
 * the day's forecast rain and snow (blank when none; units in the column
 * header), low, a high–low bar on a scale shared by all rows, high.
 * Columns (pt, gap 6): day 36 / icon 22 / precip 40 / rain 34 / snow 32 / low 38 / bar flex (min 8) / high 38.
 * The date is stacked under the weekday so it takes no width from the bar; line heights 18 + 14 (not the
 * type scale's 20 + 16) keep the pair inside the 44 pt row at the largest dense text size (32 × 1.2 = 38.4).
 * Number columns (precip %, rain, snow, low) are right-aligned; the rain / snow column marks are icon-only,
 * right-aligned over the digits, with the units in the section header ("rain in · snow in").
 */
export function ForecastList({ forecast, units = 'e', fill = false, testID }: ForecastListProps) {
  const scale = rangeScale(forecast);
  const k = useDenseFontScale();
  const w = {
    day: { minWidth: COL.day * k },
    icon: { width: COL.icon },
    precip: { minWidth: COL.precip * k },
    rain: { minWidth: COL.rain * k },
    snow: { minWidth: COL.snow * k },
    temp: { minWidth: COL.temp * k },
  };
  return (
    <View className="mb-4" style={fill ? GROW : undefined} testID={testID}>
      <SectionHeader
        title="5-day forecast"
        right={
          <DenseText className="text-caption text-text-3" testID="forecast-amount-units">
            {`rain ${rainUnit(units)} · snow ${snowUnit(units)}`}
          </DenseText>
        }
      />
      <View className="mx-4 rounded-lg bg-surface px-3" style={fill ? GROW : undefined}>
        <View className="min-h-[24px] flex-row items-center gap-[6px] py-1" testID="forecast-amount-header">
          <View style={w.day} />
          <View style={w.icon} />
          <View style={w.precip} />
          {/* Icon-only column marks, right-aligned over the last digit; the units are in the section header. */}
          <View className="flex-row items-center justify-end" style={w.rain} accessibilityLabel={`Rain, ${rainUnit(units)}`}>
            <View className="h-4 w-3 items-center justify-center">
              <Icon name="water" size={12} role="text-3" testID="forecast-header-rain" />
            </View>
          </View>
          <View className="flex-row items-center justify-end" style={w.snow} accessibilityLabel={`Snow, ${snowUnit(units)}`}>
            <View className="h-4 w-3 items-center justify-center">
              <Icon name="snowflake" size={12} role="text-3" testID="forecast-header-snow" />
            </View>
          </View>
        </View>
        {forecast.map((day, i) => {
          // Always the 3-letter day: the first row is today, and "Today" is wider than the column.
          const name = day.dayOfWeek.slice(0, 3);
          const spokenName = i === 0 ? 'Today' : day.dayOfWeek;
          const date = calendarDate(day.validDate);
          const glyph = getWeatherIcon(day.dayIcon ?? day.nightIcon);
          const precip = significantPrecip(day);
          const bar = scale ? rangeBar(day, scale) : null;
          const rain = formatRain(day.rain, units);
          const snow = formatSnow(day.snow);
          return (
            <View
              key={day.validDate}
              className={`min-h-[44px] flex-row items-center gap-[6px] ${i > 0 ? 'border-t border-border' : ''}`}
              style={fill ? GROW : undefined}
              accessible
              accessibilityLabel={[
                spokenName,
                date?.spoken,
                day.dayPhrase ?? day.nightPhrase,
                precip !== null ? `${precip} percent precipitation` : null,
                rain !== null ? `rain ${rain} ${rainUnit(units)}` : null,
                snow !== null ? `snow ${snow} ${snowUnit(units)}` : null,
                day.tempHigh !== null ? `high ${Math.round(day.tempHigh)}` : null,
                day.tempLow !== null ? `low ${Math.round(day.tempLow)}` : null,
              ]
                .filter(Boolean)
                .join(', ')}
              testID={`forecast-row-${day.validDate}`}
            >
              <View style={w.day}>
                <DenseText className="text-body font-medium leading-[18px] text-text-1">{name}</DenseText>
                {date && (
                  <DenseText
                    style={TNUM}
                    className="text-caption leading-[14px] text-text-2"
                    testID={`forecast-date-${day.validDate}`}
                  >
                    {date.day}
                  </DenseText>
                )}
              </View>
              <View className="items-center" style={w.icon}>
                {glyph && <Icon name={glyph} size={22} role="text-1" />}
              </View>
              <View className="items-end" style={w.precip} testID={`forecast-precip-cell-${day.validDate}`}>
                <DenseText style={TNUM} className="text-label text-precip" testID={`forecast-precip-${day.validDate}`}>
                  {precip !== null ? `${precip}%` : ''}
                </DenseText>
              </View>
              <View className="items-end" style={w.rain} testID={`forecast-rain-cell-${day.validDate}`}>
                <DenseText style={TNUM} className="text-label text-text-1" testID={`forecast-rain-${day.validDate}`}>
                  {rain ?? ''}
                </DenseText>
              </View>
              <View className="items-end" style={w.snow} testID={`forecast-snow-cell-${day.validDate}`}>
                <DenseText style={TNUM} className="text-label text-text-1" testID={`forecast-snow-${day.validDate}`}>
                  {snow ?? ''}
                </DenseText>
              </View>
              <View className="items-end" style={w.temp}>
                <DenseText style={TNUM} className="text-body text-text-2" testID={`forecast-low-${day.validDate}`}>
                  {deg(day.tempLow)}
                </DenseText>
              </View>
              <View className="h-1.5 min-w-[8px] flex-1 rounded-full bg-border" testID={`forecast-bar-${day.validDate}`}>
                {bar && (
                  <View
                    className="absolute h-1.5 rounded-full bg-text-2"
                    style={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%` }}
                    testID={`forecast-bar-fill-${day.validDate}`}
                  />
                )}
              </View>
              <View style={w.temp}>
                <DenseText style={TNUM} className="text-body text-text-1" testID={`forecast-high-${day.validDate}`}>
                  {deg(day.tempHigh)}
                </DenseText>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

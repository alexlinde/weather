import type { ReactNode } from 'react';
import { TNUM } from '../../../shared/theme/theme';
import { Text, View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon } from '../../../shared/ui/Icon';
import { forecastRows, type ForecastRow, type Units } from '../weather.utils';

interface TodayBlockProps {
  /** The 5-day forecast (day 0 for today / tonight, day 1 for tomorrow after sunset). */
  forecast: readonly ForecastDay[];
  /** Clock for the Today/Tonight → Tonight/Tomorrow switch at sunset. */
  now: number;
  /** Units the forecast was fetched in (labels the amounts: in / mm / cm). */
  units?: Units;
  /** The nowcast (one line when dry, chart when wet), rendered at the bottom. */
  nowcast?: ReactNode;
  testID?: string;
}

/**
 * Forecast row columns (pt): label 64 (axis B at 80) / icon 20 / precip 44 (right-aligned, one line: "100%") /
 * amount 56 (4 pt gap, then drop or
 * snowflake + value; snow wins when both; no unit text: metric "15–25cm" would not fit, the 5-day header and the
 * accessibility label carry it) / H|L 56 / phrase (flex).
 */
function ForecastRowView({ row, index }: { row: ForecastRow; index: number }) {
  const id = `today-row-${row.part}`;
  return (
    <View className={`min-h-5 flex-row items-start ${index > 0 ? 'mt-0.5' : ''}`} testID={id}>
      <Text
        className="w-16 text-label font-semibold leading-5 text-text-2"
        numberOfLines={1}
        accessibilityLabel={row.spokenLabel}
        testID={`${id}-label`}
      >
        {row.label}
      </Text>
      <View className="h-5 w-5 justify-center">
        {row.icon && <Icon name={row.icon} size={20} role="text-1" />}
      </View>
      <Text
        style={TNUM}
        className="w-11 text-right text-label leading-5 text-precip"
        numberOfLines={1}
        testID={`${id}-precip`}
      >
        {row.precip !== null ? `${row.precip}%` : ''}
      </Text>
      <View
        className="h-5 w-14 flex-row items-center pl-1"
        accessible={!!row.amount}
        accessibilityLabel={row.amount ? `${row.amount.kind} ${row.amount.value} ${row.amount.unit}` : undefined}
        testID={`${id}-amount`}
      >
        {row.amount ? (
          <>
            <Icon
              name={row.amount.kind === 'snow' ? 'snowflake' : 'water'}
              size={12}
              role="text-2"
              testID={`${id}-amount-${row.amount.kind}`}
            />
            <Text style={TNUM} className="ml-0.5 text-label text-text-1" numberOfLines={1}>
              {row.amount.value}
            </Text>
          </>
        ) : null}
      </View>
      <Text className="w-14 pl-2 text-label leading-5 text-text-2" numberOfLines={1} testID={`${id}-temp`}>
        {row.temp ? (
          <>
            {`${row.temp.kind} `}
            <Text style={TNUM} className="text-text-1">{row.temp.value}</Text>
          </>
        ) : null}
      </Text>
      <Text className="flex-1 text-body text-text-1" testID={`${id}-phrase`}>
        {row.phrase ?? '—'}
      </Text>
    </View>
  );
}

/**
 * Forecast below the hairline: two rows on fixed columns (Today + Tonight
 * until sunset, then Tonight + tomorrow by day name), then the nowcast. Sun and moon
 * times live in `SunMoonSection` below the fold.
 */
export function TodayBlock({ forecast, now, units = 'e', nowcast, testID }: TodayBlockProps) {
  const rows = forecastRows(forecast, now, units);

  return (
    <View className="px-4" testID={testID}>
      <View className="my-2 h-px bg-border" />
      {rows.length > 0 && (
        <View testID="today-rows">
          {rows.map((r, i) => (
            <ForecastRowView key={r.part} row={r} index={i} />
          ))}
        </View>
      )}
      {nowcast}
    </View>
  );
}

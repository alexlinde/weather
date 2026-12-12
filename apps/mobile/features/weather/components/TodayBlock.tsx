import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon } from '../../../shared/ui/Icon';
import { forecastRows, type ForecastRow } from '../weather.utils';

interface TodayBlockProps {
  /** The 5-day forecast (day 0 for today / tonight, day 1 for tomorrow after sunset). */
  forecast: readonly ForecastDay[];
  /** Clock for the Today/Tonight → Tonight/Tomorrow switch at sunset. */
  now: number;
  /** The nowcast (one line when dry, chart when wet), rendered at the bottom. */
  nowcast?: ReactNode;
  testID?: string;
}

/**
 * Forecast row columns (pt): label 64 (axis B at 80) / icon 24 / precip 32 (right-aligned) / H|L 56 (left,
 * after an 8 gap) / phrase (flex), so the numbers sit next to the label and icon and the phrase gets the rest.
 */
function ForecastRowView({ row, index }: { row: ForecastRow; index: number }) {
  const id = `today-row-${row.label.toLowerCase()}`;
  return (
    <View className={`min-h-5 flex-row items-start ${index > 0 ? 'mt-0.5' : ''}`} testID={id}>
      <Text className="w-16 text-label font-semibold leading-5 text-text-2" numberOfLines={1}>
        {row.label}
      </Text>
      <View className="h-5 w-6 justify-center">
        {row.icon && <Icon name={row.icon} size={20} role="text-1" />}
      </View>
      <Text className="w-8 text-right font-mono text-label leading-5 text-precip" testID={`${id}-precip`}>
        {row.precip !== null ? `${row.precip}%` : ''}
      </Text>
      <Text className="w-14 pl-2 text-label leading-5 text-text-2" numberOfLines={1} testID={`${id}-temp`}>
        {row.temp ? (
          <>
            {`${row.temp.kind} `}
            <Text className="font-mono text-text-1">{row.temp.value}</Text>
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
 * until sunset, then Tonight + Tomorrow), then the nowcast. Sun and moon
 * times live in `SunMoonSection` below the fold.
 */
export function TodayBlock({ forecast, now, nowcast, testID }: TodayBlockProps) {
  const rows = forecastRows(forecast, now);

  return (
    <View className="px-4" testID={testID}>
      <View className="my-2 h-px bg-border" />
      {rows.length > 0 && (
        <View testID="today-rows">
          {rows.map((r, i) => (
            <ForecastRowView key={r.label} row={r} index={i} />
          ))}
        </View>
      )}
      {nowcast}
    </View>
  );
}

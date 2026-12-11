import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon, type IconName } from '../../../shared/ui/Icon';
import { forecastRows, formatTimeParts, moonTimes, type ForecastRow } from '../weather.utils';

interface TodayBlockProps {
  /** The 5-day forecast (day 0 for today / tonight, day 1 for tomorrow after sunset). */
  forecast: readonly ForecastDay[];
  /** Clock for the Today/Tonight → Tonight/Tomorrow switch at sunset. */
  now: number;
  /** The nowcast (one line when dry, chart when wet), rendered at the bottom. */
  nowcast?: ReactNode;
  testID?: string;
}

/** Forecast row columns (pt): label 64 (axis B at 80) / icon 24 / phrase (flex) / precip 32 / H|L 44. */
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
      <Text className="flex-1 pr-2 text-body text-text-1" testID={`${id}-phrase`}>
        {row.phrase ?? '—'}
      </Text>
      <Text className="w-8 text-right font-mono text-label leading-5 text-precip" testID={`${id}-precip`}>
        {row.precip !== null ? `${row.precip}%` : ''}
      </Text>
      <Text className="w-11 text-right text-label leading-5 text-text-2" testID={`${id}-temp`}>
        {row.temp ? (
          <>
            {`${row.temp.kind} `}
            <Text className="font-mono text-text-1">{row.temp.value}</Text>
          </>
        ) : null}
      </Text>
    </View>
  );
}

/** A rise/set cell: thin arrow, mono time, sans AM/PM; a mono "—" when the event does not occur that day. */
function TimeCell({
  dir,
  iso,
  label,
  width,
  testID,
}: {
  dir: 'up' | 'down';
  iso: string | null | undefined;
  label: string;
  width: number;
  testID: string;
}) {
  const t = formatTimeParts(iso);
  return (
    <View
      style={{ width }}
      className="flex-row items-center"
      accessible
      accessibilityLabel={t ? `${label} ${t.time} ${t.period}` : `No ${label.toLowerCase()} today`}
      testID={testID}
    >
      <Icon name={dir === 'up' ? 'arrow-up-thin' : 'arrow-down-thin'} size={14} role="text-3" />
      {t ? (
        <Text className="ml-0.5 text-label text-text-1">
          <Text className="font-mono">{t.time}</Text>
          <Text className="text-caption text-text-2">{` ${t.period}`}</Text>
        </Text>
      ) : (
        <Text className="ml-0.5 font-mono text-label text-text-3">—</Text>
      )}
    </View>
  );
}

/** Sun / moon row columns (pt): glyph 24 (axis A) / rise 104 / set 96 (axis C) / phase (axis D). */
function AstroRow({ glyph, children, testID }: { glyph: IconName; children: ReactNode; testID: string }) {
  return (
    <View className="h-[18px] flex-row items-center" testID={testID}>
      <View className="w-6">
        <Icon name={glyph} size={16} role="text-3" testID={`${testID}-glyph`} />
      </View>
      {children}
    </View>
  );
}

/**
 * Forecast below the hairline: two rows on fixed columns (Today + Tonight
 * until sunset, then Tonight + Tomorrow), the sun/moon grid (rise/set times
 * on shared columns, the moon glyph from the phase), and the nowcast.
 */
export function TodayBlock({ forecast, now, nowcast, testID }: TodayBlockProps) {
  const today = forecast[0] ?? null;
  const rows = forecastRows(forecast, now);
  const moon = moonTimes(today);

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
      {today && (
        <View className="mt-2" testID="today-astro">
          <AstroRow glyph="white-balance-sunny" testID="today-sun">
            <TimeCell dir="up" iso={today.sunrise} label="Sunrise" width={104} testID="today-sunrise" />
            <TimeCell dir="down" iso={today.sunset} label="Sunset" width={96} testID="today-sunset" />
          </AstroRow>
          {moon && (
            <View className="mt-0.5">
              <AstroRow glyph={moon.icon} testID="today-moon">
                <TimeCell dir="up" iso={today.moonrise} label="Moonrise" width={104} testID="today-moonrise" />
                <TimeCell dir="down" iso={today.moonset} label="Moonset" width={96} testID="today-moonset" />
                {moon.phase ? (
                  <Text className="flex-1 text-caption text-text-2" numberOfLines={1} testID="today-moon-phase">
                    {moon.phase}
                  </Text>
                ) : null}
              </AstroRow>
            </View>
          )}
        </View>
      )}
      {nowcast}
    </View>
  );
}

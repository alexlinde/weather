import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { TNUM } from '../../../shared/theme/theme';
import { DenseText } from '../../../shared/ui/DenseText';
import { Icon } from '../../../shared/ui/Icon';
import {
  PRECIP_SIGNIFICANT_PCT,
  SNOW_MARK_WIDTH,
  amountColumnWidth,
  forecastRows,
  spokenAmount,
  type ForecastRow,
  type Units,
} from '../weather.utils';

interface TodayBlockProps {
  /** The 5-day forecast (day 0 for today / tonight, day 1 for tomorrow after sunset). */
  forecast: readonly ForecastDay[];
  /** Clock for the Today/Tonight → Tonight/Tomorrow switch at sunset. */
  now: number;
  /** Units the forecast was fetched in (the amounts' unit: in / mm / cm). */
  units?: Units;
  /** The nowcast (one line when dry, chart when wet), rendered at the bottom. */
  nowcast?: ReactNode;
  testID?: string;
}

/**
 * Forecast row columns (pt, explicit: Tailwind's rem widths are 14-based on native), left-aligned on the
 * hero strip's axes A / B / C at the default text size:
 *
 *   label 64 (x = 16) | H|L 64 (x = 80: kind slot 13, then the value) | chance 44 (x = 144) |
 *   amount 60 (x = 188; absent when both parts are dry, wider for long snow ranges: `amountColumnWidth`) |
 *   icon 18 + 6 | phrase (flex)
 *
 * Text follows the system text size up to `DENSE_MAX_FONT_SCALE` (`DenseText`); the chance and amount
 * columns, the kind slot and the row height grow by the same factor `k`. Every column in front of the
 * phrase is a `minWidth`, not a width, and its text has no `numberOfLines`: a number can push the phrase,
 * never ellipsize. The phrase takes the rest and wraps (2 lines at most).
 */
const LABEL_WIDTH = 64;
const TEMP_WIDTH = 64;
const TEMP_KIND_WIDTH = 13;
const CHANCE_WIDTH = 44;
export const TODAY_ROW_HEIGHT = 20;
const ROW_HEIGHT = TODAY_ROW_HEIGHT;
const ICON_SIZE = 18;

/** One line of the row: the label size on a 20 pt line, so every cell shares a baseline. */
const LINE = 'text-label leading-[20px]';

function ForecastRowView({ row, index, k, amountWidth }: { row: ForecastRow; index: number; k: number; amountWidth: number }) {
  const id = `today-row-${row.part}`;
  const rowHeight = ROW_HEIGHT * k;
  return (
    <View
      className={`flex-row items-start ${index > 0 ? 'mt-[2px]' : ''}`}
      style={{ minHeight: rowHeight }}
      accessible
      accessibilityRole="text"
      accessibilityLabel={row.spoken}
      testID={id}
    >
      <View style={{ minWidth: LABEL_WIDTH }}>
        <DenseText className={`${LINE} font-semibold text-text-2`} accessibilityLabel={row.spokenLabel} testID={`${id}-label`}>
          {row.label}
        </DenseText>
      </View>

      <View className="flex-row" style={{ minWidth: TEMP_WIDTH }} testID={`${id}-temp`}>
        {row.temp ? (
          <>
            {/* Fixed slot for H / L, so the values of both rows start on one axis. */}
            <View style={{ minWidth: TEMP_KIND_WIDTH * k }}>
              <DenseText className={`${LINE} text-text-2`}>{row.temp.kind}</DenseText>
            </View>
            <DenseText style={TNUM} className={`${LINE} text-text-1`}>
              {row.temp.value}
            </DenseText>
          </>
        ) : null}
      </View>

      {/* Precip blue only from the chance at which rain is in play; lower chances are shown muted. */}
      <View style={{ minWidth: CHANCE_WIDTH * k }}>
        <DenseText
          style={TNUM}
          className={`${LINE} ${row.precip !== null && row.precip >= PRECIP_SIGNIFICANT_PCT ? 'text-precip' : 'text-text-3'}`}
          testID={`${id}-precip`}
        >
          {row.precip !== null ? `${row.precip}%` : ''}
        </DenseText>
      </View>

      <View
        className="flex-row items-center"
        style={{ minWidth: amountWidth * k, minHeight: rowHeight }}
        accessibilityLabel={row.amount ? spokenAmount(row.amount) : undefined}
        testID={`${id}-amount`}
      >
        {row.amount ? (
          <>
            {/* Rain is the unmarked case; snow carries a snowflake ("in" alone would not tell them apart). */}
            {row.amount.kind === 'snow' ? (
              <View style={{ width: SNOW_MARK_WIDTH }}>
                <Icon name="snowflake" size={12} role="text-2" testID={`${id}-amount-snow`} />
              </View>
            ) : null}
            <DenseText style={TNUM} className={`${LINE} text-text-1`} testID={`${id}-amount-value`}>
              {row.amount.value}
              <DenseText className="text-caption text-text-2">{` ${row.amount.unit}`}</DenseText>
            </DenseText>
          </>
        ) : null}
      </View>

      <View className="items-center justify-center" style={{ width: ICON_SIZE, height: rowHeight }}>
        {row.icon && <Icon name={row.icon} size={ICON_SIZE} role="text-1" />}
      </View>
      {/* 18 pt lines + 1 pt above and below: one line sits on the row's baseline, two lines stay compact. */}
      <View className="ml-[6px] flex-1 py-[1px]">
        <DenseText className="text-label text-text-1" numberOfLines={2} testID={`${id}-phrase`}>
          {row.phrase ?? '—'}
        </DenseText>
      </View>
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
  const k = useDenseFontScale();
  const amountWidth = amountColumnWidth(rows);

  return (
    <View className="px-4" testID={testID}>
      <View className="my-2 h-px bg-border" />
      {rows.length > 0 && (
        <View testID="today-rows">
          {rows.map((r, i) => (
            <ForecastRowView key={r.part} row={r} index={i} k={k} amountWidth={amountWidth} />
          ))}
        </View>
      )}
      {nowcast}
    </View>
  );
}

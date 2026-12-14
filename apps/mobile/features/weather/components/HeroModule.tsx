import type { ReactNode } from 'react';
import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { TNUM } from '../../../shared/theme/theme';
import { View, TouchableOpacity } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import type { CurrentObservation } from '@weather-cloud/shared';
import {
  formatSigned,
  obsLines,
  stripCells,
  tempUnit,
  type PressureTrend,
  type StripCell,
  type TodayCondition,
  type Units,
} from '../weather.utils';
import { Icon, type IconName } from '../../../shared/ui/Icon';

interface HeroModuleProps {
  current: CurrentObservation;
  units: Units;
  /** Forecast condition for now (today's day part until sunset, then tonight's); see `todayCondition`. */
  condition?: TodayCondition | null;
  /** Pressure tendency for the strip's Baro cell. */
  trend?: PressureTrend | null;
  /** Clock for the observation age. */
  now?: number;
  /** Space above (pt): 8 after the alert rows, 4 straight under the header. */
  topGap?: 4 | 8;
  /** Tap on the station line (the dashboard opens the station picker); without it the line is plain text. */
  onStationPress?: () => void;
  testID?: string;
}

/** Strip column widths (pt) on the shared axes x = 16 / 80 / 144 / 240, then Total at 306 (fits "Total mm" at 375 pt wide). */
const STRIP_WIDTHS = [64, 64, 96, 66] as const;

/** Heights (pt at the default text size); they grow with the dense text scale so scaled lines never overlap. */
const TEMP_ROW_HEIGHT = 70;
const OBS_ROW_HEIGHT = 18;
const STRIP_VALUE_HEIGHT = 20;
/** Label cell of the observation rows: 48 wide including its 8 pt gutter. */
const OBS_LABEL_WIDTH = 48;

/**
 * The last strip cell takes the rest of the row and may run 8 pt into the page margin, so "Rain (today)"
 * (69 pt) is not cut at 390 pt and a scaled value is not wrapped.
 */
const LAST_STRIP_CELL = { flex: 1, marginRight: -8 } as const;

const TREND_ICON: Record<PressureTrend, IconName> = {
  rising: 'trending-up',
  falling: 'trending-down',
  steady: 'trending-neutral',
};

/** One label + value row of the observation column (label cell 48 wide incl. 8 gutter, so values share an axis). */
function ObsRow({ label, children, k, testID }: { label: string; children: ReactNode; k: number; testID: string }) {
  return (
    <View className="flex-row items-center" style={{ height: OBS_ROW_HEIGHT * k }} testID={testID}>
      {/* Label cell is a View (fixed 48 pt incl. an 8 pt gutter): padding/margins on
          Text are unreliable on native, and the old 40 pt Text left no gap once SF
          "Wind" filled it. */}
      <View className="pr-2" style={{ minWidth: OBS_LABEL_WIDTH }} testID={`${testID}-label`}>
        <DenseText className="text-label text-text-2" numberOfLines={1}>
          {label}
        </DenseText>
      </View>
      <View className="flex-1" testID={`${testID}-value`}>
        <DenseText className="text-label text-text-2" numberOfLines={1}>
          {children}
        </DenseText>
      </View>
    </View>
  );
}

function StripCellView({ cell, width, k }: { cell: StripCell; width?: number; k: number }) {
  return (
    // `minWidth`, not `width`: at the default text size every value fits its column; at the largest dense
    // text size a long value ("29.92 inHg" + trend) widens its cell instead of wrapping or clipping.
    <View style={width ? { minWidth: width } : LAST_STRIP_CELL} testID={`hero-strip-${cell.key}`}>
      <DenseText className="text-caption text-text-3" numberOfLines={1}>
        {cell.label}
      </DenseText>
      <View className="flex-row items-center" style={{ height: STRIP_VALUE_HEIGHT * k }}>
        {cell.value !== null ? (
          <DenseText style={TNUM} className="text-body text-text-1" testID={`hero-strip-${cell.key}-value`}>
            {cell.value}
            {cell.unit ? <DenseText className="text-caption text-text-2">{` ${cell.unit}`}</DenseText> : null}
          </DenseText>
        ) : (
          <DenseText style={TNUM} className="text-body text-text-3" testID={`hero-strip-${cell.key}-value`}>
            —
          </DenseText>
        )}
        {cell.trend ? (
          <View className="ml-0.5" testID={`hero-strip-trend-${cell.trend}`}>
            <Icon name={TREND_ICON[cell.trend]} size={14} role="text-2" />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Current conditions on fixed axes. Temperature row (70 pt): the temperature
 * block (128 wide) and the observation column at x = 144 with the forecast
 * condition (icon + phrase), wind, feels-like and, bottom-aligned, the station
 * line. Missing rows leave their space, so nothing below moves. Then, 4 below
 * (the temperature line's own bottom leading supplies the rest), the data
 * strip: Dew / RH / Baro / Rain rate / Total (today) in fixed columns.
 */
/** Screen-reader label of the station line ("Weather station KX1, KX2 offline, change"). */
export function stationLineLabel(id: string, fallbackFrom: string | null, pressable: boolean): string {
  return [`Weather station ${id}`, fallbackFrom ? `${fallbackFrom} offline` : null, pressable ? 'change' : null]
    .filter(Boolean)
    .join(', ');
}

export function HeroModule({
  current,
  units,
  condition,
  trend,
  now,
  topGap = 4,
  onStationPress,
  testID,
}: HeroModuleProps) {
  const temperatureUnit = tempUnit(units);
  const obs = obsLines(current, units, now ?? Date.now());
  const cells = stripCells(current, units, { trend });
  const station = [obs.station.distance, obs.station.age].filter(Boolean).join(' · ');
  const k = useDenseFontScale();

  return (
    <View className={`px-4 ${topGap === 8 ? 'mt-2' : 'mt-1'}`} testID={testID}>
      <View className="flex-row" style={{ height: TEMP_ROW_HEIGHT * k }}>
        <View className="w-[128px] flex-row items-start">
          {/* The display temperature does not follow the text size: three characters ("−10", "100") fill the block as designed. */}
          <DenseText
            className="text-display text-text-1"
            style={[TNUM, { letterSpacing: -2 }]}
            maxFontSizeMultiplier={1}
            accessibilityLabel={
              current.temp !== null ? `${Math.round(current.temp)} ${temperatureUnit}` : 'Temperature unavailable'
            }
            testID="hero-temp"
          >
            {formatSigned(current.temp)}
          </DenseText>
          <DenseText style={TNUM} className="ml-0.5 mt-1.5 text-headline text-text-2" maxFontSizeMultiplier={1} testID="hero-unit">
            {temperatureUnit}
          </DenseText>
        </View>

        <View className="flex-1 justify-between" testID="hero-obs">
          <View>
            {condition && (condition.icon || condition.phrase) ? (
              <View className="flex-row items-center" style={{ height: OBS_ROW_HEIGHT * k }} testID="hero-condition">
                <View style={{ width: OBS_LABEL_WIDTH }}>
                  {condition.icon && (
                    <Icon name={condition.icon} size={18} role="text-1" testID="hero-condition-icon" />
                  )}
                </View>
                {condition.phrase ? (
                  <DenseText className="flex-1 text-label text-text-1" numberOfLines={1} testID="hero-condition-phrase">
                    {condition.phrase}
                  </DenseText>
                ) : null}
              </View>
            ) : null}
            <ObsRow label="Wind" k={k} testID="hero-wind">
              {obs.wind ? (
                <>
                  <DenseText style={TNUM} className="text-text-1">{obs.wind.value}</DenseText>
                  {obs.wind.unit ? ` ${obs.wind.unit}` : ''}
                </>
              ) : (
                <DenseText className="text-text-3" accessibilityLabel="not available">—</DenseText>
              )}
            </ObsRow>
            {obs.feels && (
              <ObsRow label="Feels" k={k} testID="hero-feels-like">
                <DenseText style={TNUM} className="text-text-1">{obs.feels}</DenseText>
              </ObsRow>
            )}
          </View>
          {/* One line, same look as plain text; the hit area grows by hitSlop, not layout. */}
          <TouchableOpacity
            className="flex-row items-center"
            onPress={onStationPress}
            disabled={!onStationPress}
            hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
            accessibilityRole={onStationPress ? 'button' : 'text'}
            accessibilityLabel={stationLineLabel(obs.station.id, obs.station.fallbackFrom, !!onStationPress)}
            testID="hero-station-button"
          >
            {obs.station.fallbackFrom ? (
              <View className="mr-1" testID="hero-station-fallback">
                <Icon name="alert-circle-outline" size={12} role="danger" />
              </View>
            ) : null}
            <DenseText className="shrink text-caption text-text-3" numberOfLines={1} testID="hero-station">
              <DenseText style={TNUM}>{obs.station.id}</DenseText>
              {station ? ` · ${station}` : ''}
            </DenseText>
          </TouchableOpacity>
        </View>
      </View>

      <View className="mt-1 flex-row" testID="hero-strip">
        {cells.map((c, i) => (
          <StripCellView key={c.key} cell={c} width={STRIP_WIDTHS[i]} k={k} />
        ))}
        {cells.length < 5 && <View className="flex-1" />}
      </View>
    </View>
  );
}

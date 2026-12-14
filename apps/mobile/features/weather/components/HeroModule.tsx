import type { ReactNode } from 'react';
import { TNUM } from '../../../shared/theme/theme';
import { View, Text, TouchableOpacity } from 'react-native';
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

const TREND_ICON: Record<PressureTrend, IconName> = {
  rising: 'trending-up',
  falling: 'trending-down',
  steady: 'trending-neutral',
};

/** One label + value row of the observation column (label cell 48 wide incl. 8 gutter, so values share an axis). */
function ObsRow({ label, children, testID }: { label: string; children: ReactNode; testID: string }) {
  return (
    <View className="h-[18px] flex-row items-center" testID={testID}>
      {/* Label cell is a View (fixed 48 pt incl. an 8 pt gutter): padding/margins on
          Text are unreliable on native, and the old 40 pt Text left no gap once SF
          "Wind" filled it. */}
      <View className="w-12 pr-2" testID={`${testID}-label`}>
        <Text className="text-label text-text-2" numberOfLines={1}>
          {label}
        </Text>
      </View>
      <View className="flex-1" testID={`${testID}-value`}>
        <Text className="text-label text-text-2" numberOfLines={1}>
          {children}
        </Text>
      </View>
    </View>
  );
}

function StripCellView({ cell, width }: { cell: StripCell; width?: number }) {
  return (
    <View style={width ? { width } : { flex: 1 }} testID={`hero-strip-${cell.key}`}>
      <Text className="text-caption text-text-3" numberOfLines={1}>
        {cell.label}
      </Text>
      <View className="h-5 flex-row items-center">
        {cell.value !== null ? (
          <Text style={TNUM} className="text-body text-text-1" testID={`hero-strip-${cell.key}-value`}>
            {cell.value}
            {cell.unit ? <Text className="text-caption text-text-2">{` ${cell.unit}`}</Text> : null}
          </Text>
        ) : (
          <Text style={TNUM} className="text-body text-text-3" testID={`hero-strip-${cell.key}-value`}>
            —
          </Text>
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

  return (
    <View className={`px-4 ${topGap === 8 ? 'mt-2' : 'mt-1'}`} testID={testID}>
      <View className="h-[70px] flex-row">
        <View className="w-[128px] flex-row items-start">
          <Text
            className="text-display text-text-1"
            style={[TNUM, { letterSpacing: -2 }]}
            accessibilityLabel={
              current.temp !== null ? `${Math.round(current.temp)} ${temperatureUnit}` : 'Temperature unavailable'
            }
            testID="hero-temp"
          >
            {formatSigned(current.temp)}
          </Text>
          <Text style={TNUM} className="ml-0.5 mt-1.5 text-headline text-text-2" testID="hero-unit">
            {temperatureUnit}
          </Text>
        </View>

        <View className="flex-1 justify-between" testID="hero-obs">
          <View>
            {condition && (condition.icon || condition.phrase) ? (
              <View className="h-[18px] flex-row items-center" testID="hero-condition">
                <View className="w-12">
                  {condition.icon && (
                    <Icon name={condition.icon} size={18} role="text-1" testID="hero-condition-icon" />
                  )}
                </View>
                {condition.phrase ? (
                  <Text className="flex-1 text-label text-text-1" numberOfLines={1} testID="hero-condition-phrase">
                    {condition.phrase}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <ObsRow label="Wind" testID="hero-wind">
              {obs.wind ? (
                <>
                  <Text style={TNUM} className="text-text-1">{obs.wind.value}</Text>
                  {obs.wind.unit ? ` ${obs.wind.unit}` : ''}
                </>
              ) : (
                <Text className="text-text-3" accessibilityLabel="not available">—</Text>
              )}
            </ObsRow>
            {obs.feels && (
              <ObsRow label="Feels" testID="hero-feels-like">
                <Text style={TNUM} className="text-text-1">{obs.feels}</Text>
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
            <Text className="shrink text-caption text-text-3" numberOfLines={1} testID="hero-station">
              <Text style={TNUM}>{obs.station.id}</Text>
              {station ? ` · ${station}` : ''}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View className="mt-1 flex-row" testID="hero-strip">
        {cells.map((c, i) => (
          <StripCellView key={c.key} cell={c} width={STRIP_WIDTHS[i]} />
        ))}
        {cells.length < 5 && <View className="flex-1" />}
      </View>
    </View>
  );
}

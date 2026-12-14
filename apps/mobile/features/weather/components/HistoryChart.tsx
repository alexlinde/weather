import { useState } from 'react';
import { View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import Svg, { Rect, Line, Circle, Text as SvgText, G } from 'react-native-svg';
import type { HistoryDay } from '@weather-cloud/shared';
import { rainDecimals, rainUnit, type Units } from '../weather.utils';
import { useTheme, withAlpha, TNUM } from '../../../shared/theme/theme';
import { SectionHeader } from '../../../shared/ui/SectionHeader';

interface HistoryChartProps {
  history: HistoryDay[];
  currentTemp: number | null;
  units: Units;
  testID?: string;
}

const CHART_HEIGHT = 120;
const PADDING = { top: 12, bottom: 24, left: 40, right: 12 };
const BAR_GAP = 6;

export function HistoryChart({ history, currentTemp, units, testID }: HistoryChartProps) {
  const { width: windowWidth } = useWindowDimensions();
  // The chart's own width (it sits in a column on the desktop layout); the
  // window minus margins until the first layout.
  const [measured, setMeasured] = useState(0);
  const { colors } = useTheme();

  // Filter out days with no data
  const validDays = history.filter((d) => d.tempHigh !== null || d.tempLow !== null);
  if (validDays.length === 0) return null;

  const chartW = measured > 0 ? measured : windowWidth - 32; // mx-4 = 16px each side
  const innerW = chartW - PADDING.left - PADDING.right;
  const innerH = CHART_HEIGHT - PADDING.top - PADDING.bottom;
  const barW = Math.floor((innerW - BAR_GAP * (validDays.length - 1)) / validDays.length);

  // Compute temp range for Y axis
  const allTemps = validDays.flatMap((d) => [d.tempHigh, d.tempLow, currentTemp].filter((t): t is number => t !== null));
  const rawMin = Math.min(...allTemps);
  const rawMax = Math.max(...allTemps);
  const padding = Math.max((rawMax - rawMin) * 0.15, 5);
  const yMin = Math.floor(rawMin - padding);
  const yMax = Math.ceil(rawMax + padding);
  const yRange = yMax - yMin || 1;

  const toY = (temp: number) => innerH - ((temp - yMin) / yRange) * innerH;

  // Y axis ticks — 3-4 evenly spaced
  const tickCount = 4;
  const tickStep = Math.ceil(yRange / tickCount / 5) * 5;
  const ticks: number[] = [];
  for (let t = Math.ceil(yMin / tickStep) * tickStep; t <= yMax; t += tickStep) {
    ticks.push(t);
  }

  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="7-day temperature history" />
      <View
        className="mx-4 overflow-hidden rounded-lg bg-surface"
        onLayout={(e: LayoutChangeEvent) => setMeasured(e.nativeEvent.layout.width)}
        testID="history-chart-box"
      >
        <Svg testID="history-svg" width={chartW} height={CHART_HEIGHT + 4} viewBox={`0 0 ${chartW} ${CHART_HEIGHT + 4}`}>
          <G x={PADDING.left} y={PADDING.top}>
            {/* Y-axis grid lines and labels */}
            {ticks.map((t) => {
              const y = toY(t);
              return (
                <G key={t}>
                  <Line
                    x1={0}
                    y1={y}
                    x2={innerW}
                    y2={y}
                    stroke={colors.border}
                    strokeWidth={1}
                    strokeDasharray="4,4"
                  />
                  <SvgText
                    x={-4}
                    y={y}
                    textAnchor="end"
                    fontSize={12}
                    fill={colors['text-3']}
                   
                    alignmentBaseline="middle"
                  >
                    {t}°
                  </SvgText>
                </G>
              );
            })}

            {/* Bars */}
            {validDays.map((day, idx) => {
              const x = idx * (barW + BAR_GAP);
              const high = day.tempHigh ?? (day.tempLow ?? 0);
              const low = day.tempLow ?? (day.tempHigh ?? 0);
              const isToday = idx === validDays.length - 1;

              const barTop = toY(high);
              const barBottom = toY(low);
              const barHeight = Math.max(barBottom - barTop, 2);

              const dayLabel = new Date(day.date + 'T12:00:00').toLocaleDateString('en-US', {
                weekday: 'short',
              });

              const currentTempY =
                isToday && currentTemp !== null ? toY(currentTemp) : null;

              return (
                <G key={day.date}>
                  <Rect
                    x={x}
                    y={barTop}
                    width={barW}
                    height={barHeight}
                    fill={isToday ? colors['text-2'] : withAlpha(colors['text-2'], 0.35)}
                    rx={2}
                  />
                  {/* Day label */}
                  <SvgText
                    x={x + barW / 2}
                    y={innerH + 12}
                    textAnchor="middle"
                    fontSize={12}
                    fill={colors['text-3']}
                   
                  >
                    {dayLabel}
                  </SvgText>
                  {/* Current temp dot on today's bar */}
                  {currentTempY !== null && (
                    <Circle
                      cx={x + barW / 2}
                      cy={currentTempY}
                      r={4}
                      fill={colors['text-1']}
                      stroke={colors.surface}
                      strokeWidth={1.5}
                    />
                  )}
                </G>
              );
            })}
          </G>
        </Svg>

        {/* Precipitation row */}
        {validDays.some((d) => d.precipTotal !== null && d.precipTotal > 0) && (
          <View className="border-t border-border pb-2 pt-2" style={{ paddingLeft: PADDING.left, paddingRight: PADDING.right }}>
            <View className="flex-row" style={{ gap: BAR_GAP }}>
              {validDays.map((d) => (
                <View key={d.date} className="items-center" style={{ width: barW }}>
                  <DenseText style={TNUM} className="text-caption text-precip">
                    {d.precipTotal !== null && d.precipTotal > 0 ? d.precipTotal.toFixed(rainDecimals(units)) : ''}
                  </DenseText>
                </View>
              ))}
            </View>
            <DenseText className="mt-1 text-caption text-text-3">Precipitation ({rainUnit(units)})</DenseText>
          </View>
        )}
      </View>
    </View>
  );
}

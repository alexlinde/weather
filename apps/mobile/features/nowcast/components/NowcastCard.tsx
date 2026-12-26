import { useEffect, useState } from 'react';
import { TouchableOpacity, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import Svg, { Rect, Line, Text as SvgText } from 'react-native-svg';
import type { NowcastResponse } from '@weather-cloud/shared';
import { useNowcastStore, EMPTY_LOCATION_NOWCAST, NOWCAST_POLL_MS } from '../nowcast.store';
import {
  barHeightFraction,
  barOpacity,
  hasPrecip,
  intensityColor,
  nowcastSummary,
  precipTypeSuffix,
  tickLabel,
  tickMinutes,
} from '../nowcast.utils';
import { NowcastLegend } from './NowcastLegend';
import type { Units } from '../../weather/weather.utils';
import { useCaptureHide } from '../../../shared/share/captureHide';
import { useTheme } from '../../../shared/theme/theme';
import { Icon } from '../../../shared/ui/Icon';
import { useAppForeground } from '../../../shared/lib/useAppForeground';
import Animated from 'react-native-reanimated';
import { fadeIn, fadeOut, linearLayout, useMotionOK } from '../../../shared/ui/motion';

interface NowcastCardProps {
  locationId: string;
  /** Null coordinates (e.g. home before its first observation): the card is hidden. */
  lat: number | null;
  lon: number | null;
  /** Units of the legend's rain rates. */
  units?: Units;
  /** Take the free height of the card (desktop): the bars grow with it. */
  fill?: boolean;
  testID?: string;
}

/** Space above (pt): apart from the today / tonight rows (2 pt between those), without a line of its own. */
export const NOWCAST_GAP = 12;
const GROW = { flexGrow: 1 } as const;

/** Bars 24 + tick row 16; the least it gets with `fill`. */
const CHART_HEIGHT = 40;
const PLOT = { marginTop: 6, minHeight: CHART_HEIGHT, overflow: 'hidden' } as const;
const LEGEND = { marginTop: 8 } as const;
/** Makes the 18 pt line a 44 pt target: up to the row above, and over the bars below. */
const LINE_SLOP = { top: 12, bottom: 14 } as const;
const PAD = { top: 0, bottom: 16, left: 0, right: 4 };
const BAR_GAP = 2;

export function NowcastChart({
  data,
  width,
  height = CHART_HEIGHT,
  testID,
}: {
  data: NowcastResponse;
  width: number;
  height?: number;
  testID?: string;
}) {
  const { colors } = useTheme();
  const innerW = width - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const n = data.steps.length;
  // The axis always spans the nominal hour so a truncated forecast reads as such.
  const span = Math.max(60, data.horizon_min);
  const slotW = innerW / (span / data.step_min + 1);
  const barW = Math.max(2, slotW - BAR_GAP);
  const x = (minutes: number) => PAD.left + (minutes / data.step_min) * slotW;

  return (
    // Out of the flow: a chart drawn for a taller card never holds the card open.
    <Svg width={width} height={height} style={{ position: 'absolute', top: 0, left: 0 }} testID={testID}>
      <Line
        x1={PAD.left}
        x2={width - PAD.right}
        y1={PAD.top + innerH}
        y2={PAD.top + innerH}
        stroke={colors.border}
        strokeWidth={1}
      />
      {data.steps.map((s) => {
        const h = barHeightFraction(s) * innerH;
        const stub = s.intensity === 'none' && s.probability >= 0.05;
        if (h <= 0 && !stub) return null;
        const barH = h > 0 ? h : 2;
        return (
          <Rect
            key={s.minutes}
            testID={`nowcast-bar-${s.minutes}`}
            x={x(s.minutes)}
            y={PAD.top + innerH - barH}
            width={barW}
            height={barH}
            rx={1}
            fill={s.intensity === 'none' ? colors['text-3'] : intensityColor(s.intensity, data.precip_type)}
            opacity={h > 0 ? barOpacity(s) : 0.6}
          />
        );
      })}
      {tickMinutes(span).map((m) => (
        <SvgText
          key={m}
          x={Math.min(x(m) + barW / 2, width - PAD.right)}
          y={height - 4}
          fontSize={12}
          fill={colors['text-3']}
          textAnchor={m === 0 ? 'start' : m === span ? 'end' : 'middle'}
        >
          {tickLabel(m, span)}
        </SvgText>
      ))}
      {n > 0 && data.horizon_min < span && (
        <Line
          x1={x(data.horizon_min) + barW + BAR_GAP / 2}
          x2={x(data.horizon_min) + barW + BAR_GAP / 2}
          y1={PAD.top}
          y2={PAD.top + innerH}
          stroke={colors['text-3']}
          strokeDasharray="2,2"
        />
      )}
    </Svg>
  );
}

/**
 * Next-hour nowcast for the today block: one line (icon column + summary; the
 * radar age lives on the timeline below) and, when precipitation is expected,
 * the 5-min bar chart across the card; the line then opens and closes the legend under the bars. Its animated views take `style` only: they ignore `className` on web.
 */
export function NowcastCard({ locationId, lat, lon, units = 'e', fill = false, testID }: NowcastCardProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [legendOpen, setLegendOpen] = useState(false);
  const hideInPicture = useCaptureHide();
  const { width: windowWidth } = useWindowDimensions();
  const entry = useNowcastStore((s) => s.byLocation[locationId]) ?? EMPTY_LOCATION_NOWCAST;
  const fetchNowcast = useNowcastStore((s) => s.fetchNowcast);
  const refreshIfNewFrame = useNowcastStore((s) => s.refreshIfNewFrame);
  const hasPoint = lat !== null && lon !== null;
  const motion = useMotionOK();

  useEffect(() => {
    if (lat === null || lon === null) return;
    void fetchNowcast(locationId, lat, lon);
    const timer = setInterval(() => void refreshIfNewFrame(locationId, lat, lon), NOWCAST_POLL_MS);
    return () => clearInterval(timer);
  }, [locationId, lat, lon, fetchNowcast, refreshIfNewFrame]);

  // Back in the foreground: pick up a newer radar frame right away.
  useAppForeground(() => {
    if (lat !== null && lon !== null) void refreshIfNewFrame(locationId, lat, lon);
  });

  if (!hasPoint) return null;
  const { data, loading, error } = entry;
  if (!data && !loading && !error) return null;

  const wet = data ? hasPrecip(data) : false;
  const typeLabel = data && wet ? precipTypeSuffix(data.summary, data.precip_type) : null;
  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
    setSize({ width: layout.width, height: layout.height });

  return (
    // The card's own frame eases to its new height when the chart appears or goes (the chart fades); nothing outside
    // the card animates (the radar map below just moves).
    <Animated.View
      style={[{ marginTop: NOWCAST_GAP }, fill && wet && GROW]}
      layout={linearLayout(motion)}
      testID={testID}
    >
      <TouchableOpacity
        className="min-h-[18px] flex-row items-center"
        onPress={() => setLegendOpen((open) => !open)}
        disabled={!wet}
        hitSlop={LINE_SLOP}
        accessibilityRole={wet ? 'button' : 'text'}
        accessibilityState={wet ? { expanded: legendOpen } : undefined}
        accessibilityHint={wet ? 'Explains the bars' : undefined}
        testID="nowcast-line"
      >
        <View className="w-6">
          <Icon name="umbrella-outline" size={16} role={wet ? 'precip' : 'text-3'} />
        </View>
        {data ? (
          <DenseText className="flex-1 text-label text-text-1" numberOfLines={1} testID="nowcast-summary">
            {nowcastSummary(data, units)}
            {typeLabel ? (
              <DenseText className="text-precip" testID="nowcast-precip-type">{` · ${typeLabel}`}</DenseText>
            ) : null}
          </DenseText>
        ) : loading ? (
          <DenseText className="flex-1 text-label text-text-2" numberOfLines={1} testID="nowcast-loading">
            Loading radar nowcast…
          </DenseText>
        ) : (
          <DenseText className="flex-1 text-label text-text-2" numberOfLines={1} testID="nowcast-error">
            Radar nowcast unavailable
          </DenseText>
        )}
        {wet ? (
          <View className="ml-2" style={hideInPicture} testID="nowcast-legend-chevron">
            <Icon name={legendOpen ? 'chevron-up' : 'chevron-down'} size={18} role="text-2" />
          </View>
        ) : null}
      </TouchableOpacity>
      {data && wet && (
        <Animated.View
          style={[PLOT, fill && GROW]}
          onLayout={onLayout}
          entering={fadeIn(motion)}
          exiting={fadeOut(motion)}
          testID="nowcast-plot"
        >
          <NowcastChart
            data={data}
            width={size.width > 0 ? size.width : Math.max(120, windowWidth - 56)}
            height={fill ? Math.max(size.height, CHART_HEIGHT) : CHART_HEIGHT}
            testID="nowcast-chart"
          />
        </Animated.View>
      )}
      {data && wet && legendOpen ? (
        <Animated.View style={LEGEND} entering={fadeIn(motion)} exiting={fadeOut(motion)}>
          <NowcastLegend data={data} units={units} />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

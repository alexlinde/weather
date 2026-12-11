import { useEffect, useState } from 'react';
import { View, Text, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Svg, { Rect, Line, Text as SvgText } from 'react-native-svg';
import type { NowcastResponse } from '@weather-cloud/shared';
import { useNowcastStore, EMPTY_LOCATION_NOWCAST, NOWCAST_POLL_MS } from '../nowcast.store';
import {
  barHeightFraction,
  barOpacity,
  frameAgeLabel,
  hasPrecip,
  intensityColor,
  precipTypeLabel,
  tickLabel,
  tickMinutes,
} from '../nowcast.utils';
import { useTheme } from '../../../shared/theme/theme';
import { Icon } from '../../../shared/ui/Icon';

interface NowcastCardProps {
  locationId: string;
  /** Null coordinates (e.g. home before its first observation): the card is hidden. */
  lat: number | null;
  lon: number | null;
  testID?: string;
}

const CHART_HEIGHT = 60;
const PAD = { top: 4, bottom: 20, left: 4, right: 4 };
const BAR_GAP = 2;

export function NowcastChart({ data, width, testID }: { data: NowcastResponse; width: number; testID?: string }) {
  const { colors } = useTheme();
  const innerW = width - PAD.left - PAD.right;
  const innerH = CHART_HEIGHT - PAD.top - PAD.bottom;
  const n = data.steps.length;
  // The axis always spans the nominal hour so a truncated forecast reads as such.
  const span = Math.max(60, data.horizon_min);
  const slotW = innerW / (span / data.step_min + 1);
  const barW = Math.max(2, slotW - BAR_GAP);
  const x = (minutes: number) => PAD.left + (minutes / data.step_min) * slotW;

  return (
    <Svg width={width} height={CHART_HEIGHT} testID={testID}>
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
        const height = h > 0 ? h : 2;
        return (
          <Rect
            key={s.minutes}
            testID={`nowcast-bar-${s.minutes}`}
            x={x(s.minutes)}
            y={PAD.top + innerH - height}
            width={barW}
            height={height}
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
          y={CHART_HEIGHT - 4}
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
 * Next-hour nowcast for the today block: one line (summary · age) when dry; the
 * summary, precip type and the 5-min bar chart when precipitation is expected.
 */
export function NowcastCard({ locationId, lat, lon, testID }: NowcastCardProps) {
  const [width, setWidth] = useState(0);
  const { width: windowWidth } = useWindowDimensions();
  const entry = useNowcastStore((s) => s.byLocation[locationId]) ?? EMPTY_LOCATION_NOWCAST;
  const fetchNowcast = useNowcastStore((s) => s.fetchNowcast);
  const refreshIfNewFrame = useNowcastStore((s) => s.refreshIfNewFrame);
  const hasPoint = lat !== null && lon !== null;

  useEffect(() => {
    if (lat === null || lon === null) return;
    void fetchNowcast(locationId, lat, lon);
    const timer = setInterval(() => void refreshIfNewFrame(locationId, lat, lon), NOWCAST_POLL_MS);
    return () => clearInterval(timer);
  }, [locationId, lat, lon, fetchNowcast, refreshIfNewFrame]);

  if (!hasPoint) return null;
  const { data, loading, error } = entry;
  if (!data && !loading && !error) return null;

  const wet = data ? hasPrecip(data) : false;
  const typeLabel = data && wet ? precipTypeLabel(data.precip_type) : null;
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  return (
    <View className="mt-1" onLayout={onLayout} testID={testID}>
      <View className="flex-row items-center gap-1.5">
        <Icon name="umbrella-outline" size={16} role={wet ? 'precip' : 'text-3'} />
        {data ? (
          <Text className="flex-1 text-label text-text-1" numberOfLines={2} testID="nowcast-summary">
            {data.summary}
          </Text>
        ) : loading ? (
          <Text className="flex-1 text-label text-text-2" testID="nowcast-loading">
            Loading radar nowcast…
          </Text>
        ) : (
          <Text className="flex-1 text-label text-text-2" testID="nowcast-error">
            Radar nowcast unavailable
          </Text>
        )}
        {typeLabel && (
          <Text className="text-label font-medium text-precip" testID="nowcast-precip-type">
            {typeLabel}
          </Text>
        )}
        {data && (
          <Text className="text-caption text-text-3" testID="nowcast-frame-age">
            {frameAgeLabel(data.frame_timestamp, Date.now())}
          </Text>
        )}
      </View>
      {data && wet && (
        <NowcastChart data={data} width={width > 0 ? width : Math.max(120, windowWidth - 32)} testID="nowcast-chart" />
      )}
    </View>
  );
}

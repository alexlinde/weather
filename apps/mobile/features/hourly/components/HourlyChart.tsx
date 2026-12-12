import { useMemo, useState, type ReactNode } from 'react';
import { Platform, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { HourlyForecast } from '@weather-cloud/shared';
import { fonts, useTheme, withAlpha } from '../../../shared/theme/theme';
import { formatSigned } from '../../weather/weather.utils';
import {
  NWS_DASH,
  SERIES_COLORS,
  buildModel,
  lineText,
  linePath,
  observedLine,
  leaveResetsSelection,
  precipMax,
  readout,
  shortHourLabel,
  slotAt,
  sourceLine,
  tempScale,
  windMax,
  type HourlyModel,
} from '../hourly.utils';

// Layout (pt). Panels share the x axis: temperature, precipitation, wind arrows, wind, time axis.
const PAD_L = 40;
const PAD_R = 8;
const TEMP_TOP = 8;
const TEMP_H = 128;
const PRECIP_TOP = TEMP_TOP + TEMP_H + 10;
const PRECIP_H = 34;
const ARROW_TOP = PRECIP_TOP + PRECIP_H + 4;
const ARROW_H = 14;
const WIND_TOP = ARROW_TOP + ARROW_H + 2;
const WIND_H = 30;
const AXIS_TOP = WIND_TOP + WIND_H + 2;
export const HOURLY_CHART_HEIGHT = AXIS_TOP + 18;
const ARROW_EVERY = 6;

interface HourlyChartProps {
  data: HourlyForecast;
  nowMs: number;
  width: number;
  testID?: string;
}

/** Index under a touch / pointer x offset (pt from the chart's left edge). */
function indexAtX(x: number, innerW: number, count: number): number {
  return slotAt((x - PAD_L) / innerW, count);
}

/**
 * NWS hourly chart with the station's observed hours overlaid: temperature and
 * dew point (NWS dashed, observed solid), precipitation chance and amount,
 * wind speed and gust with direction arrows. Tap / drag (native) or hover
 * (web) reads one hour; otherwise the readout shows the current hour.
 */
export function HourlyChart({ data, nowMs, width, testID }: HourlyChartProps) {
  const { colors, scheme } = useTheme();
  const series = SERIES_COLORS[scheme];
  const model = useMemo(() => buildModel(data, nowMs), [data, nowMs]);
  const [selected, setSelected] = useState<number | null>(null);

  if (!model) {
    return (
      <Text className="px-4 text-label text-text-2" testID="hourly-no-window">
        NWS hourly has no hours for now
      </Text>
    );
  }

  const n = model.slots.length;
  const innerW = Math.max(10, width - PAD_L - PAD_R);
  const x = (i: number) => PAD_L + (i / (n - 1)) * innerW;
  const slotW = innerW / (n - 1);
  const index = selected !== null && selected < n ? selected : model.nowIndex;
  const info = readout(model, index, data);

  const onTouch = (e: GestureResponderEvent) => setSelected(indexAtX(e.nativeEvent.locationX, innerW, n));
  const hoverProps =
    Platform.OS === 'web'
      ? {
          onPointerMove: (e: { nativeEvent: { offsetX?: number; pointerType?: string } }) => {
            if (e.nativeEvent.pointerType === 'mouse' && typeof e.nativeEvent.offsetX === 'number') {
              setSelected(indexAtX(e.nativeEvent.offsetX, innerW, n));
            }
          },
          // Only a mouse leaving resets to now: browsers also fire pointerleave when a finger lifts, and a tapped hour
          // should stay selected (as on native).
          onPointerLeave: (e: { nativeEvent: { pointerType?: string } }) => {
            if (leaveResetsSelection(e.nativeEvent.pointerType)) setSelected(null);
          },
        }
      : {};

  return (
    <View testID={testID}>
      <Readout info={info} testID="hourly-readout" />
      <View style={{ width, height: HOURLY_CHART_HEIGHT }}>
        <ChartSvg model={model} data={data} width={width} x={x} slotW={slotW} selected={index} />
        <View
          style={{ position: 'absolute', left: 0, top: 0, width, height: HOURLY_CHART_HEIGHT }}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          // Let the page scroll take over a vertical swipe.
          onResponderTerminationRequest={() => true}
          onResponderGrant={onTouch}
          onResponderMove={onTouch}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`NWS hourly chart. ${info.title}. ${info.lines.map((l) => `${l.label} ${lineText(l)}`).join('. ')}`}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => {
            const step = e.nativeEvent.actionName === 'increment' ? 1 : -1;
            setSelected(Math.max(0, Math.min(n - 1, index + step)));
          }}
          testID="hourly-scrub"
          {...hoverProps}
        />
      </View>
      <Legend colors={{ temp: series.temp, dew: series.dew, rain: colors.precip, snow: series.snow, line: colors['text-2'] }} />
      <Text className="mt-1 px-3 text-caption text-text-3" numberOfLines={1} testID="hourly-source">
        {sourceLine(data)}
      </Text>
      {observedLine(data, model.hasObserved) !== null && (
        <Text className="px-3 text-caption text-text-3" numberOfLines={1} testID="hourly-observed-source">
          {observedLine(data, model.hasObserved)}
        </Text>
      )}
    </View>
  );
}

function Readout({ info, testID }: { info: ReturnType<typeof readout>; testID?: string }) {
  return (
    <View className="px-3 pb-1 pt-2" testID={testID}>
      <Text className="text-label font-semibold text-text-1" testID="hourly-readout-title">
        {info.title}
      </Text>
      {info.lines.map((line) => (
        <View key={line.label} className="min-h-[16px] flex-row items-baseline" testID={`hourly-readout-${line.label.toLowerCase()}`}>
          <Text className="w-12 text-caption text-text-3">{line.label}</Text>
          <Text className="flex-1 text-caption text-text-1" numberOfLines={1} accessibilityLabel={lineText(line)}>
            {line.parts.map((p, i) => (
              <Text key={i} className={p.mono ? 'font-mono' : undefined}>
                {p.text}
              </Text>
            ))}
            {line.diff ? (
              <Text className="text-text-2">
                {' ('}
                <Text className="font-mono">{line.diff}</Text>
                {')'}
              </Text>
            ) : null}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Legend({ colors }: { colors: { temp: string; dew: string; rain: string; snow: string; line: string } }) {
  const item = (key: string, label: string, swatch: ReactNode) => (
    <View key={key} className="mr-3 flex-row items-center">
      <Svg width={16} height={10}>
        {swatch}
      </Svg>
      <Text className="ml-1 text-caption text-text-3">{label}</Text>
    </View>
  );
  return (
    <View className="mt-1 flex-row flex-wrap px-3" testID="hourly-legend">
      {item('nws', 'NWS', <Line x1={1} x2={15} y1={5} y2={5} stroke={colors.line} strokeWidth={1.5} strokeDasharray={NWS_DASH} />)}
      {item('temp', 'Temp', <Rect x={3} y={2} width={10} height={6} rx={2} fill={colors.temp} />)}
      {item('dew', 'Dew pt', <Rect x={3} y={2} width={10} height={6} rx={2} fill={colors.dew} />)}
      {item('rain', 'Rain', <Rect x={3} y={1} width={10} height={8} fill={colors.rain} />)}
      {item('snow', 'Snow', <Rect x={3} y={1} width={10} height={8} fill={colors.snow} />)}
    </View>
  );
}

interface ChartSvgProps {
  model: HourlyModel;
  data: HourlyForecast;
  width: number;
  x: (i: number) => number;
  slotW: number;
  selected: number;
}

function ChartSvg({ model, data, width, x, slotW, selected }: ChartSvgProps) {
  const { colors, scheme } = useTheme();
  const series = SERIES_COLORS[scheme];
  const units = data.units;
  const { slots, nowIndex } = model;
  const t = tempScale(model);
  const pMax = precipMax(model, units);
  const wMax = windMax(model, units);
  const right = width - PAD_R;

  const tempY = (v: number | null | undefined) =>
    v === null || v === undefined || !t ? null : TEMP_TOP + TEMP_H - ((v - t.min) / (t.max - t.min || 1)) * TEMP_H;
  const windY = (v: number | null | undefined) =>
    v === null || v === undefined ? null : WIND_TOP + WIND_H - (Math.min(v, wMax) / wMax) * WIND_H;
  const path = (get: (i: number) => number | null) => linePath(slots.map((_, i) => ({ x: x(i), y: get(i) })));

  const nowX = PAD_L + ((model.nowMs - model.startMs) / (model.endMs - model.startMs)) * (right - PAD_L);
  const barW = Math.max(1, slotW - 1);
  const sel = slots[selected];

  return (
    <Svg width={width} height={HOURLY_CHART_HEIGHT} testID="hourly-svg">
      {/* Past: a tint behind the observed hours. */}
      <Rect x={PAD_L} y={TEMP_TOP} width={Math.max(0, nowX - PAD_L)} height={AXIS_TOP - TEMP_TOP} fill={colors['surface-2']} />

      {/* Temperature grid. */}
      {t?.ticks.map((v) => {
        const y = tempY(v) ?? 0;
        return (
          <G key={`t${v}`}>
            <Line x1={PAD_L} x2={right} y1={y} y2={y} stroke={colors.border} strokeWidth={1} strokeDasharray="2,4" />
            <SvgText x={PAD_L - 4} y={y + 4} fontSize={12} fontFamily={fonts.mono} fill={colors['text-3']} textAnchor="end">
              {`${formatSigned(v)}°`}
            </SvgText>
          </G>
        );
      })}

      {/* Midnights and 6-hour ticks. */}
      {slots.map((s, i) => {
        if (s.local.hour % 6 !== 0) return null;
        const midnight = s.local.hour === 0;
        return (
          <G key={`d${s.ms}`}>
            {midnight && (
              <Line x1={x(i)} x2={x(i)} y1={TEMP_TOP} y2={AXIS_TOP} stroke={colors.border} strokeWidth={1} />
            )}
            <SvgText
              x={x(i)}
              y={AXIS_TOP + 13}
              fontSize={12}
              fill={midnight ? colors['text-2'] : colors['text-3']}
              fontWeight={midnight ? '600' : undefined}
              textAnchor={i === 0 ? 'start' : i === slots.length - 1 ? 'end' : 'middle'}
            >
              {midnight ? s.local.dow : shortHourLabel(s.local.hour)}
            </SvgText>
          </G>
        );
      })}

      {/* Temperature and dew point: NWS dashed, observed solid. */}
      <Path d={path((i) => tempY(slots[i].fc?.dewPoint))} stroke={series.dew} strokeWidth={1.5} strokeDasharray={NWS_DASH} fill="none" testID="hourly-nws-dew" />
      <Path d={path((i) => tempY(slots[i].fc?.temp))} stroke={series.temp} strokeWidth={1.5} strokeDasharray={NWS_DASH} fill="none" testID="hourly-nws-temp" />
      <Path d={path((i) => tempY(slots[i].obs?.dewPoint))} stroke={series.dew} strokeWidth={2.25} fill="none" testID="hourly-obs-dew" />
      <Path d={path((i) => tempY(slots[i].obs?.temp))} stroke={series.temp} strokeWidth={2.25} fill="none" testID="hourly-obs-temp" />

      {/* Precipitation: chance (faint, 0–100 %), NWS amount per hour (rain / snow), observed amount (narrow). */}
      <SvgText x={PAD_L - 4} y={PRECIP_TOP + PRECIP_H / 2 + 4} fontSize={12} fill={colors['text-3']} textAnchor="end">
        Precip
      </SvgText>
      <Line x1={PAD_L} x2={right} y1={PRECIP_TOP + PRECIP_H} y2={PRECIP_TOP + PRECIP_H} stroke={colors.border} strokeWidth={1} />
      {slots.map((s, i) => {
        if (i === slots.length - 1) return null;
        const pop = s.fc?.pop ?? 0;
        const amt = s.fc?.precip ?? 0;
        const obs = s.obs?.precip ?? 0;
        const snowy = (s.fc?.snow ?? 0) > 0;
        const ph = (Math.min(pop, 100) / 100) * PRECIP_H;
        const ah = Math.min(1, amt / pMax) * PRECIP_H;
        const oh = Math.min(1, obs / pMax) * PRECIP_H;
        return (
          <G key={`p${s.ms}`}>
            {ph > 0 && <Rect x={x(i)} y={PRECIP_TOP + PRECIP_H - ph} width={barW} height={ph} fill={withAlpha(colors.precip, 0.18)} />}
            {ah > 0 && (
              <Rect
                x={x(i)}
                y={PRECIP_TOP + PRECIP_H - Math.max(1.5, ah)}
                width={barW}
                height={Math.max(1.5, ah)}
                fill={snowy ? series.snow : colors.precip}
                testID={snowy ? `hourly-snow-${i}` : `hourly-rain-${i}`}
              />
            )}
            {oh > 0 && (
              <Rect
                x={x(i) + barW * 0.3}
                y={PRECIP_TOP + PRECIP_H - Math.max(1.5, oh)}
                width={Math.max(1, barW * 0.4)}
                height={Math.max(1.5, oh)}
                fill={colors['text-1']}
                testID={`hourly-obs-precip-${i}`}
              />
            )}
          </G>
        );
      })}

      {/* Wind direction arrows (NWS, every 6 h; pointing downwind). */}
      {slots.map((s, i) => {
        const dir = s.fc?.windDir;
        if (i % ARROW_EVERY !== 0 || dir === null || dir === undefined || (s.fc?.windSpeed ?? 0) < 1) return null;
        const cx = x(i);
        const cy = ARROW_TOP + ARROW_H / 2;
        return (
          <Path
            key={`a${s.ms}`}
            d={`M${cx} ${cy - 5} L${cx} ${cy + 5} M${cx - 3} ${cy + 2} L${cx} ${cy + 5} L${cx + 3} ${cy + 2}`}
            stroke={colors['text-2']}
            strokeWidth={1.25}
            fill="none"
            transform={`rotate(${dir} ${cx} ${cy})`}
          />
        );
      })}

      {/* Wind speed (text-2) and gust (text-3): NWS dashed, observed solid. */}
      <SvgText x={PAD_L - 4} y={WIND_TOP + 10} fontSize={12} fontFamily={fonts.mono} fill={colors['text-3']} textAnchor="end">
        {String(wMax)}
      </SvgText>
      <SvgText x={PAD_L - 4} y={WIND_TOP + WIND_H} fontSize={12} fill={colors['text-3']} textAnchor="end">
        Wind
      </SvgText>
      <Line x1={PAD_L} x2={right} y1={WIND_TOP + WIND_H} y2={WIND_TOP + WIND_H} stroke={colors.border} strokeWidth={1} />
      <Path d={path((i) => windY(slots[i].fc?.windGust))} stroke={colors['text-3']} strokeWidth={1.25} strokeDasharray={NWS_DASH} fill="none" />
      <Path d={path((i) => windY(slots[i].fc?.windSpeed))} stroke={colors['text-2']} strokeWidth={1.5} strokeDasharray={NWS_DASH} fill="none" />
      <Path d={path((i) => windY(slots[i].obs?.windGust))} stroke={colors['text-3']} strokeWidth={1.75} fill="none" />
      <Path d={path((i) => windY(slots[i].obs?.windSpeed))} stroke={colors['text-2']} strokeWidth={2} fill="none" />

      {/* Now marker. */}
      <Line x1={nowX} x2={nowX} y1={TEMP_TOP} y2={AXIS_TOP} stroke={colors['text-2']} strokeWidth={1} testID="hourly-now" />

      {/* Selected hour. */}
      {selected !== nowIndex && (
        <Line x1={x(selected)} x2={x(selected)} y1={TEMP_TOP} y2={AXIS_TOP} stroke={colors['text-1']} strokeWidth={1} testID="hourly-cursor" />
      )}
      {sel &&
        [
          { v: tempY(sel.fc?.temp), c: series.temp, hollow: true },
          { v: tempY(sel.fc?.dewPoint), c: series.dew, hollow: true },
          { v: tempY(sel.obs?.temp), c: series.temp, hollow: false },
          { v: tempY(sel.obs?.dewPoint), c: series.dew, hollow: false },
        ].map((d, k) =>
          d.v === null ? null : (
            <Circle
              key={k}
              cx={x(selected)}
              cy={d.v}
              r={3}
              fill={d.hollow ? colors.surface : d.c}
              stroke={d.c}
              strokeWidth={1.5}
            />
          ),
        )}
    </Svg>
  );
}

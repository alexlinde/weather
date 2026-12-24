import { memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, View, type GestureResponderEvent, type PointerEvent } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { HourlyForecast } from '@weather-cloud/shared';
import { useTheme, withAlpha, TNUM } from '../../../shared/theme/theme';
import { formatSigned } from '../../weather/weather.utils';
import { hapticMark, hapticTick } from '../../../shared/lib/haptics';
import {
  NWS_DASH,
  SERIES_COLORS,
  buildModel,
  linePath,
  observedLine,
  precipMax,
  readout,
  readoutSpeech,
  scrubHaptic,
  shortHourLabel,
  slotAt,
  sourceLine,
  tempScale,
  touchIntent,
  windMax,
  type Cell,
  type HourlyModel,
  type ReadoutRow,
  type TouchIntent,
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
// Web: the browser keeps vertical swipes (page scroll) and leaves sideways drags to the chart (RN-web passes touchAction on).
const WEB_PAN_Y = Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as object) : null;

interface HourlyChartProps {
  data: HourlyForecast;
  nowMs: number;
  width: number;
  testID?: string;
}

/** x (pt) of slot `i` of `n` across a chart `width` wide. */
function slotX(i: number, n: number, width: number): number {
  const innerW = Math.max(10, width - PAD_L - PAD_R);
  return PAD_L + (i / Math.max(1, n - 1)) * innerW;
}

/** Index under a touch / pointer x offset (pt from the chart's left edge). */
function indexAtX(x: number, innerW: number, count: number): number {
  return slotAt((x - PAD_L) / innerW, count);
}

/**
 * NWS hourly chart with the station's observed hours overlaid: temperature and
 * dew point (NWS dashed, observed solid), precipitation chance and amount,
 * wind speed and gust with direction arrows. Tap, drag sideways or hover
 * (mouse) reads one hour, a vertical swipe scrolls the page; otherwise the readout shows the current hour.
 */
export function HourlyChart({ data, nowMs, width, testID }: HourlyChartProps) {
  const { scheme } = useTheme();
  const series = SERIES_COLORS[scheme];
  const model = useMemo(() => buildModel(data, nowMs), [data, nowMs]);
  const [selected, setSelected] = useState<number | null>(null);
  // The hour on screen, for the scrub haptics (handlers can fire several times between renders).
  const shownIndex = useRef<number | null>(null);
  const touch = useRef<{ x: number; y: number; intent: TouchIntent } | null>(null);

  if (!model) {
    return (
      <DenseText className="px-4 text-label text-text-2" testID="hourly-no-window">
        No hourly forecast for now
      </DenseText>
    );
  }

  const n = model.slots.length;
  const innerW = Math.max(10, width - PAD_L - PAD_R);
  const index = selected !== null && selected < n ? selected : model.nowIndex;
  shownIndex.current = index;
  const info = readout(model, index, data);

  // A user-driven selection: a tick per hour, a stronger one on reaching "now" or a midnight (no-op on web).
  const select = (next: number) => {
    const prev = shownIndex.current ?? model.nowIndex;
    const kind = scrubHaptic(model, prev, next);
    if (kind === 'mark') hapticMark();
    else if (kind === 'tick') hapticTick();
    shownIndex.current = next;
    setSelected(next);
  };
  // One finger: a tap (read on lifting) or a sideways drag selects an hour; a vertical swipe scrolls the page and
  // changes nothing, so nothing is selected until the touch has shown which it is.
  const touchStart = (x: number, y: number) => {
    touch.current = { x, y, intent: 'tap' };
  };
  const touchMove = (x: number, y: number, chartX: number) => {
    const t = touch.current;
    if (!t) return;
    t.intent = touchIntent(t.intent, x - t.x, y - t.y);
    if (t.intent === 'scrub') select(indexAtX(chartX, innerW, n));
  };
  const touchEnd = (chartX: number) => {
    if (touch.current?.intent === 'tap') select(indexAtX(chartX, innerW, n));
    touch.current = null;
  };
  const touchCancel = () => {
    touch.current = null;
  };
  // Web: pointer events only (mouse hover, touch and pen), x measured against the scrub element's own rect.
  // The responder's locationX is relative to whichever element the browser reports, and mobile browsers send
  // compatibility mouse events after a finger lifts: both made the selection jump on lift. Pointer events have
  // neither problem.
  type WebPointer = {
    nativeEvent: { clientX: number; clientY: number; pointerType?: string };
    currentTarget: { getBoundingClientRect: () => { left: number } };
  };
  const onPointer = (handle: (p: { x: number; y: number; chartX: number; mouse: boolean }) => void) => (ev: PointerEvent) => {
    const { nativeEvent: e, currentTarget } = ev as unknown as WebPointer;
    const { left } = currentTarget.getBoundingClientRect();
    handle({ x: e.clientX, y: e.clientY, chartX: e.clientX - left, mouse: e.pointerType === 'mouse' });
  };
  const inputProps =
    Platform.OS === 'web'
      ? {
          onPointerDown: onPointer((p) => {
            if (!p.mouse) touchStart(p.x, p.y);
          }),
          // A mouse moving is hover: it selects right away.
          onPointerMove: onPointer((p) => {
            if (p.mouse) select(indexAtX(p.chartX, innerW, n));
            else touchMove(p.x, p.y, p.chartX);
          }),
          onPointerUp: onPointer((p) => {
            if (!p.mouse) touchEnd(p.chartX);
          }),
          // The browser took the touch over to scroll the page.
          onPointerCancel: touchCancel,
          // Only a mouse leaving resets to now: a finger lifting keeps the tapped hour (as on native).
          onPointerLeave: onPointer((p) => {
            if (p.mouse) {
              shownIndex.current = model.nowIndex;
              setSelected(null);
            }
          }),
        }
      : {
          onStartShouldSetResponder: () => true,
          onMoveShouldSetResponder: () => true,
          // Let the page scroll take over a vertical swipe.
          onResponderTerminationRequest: () => true,
          onResponderGrant: ({ nativeEvent: e }: GestureResponderEvent) => touchStart(e.pageX, e.pageY),
          onResponderMove: ({ nativeEvent: e }: GestureResponderEvent) => touchMove(e.pageX, e.pageY, e.locationX),
          onResponderRelease: ({ nativeEvent: e }: GestureResponderEvent) => touchEnd(e.locationX),
          onResponderTerminate: touchCancel,
        };

  return (
    <View testID={testID}>
      <ReadoutTitle info={info} />
      <View style={{ width, height: HOURLY_CHART_HEIGHT }}>
        {/* The chart is memoized (redraws only with new data, size or theme); scrubbing re-renders the cursor layer only. */}
        <ChartSvg model={model} data={data} width={width} scheme={scheme} />
        <CursorSvg model={model} width={width} selected={index} />
        <View
          style={[{ position: 'absolute', left: 0, top: 0, width, height: HOURLY_CHART_HEIGHT }, WEB_PAN_Y]}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Hourly forecast chart"
          accessibilityValue={{ text: readoutSpeech(info) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => {
            const step = e.nativeEvent.actionName === 'increment' ? 1 : -1;
            select(Math.max(0, Math.min(n - 1, index + step)));
          }}
          testID="hourly-scrub"
          {...inputProps}
        />
      </View>
      <Readout info={info} series={series} />
      <DenseText className="mt-1 px-3 text-caption text-text-3" numberOfLines={1} testID="hourly-source">
        {sourceLine(data)}
      </DenseText>
      {observedLine(data, model.hasObserved) !== null && (
        <DenseText className="px-3 text-caption text-text-3" numberOfLines={1} testID="hourly-observed-source">
          {observedLine(data, model.hasObserved)}
        </DenseText>
      )}
    </View>
  );
}

// Readout geometry (pt): fixed so nothing moves while scrubbing. Total 140 with the padding (8 top, 4 bottom).
const COL_GAP = 12;
const COL_VALUE = 104; // wider since the Δ column went (wind "WNW 22 G 30" clipped at 84 on device)
const ROW_H = 18;
const HEAD_H = 16;

function LineSwatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <Svg width={12} height={6}>
      <Line x1={0} x2={12} y1={3} y2={3} stroke={color} strokeWidth={dashed ? 1.5 : 2.25} strokeDasharray={dashed ? NWS_DASH : undefined} />
    </Svg>
  );
}

function ValueCell({ cell, row, missing, testID }: { cell: Cell | null; row: ReadoutRow; missing: boolean; testID: string }) {
  const base = 'text-label';
  let body: ReactNode = null;
  if (cell === null) {
    body = missing ? <DenseText className="text-text-3">—</DenseText> : null;
  } else if (row.key === 'wind' && !cell.zero) {
    body = (
      <>
        {cell.dir ? <DenseText className="text-text-3">{`${cell.dir} `}</DenseText> : null}
        <DenseText className="text-text-1">{cell.text}</DenseText>
        {cell.gust ? (
          <>
            <DenseText className="text-text-3">{' G '}</DenseText>
            <DenseText className="text-text-1">{cell.gust}</DenseText>
          </>
        ) : null}
      </>
    );
  } else {
    body = (
      <>
        <DenseText className={cell.zero ? 'text-text-2' : 'text-text-1'}>{cell.text}</DenseText>
        {cell.unit ? <DenseText className="text-text-3">{cell.unit}</DenseText> : null}
      </>
    );
  }
  return (
    <View style={{ width: COL_VALUE, height: ROW_H, justifyContent: 'center' }}>
      <DenseText
        className={`${base} text-right`}
        style={TNUM}
        // No adjustsFontSizeToFit: with nested Text children iOS shrank the values far below minimumFontScale
        // (owner's device: ~5 pt). The widest realistic value ("WNW 22 G 30") fits the 104 pt column.
        numberOfLines={1}
        testID={testID}
      >
        {body}
      </DenseText>
    </View>
  );
}

/** The selected hour's day and time, above the chart (fixed height so the chart never moves). */
function ReadoutTitle({ info }: { info: ReturnType<typeof readout> }) {
  return (
    <View className="px-3 pt-2">
      <View style={{ height: ROW_H, marginBottom: 2, flexDirection: 'row', alignItems: 'center' }} accessible accessibilityLabel={info.a11yTime}>
        <DenseText className="flex-1 text-label text-text-2" style={TNUM} numberOfLines={1} testID="hourly-readout-title">
          <DenseText className="font-semibold text-text-1">{info.title}</DenseText>
          {` · ${info.rel}`}
        </DenseText>
        {info.obsTo ? (
          <DenseText className="text-caption text-text-3" style={TNUM} testID="hourly-readout-obs-to">
            {`obs to ${info.obsTo}`}
          </DenseText>
        ) : null}
      </View>
    </View>
  );
}

/** Obs | NWS table and the NWS line, below the chart (fixed height). */
function Readout({ info, series }: { info: ReturnType<typeof readout>; series: { temp: string; dew: string; snow: string } }) {
  const { colors } = useTheme();
  const swatch = (row: ReadoutRow): ReactNode => {
    if (row.key === 'temp') return <LineSwatch color={series.temp} />;
    if (row.key === 'dew') return <LineSwatch color={series.dew} />;
    if (row.key === 'wind') return <LineSwatch color={colors['text-2']} />;
    return (
      <Svg width={12} height={10}>
        <Rect x={2} y={1} width={8} height={9} rx={1} fill={info.snowy ? series.snow : colors.precip} />
      </Svg>
    );
  };
  const past = info.kind !== 'future';
  const cols = info.showObserved;
  return (
    <View className="px-3 pb-1 pt-1" style={{ height: 120 }} testID="hourly-readout">
      <View style={{ height: HEAD_H, flexDirection: 'row', alignItems: 'center', columnGap: COL_GAP }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View style={{ flex: 1 }} />
        {cols && (
          <View style={{ width: COL_VALUE, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', columnGap: 4 }}>
            <LineSwatch color={colors['text-2']} />
            <DenseText className="text-caption text-text-3">Obs</DenseText>
          </View>
        )}
        <View style={{ width: COL_VALUE, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', columnGap: 4 }}>
          <LineSwatch color={colors['text-2']} dashed />
          <DenseText className="text-caption text-text-3">NWS</DenseText>
        </View>
      </View>
      {info.rows.map((row) => (
        <View
          key={row.key}
          style={{ height: ROW_H, flexDirection: 'row', alignItems: 'center', columnGap: COL_GAP }}
          accessible
          accessibilityLabel={row.a11y}
          testID={`hourly-readout-${row.key}`}
        >
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', columnGap: 4 }}>
            <View style={{ width: 12 }}>{swatch(row)}</View>
            <DenseText className="text-label text-text-2" numberOfLines={1}>
              {row.label}
            </DenseText>
            {row.unit ? <DenseText className="text-caption text-text-3">{row.unit}</DenseText> : null}
          </View>
          {cols && <ValueCell cell={row.obs} row={row} missing={past} testID={`hourly-readout-${row.key}-obs`} />}
          <ValueCell cell={row.nws} row={row} missing testID={`hourly-readout-${row.key}-nws`} />
        </View>
      ))}
      <View
        style={{ height: 16, marginTop: 4, flexDirection: 'row', alignItems: 'center', columnGap: 8 }}
        accessible
        accessibilityLabel={info.nws.a11y}
        testID="hourly-readout-nws"
      >
        <DenseText className="flex-1 text-caption text-text-2" numberOfLines={1} style={TNUM}>
          <DenseText className={info.nws.popZero ? 'text-text-2' : 'text-text-1'}>{info.nws.pop}</DenseText>
          {`  ${info.nws.weather}`}
        </DenseText>
        {info.nws.period ? (
          <DenseText className="text-caption text-text-2" numberOfLines={1} style={TNUM} testID="hourly-readout-period">
            {info.nws.period.snow ? <DenseText style={{ color: series.snow }}>{'❄ '}</DenseText> : null}
            <DenseText className="text-text-1">{info.nws.period.amount}</DenseText>
            {` ${info.nws.period.unit} · ${info.nws.period.range}`}
          </DenseText>
        ) : null}
      </View>
    </View>
  );
}

interface ChartSvgProps {
  model: HourlyModel;
  data: HourlyForecast;
  width: number;
  /** Part of the props so the memo redraws on a theme switch. */
  scheme: string;
}

/** Temperature scale's y for a value (null when missing); shared by the chart and the cursor layer. */
function tempYFor(model: HourlyModel) {
  const t = tempScale(model);
  return (v: number | null | undefined) =>
    v === null || v === undefined || !t ? null : TEMP_TOP + TEMP_H - ((v - t.min) / (t.max - t.min || 1)) * TEMP_H;
}

/** Cursor line and the selected hour's sample dots, drawn over the chart (pointer events pass through). */
function CursorSvg({ model, width, selected }: { model: HourlyModel; width: number; selected: number }) {
  const { colors, scheme } = useTheme();
  const series = SERIES_COLORS[scheme];
  const tempY = tempYFor(model);
  const n = model.slots.length;
  const sel = model.slots[selected];
  const cx = slotX(selected, n, width);
  return (
    <Svg
      width={width}
      height={HOURLY_CHART_HEIGHT}
      style={{ position: 'absolute', left: 0, top: 0 }}
      pointerEvents="none"
      testID="hourly-cursor-layer"
    >
      {selected !== model.nowIndex && (
        <Line x1={cx} x2={cx} y1={TEMP_TOP} y2={AXIS_TOP} stroke={colors['text-1']} strokeWidth={1} testID="hourly-cursor" />
      )}
      {sel &&
        [
          { v: tempY(sel.fc?.temp), c: series.temp, hollow: true },
          { v: tempY(sel.fc?.dewPoint), c: series.dew, hollow: true },
          { v: tempY(sel.obs?.temp), c: series.temp, hollow: false },
          { v: tempY(sel.obs?.dewPoint), c: series.dew, hollow: false },
        ].map((d, k) =>
          d.v === null ? null : (
            <Circle key={k} cx={cx} cy={d.v} r={3} fill={d.hollow ? colors.surface : d.c} stroke={d.c} strokeWidth={1.5} />
          ),
        )}
    </Svg>
  );
}

const ChartSvg = memo(function ChartSvg({ model, data, width }: ChartSvgProps) {
  const { colors, scheme } = useTheme();
  const series = SERIES_COLORS[scheme];
  const units = data.units;
  const { slots } = model;
  const n = slots.length;
  const x = (i: number) => slotX(i, n, width);
  const slotW = Math.max(10, width - PAD_L - PAD_R) / (n - 1);
  const t = tempScale(model);
  const pMax = precipMax(model, units);
  const wMax = windMax(model, units);
  const right = width - PAD_R;

  const tempY = tempYFor(model);
  const windY = (v: number | null | undefined) =>
    v === null || v === undefined ? null : WIND_TOP + WIND_H - (Math.min(v, wMax) / wMax) * WIND_H;
  const path = (get: (i: number) => number | null) => linePath(slots.map((_, i) => ({ x: x(i), y: get(i) })));

  const nowX = PAD_L + ((model.nowMs - model.startMs) / (model.endMs - model.startMs)) * (right - PAD_L);
  const barW = Math.max(1, slotW - 1);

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
            <SvgText x={PAD_L - 4} y={y + 4} fontSize={12} fill={colors['text-3']} textAnchor="end">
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
      <SvgText x={PAD_L - 4} y={WIND_TOP + 10} fontSize={12} fill={colors['text-3']} textAnchor="end">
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
    </Svg>
  );
});

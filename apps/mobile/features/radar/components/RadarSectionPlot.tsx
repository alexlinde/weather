/**
 * The slice picture with its axes: height in kft on the left, distance from A
 * below. Used by the panel (touch reads a point) and by the shared image.
 *
 * Drawn as SVG paths, one per color step (`sectionPaths`), not in the map's GL
 * view: that one lies below the whole screen, and its slice would have to track
 * the panel's position.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';

import { DenseText } from '../../../shared/ui/DenseText';
import type { Palette } from '../../../shared/theme/theme';
import { useSchemeStore } from '../../../shared/theme/scheme.store';
import { distanceUnit, formatDistance, imperialMeasures, type Units } from '../../weather/weather.utils';
import type { SectionStatus, SectionView } from '../radarSection.api';
import type { SectionProbe } from '../radarSection.store';
import {
  describeLine,
  distanceTicks,
  groundAt,
  hatchPath,
  levelLabelAt,
  levelPath,
  heightToY,
  M_PER_KFT,
  sampleSection,
  sampleText,
  sectionLengthKm,
  sectionPaths,
  sectionScale,
  terrainPath,
  yToHeight,
  type SectionLine,
  type SectionPaths,
  type SectionScale,
  type SectionTexels,
} from '../radarSection.utils';
import { SECTION_GROUND } from '../radarTheme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';

/** Height of the distance axis below the plot. */
export const SECTION_AXIS_H = 18;
const AXIS_W = 24;
const KM_PER_MI = 1.609344;

const MESSAGE: Record<Exclude<SectionStatus, 'ready'>, string> = {
  loading: 'Loading slice…',
  unavailable: 'No slice for this frame. Try a newer one.',
  failed: "Couldn't load the slice. Trying again…",
};

/** What the slice says in words: the point being read (null without one), and the line or the point's place on it. */
export function sectionReading(line: SectionLine, view: SectionView, probe: SectionProbe | null, units: Units) {
  const { texels, terrain } = view;
  return {
    value: probe && texels ? sampleText(sampleSection(texels, terrain, probe.t, probe.heightM), probe.heightM, groundAt(terrain, probe.t)) : null,
    detail: probe
      ? `${formatDistance((probe.t * sectionLengthKm(line)) / KM_PER_MI, units)} from A`
      : describeLine(line, units),
  };
}

export interface RadarSectionPlotProps {
  line: SectionLine;
  view: SectionView;
  probe: SectionProbe | null;
  height: number;
  units: Units;
  /** A point was touched. Without it the plot takes no touches. */
  onRead?: (probe: SectionProbe) => void;
  /** The plot has been measured and drawn. */
  onReady?: () => void;
  testID?: string;
}

export function RadarSectionPlot({ line, view, probe, height, units, onRead, onReady, testID = 'radar-section-plot' }: RadarSectionPlotProps) {
  const styles = useThemedStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (width > 0) ready.current?.();
  }, [width]);
  const { texels, terrain, freezing } = view;
  const scale = useMemo(() => sectionScale(view.echoTopM, terrain), [view.echoTopM, terrain]);
  const freezingAt = useMemo(() => (freezing ? levelLabelAt(freezing, terrain, scale) : null), [freezing, terrain, scale]);
  const message = view.status === 'ready' ? null : MESSAGE[view.status];

  const readAt = (e: GestureResponderEvent) => {
    if (width <= 0) return;
    const { locationX, locationY } = e.nativeEvent;
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
    onRead?.({ t: clamp(locationX, width) / width, heightM: yToHeight(clamp(locationY, height), scale, height) });
  };
  const touch = onRead && {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderTerminationRequest: () => false,
    onResponderGrant: readAt,
    onResponderMove: readAt,
  };

  return (
    <View>
      <View style={styles.body}>
        <View style={[styles.heights, { height }]}>
          {scale.ticks.map((t) => (
            <DenseText
              key={t}
              allowFontScaling={false}
              style={[styles.height, { top: heightToY(t * M_PER_KFT, scale, height) - 8 }]}
            >
              {t}
            </DenseText>
          ))}
          <DenseText allowFontScaling={false} style={[styles.height, styles.kft]}>
            kft
          </DenseText>
        </View>
        <View
          style={[styles.plot, { height }, WEB_NO_PAN]}
          onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}
          {...touch}
          accessible
          accessibilityLabel={`Vertical slice, ${describeLine(line, units)}`}
          accessibilityValue={{ text: message ?? sectionReading(line, view, probe, units).value ?? '' }}
          testID={testID}
        >
          {width > 0 && texels && <SliceSvg texels={texels} terrain={terrain} freezing={freezing} scale={scale} width={width} height={height} />}
          {width > 0 && texels && freezingAt && (
            <DenseText
              allowFontScaling={false}
              style={[styles.level, levelLabelPlace(freezingAt.t * width, heightToY(freezingAt.heightM, scale, height), width)]}
              testID="radar-section-freezing"
            >
              {imperialMeasures(units) ? '32°F' : '0°C'}
            </DenseText>
          )}
          {width > 0 && probe && texels && (
            <View
              pointerEvents="none"
              style={[styles.probe, { left: probe.t * width - 6, top: heightToY(probe.heightM, scale, height) - 6 }]}
              testID="radar-section-cursor"
            />
          )}
          {message && (
            <View style={styles.message} pointerEvents="none">
              <DenseText style={styles.messageText} testID="radar-section-message">
                {message}
              </DenseText>
            </View>
          )}
        </View>
      </View>

      <View style={styles.distances}>
        <DenseText allowFontScaling={false} style={[styles.endLabel, { left: 0 }]}>
          A
        </DenseText>
        {distanceTicks(sectionLengthKm(line), units)
          .filter(({ t }) => t * width > 24 && (1 - t) * width > 44)
          .map(({ t, label }) => (
            <DenseText key={label} allowFontScaling={false} style={[styles.distance, { left: t * width - 20 }]}>
              {label}
            </DenseText>
          ))}
        <DenseText allowFontScaling={false} style={[styles.endLabel, { right: 0 }]}>
          {`${distanceUnit(units)}  B`}
        </DenseText>
      </View>
    </View>
  );
}

/** The name of a level sits on its line, or below it at the very top; its right end at `x`. */
function levelLabelPlace(x: number, y: number, width: number) {
  return { right: Math.max(4, width - x + 4), top: y < 20 ? y + 3 : y - 19 };
}

/** Paths per slice, kept while its frame is in the loop: playback draws each one again and again. */
const pathCache = new WeakMap<SectionTexels, { key: string; paths: SectionPaths }>();

function cachedPaths(texels: SectionTexels, width: number, height: number, scale: SectionScale): SectionPaths {
  const key = `${width}x${height}:${scale.bottomKft}-${scale.topKft}`;
  const hit = pathCache.get(texels);
  if (hit?.key === key) return hit.paths;
  const paths = sectionPaths(texels, width, height, scale);
  pathCache.set(texels, { key, paths });
  return paths;
}

interface SliceSvgProps {
  texels: SectionTexels;
  terrain: number[] | null;
  freezing: (number | null)[] | null;
  scale: SectionScale;
  width: number;
  height: number;
}

const SliceSvg = memo(function SliceSvg({ texels, terrain, freezing, scale, width, height }: SliceSvgProps) {
  const scheme = useSchemeStore((s) => s.scheme);
  const c = useThemedStyles((palette) => palette);
  const paths = cachedPaths(texels, width, height, scale);
  const ground = useMemo(() => (terrain ? terrainPath(terrain, width, height, scale) : ''), [terrain, width, height, scale]);
  const zero = useMemo(() => (freezing ? levelPath(freezing, width, height, scale) : ''), [freezing, width, height, scale]);
  const hatch = useMemo(() => hatchPath(width, height), [width, height]);
  return (
    <Svg width={width} height={height} pointerEvents="none">
      <Path d={hatch} stroke={c['text-3']} strokeWidth={1} />
      <Path d={paths.seen} fill={c.bg} />
      {scale.ticks.map((t) => {
        const y = heightToY(t * M_PER_KFT, scale, height);
        return <Line key={t} x1={0} x2={width} y1={y} y2={y} stroke={c.border} strokeWidth={1} />;
      })}
      {paths.echo.map((e) => (
        <Path key={e.color} d={e.d} fill={e.color} />
      ))}
      {zero !== '' && (
        <>
          <Path d={zero} stroke={c.bg} strokeWidth={4} strokeOpacity={0.6} fill="none" />
          <Path d={zero} stroke={c['text-1']} strokeWidth={1.5} strokeDasharray="6,4" fill="none" />
        </>
      )}
      {ground !== '' && <Path d={ground} fill={SECTION_GROUND[scheme]} />}
    </Svg>
  );
});

// Web: reading the slice by touch must not pan the page.
const WEB_NO_PAN = Platform.OS === 'web' ? ({ touchAction: 'none' } as object) : null;

function makeStyles(c: Palette) {
  return StyleSheet.create({
    body: { flexDirection: 'row' },
    heights: { width: AXIS_W },
    height: { position: 'absolute', right: 4, color: c['text-2'], ...typeStyle('caption'), lineHeight: 16, ...MONO },
    kft: { top: 0, right: 2 },
    plot: { flex: 1, overflow: 'hidden', borderRadius: 4, backgroundColor: c['surface-2'] },
    probe: {
      position: 'absolute',
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: c['text-1'],
      backgroundColor: c.scrim,
    },
    level: {
      position: 'absolute',
      color: c['text-1'],
      ...typeStyle('caption'),
      lineHeight: 16,
      backgroundColor: c.scrim,
      borderRadius: 4,
      overflow: 'hidden',
      paddingHorizontal: 4,
    },
    message: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
    messageText: {
      color: c['text-1'],
      ...typeStyle('caption'),
      backgroundColor: c.scrim,
      borderRadius: 6,
      overflow: 'hidden',
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    distances: { height: SECTION_AXIS_H, marginLeft: AXIS_W },
    distance: { position: 'absolute', width: 40, textAlign: 'center', color: c['text-2'], ...typeStyle('caption'), ...MONO },
    endLabel: { position: 'absolute', color: c['text-1'], ...typeStyle('caption'), fontWeight: '700' },
  });
}

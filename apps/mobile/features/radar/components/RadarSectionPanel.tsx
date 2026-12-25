/**
 * The vertical slice: reflectivity above the line on the map (A left, B right),
 * height in kft above sea level. Brown is the ground, hatching is where radar
 * can't see. Touching the plot reads a point; the map marks the same place.
 *
 * Drawn as SVG paths, one per color step (`sectionPaths`), not in the map's GL
 * view: that one lies below the whole screen, and its slice would have to track
 * this panel's position.
 */
import { memo, useMemo, useState } from 'react';
import { Platform, StyleSheet, TouchableOpacity, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';

import { DenseText } from '../../../shared/ui/DenseText';
import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { useSchemeStore } from '../../../shared/theme/scheme.store';
import { distanceUnit, formatDistance, type Units } from '../../weather/weather.utils';
import type { SectionStatus, SectionView } from '../radarSection.api';
import { useRadarSectionStore } from '../radarSection.store';
import {
  describeLine,
  distanceTicks,
  groundAt,
  hatchPath,
  heightToY,
  M_PER_KFT,
  sampleSection,
  sampleText,
  sectionLengthKm,
  sectionPaths,
  sectionScale,
  terrainPath,
  yToHeight,
  type SectionPaths,
  type SectionScale,
  type SectionTexels,
} from '../radarSection.utils';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';

const HEADER_H = 40;
const AXIS_H = 18;
const AXIS_W = 24;
/** Height of the panel around its plot. */
export const SECTION_PANEL_CHROME_H = HEADER_H + AXIS_H;
const KM_PER_MI = 1.609344;
/** Ground, as on a relief map (data color, not chrome). */
const GROUND = { dark: '#7a5c3e', light: '#a5825a' } as const;

export function sectionPlotHeight(windowH: number): number {
  return Math.round(Math.max(90, Math.min(180, windowH * 0.16)));
}

const MESSAGE: Record<Exclude<SectionStatus, 'ready'>, string> = {
  loading: 'Loading slice…',
  unavailable: 'No slice for this frame. Try a newer one.',
  failed: "Couldn't load the slice. Trying again…",
};

interface RadarSectionPanelProps {
  view: SectionView;
  plotHeight: number;
  units: Units;
}

export function RadarSectionPanel({ view, plotHeight, units }: RadarSectionPanelProps) {
  const line = useRadarSectionStore((s) => s.line);
  const probe = useRadarSectionStore((s) => s.probe);
  const { setProbe, close } = useRadarSectionStore.getState();
  const styles = useThemedStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const { texels, terrain } = view;
  const scale = useMemo(() => sectionScale(view.echoTopM, terrain), [view.echoTopM, terrain]);
  if (!line) return null;

  const lengthKm = sectionLengthKm(line);
  const probed = probe && texels ? sampleText(sampleSection(texels, terrain, probe.t, probe.heightM), probe.heightM, groundAt(terrain, probe.t)) : null;
  const title = probed ?? 'Vertical slice';
  const detail = probe
    ? `${formatDistance((probe.t * lengthKm) / KM_PER_MI, units)} from A`
    : describeLine(line, units);
  const message = view.status === 'ready' ? null : MESSAGE[view.status];

  const readAt = (e: GestureResponderEvent) => {
    if (width <= 0) return;
    const { locationX, locationY } = e.nativeEvent;
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
    setProbe({
      t: clamp(locationX, width) / width,
      heightM: yToHeight(clamp(locationY, plotHeight), scale, plotHeight),
    });
  };

  return (
    <View testID="radar-section-panel">
      <View style={styles.header}>
        <View style={styles.headerText}>
          <DenseText style={styles.title} numberOfLines={1} testID="radar-section-title">
            {title}
          </DenseText>
          <DenseText style={styles.detail} numberOfLines={1} testID="radar-section-detail">
            {detail}
          </DenseText>
        </View>
        <TouchableOpacity
          onPress={close}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel="Close slice"
          testID="radar-section-close"
        >
          <Icon name="close" size={18} role="text-2" />
        </TouchableOpacity>
      </View>

      <View style={styles.body}>
        <View style={[styles.heights, { height: plotHeight }]}>
          {scale.ticks.map((t) => (
            <DenseText
              key={t}
              allowFontScaling={false}
              style={[styles.height, { top: heightToY(t * M_PER_KFT, scale, plotHeight) - 8 }]}
            >
              {t}
            </DenseText>
          ))}
          <DenseText allowFontScaling={false} style={[styles.height, styles.kft]}>
            kft
          </DenseText>
        </View>
        <View
          style={[styles.plot, { height: plotHeight }, WEB_NO_PAN]}
          onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={readAt}
          onResponderMove={readAt}
          accessible
          accessibilityLabel={`Vertical slice, ${describeLine(line, units)}`}
          accessibilityValue={{ text: message ?? probed ?? '' }}
          testID="radar-section-plot"
        >
          {width > 0 && texels && (
            <SliceSvg texels={texels} terrain={terrain} scale={scale} width={width} height={plotHeight} />
          )}
          {width > 0 && probe && texels && (
            <View
              pointerEvents="none"
              style={[styles.probe, { left: probe.t * width - 6, top: heightToY(probe.heightM, scale, plotHeight) - 6 }]}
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
        {distanceTicks(lengthKm, units)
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
  scale: SectionScale;
  width: number;
  height: number;
}

const SliceSvg = memo(function SliceSvg({ texels, terrain, scale, width, height }: SliceSvgProps) {
  const scheme = useSchemeStore((s) => s.scheme);
  const c = useThemedStyles((palette) => palette);
  const paths = cachedPaths(texels, width, height, scale);
  const ground = useMemo(() => (terrain ? terrainPath(terrain, width, height, scale) : ''), [terrain, width, height, scale]);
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
      {ground !== '' && <Path d={ground} fill={GROUND[scheme]} />}
    </Svg>
  );
});

// Web: reading the slice by touch must not pan the page.
const WEB_NO_PAN = Platform.OS === 'web' ? ({ touchAction: 'none' } as object) : null;

function makeStyles(c: Palette) {
  return StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', height: HEADER_H },
    headerText: { flex: 1, paddingLeft: 4 },
    title: { color: c['text-1'], ...typeStyle('label'), ...MONO, fontWeight: '600' },
    detail: { color: c['text-2'], ...typeStyle('caption'), ...MONO },
    close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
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
    distances: { height: AXIS_H, marginLeft: AXIS_W },
    distance: { position: 'absolute', width: 40, textAlign: 'center', color: c['text-2'], ...typeStyle('caption'), ...MONO },
    endLabel: { position: 'absolute', color: c['text-1'], ...typeStyle('caption'), fontWeight: '700' },
  });
}

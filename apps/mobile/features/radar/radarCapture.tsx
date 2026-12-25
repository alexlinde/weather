/**
 * What a shared picture of a radar view needs from it (`useCaptureSource`): the
 * GL frame held as a still, the frame's time and the map credit; for the radar
 * screen also what its hidden controls would have told the reader (layer,
 * legend, pin card, where the map is) and the vertical slice.
 */
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { coveredWindow, MAP_CREDIT, type PictureWindow } from '../../shared/share/shareCaption.utils';
import type { CaptureHold } from '../../shared/share/shareContext';
import type { Units } from '../weather/weather.utils';
import { DenseText } from '../../shared/ui/DenseText';
import type { Palette } from '../../shared/theme/theme';
import { RadarLegendStrip } from './components/RadarLegendStrip';
import { RadarPinCard } from './components/RadarPinCard';
import { RadarSectionPlot, SECTION_AXIS_H, sectionReading } from './components/RadarSectionPlot';
import { typeStyle, useThemedStyles } from './components/radarChrome';
import type { LngLat } from './mercator';
import { formatCoordNsew } from './radar.utils';
import type { RadarController } from './RadarController';
import type { PinInfo } from './radarPinInfo';
import type { RadarProduct } from './radarProducts.utils';
import type { SectionView } from './radarSection.api';
import type { SectionProbe } from './radarSection.store';
import type { SectionLine } from './radarSection.utils';
import { modeLabel } from './radarTimeline.utils';
import type { ViewMode } from './types';

/** Freeze the view and describe the frame. `extra` runs in the same task as the draw, so it reads the pictured frame. */
export async function holdRadarFrame(
  controller: RadarController,
  extra?: (frameTime: string | undefined) => Omit<CaptureHold, 'release'>,
): Promise<CaptureHold> {
  const frozen = controller.freeze();
  const { engine } = controller;
  const frameTime = engine.timestamps[engine.getCurrentFrameIndex()]?.timestamp;
  const facts = {
    when: frameTime ? { ms: Date.parse(frameTime), label: 'Radar', deviceTime: true } : undefined,
    credit: MAP_CREDIT,
    ...extra?.(frameTime),
  };
  return { ...facts, release: await frozen };
}

/** The part of the radar screen's map its image shows: the strips and the caption cover the rest. */
export function pictureWindow(screenH: number, header: CaptureHold['header'], footer: CaptureHold['footer']): PictureWindow {
  return coveredWindow(screenH, { header: header?.height, footer: footer?.height }, { credit: MAP_CREDIT });
}

/** `name` while that location is on the pictured map, else the center of that map: a place outside the picture would be false. */
export function pictureMapPlace(controller: RadarController, name: string, at: LngLat | null, shown: PictureWindow, screenW: number): string {
  const p = at && controller.lngLatToScreen(at.lng, at.lat);
  if (p && p.y >= shown.top && p.y <= shown.top + shown.height) return name;
  const middle = controller.screenToLngLat(screenW / 2, shown.top + shown.height / 2);
  const { lat, lng } = middle ?? controller.camera.getCenter();
  return `Map center ${formatCoordNsew(lat, lng, controller.camera.getZoom())}`;
}

/** "Reflectivity", "Reflectivity · 3D": the top bar's wording, without the mode when flat. */
export function layerTitle(productLabel: string, mode: ViewMode): string {
  return mode === 'composite' ? productLabel : `${productLabel} · ${modeLabel(mode)}`;
}

/** Title line, gap, legend strip (bar, labels), gap above the map. */
const HEADER_HEIGHT = 18 + 6 + 25 + 6;

/** Layer name and color legend above the picture. `product` in display units (null = reflectivity). */
export function layerHeader(title: string, product: RadarProduct | null): CaptureHold['header'] {
  return {
    height: HEADER_HEIGHT,
    render: (onReady) => <LayerHeader title={title} product={product} onReady={onReady} />,
  };
}

function LayerHeader({ title, product, onReady }: { title: string; product: RadarProduct | null; onReady: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View className="px-4" testID="radar-share-header">
      <DenseText allowFontScaling={false} numberOfLines={1} style={styles.title}>
        {title}
      </DenseText>
      <RadarLegendStrip product={product} allowFontScaling={false} onReady={onReady} testID="radar-share-legend" />
    </View>
  );
}

/** The pin card in the picture's corner, without its buttons. */
export function pinOverlay(info: PinInfo, maxWidth: number) {
  return <RadarPinCard info={info} bottom={8} maxWidth={maxWidth} testID="radar-share-pin" />;
}

interface SectionPicture {
  line: SectionLine;
  view: SectionView;
  probe: SectionProbe | null;
  plotHeight: number;
  units: Units;
  /** The map shows another product: its legend doesn't fit the slice, which gets its own. */
  ownLegend: boolean;
}

const SECTION_TOP = 10;
const SECTION_BOTTOM = 6;
const SECTION_TEXT = 18 + 16 + 4;
const LEGEND_H = 25 + 6;

/** The vertical slice below the picture: what the panel shows, without its controls (the time is in the caption). */
export function sectionFooter(section: SectionPicture): CaptureHold['footer'] {
  const legend = section.ownLegend ? LEGEND_H : 0;
  return {
    height: SECTION_TOP + SECTION_TEXT + legend + section.plotHeight + SECTION_AXIS_H + SECTION_BOTTOM,
    render: (onReady) => <SectionFooter {...section} onReady={onReady} />,
  };
}

function SectionFooter({ line, view, probe, plotHeight, units, ownLegend, onReady }: SectionPicture & { onReady: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const waiting = useRef(ownLegend ? 2 : 1);
  const partReady = () => {
    waiting.current -= 1;
    if (waiting.current === 0) onReady();
  };
  const { value, detail } = sectionReading(line, view, probe, units);
  return (
    <View className="px-4" style={styles.section} testID="radar-share-section">
      <DenseText allowFontScaling={false} numberOfLines={1} style={styles.sectionTitle}>
        {value ? `Vertical slice · ${value}` : 'Vertical slice · Reflectivity'}
      </DenseText>
      <DenseText allowFontScaling={false} numberOfLines={1} style={styles.sectionDetail}>
        {detail}
      </DenseText>
      {ownLegend && (
        <View style={styles.sectionLegend}>
          <RadarLegendStrip product={null} allowFontScaling={false} onReady={partReady} testID="radar-share-section-legend" />
        </View>
      )}
      <RadarSectionPlot
        line={line}
        view={view}
        probe={probe}
        height={plotHeight}
        units={units}
        onReady={partReady}
        testID="radar-share-section-plot"
      />
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    title: { color: c['text-1'], ...typeStyle('label'), lineHeight: 18, fontWeight: '600', marginBottom: 6 },
    section: { paddingTop: SECTION_TOP },
    sectionTitle: { color: c['text-1'], ...typeStyle('label'), lineHeight: 18, fontWeight: '600' },
    sectionDetail: { color: c['text-2'], ...typeStyle('caption'), lineHeight: 16, marginBottom: 4 },
    sectionLegend: { height: LEGEND_H },
  });
}

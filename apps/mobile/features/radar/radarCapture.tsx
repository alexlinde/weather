/**
 * What a shared picture of a radar view needs from it (`useCaptureSource`): the
 * GL frame held as a still, the frame's time and the map credit; for the radar
 * screen also what its hidden controls would have told the reader (layer,
 * legend, pin card, where the map is).
 */
import { StyleSheet, View } from 'react-native';

import { MAP_CREDIT } from '../../shared/share/shareCaption.utils';
import type { CaptureHold } from '../../shared/share/shareContext';
import { DenseText } from '../../shared/ui/DenseText';
import type { Palette } from '../../shared/theme/theme';
import { RadarLegendStrip } from './components/RadarLegendStrip';
import { RadarPinCard } from './components/RadarPinCard';
import { typeStyle, useThemedStyles } from './components/radarChrome';
import type { LngLat } from './mercator';
import { formatCoordNsew } from './radar.utils';
import type { RadarController } from './RadarController';
import type { PinInfo } from './radarPinInfo';
import type { RadarProduct } from './radarProducts.utils';
import { modeLabel } from './radarTimeline.utils';
import type { ViewMode } from './types';

/** Freeze the view and describe the frame. `extra` runs in the same task as the draw, so it reads the pictured frame. */
export async function holdRadarFrame(
  controller: RadarController,
  extra?: () => Omit<CaptureHold, 'release'>,
): Promise<CaptureHold> {
  const frozen = controller.freeze();
  const { engine } = controller;
  const frameTime = engine.timestamps[engine.getCurrentFrameIndex()]?.timestamp;
  const facts = {
    when: frameTime ? { ms: Date.parse(frameTime), label: 'Radar', deviceTime: true } : undefined,
    credit: MAP_CREDIT,
    ...extra?.(),
  };
  return { ...facts, release: await frozen };
}

/** `name` while that location is on the pictured map, else the map's center: a place outside the picture would be false. */
export function pictureMapPlace(controller: RadarController, name: string, at: LngLat | null): string {
  if (at && controller.lngLatToScreen(at.lng, at.lat)) return name;
  const { lat, lng } = controller.camera.getCenter();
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

function makeStyles(c: Palette) {
  return StyleSheet.create({
    title: { color: c['text-1'], ...typeStyle('label'), lineHeight: 18, fontWeight: '600', marginBottom: 6 },
  });
}

import { View, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import { selectVisibleWarnings, useWarningsStore } from '../../alerts/warnings.store';
import { selectSelectedLocation, useLocationsStore } from '../../locations/locations.store';
import type { RadarController } from '../RadarController';
import { formatCoord } from '../radar.utils';
import { useWeatherStore } from '../../weather/weather.store';
import type { RadarProduct } from '../radarProducts.utils';
import { pinInfo, valueText } from '../radarPinInfo';
import { useRadarCoverage } from '../radarCoverage.store';
import { useRadarReadoutStore } from '../radarReadout.store';
import { useRadarViewTick } from '../useRadarViewTick';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import { pinPanel, RadarPinCard } from './RadarPinCard';

interface RadarReadoutProps {
  controller: RadarController;
  frameIndex: number;
  /** Product registry (null until loaded: reflectivity still reads out). */
  products?: RadarProduct[] | null;
  /** Px at the bottom covered by floating controls (fullscreen); the card sits above. */
  bottomInset?: number;
  /** Px at the top covered by floating chrome (radar screen top bar); the hover bar sits below. */
  topInset?: number;
  /**
   * Radar screen pin card: an action row (Center, Slice, Clear) replaces the close
   * button. `onMeasure` is the hook for "Measure from here" (not implemented;
   * the action is hidden while it is undefined).
   */
  pinActions?: {
    onCenter: (p: { lng: number; lat: number }) => void;
    onMeasure?: (p: { lng: number; lat: number }) => void;
    onSlice?: (p: { lng: number; lat: number }) => void;
  };
  /** One-row pin card (the slice panel is open). */
  compactCard?: boolean;
  /** Card width cap (default 280; the radar screen passes a wider one). */
  cardMaxWidth?: number;
  testID?: string;
}

/**
 * Pin readout card (value, lat/lon, distance + bearing from the selected
 * location, close button) and, on web, a compact hover bar.
 */
export function RadarReadout({
  controller,
  frameIndex,
  products,
  bottomInset = 0,
  topInset = 0,
  pinActions,
  compactCard,
  cardMaxWidth = 280,
  testID = 'radar-readout',
}: RadarReadoutProps) {
  const pin = useRadarReadoutStore((s) => s.pin);
  const hover = useRadarReadoutStore((s) => s.hover);
  const clearPin = useRadarReadoutStore((s) => s.clearPin);
  const units = useWeatherStore((s) => s.units);
  const location = useLocationsStore(selectSelectedLocation);
  const warnings = useWarningsStore(selectVisibleWarnings);
  const coverage = useRadarCoverage(pin);
  useRadarViewTick(controller, frameIndex);
  const styles = useThemedStyles(makeStyles);

  return (
    <>
      {hover && (
        <View style={[styles.hoverBar, { top: 8 + topInset }]} pointerEvents="none" testID={`${testID}-hover`}>
          <DenseText style={styles.value} testID={`${testID}-hover-value`}>
            {valueText(controller, products, hover.lng, hover.lat)}
          </DenseText>
          <DenseText style={styles.sub}>{formatCoord(hover.lat, hover.lng, controller.camera.zoom)}</DenseText>
        </View>
      )}

      {pin && (
        <RadarPinCard
          info={pinInfo(controller, products, pin, { units, location, warnings, coverage })}
          bottom={8 + bottomInset}
          maxWidth={cardMaxWidth}
          compact={compactCard}
          onClear={clearPin}
          onCenter={pinActions && (() => pinActions.onCenter(pin))}
          onMeasure={pinActions?.onMeasure && (() => pinActions.onMeasure?.(pin))}
          onSlice={pinActions?.onSlice && (() => pinActions.onSlice?.(pin))}
          testID={testID}
        />
      )}
    </>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    hoverBar: {
      ...pinPanel(c),
      position: 'absolute',
      left: 8,
      top: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    value: { color: c['text-1'], ...typeStyle('headline'), ...MONO, fontWeight: '600' },
    sub: { color: c['text-2'], ...typeStyle('caption'), ...MONO, marginTop: 1 },
  });
}

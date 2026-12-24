import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import { alertColor, formatUntil, warningDetails, warningsAtPoint } from '../../alerts/alerts.utils';
import { selectVisibleWarnings, useWarningsStore } from '../../alerts/warnings.store';
import { selectSelectedLocation, useLocationsStore } from '../../locations/locations.store';
import type { RadarController } from '../RadarController';
import { compassLabel, formatCoord, haversineMi, initialBearingDeg } from '../radar.utils';
import { useWeatherStore } from '../../weather/weather.store';
import { formatDistance } from '../../weather/weather.utils';
import {
  formatProductValue,
  REFLECTIVITY,
  REFLECTIVITY_FALLBACK,
  type RadarProduct,
} from '../radarProducts.utils';
import { useRadarReadoutStore } from '../radarReadout.store';
import { useRadarViewTick } from '../useRadarViewTick';
import { Icon } from '../../../shared/ui/Icon';
import { useCaptureHide } from '../../../shared/share/captureHide';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './radarChrome';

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
   * Radar screen pin card: an action row (Center, Clear) replaces the close
   * button. `onMeasure` is the hook for "Measure from here" (not implemented;
   * the action is hidden while it is undefined).
   */
  pinActions?: {
    onCenter: (p: { lng: number; lat: number }) => void;
    onMeasure?: (p: { lng: number; lat: number }) => void;
  };
  /** Card width cap (default 280; the radar screen passes a wider one). */
  cardMaxWidth?: number;
  testID?: string;
}

/**
 * Value text for a point in the active product's display units: "42.5 dBZ",
 * "1.25 in", "No echo" / "None" (no data where the frame has the product), or
 * an em dash when nothing is loaded or the frame lacks the product.
 */
function valueText(
  controller: RadarController,
  products: RadarProduct[] | null | undefined,
  lng: number,
  lat: number,
): string {
  const s = controller.sampleAt(lng, lat);
  if (!s) return formatProductValue(null, null);
  const product =
    products?.find((p) => p.id === s.product) ?? (s.product === REFLECTIVITY ? REFLECTIVITY_FALLBACK : null);
  return formatProductValue(product, s.byte);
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
  cardMaxWidth = 280,
  testID = 'radar-readout',
}: RadarReadoutProps) {
  const pin = useRadarReadoutStore((s) => s.pin);
  const hover = useRadarReadoutStore((s) => s.hover);
  const clearPin = useRadarReadoutStore((s) => s.clearPin);
  const units = useWeatherStore((s) => s.units);
  const location = useLocationsStore(selectSelectedLocation);
  const warnings = useWarningsStore(selectVisibleWarnings);
  useRadarViewTick(controller, frameIndex);
  const styles = useThemedStyles(makeStyles);
  const captureHide = useCaptureHide();

  const zoom = controller.camera.zoom;
  const fmtCoord = (lat: number, lng: number) => formatCoord(lat, lng, zoom);
  const hasLoc = location?.lat != null && location?.lon != null;
  const pinWarnings = pin ? warningsAtPoint(warnings, pin.lng, pin.lat) : [];

  return (
    <>
      {hover && (
        <View style={[styles.hoverBar, { top: 8 + topInset }]} pointerEvents="none" testID={`${testID}-hover`}>
          <DenseText style={styles.value} testID={`${testID}-hover-value`}>
            {valueText(controller, products, hover.lng, hover.lat)}
          </DenseText>
          <DenseText style={styles.sub}>{fmtCoord(hover.lat, hover.lng)}</DenseText>
        </View>
      )}

      {pin && (
        <View style={[styles.card, { bottom: 8 + bottomInset, maxWidth: cardMaxWidth }]} testID={testID}>
          <View style={styles.row}>
            <DenseText style={styles.value} testID={`${testID}-value`}>
              {valueText(controller, products, pin.lng, pin.lat)}
            </DenseText>
            {!pinActions && (
            <TouchableOpacity
              onPress={clearPin}
              hitSlop={16}
              style={[styles.close, captureHide]}
              testID={`${testID}-close`}
              accessibilityRole="button"
              accessibilityLabel="Clear pin"
            >
              <Icon name="close" size={16} role="text-2" />
            </TouchableOpacity>
            )}
          </View>
          <DenseText style={styles.sub} testID={`${testID}-coords`}>
            {fmtCoord(pin.lat, pin.lng)}
          </DenseText>
          {hasLoc && (
            <DenseText style={styles.sub} testID={`${testID}-distance`}>
              {`${formatDistance(haversineMi(location.lat!, location.lon!, pin.lat, pin.lng), units)} ${compassLabel(
                initialBearingDeg(location.lat!, location.lon!, pin.lat, pin.lng),
              )} of ${location.name}`}
            </DenseText>
          )}
          {pinWarnings.map((w, i) => {
            const until = formatUntil(w);
            const details = warningDetails(w.parameters);
            return (
              <View key={w.id} style={styles.warning} testID={`${testID}-warning-${i}`}>
                <View style={styles.warningRow}>
                  <View style={[styles.swatch, { backgroundColor: alertColor(w.event, w.severity) }]} />
                  <DenseText style={styles.warningEvent} testID={`${testID}-warning-${i}-event`}>
                    {until ? `${w.event} · ${until}` : w.event}
                  </DenseText>
                </View>
                {details.length > 0 && (
                  <DenseText style={styles.sub} testID={`${testID}-warning-${i}-details`}>
                    {details.join(' · ')}
                  </DenseText>
                )}
              </View>
            );
          })}
          {pinActions && (
            <View style={styles.actions} testID={`${testID}-actions`}>
              <TouchableOpacity
                style={styles.action}
                onPress={() => pinActions.onCenter(pin)}
                accessibilityRole="button"
                accessibilityLabel="Center map on pin"
                testID={`${testID}-center`}
              >
                <Icon name="crosshairs" size={16} role="text-1" />
                <DenseText style={styles.actionText}>Center</DenseText>
              </TouchableOpacity>
              {pinActions.onMeasure && (
                <TouchableOpacity
                  style={styles.action}
                  onPress={() => pinActions.onMeasure?.(pin)}
                  accessibilityRole="button"
                  accessibilityLabel="Measure from here"
                  testID={`${testID}-measure`}
                >
                  <Icon name="ruler" size={16} role="text-1" />
                  <DenseText style={styles.actionText}>Measure</DenseText>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.action}
                onPress={clearPin}
                accessibilityRole="button"
                accessibilityLabel="Clear pin"
                testID={`${testID}-clear`}
              >
                <Icon name="close" size={16} role="text-1" />
                <DenseText style={styles.actionText}>Clear</DenseText>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}
    </>
  );
}

function makeStyles(c: Palette) {
  const panel = {
    ...scrimPanel(c),
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  } as const;
  return StyleSheet.create({
    card: { ...panel, position: 'absolute', left: 8, maxWidth: 280 },
    hoverBar: {
      ...panel,
      position: 'absolute',
      left: 8,
      top: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    value: { color: c['text-1'], ...typeStyle('headline'), ...MONO, fontWeight: '600' },
    sub: { color: c['text-2'], ...typeStyle('caption'), ...MONO, marginTop: 1 },
    close: { paddingHorizontal: 2 },
    warning: { marginTop: 4, paddingTop: 4, borderTopWidth: 1, borderTopColor: c.border },
    swatch: { width: 10, height: 10, borderRadius: 2 },
    // flexShrink, not flex: 1: in this auto-width (maxWidth) card, flex: 1 text was measured on one line, then
    // wrapped by the max width without the card growing, so the actions row was clipped on iOS.
    warningEvent: { flexShrink: 1, color: c['text-1'], ...typeStyle('caption'), fontWeight: '600' },
    warningRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    actions: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 6,
      paddingTop: 2,
      borderTopWidth: 1,
      borderTopColor: c.border,
    },
    action: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 40, paddingHorizontal: 6 },
    actionText: { color: c['text-1'], ...typeStyle('label'), fontWeight: '600' },
  });
}

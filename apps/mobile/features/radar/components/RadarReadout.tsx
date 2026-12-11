import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

import { alertColor, formatUntil, warningDetails, warningsAtPoint } from '../../alerts/alerts.utils';
import { selectVisibleWarnings, useWarningsStore } from '../../alerts/warnings.store';
import { selectSelectedLocation, useLocationsStore } from '../../locations/locations.store';
import type { RadarController } from '../RadarController';
import { compassLabel, formatCoord, formatDistanceMi, haversineMi, initialBearingDeg } from '../radar.utils';
import {
  formatProductValue,
  REFLECTIVITY,
  REFLECTIVITY_FALLBACK,
  type RadarProduct,
} from '../radarProducts.utils';
import { useRadarReadoutStore } from '../radarReadout.store';
import { useRadarViewTick } from '../useRadarViewTick';

interface RadarReadoutProps {
  controller: RadarController;
  frameIndex: number;
  /** Product registry (null until loaded: reflectivity still reads out). */
  products?: RadarProduct[] | null;
  /** Px at the bottom covered by floating controls (fullscreen); the card sits above. */
  bottomInset?: number;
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
  testID = 'radar-readout',
}: RadarReadoutProps) {
  const pin = useRadarReadoutStore((s) => s.pin);
  const hover = useRadarReadoutStore((s) => s.hover);
  const clearPin = useRadarReadoutStore((s) => s.clearPin);
  const location = useLocationsStore(selectSelectedLocation);
  const warnings = useWarningsStore(selectVisibleWarnings);
  useRadarViewTick(controller, frameIndex);

  const zoom = controller.camera.zoom;
  const fmtCoord = (lat: number, lng: number) => formatCoord(lat, lng, zoom);
  const hasLoc = location?.lat != null && location?.lon != null;
  const pinWarnings = pin ? warningsAtPoint(warnings, pin.lng, pin.lat) : [];

  return (
    <>
      {hover && (
        <View style={styles.hoverBar} pointerEvents="none" testID={`${testID}-hover`}>
          <Text style={styles.value} testID={`${testID}-hover-value`}>
            {valueText(controller, products, hover.lng, hover.lat)}
          </Text>
          <Text style={styles.sub}>{fmtCoord(hover.lat, hover.lng)}</Text>
        </View>
      )}

      {pin && (
        <View style={[styles.card, { bottom: 8 + bottomInset }]} testID={testID}>
          <View style={styles.row}>
            <Text style={styles.value} testID={`${testID}-value`}>
              {valueText(controller, products, pin.lng, pin.lat)}
            </Text>
            <TouchableOpacity
              onPress={clearPin}
              hitSlop={16}
              style={styles.close}
              testID={`${testID}-close`}
              accessibilityRole="button"
              accessibilityLabel="Clear pin"
            >
              <Text style={styles.closeText}>{'✕'}</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.sub} testID={`${testID}-coords`}>
            {fmtCoord(pin.lat, pin.lng)}
          </Text>
          {hasLoc && (
            <Text style={styles.sub} testID={`${testID}-distance`}>
              {`${formatDistanceMi(haversineMi(location.lat!, location.lon!, pin.lat, pin.lng))} mi ${compassLabel(
                initialBearingDeg(location.lat!, location.lon!, pin.lat, pin.lng),
              )} of ${location.name}`}
            </Text>
          )}
          {pinWarnings.map((w, i) => {
            const until = formatUntil(w);
            const details = warningDetails(w.parameters);
            return (
              <View key={w.id} style={styles.warning} testID={`${testID}-warning-${i}`}>
                <View style={styles.warningRow}>
                  <View style={[styles.swatch, { backgroundColor: alertColor(w.event, w.severity) }]} />
                  <Text style={styles.warningEvent} testID={`${testID}-warning-${i}-event`}>
                    {until ? `${w.event} · ${until}` : w.event}
                  </Text>
                </View>
                {details.length > 0 && (
                  <Text style={styles.sub} testID={`${testID}-warning-${i}-details`}>
                    {details.join(' · ')}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      )}
    </>
  );
}

const panel = {
  backgroundColor: 'rgba(13,17,23,0.82)',
  borderRadius: 8,
  borderWidth: 1,
  borderColor: 'rgba(255,255,255,0.12)',
  paddingVertical: 6,
  paddingHorizontal: 10,
} as const;

const styles = StyleSheet.create({
  card: {
    ...panel,
    position: 'absolute',
    left: 8,
    maxWidth: 260,
  },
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
  value: { color: '#f5c842', fontSize: 13, fontFamily: 'monospace', fontWeight: '600' },
  sub: { color: '#c9d1d9', fontSize: 10, fontFamily: 'monospace', marginTop: 1 },
  close: { paddingHorizontal: 2 },
  warning: { marginTop: 4, paddingTop: 4, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)' },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  warningEvent: { flex: 1, color: '#e6edf3', fontSize: 11, fontWeight: '600' },
  warningRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  closeText: { color: '#c9d1d9', fontSize: 12 },
});

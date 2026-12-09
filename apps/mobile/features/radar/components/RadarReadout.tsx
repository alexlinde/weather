import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

import { selectSelectedLocation, useLocationsStore } from '../../locations/locations.store';
import type { RadarController } from '../RadarController';
import { compassLabel, haversineMi, initialBearingDeg } from '../radar.utils';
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

const fmtCoord = (lat: number, lng: number) => `${lat.toFixed(3)}, ${lng.toFixed(3)}`;

/**
 * Pin readout card (value, lat/lon, distance + bearing from the selected
 * location, close button) and, on web, a compact hover bar.
 */
export function RadarReadout({
  controller,
  frameIndex,
  products,
  testID = 'radar-readout',
}: RadarReadoutProps) {
  const pin = useRadarReadoutStore((s) => s.pin);
  const hover = useRadarReadoutStore((s) => s.hover);
  const clearPin = useRadarReadoutStore((s) => s.clearPin);
  const location = useLocationsStore(selectSelectedLocation);
  useRadarViewTick(controller, frameIndex);

  const hasLoc = location?.lat != null && location?.lon != null;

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
        <View style={styles.card} testID={testID}>
          <View style={styles.row}>
            <Text style={styles.value} testID={`${testID}-value`}>
              {valueText(controller, products, pin.lng, pin.lat)}
            </Text>
            <TouchableOpacity
              onPress={clearPin}
              hitSlop={10}
              style={styles.close}
              testID={`${testID}-close`}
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
              {`${haversineMi(location.lat!, location.lon!, pin.lat, pin.lng).toFixed(1)} mi ${compassLabel(
                initialBearingDeg(location.lat!, location.lon!, pin.lat, pin.lng),
              )} of ${location.name}`}
            </Text>
          )}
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
    bottom: 8,
    maxWidth: 240,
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
  closeText: { color: '#c9d1d9', fontSize: 12 },
});

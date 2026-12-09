import { View, StyleSheet } from 'react-native';

import type { RadarController } from '../RadarController';
import { useRadarReadoutStore } from '../radarReadout.store';
import { useRadarViewTick } from '../useRadarViewTick';

interface RadarPinMarkerProps {
  controller: RadarController;
  frameIndex: number;
  testID?: string;
}

/** Pin overlay, re-projected from lng/lat on every camera / frame change. */
export function RadarPinMarker({ controller, frameIndex, testID = 'radar-pin' }: RadarPinMarkerProps) {
  const pin = useRadarReadoutStore((s) => s.pin);
  useRadarViewTick(controller, frameIndex);
  if (!pin) return null;
  const pt = controller.lngLatToScreen(pin.lng, pin.lat);
  if (!pt) return null;

  return (
    <View
      pointerEvents="none"
      style={[styles.marker, { left: pt.x - RING / 2, top: pt.y - RING / 2 }]}
      testID={testID}
    >
      <View style={styles.dot} />
    </View>
  );
}

const RING = 20;

const styles = StyleSheet.create({
  marker: {
    position: 'absolute',
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: 2,
    borderColor: '#f5c842',
    backgroundColor: 'rgba(13,17,23,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#f5c842',
  },
});

import { View, StyleSheet } from 'react-native';

import type { RadarController } from '../RadarController';
import { useRadarReadoutStore } from '../radarReadout.store';
import { useRadarViewTick } from '../useRadarViewTick';
import type { Palette } from '../../../shared/theme/theme';
import { useThemedStyles } from './radarChrome';

interface RadarPinMarkerProps {
  controller: RadarController;
  frameIndex: number;
  testID?: string;
}

/** Pin overlay, re-projected from lng/lat on every camera / frame change. */
export function RadarPinMarker({ controller, frameIndex, testID = 'radar-pin' }: RadarPinMarkerProps) {
  const pin = useRadarReadoutStore((s) => s.pin);
  useRadarViewTick(controller, frameIndex);
  const styles = useThemedStyles(makeStyles);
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

/** Accent ring on a scrim disc: reads over radar colors and either basemap. */
function makeStyles(c: Palette) {
  return StyleSheet.create({
    marker: {
      position: 'absolute',
      width: RING,
      height: RING,
      borderRadius: RING / 2,
      borderWidth: 2.5,
      borderColor: c.accent,
      backgroundColor: c.scrim,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: c.accent },
  });
}

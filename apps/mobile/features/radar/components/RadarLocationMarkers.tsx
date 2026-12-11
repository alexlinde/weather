import { View, Text, StyleSheet } from 'react-native';

import { useLocationsStore } from '../../locations/locations.store';
import { computeLocationMarkers } from '../locationMarkers.utils';
import type { RadarController } from '../RadarController';
import { useRadarViewTick } from '../useRadarViewTick';

interface RadarLocationMarkersProps {
  controller: RadarController;
  frameIndex: number;
  testID?: string;
}

/**
 * Home + saved locations as small markers (selected one emphasized), re-projected
 * on every camera change. Touch-transparent: never intercepts map gestures.
 */
export function RadarLocationMarkers({
  controller,
  frameIndex,
  testID = 'radar-locations',
}: RadarLocationMarkersProps) {
  const locations = useLocationsStore((s) => s.locations);
  const selectedId = useLocationsStore((s) => s.selectedId);
  useRadarViewTick(controller, frameIndex);

  const markers = computeLocationMarkers(
    locations,
    selectedId,
    (lng, lat) => controller.lngLatToScreen(lng, lat),
    controller.camera.zoom,
  );
  if (markers.length === 0) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" testID={testID}>
      {markers.map((m) => {
        const size = m.selected ? SELECTED : OTHER;
        return (
          <View
            key={m.id}
            style={[styles.anchor, { left: m.x - size / 2, top: m.y - size / 2, width: size, height: size }]}
            testID={`${testID}-${m.id}`}
          >
            <View
              style={[
                styles.dot,
                { width: size, height: size, borderRadius: size / 2 },
                m.selected ? styles.dotSelected : styles.dotOther,
              ]}
            />
            {m.showLabel && (
              <Text
                style={[styles.label, { left: size + 4, top: size / 2 - 8 }, m.selected && styles.labelSelected]}
                numberOfLines={1}
                testID={`${testID}-${m.id}-label`}
              >
                {m.label}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

const SELECTED = 14;
const OTHER = 8;

const styles = StyleSheet.create({
  anchor: { position: 'absolute' },
  dot: { borderWidth: 2, borderColor: '#ffffff' },
  dotSelected: { backgroundColor: '#1f6feb' },
  dotOther: { backgroundColor: '#8b949e', borderWidth: 1.5 },
  label: {
    position: 'absolute',
    width: 90,
    lineHeight: 16,
    color: '#c9d1d9',
    fontSize: 10,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 0 },
  },
  labelSelected: { color: '#ffffff', fontSize: 11 },
});

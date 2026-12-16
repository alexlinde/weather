import { View, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import { Icon } from '../../../shared/ui/Icon';

import { useLocationsStore } from '../../locations/locations.store';
import { computeLocationMarkers } from '../locationMarkers.utils';
import type { RadarController } from '../RadarController';
import { useRadarViewTick } from '../useRadarViewTick';
import { withAlpha, type Palette } from '../../../shared/theme/theme';
import { typeStyle, useThemedStyles } from './radarChrome';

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
  const { styles, colors } = useThemedStyles(makeStyles);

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
        const size = m.current ? (m.selected ? CURRENT_SELECTED : CURRENT_OTHER) : m.selected ? SELECTED : OTHER;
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
                m.current && styles.dotCurrent,
              ]}
            >
              {m.current && (
                <Icon
                  name="near-me"
                  size={Math.round(size * 0.6)}
                  color={colors.bg}
                  testID={`${testID}-${m.id}-arrow`}
                />
              )}
            </View>
            {m.showLabel && (
              <DenseText
                style={[styles.label, { left: size + 4, top: size / 2 - 9 }, m.selected && styles.labelSelected]}
                numberOfLines={1}
                testID={`${testID}-${m.id}-label`}
              >
                {m.label}
              </DenseText>
            )}
          </View>
        );
      })}
    </View>
  );
}

const SELECTED = 14;
const OTHER = 8;
/** The current location's arrow pin: big enough to read the glyph. */
const CURRENT_SELECTED = 18;
const CURRENT_OTHER = 14;

/**
 * Selected location: accent dot. Others: text-2 dot. The current location is
 * a larger dot holding the Locations list's arrow (`near-me` = SF
 * `location.fill`) and has no label. The ring is the page background color and
 * labels carry a halo in it, so both read over radar colors and either basemap.
 */
function makeStyles(c: Palette) {
  const halo = withAlpha(c.bg, 0.9);
  const styles = StyleSheet.create({
    anchor: { position: 'absolute' },
    dot: { borderWidth: 2, borderColor: c.bg },
    dotSelected: { backgroundColor: c.accent },
    dotOther: { backgroundColor: c['text-2'], borderWidth: 1.5 },
    dotCurrent: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
    label: {
      position: 'absolute',
      width: 110,
      // numberOfLines adds maxWidth: 100% on web (of the dot-sized anchor): override.
      maxWidth: 110,
      color: c['text-2'],
      ...typeStyle('caption'),
      lineHeight: 18,
      fontWeight: '600',
      textShadowColor: halo,
      textShadowRadius: 3,
      textShadowOffset: { width: 0, height: 0 },
    },
    labelSelected: { color: c['text-1'] },
  });
  return { styles, colors: c };
}

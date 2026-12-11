import { View, Text, StyleSheet } from 'react-native';

import type { RadarController } from '../RadarController';
import { productEmptyText, REFLECTIVITY, type RadarProduct } from '../radarProducts.utils';
import { useRadarViewTick } from '../useRadarViewTick';

interface RadarProductNoteProps {
  controller: RadarController;
  frameIndex: number;
  /** Active 2D product (null / reflectivity: never shows). */
  product?: RadarProduct | null;
  testID?: string;
}

/**
 * Unobtrusive note ("No hail detected in view") when the selected
 * non-reflectivity product has no data in the visible tiles for the shown
 * frame. Decided from already-loaded tile bytes; re-evaluated on view/data/frame
 * changes.
 */
export function RadarProductNote({
  controller,
  frameIndex,
  product,
  testID = 'radar-product-note',
}: RadarProductNoteProps) {
  useRadarViewTick(controller, frameIndex);
  if (!product || product.id === REFLECTIVITY) return null;
  if (controller.productCoverage() !== 'empty') return null;
  return (
    <View style={styles.wrap} pointerEvents="none">
      <Text style={styles.text} testID={testID}>
        {productEmptyText(product)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 8, left: 0, right: 0, alignItems: 'center' },
  text: {
    color: '#c9d1d9',
    fontSize: 11,
    backgroundColor: 'rgba(13,17,23,0.72)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
});

import { View, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import type { RadarController } from '../RadarController';
import { productEmptyText, REFLECTIVITY, type RadarProduct } from '../radarProducts.utils';
import { useRadarViewTick } from '../useRadarViewTick';
import type { Palette } from '../../../shared/theme/theme';
import { scrimPanel, typeStyle, useThemedStyles } from './radarChrome';

interface RadarProductNoteProps {
  controller: RadarController;
  frameIndex: number;
  /** Active 2D product (null / reflectivity: never shows). */
  product?: RadarProduct | null;
  /** Px from the top (below floating chrome). */
  top?: number;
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
  top = 8,
  testID = 'radar-product-note',
}: RadarProductNoteProps) {
  useRadarViewTick(controller, frameIndex);
  const styles = useThemedStyles(makeStyles);
  if (!product || product.id === REFLECTIVITY) return null;
  if (controller.productCoverage() !== 'empty') return null;
  return (
    <View style={[styles.wrap, { top }]} pointerEvents="none">
      <DenseText style={styles.text} testID={testID}>
        {productEmptyText(product)}
      </DenseText>
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    wrap: { position: 'absolute', top: 8, left: 0, right: 0, alignItems: 'center' },
    text: {
      ...scrimPanel(c),
      color: c['text-1'],
      ...typeStyle('caption'),
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 3,
      overflow: 'hidden',
    },
  });
}

import { View, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import { getLegendBands } from '../colors';
import { productLegendRows, REFLECTIVITY, type RadarProduct } from '../radarProducts.utils';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './radarChrome';

interface RadarLegendProps {
  /** Active product; null / reflectivity shows the NWS dBZ bands. */
  product?: RadarProduct | null;
  testID?: string;
}

/**
 * Legend for the active product. Reflectivity keeps its NWS dBZ band legend
 * (colors.ts); other products list the registry's legend ticks (display
 * units) with the ramp color at each tick, or its categories.
 */
export function RadarLegend({ product, testID }: RadarLegendProps) {
  const generic = product && product.id !== REFLECTIVITY;
  const styles = useThemedStyles(makeStyles);
  const rows = generic ? productLegendRows(product) : getLegendBands();
  return (
    <View style={styles.container} testID={testID}>
      {generic && (
        <DenseText style={styles.title} testID={testID ? `${testID}-title` : undefined}>
          {product.display_units ? `${product.label} (${product.display_units})` : product.label}
        </DenseText>
      )}
      {rows.map((b) => (
        <View key={b.label} style={styles.row}>
          <View style={[styles.swatch, { backgroundColor: b.color }]} />
          <DenseText style={styles.label}>{b.label}</DenseText>
        </View>
      ))}
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    container: { ...scrimPanel(c), borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10 },
    title: { color: c['text-1'], ...typeStyle('caption'), fontWeight: '600', marginBottom: 4 },
    row: { flexDirection: 'row', alignItems: 'center' },
    // Swatches are data colors (NWS / AWIPS ramps); a hairline keeps pale ones
    // (white, light blue-white) visible on the light scrim.
    swatch: { width: 14, height: 10, borderRadius: 2, marginRight: 6, borderWidth: 0.5, borderColor: c.border },
    label: { color: c['text-1'], ...typeStyle('caption'), ...MONO },
  });
}

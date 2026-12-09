import { View, Text, StyleSheet } from 'react-native';

import { getLegendBands } from '../colors';
import { productLegendRows, REFLECTIVITY, type RadarProduct } from '../radarProducts.utils';

interface RadarLegendProps {
  /** Active product; null / reflectivity shows the NWS dBZ bands. */
  product?: RadarProduct | null;
  testID?: string;
}

/**
 * Legend for the active product. Reflectivity keeps its NWS dBZ band legend
 * (colors.ts); other products list the registry's legend ticks (display
 * units) with the ramp color at each tick.
 */
export function RadarLegend({ product, testID }: RadarLegendProps) {
  const generic = product && product.id !== REFLECTIVITY;
  const rows = generic ? productLegendRows(product) : getLegendBands();
  return (
    <View style={styles.container} testID={testID}>
      {generic && (
        <Text style={styles.title} testID={testID ? `${testID}-title` : undefined}>
          {`${product.label} (${product.display_units})`}
        </Text>
      )}
      {rows.map((b) => (
        <View key={b.label} style={styles.row}>
          <View style={[styles.swatch, { backgroundColor: b.color }]} />
          <Text style={styles.label}>{b.label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'rgba(13,17,23,0.82)',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  title: {
    color: '#e6edf3',
    fontSize: 10,
    fontWeight: '600',
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 1,
  },
  swatch: {
    width: 14,
    height: 10,
    borderRadius: 2,
    marginRight: 6,
  },
  label: {
    color: '#c9d1d9',
    fontSize: 10,
    fontFamily: 'monospace',
  },
});

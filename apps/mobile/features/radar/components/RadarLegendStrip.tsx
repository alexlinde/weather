/**
 * Compact horizontal legend for the active product: a thin color bar with a
 * few labeled ticks and the units (radar screen, above the timeline), or one
 * labeled swatch per category at the same height (the shared picture reserves
 * it). This is the radar screen's only legend.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import { legendStrip } from '../radarLegendStrip.utils';
import type { RadarProduct } from '../radarProducts.utils';

const LABEL_W = 36;

export function RadarLegendStrip({
  product,
  allowFontScaling,
  onReady,
  testID = 'radar-legend-strip',
}: {
  /** Active product in display units (`productForUnits`); null = reflectivity. */
  product: RadarProduct | null | undefined;
  /** Shared image: the text size is fixed. */
  allowFontScaling?: boolean;
  /** The bar has been measured and the tick labels are drawn. */
  onReady?: () => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const strip = useMemo(() => legendStrip(product), [product]);
  const [width, setWidth] = useState(0);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (width > 0) ready.current?.();
  }, [width]);
  if (strip.swatches) {
    return (
      <View
        style={styles.row}
        testID={testID}
        pointerEvents="none"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        {strip.swatches.map((s) => (
          <View key={s.label} style={styles.category}>
            <View style={[styles.bar, { backgroundColor: s.color }]} />
            <DenseText style={styles.categoryLabel} numberOfLines={1} allowFontScaling={allowFontScaling}>
              {s.label}
            </DenseText>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={styles.row} testID={testID} pointerEvents="none">
      <View style={styles.barCol} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <View style={styles.bar}>
          {strip.blocks.map((color, i) => (
            <View key={i} style={[styles.block, { backgroundColor: color }]} />
          ))}
        </View>
        <View style={styles.labels}>
          {width > 0 &&
            strip.ticks.map((t) => {
              const x = t.frac * width;
              const left = Math.max(0, Math.min(width - LABEL_W, x - LABEL_W / 2));
              const align = x - LABEL_W / 2 < 0 ? 'left' : 'center';
              return (
                <DenseText
                  key={t.label}
                  style={[styles.label, { left, textAlign: align }]}
                  numberOfLines={1}
                  allowFontScaling={allowFontScaling}
                >
                  {t.label}
                </DenseText>
              );
            })}
        </View>
      </View>
      <DenseText style={styles.units} allowFontScaling={allowFontScaling} testID={`${testID}-units`}>
        {strip.units}
      </DenseText>
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    barCol: { flex: 1 },
    // Blocks are data colors; the hairline keeps pale bins visible on the light scrim.
    bar: {
      flexDirection: 'row',
      height: 8,
      borderRadius: 2,
      overflow: 'hidden',
      borderWidth: 0.5,
      borderColor: c.border,
    },
    block: { flex: 1 },
    labels: { height: 16, marginTop: 1 },
    label: { position: 'absolute', width: LABEL_W, color: c['text-2'], ...typeStyle('caption'), ...MONO },
    // As wide as its label, plus an equal share of the spare width: all four fit from 320 pt.
    category: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0 },
    categoryLabel: { marginTop: 1, color: c['text-2'], ...typeStyle('caption'), textAlign: 'center' },
    units: { color: c['text-2'], ...typeStyle('caption'), marginTop: 4 },
  });
}

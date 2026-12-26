/**
 * Radar screen top bar (scrim, below the safe area): location, active product
 * and mode, frame time and age, close; then the product chips — all seven in one
 * row with no horizontal scrolling (short labels when narrow). Products are 2D
 * only: in 3D / volume the non-reflectivity chips carry a "2D" tag under the
 * label (beside it seven chips would not fit a phone) and picking one returns to composite (`useRadarController`).
 */
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import { formatFrameAge } from '../radar.utils';
import { productChipLabel, REFLECTIVITY, type ProductId, type RadarProduct } from '../radarProducts.utils';
import { frameTimeLabel, modeLabel } from '../radarTimeline.utils';
import { useNow } from '../useNow';
import type { FrameUpdate, ViewMode } from '../types';

/** Short chip labels for a phone-width bar (full names in the a11y label). */
const SHORT_LABELS: Record<ProductId, string> = {
  reflectivity: 'Refl',
  mesh: 'Hail',
  vil: 'VIL',
  echotop18: 'Tops',
  rotation60: 'Rot',
  qpe1h: 'Rain',
  preciptype: 'Type',
};

/** Bar width from which the chips use their full labels. */
export const FULL_LABEL_WIDTH = 520;

export function productShortLabel(p: Pick<RadarProduct, 'id' | 'label'>): string {
  return SHORT_LABELS[p.id] ?? productChipLabel(p);
}

export interface RadarTopBarProps {
  locationName: string;
  productLabel: string;
  viewMode: ViewMode;
  frame: FrameUpdate;
  products: RadarProduct[] | null | undefined;
  product: ProductId;
  onSelectProduct: (id: ProductId) => void;
  onClose: () => void;
  /** Bar width (chips use full labels from FULL_LABEL_WIDTH). */
  width: number;
}

export function RadarTopBar(props: RadarTopBarProps) {
  const { frame, viewMode, products, product } = props;
  const { styles } = useThemedStyles(makeStyles);
  const now = useNow();
  const chipHeight = Math.round(CHIP_HEIGHT * useDenseFontScale());
  const in3d = viewMode !== 'composite';
  const full = props.width >= FULL_LABEL_WIDTH;

  return (
    <View testID="radar-top-bar">
      <View style={styles.row}>
        <View style={styles.titleCol}>
          <DenseText style={styles.location} numberOfLines={1} testID="radar-top-location">
            {props.locationName}
          </DenseText>
          <DenseText style={styles.sub} numberOfLines={1} testID="radar-top-product">
            {`${props.productLabel} · ${modeLabel(viewMode)}`}
          </DenseText>
        </View>
        {frame.timestamp ? (
          <View style={styles.timeCol}>
            <DenseText style={styles.time} numberOfLines={1} testID="radar-top-time">
              {frameTimeLabel(frame)}
            </DenseText>
            <DenseText style={styles.sub} numberOfLines={1} testID="radar-top-age">
              {formatFrameAge(frame.timestamp, now)}
            </DenseText>
          </View>
        ) : null}
        <TouchableOpacity
          style={styles.close}
          onPress={props.onClose}
          accessibilityRole="button"
          accessibilityLabel="Close radar"
          testID="radar-close-button"
        >
          <Icon name="close" size={22} role="text-1" />
        </TouchableOpacity>
      </View>

      {products && products.length > 1 && (
        <View style={styles.chips} testID="radar-products">
          {products.map((p, i) => {
            const active = p.id === product;
            const tag2d = in3d && p.id !== REFLECTIVITY;
            return (
              <TouchableOpacity
                key={p.id}
                style={[styles.chip, { height: chipHeight }, full && styles.chipFull, active && styles.chipActive]}
                onPress={() => props.onSelectProduct(p.id)}
                hitSlop={CHIP_HIT}
                accessibilityRole="button"
                accessibilityLabel={`${p.label} product`}
                accessibilityHint={
                  tag2d ? 'Two-dimensional product; switches the radar back to 2D' : `Shortcut ${i + 1}`
                }
                accessibilityState={{ selected: active }}
                testID={`radar-product-${p.id}`}
              >
                <DenseText
                  style={[styles.chipText, tag2d && styles.chipTextTagged, active && styles.chipTextActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  {full ? productChipLabel(p) : productShortLabel(p)}
                </DenseText>
                {tag2d && (
                  <DenseText style={[styles.tag2d, active && styles.chipTextActive]} testID={`radar-product-${p.id}-2d`}>
                    2D
                  </DenseText>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

/** Holds a label with the 2D tag under it (16 + 12 pt lines); grows with the text size. */
const CHIP_HEIGHT = 32;
const CHIP_HIT = { top: 6, bottom: 6, left: 0, right: 0 } as const;

function makeStyles(c: Palette) {
  const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
    titleCol: { flex: 1, minWidth: 0 },
    location: { color: c['text-1'], ...typeStyle('body'), fontWeight: '600' },
    sub: { color: c['text-2'], ...typeStyle('caption') },
    timeCol: { alignItems: 'flex-end' },
    time: { color: c['text-1'], ...typeStyle('label'), ...MONO },
    close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -6 },
    chips: { flexDirection: 'row', gap: 4, marginTop: 4 },
    chip: {
      // Longhands: `flex: 1` would override chipFull's basis on native.
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 0,
      minWidth: 0,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c['surface-2'],
      borderWidth: 1,
      borderColor: c.border,
    },
    // Full labels differ too much in length for equal widths: as wide as the label, plus an equal share of the rest.
    chipFull: { flexBasis: 'auto', paddingHorizontal: 4 },
    chipActive: { backgroundColor: c.accent, borderColor: c.accent },
    chipText: { color: c['text-2'], ...typeStyle('label'), fontWeight: '600' },
    chipTextTagged: { lineHeight: 16 },
    chipTextActive: { color: c['on-accent'] },
    tag2d: { color: c['text-3'], ...typeStyle('caption'), lineHeight: 12, fontWeight: '700' },
  });
  return { styles };
}

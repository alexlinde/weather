import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Slider from '@react-native-community/slider';

import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';

import { formatTimestamp } from '../RadarEngine';
import { formatFrameAge } from '../radar.utils';
import { useNow } from '../useNow';
import {
  productChipLabel,
  REFLECTIVITY,
  type ProductId,
  type RadarProduct,
} from '../radarProducts.utils';
import type { FrameUpdate, PresetKey, ViewMode } from '../types';

const MODES: { key: ViewMode; label: string }[] = [
  { key: 'composite', label: 'Composite' },
  { key: '3d', label: '3D' },
  { key: 'volume', label: 'Volume' },
];

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'precip', label: 'Precip' },
  { key: 'severe', label: 'Severe' },
  { key: 'custom', label: 'Custom' },
];

export interface RadarControlsActions {
  togglePlay: () => void;
  seek: (idx: number) => void;
  setMode: (mode: ViewMode) => void;
  setPreset: (key: PresetKey) => void;
  setOpacity: (val: number) => void;
  setVerticalExaggeration: (val: number) => void;
  setDbzRange: (min: number, max: number) => void;
  setProduct?: (id: ProductId) => void;
  toggleWarnings?: () => void;
}

interface RadarControlsProps {
  variant: 'inline' | 'full';
  frame: FrameUpdate;
  playing: boolean;
  viewMode: ViewMode;
  /** Selected 2D product id (default reflectivity). */
  product?: ProductId;
  /** Product registry; product chips render once it has loaded. */
  products?: RadarProduct[] | null;
  preset: PresetKey;
  opacity: number;
  verticalExaggeration: number;
  /** NWS warning polygons shown (persisted toggle). */
  warningsEnabled?: boolean;
  /** Active warnings, for the toggle's count badge. */
  warningCount?: number;
  dbzMin: number;
  dbzMax: number;
  actions: RadarControlsActions;
  onExpand?: () => void;
  onToggleLegend?: () => void;
  /** Legend currently shown (fullscreen); drives the legend chip state. */
  legendVisible?: boolean;
  testID?: string;
}

export function RadarControls(props: RadarControlsProps) {
  const { frame, playing, actions, variant } = props;
  const maxIdx = Math.max(frame.total - 1, 1);
  const product = props.product ?? REFLECTIVITY;
  const isReflectivity = product === REFLECTIVITY;
  const now = useNow();
  const age = formatFrameAge(frame.timestamp, now);
  const productsIn2dOnly = props.viewMode !== 'composite';
  const { styles, colors: c } = useThemedStyles(makeStyles);
  // Timeline / opacity / scale sliders: accent fill and thumb on a border-colored track.
  const sliderTint = {
    minimumTrackTintColor: c.accent,
    maximumTrackTintColor: c.border,
    thumbTintColor: c.accent,
  };

  return (
    <View style={styles.wrapper} testID={props.testID}>
      {variant === 'full' && (
        <View style={styles.segmentRow} testID="radar-mode-bar">
          {MODES.map((m) => (
            <TouchableOpacity
              key={m.key}
              style={[styles.segment, props.viewMode === m.key && styles.segmentActive]}
              onPress={() => actions.setMode(m.key)}
              hitSlop={HIT_SLOP_V}
              accessibilityRole="button"
              accessibilityLabel={`${m.label} view`}
              accessibilityState={{ selected: props.viewMode === m.key }}
              testID={`radar-mode-${m.key}`}
            >
              <Text
                style={[styles.segmentText, props.viewMode === m.key && styles.segmentTextActive]}
              >
                {m.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {variant === 'full' && props.products && props.products.length > 1 && actions.setProduct && (
        <View style={styles.wrapRow} testID="radar-products">
          {props.products.map((p) => {
            const active = p.id === product;
            const tag2d = productsIn2dOnly && p.id !== REFLECTIVITY;
            return (
              <TouchableOpacity
                key={p.id}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => actions.setProduct?.(p.id)}
                hitSlop={HIT_SLOP_V}
                accessibilityRole="button"
                accessibilityLabel={`${p.label} product`}
                accessibilityHint={
                  tag2d ? 'Two-dimensional product; switches the radar back to Composite' : undefined
                }
                accessibilityState={{ selected: active }}
                testID={`radar-product-${p.id}`}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {productChipLabel(p)}
                  {tag2d && (
                    <Text style={[styles.tag2d, active && styles.chipTextActive]} testID={`radar-product-${p.id}-2d`}>
                      {' 2D'}
                    </Text>
                  )}
                </Text>
              </TouchableOpacity>
            );
          })}
          {productsIn2dOnly && (
            <Text style={styles.note} testID="radar-products-note">
              Products are 2D only; selecting one returns to Composite.
            </Text>
          )}
        </View>
      )}

      <View style={styles.controlsRow} testID="radar-controls">
        <TouchableOpacity
          style={styles.playPauseButton}
          onPress={actions.togglePlay}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause radar loop' : 'Play radar loop'}
          testID="radar-play-pause"
        >
          <Icon name={playing ? 'pause' : 'play'} size={22} color={c['on-accent']} />
        </TouchableOpacity>

        <Slider
          style={styles.slider}
          minimumValue={0}
          maximumValue={maxIdx}
          step={1}
          value={frame.index}
          onValueChange={(v) => {
            if (frame.total > 1) actions.seek(Math.round(v));
          }}
          {...sliderTint}
          accessibilityLabel="Radar timeline"
          accessibilityRole="adjustable"
          testID="radar-timeline"
        />

        {frame.timestamp ? (
          <View style={styles.timeBlock}>
            <Text style={styles.timestampText} testID="radar-timestamp">
              {formatTimestamp(frame.timestamp)}
            </Text>
            <Text style={styles.ageText} testID="radar-frame-age">
              {age}
            </Text>
          </View>
        ) : null}

        {variant === 'inline' && props.onExpand && (
          <TouchableOpacity
            style={styles.iconButton}
            onPress={props.onExpand}
            accessibilityRole="button"
            accessibilityLabel="Expand radar to full screen"
            testID="radar-expand-button"
          >
            <Icon name="arrow-expand" size={20} role="text-1" />
          </TouchableOpacity>
        )}

        {variant === 'full' && props.onToggleLegend && (
          <TouchableOpacity
            style={[styles.chip, props.legendVisible && styles.chipActive]}
            onPress={props.onToggleLegend}
            hitSlop={HIT_SLOP_V}
            accessibilityRole="switch"
            accessibilityLabel="Legend"
            accessibilityState={{ checked: !!props.legendVisible }}
            testID="radar-legend-toggle"
          >
            <Text style={[styles.chipText, props.legendVisible && styles.chipTextActive]}>
              Legend
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {variant === 'full' && (
        <>
          {isReflectivity && (
            <View style={styles.presetRow} testID="radar-presets">
              {PRESETS.map((p) => (
                <TouchableOpacity
                  key={p.key}
                  style={[styles.chip, props.preset === p.key && styles.chipActive]}
                  onPress={() => actions.setPreset(p.key)}
                  hitSlop={HIT_SLOP_V}
                  accessibilityRole="button"
                  accessibilityLabel={`${p.label} preset`}
                  accessibilityState={{ selected: props.preset === p.key }}
                  testID={`radar-preset-${p.key}`}
                >
                  <Text style={[styles.chipText, props.preset === p.key && styles.chipTextActive]}>
                    {p.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {actions.toggleWarnings && (
            <View style={styles.presetRow}>
              <TouchableOpacity
                style={[styles.chip, props.warningsEnabled && styles.chipActive]}
                onPress={actions.toggleWarnings}
                hitSlop={HIT_SLOP_V}
                accessibilityRole="switch"
                accessibilityLabel="Warnings"
                accessibilityState={{ checked: !!props.warningsEnabled }}
                testID="radar-warnings-toggle"
              >
                <Text style={[styles.chipText, props.warningsEnabled && styles.chipTextActive]}>
                  {props.warningsEnabled && props.warningCount
                    ? `Warnings (${props.warningCount})`
                    : 'Warnings'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.intensityRow}>
            <Text style={styles.intensityLabel}>Opacity</Text>
            <Slider
              style={styles.intensitySlider}
              minimumValue={0.2}
              maximumValue={1}
              value={props.opacity}
              onValueChange={actions.setOpacity}
              {...sliderTint}
              accessibilityLabel="Radar opacity"
              accessibilityRole="adjustable"
              testID="radar-intensity"
            />
          </View>

          {props.viewMode !== 'composite' && (
            <View style={styles.intensityRow} testID="radar-exaggeration">
              <Text style={styles.intensityLabel}>
                {`Vert. scale  ${props.verticalExaggeration.toFixed(1)}x`}
              </Text>
              <Slider
                style={styles.intensitySlider}
                minimumValue={1}
                maximumValue={10}
                step={0.5}
                value={props.verticalExaggeration}
                onValueChange={actions.setVerticalExaggeration}
                {...sliderTint}
                accessibilityLabel="Vertical scale"
                accessibilityRole="adjustable"
                testID="radar-exaggeration-slider"
              />
            </View>
          )}

          {isReflectivity && props.preset === 'custom' && (
            <View style={styles.dbzBlock} testID="radar-dbz-range">
              <Text style={styles.intensityLabel}>
                {`dBZ range  ${props.dbzMin} – ${props.dbzMax}`}
              </Text>
              <View style={styles.dbzRow}>
                <Text style={styles.dbzEnd}>min</Text>
                <Slider
                  style={styles.dbzSlider}
                  minimumValue={-30}
                  maximumValue={75}
                  step={5}
                  value={props.dbzMin}
                  onValueChange={(v) => actions.setDbzRange(v, props.dbzMax)}
                  minimumTrackTintColor={c.border}
                  maximumTrackTintColor={c.accent}
                  thumbTintColor={c.accent}
                  accessibilityLabel="Minimum dBZ"
                  accessibilityRole="adjustable"
                  testID="radar-dbz-min"
                />
              </View>
              <View style={styles.dbzRow}>
                <Text style={styles.dbzEnd}>max</Text>
                <Slider
                  style={styles.dbzSlider}
                  minimumValue={-30}
                  maximumValue={75}
                  step={5}
                  value={props.dbzMax}
                  onValueChange={(v) => actions.setDbzRange(props.dbzMin, v)}
                  {...sliderTint}
                  accessibilityLabel="Maximum dBZ"
                  accessibilityRole="adjustable"
                  testID="radar-dbz-max"
                />
              </View>
            </View>
          )}
        </>
      )}
    </View>
  );
}

/** Chips/segments stay visually compact; extend the touch area to >= 44 pt. */
const HIT_SLOP_V = { top: 7, bottom: 7, left: 4, right: 4 } as const;

/**
 * Theme-role styles. One selection treatment everywhere (mode, product, preset,
 * legend, warnings): accent fill with on-accent text.
 */
function makeStyles(c: Palette) {
  const chipBase = {
    backgroundColor: c['surface-2'],
    borderWidth: 1,
    borderColor: c.border,
  } as const;
  const styles = StyleSheet.create({
    wrapper: { gap: 8 },
    segmentRow: { ...chipBase, flexDirection: 'row', borderRadius: 8, padding: 3 },
    segment: { flex: 1, paddingVertical: 7, alignItems: 'center', borderRadius: 6 },
    segmentActive: { backgroundColor: c.accent },
    segmentText: { color: c['text-2'], ...typeStyle('label'), fontWeight: '600' },
    segmentTextActive: { color: c['on-accent'] },
    controlsRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    playPauseButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    slider: { flex: 1, height: 44 },
    timeBlock: { alignItems: 'flex-end', minWidth: 64 },
    timestampText: { color: c['text-1'], ...typeStyle('label'), ...MONO, textAlign: 'right' },
    ageText: { color: c['text-2'], ...typeStyle('caption'), textAlign: 'right' },
    iconButton: {
      ...chipBase,
      width: 44,
      height: 44,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    note: { width: '100%', color: c['text-2'], ...typeStyle('caption') },
    tag2d: { color: c['text-3'], ...typeStyle('caption'), fontWeight: '700' },
    chip: { ...chipBase, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 16 },
    chipActive: { backgroundColor: c.accent, borderColor: c.accent },
    chipText: { color: c['text-2'], ...typeStyle('label'), fontWeight: '600' },
    chipTextActive: { color: c['on-accent'] },
    intensityRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    intensityLabel: { color: c['text-2'], ...typeStyle('caption'), minWidth: 56 },
    intensitySlider: { flex: 1, height: 44 },
    dbzBlock: { gap: 2 },
    dbzRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    dbzEnd: { color: c['text-2'], ...typeStyle('caption'), minWidth: 28 },
    dbzSlider: { flex: 1, height: 44 },
  });
  return { styles, colors: c };
}

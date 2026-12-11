import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Slider from '@react-native-community/slider';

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
                style={[styles.chip, active && styles.productChipActive]}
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
                <Text style={[styles.chipText, active && styles.productChipTextActive]}>
                  {productChipLabel(p)}
                  {tag2d && (
                    <Text style={styles.tag2d} testID={`radar-product-${p.id}-2d`}>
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
          <Text style={styles.playPauseText}>{playing ? '\u275a\u275a' : '\u25b6'}</Text>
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
          minimumTrackTintColor="#f5c842"
          maximumTrackTintColor="#1e1e1e"
          thumbTintColor="#f5c842"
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
            <Text style={styles.expandText}>{'\u26f6'}</Text>
          </TouchableOpacity>
        )}

        {variant === 'full' && props.onToggleLegend && (
          <TouchableOpacity
            style={[styles.legendChip, props.legendVisible && styles.legendChipActive]}
            onPress={props.onToggleLegend}
            hitSlop={HIT_SLOP_V}
            accessibilityRole="switch"
            accessibilityLabel="Legend"
            accessibilityState={{ checked: !!props.legendVisible }}
            testID="radar-legend-toggle"
          >
            <Text style={[styles.chipText, props.legendVisible && styles.legendChipTextActive]}>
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
                style={[styles.chip, props.warningsEnabled && styles.warningsChipActive]}
                onPress={actions.toggleWarnings}
                hitSlop={HIT_SLOP_V}
                accessibilityRole="switch"
                accessibilityLabel="Warnings"
                accessibilityState={{ checked: !!props.warningsEnabled }}
                testID="radar-warnings-toggle"
              >
                <Text style={[styles.chipText, props.warningsEnabled && styles.warningsChipTextActive]}>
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
              minimumTrackTintColor="#f5c842"
              maximumTrackTintColor="#1e1e1e"
              thumbTintColor="#f5c842"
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
                minimumTrackTintColor="#f5c842"
                maximumTrackTintColor="#1e1e1e"
                thumbTintColor="#f5c842"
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
                  minimumTrackTintColor="#1e1e1e"
                  maximumTrackTintColor="#3fb950"
                  thumbTintColor="#f5c842"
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
                  minimumTrackTintColor="#3fb950"
                  maximumTrackTintColor="#1e1e1e"
                  thumbTintColor="#f5c842"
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

const styles = StyleSheet.create({
  wrapper: { gap: 8 },
  segmentRow: {
    flexDirection: 'row',
    backgroundColor: '#111111',
    borderRadius: 8,
    padding: 3,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  segment: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 6,
  },
  segmentActive: { backgroundColor: '#1f6feb' },
  segmentText: { color: '#8b949e', fontSize: 12, fontWeight: '600' },
  segmentTextActive: { color: '#ffffff' },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  playPauseButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  playPauseText: { color: '#f5c842', fontSize: 14 },
  slider: { flex: 1, height: 44 },
  timestampText: {
    color: '#888888',
    fontSize: 11,
    fontFamily: 'monospace',
    minWidth: 48,
    textAlign: 'right',
  },
  timeBlock: { alignItems: 'flex-end', minWidth: 64 },
  ageText: { color: '#8b949e', fontSize: 10, textAlign: 'right' },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  expandText: { color: '#e6edf3', fontSize: 16 },
  presetRow: { flexDirection: 'row', gap: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { width: '100%', color: '#8b949e', fontSize: 10 },
  tag2d: { color: '#6e7681', fontSize: 9, fontWeight: '700' },
  legendChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#111111',
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  legendChipActive: { borderColor: '#f5c842' },
  legendChipTextActive: { color: '#f5c842' },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#111111',
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  chipActive: { backgroundColor: '#f5c842', borderColor: '#f5c842' },
  chipText: { color: '#8b949e', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#0d1117' },
  productChipActive: { backgroundColor: '#1f6feb', borderColor: '#1f6feb' },
  productChipTextActive: { color: '#ffffff' },
  warningsChipActive: { backgroundColor: 'rgba(255,0,0,0.18)', borderColor: '#ff4d4d' },
  warningsChipTextActive: { color: '#ffffff' },
  intensityRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  intensityLabel: { color: '#8b949e', fontSize: 11, minWidth: 56 },
  intensitySlider: { flex: 1, height: 44 },
  dbzBlock: { gap: 2 },
  dbzRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dbzEnd: { color: '#8b949e', fontSize: 10, minWidth: 26 },
  dbzSlider: { flex: 1, height: 44 },
});

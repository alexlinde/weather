/**
 * Layers panel of the radar screen (bottom sheet on a phone, popover beside
 * the button column on wide screens; the parent positions it): Warnings with
 * the active count, view (2D / Stacked / Volume) with the vertical scale (3D /
 * volume only), echo filter presets (reflectivity only; Custom adds the dBZ
 * range sliders) and opacity.
 */
import { View, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import Slider from '@react-native-community/slider';

import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import type { RadarControlsActions } from '../types';
import type { PresetKey, ViewMode } from '../types';

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'precip', label: 'Precip' },
  { key: 'severe', label: 'Severe' },
  { key: 'custom', label: 'Custom' },
];

const VIEWS: { key: ViewMode; label: string }[] = [
  { key: 'composite', label: '2D' },
  { key: '3d', label: 'Stacked' },
  { key: 'volume', label: 'Volume' },
];

/** Narrowest custom echo range (one slider step). */
const MIN_DBZ_SPAN = 5;

export interface RadarLayersPanelProps {
  viewMode: ViewMode;
  /** The active product is reflectivity (echo filter applies). */
  isReflectivity: boolean;
  preset: PresetKey;
  opacity: number;
  verticalExaggeration: number;
  /** The scale is the slice's automatic one, not the user's. */
  scaleIsAuto: boolean;
  /** A vertical slice is open: it ignores the echo filter. */
  sectionOpen: boolean;
  dbzMin: number;
  dbzMax: number;
  warningsEnabled: boolean;
  warningCount: number;
  actions: Pick<
    RadarControlsActions,
    'setPreset' | 'setOpacity' | 'setVerticalExaggeration' | 'setDbzRange' | 'toggleWarnings'
  >;
  /** 2D, or a 3D style (remembered by the 2D/3D button). */
  onSelectView: (mode: ViewMode) => void;
  onClose: () => void;
  maxHeight?: number;
}

export function RadarLayersPanel(props: RadarLayersPanelProps) {
  const { styles, colors: c } = useThemedStyles(makeStyles);
  const { actions } = props;
  const in3d = props.viewMode !== 'composite';
  const sliderTint = { minimumTrackTintColor: c.accent, maximumTrackTintColor: c.border, thumbTintColor: c.accent };

  const segment = <K extends string>(
    items: { key: K; label: string }[],
    selected: K | null,
    onPress: (k: K) => void,
    idPrefix: string,
  ) => (
    <View style={styles.segmentRow} testID={idPrefix}>
      {items.map((it) => {
        const on = it.key === selected;
        return (
          <TouchableOpacity
            key={it.key}
            style={[styles.segment, on && styles.segmentActive]}
            onPress={() => onPress(it.key)}
            accessibilityRole="button"
            accessibilityLabel={it.label}
            accessibilityState={{ selected: on }}
            testID={`${idPrefix}-${it.key}`}
          >
            <DenseText style={[styles.segmentText, on && styles.segmentTextActive]}>{it.label}</DenseText>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  return (
    <View testID="radar-layers-panel">
      <View style={styles.header}>
        <DenseText style={styles.title}>Layers</DenseText>
        <TouchableOpacity
          style={styles.close}
          onPress={props.onClose}
          accessibilityRole="button"
          accessibilityLabel="Close layers"
          testID="radar-layers-close"
        >
          <Icon name="close" size={20} role="text-1" />
        </TouchableOpacity>
      </View>
      <ScrollView style={{ maxHeight: props.maxHeight }} contentContainerStyle={styles.body}>
        <View style={styles.rowBetween}>
          <View>
            <DenseText style={styles.label}>Warnings</DenseText>
            <DenseText style={styles.caption} testID="radar-warnings-count">
              {props.warningsEnabled ? `${props.warningCount} active` : 'Off'}
            </DenseText>
          </View>
          <TouchableOpacity
            style={[styles.toggle, props.warningsEnabled && styles.segmentActive]}
            onPress={actions.toggleWarnings}
            accessibilityRole="switch"
            accessibilityLabel="Warnings"
            accessibilityState={{ checked: props.warningsEnabled }}
            testID="radar-warnings-toggle"
          >
            <DenseText style={[styles.segmentText, props.warningsEnabled && styles.segmentTextActive]}>
              {props.warningsEnabled ? 'On' : 'Off'}
            </DenseText>
          </TouchableOpacity>
        </View>

        <View style={styles.section}>
          <DenseText style={styles.label}>View</DenseText>
          {segment(VIEWS, props.viewMode, props.onSelectView, 'radar-view')}
          {!props.isReflectivity && (
            <DenseText style={styles.caption} testID="radar-view-note">
              Stacked and Volume show Reflectivity
            </DenseText>
          )}
          {in3d && (
            <View style={styles.sliderRow} testID="radar-exaggeration">
              <DenseText style={styles.sliderLabel}>Vertical scale</DenseText>
              <Slider
                style={styles.slider}
                minimumValue={1}
                maximumValue={10}
                step={0.5}
                value={props.verticalExaggeration}
                onValueChange={(v) => actions.setVerticalExaggeration(v)}
                {...sliderTint}
                accessibilityLabel="Vertical scale"
                accessibilityRole="adjustable"
                testID="radar-exaggeration-slider"
              />
              <DenseText style={styles.sliderValue} testID="radar-exaggeration-value">
                {`${props.verticalExaggeration.toFixed(1)}x`}
                {props.scaleIsAuto && <DenseText style={styles.auto}>{'\nauto'}</DenseText>}
              </DenseText>
            </View>
          )}
        </View>

        <View style={styles.section}>
          <DenseText style={styles.label}>Echo filter</DenseText>
          {props.isReflectivity ? (
            segment(PRESETS, props.preset, (k) => actions.setPreset(k), 'radar-preset')
          ) : (
            <DenseText style={styles.caption} testID="radar-presets-na">
              Applies to Reflectivity
            </DenseText>
          )}
          {props.isReflectivity && props.sectionOpen && (
            <DenseText style={styles.caption} testID="radar-presets-slice-note">
              The slice always shows all echo
            </DenseText>
          )}
          {props.isReflectivity && props.preset === 'custom' && (
            <View testID="radar-dbz-range">
              <DenseText style={styles.caption}>
                {'dBZ range  '}
                <DenseText style={MONO}>{`${props.dbzMin} – ${props.dbzMax}`}</DenseText>
              </DenseText>
              <View style={styles.sliderRow}>
                <DenseText style={styles.sliderEnd}>min</DenseText>
                <Slider
                  style={styles.slider}
                  minimumValue={-30}
                  maximumValue={75}
                  step={5}
                  value={props.dbzMin}
                  onValueChange={(v) => actions.setDbzRange(Math.min(v, props.dbzMax - MIN_DBZ_SPAN), props.dbzMax)}
                  minimumTrackTintColor={c.border}
                  maximumTrackTintColor={c.accent}
                  thumbTintColor={c.accent}
                  accessibilityLabel="Minimum dBZ"
                  accessibilityRole="adjustable"
                  testID="radar-dbz-min"
                />
              </View>
              <View style={styles.sliderRow}>
                <DenseText style={styles.sliderEnd}>max</DenseText>
                <Slider
                  style={styles.slider}
                  minimumValue={-30}
                  maximumValue={75}
                  step={5}
                  value={props.dbzMax}
                  onValueChange={(v) => actions.setDbzRange(props.dbzMin, Math.max(v, props.dbzMin + MIN_DBZ_SPAN))}
                  {...sliderTint}
                  accessibilityLabel="Maximum dBZ"
                  accessibilityRole="adjustable"
                  testID="radar-dbz-max"
                />
              </View>
            </View>
          )}
        </View>

        <View style={styles.sliderRow}>
          <DenseText style={styles.sliderLabel}>Opacity</DenseText>
          <Slider
            style={styles.slider}
            minimumValue={0.2}
            maximumValue={1}
            value={props.opacity}
            onValueChange={actions.setOpacity}
            {...sliderTint}
            accessibilityLabel="Radar opacity"
            accessibilityRole="adjustable"
            testID="radar-intensity"
          />
          <DenseText style={styles.sliderValue} testID="radar-opacity-value">{`${Math.round(props.opacity * 100)}%`}</DenseText>
        </View>
      </ScrollView>
    </View>
  );
}

function makeStyles(c: Palette) {
  const chipBase = { backgroundColor: c['surface-2'], borderWidth: 1, borderColor: c.border } as const;
  const styles = StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: c['text-1'], ...typeStyle('headline') },
    close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
    body: { gap: 12, paddingBottom: 4 },
    section: { gap: 6 },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    label: { color: c['text-1'], ...typeStyle('label'), fontWeight: '600' },
    caption: { color: c['text-2'], ...typeStyle('caption') },
    toggle: { ...chipBase, minWidth: 64, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
    segmentRow: { ...chipBase, flexDirection: 'row', borderRadius: 8, padding: 3 },
    segment: { flex: 1, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
    segmentActive: { backgroundColor: c.accent, borderColor: c.accent },
    segmentText: { color: c['text-2'], ...typeStyle('label'), fontWeight: '600' },
    segmentTextActive: { color: c['on-accent'] },
    sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    sliderLabel: { color: c['text-1'], ...typeStyle('label'), minWidth: 92 },
    // Fixed: the slider must not change length under the finger.
    sliderValue: { color: c['text-1'], ...typeStyle('label'), ...MONO, width: 48, textAlign: 'right' },
    auto: { color: c['text-2'], ...typeStyle('caption') },
    sliderEnd: { color: c['text-2'], ...typeStyle('caption'), minWidth: 28 },
    slider: { flex: 1, height: 44 },
  });
  return { styles, colors: c };
}

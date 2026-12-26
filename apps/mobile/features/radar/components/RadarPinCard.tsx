import { View, TouchableOpacity, StyleSheet } from 'react-native';

import { DenseText } from '../../../shared/ui/DenseText';
import { Icon, type IconName } from '../../../shared/ui/Icon';
import { useCaptureHide } from '../../../shared/share/captureHide';
import type { Palette } from '../../../shared/theme/theme';
import type { PinInfo } from '../radarPinInfo';
import { MONO, scrimPanel, typeStyle, useThemedStyles } from './radarChrome';

interface RadarPinCardProps {
  info: PinInfo;
  bottom: number;
  maxWidth: number;
  /** Without it the card has no controls (shared image). */
  onClear?: () => void;
  /** Radar screen: an action row (Center, Clear) replaces the close button. */
  onCenter?: () => void;
  onMeasure?: () => void;
  /** Vertical slice through the pin. */
  onSlice?: () => void;
  /** One row (value, distance, icon actions) and the warnings' names: the slice panel leaves little map. */
  compact?: boolean;
  testID?: string;
}

/** The pin card itself: value, coordinates, distance and bearing, warnings at the point, controls. */
export function RadarPinCard({
  info,
  bottom,
  maxWidth,
  onClear,
  onCenter,
  onMeasure,
  onSlice,
  compact = false,
  testID = 'radar-readout',
}: RadarPinCardProps) {
  const styles = useThemedStyles(makeStyles);
  const captureHide = useCaptureHide();
  const action = (id: string, icon: IconName, text: string, label: string, onPress: () => void) => (
    <TouchableOpacity
      style={styles.action}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={`${testID}-${id}`}
    >
      <Icon name={icon} size={compact ? 18 : 16} role="text-1" />
      {!compact && <DenseText style={styles.actionText}>{text}</DenseText>}
    </TouchableOpacity>
  );

  if (compact) {
    return (
      <View style={[styles.card, { bottom, maxWidth }]} testID={testID}>
        <View style={styles.compactRow}>
          <View style={styles.compactText}>
            <DenseText style={styles.value} numberOfLines={1} testID={`${testID}-value`}>
              {info.value}
            </DenseText>
            <DenseText style={styles.sub} numberOfLines={1} testID={`${testID}-distance`}>
              {info.distance ?? info.coords}
            </DenseText>
          </View>
          {onCenter && action('center', 'crosshairs', 'Center', 'Center map on pin', onCenter)}
          {onSlice && action('slice', 'vector-line', 'Slice', 'Vertical slice through pin', onSlice)}
          {onClear && action('clear', 'close', 'Clear', 'Clear pin', onClear)}
        </View>
        {info.warnings.map((w, i) => (
          <View key={w.id} style={styles.warningRow} testID={`${testID}-warning-${i}`}>
            <View style={[styles.swatch, { backgroundColor: w.color }]} />
            <DenseText style={styles.warningEvent} numberOfLines={1}>
              {w.title}
            </DenseText>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={[styles.card, { bottom, maxWidth }]} testID={testID}>
      <View style={styles.row}>
        <DenseText style={styles.value} testID={`${testID}-value`}>
          {info.value}
        </DenseText>
        {onClear && !onCenter && (
          <TouchableOpacity
            onPress={onClear}
            hitSlop={16}
            style={[styles.close, captureHide]}
            testID={`${testID}-close`}
            accessibilityRole="button"
            accessibilityLabel="Clear pin"
          >
            <Icon name="close" size={16} role="text-2" />
          </TouchableOpacity>
        )}
      </View>
      <DenseText style={styles.sub} testID={`${testID}-coords`}>
        {info.coords}
      </DenseText>
      {info.distance && (
        <DenseText style={styles.sub} testID={`${testID}-distance`}>
          {info.distance}
        </DenseText>
      )}
      {info.blind && (
        <DenseText style={styles.sub} testID={`${testID}-blind`}>
          {info.blind}
        </DenseText>
      )}
      {info.warnings.map((w, i) => (
        <View key={w.id} style={styles.warning} testID={`${testID}-warning-${i}`}>
          <View style={styles.warningRow}>
            <View style={[styles.swatch, { backgroundColor: w.color }]} />
            <DenseText style={styles.warningEvent} testID={`${testID}-warning-${i}-event`}>
              {w.title}
            </DenseText>
          </View>
          {w.details.length > 0 && (
            <DenseText style={styles.sub} testID={`${testID}-warning-${i}-details`}>
              {w.details}
            </DenseText>
          )}
        </View>
      ))}
      {onClear && onCenter && (
        <View style={styles.actions} testID={`${testID}-actions`}>
          {action('center', 'crosshairs', 'Center', 'Center map on pin', onCenter)}
          {onSlice && action('slice', 'vector-line', 'Slice', 'Vertical slice through pin', onSlice)}
          {onMeasure && action('measure', 'ruler', 'Measure', 'Measure from here', onMeasure)}
          {action('clear', 'close', 'Clear', 'Clear pin', onClear)}
        </View>
      )}
    </View>
  );
}

/** Panel of the pin card and the hover bar. */
export function pinPanel(c: Palette) {
  return { ...scrimPanel(c), borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10 } as const;
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    card: { ...pinPanel(c), position: 'absolute', left: 8 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    value: { color: c['text-1'], ...typeStyle('headline'), ...MONO, fontWeight: '600' },
    sub: { color: c['text-2'], ...typeStyle('caption'), ...MONO, marginTop: 1 },
    close: { paddingHorizontal: 2 },
    warning: { marginTop: 4, paddingTop: 4, borderTopWidth: 1, borderTopColor: c.border },
    swatch: { width: 10, height: 10, borderRadius: 2 },
    // flexShrink, not flex: 1: in this auto-width (maxWidth) card, flex: 1 text was measured on one line, then
    // wrapped by the max width without the card growing, so the actions row was clipped on iOS.
    warningEvent: { flexShrink: 1, color: c['text-1'], ...typeStyle('caption'), fontWeight: '600' },
    warningRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    actions: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 6,
      paddingTop: 2,
      borderTopWidth: 1,
      borderTopColor: c.border,
    },
    action: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 40, minWidth: 40, justifyContent: 'center', paddingHorizontal: 6 },
    compactRow: { flexDirection: 'row', alignItems: 'center' },
    compactText: { flexShrink: 1, marginRight: 4 },
    actionText: { color: c['text-1'], ...typeStyle('label'), fontWeight: '600' },
  });
}

/**
 * Radar screen right-hand column of 44 pt scrim buttons: recenter on the
 * location, Layers, 2D/3D, Slice, help ("i", when `onHelp` is given), and — only while the bearing or pitch is
 * off the mode's default — a compass that resets north and tilt.
 */
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import { ShareButton } from '../../../shared/share/ShareButton';
import { Icon, type IconName } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { scrimPanel, typeStyle, useThemedStyles } from './radarChrome';
import type { ViewMode } from '../types';

export const BUTTON_SIZE = 44;
const GAP = 8;
/** Height with every button shown (recenter, Layers, 2D/3D, Slice, help, share, compass). */
export const COLUMN_MAX_HEIGHT = 7 * BUTTON_SIZE + 6 * GAP;

export interface RadarButtonColumnProps {
  viewMode: ViewMode;
  layersOpen: boolean;
  /** Recenter on the selected location (hidden when it has no coordinates). */
  onRecenter?: () => void;
  onToggleLayers: () => void;
  onToggle3d: () => void;
  sectionOpen: boolean;
  onToggleSection: () => void;
  /** There is a frame to share (the button itself shows on iOS only). */
  canShare?: boolean;
  /** Open the help page; the "i" button shows only when given. */
  onHelp?: () => void;
  /** Camera bearing (deg); the reset button shows when `showReset`. */
  bearing: number;
  showReset: boolean;
  /** No room below: the compass goes left of the first button. */
  resetBeside?: boolean;
  onResetOrientation: () => void;
}

export function RadarButtonColumn(props: RadarButtonColumnProps) {
  const { styles, colors: c } = useThemedStyles(makeStyles);
  const in3d = props.viewMode !== 'composite';

  const button = (opts: {
    id: string;
    label: string;
    onPress: () => void;
    icon?: IconName;
    text?: string;
    selected?: boolean;
    role?: 'button' | 'switch';
  }) => (
    <TouchableOpacity
      key={opts.id}
      style={[styles.button, opts.selected && styles.buttonActive]}
      onPress={opts.onPress}
      accessibilityRole={opts.role ?? 'button'}
      accessibilityLabel={opts.label}
      accessibilityState={opts.role === 'switch' ? { checked: !!opts.selected } : { selected: !!opts.selected }}
      testID={opts.id}
    >
      {opts.icon ? (
        <Icon name={opts.icon} size={22} color={opts.selected ? c['on-accent'] : c['text-1']} />
      ) : (
        <DenseText style={[styles.buttonText, opts.selected && styles.buttonTextActive]}>{opts.text}</DenseText>
      )}
    </TouchableOpacity>
  );

  return (
    <View style={styles.column} testID="radar-button-column">
      {props.onRecenter &&
        button({ id: 'radar-recenter', label: 'Center on location', icon: 'crosshairs-gps', onPress: props.onRecenter })}
      {button({
        id: 'radar-layers-button',
        label: 'Layers',
        icon: 'layers-outline',
        onPress: props.onToggleLayers,
        selected: props.layersOpen,
        role: 'switch',
      })}
      {button({
        id: 'radar-3d-toggle',
        label: in3d ? 'Switch to 2D' : 'Switch to 3D',
        text: in3d ? '3D' : '2D',
        onPress: props.onToggle3d,
        selected: in3d,
      })}
      {button({
        id: 'radar-section-button',
        label: 'Vertical slice',
        icon: 'vector-line',
        onPress: props.onToggleSection,
        selected: props.sectionOpen,
        role: 'switch',
      })}
      {props.onHelp &&
        button({ id: 'radar-help-button', label: 'Radar help', icon: 'information-outline', onPress: props.onHelp })}
      <ShareButton chrome label="Share radar" disabled={!props.canShare} style={styles.button} />
      {props.showReset && (
        <TouchableOpacity
          style={[styles.button, props.resetBeside && styles.beside]}
          onPress={props.onResetOrientation}
          accessibilityRole="button"
          accessibilityLabel="Reset north and tilt"
          testID="radar-reset-orientation"
        >
          <View style={{ transform: [{ rotate: `${-props.bearing}deg` }] }}>
            <Icon name="navigation" size={22} role="text-1" />
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

function makeStyles(c: Palette) {
  const styles = StyleSheet.create({
    column: { gap: GAP },
    button: {
      ...scrimPanel(c),
      width: BUTTON_SIZE,
      height: BUTTON_SIZE,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    beside: { position: 'absolute', top: 0, right: BUTTON_SIZE + GAP },
    buttonActive: { backgroundColor: c.accent, borderColor: c.accent },
    buttonText: { color: c['text-1'], ...typeStyle('label'), fontWeight: '700' },
    buttonTextActive: { color: c['on-accent'] },
  });
  return { styles, colors: c };
}

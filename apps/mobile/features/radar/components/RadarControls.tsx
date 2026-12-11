import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Slider from '@react-native-community/slider';

import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';

import { formatTimestamp } from '../RadarEngine';
import { formatFrameAge } from '../radar.utils';
import { useNow } from '../useNow';
import type { ProductId, RadarProduct } from '../radarProducts.utils';
import type { FrameUpdate, PresetKey, ViewMode } from '../types';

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

/**
 * The dashboard map's compact bar: play / pause, timeline slider, frame time
 * and age, expand. (The radar screen has its own chrome: `RadarTopBar`,
 * `RadarButtonColumn`, `RadarLayersPanel`, `RadarTimeline`.) Style props are
 * accepted so both views can pass the controller state through unchanged.
 */
interface RadarControlsProps {
  variant: 'inline';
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
  testID?: string;
}

export function RadarControls(props: RadarControlsProps) {
  const { frame, playing, actions } = props;
  const maxIdx = Math.max(frame.total - 1, 1);
  const now = useNow();
  const age = formatFrameAge(frame.timestamp, now);
  const { styles, colors: c } = useThemedStyles(makeStyles);
  // Timeline slider: accent fill and thumb on a border-colored track.
  const sliderTint = {
    minimumTrackTintColor: c.accent,
    maximumTrackTintColor: c.border,
    thumbTintColor: c.accent,
  };

  return (
    <View style={styles.wrapper} testID={props.testID}>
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

        {props.onExpand && (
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
      </View>
    </View>
  );
}

/**
 * Theme-role styles: accent fill with on-accent for the play button, accent
 * slider fill and thumb on a border-colored track.
 */
function makeStyles(c: Palette) {
  const styles = StyleSheet.create({
    wrapper: { gap: 8 },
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
      backgroundColor: c['surface-2'],
      borderWidth: 1,
      borderColor: c.border,
      width: 44,
      height: 44,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
  return { styles, colors: c };
}

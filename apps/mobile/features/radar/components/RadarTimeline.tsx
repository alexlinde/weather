/**
 * Radar timeline (radar screen and dashboard map): step back, play / pause, step forward, then a
 * scrubber filling the rest of the row: a tick per frame (per 10 min for long
 * loops; gap frames taller, in `danger`), the loop's start time left-aligned
 * under its left end and "now" right-aligned under the newest end.  The frame
 * time is not shown here (the top bar / the dashboard status chip carry it).
 *
 * The scrubber uses the responder system (no slider): children ignore
 * pointers, so `locationX` is relative to the track on web and native.
 */
import { useMemo, useRef, useState } from 'react';
import {
  View,
  Platform,
  TouchableOpacity,
  StyleSheet,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';

import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import { formatTimestamp } from '../RadarEngine';
import { frameTimeLabel, indexAtFraction, timelineTicks } from '../radarTimeline.utils';
import type { FrameUpdate, TimestampEntry } from '../types';

export interface RadarTimelineProps {
  frame: FrameUpdate;
  timestamps: readonly TimestampEntry[];
  playing: boolean;
  onTogglePlay: () => void;
  onSeek: (index: number) => void;
  /** Step by ±1 (haptic tick is the caller's). */
  onStep: (delta: -1 | 1) => void;
  /**
   * Fired true when a scrub starts (responder grant) and false when it ends (release or terminate).
   * The dashboard uses it to lock the page scroll; the radar screen omits it.
   */
  onScrubbing?: (active: boolean) => void;
  testID?: string;
}

const THUMB = 14;
const PAD = THUMB / 2;

export function RadarTimeline({
  frame,
  timestamps,
  playing,
  onTogglePlay,
  onSeek,
  onStep,
  onScrubbing,
  testID = 'radar-timeline-bar',
}: RadarTimelineProps) {
  const { styles, colors: c } = useThemedStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const inner = Math.max(0, width - 2 * PAD);
  const ticks = useMemo(() => timelineTicks(timestamps), [timestamps]);
  const startLabel = timestamps.length > 0 ? formatTimestamp(timestamps[0].timestamp) : '';
  const total = frame.total;
  const pos = total > 1 ? frame.index / (total - 1) : 1;

  // The lock is released exactly once per grant, whichever of release / terminate arrives.
  const scrubbing = useRef(false);
  const setScrubbing = (active: boolean) => {
    if (scrubbing.current === active) return;
    scrubbing.current = active;
    onScrubbing?.(active);
  };
  const seekAt = (e: GestureResponderEvent) => {
    if (total < 2 || inner <= 0) return;
    const idx = indexAtFraction((e.nativeEvent.locationX - PAD) / inner, total);
    if (idx !== frame.index) onSeek(idx);
  };
  const onA11yAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'increment') onStep(1);
    if (e.nativeEvent.actionName === 'decrement') onStep(-1);
  };

  return (
    <View style={styles.row} testID={testID}>
      <TouchableOpacity
        style={styles.stepButton}
        onPress={() => onStep(-1)}
        disabled={total < 2 || frame.index <= 0}
        hitSlop={HIT}
        accessibilityRole="button"
        accessibilityLabel="Previous frame"
        testID="radar-step-back"
      >
        <Icon name="skip-previous" size={20} role="text-1" />
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.playButton}
        onPress={onTogglePlay}
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause radar loop' : 'Play radar loop'}
        testID="radar-play-pause"
      >
        <Icon name={playing ? 'pause' : 'play'} size={22} color={c['on-accent']} />
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.stepButton}
        onPress={() => onStep(1)}
        disabled={total < 2 || frame.index >= total - 1}
        hitSlop={HIT}
        accessibilityRole="button"
        accessibilityLabel="Next frame"
        testID="radar-step-forward"
      >
        <Icon name="skip-next" size={20} role="text-1" />
      </TouchableOpacity>

      <View
        style={[styles.scrubber, WEB_NO_PAN]}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => {
          setScrubbing(true);
          seekAt(e);
        }}
        onResponderMove={seekAt}
        onResponderRelease={() => setScrubbing(false)}
        onResponderTerminate={() => setScrubbing(false)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Radar timeline"
        accessibilityValue={{ min: 0, max: Math.max(0, total - 1), now: frame.index, text: frameTimeLabel(frame) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={onA11yAction}
        testID="radar-timeline"
      >
        <View style={styles.track} pointerEvents="none" />
        <View style={[styles.trackFill, { width: pos * inner }]} pointerEvents="none" />
        {ticks.map((t) => (
          <View
            key={t.index}
            pointerEvents="none"
            style={[styles.tick, t.gap && styles.gapTick, { left: PAD + t.frac * inner }]}
            testID={t.gap ? `radar-timeline-gap-${t.index}` : undefined}
          />
        ))}
        <DenseText style={styles.startLabel} pointerEvents="none" numberOfLines={1} testID="radar-timeline-start">
          {startLabel}
        </DenseText>
        <View style={styles.nowMark} pointerEvents="none" />
        <DenseText style={styles.nowLabel} pointerEvents="none" testID="radar-timeline-now">
          now
        </DenseText>
        <View style={[styles.thumb, { left: pos * inner }]} pointerEvents="none" />
      </View>

    </View>
  );
}

// Web: touch scrubbing must not pan the page (RN-web passes touchAction through to CSS).
const WEB_NO_PAN = Platform.OS === 'web' ? ({ touchAction: 'none' } as object) : null;
const HIT = { top: 4, bottom: 4, left: 4, right: 4 } as const;
const TRACK_Y = 16;

function makeStyles(c: Palette) {
  const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    stepButton: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
    playButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scrubber: { flex: 1, height: 44, marginLeft: 4 },
    track: {
      position: 'absolute',
      left: PAD,
      right: PAD,
      top: TRACK_Y,
      height: 3,
      borderRadius: 2,
      backgroundColor: c.border,
    },
    trackFill: {
      position: 'absolute',
      left: PAD,
      top: TRACK_Y,
      height: 3,
      borderRadius: 2,
      backgroundColor: c.accent,
    },
    tick: { position: 'absolute', top: TRACK_Y - 6, width: 1, height: 5, backgroundColor: c['text-3'] },
    gapTick: { top: TRACK_Y - 9, width: 2, height: 8, backgroundColor: c.danger },
    startLabel: {
      position: 'absolute',
      left: 0,
      top: TRACK_Y + 9,
      color: c['text-2'],
      ...typeStyle('caption'),
      ...MONO,
    },
    nowMark: {
      position: 'absolute',
      right: PAD - 1,
      top: TRACK_Y - 9,
      width: 2,
      height: 15,
      backgroundColor: c['text-1'],
    },
    nowLabel: {
      position: 'absolute',
      right: 0,
      top: TRACK_Y + 9,
      color: c['text-1'],
      ...typeStyle('caption'),
      fontWeight: '600',
    },
    thumb: {
      position: 'absolute',
      top: TRACK_Y + 1.5 - THUMB / 2,
      width: THUMB,
      height: THUMB,
      borderRadius: THUMB / 2,
      backgroundColor: c.accent,
      borderWidth: 2,
      borderColor: c['on-accent'],
    },
  });
  return { styles, colors: c };
}

/**
 * Radar screen timeline: step back, play / pause, step forward, a scrubber with
 * a tick per frame (per 10 min for long loops; gap frames taller, in `danger`),
 * clock labels on round times and a "now" marker at the newest end, then the
 * frame time (with the gap annotation) and its age.
 *
 * The scrubber uses the responder system (no slider): children ignore
 * pointers, so `locationX` is relative to the track on web and native.
 */
import { useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import { formatFrameAge } from '../radar.utils';
import {
  frameTimeLabel,
  indexAtFraction,
  timelineLabels,
  timelineTicks,
} from '../radarTimeline.utils';
import { useNow } from '../useNow';
import type { FrameUpdate, TimestampEntry } from '../types';

export interface RadarTimelineProps {
  frame: FrameUpdate;
  timestamps: readonly TimestampEntry[];
  playing: boolean;
  onTogglePlay: () => void;
  onSeek: (index: number) => void;
  /** Step by ±1 (haptic tick is the caller's). */
  onStep: (delta: -1 | 1) => void;
  /** Hide the time / age block (the top bar shows it). */
  hideTime?: boolean;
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
  hideTime,
  testID = 'radar-timeline-bar',
}: RadarTimelineProps) {
  const { styles, colors: c } = useThemedStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const inner = Math.max(0, width - 2 * PAD);
  const ticks = useMemo(() => timelineTicks(timestamps), [timestamps]);
  const labels = useMemo(() => timelineLabels(timestamps, inner), [timestamps, inner]);
  const now = useNow();
  const total = frame.total;
  const pos = total > 1 ? frame.index / (total - 1) : 1;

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
        style={styles.scrubber}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={seekAt}
        onResponderMove={seekAt}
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
        {labels.map((l) => (
          <Text
            key={l.text}
            pointerEvents="none"
            style={[styles.label, { left: PAD + l.frac * inner - LABEL_W / 2 }]}
            numberOfLines={1}
          >
            {l.text}
          </Text>
        ))}
        <View style={styles.nowMark} pointerEvents="none" />
        <Text style={styles.nowLabel} pointerEvents="none" testID="radar-timeline-now">
          now
        </Text>
        <View style={[styles.thumb, { left: pos * inner }]} pointerEvents="none" />
      </View>

      {!hideTime && frame.timestamp ? (
        <View style={styles.timeBlock}>
          <Text style={styles.timeText} numberOfLines={1} testID="radar-timestamp">
            {frameTimeLabel(frame)}
          </Text>
          <Text style={styles.ageText} numberOfLines={1} testID="radar-frame-age">
            {formatFrameAge(frame.timestamp, now)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const HIT = { top: 4, bottom: 4, left: 4, right: 4 } as const;
const LABEL_W = 40;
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
    label: {
      position: 'absolute',
      top: TRACK_Y + 9,
      width: LABEL_W,
      textAlign: 'center',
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
    timeBlock: { alignItems: 'flex-end', minWidth: 56 },
    timeText: { color: c['text-1'], ...typeStyle('label'), ...MONO },
    ageText: { color: c['text-2'], ...typeStyle('caption') },
  });
  return { styles, colors: c };
}

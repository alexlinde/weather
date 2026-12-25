import { StyleSheet, View } from 'react-native';

import { DenseText } from '../../../shared/ui/DenseText';
import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import type { RadarController } from '../RadarController';
import { useRadarSectionStore } from '../radarSection.store';
import { clipSegment, lineMiddle, sectionPoint, type ScreenPoint } from '../radarSection.utils';
import { useRadarViewTick } from '../useRadarViewTick';
import { typeStyle, useThemedStyles } from './radarChrome';

interface RadarSectionLineProps {
  controller: RadarController;
  frameIndex: number;
}

/** Points tried along the line when an end is behind a tilted camera. */
const TRIES = 24;

/**
 * The slice line on the map: ends A and B, the handle that moves all of it, and
 * the point being read in the panel. Touch-transparent: `radarSectionHandles.ts`
 * takes the drags through the map's gesture.
 */
export function RadarSectionLine({ controller, frameIndex }: RadarSectionLineProps) {
  const line = useRadarSectionStore((s) => s.line);
  const probe = useRadarSectionStore((s) => s.probe);
  useRadarViewTick(line ? controller : null, frameIndex);
  const { styles, colors: c } = useThemedStyles(makeStyles);
  if (!line) return null;

  const at = (t: number) => {
    const p = sectionPoint(line, t);
    return controller.lngLatToScreenUnclipped(p.lng, p.lat);
  };
  // The line is straight on the map, so also on the screen: two of its points in front of the camera draw it.
  let from: ScreenPoint | null = null;
  let to: ScreenPoint | null = null;
  for (let i = 0; i <= TRIES && !from; i++) from = at(i / TRIES);
  for (let i = TRIES; i >= 0 && !to; i--) to = at(i / TRIES);
  const { width, height } = controller.camera;
  const seg = from && to ? clipSegment(from, to, width, height) : null;
  const mid = lineMiddle(line);
  const middle = controller.lngLatToScreen(mid.lng, mid.lat);
  const a = controller.lngLatToScreen(line.a.lng, line.a.lat);
  const b = controller.lngLatToScreen(line.b.lng, line.b.lat);
  const probeAt = probe && at(probe.t);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" testID="radar-section-line">
      {seg && (
        <View style={[styles.halo, strip(seg, HALO_W)]}>
          <View style={styles.stroke} />
        </View>
      )}
      {middle && (
        <View style={[styles.middle, centered(middle, MIDDLE)]} testID="radar-section-move">
          <Icon name="cursor-move" size={14} color={c.accent} />
        </View>
      )}
      {[
        { id: 'A', p: a },
        { id: 'B', p: b },
      ].map(
        ({ id, p }) =>
          p && (
            <View key={id} style={[styles.end, centered(p, END)]} testID={`radar-section-end-${id}`}>
              <DenseText allowFontScaling={false} style={styles.letter}>
                {id}
              </DenseText>
            </View>
          ),
      )}
      {probeAt && <View style={[styles.probe, centered(probeAt, PROBE)]} testID="radar-section-probe" />}
    </View>
  );
}

const HALO_W = 6;
const END = 26;
const MIDDLE = 24;
const PROBE = 14;

const centered = (p: ScreenPoint, size: number) => ({ left: p.x - size / 2, top: p.y - size / 2 });

/** A `thickness` px high view laid along the segment (rotated about its center). */
function strip([p, q]: [ScreenPoint, ScreenPoint], thickness: number) {
  const length = Math.hypot(q.x - p.x, q.y - p.y);
  return {
    left: (p.x + q.x) / 2 - length / 2,
    top: (p.y + q.y) / 2 - thickness / 2,
    width: length,
    height: thickness,
    transform: [{ rotate: `${Math.atan2(q.y - p.y, q.x - p.x)}rad` }],
  };
}

function makeStyles(c: Palette) {
  const styles = StyleSheet.create({
    halo: { position: 'absolute', backgroundColor: c.scrim, justifyContent: 'center' },
    stroke: { height: 2.5, backgroundColor: c.accent },
    end: {
      position: 'absolute',
      width: END,
      height: END,
      borderRadius: END / 2,
      backgroundColor: c.accent,
      borderWidth: 2,
      borderColor: c['on-accent'],
      alignItems: 'center',
      justifyContent: 'center',
    },
    letter: { color: c['on-accent'], ...typeStyle('caption'), fontWeight: '700' },
    middle: {
      position: 'absolute',
      width: MIDDLE,
      height: MIDDLE,
      borderRadius: MIDDLE / 2,
      backgroundColor: c['surface-2'],
      borderWidth: 2,
      borderColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    probe: {
      position: 'absolute',
      width: PROBE,
      height: PROBE,
      borderRadius: PROBE / 2,
      backgroundColor: c['text-1'],
      borderWidth: 2.5,
      borderColor: c.accent,
    },
  });
  return { styles, colors: c };
}

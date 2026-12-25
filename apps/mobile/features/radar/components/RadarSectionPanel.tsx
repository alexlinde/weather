/**
 * The vertical slice: reflectivity above the line on the map (A left, B right),
 * height in kft above sea level. Brown is the ground, hatching is where radar
 * can't see. Touching the plot reads a point; the map marks the same place.
 * The header repeats the frame time: the top bar's is far from the slice.
 */
import { StyleSheet, TouchableOpacity, View } from 'react-native';

import { DenseText } from '../../../shared/ui/DenseText';
import { Icon } from '../../../shared/ui/Icon';
import type { Palette } from '../../../shared/theme/theme';
import type { Units } from '../../weather/weather.utils';
import { formatFrameAge } from '../radar.utils';
import type { SectionView } from '../radarSection.api';
import { useRadarSectionStore } from '../radarSection.store';
import { frameTimeLabel } from '../radarTimeline.utils';
import type { FrameUpdate } from '../types';
import { useNow } from '../useNow';
import { MONO, typeStyle, useThemedStyles } from './radarChrome';
import { RadarLegendStrip } from './RadarLegendStrip';
import { RadarSectionPlot, SECTION_AXIS_H, sectionReading } from './RadarSectionPlot';

const HEADER_H = 40;
/** Height of the panel around its plot. */
export const SECTION_PANEL_CHROME_H = HEADER_H + SECTION_AXIS_H;

export function sectionPlotHeight(windowH: number): number {
  return Math.round(Math.max(90, Math.min(180, windowH * 0.16)));
}

interface RadarSectionPanelProps {
  view: SectionView;
  /** The frame being shown. */
  frame: Pick<FrameUpdate, 'timestamp' | 'isGap' | 'gapMinutes'>;
  plotHeight: number;
  units: Units;
  /** The map shows another product: the slice says what it shows, with its own color scale. */
  ownLegend?: boolean;
}

export function RadarSectionPanel({ view, frame, plotHeight, units, ownLegend = false }: RadarSectionPanelProps) {
  const line = useRadarSectionStore((s) => s.line);
  const probe = useRadarSectionStore((s) => s.probe);
  const { setProbe, close } = useRadarSectionStore.getState();
  const styles = useThemedStyles(makeStyles);
  const now = useNow();
  if (!line) return null;
  const { value, detail } = sectionReading(line, view, probe, units);

  return (
    <View testID="radar-section-panel">
      <View style={styles.header}>
        <View style={styles.headerText}>
          <DenseText style={styles.title} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} testID="radar-section-title">
            {value ?? (ownLegend ? 'Vertical slice · Reflectivity' : 'Vertical slice')}
          </DenseText>
          {/* The time is on this line: a reading needs the whole width of the one above. */}
          <View style={styles.detailRow}>
            <DenseText style={styles.detail} numberOfLines={1} testID="radar-section-detail">
              {detail}
            </DenseText>
            {frame.timestamp ? (
              <DenseText style={styles.detailTime} numberOfLines={1} testID="radar-section-time">
                <DenseText style={styles.time}>{frameTimeLabel(frame)}</DenseText>
                {` · ${formatFrameAge(frame.timestamp, now)}`}
              </DenseText>
            ) : null}
          </View>
        </View>
        <TouchableOpacity
          onPress={close}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel="Close slice"
          testID="radar-section-close"
        >
          <Icon name="close" size={18} role="text-2" />
        </TouchableOpacity>
      </View>
      {ownLegend && <RadarLegendStrip product={null} testID="radar-section-legend" />}
      <RadarSectionPlot line={line} view={view} probe={probe} height={plotHeight} units={units} onRead={setProbe} />
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', height: HEADER_H },
    headerText: { flex: 1, paddingLeft: 4 },
    title: { color: c['text-1'], ...typeStyle('label'), ...MONO, fontWeight: '600' },
    detailRow: { flexDirection: 'row', gap: 8 },
    detail: { flex: 1, color: c['text-2'], ...typeStyle('caption'), ...MONO },
    detailTime: { color: c['text-2'], ...typeStyle('caption'), ...MONO },
    time: { color: c['text-1'], fontWeight: '700' },
    close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  });
}

/**
 * One line under the slice: how low radar looks here, and what to be careful
 * about. Its height is always taken, so the panel doesn't jump as frames play.
 * A note that doesn't fit wraps out of sight as a whole, the least important
 * first: nothing is cut off in the middle.
 */
import { StyleSheet, View } from 'react-native';
import type { SectionFacts } from '@weather-cloud/shared';

import type { Palette } from '../../../shared/theme/theme';
import { DenseText } from '../../../shared/ui/DenseText';
import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { sectionNotes } from '../radarSection.utils';
import { typeStyle, useThemedStyles } from './radarChrome';

const LINE_H = 16;
export const SECTION_NOTES_H = LINE_H;

export function RadarSectionNotes({ facts }: { facts: SectionFacts | null | undefined }) {
  const styles = useThemedStyles(makeStyles);
  const height = Math.round(LINE_H * useDenseFontScale());
  const notes = facts ? sectionNotes(facts) : [];
  return (
    <View style={[styles.line, { height }]} accessible={notes.length > 0} accessibilityLabel={notes.map((n) => n.text).join('. ') || undefined} testID="radar-section-notes">
      {notes.map((n, i) => (
        <DenseText key={n.id} style={[styles.text, { lineHeight: height }, n.warn && styles.warn]} numberOfLines={1} testID={`radar-section-note-${n.id}`}>
          {i > 0 ? `· ${n.text}` : n.text}
        </DenseText>
      ))}
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 4, overflow: 'hidden', paddingHorizontal: 4 },
    text: { color: c['text-2'], ...typeStyle('caption') },
    warn: { color: c.warning, fontWeight: '600' },
  });
}

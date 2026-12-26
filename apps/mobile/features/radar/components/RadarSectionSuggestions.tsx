/** The suggested slice lines as a row of chips: a tap puts the line on the map. */
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { SliceSuggestion } from '@weather-cloud/shared';

import type { Palette } from '../../../shared/theme/theme';
import { DenseText } from '../../../shared/ui/DenseText';
import { useRadarSectionStore } from '../radarSection.store';
import { useSliceSuggestStore } from '../radarSliceSuggest.store';
import { sameLine, suggestionLabel, suggestionLine } from '../radarSliceSuggest.utils';
import { typeStyle, useThemedStyles } from './radarChrome';

/** Touch height of a chip; the chip itself is 28. */
const TOUCH_H = 44;
/** The part of it that reaches into the panel's padding and the header. */
const OVERLAP_TOP = 6;
const OVERLAP_BOTTOM = 6;
/** What the row adds to the panel's height. */
export const SECTION_SUGGESTIONS_H = TOUCH_H - OVERLAP_TOP - OVERLAP_BOTTOM;

export function RadarSectionSuggestions({ onPick }: { onPick: (s: SliceSuggestion) => void }) {
  const suggestions = useSliceSuggestStore((s) => s.suggestions);
  const place = useSliceSuggestStore((s) => s.place);
  const line = useRadarSectionStore((s) => s.line);
  const styles = useThemedStyles(makeStyles);
  if (!line || suggestions.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.row}
      contentContainerStyle={styles.content}
      testID="radar-section-suggestions"
    >
      {suggestions.map((s) => {
        const label = suggestionLabel(s, place);
        const selected = sameLine(line, suggestionLine(s));
        return (
          <Pressable
            key={s.id}
            onPress={() => onPick(s)}
            style={styles.touch}
            accessibilityRole="button"
            accessibilityLabel={`Slice: ${label}`}
            accessibilityState={{ selected }}
            testID={`radar-section-suggest-${s.id}`}
          >
            <View style={[styles.chip, selected && styles.chipSelected]}>
              <DenseText style={[styles.text, selected && styles.textSelected]} numberOfLines={1}>
                {label}
              </DenseText>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    row: { flexGrow: 0, height: TOUCH_H, marginTop: -OVERLAP_TOP, marginBottom: -OVERLAP_BOTTOM },
    content: { gap: 6 },
    touch: { height: TOUCH_H, justifyContent: 'center' },
    chip: {
      minHeight: 28,
      justifyContent: 'center',
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: c['surface-2'],
      borderWidth: 1,
      borderColor: c.border,
    },
    chipSelected: { backgroundColor: c.accent, borderColor: c.accent },
    text: { color: c['text-1'], ...typeStyle('caption'), fontWeight: '600', fontVariant: ['tabular-nums'] },
    textSelected: { color: c['on-accent'] },
  });
}

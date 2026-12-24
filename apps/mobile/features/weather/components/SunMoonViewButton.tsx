import { StyleSheet, TouchableOpacity, View } from 'react-native';

import { useCaptureHide } from '../../../shared/share/captureHide';
import { useShareModule } from '../../../shared/share/shareContext';
import { typeScale, useTheme } from '../../../shared/theme/theme';
import { DenseText } from '../../../shared/ui/DenseText';
import { useSunMoonViewStore } from '../sunMoonView.store';

/** Layout height (pt): less than the 22 pt title line, so the row keeps its height. */
const SLOT_HEIGHT = 18;
const PILL = { width: 36, height: 24 };
const TARGET = 44;
/** Reach of the target above the pill; less goes below it, where the card follows. */
const REACH_ABOVE = 13;

/**
 * 2D / 3D button in the module's title row: shows the current view, filled in 3D (as on the radar). The pill and its
 * 44 pt target lie out of the flow, around a slot in the title line.
 */
export function SunMoonViewButton() {
  const { colors } = useTheme();
  const view = useSunMoonViewStore((s) => s.view);
  const toggle = useSunMoonViewStore((s) => s.toggle);
  const shareFollows = useShareModule() !== null;
  const hide = useCaptureHide();
  const in3d = view === '3d';
  return (
    <View style={[styles.slot, shareFollows && styles.beforeShare]}>
      <TouchableOpacity
        style={[styles.target, hide]}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={in3d ? 'Switch to 2D' : 'Switch to 3D'}
        accessibilityState={{ selected: in3d }}
        testID="sun-moon-view-toggle"
      >
        <View
          style={[
            styles.pill,
            {
              backgroundColor: in3d ? colors.accent : colors.surface,
              borderColor: in3d ? colors.accent : colors.border,
            },
          ]}
        >
          <DenseText style={[styles.text, { color: in3d ? colors['on-accent'] : colors['text-1'] }]}>
            {in3d ? '3D' : '2D'}
          </DenseText>
        </View>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { alignSelf: 'center', width: PILL.width, height: SLOT_HEIGHT },
  // 14 pt to the share icon, whose own target covers 13 of them; this one keeps to its left.
  beforeShare: { marginRight: 2 },
  target: {
    position: 'absolute',
    top: (SLOT_HEIGHT - PILL.height) / 2 - REACH_ABOVE,
    right: -1,
    width: TARGET,
    height: TARGET,
    paddingTop: REACH_ABOVE,
    paddingRight: 1,
    alignItems: 'flex-end',
  },
  pill: { ...PILL, borderRadius: 7, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: typeScale.label[0], lineHeight: typeScale.label[1], fontWeight: '700' },
});

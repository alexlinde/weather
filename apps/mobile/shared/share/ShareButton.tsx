import { StyleSheet, TouchableOpacity, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '../ui/Icon';
import { useCaptureHide } from './captureHide';
import { useShareStore } from './share.store';
import { useShareModule } from './shareContext';

/** Layout size (pt): fits a headline or an observation line without making it taller. */
export const SHARE_ICON_SIZE = 18;
/** Grows the touch target to 44 pt, outside the layout. */
const SLOP = (44 - SHARE_ICON_SIZE) / 2;

/** Share icon of the enclosing `ShareableModule`; renders nothing outside one (so never on web). */
export function ShareButton({
  style,
  slopTop = SLOP,
}: {
  style?: StyleProp<ViewStyle>;
  /** Reach of the touch target above the icon; the rest of the 44 pt goes below it. */
  slopTop?: number;
}) {
  const shareModule = useShareModule();
  const busy = useShareStore((s) => s.active !== null);
  const hide = useCaptureHide();
  if (!shareModule) return null;
  const slop = { top: slopTop, bottom: 2 * SLOP - slopTop, left: SLOP, right: SLOP };
  return (
    <TouchableOpacity
      style={[styles.button, style, busy && styles.busy, hide]}
      onPress={shareModule.share}
      disabled={busy}
      hitSlop={slop}
      accessibilityRole="button"
      accessibilityLabel={`Share ${shareModule.title}`}
      accessibilityState={{ disabled: busy, busy }}
      testID="share-button"
    >
      <Icon name="export-variant" size={SHARE_ICON_SIZE} role="text-2" />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: { width: SHARE_ICON_SIZE, height: SHARE_ICON_SIZE },
  busy: { opacity: 0.4 },
});

import type { StyleProp, ViewStyle } from 'react-native';

import { useShareModule } from './shareContext';

/** Not `opacity`: TouchableOpacity fades a changed opacity over 250 ms, so the control would still be in the picture. */
const HIDDEN: StyleProp<ViewStyle> = { transform: [{ scale: 0 }] };

/** Style that leaves a control (share button, map buttons) out of the shared image: gone, its space kept, while the live view is read. */
export function useCaptureHide(): StyleProp<ViewStyle> {
  return useShareModule()?.capturing ? HIDDEN : undefined;
}

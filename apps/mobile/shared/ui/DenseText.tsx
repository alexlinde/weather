import { Text, type TextProps } from 'react-native';

import { DENSE_MAX_FONT_SCALE } from '../theme/fontScale';

/**
 * `Text` for dense, fixed-axis surfaces: follows the system text size up to
 * `DENSE_MAX_FONT_SCALE`, then stops (nested `Text` inherits the cap). Size the
 * columns around it with `useDenseFontScale()`. Reading surfaces use plain `Text`.
 */
export function DenseText(props: TextProps) {
  return <Text maxFontSizeMultiplier={DENSE_MAX_FONT_SCALE} {...props} />;
}

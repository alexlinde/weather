import { SymbolView } from 'expo-symbols';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useTheme } from '../theme/theme';
import type { IconProps } from './Icon';
import { SF_SYMBOLS } from './sfSymbols';

export type { IconName } from './Icon';

/**
 * iOS icon: an SF Symbol (monochrome, theme-tinted) per `SF_SYMBOLS`; a name
 * without a mapping falls back to its Material glyph. Same props as `Icon.tsx`.
 */
export function Icon({ name, size = 20, role = 'text-2', color, testID }: IconProps) {
  const { colors } = useTheme();
  const tint = color ?? colors[role];
  const symbol = SF_SYMBOLS[name];
  const fallback = (
    <MaterialCommunityIcons
      name={name}
      size={size}
      color={tint}
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
  if (!symbol) return fallback;
  return (
    <SymbolView
      name={symbol}
      type="monochrome"
      tintColor={tint}
      size={size}
      style={{ width: size, height: size }}
      resizeMode="scaleAspectFit"
      fallback={fallback}
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

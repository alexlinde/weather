import type { ComponentProps } from 'react';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useTheme, type ColorRole } from '../theme/theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export interface IconProps {
  name: IconName;
  size?: number;
  /** Theme role for the tint (default `text-2`). */
  role?: ColorRole;
  /** Explicit color; overrides `role` (e.g. data colors such as UV bands). */
  color?: string;
  testID?: string;
}

/**
 * The app's single icon component (web: MaterialCommunityIcons; iOS renders SF
 * Symbols via `Icon.native.tsx`), tinted from the theme. Decorative by default: give the surrounding
 * control the accessibilityLabel.
 */
export function Icon({ name, size = 20, role = 'text-2', color, testID }: IconProps) {
  const { colors } = useTheme();
  return (
    <MaterialCommunityIcons
      name={name}
      size={size}
      color={color ?? colors[role]}
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

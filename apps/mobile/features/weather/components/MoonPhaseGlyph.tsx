import Svg, { Circle, Path } from 'react-native-svg';

import { useTheme } from '../../../shared/theme/theme';
import { INK, MOON, moonOutline } from '../skyColors';
import type { MoonIconName } from '../weather.utils';

const R = 6.2;

/** Lit part of a waxing moon (right half; mirrored when waning) around 0,0. The inner edge bows right for a crescent, left for a gibbous. */
function litPath(name: MoonIconName): string | null {
  const half = `M 0 ${-R} A ${R} ${R} 0 0 1 0 ${R}`;
  if (name.endsWith('crescent')) return `${half} A ${R / 2} ${R} 0 0 0 0 ${-R} Z`;
  if (name.endsWith('gibbous')) return `${half} A ${R / 2} ${R} 0 0 1 0 ${-R} Z`;
  return name.endsWith('quarter') ? `${half} Z` : null;
}

/**
 * The moon phase, drawn in the module's own colors: the lit part pale, the rest navy. Icon sets tint one shape, so a full
 * moon came out as a dark disc in light mode (web) or an empty circle in dark mode (iOS).
 */
export function MoonPhaseGlyph({ name, size = 14, testID }: { name: MoonIconName; size?: number; testID?: string }) {
  const { scheme } = useTheme();
  const lit = litPath(name);
  const waning = name === 'moon-last-quarter' || name.startsWith('moon-waning');
  return (
    <Svg
      width={size}
      height={size}
      viewBox="-7 -7 14 14"
      accessibilityElementsHidden
      importantForAccessibility="no"
      testID={testID}
    >
      <Circle r={R} fill={name === 'moon-full' ? MOON : INK} testID="moon-phase-disc" />
      {lit ? <Path d={lit} fill={MOON} transform={waning ? 'scale(-1, 1)' : undefined} testID="moon-phase-lit" /> : null}
      <Circle r={R} fill="none" stroke={moonOutline(scheme)} strokeWidth={1.2} />
    </Svg>
  );
}

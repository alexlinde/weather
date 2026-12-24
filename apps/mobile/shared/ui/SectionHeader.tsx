import type { ReactNode } from 'react';
import { View } from 'react-native';
import { ShareButton } from '../share/ShareButton';
import { useShareModule } from '../share/shareContext';
import { DenseText } from './DenseText';

/**
 * Sentence-case section title (Headline) with an optional right-hand slot. Inside a `ShareableModule` the share button
 * follows it at the far right, centered on the line (18 pt, so the 22 pt line keeps its height).
 */
export function SectionHeader({
  title,
  right,
  dense = false,
  testID,
}: {
  title: string;
  right?: ReactNode;
  /** 4 pt under the title instead of 8 (the radar map, above the fold). */
  dense?: boolean;
  testID?: string;
}) {
  const shareable = useShareModule() !== null;
  return (
    <View className={`${dense ? 'mb-1' : 'mb-2'} flex-row items-baseline px-4`} testID={testID}>
      <DenseText className="text-headline font-semibold text-text-1" accessibilityRole="header">
        {title}
      </DenseText>
      <View className="flex-1" />
      {right}
      {shareable ? <ShareButton style={{ alignSelf: 'center', marginLeft: 12 }} /> : null}
    </View>
  );
}

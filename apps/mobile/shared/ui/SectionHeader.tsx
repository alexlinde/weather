import type { ReactNode } from 'react';
import { View } from 'react-native';
import { DenseText } from './DenseText';

/** Sentence-case section title (Headline) with an optional right-hand slot. */
export function SectionHeader({ title, right, testID }: { title: string; right?: ReactNode; testID?: string }) {
  return (
    <View className="mb-2 flex-row items-baseline justify-between px-4" testID={testID}>
      <DenseText className="text-headline font-semibold text-text-1" accessibilityRole="header">
        {title}
      </DenseText>
      {right}
    </View>
  );
}

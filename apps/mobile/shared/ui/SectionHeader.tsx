import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

/** Sentence-case section title (Headline) with an optional right-hand slot. */
export function SectionHeader({ title, right, testID }: { title: string; right?: ReactNode; testID?: string }) {
  return (
    <View className="mb-2 flex-row items-baseline justify-between px-4" testID={testID}>
      <Text className="text-headline font-semibold text-text-1" accessibilityRole="header">
        {title}
      </Text>
      {right}
    </View>
  );
}

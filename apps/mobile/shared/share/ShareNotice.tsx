import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useShareModule } from './shareContext';

/** Says for a moment that the enclosing module's image could not be made. The parent places it. */
export function ShareNotice({ style }: { style?: StyleProp<ViewStyle> }) {
  if (!useShareModule()?.failed) return null;
  return (
    <View
      className="absolute rounded-full border border-border bg-surface-2 px-3 py-1"
      style={style}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      testID="share-notice"
    >
      <Text className="text-label text-text-1" maxFontSizeMultiplier={1.2}>
        Couldn’t create the image
      </Text>
    </View>
  );
}

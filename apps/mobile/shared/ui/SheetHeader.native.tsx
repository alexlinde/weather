import { Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { closeModal } from '../lib/closeModal';
import { useTheme } from '../theme/theme';

interface Props {
  title: string;
  subtitle?: string;
  subtitleTestID?: string;
  doneTestID: string;
  /** Spoken label for Done, when "Done" alone is unclear. */
  doneLabel?: string;
}

/** Configures the native navigation bar of the enclosing sheet: centered title (+ optional subtitle), Done on the right. */
export function SheetHeader({ title, subtitle, subtitleTestID, doneTestID, doneLabel }: Props) {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <Stack.Screen
      options={{
        headerShown: true,
        title,
        headerTitle:
          subtitle === undefined
            ? undefined
            : () => (
                <View style={{ alignItems: 'center', maxWidth: 220 }}>
                  <Text style={{ fontSize: 17, fontWeight: '600', color: colors['text-1'] }} numberOfLines={1} accessibilityRole="header">
                    {title}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors['text-2'] }} numberOfLines={1} testID={subtitleTestID}>
                    {subtitle}
                  </Text>
                </View>
              ),
        // A system bar button item (not a custom view): iOS sizes its glass capsule with
        // standard padding; a React view in headerRight gets a capsule hugging its bounds.
        // Native items take no testID; `identifier` carries it (tests render it, see
        // shared/test/mockStackScreen.tsx).
        unstable_headerRightItems: () => [
          {
            type: 'button',
            label: 'Done',
            variant: 'plain',
            tintColor: colors.accent,
            onPress: () => closeModal(router),
            accessibilityLabel: doneLabel,
            identifier: doneTestID,
          },
        ],
      }}
    />
  );
}

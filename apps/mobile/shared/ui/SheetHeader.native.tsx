import { Text, TouchableOpacity, View } from 'react-native';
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
        headerRight: () => (
          <TouchableOpacity
            onPress={() => closeModal(router)}
            accessibilityRole="button"
            accessibilityLabel={doneLabel}
            testID={doneTestID}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors.accent }}>Done</Text>
          </TouchableOpacity>
        ),
      }}
    />
  );
}

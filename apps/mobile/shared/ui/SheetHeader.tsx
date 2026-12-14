import { Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { closeModal, SHEET_ACTION } from '../lib/closeModal';

interface Props {
  title: string;
  subtitle?: string;
  subtitleTestID?: string;
  doneTestID: string;
  /** Spoken label for Done, when "Done" alone is unclear. */
  doneLabel?: string;
}

/** Sheet title row with a Done button (web; iOS uses the native navigation bar, see SheetHeader.native.tsx). */
export function SheetHeader({ title, subtitle, subtitleTestID, doneTestID, doneLabel }: Props) {
  const router = useRouter();
  return (
    <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
      <View className="flex-1">
        <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
          {title}
        </Text>
        {subtitle !== undefined && (
          <Text className="text-label text-text-2" numberOfLines={1} testID={subtitleTestID}>
            {subtitle}
          </Text>
        )}
      </View>
      <TouchableOpacity
        onPress={() => closeModal(router)}
        className={SHEET_ACTION}
        accessibilityRole="button"
        accessibilityLabel={doneLabel}
        testID={doneTestID}
      >
        <Text className="text-body font-semibold text-accent">Done</Text>
      </TouchableOpacity>
    </View>
  );
}

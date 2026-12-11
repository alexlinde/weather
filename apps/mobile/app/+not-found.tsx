import { Link, Stack } from 'expo-router';
import { Text, View } from 'react-native';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <View className="flex-1 items-center justify-center bg-bg p-5" testID="not-found">
        <Text className="text-title font-semibold text-text-1">This screen doesn't exist.</Text>
        <Link href="/" className="mt-4 py-3">
          <Text className="text-body text-accent">Go to the dashboard</Text>
        </Link>
      </View>
    </>
  );
}

// First: Sentry.init before anything else runs (no-op without EXPO_PUBLIC_SENTRY_DSN).
import '../shared/lib/sentry';
import * as Sentry from '@sentry/react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useFonts } from 'expo-font';
import { ErrorBoundary as ExpoRouterErrorBoundary, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { UpdateGate } from '../features/updates/UpdateGate';
import { usePushNotifications } from '../features/push/usePushNotifications';
import { useCurrentLocation } from '../features/locations/useCurrentLocation';
import { useApplyAppearance } from '../shared/theme/appearance';
import { useAppearanceStore } from '../shared/theme/appearance.store';
import { useTheme } from '../shared/theme/theme';
import '../global.css';

SplashScreen.preventAutoHideAsync();

/** Render errors anywhere below the root: Expo Router's fallback (Retry), reported to Sentry. */
export const ErrorBoundary = Sentry.wrapExpoRouterErrorBoundary(ExpoRouterErrorBoundary);

function RootLayout() {
  const [loaded, error] = useFonts({
    // Preload the icon font so glyphs don't pop in after first paint.
    ...MaterialCommunityIcons.font,
  });
  // Keep the splash up until the saved Appearance is applied (no flash of the
  // OS scheme when the user picked an override).
  const appearanceHydrated = useAppearanceStore((s) => s.hasHydrated);
  useApplyAppearance();
  const { scheme, colors } = useTheme();

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  // Locations / Settings / Weather station / Help / Alert: native iOS navigation bar (SheetHeader.native.tsx fills in title + Done).
  const sheetOptions = {
    presentation: 'modal' as const,
    headerShown: Platform.OS === 'ios',
    headerStyle: { backgroundColor: colors.bg },
    headerTintColor: colors.accent,
    headerTitleStyle: { color: colors['text-1'] },
    headerShadowVisible: false,
  };

  const ready = loaded && appearanceHydrated;
  useEffect(() => {
    if (ready) {
      SplashScreen.hideAsync();
    }
  }, [ready]);

  if (!loaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <UpdateGate>
      <PushNotifications />
      <CurrentLocationTracker />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen
          name="locations"
          options={{ ...sheetOptions, title: 'Locations' }}
        />
        <Stack.Screen
          name="settings"
          options={{ ...sheetOptions, title: 'Settings' }}
        />
        <Stack.Screen
          name="station"
          options={{ ...sheetOptions, title: 'Weather station' }}
        />
        <Stack.Screen
          name="radar"
          options={{
            presentation: 'fullScreenModal',
            animation: 'slide_from_bottom',
            headerShown: false,
            title: 'Radar',
            // One-finger pans the map: no swipe-to-dismiss.
            gestureEnabled: false,
          }}
        />
        <Stack.Screen name="help" options={{ ...sheetOptions, title: 'Help' }} />
        <Stack.Screen name="radar-help" options={{ headerShown: false }} />
        <Stack.Screen name="alert" options={{ ...sheetOptions, title: 'Alert' }} />
        <Stack.Screen
          name="welcome"
          options={({ route }) =>
            (route.params as { mode?: string } | undefined)?.mode === 'edit'
              ? { ...sheetOptions, title: 'Home location' }
              : {
                  // First run: full screen, no swipe-dismiss (Skip or pick a place).
                  presentation: 'fullScreenModal',
                  headerShown: false,
                  gestureEnabled: false,
                  title: 'Set your home',
                }
          }
        />
      </Stack>
      </UpdateGate>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayout);

/** Keeps the built-in current location's coordinates fresh (waits for the locations store to hydrate). */
function CurrentLocationTracker() {
  useCurrentLocation();
  return null;
}

/** Push sync + notification tap routing (native; a no-op on web). */
function PushNotifications() {
  usePushNotifications();
  return null;
}

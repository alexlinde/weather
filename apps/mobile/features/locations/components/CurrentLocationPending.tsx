import { ActivityIndicator, Linking, Platform, Text, TouchableOpacity, View } from 'react-native';
import { useCurrentLocationStore } from '../currentLocation.store';
import { refreshCurrentLocation } from '../currentLocation';
import { Icon } from '../../../shared/ui/Icon';
import { useTheme } from '../../../shared/theme/theme';

/** What the dashboard shows for the current location before it has a fix. */
export type CurrentLocationPhase = 'locating' | 'allow' | 'denied' | 'failed';

export function currentLocationPhase(s: {
  permission: string;
  checked: boolean;
  locating: boolean;
  error: string | null;
}): CurrentLocationPhase {
  if (s.permission === 'denied') return 'denied';
  if (!s.checked || s.locating) return 'locating';
  if (s.permission === 'granted') return s.error ? 'failed' : 'locating';
  return 'allow'; // undetermined, or unknown (a browser without the Permissions API)
}

function ActionButton({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  return (
    <TouchableOpacity onPress={onPress} className="mt-3 rounded-lg bg-accent px-4 py-3" accessibilityRole="button" testID={testID}>
      <Text className="text-body font-semibold text-on-accent">{label}</Text>
    </TouchableOpacity>
  );
}

/**
 * Dashboard body for the selected current location without coordinates: finding
 * the location, a button to allow access (requests permission), or "access is
 * off" with Open Settings (native). Not an error state.
 */
export function CurrentLocationPending({ testID }: { testID?: string }) {
  const { colors } = useTheme();
  const phase = useCurrentLocationStore(currentLocationPhase);
  const error = useCurrentLocationStore((s) => s.error);
  const ask = () => void refreshCurrentLocation({ prompt: true });

  return (
    <View className="flex-1 items-center justify-center px-8 pb-16" testID={testID}>
      {phase === 'locating' ? (
        <>
          <ActivityIndicator size="large" color={colors['text-2']} />
          <Text className="mt-4 text-body text-text-2" testID="current-location-locating">
            Finding your location…
          </Text>
        </>
      ) : (
        <>
          <Icon name="crosshairs-gps" size={32} role="text-3" />
          {phase === 'allow' && (
            <>
              <Text className="mt-3 text-center text-body text-text-1" testID="current-location-allow-text">
                Allow location access to see the weather where you are.
              </Text>
              <ActionButton label="Allow location access" onPress={ask} testID="current-location-allow" />
            </>
          )}
          {phase === 'denied' && (
            <>
              <Text className="mt-3 text-center text-headline font-semibold text-text-1" testID="current-location-denied">
                Location access is off
              </Text>
              <Text className="mt-1 text-center text-body text-text-2">
                {Platform.OS === 'web'
                  ? 'Allow location for this site in your browser, then try again.'
                  : 'Turn on location for Wx in Settings to see the weather where you are.'}
              </Text>
              {Platform.OS === 'web' ? (
                <ActionButton label="Try again" onPress={ask} testID="current-location-retry" />
              ) : (
                <ActionButton
                  label="Open Settings"
                  onPress={() => void Linking.openSettings()}
                  testID="current-location-settings"
                />
              )}
            </>
          )}
          {phase === 'failed' && (
            <>
              <Text className="mt-3 text-center text-body text-text-1" testID="current-location-failed">
                {error ?? 'Could not find your location'}
              </Text>
              <ActionButton label="Try again" onPress={ask} testID="current-location-retry" />
            </>
          )}
        </>
      )}
    </View>
  );
}

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { LocationResult } from '@weather-cloud/shared';
import { HOME_ID, useLocationsStore } from '../../locations/locations.store';
import { reverseGeocode } from '../../locations/locations.api';
import { formatCoords, placeText } from '../../locations/locations.utils';
import { getDeviceFix } from '../../locations/currentLocation';
import { useWeatherStore } from '../../weather/weather.store';
import { getNearbyStations } from '../../stations/stations.api';
import {
  LocationSearchInput,
  LocationSearchResults,
  useLocationSearch,
} from '../../locations/components/LocationSearch';
import { Icon } from '../../../shared/ui/Icon';
import { SheetHeader } from '../../../shared/ui/SheetHeader';
import { closeModal, SHEET_ACTION, SHEET_EDGES } from '../../../shared/lib/closeModal';
import { useTheme } from '../../../shared/theme/theme';
import type { Units } from '../../weather/weather.utils';

export interface HomePlace {
  lat: number;
  lon: number;
  context: string | null;
}

/** Home's station for a place: the nearest reporting one, else automatic (null). */
export async function homeStationFor(lat: number, lon: number, units: Units): Promise<string | null> {
  const stations = await getNearbyStations(lat, lon, units);
  return stations.find((s) => s.reporting)?.stationId ?? null;
}

/** Place text for a device fix: the reverse-geocoded place, else the coordinates. */
async function fixPlaceText(lat: number, lon: number): Promise<string> {
  try {
    const r = await reverseGeocode(lat, lon);
    return r ? placeText(r) : formatCoords(lat, lon);
  } catch {
    return formatCoords(lat, lon);
  }
}

type Busy = null | 'locating' | 'saving';

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * Home setup (`/welcome`). First run (opened by the dashboard, full screen, Skip):
 * `/welcome`; from Settings → Home location: `/welcome?mode=edit` (a sheet with Done).
 * "Use current location" (asks for location permission) or an address search; the
 * place becomes home with the nearest reporting station pinned (automatic when none
 * reports), home is selected and refetched, and the screen closes.
 */
export function HomeSetupScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ mode?: string }>();
  const firstRun = params.mode !== 'edit';
  const setHome = useLocationsStore((s) => s.setHome);
  const completeOnboarding = useLocationsStore((s) => s.completeOnboarding);
  const search = useLocationSearch();
  const [busy, setBusy] = useState<Busy>(null);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<{ message: string; retry: () => void } | null>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const save = async (place: HomePlace) => {
    setBusy('saving');
    setError(null);
    try {
      const units = useWeatherStore.getState().units;
      const stationId = await homeStationFor(place.lat, place.lon, units);
      if (!mounted.current) return;
      if (!setHome({ ...place, stationId })) throw new Error('Could not set home');
      const home = useLocationsStore.getState().locations.find((l) => l.id === HOME_ID);
      if (home) void useWeatherStore.getState().fetchLocation(home, { force: true });
      closeModal(router);
    } catch (err) {
      if (!mounted.current) return;
      setBusy(null);
      setError({ message: errorText(err, 'Could not find weather stations'), retry: () => void save(place) });
    }
  };

  const locate = async () => {
    setBusy('locating');
    setError(null);
    setDenied(false);
    const r = await getDeviceFix();
    if (!mounted.current) return;
    if (r.status === 'denied') {
      setBusy(null);
      setDenied(true);
      return;
    }
    if (r.status === 'error') {
      setBusy(null);
      setError({ message: r.message, retry: () => void locate() });
      return;
    }
    const context = await fixPlaceText(r.fix.lat, r.fix.lon);
    if (!mounted.current) return;
    await save({ lat: r.fix.lat, lon: r.fix.lon, context });
  };

  const onPick = (r: LocationResult) => void save({ lat: r.lat, lon: r.lon, context: placeText(r) });

  const skip = () => {
    completeOnboarding();
    closeModal(router);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={firstRun ? undefined : SHEET_EDGES} testID="home-setup-screen">
      {firstRun ? (
        <View className="flex-row items-center justify-between px-4 pt-2">
          <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
            Set your home
          </Text>
          <TouchableOpacity onPress={skip} className={SHEET_ACTION} accessibilityRole="button" disabled={busy !== null} testID="welcome-skip">
            <Text className="text-body text-accent">Skip</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <SheetHeader title="Home location" doneTestID="welcome-done" />
      )}
      <Text className="px-4 pt-1 pb-3 text-body text-text-2">
        Wx opens on your home&apos;s weather, from the nearest weather station that is reporting.
      </Text>

      <View className="px-4 pb-3">
        <TouchableOpacity
          onPress={() => void locate()}
          disabled={busy !== null}
          className="min-h-[44px] flex-row items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3"
          accessibilityRole="button"
          testID="welcome-use-location"
        >
          <Icon name="crosshairs-gps" size={18} role="on-accent" />
          <Text className="text-body font-semibold text-on-accent">Use current location</Text>
        </TouchableOpacity>
        {denied && (
          <View className="mt-2" testID="welcome-location-denied">
            <Text className="text-label text-text-2">
              {Platform.OS === 'web'
                ? 'Location access is off. Allow it for this site in your browser, or search below.'
                : 'Location access is off. Turn it on for Wx in Settings, or search below.'}
            </Text>
            {Platform.OS !== 'web' && (
              <Text
                className="mt-1 text-label font-semibold text-accent"
                onPress={() => void Linking.openSettings()}
                accessibilityRole="button"
                testID="welcome-open-settings"
              >
                Open Settings
              </Text>
            )}
          </View>
        )}
        {busy !== null && (
          <View className="mt-3 flex-row items-center gap-2" testID="welcome-progress">
            <ActivityIndicator color={colors['text-2']} />
            <Text className="text-label text-text-2">
              {busy === 'locating' ? 'Finding your location…' : 'Finding the nearest weather station…'}
            </Text>
          </View>
        )}
        {error && busy === null && (
          <View className="mt-3" testID="welcome-error">
            <Text className="text-label text-danger">{error.message}</Text>
            <Text
              className="mt-1 text-label font-semibold text-accent"
              onPress={error.retry}
              accessibilityRole="button"
              testID="welcome-retry"
            >
              Retry
            </Text>
          </View>
        )}
      </View>

      <Text className="px-4 pb-2 text-label text-text-3">Or search for your address</Text>
      <LocationSearchInput search={search} />
      {search.active && <LocationSearchResults search={search} onPick={onPick} disabled={busy !== null} />}
    </SafeAreaView>
  );
}

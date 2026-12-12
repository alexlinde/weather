import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { LocationResult } from '@weather-cloud/shared';
import { useLocationsStore, type SavedLocation } from '../locations.store';
import { searchLocations, MIN_SEARCH_QUERY_LENGTH } from '../locations.api';
import { PushSettings } from '../../push/components/PushSettings';
import { useWeatherStore } from '../../weather/weather.store';
import { useAppearanceStore, type AppearanceMode } from '../../../shared/theme/appearance.store';
import { useTheme } from '../../../shared/theme/theme';
import { Segmented } from '../../../shared/ui/Segmented';
import { Icon } from '../../../shared/ui/Icon';
import type { Units } from '../../weather/weather.utils';

export const SEARCH_DEBOUNCE_MS = 300;

/** Leave the modal; opened by deep link (no history) it goes to the dashboard. */
function close(router: ReturnType<typeof useRouter>) {
  if (router.canGoBack?.() === false) router.replace('/');
  else router.back();
}

/** Text-button hit area: >= 44 pt tall. */
const ACTION = 'min-h-[44px] justify-center px-2';

const APPEARANCE_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly { value: AppearanceMode; label: string }[];

const UNIT_OPTIONS = [
  { value: 'e', label: '°F, mph, in' },
  { value: 'm', label: '°C, km/h, mm' },
] as const satisfies readonly { value: Units; label: string }[];

/** Appearance (System / Light / Dark) and units. */
export function DisplaySettings() {
  const router = useRouter();
  const mode = useAppearanceStore((s) => s.mode);
  const setMode = useAppearanceStore((s) => s.setMode);
  const units = useWeatherStore((s) => s.units);
  const toggleUnits = useWeatherStore((s) => s.toggleUnits);
  return (
    <View className="mx-4 mb-3 gap-3 rounded-lg bg-surface p-3" testID="display-settings">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-body text-text-1">Appearance</Text>
        <Segmented options={APPEARANCE_OPTIONS} value={mode} onChange={setMode} label="Appearance" testID="appearance" />
      </View>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-body text-text-1">Units</Text>
        <Segmented
          options={UNIT_OPTIONS}
          value={units}
          onChange={(u) => {
            if (u !== units) toggleUnits();
          }}
          label="Units"
          testID="units"
        />
      </View>
      <TouchableOpacity
        className="min-h-[44px] flex-row items-center justify-between"
        onPress={() => router.push('/radar-help')}
        accessibilityRole="button"
        accessibilityLabel="Help: the radar map and the pressure arrow"
        testID="settings-help"
      >
        <Text className="text-body text-text-1">Help</Text>
        <Icon name="chevron-right" size={20} role="text-3" />
      </TouchableOpacity>
    </View>
  );
}

function SavedLocationRow({ location }: { location: SavedLocation }) {
  const router = useRouter();
  const selectLocation = useLocationsStore((s) => s.selectLocation);
  const removeLocation = useLocationsStore((s) => s.removeLocation);
  const renameLocation = useLocationsStore((s) => s.renameLocation);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(location.name);

  const subtitle = location.isHome
    ? `Your station · ${location.stationId ?? ''}`
    : location.context;

  const save = () => {
    // A rejected rename (empty name) keeps the editor open.
    if (renameLocation(location.id, draft)) setEditing(false);
  };

  if (editing) {
    return (
      <View
        className="flex-row items-center gap-3 border-b border-border px-4 py-2"
        testID={`saved-location-${location.id}`}
      >
        <TextInput
          value={draft}
          onChangeText={setDraft}
          autoFocus
          onSubmitEditing={save}
          className="flex-1 rounded-md border border-border bg-surface px-2 py-2 text-body text-text-1"
          testID={`rename-input-${location.id}`}
        />
        <TouchableOpacity onPress={save} className={ACTION} testID={`rename-save-${location.id}`}>
          <Text className="text-body font-medium text-accent">Save</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            setDraft(location.name);
            setEditing(false);
          }}
          className={ACTION}
          testID={`rename-cancel-${location.id}`}
        >
          <Text className="text-body text-text-2">Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View className="flex-row items-center gap-1 border-b border-border px-4">
      <TouchableOpacity
        className="min-h-[52px] flex-1 justify-center py-2"
        accessibilityRole="button"
        onPress={() => {
          selectLocation(location.id);
          close(router);
        }}
        testID={`saved-location-${location.id}`}
      >
        <Text className="text-body font-medium text-text-1">{location.name}</Text>
        {!!subtitle && <Text className="text-label text-text-2">{subtitle}</Text>}
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => {
          setDraft(location.name);
          setEditing(true);
        }}
        className={ACTION}
        accessibilityLabel={`Rename ${location.name}`}
        testID={`rename-location-${location.id}`}
      >
        <Text className="text-label font-medium text-accent">Rename</Text>
      </TouchableOpacity>
      {!location.isHome && (
        <TouchableOpacity
          onPress={() => removeLocation(location.id)}
          className={ACTION}
          accessibilityLabel={`Delete ${location.name}`}
          testID={`delete-location-${location.id}`}
        >
          <Text className="text-label font-medium text-danger">Delete</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export function LocationsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const locations = useLocationsStore((s) => s.locations);
  const addLocation = useLocationsStore((s) => s.addLocation);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LocationResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const latest = useRef(0);

  const trimmed = query.trim();
  const active = trimmed.length >= MIN_SEARCH_QUERY_LENGTH;

  useEffect(() => {
    const seq = ++latest.current;
    setSearchError(null);
    if (!active) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      searchLocations(trimmed)
        .then((r) => {
          if (seq !== latest.current) return;
          setResults(r);
          setSearching(false);
        })
        .catch((e: unknown) => {
          if (seq !== latest.current) return;
          setResults([]);
          setSearchError(e instanceof Error ? e.message : 'Search failed');
          setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed, active]);

  const onPick = (r: LocationResult) => {
    addLocation(r);
    close(router);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" testID="locations-screen">
      <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
        <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
          Locations
        </Text>
        <TouchableOpacity onPress={() => close(router)} className={ACTION} accessibilityRole="button" testID="locations-done">
          <Text className="text-body font-semibold text-accent">Done</Text>
        </TouchableOpacity>
      </View>
      <View className="px-4 pb-3">
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search city, ZIP or address"
          placeholderTextColor={colors['text-3']}
          autoCorrect={false}
          autoCapitalize="none"
          className="rounded-lg border border-border bg-surface px-3 py-2.5 text-body text-text-1"
          testID="location-search-input"
        />
      </View>

      {active ? (
        <View className="flex-1">
          {searching && (
            <ActivityIndicator color={colors.accent} className="mt-4" testID="location-search-loading" />
          )}
          {!searching && searchError && (
            <Text className="mt-2 px-4 text-body text-danger" testID="location-search-error">
              {searchError}
            </Text>
          )}
          {!searching && !searchError && results.length === 0 && (
            <Text className="mt-2 px-4 text-body text-text-2" testID="location-search-empty">
              No results
            </Text>
          )}
          {!searching && (
            <FlatList
              data={results}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(r, i) => r.placeId ?? `${r.lat},${r.lon},${i}`}
              renderItem={({ item, index }) => (
                <TouchableOpacity
                  className="min-h-[52px] justify-center border-b border-border px-4 py-2"
                  accessibilityRole="button"
                  onPress={() => onPick(item)}
                  testID={`location-result-${index}`}
                >
                  <Text className="text-body font-medium text-text-1">{item.name}</Text>
                  {!!item.context && (
                    <Text className="text-label text-text-2">{item.context}</Text>
                  )}
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      ) : (
        <FlatList
          data={locations}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(l) => l.id}
          renderItem={({ item }) => <SavedLocationRow location={item} />}
          ListHeaderComponent={
            <>
              <DisplaySettings />
              <PushSettings />
              <Text className="px-4 pb-1 pt-3 text-label font-medium text-text-2">Saved locations</Text>
            </>
          }
          testID="saved-locations-list"
        />
      )}
    </SafeAreaView>
  );
}

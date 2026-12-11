import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { LocationResult } from '@weather-cloud/shared';
import { useLocationsStore, type SavedLocation } from '../locations.store';
import { searchLocations, MIN_SEARCH_QUERY_LENGTH } from '../locations.api';
import { PushSettings } from '../../push/components/PushSettings';

export const SEARCH_DEBOUNCE_MS = 300;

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
        className="flex-row items-center border-b border-border px-4 py-3 gap-3"
        testID={`saved-location-${location.id}`}
      >
        <TextInput
          value={draft}
          onChangeText={setDraft}
          autoFocus
          onSubmitEditing={save}
          className="flex-1 text-text-primary font-mono text-base border border-border rounded px-2 py-1"
          testID={`rename-input-${location.id}`}
        />
        <TouchableOpacity onPress={save} testID={`rename-save-${location.id}`}>
          <Text className="text-accent font-mono text-sm">Save</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            setDraft(location.name);
            setEditing(false);
          }}
          testID={`rename-cancel-${location.id}`}
        >
          <Text className="text-text-secondary font-mono text-sm">Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View className="flex-row items-center border-b border-border px-4 py-3 gap-3">
      <TouchableOpacity
        className="flex-1"
        onPress={() => {
          selectLocation(location.id);
          router.back();
        }}
        testID={`saved-location-${location.id}`}
      >
        <Text className="text-text-primary font-mono text-base">{location.name}</Text>
        {!!subtitle && <Text className="text-text-secondary font-mono text-xs">{subtitle}</Text>}
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => {
          setDraft(location.name);
          setEditing(true);
        }}
        testID={`rename-location-${location.id}`}
      >
        <Text className="text-accent font-mono text-sm">Rename</Text>
      </TouchableOpacity>
      {!location.isHome && (
        <TouchableOpacity
          onPress={() => removeLocation(location.id)}
          testID={`delete-location-${location.id}`}
        >
          <Text className="text-red-400 font-mono text-sm">Delete</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export function LocationsScreen() {
  const router = useRouter();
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
    router.back();
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" testID="locations-screen">
      <View className="flex-row items-center justify-between px-4 pt-4 pb-2">
        <Text className="text-text-primary font-mono text-lg font-bold">Locations</Text>
        <TouchableOpacity onPress={() => router.back()} testID="locations-done">
          <Text className="text-accent font-mono text-base">Done</Text>
        </TouchableOpacity>
      </View>
      <View className="px-4 pb-3">
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search city, ZIP or address"
          placeholderTextColor="#444444"
          autoCorrect={false}
          autoCapitalize="none"
          className="text-text-primary font-mono text-base bg-surface border border-border rounded px-3 py-2"
          testID="location-search-input"
        />
      </View>

      {active ? (
        <View className="flex-1">
          {searching && (
            <ActivityIndicator color="#f5c842" className="mt-4" testID="location-search-loading" />
          )}
          {!searching && searchError && (
            <Text className="text-red-400 font-mono text-sm px-4 mt-2" testID="location-search-error">
              {searchError}
            </Text>
          )}
          {!searching && !searchError && results.length === 0 && (
            <Text className="text-text-secondary font-mono text-sm px-4 mt-2" testID="location-search-empty">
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
                  className="border-b border-border px-4 py-3"
                  onPress={() => onPick(item)}
                  testID={`location-result-${index}`}
                >
                  <Text className="text-text-primary font-mono text-base">{item.name}</Text>
                  {!!item.context && (
                    <Text className="text-text-secondary font-mono text-xs">{item.context}</Text>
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
          ListHeaderComponent={<PushSettings />}
          testID="saved-locations-list"
        />
      )}
    </SafeAreaView>
  );
}

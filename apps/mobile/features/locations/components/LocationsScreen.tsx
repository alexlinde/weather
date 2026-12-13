import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { LocationResult } from '@weather-cloud/shared';
import { useLocationsStore, type SavedLocation } from '../locations.store';
import { searchLocations, MIN_SEARCH_QUERY_LENGTH } from '../locations.api';
import { useTheme } from '../../../shared/theme/theme';
import { Icon } from '../../../shared/ui/Icon';
import { closeModal, SHEET_ACTION as ACTION } from '../../../shared/lib/closeModal';

export const SEARCH_DEBOUNCE_MS = 300;

function SavedLocationRow({ location }: { location: SavedLocation }) {
  const router = useRouter();
  const selectLocation = useLocationsStore((s) => s.selectLocation);
  const removeLocation = useLocationsStore((s) => s.removeLocation);
  const renameLocation = useLocationsStore((s) => s.renameLocation);
  const selected = useLocationsStore((s) => s.selectedId === location.id);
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
          closeModal(router);
        }}
        accessibilityState={{ selected }}
        testID={`saved-location-${location.id}`}
      >
        <View className="flex-row items-center gap-2">
          <Text className="shrink text-body font-medium text-text-1">{location.name}</Text>
          {selected && (
            <View testID={`selected-check-${location.id}`}>
              <Icon name="check" size={20} role="accent" />
            </View>
          )}
        </View>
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
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LocationResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const latest = useRef(0);

  const trimmed = query.trim();
  const active = adding && trimmed.length >= MIN_SEARCH_QUERY_LENGTH;

  const cancelAdd = () => {
    setAdding(false);
    setQuery('');
  };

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
    closeModal(router);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" testID="locations-screen">
      <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
        <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
          Locations
        </Text>
        <TouchableOpacity onPress={() => closeModal(router)} className={ACTION} accessibilityRole="button" testID="locations-done">
          <Text className="text-body font-semibold text-accent">Done</Text>
        </TouchableOpacity>
      </View>
      {adding && (
        <View className="flex-row items-center gap-1 px-4 pb-3">
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="City, ZIP or address"
            placeholderTextColor={colors['text-3']}
            autoCorrect={false}
            autoCapitalize="none"
            autoFocus
            className="flex-1 rounded-lg border border-border bg-surface px-3 py-2.5 text-body text-text-1"
            testID="location-search-input"
          />
          <TouchableOpacity onPress={cancelAdd} className={ACTION} accessibilityRole="button" testID="add-location-cancel">
            <Text className="text-body text-accent">Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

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
      ) : adding ? null : (
        <FlatList
          data={locations}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(l) => l.id}
          renderItem={({ item }) => <SavedLocationRow location={item} />}
          ListFooterComponent={
            <TouchableOpacity
              className="min-h-[52px] flex-row items-center gap-2 px-4"
              accessibilityRole="button"
              onPress={() => setAdding(true)}
              testID="add-location"
            >
              <Icon name="plus" size={20} role="accent" />
              <Text className="text-body font-medium text-accent">Add location</Text>
            </TouchableOpacity>
          }
          testID="saved-locations-list"
        />
      )}
    </SafeAreaView>
  );
}

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { LocationResult } from '@weather-cloud/shared';
import { useLocationsStore } from '../locations.store';
import { searchLocations, MIN_SEARCH_QUERY_LENGTH } from '../locations.api';
import { useTheme } from '../../../shared/theme/theme';
import { closeModal, SHEET_ACTION as ACTION, SHEET_EDGES } from '../../../shared/lib/closeModal';
import { SheetHeader } from '../../../shared/ui/SheetHeader';
import { SavedLocationsList } from './SavedLocationsList';

export const SEARCH_DEBOUNCE_MS = 300;

export function LocationsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const locations = useLocationsStore((s) => s.locations);
  const selectedId = useLocationsStore((s) => s.selectedId);
  const addLocation = useLocationsStore((s) => s.addLocation);
  const selectLocation = useLocationsStore((s) => s.selectLocation);
  const removeLocation = useLocationsStore((s) => s.removeLocation);
  const renameLocation = useLocationsStore((s) => s.renameLocation);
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
    <SafeAreaView className="flex-1 bg-bg" edges={SHEET_EDGES} testID="locations-screen">
      <SheetHeader title="Locations" doneTestID="locations-done" />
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
        <SavedLocationsList
          locations={locations}
          selectedId={selectedId}
          onSelect={(id) => {
            selectLocation(id);
            closeModal(router);
          }}
          onDelete={removeLocation}
          onRename={renameLocation}
          onAdd={() => setAdding(true)}
        />
      )}
    </SafeAreaView>
  );
}

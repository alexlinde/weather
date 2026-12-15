import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { LocationResult } from '@weather-cloud/shared';
import { searchLocations, MIN_SEARCH_QUERY_LENGTH } from '../locations.api';
import { useTheme } from '../../../shared/theme/theme';

export const SEARCH_DEBOUNCE_MS = 300;

export interface LocationSearchState {
  query: string;
  setQuery: (q: string) => void;
  /** The query is long enough to search: show results instead of the idle content. */
  active: boolean;
  results: LocationResult[];
  searching: boolean;
  error: string | null;
}

/** Debounced backend location search; only the newest query's answer is applied. */
export function useLocationSearch(enabled = true): LocationSearchState {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LocationResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const trimmed = query.trim();
  const active = enabled && trimmed.length >= MIN_SEARCH_QUERY_LENGTH;

  useEffect(() => {
    const seq = ++latest.current;
    setError(null);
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
          setError(e instanceof Error ? e.message : 'Search failed');
          setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed, active]);

  return { query, setQuery, active, results, searching, error };
}

interface InputProps {
  search: LocationSearchState;
  autoFocus?: boolean;
  /** Shown after the field (e.g. Cancel). */
  trailing?: ReactNode;
}

/** The search field ("City, ZIP or address"). */
export function LocationSearchInput({ search, autoFocus, trailing }: InputProps) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center gap-1 px-4 pb-3">
      <TextInput
        value={search.query}
        onChangeText={search.setQuery}
        placeholder="City, ZIP or address"
        placeholderTextColor={colors['text-3']}
        autoCorrect={false}
        autoCapitalize="none"
        autoFocus={autoFocus}
        className="flex-1 rounded-lg border border-border bg-surface px-3 py-2.5 text-body text-text-1"
        testID="location-search-input"
      />
      {trailing}
    </View>
  );
}

interface ResultsProps {
  search: LocationSearchState;
  onPick: (result: LocationResult) => void;
  /** Disable picking (e.g. while a pick is being resolved). */
  disabled?: boolean;
}

/** Loading / error / empty states and the result rows; render while `search.active`. */
export function LocationSearchResults({ search, onPick, disabled }: ResultsProps) {
  const { colors } = useTheme();
  const { searching, error, results } = search;
  return (
    <View className="flex-1">
      {searching && <ActivityIndicator color={colors.accent} className="mt-4" testID="location-search-loading" />}
      {!searching && error && (
        <Text className="mt-2 px-4 text-body text-danger" testID="location-search-error">
          {error}
        </Text>
      )}
      {!searching && !error && results.length === 0 && (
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
              disabled={disabled}
              onPress={() => onPick(item)}
              testID={`location-result-${index}`}
            >
              <Text className="text-body font-medium text-text-1">{item.name}</Text>
              {!!item.context && <Text className="text-label text-text-2">{item.context}</Text>}
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

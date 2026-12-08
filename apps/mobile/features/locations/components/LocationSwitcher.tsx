import { useEffect } from 'react';
import { ScrollView, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useLocationsStore } from '../locations.store';
import { useWeatherStore, EMPTY_LOCATION_WEATHER } from '../../weather/weather.store';
import type { SavedLocation } from '../locations.store';

interface ChipProps {
  location: SavedLocation;
  selected: boolean;
  onSelect: (id: string) => void;
}

function LocationChip({ location, selected, onSelect }: ChipProps) {
  const weather = useWeatherStore((s) => s.byLocation[location.id]) ?? EMPTY_LOCATION_WEATHER;
  const units = useWeatherStore((s) => s.units);
  // Only show a temp measured in the current units (stale data survives a toggle
  // until the refetch lands).
  const temp = weather.units === units ? weather.current?.temp : undefined;
  const label = typeof temp === 'number' ? `${Math.round(temp)}°` : '—';
  return (
    <TouchableOpacity
      onPress={() => onSelect(location.id)}
      className={`flex-row items-center gap-2 rounded-full border px-3 py-2 mr-2 ${
        selected ? 'border-accent bg-accent' : 'border-border bg-surface'
      }`}
      accessibilityState={{ selected }}
      testID={`location-chip-${location.id}`}
    >
      <Text
        className={`font-mono text-xs ${selected ? 'text-bg font-bold' : 'text-text-secondary'}`}
      >
        {location.name}
      </Text>
      <Text
        className={`font-mono text-xs ${selected ? 'text-bg font-bold' : 'text-text-primary'}`}
        testID={`location-chip-temp-${location.id}`}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

export function LocationSwitcher({ testID }: { testID?: string }) {
  const router = useRouter();
  const locations = useLocationsStore((s) => s.locations);
  const selectedId = useLocationsStore((s) => s.selectedId);
  const hasHydrated = useLocationsStore((s) => s.hasHydrated);
  const selectLocation = useLocationsStore((s) => s.selectLocation);
  const fetchLocation = useWeatherStore((s) => s.fetchLocation);
  const units = useWeatherStore((s) => s.units);
  const weatherHydrated = useWeatherStore((s) => s.hasHydrated);

  // Fill in the other chips' temps (and refill them after a units toggle);
  // the store's freshness window prevents spam.
  useEffect(() => {
    if (!hasHydrated || !weatherHydrated) return;
    for (const loc of locations) {
      if (loc.id !== selectedId) void fetchLocation(loc);
    }
  }, [hasHydrated, weatherHydrated, locations, selectedId, units, fetchLocation]);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="flex-grow-0"
      contentContainerClassName="px-4 pt-3 items-center"
      testID={testID}
    >
      {locations.map((loc) => (
        <LocationChip
          key={loc.id}
          location={loc}
          selected={loc.id === selectedId}
          onSelect={selectLocation}
        />
      ))}
      <TouchableOpacity
        onPress={() => router.push('/locations')}
        className="rounded-full border border-border px-3 py-2"
        testID="location-chip-edit"
      >
        <Text className="text-accent font-mono text-xs">+ Edit</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

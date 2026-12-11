import { useEffect } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '../../../shared/ui/Icon';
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
      className={`mr-2 min-h-[36px] flex-row items-center gap-2 rounded-full border px-3 ${
        selected ? 'border-accent bg-accent' : 'border-border bg-surface'
      }`}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${location.name}${typeof temp === 'number' ? `, ${label}` : ''}`}
      testID={`location-chip-${location.id}`}
    >
      <Text className={`text-label font-medium ${selected ? 'text-on-accent' : 'text-text-1'}`}>
        {location.name}
      </Text>
      <Text
        className={`font-mono text-label ${selected ? 'text-on-accent' : 'text-text-2'}`}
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
    <View className="flex-row items-center pr-2 pt-2">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="flex-1 flex-grow"
        contentContainerClassName="px-4 items-center"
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
          className="min-h-[36px] flex-row items-center gap-1 rounded-full border border-border px-3"
          hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel="Edit locations"
          testID="location-chip-edit"
        >
          <Icon name="pencil" size={14} role="accent" />
          <Text className="text-label font-medium text-accent">Edit</Text>
        </TouchableOpacity>
      </ScrollView>
      <TouchableOpacity
        onPress={() => router.push('/locations')}
        className="h-11 w-11 items-center justify-center"
        accessibilityRole="button"
        accessibilityLabel="Settings"
        testID="settings-button"
      >
        <Icon name="cog-outline" size={22} role="text-2" />
      </TouchableOpacity>
    </View>
  );
}

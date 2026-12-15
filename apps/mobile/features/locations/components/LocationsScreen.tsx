import { useState } from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { LocationResult } from '@weather-cloud/shared';
import { useLocationsStore } from '../locations.store';
import { useCurrentLocationStore } from '../currentLocation.store';
import { closeModal, SHEET_ACTION as ACTION, SHEET_EDGES } from '../../../shared/lib/closeModal';
import { SheetHeader } from '../../../shared/ui/SheetHeader';
import { SavedLocationsList } from './SavedLocationsList';
import { LocationSearchInput, LocationSearchResults, useLocationSearch } from './LocationSearch';

export { SEARCH_DEBOUNCE_MS } from './LocationSearch';

export function LocationsScreen() {
  const router = useRouter();
  const locations = useLocationsStore((s) => s.locations);
  const selectedId = useLocationsStore((s) => s.selectedId);
  const addLocation = useLocationsStore((s) => s.addLocation);
  const selectLocation = useLocationsStore((s) => s.selectLocation);
  const removeLocation = useLocationsStore((s) => s.removeLocation);
  const renameLocation = useLocationsStore((s) => s.renameLocation);
  const permission = useCurrentLocationStore((s) => s.permission);
  const [adding, setAdding] = useState(false);
  const search = useLocationSearch(adding);

  const cancelAdd = () => {
    setAdding(false);
    search.setQuery('');
  };

  const onPick = (r: LocationResult) => {
    addLocation(r);
    closeModal(router);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={SHEET_EDGES} testID="locations-screen">
      <SheetHeader title="Locations" doneTestID="locations-done" />
      {adding && (
        <LocationSearchInput
          search={search}
          autoFocus
          trailing={
            <TouchableOpacity onPress={cancelAdd} className={ACTION} accessibilityRole="button" testID="add-location-cancel">
              <Text className="text-body text-accent">Cancel</Text>
            </TouchableOpacity>
          }
        />
      )}

      {search.active ? (
        <LocationSearchResults search={search} onPick={onPick} />
      ) : adding ? null : (
        <SavedLocationsList
          locations={locations}
          selectedId={selectedId}
          locationPermission={permission}
          onSelect={(id) => {
            // Selecting the current location asks for location access when undetermined
            // (useCurrentLocation reacts to the selection).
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

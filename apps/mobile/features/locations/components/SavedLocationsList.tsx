import { useState } from 'react';
import { FlatList, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { SavedLocation } from '../locations.store';
import { Icon } from '../../../shared/ui/Icon';
import { SHEET_ACTION as ACTION } from '../../../shared/lib/closeModal';
import { canDelete, canRename, savedLocationSubtitle, type SavedLocationsListProps } from './SavedLocationsList.types';

interface RowProps {
  location: SavedLocation;
  selected: boolean;
  subtitle: string | null;
  onSelect: SavedLocationsListProps['onSelect'];
  onDelete: SavedLocationsListProps['onDelete'];
  onRename: SavedLocationsListProps['onRename'];
}

function SavedLocationRow({ location, selected, subtitle, onSelect, onDelete, onRename }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(location.name);

  const save = () => {
    // A rejected rename (empty name) keeps the editor open.
    if (onRename(location.id, draft)) setEditing(false);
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
        onPress={() => onSelect(location.id)}
        accessibilityState={{ selected }}
        testID={`saved-location-${location.id}`}
      >
        <View className="flex-row items-center gap-2">
          {location.isCurrent && (
            <View testID="current-location-icon">
              <Icon name="crosshairs-gps" size={16} role="accent" />
            </View>
          )}
          <Text className="shrink text-body font-medium text-text-1">{location.name}</Text>
          {selected && (
            <View testID={`selected-check-${location.id}`}>
              <Icon name="check" size={20} role="accent" />
            </View>
          )}
        </View>
        {!!subtitle && (
          <Text className="text-label text-text-2" testID={`saved-location-subtitle-${location.id}`}>
            {subtitle}
          </Text>
        )}
      </TouchableOpacity>
      {canRename(location) && (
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
      )}
      {canDelete(location) && (
        <TouchableOpacity
          onPress={() => onDelete(location.id)}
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

/** Web: saved locations as React Native rows (inline Rename / Delete, inline rename editor). */
export function SavedLocationsList({
  locations,
  selectedId,
  locationPermission,
  onSelect,
  onDelete,
  onRename,
  onAdd,
}: SavedLocationsListProps) {
  return (
    <FlatList
      data={locations}
      keyboardShouldPersistTaps="handled"
      keyExtractor={(l) => l.id}
      renderItem={({ item }) => (
        <SavedLocationRow
          location={item}
          selected={item.id === selectedId}
          subtitle={savedLocationSubtitle(item, locationPermission)}
          onSelect={onSelect}
          onDelete={onDelete}
          onRename={onRename}
        />
      )}
      ListFooterComponent={
        <TouchableOpacity
          className="min-h-[52px] flex-row items-center gap-2 px-4"
          accessibilityRole="button"
          onPress={onAdd}
          testID="add-location"
        >
          <Icon name="plus" size={20} role="accent" />
          <Text className="text-body font-medium text-accent">Add location</Text>
        </TouchableOpacity>
      }
      testID="saved-locations-list"
    />
  );
}

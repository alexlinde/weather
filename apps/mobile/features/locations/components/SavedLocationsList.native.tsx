import {
  Button,
  ContextMenu,
  HStack,
  Host,
  Image,
  Label,
  List,
  Section,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityAddTraits,
  background,
  deleteDisabled,
  font,
  foregroundStyle,
  listRowBackground,
  listStyle,
  scrollContentBackground,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import type { SavedLocation } from '../locations.store';
import { promptRename } from '../renamePrompt';
import { useTheme } from '../../../shared/theme/theme';
import { savedLocationSubtitle, type SavedLocationsListProps } from './SavedLocationsList.types';

/**
 * iOS: saved locations as a SwiftUI inset-grouped `List`. Tap selects (checkmark on the selected row);
 * swipe left deletes (not home); swipe right or long-press (context menu) renames via `Alert.prompt`.
 * "Add location" is the last row of the same group.
 */
export function SavedLocationsList({ locations, selectedId, onSelect, onDelete, onRename, onAdd }: SavedLocationsListProps) {
  const { scheme, colors } = useTheme();

  const rename = (loc: SavedLocation) => promptRename(loc.name, (name) => onRename(loc.id, name));

  // Indices refer to this render's `locations`; resolve them to ids before deleting anything.
  const deleteAt = (indices: number[]) => {
    const ids = indices.map((i) => locations[i]).filter((l) => l && !l.isHome).map((l) => l.id);
    ids.forEach((id) => onDelete(id));
  };

  const row = (loc: SavedLocation) => {
    const selected = loc.id === selectedId;
    const subtitle = savedLocationSubtitle(loc);
    return (
      <SwipeActions
        modifiers={[listRowBackground(colors.surface), deleteDisabled(loc.isHome)]}
        testID={`saved-location-row-${loc.id}`}
      >
        <ContextMenu>
          <ContextMenu.Trigger>
            <Button
              onPress={() => onSelect(loc.id)}
              modifiers={selected ? [accessibilityAddTraits(['isSelected'])] : undefined}
              testID={`saved-location-${loc.id}`}
            >
              <HStack spacing={8}>
                <VStack alignment="leading" spacing={2}>
                  <Text modifiers={[font({ textStyle: 'body', weight: 'medium' }), foregroundStyle(colors['text-1'])]}>
                    {loc.name}
                  </Text>
                  {subtitle ? (
                    <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle(colors['text-2'])]}>
                      {subtitle}
                    </Text>
                  ) : null}
                </VStack>
                <Spacer />
                {selected ? (
                  <Image
                    systemName="checkmark"
                    modifiers={[font({ textStyle: 'body', weight: 'semibold' }), foregroundStyle(colors.accent)]}
                    testID={`selected-check-${loc.id}`}
                  />
                ) : null}
              </HStack>
            </Button>
          </ContextMenu.Trigger>
          <ContextMenu.Items>
            <Button label="Rename" systemImage="pencil" onPress={() => rename(loc)} testID={`menu-rename-${loc.id}`} />
            {loc.isHome ? null : (
              <Button
                label="Delete"
                systemImage="trash"
                role="destructive"
                onPress={() => onDelete(loc.id)}
                testID={`menu-delete-${loc.id}`}
              />
            )}
          </ContextMenu.Items>
        </ContextMenu>
        <SwipeActions.Actions edge="leading">
          <Button
            label="Rename"
            systemImage="pencil"
            onPress={() => rename(loc)}
            modifiers={[tint('gray')]}
            testID={`rename-location-${loc.id}`}
          />
        </SwipeActions.Actions>
        {loc.isHome ? null : (
          // Explicit: SwiftUI stops synthesizing onDelete's swipe once a row has its own swipe actions.
          <SwipeActions.Actions edge="trailing">
            <Button
              label="Delete"
              systemImage="trash"
              role="destructive"
              onPress={() => onDelete(loc.id)}
              testID={`delete-location-${loc.id}`}
            />
          </SwipeActions.Actions>
        )}
      </SwipeActions>
    );
  };

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme} testID="saved-locations-list">
      <List
        modifiers={[
          listStyle('insetGrouped'),
          scrollContentBackground('hidden'),
          background(colors.bg),
          tint(colors.accent),
        ]}
      >
        <Section>
          <List.ForEach data={locations} keyExtractor={(l) => l.id} recycling={false} onDelete={deleteAt}>
            {({ item }) => row(item)}
          </List.ForEach>
          <Button onPress={onAdd} modifiers={[listRowBackground(colors.surface)]} testID="add-location">
            <Label
              title="Add location"
              systemImage="plus"
              modifiers={[foregroundStyle(colors.accent), font({ textStyle: 'body', weight: 'medium' })]}
            />
          </Button>
        </Section>
      </List>
    </Host>
  );
}

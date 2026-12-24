import type { ReactNode } from 'react';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { SavedLocationsList } from './SavedLocationsList.native';
import { makeCurrentLocation, makeHomeLocation, type SavedLocation } from '../locations.store';
import { promptRename } from '../renamePrompt';

// SwiftUI views do not render under jest: simple RN stand-ins that pass presses, deletes and
// swipe actions through. `List.ForEach` exposes its `onDelete` as a pressable per index, and
// records each row's modifiers so `deleteDisabled` can be asserted.
type MockNode = ReactNode;
type MockP = { children?: MockNode; testID?: string; modifiers?: unknown[] };
jest.mock('@expo/ui/swift-ui', () => {
  const { Pressable, Text: RNText, View } = require('react-native');
  const Pass = ({ children, testID }: MockP) => <View testID={testID}>{children}</View>;
  const Button = ({ children, label, onPress, testID }: MockP & { label?: string; onPress?: () => void }) => (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="button">
      {label ? <RNText>{label}</RNText> : children}
    </Pressable>
  );
  const ForEach = ({
    data,
    keyExtractor,
    children,
    onDelete,
  }: {
    data: readonly unknown[];
    keyExtractor: (item: unknown, i: number) => string;
    children: (info: { item: unknown; index: number }) => MockNode;
    onDelete?: (indices: number[]) => void;
  }) => (
    <View>
      {data.map((item, index) => (
        <View key={keyExtractor(item, index)}>
          {children({ item, index })}
          {onDelete && <Pressable testID={`foreach-delete-${index}`} onPress={() => onDelete([index])} />}
        </View>
      ))}
    </View>
  );
  const List = Object.assign(Pass, { ForEach });
  const SwipeActions = Object.assign(
    ({ children, testID, modifiers }: MockP) => (
      <View testID={testID} accessibilityHint={JSON.stringify(modifiers ?? [])}>
        {children}
      </View>
    ),
    { Actions: ({ children, edge }: MockP & { edge?: string }) => <View testID={`swipe-${edge ?? 'trailing'}`}>{children}</View> },
  );
  const ContextMenu = Object.assign(Pass, { Trigger: Pass, Items: Pass, Preview: Pass });
  return {
    Host: Pass,
    List,
    Section: Pass,
    HStack: Pass,
    VStack: Pass,
    Spacer: () => null,
    Text: ({ children, testID }: MockP) => <RNText testID={testID}>{children}</RNText>,
    Label: ({ title }: { title?: string }) => <RNText>{title}</RNText>,
    Image: ({ testID }: MockP) => <View testID={testID} />,
    Button,
    SwipeActions,
    ContextMenu,
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => {
  const mod = (type: string) => (...args: unknown[]) => ({ $type: type, args });
  return {
    accessibilityAddTraits: mod('accessibilityAddTraits'),
    background: mod('background'),
    deleteDisabled: mod('deleteDisabled'),
    font: mod('font'),
    foregroundStyle: mod('foregroundStyle'),
    listRowBackground: mod('listRowBackground'),
    listStyle: mod('listStyle'),
    scrollContentBackground: mod('scrollContentBackground'),
    tint: mod('tint'),
  };
});
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../renamePrompt', () => ({ promptRename: jest.fn() }));

const prompt = promptRename as jest.MockedFunction<typeof promptRename>;

const locations: SavedLocation[] = [
  makeHomeLocation(),
  { id: 'a', name: 'Brooklyn', context: 'NY', lat: 40.6, lon: -74, stationId: null, isHome: false, city: null, isCurrent: false },
  { id: 'b', name: 'Reno', context: 'NV', lat: 39.5, lon: -119.8, stationId: null, isHome: false, city: null, isCurrent: false },
];

const onSelect = jest.fn<(id: string) => void>();
const onDelete = jest.fn<(id: string) => void>();
const onRename = jest.fn<(id: string, name: string) => boolean>();
const onAdd = jest.fn<() => void>();

async function renderList(selectedId = 'home') {
  await render(
    <SavedLocationsList
      locations={locations}
      selectedId={selectedId}
      onSelect={onSelect}
      onDelete={onDelete}
      onRename={onRename}
      onAdd={onAdd}
    />,
  );
}

function rowModifiers(id: string): { $type: string; args: unknown[] }[] {
  return JSON.parse(screen.getByTestId(`saved-location-row-${id}`).props.accessibilityHint);
}

beforeEach(() => {
  onSelect.mockReset();
  onDelete.mockReset();
  onRename.mockReset();
  onAdd.mockReset();
  prompt.mockReset();
});

describe('SavedLocationsList (iOS)', () => {
  it('shows names, subtitles and a check on the selected row only', async () => {
    await renderList('a');
    expect(screen.getByText('Brooklyn')).toBeTruthy();
    expect(screen.getByText('Your station · KCATRUCK306')).toBeTruthy();
    expect(screen.getByText('NY')).toBeTruthy();
    expect(screen.getByTestId('selected-check-a')).toBeTruthy();
    expect(screen.queryByTestId('selected-check-home')).toBeNull();
    expect(screen.queryByTestId('selected-check-b')).toBeNull();
  });

  it('tap selects', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('saved-location-b'));
    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('List.ForEach onDelete deletes the location at that index', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('foreach-delete-2'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith('b');
  });

  it('home cannot be deleted', async () => {
    await renderList();
    // No swipe / menu delete for home, delete disabled on its row, and an onDelete for its index is ignored.
    expect(screen.queryByTestId('delete-location-home')).toBeNull();
    expect(screen.queryByTestId('menu-delete-home')).toBeNull();
    expect(rowModifiers('home')).toContainEqual({ $type: 'deleteDisabled', args: [true] });
    expect(rowModifiers('a')).toContainEqual({ $type: 'deleteDisabled', args: [false] });
    await fireEvent.press(screen.getByTestId('foreach-delete-0'));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('swipe and context-menu delete remove the row', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('delete-location-a'));
    await fireEvent.press(screen.getByTestId('menu-delete-b'));
    expect(onDelete.mock.calls).toEqual([['a'], ['b']]);
  });

  it('rename (swipe or menu) goes through the prompt with the current name', async () => {
    onRename.mockReturnValue(true);
    await renderList();
    await fireEvent.press(screen.getByTestId('rename-location-home'));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.calls[0][0]).toBe('Home');
    prompt.mock.calls[0][1]('Cabin');
    expect(onRename).toHaveBeenCalledWith('home', 'Cabin');

    await fireEvent.press(screen.getByTestId('menu-rename-a'));
    expect(prompt.mock.calls[1][0]).toBe('Brooklyn');
    prompt.mock.calls[1][1]('BK');
    expect(onRename).toHaveBeenLastCalledWith('a', 'BK');
  });

  it('add location row calls onAdd', async () => {
    await renderList();
    await fireEvent.press(screen.getByTestId('add-location'));
    expect(onAdd).toHaveBeenCalled();
  });

  it('the current location: arrow icon, no delete, no rename, state subtitles', async () => {
    const withCurrent = [makeHomeLocation(), makeCurrentLocation(), locations[1]];
    const props = { selectedId: 'home', onSelect, onDelete, onRename, onAdd };
    const { rerender } = await render(<SavedLocationsList locations={withCurrent} locationPermission="granted" {...props} />);
    expect(screen.getByTestId('current-location-icon')).toBeTruthy();
    expect(screen.getByTestId('saved-location-subtitle-current').props.children).toBe('Locating…');
    expect(screen.queryByTestId('delete-location-current')).toBeNull();
    expect(screen.queryByTestId('menu-delete-current')).toBeNull();
    expect(screen.queryByTestId('rename-location-current')).toBeNull();
    expect(screen.queryByTestId('menu-rename-current')).toBeNull();
    expect(rowModifiers('current')).toContainEqual({ $type: 'deleteDisabled', args: [true] });
    await fireEvent.press(screen.getByTestId('foreach-delete-1'));
    expect(onDelete).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('saved-location-current'));
    expect(onSelect).toHaveBeenCalledWith('current');

    await rerender(<SavedLocationsList locations={withCurrent} locationPermission="denied" {...props} />);
    expect(screen.getByTestId('saved-location-subtitle-current').props.children).toBe('Location access off');
    const located = [makeHomeLocation(), { ...makeCurrentLocation(), lat: 39.5, lon: -119.8, context: 'Reno, Nevada' }];
    await rerender(<SavedLocationsList locations={located} locationPermission="granted" {...props} />);
    expect(screen.getByTestId('saved-location-subtitle-current').props.children).toBe('Reno, Nevada');
  });
});

/**
 * Test stand-in for expo-router's `Stack.Screen`: renders the native header's slots inline so
 * tests can query them. The right bar button items (`unstable_headerRightItems`, drawn by UIKit
 * on iOS) become buttons whose testID is the item's `identifier`.
 *
 * Use lazily from a `jest.mock('expo-router', …)` factory:
 *   Stack: { Screen: (p) => require('…/shared/test/mockStackScreen').MockStackScreen(p) }
 */
import type { ReactNode } from 'react';
import { Text, TouchableOpacity } from 'react-native';

interface HeaderItem {
  type: string;
  label?: string;
  onPress?: () => void;
  identifier?: string;
  accessibilityLabel?: string;
}

export interface MockStackScreenOptions {
  title?: string;
  headerTitle?: () => ReactNode;
  unstable_headerRightItems?: (props: object) => HeaderItem[];
}

/** The right bar button items as pressable rows. */
export function HeaderRightItems({ options }: { options?: MockStackScreenOptions }) {
  const items = options?.unstable_headerRightItems?.({}) ?? [];
  return (
    <>
      {items
        .filter((it) => it.type === 'button')
        .map((it, i) => (
          <TouchableOpacity
            key={it.identifier ?? i}
            onPress={it.onPress}
            accessibilityRole="button"
            accessibilityLabel={it.accessibilityLabel ?? it.label}
            testID={it.identifier}
          >
            <Text>{it.label}</Text>
          </TouchableOpacity>
        ))}
    </>
  );
}

/** Title (custom `headerTitle` or the plain title) followed by the right items. */
export function MockStackScreen({ options }: { options?: MockStackScreenOptions }) {
  return (
    <>
      {options?.headerTitle ? options.headerTitle() : <Text>{options?.title}</Text>}
      <HeaderRightItems options={options} />
    </>
  );
}

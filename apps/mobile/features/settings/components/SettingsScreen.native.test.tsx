import type { ReactNode } from 'react';
import { afterAll, describe, it, expect, jest, beforeEach } from '@jest/globals';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { SettingsScreen } from './SettingsScreen.native';
import { useAppearanceStore } from '../../../shared/theme/appearance.store';
import { useWeatherStore } from '../../weather/weather.store';
import { useDashboardRadarStore } from '../../radar/dashboardRadar.store';
import { HOME_ID, makeHomeLocation, useLocationsStore } from '../../locations/locations.store';
import { usePushStore } from '../../push/push.store';

// SwiftUI views do not render under jest: RN stand-ins. A Picker renders one pressable per option
// (`{testID}-{tag}`), found through each child's `tag` modifier; a Toggle is a pressable that flips
// `isOn`; a Section renders its title and footer; modifiers are recorded on the Button stand-in.
type Mod = { $type: string; args: unknown[] };
type MockP = { children?: ReactNode; testID?: string; modifiers?: Mod[] };
jest.mock('@expo/ui/swift-ui', () => {
  const { Pressable, Text: RNText, View } = require('react-native');
  const { Children, isValidElement } = require('react') as typeof import('react');
  const Pass = ({ children, testID }: MockP) => <View testID={testID}>{children}</View>;
  const isDisabled = (m?: Mod[]) => !!m?.some((x) => x.$type === 'disabled' && x.args[0] === true);
  const Button = ({ children, label, onPress, testID, modifiers }: MockP & { label?: string; onPress?: () => void }) => (
    <Pressable
      onPress={isDisabled(modifiers) ? undefined : onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled(modifiers) }}
    >
      {label ? <RNText>{label}</RNText> : children}
    </Pressable>
  );
  const Picker = ({
    children,
    label,
    selection,
    onSelectionChange,
    testID,
  }: MockP & { label?: ReactNode; selection?: string; onSelectionChange?: (v: string) => void }) => (
    <View testID={testID} accessibilityValue={{ text: String(selection) }}>
      {label}
      {Children.toArray(children).map((child) => {
        if (!isValidElement<MockP>(child)) return null;
        const tag = child.props.modifiers?.find((m: Mod) => m.$type === 'tag')?.args[0] as string;
        return (
          <Pressable key={tag} testID={`${testID}-${tag}`} onPress={() => onSelectionChange?.(tag)}>
            {child}
          </Pressable>
        );
      })}
    </View>
  );
  const Toggle = ({ children, isOn, onIsOnChange, testID, modifiers }: MockP & { isOn?: boolean; onIsOnChange?: (on: boolean) => void }) => (
    <Pressable
      testID={testID}
      accessibilityState={{ checked: !!isOn, disabled: isDisabled(modifiers) }}
      onPress={isDisabled(modifiers) ? undefined : () => onIsOnChange?.(!isOn)}
    >
      {children}
    </Pressable>
  );
  const Section = ({ children, title, footer }: MockP & { title?: string; footer?: ReactNode }) => (
    <View>
      {title ? <RNText>{title}</RNText> : null}
      {children}
      {footer}
    </View>
  );
  return {
    Host: Pass,
    Form: Pass,
    Section,
    HStack: Pass,
    VStack: Pass,
    Spacer: () => null,
    Text: ({ children, testID }: MockP) => <RNText testID={testID}>{children}</RNText>,
    Image: ({ testID }: MockP) => <View testID={testID} />,
    ProgressView: ({ testID }: MockP) => <View testID={testID} />,
    Button,
    Picker,
    Toggle,
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => {
  const mod = (type: string) => (...args: unknown[]) => ({ $type: type, args });
  const names = [
    'background',
    'disabled',
    'font',
    'foregroundStyle',
    'lineLimit',
    'minimumScaleFactor',
    'listRowBackground',
    'pickerStyle',
    'scrollContentBackground',
    'tag',
    'textSelection',
    'tint',
  ];
  return Object.fromEntries(names.map((n) => [n, mod(n)]));
});

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  Stack: {
    Screen: (p: object) => require('../../../shared/test/mockStackScreen').MockStackScreen(p),
  },
  useRouter: () => ({
    back: mockBack,
    push: (h: unknown) => mockPush(h),
    replace: mockReplace,
    canGoBack: () => true,
  }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-notifications', () => require('../../push/pushTestMocks').mockNotifications);
jest.mock('expo-device', () => require('../../push/pushTestMocks').mockDevice);
jest.mock('expo-constants', () => {
  const base = require('../../push/pushTestMocks').mockConstants;
  return {
    __esModule: true,
    default: {
      get expoConfig() {
        return { ...base.default.expoConfig, version: '1.3.0' };
      },
      platform: { ios: { buildNumber: '14' } },
    },
  };
});

interface MockUpdates {
  isEnabled: boolean;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  createdAt: Date | null;
  channel: string | null;
  checkForUpdateAsync: jest.Mock<() => Promise<{ isAvailable: boolean }>>;
  fetchUpdateAsync: jest.Mock<() => Promise<{ isNew: boolean; isRollBackToEmbedded: boolean }>>;
  reloadAsync: jest.Mock<() => Promise<void>>;
}
// One mutable module object (`__esModule`, so `import * as Updates` reads it live).
jest.mock('expo-updates', () => {
  const { jest: j } = require('@jest/globals');
  return {
    __esModule: true,
    isEnabled: true,
    isEmbeddedLaunch: false,
    updateId: '01a2870d-aaaa-bbbb-cccc-dddddddddddd',
    createdAt: new Date('2026-12-17T23:31:00Z'),
    channel: 'production',
    checkForUpdateAsync: j.fn(),
    fetchUpdateAsync: j.fn(),
    reloadAsync: j.fn(),
  };
});
const mockUpdates = jest.requireMock<MockUpdates>('expo-updates');

const enable = jest.fn(async () => undefined);
const disable = jest.fn(async () => undefined);
const sendTest = jest.fn(async () => undefined);

// __DEV__ is true under jest; the update row is for release builds.
const g = globalThis as { __DEV__?: boolean };

beforeEach(() => {
  g.__DEV__ = false;
  mockPush.mockClear();
  mockBack.mockClear();
  enable.mockClear();
  disable.mockClear();
  sendTest.mockClear();
  mockUpdates.checkForUpdateAsync.mockReset();
  mockUpdates.fetchUpdateAsync.mockReset();
  mockUpdates.reloadAsync.mockReset();
  mockUpdates.isEmbeddedLaunch = false;
  useLocationsStore.setState({ locations: [makeHomeLocation()], selectedId: HOME_ID });
  usePushStore.setState({
    enabled: false,
    token: null,
    status: 'off',
    error: null,
    testState: 'idle',
    testError: null,
    hasHydrated: true,
    enable,
    disable,
    sendTest,
  });
});

afterAll(() => {
  g.__DEV__ = true;
});

describe('SettingsScreen (iOS form)', () => {
  it('menu pickers set appearance, units and dashboard radar', async () => {
    useWeatherStore.setState({ units: 'e' });
    useDashboardRadarStore.setState({ mode: 'auto' });
    await render(<SettingsScreen />);
    expect(screen.getByText('Display')).toBeTruthy();
    expect(screen.getByTestId('units-summary')).toHaveTextContent('°F · mph · in · inHg');
    expect(screen.getByTestId('dashboard-radar-note')).toHaveTextContent('Smaller when radar clear');

    await fireEvent.press(screen.getByTestId('appearance-dark'));
    expect(useAppearanceStore.getState().mode).toBe('dark');
    await fireEvent.press(screen.getByTestId('units-m'));
    expect(useWeatherStore.getState().units).toBe('m');
    expect(screen.getByTestId('units-summary')).toHaveTextContent('°C · km/h · mm · hPa');
    await fireEvent.press(screen.getByTestId('dashboard-radar-compact'));
    expect(useDashboardRadarStore.getState().mode).toBe('compact');
    expect(screen.getByTestId('dashboard-radar-note')).toHaveTextContent('Smaller map always; tap the arrow to expand');
  });

  it('home rows show their values and open the home setup / station picker; Help opens /help', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-home-location-value')).toHaveTextContent('Not set');
    expect(screen.getByTestId('settings-home-station-value')).toHaveTextContent('KCATRUCK306');
    await fireEvent.press(screen.getByTestId('settings-home-location'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/welcome', params: { mode: 'edit' } });
    await fireEvent.press(screen.getByTestId('settings-home-station'));
    expect(mockPush).toHaveBeenCalledWith('/station?locationId=home');
    await fireEvent.press(screen.getByTestId('settings-help'));
    expect(mockPush).toHaveBeenCalledWith('/help');
  });

  it('the push toggle enables alerts', async () => {
    await render(<SettingsScreen />);
    expect(screen.queryByTestId('push-test')).toBeNull();
    await fireEvent.press(screen.getByTestId('push-switch'));
    expect(enable).toHaveBeenCalled();
  });

  it('push on: status footer, test button, and the toggle turns it off', async () => {
    useLocationsStore.setState({ locations: [{ ...makeHomeLocation(), lat: 39.3, lon: -120.2 }] });
    usePushStore.setState({ enabled: true, status: 'enabled', token: 'ExponentPushToken[x]' });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('push-status')).toHaveTextContent('On for 1 location.');
    await fireEvent.press(screen.getByTestId('push-test'));
    expect(sendTest).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('push-switch'));
    expect(disable).toHaveBeenCalled();
  });

  it('footer shows the version, build and running update', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-version')).toHaveTextContent('Wx 1.3.0 (build 14)');
    expect(screen.getByTestId('settings-update-info')).toHaveTextContent(/^Update 01a2870d · Dec 1[78], [^·]*$/);
  });

  it('footer says Built-in for the embedded bundle', async () => {
    mockUpdates.isEmbeddedLaunch = true;
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-update-info')).toHaveTextContent('Built-in');
    expect(screen.getByTestId('settings-environment')).toHaveTextContent('Production');
  });

  it('check for update: up to date', async () => {
    mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: false });
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-check-update')).toHaveTextContent('Check for update');
    await fireEvent.press(screen.getByTestId('settings-check-update'));
    expect(screen.getByTestId('settings-update-status')).toHaveTextContent('Up to date');
    expect(mockUpdates.fetchUpdateAsync).not.toHaveBeenCalled();
  });

  it('check for update: downloads, then Restart applies it', async () => {
    mockUpdates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true });
    mockUpdates.fetchUpdateAsync.mockResolvedValue({ isNew: true, isRollBackToEmbedded: false });
    mockUpdates.reloadAsync.mockResolvedValue(undefined);
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-check-update'));
    expect(screen.getByTestId('settings-check-update')).toHaveTextContent(/Restart to apply update/);
    await fireEvent.press(screen.getByTestId('settings-check-update'));
    expect(mockUpdates.reloadAsync).toHaveBeenCalled();
  });

  it('check for update: shows the error', async () => {
    mockUpdates.checkForUpdateAsync.mockRejectedValue(new Error('offline'));
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-check-update'));
    expect(screen.getByTestId('settings-update-status')).toHaveTextContent("Couldn't check: offline");
  });

  it('no update row in a development bundle', async () => {
    g.__DEV__ = true;
    await render(<SettingsScreen />);
    expect(screen.queryByTestId('settings-check-update')).toBeNull();
    expect(screen.getByTestId('settings-update-info')).toHaveTextContent('Development');
  });
});

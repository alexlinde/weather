import { useMemo } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Button, Form, HStack, Host, Image, Picker, ProgressView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  background,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  minimumScaleFactor,
  listRowBackground,
  pickerStyle,
  scrollContentBackground,
  tag,
  textSelection,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { PushSection } from '../../push/components/PushSection.native';
import { SheetHeader } from '../../../shared/ui/SheetHeader';
import { SHEET_EDGES } from '../../../shared/lib/closeModal';
import { useTheme } from '../../../shared/theme/theme';
import { useAppearanceStore } from '../../../shared/theme/appearance.store';
import { useWeatherStore } from '../../weather/weather.store';
import { useDashboardRadarStore } from '../../radar/dashboardRadar.store';
import { HOME_ID, useLocationsStore } from '../../locations/locations.store';
import { stationHref } from '../../stations/stations.utils';
import {
  APPEARANCE_OPTIONS,
  DASHBOARD_RADAR_NOTES,
  DASHBOARD_RADAR_OPTIONS,
  UNIT_OPTIONS,
  findOption,
  unitsSummary,
  type SettingOption,
} from '../settingsOptions';
import { readAppVersionInfo } from '../appVersion';
import {
  canCheckForUpdates,
  isUpdateBusy,
  updateActionLabel,
  updateLine,
  environmentLine,
  updateStatusText,
  versionLine,
} from '../appVersion.utils';
import { useUpdateCheck } from '../useUpdateCheck';

interface OptionPickerProps<T extends string> {
  label: string;
  /** Secondary line under the label (units summary, radar mode note). */
  detail?: string;
  detailTestID?: string;
  options: readonly SettingOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testID: string;
}

/** A menu-style picker row: label (+ detail) on the left, current value + chevrons on the right, pull-down menu. */
function OptionPicker<T extends string>({ label, detail, detailTestID, options, value, onChange, testID }: OptionPickerProps<T>) {
  const { colors } = useTheme();
  return (
    <Picker<string>
      label={
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[foregroundStyle(colors['text-1'])]}>{label}</Text>
          {detail ? (
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle(colors['text-2'])]} testID={detailTestID}>
              {detail}
            </Text>
          ) : null}
        </VStack>
      }
      selection={value}
      onSelectionChange={(v) => {
        const picked = findOption(options, v);
        if (picked !== undefined) onChange(picked);
      }}
      modifiers={[pickerStyle('menu'), listRowBackground(colors.surface)]}
      testID={testID}
    >
      {options.map((o) => (
        <Text key={o.value} modifiers={[tag(o.value)]}>
          {o.label}
        </Text>
      ))}
    </Picker>
  );
}

/** A row that opens another sheet: label, value (one line, secondary) and a chevron. */
function LinkRow({ label, value, onPress, testID }: { label: string; value?: string; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Button onPress={onPress} modifiers={[listRowBackground(colors.surface)]} testID={testID}>
      <HStack spacing={8}>
        <Text modifiers={[foregroundStyle(colors['text-1'])]}>{label}</Text>
        <Spacer />
        {value !== undefined ? (
          <Text modifiers={[foregroundStyle(colors['text-2']), lineLimit(1), minimumScaleFactor(0.7)]} testID={`${testID}-value`}>
            {value}
          </Text>
        ) : null}
        <Image
          systemName="chevron.right"
          modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundStyle(colors['text-3'])]}
        />
      </HStack>
    </Button>
  );
}

/**
 * iOS Settings sheet (`/settings`): a SwiftUI inset-grouped `Form` like the system Settings app.
 * Display (Appearance, Units, Dashboard radar as menu pickers), Home (location, station), Alerts (push),
 * Help + Check for update, and the version footer. Same stores and routes as the web `SettingsScreen.tsx`.
 */
export function SettingsScreen() {
  const router = useRouter();
  const { scheme, colors } = useTheme();
  const mode = useAppearanceStore((s) => s.mode);
  const setMode = useAppearanceStore((s) => s.setMode);
  const units = useWeatherStore((s) => s.units);
  const setUnits = useWeatherStore((s) => s.setUnits);
  const radarMode = useDashboardRadarStore((s) => s.mode);
  const setRadarMode = useDashboardRadarStore((s) => s.setMode);
  const home = useLocationsStore((s) => s.locations.find((l) => l.id === HOME_ID));
  const info = useMemo(readAppVersionInfo, []);
  const update = useUpdateCheck();

  const footnote = (color: string) => [font({ textStyle: 'footnote' }), foregroundStyle(color)];
  const updateText = updateLine(info);
  const envText = environmentLine(info);
  const updateStatus = updateStatusText(update.state);
  const busy = isUpdateBusy(update.state);

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={SHEET_EDGES} testID="settings-screen">
      <SheetHeader title="Settings" doneTestID="settings-done" />
      <Host style={{ flex: 1 }} colorScheme={scheme} testID="settings-form">
        <Form modifiers={[scrollContentBackground('hidden'), background(colors.bg), tint(colors.accent)]}>
          <Section title="Display">
            <OptionPicker label="Appearance" options={APPEARANCE_OPTIONS} value={mode} onChange={setMode} testID="appearance" />
            <OptionPicker
              label="Units"
              detail={unitsSummary(units)}
              detailTestID="units-summary"
              options={UNIT_OPTIONS}
              value={units}
              onChange={setUnits}
              testID="units"
            />
            <OptionPicker
              label="Dashboard radar"
              detail={DASHBOARD_RADAR_NOTES[radarMode]}
              detailTestID="dashboard-radar-note"
              options={DASHBOARD_RADAR_OPTIONS}
              value={radarMode}
              onChange={setRadarMode}
              testID="dashboard-radar"
            />
          </Section>
          <Section title="Home">
            <LinkRow
              label="Home location"
              value={home?.context ?? 'Not set'}
              onPress={() => router.push({ pathname: '/welcome', params: { mode: 'edit' } })}
              testID="settings-home-location"
            />
            <LinkRow
              label="Home station"
              value={home?.stationId ?? 'Automatic'}
              onPress={() => router.push(stationHref(HOME_ID))}
              testID="settings-home-station"
            />
          </Section>
          <PushSection />
          <Section
            footer={
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[...footnote(colors['text-2']), textSelection(true)]} testID="settings-version">
                  {versionLine(info)}
                </Text>
                {updateText ? (
                  <Text modifiers={[...footnote(colors['text-2']), textSelection(true)]} testID="settings-update-info">
                    {updateText}
                  </Text>
                ) : null}
                {envText ? (
                  <Text modifiers={[...footnote(colors['text-2']), textSelection(true)]} testID="settings-environment">
                    {envText}
                  </Text>
                ) : null}
              </VStack>
            }
          >
            <LinkRow label="Help" onPress={() => router.push('/help')} testID="settings-help" />
            {canCheckForUpdates(info) ? (
              <Button
                onPress={update.press}
                modifiers={[listRowBackground(colors.surface), disabled(busy)]}
                testID="settings-check-update"
              >
                <HStack spacing={8}>
                  <Text modifiers={[foregroundStyle(colors.accent)]}>{updateActionLabel(update.state)}</Text>
                  <Spacer />
                  {busy ? <ProgressView testID="settings-update-progress" /> : null}
                  {updateStatus ? (
                    <Text
                      modifiers={[
                        ...footnote(update.state.kind === 'error' ? colors.danger : colors['text-2']),
                        lineLimit(2),
                      ]}
                      testID="settings-update-status"
                    >
                      {updateStatus}
                    </Text>
                  ) : null}
                </HStack>
              </Button>
            ) : null}
          </Section>
        </Form>
      </Host>
    </SafeAreaView>
  );
}

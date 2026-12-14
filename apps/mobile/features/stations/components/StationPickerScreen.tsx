import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { NearbyStation } from '@weather-cloud/shared';
import {
  normalizeStationId,
  useLocationsStore,
  selectSelectedLocation,
  type SavedLocation,
} from '../../locations/locations.store';
import { useWeatherStore } from '../../weather/weather.store';
import { getCurrentObservation } from '../../weather/weather.api';
import { formatDistance, formatTemp, observationAge, type Units } from '../../weather/weather.utils';
import { getNearbyStations } from '../stations.api';
import { isReportingObservation } from '../stations.utils';
import { APIError } from '../../../shared/lib/api-client';
import { TNUM, useTheme } from '../../../shared/theme/theme';
import { Icon } from '../../../shared/ui/Icon';
import { closeModal, SHEET_ACTION } from '../../../shared/lib/closeModal';

type NearbyState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; stations: NearbyStation[] };

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** "1.2 mi · 7 min ago" / "1.2 mi · Not reporting". */
function stationMeta(s: NearbyStation, units: Units, nowMs: number): string {
  const age = s.reporting ? observationAge(s.observationEpoch, nowMs) : 'Not reporting';
  return [typeof s.distanceMi === 'number' ? formatDistance(s.distanceMi, units) : null, age]
    .filter(Boolean)
    .join(' · ');
}

function Check({ testID }: { testID: string }) {
  return (
    <View testID={testID}>
      <Icon name="check" size={20} role="accent" />
    </View>
  );
}

function SectionTitle({ children }: { children: string }) {
  return (
    <Text className="mx-4 mb-1 mt-2 text-label font-medium text-text-2" accessibilityRole="header">
      {children}
    </Text>
  );
}

function StationRow({
  station,
  units,
  nowMs,
  selected,
  onPress,
}: {
  station: NearbyStation;
  units: Units;
  nowMs: number;
  selected: boolean;
  onPress: () => void;
}) {
  const dim = !station.reporting;
  const meta = stationMeta(station, units, nowMs);
  const temp = station.reporting && station.temp != null ? formatTemp(station.temp) : null;
  return (
    <TouchableOpacity
      className="min-h-[52px] flex-row items-center gap-3 border-b border-border px-3 py-2"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={[station.stationId, station.neighborhood, meta, temp].filter(Boolean).join(', ')}
      testID={`station-row-${station.stationId}`}
    >
      <View className="flex-1">
        <View className="flex-row items-center gap-2">
          <Text style={TNUM} className={`text-body font-medium ${dim ? 'text-text-3' : 'text-text-1'}`}>
            {station.stationId}
          </Text>
          {selected && <Check testID={`station-check-${station.stationId}`} />}
        </View>
        {!!station.neighborhood && (
          <Text className={`text-label ${dim ? 'text-text-3' : 'text-text-2'}`} numberOfLines={1}>
            {station.neighborhood}
          </Text>
        )}
      </View>
      <View className="items-end">
        {temp !== null && (
          <Text style={TNUM} className="text-body text-text-1" testID={`station-temp-${station.stationId}`}>
            {temp}
          </Text>
        )}
        <Text
          style={TNUM}
          className={`text-label ${dim ? 'text-text-3' : 'text-text-2'}`}
          numberOfLines={1}
          testID={`station-meta-${station.stationId}`}
        >
          {meta}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

/**
 * Station picker (`/station?locationId=`, from the dashboard's station line and
 * Settings → Home station): Automatic (nearest reporting station), nearby
 * stations, or a typed station ID. Picking one pins it, force-refetches that
 * location's weather and closes.
 */
export function StationPickerScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ locationId?: string }>();
  const requestedId = typeof params.locationId === 'string' ? params.locationId : '';
  const location: SavedLocation = useLocationsStore(
    (s) => s.locations.find((l) => l.id === requestedId) ?? selectSelectedLocation(s),
  );
  const setStation = useLocationsStore((s) => s.setStation);
  const units = useWeatherStore((s) => s.units);
  const current = useWeatherStore((s) => s.byLocation[location.id]?.current ?? null);
  const [nowMs] = useState(() => Date.now());

  const hasCoords = location.lat !== null && location.lon !== null;
  const pinned = location.stationId;
  const fallbackFrom =
    current?.fallbackFrom && current.fallbackFrom === pinned ? current.fallbackFrom : null;

  const choose = useCallback(
    (stationId: string | null) => {
      const before = location.stationId;
      if (!setStation(location.id, stationId)) return;
      const updated = useLocationsStore.getState().locations.find((l) => l.id === location.id);
      if (updated && updated.stationId !== before) {
        void useWeatherStore.getState().fetchLocation(updated, { force: true });
      }
      closeModal(router);
    },
    [location.id, location.stationId, setStation, router],
  );

  // Nearby stations (needs coordinates).
  const [nearby, setNearby] = useState<NearbyState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (location.lat === null || location.lon === null) return;
    let live = true;
    setNearby({ status: 'loading' });
    getNearbyStations(location.lat, location.lon, units)
      .then((stations) => {
        if (live) setNearby({ status: 'ready', stations });
      })
      .catch((err: unknown) => {
        if (live) setNearby({ status: 'error', message: errorText(err, 'Could not load nearby stations') });
      });
    return () => {
      live = false;
    };
  }, [location.lat, location.lon, units, reload]);

  // Manual entry: validate against the backend; a station that isn't reporting
  // needs a second tap ("Use anyway").
  const [draft, setDraft] = useState('');
  const [checking, setChecking] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [notReporting, setNotReporting] = useState<string | null>(null);
  const checkSeq = useRef(0);
  const draftId = normalizeStationId(draft);
  const confirmAnyway = notReporting !== null && notReporting === draftId;

  const onChangeDraft = (text: string) => {
    setDraft(text);
    setManualError(null);
    setNotReporting(null);
  };

  const submitManual = async () => {
    if (checking) return;
    if (draftId === null) {
      setManualError('Enter a station ID');
      return;
    }
    if (confirmAnyway) {
      choose(draftId);
      return;
    }
    const seq = ++checkSeq.current;
    setChecking(true);
    setManualError(null);
    try {
      const obs = await getCurrentObservation({ stationId: draftId }, units);
      if (seq !== checkSeq.current) return;
      setChecking(false);
      if (isReportingObservation(obs, Date.now())) choose(draftId);
      else setNotReporting(draftId);
    } catch (err) {
      if (seq !== checkSeq.current) return;
      setChecking(false);
      const unknown = err instanceof APIError && (err.statusCode === 404 || err.statusCode === 422);
      setManualError(unknown ? 'No station with that ID' : errorText(err, 'Could not check that station'));
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" testID="station-screen">
      <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
        <View className="flex-1">
          <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
            Weather station
          </Text>
          <Text className="text-label text-text-2" numberOfLines={1} testID="station-location-name">
            {location.name}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => closeModal(router)}
          className={SHEET_ACTION}
          accessibilityRole="button"
          testID="station-done"
        >
          <Text className="text-body font-semibold text-accent">Done</Text>
        </TouchableOpacity>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="pt-2 pb-6">
        {fallbackFrom && current && (
          <View
            className="mx-4 mb-3 flex-row items-center gap-2 rounded-lg border border-danger px-3 py-2"
            testID="station-fallback-banner"
          >
            <Icon name="alert-circle-outline" size={18} role="danger" />
            <Text className="flex-1 text-label text-text-1">
              {`${fallbackFrom} isn't reporting. Showing ${current.stationId} instead.`}
            </Text>
          </View>
        )}

        <View className="mx-4 mb-3 rounded-lg bg-surface">
          <TouchableOpacity
            className="min-h-[52px] flex-row items-center gap-3 px-3 py-2"
            onPress={() => choose(null)}
            disabled={!hasCoords}
            accessibilityRole="button"
            accessibilityState={{ selected: pinned === null, disabled: !hasCoords }}
            testID="station-automatic"
          >
            <View className="flex-1">
              <View className="flex-row items-center gap-2">
                <Text className={`text-body font-medium ${hasCoords ? 'text-text-1' : 'text-text-3'}`}>
                  Automatic
                </Text>
                {pinned === null && <Check testID="station-check-automatic" />}
              </View>
              <Text className={`text-label ${hasCoords ? 'text-text-2' : 'text-text-3'}`}>
                Nearest reporting station
              </Text>
              {!hasCoords && (
                <Text className="text-label text-text-3" testID="station-automatic-hint">
                  Available once this location has its first reading.
                </Text>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {hasCoords && (
          <>
            <SectionTitle>Nearby stations</SectionTitle>
            <View className="mx-4 mb-3 rounded-lg bg-surface" testID="station-nearby">
              {nearby.status === 'loading' && (
                <ActivityIndicator color={colors.accent} className="my-4" testID="station-nearby-loading" />
              )}
              {nearby.status === 'error' && (
                <View className="flex-row items-center gap-3 px-3 py-2">
                  <Text className="flex-1 text-label text-danger" testID="station-nearby-error">
                    {nearby.message}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setReload((n) => n + 1)}
                    className={SHEET_ACTION}
                    accessibilityRole="button"
                    testID="station-nearby-retry"
                  >
                    <Text className="text-body font-medium text-accent">Retry</Text>
                  </TouchableOpacity>
                </View>
              )}
              {nearby.status === 'ready' && nearby.stations.length === 0 && (
                <Text className="px-3 py-3 text-label text-text-2" testID="station-nearby-empty">
                  No stations nearby
                </Text>
              )}
              {nearby.status === 'ready' &&
                nearby.stations.map((s) => (
                  <StationRow
                    key={s.stationId}
                    station={s}
                    units={units}
                    nowMs={nowMs}
                    selected={pinned === s.stationId}
                    onPress={() => choose(s.stationId)}
                  />
                ))}
            </View>
          </>
        )}

        <SectionTitle>Enter station ID</SectionTitle>
        <View className="mx-4 mb-3 rounded-lg bg-surface p-3">
          <View className="flex-row items-center gap-1">
            <TextInput
              value={draft}
              onChangeText={onChangeDraft}
              onSubmitEditing={() => void submitManual()}
              placeholder="e.g. KCATRUCK306"
              placeholderTextColor={colors['text-3']}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="done"
              style={TNUM}
              className="flex-1 rounded-lg border border-border bg-bg px-3 py-2.5 text-body text-text-1"
              accessibilityLabel="Station ID"
              testID="station-manual-input"
            />
            <TouchableOpacity
              onPress={() => void submitManual()}
              disabled={checking}
              className={SHEET_ACTION}
              accessibilityRole="button"
              testID="station-manual-use"
            >
              {checking ? (
                <ActivityIndicator color={colors.accent} testID="station-manual-checking" />
              ) : (
                <Text className="text-body font-medium text-accent">{confirmAnyway ? 'Use anyway' : 'Use'}</Text>
              )}
            </TouchableOpacity>
          </View>
          {manualError && (
            <Text className="mt-2 text-label text-danger" testID="station-manual-error">
              {manualError}
            </Text>
          )}
          {confirmAnyway && (
            <Text className="mt-2 text-label text-danger" testID="station-manual-warning">
              Not reporting right now
            </Text>
          )}
          <Text className="mt-2 text-caption text-text-2">
            The ID of a Weather Underground personal weather station.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

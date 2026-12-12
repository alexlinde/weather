/**
 * Alert detail (`/alert?id=<id>`): event, headline, area, times, impact tags,
 * description and instructions, and "Show on radar" (opens `/radar?alert=<id>`,
 * which fits the camera to the warning polygon, or centers on the location for
 * an alert without one). Opened from the dashboard alert rows and from push
 * notification taps.
 */
import { useEffect, useMemo } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { Icon } from '../../../shared/ui/Icon';
import { useTheme, TNUM } from '../../../shared/theme/theme';
import { API_BASE_URL } from '../../../shared/lib/constants';
import { useSelectedLocationWeather } from '../../weather/useSelectedLocationWeather';
import { radarHref } from '../../radar/radarRoute.utils';
import {
  alertColor,
  alertEndTime,
  findAlert,
  formatAlertDateTime,
  warningDetails,
  type AlertDetail,
} from '../alerts.utils';
import { usePointAlertsStore } from '../pointAlerts.store';
import { useWarningsStore } from '../warnings.store';

export function AlertDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const byPoint = usePointAlertsStore((s) => s.byPoint);
  const loadPoint = usePointAlertsStore((s) => s.load);
  const warnings = useWarningsStore((s) => s.warnings);
  const { location, weather } = useSelectedLocationWeather();
  const lat = location.lat ?? weather.current?.lat ?? null;
  const lon = location.lon ?? weather.current?.lon ?? null;

  const alert = useMemo(
    () => (id ? findAlert(id, Object.values(byPoint).map((e) => e.alerts), warnings) : null),
    [id, byPoint, warnings],
  );

  // Opened cold (push tap, deep link): load the location's alerts and the warnings.
  useEffect(() => {
    if (alert) return;
    if (lat !== null && lon !== null) void loadPoint(lat, lon);
    void useWarningsStore.getState().load(API_BASE_URL);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, lat, lon]);
  const pending = Object.keys(byPoint).length === 0 && lat !== null;

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" testID="alert-detail-screen">
      <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
        <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
          Alert
        </Text>
        <TouchableOpacity
          onPress={close}
          className="min-h-[44px] justify-center px-2"
          accessibilityRole="button"
          testID="alert-detail-done"
        >
          <Text className="text-body font-semibold text-accent">Done</Text>
        </TouchableOpacity>
      </View>
      {alert ? (
        <AlertBody alert={alert} onShowOnRadar={() => router.push(radarHref({ alertId: alert.id }))} />
      ) : pending ? (
        <ActivityIndicatorRow />
      ) : (
        <Text className="px-4 pt-4 text-body text-text-2" testID="alert-detail-missing">
          This alert is no longer active.
        </Text>
      )}
    </SafeAreaView>
  );
}

function ActivityIndicatorRow() {
  const { colors } = useTheme();
  return (
    <View className="items-center pt-6" testID="alert-detail-loading">
      <ActivityIndicator color={colors['text-2']} />
    </View>
  );
}

function TimeRow({ label, iso, testID }: { label: string; iso: string | null | undefined; testID: string }) {
  const t = formatAlertDateTime(iso);
  if (!t) return null;
  return (
    <View className="flex-row gap-3" testID={testID}>
      <Text className="w-20 text-label text-text-2">{label}</Text>
      <Text style={TNUM} className="text-label text-text-1">{t}</Text>
    </View>
  );
}

export function AlertBody({ alert, onShowOnRadar }: { alert: AlertDetail; onShowOnRadar: () => void }) {
  const color = alertColor(alert.event, alert.severity);
  const tags = warningDetails(alert.parameters);
  return (
    <ScrollView contentContainerClassName="px-4 pb-10" testID="alert-detail">
      <View className="mt-2 flex-row items-center gap-2">
        <View style={{ width: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: color }} />
        <Icon name="alert" size={22} color={color} />
        <Text className="flex-1 text-title font-semibold text-text-1" testID="alert-detail-event">
          {alert.event}
        </Text>
      </View>
      <Text className="mt-1 text-label text-text-2" testID="alert-detail-severity">
        {[alert.severity, alert.urgency, alert.certainty].filter((x) => x && x !== 'Unknown').join(' · ')}
      </Text>
      {alert.headline ? (
        <Text className="mt-3 text-body text-text-1" testID="alert-detail-headline">
          {alert.headline}
        </Text>
      ) : null}
      {alert.areaDesc ? (
        <Text className="mt-2 text-label text-text-2" testID="alert-detail-area">
          {alert.areaDesc}
        </Text>
      ) : null}

      <View className="mt-3 gap-1 rounded-lg bg-surface p-3">
        <TimeRow label="Issued" iso={alert.sent} testID="alert-detail-sent" />
        <TimeRow label="Begins" iso={alert.onset} testID="alert-detail-onset" />
        <TimeRow label="Ends" iso={alertEndTime(alert)} testID="alert-detail-ends" />
        {alert.senderName ? <Text className="mt-1 text-caption text-text-3">{alert.senderName}</Text> : null}
      </View>

      {tags.length > 0 && (
        <View className="mt-3 flex-row flex-wrap gap-2" testID="alert-detail-tags">
          {tags.map((t) => (
            <Text key={t} className="rounded-full border border-border px-2.5 py-1 text-label text-text-1">
              {t}
            </Text>
          ))}
        </View>
      )}

      <TouchableOpacity
        onPress={onShowOnRadar}
        className="mt-4 min-h-[44px] flex-row items-center justify-center gap-2 rounded-lg bg-accent px-4"
        accessibilityRole="button"
        accessibilityHint={alert.hasPolygon ? 'Fits the radar to the warning area' : 'Centers the radar on the location'}
        testID="alert-show-on-radar"
      >
        <Icon name="radar" size={18} role="on-accent" />
        <Text className="text-body font-semibold text-on-accent">Show on radar</Text>
      </TouchableOpacity>

      {alert.description ? (
        <Text className="mt-4 text-body text-text-1" testID="alert-detail-description">
          {alert.description.trim()}
        </Text>
      ) : null}
      {alert.instruction ? (
        <Text className="mt-3 text-body font-semibold text-text-1" testID="alert-detail-instruction">
          {alert.instruction.trim()}
        </Text>
      ) : null}
    </ScrollView>
  );
}

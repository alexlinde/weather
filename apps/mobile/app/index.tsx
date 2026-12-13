import { useEffect, useCallback, useState } from 'react';
import { ScrollView, RefreshControl, View, Text, ActivityIndicator, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useRouter } from 'expo-router';
import { useWeatherStore } from '../features/weather/weather.store';
import { useLocationsStore } from '../features/locations/locations.store';
import { useSelectedLocationWeather } from '../features/weather/useSelectedLocationWeather';
import { HeroModule } from '../features/weather/components/HeroModule';
import { TodayBlock } from '../features/weather/components/TodayBlock';
import { ForecastList } from '../features/weather/components/ForecastList';
import { HistoryChart } from '../features/weather/components/HistoryChart';
import { DashboardGrid } from '../features/weather/components/DashboardGrid';
import { useDashboardLayout } from '../features/weather/useDashboardLayout';
import { SunMoonSection } from '../features/weather/components/SunMoonSection';
import { todayCondition } from '../features/weather/weather.utils';
import { pressureTendency, usePressureTrendStore } from '../features/weather/pressureTrend.store';
import { LocationHeader } from '../features/locations/components/LocationHeader';
import { dashboardRadarHeight, RadarMap } from '../features/radar/RadarMap';
import { useRadarViewStore } from '../features/radar/radarView.store';
import { useRadarProductStore } from '../features/radar/radarProduct.store';
import { REFLECTIVITY } from '../features/radar/radarProducts.utils';
import { radarHref } from '../features/radar/radarRoute.utils';
import { useNow } from '../features/radar/useNow';
import { AlertRows } from '../features/alerts/components/AlertRows';
import { usePointAlerts } from '../features/alerts/usePointAlerts';
import { usePointAlertsStore } from '../features/alerts/pointAlerts.store';
import { alertColor } from '../features/alerts/alerts.utils';
import { NowcastCard } from '../features/nowcast/components/NowcastCard';
import { HourlySection } from '../features/hourly/components/HourlySection';
import { useHourlyStore } from '../features/hourly/hourly.store';
import { useTheme } from '../shared/theme/theme';

export default function WeatherScreen() {
  // Wait for both persisted stores: fetching before `units` hydrates would
  // fetch in the wrong units and have the result discarded.
  const locationsHydrated = useLocationsStore((s) => s.hasHydrated);
  const unitsHydrated = useWeatherStore((s) => s.hasHydrated);
  const hasHydrated = locationsHydrated && unitsHydrated;
  const fetchLocation = useWeatherStore((s) => s.fetchLocation);
  const refreshSelected = useWeatherStore((s) => s.refreshSelected);
  const { location, weather, units } = useSelectedLocationWeather();
  const { current, forecast, history, loading, error } = weather;
  const { colors } = useTheme();
  const router = useRouter();
  const focused = useIsFocused();
  const now = useNow();
  const { height: windowHeight } = useWindowDimensions();
  // Locked while a map gesture (two-finger pan, pinch, pin drag) is active.
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const onMapInteraction = useCallback((active: boolean) => setScrollEnabled(!active), []);
  const layout = useDashboardLayout();

  const lat = location.lat ?? current?.lat ?? null;
  const lon = location.lon ?? current?.lon ?? null;
  const alerts = usePointAlerts(lat, lon);
  // The header pill toggles the full alert list (shared with AlertRows); collapse on location change.
  const alertsExpanded = usePointAlertsStore((s) => s.rowsExpanded);
  const setAlertsExpanded = usePointAlertsStore((s) => s.setRowsExpanded);
  useEffect(() => {
    setAlertsExpanded(false);
  }, [location.id, setAlertsExpanded]);

  // Fetch the selected location once storage has hydrated, and whenever the
  // selection changes (fresh data within 5 min is reused by the store).
  // `location` is deliberately read at selection time only: its coordinates
  // being filled in from the first observation must not trigger a refetch.
  useEffect(() => {
    if (!hasHydrated) return;
    void fetchLocation(location);
  }, [hasHydrated, location.id, fetchLocation]);

  // Log pressure per station for the tendency arrow.
  const record = usePressureTrendStore((s) => s.record);
  useEffect(() => {
    if (current) record(current.stationId, current.observationEpoch, current.pressure, units);
  }, [current, units, record]);
  const samples = usePressureTrendStore((s) => (current ? s.byStation[current.stationId] : undefined));
  const trend = samples ? pressureTendency(samples) : null;

  const onRefresh = useCallback(async () => {
    await Promise.all([refreshSelected(), useHourlyStore.getState().refresh(location.id)]);
  }, [refreshSelected, location.id]);

  const openRadar = useCallback(() => {
    const v = useRadarViewStore.getState();
    const product = useRadarProductStore.getState().product;
    router.push(
      radarHref({
        center: v.center ?? undefined,
        zoom: v.zoom ?? undefined,
        product: product !== REFLECTIVITY ? product : undefined,
      }),
    );
  }, [router]);

  const hasData = current !== null || forecast.length > 0;

  if (!hasData && (loading || !error)) {
    return (
      <View className="flex-1 items-center justify-center bg-bg">
        <ActivityIndicator size="large" color={colors['text-2']} testID="loading-indicator" />
        <Text className="mt-4 text-body text-text-2">Loading weather…</Text>
      </View>
    );
  }

  if (!hasData && error) {
    return (
      <View className="flex-1 items-center justify-center bg-bg px-8">
        <Text className="mb-4 text-center text-body text-danger" testID="error-message">
          {error}
        </Text>
        <Text
          className="px-4 py-3 text-body font-semibold text-accent"
          onPress={() => void refreshSelected()}
          accessibilityRole="button"
          testID="retry-button"
        >
          Retry
        </Text>
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={['top', 'left', 'right']} testID="weather-screen">
      <ScrollView
        className="flex-1"
        contentContainerClassName="items-center pb-8"
        scrollEnabled={scrollEnabled}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={onRefresh}
            tintColor={colors['text-2']}
            colors={[colors.accent]}
            progressBackgroundColor={colors.surface}
          />
        }
        testID="weather-scroll"
      >
        <DashboardGrid
          layout={layout}
          header={
            <LocationHeader
              name={location.name}
              alertCount={alerts.length}
              alertColor={alerts[0] ? alertColor(alerts[0].event, alerts[0].severity) : undefined}
              alertsExpanded={alertsExpanded}
              onToggleAlerts={() => setAlertsExpanded(!alertsExpanded)}
              testID="location-header"
            />
          }
          alerts={<AlertRows alerts={alerts} expanded={alertsExpanded} testID="alert-rows" />}
          error={
            error ? (
              <View className="mx-4 mt-1 rounded-lg border border-danger px-3 py-2" testID="location-error-banner">
                <Text className="text-label text-danger">{error}</Text>
              </View>
            ) : null
          }
          hero={
            current ? (
              <HeroModule
                current={current}
                units={units}
                condition={todayCondition(forecast[0], now)}
                trend={trend?.dir ?? null}
                now={now}
                topGap={alerts.length > 0 || error ? 8 : 4}
                testID="hero-module"
              />
            ) : null
          }
          today={
            <TodayBlock
              forecast={forecast}
              now={now}
              units={units}
              nowcast={<NowcastCard locationId={location.id} lat={lat} lon={lon} testID="nowcast-card" />}
              testID="today-block"
            />
          }
          forecast={forecast.length > 0 ? <ForecastList forecast={forecast} units={units} testID="forecast-list" /> : null}
          map={
            <RadarMap
              lat={lat ?? 39.7}
              lon={lon ?? -104.9}
              locationKey={location.id}
              height={dashboardRadarHeight(windowHeight, layout)}
              active={focused}
              onExpand={openRadar}
              onInteraction={onMapInteraction}
              testID="radar-map"
            />
          }
          hourly={
            <HourlySection
              locationId={location.id}
              lat={lat}
              lon={lon}
              units={units}
              stationId={current?.stationId ?? null}
              nowMs={now}
              testID="hourly-section"
            />
          }
          sunMoon={<SunMoonSection today={forecast[0]} lat={lat} lon={lon} now={now} testID="sun-moon" />}
          history={
            history.length > 0 ? (
              <HistoryChart history={history} currentTemp={current?.temp ?? null} units={units} testID="history-chart" />
            ) : null
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

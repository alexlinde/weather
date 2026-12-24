import { useEffect, useCallback, useRef, useState } from 'react';
import { ScrollView, RefreshControl, View, Text, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useRouter } from 'expo-router';
import { ERROR_RETRY_MS, LOADING_RETRY_AFTER_MS, useWeatherStore, WEATHER_POLL_MS } from '../features/weather/weather.store';
import { useLocationsStore } from '../features/locations/locations.store';
import { displayName } from '../features/locations/locations.utils';
import { useSelectedLocationWeather } from '../features/weather/useSelectedLocationWeather';
import { HeroModule } from '../features/weather/components/HeroModule';
import { TodayBlock } from '../features/weather/components/TodayBlock';
import { ForecastList } from '../features/weather/components/ForecastList';
import { HistoryChart } from '../features/weather/components/HistoryChart';
import { DashboardGrid } from '../features/weather/components/DashboardGrid';
import { useDashboardLayout } from '../features/weather/useDashboardLayout';
import { SunMoonSection } from '../features/weather/components/SunMoonSection';
import { CurrentCard } from '../features/weather/components/CurrentCard';
import { DashboardSkeleton } from '../features/weather/components/DashboardSkeleton';
import { fadeIn, useMotionOK } from '../shared/ui/motion';
import { isoOffsetMinutes, todayCondition } from '../features/weather/weather.utils';
import { pressureTendency, usePressureTrendStore } from '../features/weather/pressureTrend.store';
import { LocationHeader } from '../features/locations/components/LocationHeader';
import { CurrentLocationPending } from '../features/locations/components/CurrentLocationPending';
import { dashboardRadarHeight, RadarMap } from '../features/radar/RadarMap';
import { useRadarViewStore } from '../features/radar/radarView.store';
import { useRadarProductStore } from '../features/radar/radarProduct.store';
import { REFLECTIVITY } from '../features/radar/radarProducts.utils';
import { radarHref } from '../features/radar/radarRoute.utils';
import { useNow } from '../features/radar/useNow';
import { AlertRows } from '../features/alerts/components/AlertRows';
import { usePointAlerts, usePointAlertsUnavailable } from '../features/alerts/usePointAlerts';
import { usePointAlertsStore } from '../features/alerts/pointAlerts.store';
import { alertColor } from '../features/alerts/alerts.utils';
import { useAlertList } from '../features/alerts/useAlertList';
import { NowcastCard } from '../features/nowcast/components/NowcastCard';
import { HourlySection } from '../features/hourly/components/HourlySection';
import { useHourlyStore } from '../features/hourly/hourly.store';
import { useTheme } from '../shared/theme/theme';
import { ShareableModule } from '../shared/share/ShareableModule';
import { SectionHeader } from '../shared/ui/SectionHeader';
import { useAppForeground } from '../shared/lib/useAppForeground';
import { stationHref } from '../features/stations/stations.utils';

export default function WeatherScreen() {
  // Wait for both persisted stores: fetching before `units` hydrates would
  // fetch in the wrong units and have the result discarded.
  const locationsHydrated = useLocationsStore((s) => s.hasHydrated);
  const unitsHydrated = useWeatherStore((s) => s.hasHydrated);
  const hasHydrated = locationsHydrated && unitsHydrated;
  const onboarded = useLocationsStore((s) => s.onboarded);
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
  const desktop = layout === 'desktop';

  // First run: open the home setup once storage has hydrated (never during the
  // static web export, where effects don't run and storage is a no-op).
  const welcomeOpened = useRef(false);
  useEffect(() => {
    if (!locationsHydrated || onboarded || welcomeOpened.current) return;
    welcomeOpened.current = true;
    router.push('/welcome');
  }, [locationsHydrated, onboarded, router]);

  // The current location before its first device fix: a locating / permission
  // state instead of the weather (nothing to fetch yet).
  const awaitingFix = location.isCurrent && (location.lat === null || location.lon === null);

  const lat = location.lat ?? current?.lat ?? null;
  const lon = location.lon ?? current?.lon ?? null;
  const alerts = usePointAlerts(lat, lon);
  const alertsUnavailable = usePointAlertsUnavailable(lat, lon);
  const retryAlerts = useCallback(() => {
    if (lat != null && lon != null) void usePointAlertsStore.getState().load(lat, lon);
  }, [lat, lon]);
  // The header pill hides / shows the alert list, remembered per location.
  const { hidden: alertsHidden, toggle: toggleAlerts } = useAlertList(location.id, lat, lon, alerts);

  // Fetch the selected location once storage has hydrated, and whenever the
  // selection changes (fresh data within 5 min is reused by the store).
  // `location` is deliberately read at selection time only: its coordinates
  // being filled in from the first observation must not trigger a refetch.
  useEffect(() => {
    if (!hasHydrated) return;
    void fetchLocation(location);
  }, [hasHydrated, location.id, fetchLocation]);

  // Re-request while focused (every 10 min) and on return to the foreground.
  // Non-forced: data within FRESH_MS is reused, and a request stalled past every
  // timeout is replaced (the store's stale in-flight guard).
  const locationRef = useRef(location);
  locationRef.current = location;
  useEffect(() => {
    if (!hasHydrated || !focused) return;
    const id = setInterval(() => void fetchLocation(locationRef.current), WEATHER_POLL_MS);
    return () => clearInterval(id);
  }, [hasHydrated, focused, location.id, fetchLocation]);
  useAppForeground(() => {
    if (hasHydrated) void fetchLocation(locationRef.current);
  });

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
  const showLoading = !hasData && (loading || !error);

  // After 10 s on the full-screen loading state, offer a Retry (forced: the
  // newer request wins). Restarts when the loading state ends or the location changes.
  const [slowLoading, setSlowLoading] = useState(false);
  useEffect(() => {
    if (!showLoading) return;
    const id = setTimeout(() => setSlowLoading(true), LOADING_RETRY_AFTER_MS);
    return () => {
      clearTimeout(id);
      setSlowLoading(false);
    };
  }, [showLoading, location.id]);

  // Nothing loaded and the last attempt failed: retry every 30 s while focused, so
  // the screen recovers by itself when the connection comes back. Each attempt
  // flips to the loading state, so the next one is 30 s after it fails.
  const showError = !hasData && !loading && error !== null;
  useEffect(() => {
    if (!showError || !focused || !hasHydrated) return;
    const id = setInterval(() => void fetchLocation(locationRef.current), ERROR_RETRY_MS);
    return () => clearInterval(id);
  }, [showError, focused, hasHydrated, location.id, fetchLocation]);

  // Crossfade from the skeleton: the hero and today block fade in (150 ms) on the frame the data lands, only when the
  // skeleton was on screen (a cached start shows content at once). The map never fades (GL; nothing animates around it).
  const motion = useMotionOK();
  const skeletonShown = useRef(false);
  if (showLoading) skeletonShown.current = true;
  const contentEntering = !showLoading && skeletonShown.current ? fadeIn(motion, 150) : undefined;
  useEffect(() => {
    if (!showLoading) skeletonShown.current = false;
  }, [showLoading]);

  if (awaitingFix) {
    return (
      <SafeAreaView className="flex-1 bg-bg" edges={['top', 'left', 'right']} testID="weather-screen">
        <View className="w-full max-w-[720px] self-center">
          <LocationHeader name={displayName(location)} isCurrent={location.isCurrent} alertCount={0} testID="location-header" />
        </View>
        <CurrentLocationPending testID="current-location-pending" />
      </SafeAreaView>
    );
  }

  if (showLoading) {
    return (
      <SafeAreaView className="flex-1 bg-bg" edges={['top', 'left', 'right']} testID="weather-loading">
        <View className="w-full max-w-[720px] self-center">
          <LocationHeader name={displayName(location)} isCurrent={location.isCurrent} alertCount={0} testID="location-header" />
          {/* Placeholders at the hero / today heights (static), so the data lands in place. */}
          <DashboardSkeleton testID="loading-indicator" />
          {slowLoading ? (
            <View className="mt-4 items-center px-8">
              <Text className="text-center text-label text-text-3" testID="loading-slow-hint">
                Slow connection…
              </Text>
              <Text
                className="mt-2 px-4 py-3 text-body font-semibold text-accent"
                onPress={() => void refreshSelected()}
                accessibilityRole="button"
                testID="loading-retry-button"
              >
                Retry
              </Text>
            </View>
          ) : null}
        </View>
      </SafeAreaView>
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
        <Text className="mt-1 text-center text-label text-text-3" testID="error-auto-retry-hint">
          Retrying automatically
        </Text>
      </View>
    );
  }

  // Caption of a shared module image: the place and its local time.
  const shareInfo = {
    place: displayName(location),
    offsetMin: isoOffsetMinutes(forecast[0]?.sunrise) ?? isoOffsetMinutes(forecast[0]?.sunset),
  };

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
              name={displayName(location)}
              isCurrent={location.isCurrent}
              alertCount={alerts.length}
              alertColor={alerts[0] ? alertColor(alerts[0].event, alerts[0].severity) : undefined}
              alertsExpanded={!alertsHidden}
              onToggleAlerts={toggleAlerts}
              testID="location-header"
            />
          }
          alerts={
            <AlertRows
              alerts={alerts}
              hidden={alertsHidden}
              unavailable={alertsUnavailable}
              onRetry={retryAlerts}
              testID="alert-rows"
            />
          }
          error={
            error ? (
              <View className="mx-4 mt-1 rounded-lg border border-danger px-3 py-2" testID="location-error-banner">
                <Text className="text-label text-danger">{error}</Text>
              </View>
            ) : null
          }
          top={
            <ShareableModule
              title="Current observations"
              {...shareInfo}
              when={current?.observationEpoch ? { ms: current.observationEpoch * 1000, label: 'Observed' } : undefined}
              testID="share-current"
            >
              <CurrentCard
                fill={desktop}
                topGap={(alerts.length > 0 && !alertsHidden) || alertsUnavailable || error ? 8 : 4}
              >
                {current ? (
                  <Animated.View entering={contentEntering}>
                    <HeroModule
                      current={current}
                      units={units}
                      condition={todayCondition(forecast[0], now)}
                      trend={trend?.dir ?? null}
                      now={now}
                      // The current location is always automatic: no station to pick.
                      onStationPress={location.isCurrent ? undefined : () => router.push(stationHref(location.id))}
                      flashKey={location.id}
                      testID="hero-module"
                    />
                  </Animated.View>
                ) : null}
                <Animated.View entering={contentEntering} style={desktop ? { flexGrow: 1 } : undefined}>
                  <TodayBlock
                    forecast={forecast}
                    now={now}
                    units={units}
                    nowcast={
                      <NowcastCard
                        locationId={location.id}
                        lat={lat}
                        lon={lon}
                        units={units}
                        fill={desktop}
                        testID="nowcast-card"
                      />
                    }
                    divider={!!current}
                    fill={desktop}
                    testID="today-block"
                  />
                </Animated.View>
              </CurrentCard>
            </ShareableModule>
          }
          forecast={
            forecast.length > 0 ? (
              <ShareableModule title="5-day forecast" {...shareInfo} testID="share-forecast">
                <ForecastList forecast={forecast} units={units} fill={desktop} testID="forecast-list" />
              </ShareableModule>
            ) : null
          }
          map={
            <ShareableModule title="Radar" {...shareInfo} testID="share-radar">
              <SectionHeader title="Radar" dense testID="radar-header" />
              <View className="mb-4">
                <RadarMap
                  lat={lat ?? 39.7}
                  lon={lon ?? -104.9}
                  locationKey={location.id}
                  height={dashboardRadarHeight(windowHeight, layout)}
                  compactHeight={dashboardRadarHeight(windowHeight, layout, true)}
                  active={focused}
                  onExpand={openRadar}
                  onInteraction={onMapInteraction}
                  testID="radar-map"
                />
              </View>
            </ShareableModule>
          }
          hourly={
            <ShareableModule title="Hourly forecast" {...shareInfo} testID="share-hourly">
              <HourlySection
                locationId={location.id}
                lat={lat}
                lon={lon}
                units={units}
                stationId={current?.stationId ?? null}
                nowMs={now}
                testID="hourly-section"
              />
            </ShareableModule>
          }
          sunMoon={
            <ShareableModule title="Sun & moon" {...shareInfo} testID="share-sun-moon">
              <SunMoonSection today={forecast[0]} lat={lat} lon={lon} now={now} testID="sun-moon" />
            </ShareableModule>
          }
          history={
            history.length > 0 ? (
              <ShareableModule title="7-day temperature history" {...shareInfo} testID="share-history">
                <HistoryChart
                  history={history}
                  currentTemp={current?.temp ?? null}
                  units={units}
                  fill={desktop}
                  testID="history-chart"
                />
              </ShareableModule>
            ) : null
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

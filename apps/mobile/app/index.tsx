import { useEffect, useCallback } from 'react';
import { ScrollView, RefreshControl, View, Text, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useWeatherStore } from '../features/weather/weather.store';
import { useLocationsStore } from '../features/locations/locations.store';
import { useSelectedLocationWeather } from '../features/weather/useSelectedLocationWeather';
import { HeroModule } from '../features/weather/components/HeroModule';
import { MeasurementGrid } from '../features/weather/components/MeasurementGrid';
import { LocationSwitcher } from '../features/locations/components/LocationSwitcher';
import { LocationSourceLine } from '../features/locations/components/LocationSourceLine';
import { RadarMap } from '../features/radar/RadarMap';
import { ForecastStrip } from '../features/weather/components/ForecastStrip';
import { HistoryChart } from '../features/weather/components/HistoryChart';
import { AlertBanner } from '../features/alerts/components/AlertBanner';
import { NowcastCard } from '../features/nowcast/components/NowcastCard';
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

  // Fetch the selected location once storage has hydrated, and whenever the
  // selection changes (fresh data within 5 min is reused by the store).
  // `location` is deliberately read at selection time only: its coordinates
  // being filled in from the first observation must not trigger a refetch.
  useEffect(() => {
    if (!hasHydrated) return;
    void fetchLocation(location);
  }, [hasHydrated, location.id, fetchLocation]);

  const onRefresh = useCallback(async () => {
    await refreshSelected();
  }, [refreshSelected]);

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
    <SafeAreaView className="flex-1 bg-bg" testID="weather-screen">
      <ScrollView
        className="flex-1"
        contentContainerClassName="pb-8"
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
        <LocationSwitcher testID="location-switcher" />
        <AlertBanner
          lat={location.lat ?? current?.lat}
          lon={location.lon ?? current?.lon}
          testID="alert-banner"
        />
        {error && (
          <View
            className="mx-4 mt-3 rounded-lg border border-danger px-3 py-2"
            testID="location-error-banner"
          >
            <Text className="text-label text-danger">{error}</Text>
          </View>
        )}
        {current && (
          <HeroModule
            current={current}
            units={units}
            today={forecast[0] ?? null}
            title={location.name}
            testID="hero-module"
          />
        )}
        {current && (
          <LocationSourceLine location={location} current={current} testID="location-source-line" />
        )}
        <NowcastCard
          locationId={location.id}
          lat={location.lat ?? current?.lat ?? null}
          lon={location.lon ?? current?.lon ?? null}
          testID="nowcast-card"
        />
        {current && (
          <MeasurementGrid
            current={current}
            forecast={forecast}
            units={units}
            testID="measurement-grid"
          />
        )}
        <RadarMap
          lat={location.lat ?? current?.lat ?? 39.7}
          lon={location.lon ?? current?.lon ?? -104.9}
          testID="radar-map"
        />
        {forecast.length > 0 && (
          <ForecastStrip forecast={forecast} units={units} testID="forecast-strip" />
        )}
        {history.length > 0 && (
          <HistoryChart
            history={history}
            currentTemp={current?.temp ?? null}
            units={units}
            testID="history-chart"
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

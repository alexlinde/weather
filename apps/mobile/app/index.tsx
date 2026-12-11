import { useEffect, useCallback } from 'react';
import { ScrollView, RefreshControl, View, Text, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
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
      <View className="flex-1 bg-bg items-center justify-center">
        <StatusBar style="light" />
        <ActivityIndicator size="large" color="#f5c842" testID="loading-indicator" />
        <Text className="text-text-secondary mt-4 font-mono text-sm">Loading weather…</Text>
      </View>
    );
  }

  if (!hasData && error) {
    return (
      <View className="flex-1 bg-bg items-center justify-center px-8">
        <StatusBar style="light" />
        <Text className="text-red-400 text-center text-base mb-4" testID="error-message">
          {error}
        </Text>
        <Text
          className="text-accent text-base"
          onPress={() => void refreshSelected()}
          testID="retry-button"
        >
          Retry
        </Text>
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-bg" testID="weather-screen">
      <StatusBar style="light" />
      <ScrollView
        className="flex-1"
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={onRefresh}
            tintColor="#f5c842"
            colors={['#f5c842']}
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
            className="mx-4 mt-3 rounded border border-red-400 px-3 py-2"
            testID="location-error-banner"
          >
            <Text className="text-red-400 font-mono text-xs">{error}</Text>
          </View>
        )}
        {current && (
          <HeroModule current={current} units={units} title={location.name} testID="hero-module" />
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

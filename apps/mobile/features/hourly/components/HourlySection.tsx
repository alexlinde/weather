import { useEffect, useState } from 'react';
import { View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import { SectionHeader } from '../../../shared/ui/SectionHeader';
import { useAppForeground } from '../../../shared/lib/useAppForeground';
import type { Units } from '../../weather/weather.utils';
import { EMPTY_LOCATION_HOURLY, HOURLY_POLL_MS, useHourlyStore } from '../hourly.store';
import { HourlyChart } from './HourlyChart';

interface HourlySectionProps {
  locationId: string;
  /** Null coordinates (home before its first observation): hidden. */
  lat: number | null;
  lon: number | null;
  units: Units;
  /** The dashboard's observing station (overlay); null for none. */
  stationId: string | null;
  nowMs: number;
  testID?: string;
}

/**
 * "Hourly forecast" dashboard section: fetches the NWS hourly forecast with the
 * station's observed hours and shows the chart, or one line when outside NWS
 * coverage, loading, or unavailable.
 */
export function HourlySection({ locationId, lat, lon, units, stationId, nowMs, testID }: HourlySectionProps) {
  const entry = useHourlyStore((s) => s.byLocation[locationId]) ?? EMPTY_LOCATION_HOURLY;
  const fetchHourly = useHourlyStore((s) => s.fetchHourly);
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (lat === null || lon === null) return;
    const run = () => void fetchHourly(locationId, { lat, lon, units, stationId });
    run();
    const timer = setInterval(run, HOURLY_POLL_MS);
    return () => clearInterval(timer);
  }, [locationId, lat, lon, units, stationId, fetchHourly]);

  // Back in the foreground: the same non-forced run (fresh data is reused).
  useAppForeground(() => {
    if (lat !== null && lon !== null) void fetchHourly(locationId, { lat, lon, units, stationId });
  });

  if (lat === null || lon === null) return null;
  const { data, covered, loading, error } = entry;

  let body;
  if (covered === false && !loading) {
    body = (
      <DenseText className="px-4 text-label text-text-2" testID="hourly-outside">
        Hourly forecast (NWS) covers US locations only
      </DenseText>
    );
  } else if (data) {
    body = (
      <View
        className="mx-4 overflow-hidden rounded-lg bg-surface pb-2"
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      >
        <HourlyChart data={data} nowMs={nowMs} width={width > 0 ? width : windowWidth - 32} testID="hourly-chart" />
      </View>
    );
  } else if (loading || (!error && covered === null)) {
    body = (
      <DenseText className="px-4 text-label text-text-2" testID="hourly-loading">
        Loading hourly forecast…
      </DenseText>
    );
  } else {
    body = (
      <DenseText className="px-4 text-label text-text-2" testID="hourly-error">
        Hourly forecast unavailable
      </DenseText>
    );
  }

  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="Hourly forecast" />
      {body}
    </View>
  );
}

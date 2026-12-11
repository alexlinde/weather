import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';
import { StatCard } from './StatCard';
import { WindDial } from './WindDial';
import { UVBar } from './UVBar';
import { SunArc } from './SunArc';
import { roundTo, UNIT_LABELS, type Units } from '../weather.utils';

interface MeasurementGridProps {
  current: CurrentObservation;
  /** Forecast for the same location; day 0 supplies today's sunrise/sunset. */
  forecast: ForecastDay[];
  units: Units;
  testID?: string;
}

/** Half-width tiles for the station sensors that have a value (D-3: nulls are hidden). */
export function stationTiles(current: CurrentObservation, units: Units): ReactNode[] {
  const labels = UNIT_LABELS[units];
  const precipDigits = units === 'e' ? 2 : 1;
  const tiles: ReactNode[] = [];
  const add = (key: string, node: ReactNode, present: boolean) => {
    if (present) tiles.push(<View key={key} className="min-w-[44%] flex-1">{node}</View>);
  };
  add('humidity', <StatCard label="Humidity" value={roundTo(current.humidity)} unit="%" testID="stat-humidity" />, current.humidity !== null);
  add('dew', <StatCard label="Dew point" value={roundTo(current.dewPoint)} unit={labels.temp} testID="stat-dewpoint" />, current.dewPoint !== null);
  add(
    'pressure',
    <StatCard
      label="Pressure"
      value={roundTo(current.pressure, units === 'e' ? 2 : 1)}
      unit={labels.pressure}
      testID="stat-pressure"
    />,
    current.pressure !== null,
  );
  add(
    'precip',
    <StatCard
      label="Precip rate"
      value={roundTo(current.precipRate, precipDigits)}
      unit={labels.precipRate}
      sub={current.precipTotal !== null ? `Today ${roundTo(current.precipTotal, precipDigits)} ${labels.precip}` : undefined}
      testID="stat-precip"
    />,
    current.precipRate !== null,
  );
  add('solar', <StatCard label="Solar radiation" value={roundTo(current.solarRadiation)} unit="W/m²" testID="stat-solar" />, current.solarRadiation !== null);
  add('uv', <UVBar uv={current.uv} testID="stat-uv" />, current.uv !== null);
  return tiles;
}

export function MeasurementGrid({ current, forecast, units, testID }: MeasurementGridProps) {
  const today = forecast[0] ?? null;
  return (
    <View className="px-4 pb-2" testID={testID}>
      <View className="flex-row flex-wrap gap-2">
        {stationTiles(current, units)}
        <View className="w-full">
          <WindDial
            speed={roundTo(current.windSpeed)}
            gust={roundTo(current.windGust)}
            dir={current.windDir}
            units={units}
            testID="stat-wind"
          />
        </View>
        <View className="w-full">
          <SunArc sunrise={today?.sunrise ?? null} sunset={today?.sunset ?? null} testID="stat-sun" />
        </View>
      </View>
    </View>
  );
}

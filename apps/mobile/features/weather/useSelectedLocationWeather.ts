import { useLocationsStore, selectSelectedLocation, type SavedLocation } from '../locations/locations.store';
import { useWeatherStore, EMPTY_LOCATION_WEATHER, type LocationWeather } from './weather.store';
import type { Units } from './weather.utils';

export interface SelectedLocationWeather {
  location: SavedLocation;
  weather: LocationWeather;
  /**
   * Units to render `weather` with: the units the data was fetched in, or the
   * global preference if nothing has loaded yet. Right after a units toggle the
   * old data stays visible (correctly labelled) until the refetch lands.
   */
  units: Units;
}

/**
 * The selected location and its weather. Each selector returns an existing
 * object reference (or a module constant), so components re-render only when
 * the selected location's own entry changes.
 */
export function useSelectedLocationWeather(): SelectedLocationWeather {
  const location = useLocationsStore(selectSelectedLocation);
  const weather = useWeatherStore((s) => s.byLocation[location.id]) ?? EMPTY_LOCATION_WEATHER;
  const globalUnits = useWeatherStore((s) => s.units);
  return { location, weather, units: weather.units ?? globalUnits };
}

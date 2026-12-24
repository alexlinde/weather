import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { renderHook, act } from '@testing-library/react-native';
import { useSelectedLocationWeather } from './useSelectedLocationWeather';
import { useWeatherStore, EMPTY_LOCATION_WEATHER, type LocationWeather } from './weather.store';
import { useLocationsStore, makeHomeLocation, HOME_ID, type SavedLocation } from '../locations/locations.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('./weather.api');

const reno: SavedLocation = {
  id: 'reno',
  name: 'Reno',
  context: null,
  lat: 39.53,
  lon: -119.81,
  stationId: null,
  isHome: false, city: null, isCurrent: false,
};

const renoWeather: LocationWeather = {
  ...EMPTY_LOCATION_WEATHER,
  units: 'm',
  lastUpdated: 1,
};

describe('useSelectedLocationWeather', () => {
  beforeEach(() => {
    useLocationsStore.setState({ locations: [makeHomeLocation(), reno], selectedId: HOME_ID });
    useWeatherStore.setState({ units: 'e', byLocation: { reno: renoWeather } });
  });

  it('returns the selected location with empty weather and global units before any fetch', async () => {
    const { result } = await renderHook(() => useSelectedLocationWeather());
    expect(result.current.location.id).toBe(HOME_ID);
    expect(result.current.weather).toBe(EMPTY_LOCATION_WEATHER);
    expect(result.current.units).toBe('e');
  });

  it('follows the selection and reports the units the data is in', async () => {
    const { result } = await renderHook(() => useSelectedLocationWeather());
    await act(async () => {
      useLocationsStore.getState().selectLocation('reno');
    });
    expect(result.current.location).toBe(reno);
    expect(result.current.weather).toBe(renoWeather);
    expect(result.current.units).toBe('m');
  });

  it('does not re-render when another location’s weather changes', async () => {
    let renders = 0;
    await renderHook(() => {
      renders += 1;
      return useSelectedLocationWeather();
    });
    const before = renders;
    await act(async () => {
      useWeatherStore.setState((s) => ({
        byLocation: { ...s.byLocation, reno: { ...renoWeather, loading: true } },
      }));
    });
    expect(renders).toBe(before);
  });
});

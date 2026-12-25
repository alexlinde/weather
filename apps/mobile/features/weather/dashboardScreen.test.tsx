/**
 * Light render of the dashboard route (`app/index.tsx`) with its modules
 * stubbed: the layout follows the window, and the GL map survives a resize
 * across the desktop breakpoint (a remount would dispose its GL context).
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { EMPTY_LOCATION_WEATHER, ERROR_RETRY_MS, LOADING_RETRY_AFTER_MS, useWeatherStore, WEATHER_POLL_MS } from './weather.store';
import { CURRENT_ID, HOME_ID, makeDefaultLocations, useLocationsStore } from '../locations/locations.store';
import { useCurrentLocationStore } from '../locations/currentLocation.store';
import { refreshCurrentLocation } from '../locations/currentLocation';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockWindow = { width: 1280, height: 900 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWindow.width, height: mockWindow.height, scale: 2, fontScale: 1 }),
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), useIsFocused: () => true }));
jest.mock('../locations/currentLocation', () => ({ refreshCurrentLocation: jest.fn(async () => undefined) }));

const mockMap = { mounts: 0, unmounts: 0, heights: [] as number[] };
jest.mock('../radar/RadarMap', () => {
  const { useEffect: useMountEffect } = require('react');
  const { View: MockView } = require('react-native');
  return {
    dashboardRadarHeight: (_h: number, layout?: string) => (layout === 'desktop' ? 600 : 300),
    RadarMap: ({ height, testID }: { height: number; testID?: string }) => {
      mockMap.heights.push(height);
      useMountEffect(() => {
        mockMap.mounts += 1;
        return () => {
          mockMap.unmounts += 1;
        };
      }, []);
      return <MockView testID={testID} />;
    },
  };
});

function mockStub(name: string) {
  const { View: MockView } = require('react-native');
  return { [name]: ({ testID }: { testID?: string }) => <MockView testID={testID} /> };
}
jest.mock('./components/HeroModule', () => ({ ...mockStub('HeroModule'), STRIP_WIDTHS: [] }));
jest.mock('./components/TodayBlock', () => mockStub('TodayBlock'));
jest.mock('./components/ForecastList', () => mockStub('ForecastList'));
jest.mock('./components/HistoryChart', () => mockStub('HistoryChart'));
jest.mock('./components/SunMoonSection', () => mockStub('SunMoonSection'));
jest.mock('../locations/components/LocationHeader', () => {
  const { Text: MockText } = require('react-native');
  return {
    LocationHeader: ({ name, isCurrent, testID }: { name: string; isCurrent?: boolean; testID?: string }) => (
      <MockText testID={testID}>{isCurrent ? `@${name}` : name}</MockText>
    ),
  };
});
jest.mock('../alerts/components/AlertRows', () => mockStub('AlertRows'));
jest.mock('../nowcast/components/NowcastCard', () => mockStub('NowcastCard'));
jest.mock('../hourly/components/HourlySection', () => mockStub('HourlySection'));
jest.mock('./weather.api');
jest.mock('../alerts/usePointAlerts', () => ({ usePointAlerts: () => [], usePointAlertsUnavailable: () => false }));

import WeatherScreen from '../../app/index';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as weatherApi from './weather.api';
import { WEATHER_STORAGE_KEY } from './weather.store';

// The store's own fetch, before the suites below stub it.
const realFetchLocation = useWeatherStore.getState().fetchLocation;

const day: ForecastDay = {
  dayOfWeek: 'Saturday',
  validDate: '2026-12-12',
  dayIcon: 32,
  dayPhrase: 'Sunny',
  dayPrecipChance: 0,
  dayTemp: 45,
  dayHumidity: null,
  dayWindSpeed: null,
  dayWindDir: null,
  nightIcon: 31,
  nightPhrase: 'Clear',
  nightPrecipChance: 0,
  nightTemp: 22,
  nightHumidity: null,
  nightWindSpeed: null,
  nightWindDir: null,
  tempHigh: 45,
  tempLow: 22,
  sunrise: null,
  sunset: null,
  moonPhase: null,
};

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockWindow.width = 1280;
  mockMap.mounts = 0;
  mockMap.unmounts = 0;
  mockMap.heights.length = 0;
  mockPush.mockClear();
  useLocationsStore.setState({ hasHydrated: true, onboarded: true, locations: makeDefaultLocations(), selectedId: HOME_ID });
  useWeatherStore.setState({
    hasHydrated: true,
    fetchLocation: async () => {},
    byLocation: { home: { ...EMPTY_LOCATION_WEATHER, forecast: [day], units: 'e', lastUpdated: Date.now() } },
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Stubbed module ids in document order. */
function order(): string[] {
  const ids = ['location-header', 'alert-rows', 'today-block', 'forecast-list', 'radar-map', 'hourly-section', 'sun-moon'];
  return screen
    .getAllByTestId(new RegExp(`^(${ids.join('|')})$`))
    .map((el) => String(el.props.testID));
}

describe('dashboard layout', () => {
  it('desktop (web, 1280): forecast beside the top section, map below at the desktop height', async () => {
    await render(<WeatherScreen />);
    expect(within(screen.getByTestId('dashboard-top-right')).getByTestId('forecast-list')).toBeTruthy();
    expect(within(screen.getByTestId('dashboard-top-left')).getByTestId('today-block')).toBeTruthy();
    expect(order()).toEqual(['location-header', 'alert-rows', 'today-block', 'forecast-list', 'radar-map', 'hourly-section', 'sun-moon']);
    expect(mockMap.heights.at(-1)).toBe(600);
  });

  it('phone (web, 800): today’s single-column order', async () => {
    mockWindow.width = 800;
    await render(<WeatherScreen />);
    expect(screen.queryByTestId('dashboard-top-right')).toBeNull();
    expect(order()).toEqual(['location-header', 'alert-rows', 'today-block', 'radar-map', 'hourly-section', 'forecast-list', 'sun-moon']);
    expect(mockMap.heights.at(-1)).toBe(300);
  });

  it('keeps the same map instance when the window shrinks from 1280 to 800 and back', async () => {
    const { rerender } = await render(<WeatherScreen />);
    expect(screen.getByTestId('dashboard-top-right')).toBeTruthy();
    mockWindow.width = 800;
    await rerender(<WeatherScreen />);
    expect(screen.queryByTestId('dashboard-top-right')).toBeNull();
    mockWindow.width = 1280;
    await rerender(<WeatherScreen />);
    expect(screen.getByTestId('dashboard-top-right')).toBeTruthy();
    expect(mockMap.mounts).toBe(1);
    expect(mockMap.unmounts).toBe(0);
  });
});

describe('sharing', () => {
  it('web: the radar has its title, without a share button', async () => {
    await render(<WeatherScreen />);
    expect(within(screen.getByTestId('radar-header')).getByText('Radar')).toBeTruthy();
    expect(screen.queryByTestId('share-button')).toBeNull();
  });

  it('iOS: every module is shareable, the map inside its own', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await render(<WeatherScreen />);
    expect(within(screen.getByTestId('radar-header')).getByText('Radar')).toBeTruthy();
    expect(within(screen.getByTestId('radar-header')).getByLabelText('Share Radar')).toBeTruthy();
    const inside: [string, string][] = [
      ['share-current', 'today-block'],
      ['share-forecast', 'forecast-list'],
      ['share-radar', 'radar-map'],
      ['share-hourly', 'hourly-section'],
      ['share-sun-moon', 'sun-moon'],
    ];
    for (const [wrapper, content] of inside) {
      expect(within(screen.getByTestId(wrapper)).getByTestId(content)).toBeTruthy();
    }
  });
});

describe('loading screen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('offers Retry after 10 s of loading, which force-refreshes the selected location', async () => {
    const refreshSelected = jest.fn(async () => {});
    useWeatherStore.setState({
      refreshSelected,
      byLocation: { home: { ...EMPTY_LOCATION_WEATHER, loading: true } },
    });
    await render(<WeatherScreen />);
    expect(screen.getByTestId('loading-indicator')).toBeTruthy();
    expect(screen.queryByTestId('loading-retry-button')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(LOADING_RETRY_AFTER_MS - 1);
    });
    expect(screen.queryByTestId('loading-retry-button')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    fireEvent.press(screen.getByTestId('loading-retry-button'));
    expect(refreshSelected).toHaveBeenCalledTimes(1);
  });

  it('drops the Retry when loading ends and restarts the 10 s timer next time', async () => {
    useWeatherStore.setState({ byLocation: { home: { ...EMPTY_LOCATION_WEATHER, loading: true } } });
    await render(<WeatherScreen />);
    await act(async () => {
      jest.advanceTimersByTime(LOADING_RETRY_AFTER_MS);
    });
    expect(screen.getByTestId('loading-retry-button')).toBeTruthy();
    await act(async () => {
      useWeatherStore.setState({ byLocation: { home: { ...EMPTY_LOCATION_WEATHER, loading: false, error: 'down' } } });
    });
    expect(screen.getByTestId('retry-button')).toBeTruthy();
    await act(async () => {
      useWeatherStore.setState({ byLocation: { home: { ...EMPTY_LOCATION_WEATHER, loading: true } } });
    });
    expect(screen.queryByTestId('loading-retry-button')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(LOADING_RETRY_AFTER_MS);
    });
    expect(screen.getByTestId('loading-retry-button')).toBeTruthy();
  });
});

describe('periodic refresh', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('re-requests the selected location (non-forced) every 10 min while focused', async () => {
    const fetchLocation = jest.fn(async (_l: unknown, _o?: unknown) => {});
    useWeatherStore.setState({ fetchLocation });
    const { unmount } = await render(<WeatherScreen />);
    expect(fetchLocation).toHaveBeenCalledTimes(1); // the mount fetch
    await act(async () => {
      jest.advanceTimersByTime(WEATHER_POLL_MS);
    });
    expect(fetchLocation).toHaveBeenCalledTimes(2);
    expect(fetchLocation.mock.calls[1][1]).toBeUndefined();
    await unmount();
    await act(async () => {
      jest.advanceTimersByTime(WEATHER_POLL_MS * 2);
    });
    expect(fetchLocation).toHaveBeenCalledTimes(2);
  });
});

describe('error screen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('retries (non-forced) every 30 s while nothing has loaded, and stops once data arrives', async () => {
    const fetchLocation = jest.fn(async (_l: unknown, _o?: unknown) => {});
    useWeatherStore.setState({
      fetchLocation,
      byLocation: { home: { ...EMPTY_LOCATION_WEATHER, error: 'Request timed out' } },
    });
    await render(<WeatherScreen />);
    expect(screen.getByTestId('retry-button')).toBeTruthy();
    expect(screen.getByTestId('error-auto-retry-hint')).toBeTruthy();
    const afterMount = fetchLocation.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(ERROR_RETRY_MS - 1);
    });
    expect(fetchLocation).toHaveBeenCalledTimes(afterMount);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(fetchLocation).toHaveBeenCalledTimes(afterMount + 1);
    expect(fetchLocation.mock.calls[afterMount][1]).toBeUndefined();
    await act(async () => {
      useWeatherStore.setState({
        byLocation: { home: { ...EMPTY_LOCATION_WEATHER, forecast: [] as ForecastDay[], loading: true } },
      });
    });
    await act(async () => {
      jest.advanceTimersByTime(ERROR_RETRY_MS * 3);
    });
    expect(fetchLocation).toHaveBeenCalledTimes(afterMount + 1);
  });
});

describe('first run', () => {
  it('opens the home setup once when not onboarded', async () => {
    useLocationsStore.setState({ onboarded: false });
    const { rerender } = await render(<WeatherScreen />);
    expect(mockPush).toHaveBeenCalledWith('/welcome');
    await rerender(<WeatherScreen />);
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('does not open it when onboarded, or before the locations store hydrates', async () => {
    await render(<WeatherScreen />);
    useLocationsStore.setState({ hasHydrated: false, onboarded: false });
    await render(<WeatherScreen />);
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('current location without a fix', () => {
  const fetchLocation = jest.fn(async (_l: unknown, _o?: unknown) => {});
  beforeEach(() => {
    fetchLocation.mockClear();
    jest.mocked(refreshCurrentLocation).mockClear();
    useLocationsStore.setState({ selectedId: CURRENT_ID });
    useWeatherStore.setState({ fetchLocation, byLocation: {} });
  });

  it('shows the header and "Finding your location…", not an error or the weather', async () => {
    useCurrentLocationStore.setState({ permission: 'granted', checked: true, locating: true, error: null });
    await render(<WeatherScreen />);
    expect(screen.getByTestId('current-location-pending')).toBeTruthy();
    expect(screen.getByTestId('location-header')).toBeTruthy();
    expect(screen.getByTestId('current-location-locating')).toBeTruthy();
    expect(screen.queryByTestId('error-message')).toBeNull();
    expect(screen.queryByTestId('loading-indicator')).toBeNull();
    expect(screen.queryByTestId('radar-map')).toBeNull();
  });

  it('undetermined: a button that requests permission', async () => {
    useCurrentLocationStore.setState({ permission: 'undetermined', checked: true, locating: false, error: null });
    await render(<WeatherScreen />);
    await fireEvent.press(screen.getByTestId('current-location-allow'));
    expect(refreshCurrentLocation).toHaveBeenCalledWith({ prompt: true });
  });

  it('denied: "Location access is off"', async () => {
    useCurrentLocationStore.setState({ permission: 'denied', checked: true, locating: false, error: null });
    await render(<WeatherScreen />);
    expect(screen.getByTestId('current-location-denied')).toBeTruthy();
    // Web (this suite): try again; native offers Open Settings instead.
    expect(screen.getByTestId('current-location-retry')).toBeTruthy();
  });

  it('a failed fix offers a retry', async () => {
    useCurrentLocationStore.setState({ permission: 'granted', checked: true, locating: false, error: 'Could not find your location' });
    await render(<WeatherScreen />);
    expect(screen.getByTestId('current-location-failed')).toHaveTextContent('Could not find your location');
  });

  it('shows the dashboard once the current location has coordinates', async () => {
    useLocationsStore.setState({
      locations: makeDefaultLocations().map((l) => (l.id === CURRENT_ID ? { ...l, lat: 39.5, lon: -119.8 } : l)),
    });
    useWeatherStore.setState({
      byLocation: { current: { ...EMPTY_LOCATION_WEATHER, forecast: [day], units: 'e', lastUpdated: Date.now() } },
    });
    await render(<WeatherScreen />);
    expect(screen.queryByTestId('current-location-pending')).toBeNull();
    expect(screen.getByTestId('radar-map')).toBeTruthy();
  });
});

describe('header name', () => {
  const at = (context: string | null) =>
    useLocationsStore.setState({
      selectedId: CURRENT_ID,
      locations: makeDefaultLocations().map((l) => (l.id === CURRENT_ID ? { ...l, lat: 39.33, lon: -120.18, context } : l)),
    });

  it('is the place for the current location, on the loading screen and the dashboard', async () => {
    at('Truckee, California');
    useWeatherStore.setState({ byLocation: {} });
    await render(<WeatherScreen />);
    expect(screen.getByTestId('weather-loading')).toBeTruthy();
    expect(screen.getByTestId('location-header')).toHaveTextContent('@Truckee');
    await act(async () =>
      useWeatherStore.setState({
        byLocation: { current: { ...EMPTY_LOCATION_WEATHER, forecast: [day], units: 'e', lastUpdated: Date.now() } },
      }),
    );
    expect(screen.getByTestId('weather-screen')).toBeTruthy();
    expect(screen.getByTestId('location-header')).toHaveTextContent('@Truckee');
    await act(async () => at(null));
    expect(screen.getByTestId('location-header')).toHaveTextContent('@Current location');
  });

  it('is the own name of any other location', async () => {
    await render(<WeatherScreen />);
    expect(screen.getByTestId('location-header')).toHaveTextContent('Home');
  });
});

describe('offline cold start', () => {
  it('shows the restored weather with the error banner, not the full-screen error', async () => {
    const now = Date.now();
    useLocationsStore.setState({
      locations: makeDefaultLocations().map((l) => (l.id === HOME_ID ? { ...l, lat: 39.34, lon: -120.23 } : l)),
    });
    useWeatherStore.setState({ hasHydrated: false, byLocation: {}, fetchLocation: realFetchLocation });
    const current = {
      stationId: 'KCATRUCK306', neighborhood: 'Tahoe Donner', observationTime: '2026-12-12T10:00:00Z',
      observationEpoch: Math.floor(now / 1000) - 3 * 3600, lat: 39.34, lon: -120.23, temp: 30, feelsLike: 25,
      dewPoint: 20, humidity: 60, pressure: 30.1, precipRate: 0, precipTotal: 0, windSpeed: 5, windDir: 180,
      windGust: 8, uv: 1, solarRadiation: 100, units: 'e', distanceMi: null,
    };
    await AsyncStorage.setItem(
      WEATHER_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        state: {
          units: 'e',
          byLocation: {
            home: { current, forecast: [day], history: [], units: 'e', fetchedAt: now - 3 * 3600_000, coords: { lat: 39.34, lon: -120.23 } },
          },
        },
      }),
    );
    await useWeatherStore.persist.rehydrate();
    const offline = new Error('Network request failed');
    jest.mocked(weatherApi.getCurrentObservation).mockRejectedValue(offline);
    jest.mocked(weatherApi.getForecast).mockRejectedValue(offline);

    await render(<WeatherScreen />);
    // The mount fetch runs (restored data is not fresh) and fails.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(weatherApi.getCurrentObservation).toHaveBeenCalled();
    expect(screen.getByTestId('weather-screen')).toBeTruthy();
    expect(screen.getByTestId('hero-module')).toBeTruthy();
    expect(screen.getByTestId('forecast-list')).toBeTruthy();
    expect(screen.getByTestId('location-error-banner')).toHaveTextContent('Network request failed');
    expect(screen.queryByTestId('error-message')).toBeNull();
    expect(screen.queryByTestId('loading-indicator')).toBeNull();
  });
});

import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import type { CurrentObservation, NearbyStation } from '@weather-cloud/shared';
import { StationPickerScreen } from './StationPickerScreen';
import * as stationsApi from '../stations.api';
import * as weatherApi from '../../weather/weather.api';
import { HOME_ID, makeHomeLocation, useLocationsStore, type SavedLocation } from '../../locations/locations.store';
import { useWeatherStore, EMPTY_LOCATION_WEATHER } from '../../weather/weather.store';
import { APIError } from '../../../shared/lib/api-client';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: { locationId?: string } = {};
// Renders the native-header slots inline so the Done / subtitle testIDs stay queryable.
function mockStackScreen({ options }: { options?: { title?: string; headerTitle?: () => ReactNode; headerRight?: () => ReactNode } }) {
  return (
    <>
      {options?.headerTitle ? options.headerTitle() : <Text>{options?.title}</Text>}
      {options?.headerRight?.()}
    </>
  );
}

jest.mock('expo-router', () => ({
  Stack: { Screen: mockStackScreen },
  useRouter: () => ({ back: mockBack, replace: mockReplace, push: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../stations.api');
jest.mock('../../weather/weather.api');

const mockStations = jest.mocked(stationsApi);
const mockWeather = jest.mocked(weatherApi);

const NOW = 1_800_000_000_000;
const NOW_S = NOW / 1000;

const homeWithCoords: SavedLocation = { ...makeHomeLocation(), lat: 39.34, lon: -120.23 };

function station(overrides: Partial<NearbyStation> = {}): NearbyStation {
  return {
    stationId: 'KCATRUCK306',
    neighborhood: 'Tahoe Donner',
    distanceMi: 0.4,
    observationEpoch: NOW_S - 7 * 60,
    temp: 31.6,
    reporting: true,
    units: 'e',
    ...overrides,
  };
}

function obs(overrides: Partial<CurrentObservation> = {}): CurrentObservation {
  return {
    stationId: 'KCATRUCK306',
    neighborhood: 'Tahoe Donner',
    observationTime: '2027-01-15T08:00:00Z',
    observationEpoch: NOW_S - 60,
    lat: 39.34,
    lon: -120.23,
    temp: 30,
    feelsLike: 25,
    dewPoint: 20,
    humidity: 60,
    pressure: 30.1,
    precipRate: 0,
    precipTotal: 0,
    windSpeed: 5,
    windDir: 180,
    windGust: 8,
    uv: 1,
    solarRadiation: 100,
    units: 'e',
    ...overrides,
  };
}

const fetchLocation = jest.fn<(l: SavedLocation, o?: { force?: boolean }) => Promise<void>>();
const home = () => useLocationsStore.getState().locations[0];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  mockParams = { locationId: HOME_ID };
  fetchLocation.mockResolvedValue(undefined);
  useLocationsStore.setState({ locations: [homeWithCoords], selectedId: HOME_ID });
  useWeatherStore.setState({ units: 'e', byLocation: {}, fetchLocation });
  mockStations.getNearbyStations.mockResolvedValue([
    station(),
    station({ stationId: 'KCATRUCK99', neighborhood: 'Glenshire', distanceMi: 2.3, temp: 29 }),
    station({ stationId: 'KCATRUCK5', neighborhood: null, distanceMi: 3, reporting: false, observationEpoch: NOW_S - 7200 }),
  ]);
});

describe('StationPickerScreen', () => {
  it('lists nearby stations with distance, age and temperature; checks the pinned one', async () => {
    await render(<StationPickerScreen />);
    expect(screen.getByText('Weather station')).toBeTruthy();
    expect(screen.getByTestId('station-location-name')).toHaveTextContent('Home');
    await waitFor(() => expect(screen.getByTestId('station-row-KCATRUCK306')).toBeTruthy());
    expect(mockStations.getNearbyStations).toHaveBeenCalledWith(39.34, -120.23, 'e');
    expect(screen.getByTestId('station-meta-KCATRUCK306')).toHaveTextContent('0.4 mi · 7 min ago');
    expect(screen.getByTestId('station-temp-KCATRUCK306')).toHaveTextContent('32°');
    expect(screen.getByTestId('station-check-KCATRUCK306')).toBeTruthy();
    expect(screen.queryByTestId('station-check-KCATRUCK99')).toBeNull();
    expect(screen.queryByTestId('station-check-automatic')).toBeNull();
    // Not reporting: no temperature, "Not reporting" in place of the age.
    expect(screen.getByTestId('station-meta-KCATRUCK5')).toHaveTextContent('3.0 mi · Not reporting');
    expect(screen.queryByTestId('station-temp-KCATRUCK5')).toBeNull();
  });

  it('selecting a station pins it, force-refetches and closes', async () => {
    await render(<StationPickerScreen />);
    await waitFor(() => expect(screen.getByTestId('station-row-KCATRUCK99')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('station-row-KCATRUCK99'));
    expect(home().stationId).toBe('KCATRUCK99');
    expect(fetchLocation).toHaveBeenCalledWith(expect.objectContaining({ id: HOME_ID, stationId: 'KCATRUCK99' }), {
      force: true,
    });
    expect(mockBack).toHaveBeenCalled();
  });

  it('a not-reporting station is still selectable', async () => {
    await render(<StationPickerScreen />);
    await waitFor(() => expect(screen.getByTestId('station-row-KCATRUCK5')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('station-row-KCATRUCK5'));
    expect(home().stationId).toBe('KCATRUCK5');
  });

  it('the Automatic row switches to the nearest station', async () => {
    await render(<StationPickerScreen />);
    await fireEvent.press(screen.getByTestId('station-automatic'));
    expect(home().stationId).toBeNull();
    expect(fetchLocation).toHaveBeenCalledWith(expect.objectContaining({ stationId: null }), { force: true });
    expect(mockBack).toHaveBeenCalled();
  });

  it('re-picking the current station closes without a refetch', async () => {
    await render(<StationPickerScreen />);
    await waitFor(() => expect(screen.getByTestId('station-row-KCATRUCK306')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('station-row-KCATRUCK306'));
    expect(fetchLocation).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalled();
  });

  it('without coordinates: Automatic is disabled with a hint and only manual entry is offered', async () => {
    useLocationsStore.setState({ locations: [makeHomeLocation()] });
    await render(<StationPickerScreen />);
    expect(screen.getByTestId('station-automatic-hint')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('station-automatic'));
    expect(home().stationId).toBe('KCATRUCK306');
    expect(screen.queryByTestId('station-nearby')).toBeNull();
    expect(mockStations.getNearbyStations).not.toHaveBeenCalled();
    expect(screen.getByTestId('station-manual-input')).toBeTruthy();
  });

  it('shows an error with Retry, and an empty state', async () => {
    mockStations.getNearbyStations.mockRejectedValueOnce(new Error('Request timed out'));
    await render(<StationPickerScreen />);
    await waitFor(() => expect(screen.getByTestId('station-nearby-error')).toHaveTextContent('Request timed out'));
    mockStations.getNearbyStations.mockResolvedValueOnce([]);
    await fireEvent.press(screen.getByTestId('station-nearby-retry'));
    await waitFor(() => expect(screen.getByTestId('station-nearby-empty')).toBeTruthy());
  });

  it('manual entry: unknown station shows an inline error', async () => {
    mockWeather.getCurrentObservation.mockRejectedValueOnce(new APIError('No current observations', 404));
    await render(<StationPickerScreen />);
    await fireEvent.changeText(screen.getByTestId('station-manual-input'), 'kxyz123');
    await fireEvent.press(screen.getByTestId('station-manual-use'));
    await waitFor(() => expect(screen.getByTestId('station-manual-error')).toHaveTextContent('No station with that ID'));
    expect(mockWeather.getCurrentObservation).toHaveBeenCalledWith({ stationId: 'KXYZ123' }, 'e');
    expect(home().stationId).toBe('KCATRUCK306');
  });

  it('manual entry: a reporting station is pinned at once', async () => {
    mockWeather.getCurrentObservation.mockResolvedValueOnce(obs({ stationId: 'KXYZ123' }));
    await render(<StationPickerScreen />);
    await fireEvent.changeText(screen.getByTestId('station-manual-input'), ' kxyz123 ');
    await fireEvent.press(screen.getByTestId('station-manual-use'));
    await waitFor(() => expect(home().stationId).toBe('KXYZ123'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('manual entry: a stale station needs "Use anyway"', async () => {
    mockWeather.getCurrentObservation.mockResolvedValueOnce(obs({ stationId: 'KXYZ123', observationEpoch: NOW_S - 7200 }));
    await render(<StationPickerScreen />);
    await fireEvent.changeText(screen.getByTestId('station-manual-input'), 'KXYZ123');
    await fireEvent.press(screen.getByTestId('station-manual-use'));
    await waitFor(() => expect(screen.getByTestId('station-manual-warning')).toHaveTextContent('Not reporting right now'));
    expect(screen.getByTestId('station-manual-use')).toHaveTextContent('Use anyway');
    expect(home().stationId).toBe('KCATRUCK306');
    await fireEvent.press(screen.getByTestId('station-manual-use'));
    expect(home().stationId).toBe('KXYZ123');
    expect(mockWeather.getCurrentObservation).toHaveBeenCalledTimes(1);
  });

  it('manual entry: editing the ID clears the warning', async () => {
    mockWeather.getCurrentObservation.mockResolvedValueOnce(obs({ temp: null }));
    await render(<StationPickerScreen />);
    await fireEvent.changeText(screen.getByTestId('station-manual-input'), 'KXYZ123');
    await fireEvent.press(screen.getByTestId('station-manual-use'));
    await waitFor(() => expect(screen.getByTestId('station-manual-warning')).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId('station-manual-input'), 'KXYZ124');
    expect(screen.queryByTestId('station-manual-warning')).toBeNull();
    expect(screen.getByTestId('station-manual-use')).toHaveTextContent('Use');
  });

  it('shows the fallback banner when the pinned station is offline', async () => {
    useWeatherStore.setState({
      byLocation: {
        [HOME_ID]: { ...EMPTY_LOCATION_WEATHER, current: obs({ stationId: 'KCATRUCK99', fallbackFrom: 'KCATRUCK306' }) },
      },
    });
    await render(<StationPickerScreen />);
    expect(screen.getByTestId('station-fallback-banner')).toHaveTextContent(
      /KCATRUCK306 isn't reporting\. Showing KCATRUCK99 instead\.$/,
    );
  });

  it('defaults to the selected location without a param', async () => {
    const reno: SavedLocation = {
      id: 'reno',
      name: 'Reno',
      context: null,
      lat: 39.53,
      lon: -119.81,
      stationId: null,
      isHome: false,
    };
    useLocationsStore.setState({ locations: [homeWithCoords, reno], selectedId: 'reno' });
    mockParams = {};
    await render(<StationPickerScreen />);
    expect(screen.getByTestId('station-location-name')).toHaveTextContent('Reno');
    expect(screen.getByTestId('station-check-automatic')).toBeTruthy();
    await waitFor(() => expect(mockStations.getNearbyStations).toHaveBeenCalledWith(39.53, -119.81, 'e'));
  });
});

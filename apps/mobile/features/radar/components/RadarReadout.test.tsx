import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { WarningPolygon } from '../../alerts/alerts.utils';
import { useLocationsStore } from '../../locations/locations.store';
import { useWeatherStore } from '../../weather/weather.store';
import { useWarningsStore } from '../../alerts/warnings.store';
import type { RadarController } from '../RadarController';
import { defaultRadarReadoutStore } from '../radarReadout.store';
import { RadarReadout } from './RadarReadout';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const SQUARE = [
  [-97, 35],
  [-96, 35],
  [-96, 36],
  [-97, 36],
  [-97, 35],
];

const tor: WarningPolygon = {
  id: 'tor',
  event: 'Tornado Warning',
  severity: 'Extreme',
  areaDesc: 'X',
  expires: new Date(Date.now() + 1800_000).toISOString(),
  polygons: [[SQUARE]],
  parameters: { tornadoDetection: 'RADAR INDICATED', maxHailSize: '1.00' },
};

const controller = {
  camera: { zoom: 7 },
  sampleAt: () => null,
  onViewChange: () => () => {},
} as unknown as RadarController;

beforeEach(() => {
  useWarningsStore.setState({ enabled: true, warnings: [tor] });
  defaultRadarReadoutStore.setState({ pin: null, hover: null });
});

describe('RadarReadout warnings', () => {
  it('lists the warnings containing the pin', async () => {
    defaultRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout-warning-0-event').props.children).toMatch(
      /^Tornado Warning · until /,
    );
    expect(screen.getByTestId('radar-readout-warning-0-details').props.children).toBe(
      'Tornado radar indicated · Hail 1.00 in',
    );
  });

  it('shows no warning line outside polygons or when warnings are off', async () => {
    defaultRadarReadoutStore.getState().setPin({ lng: -90, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.queryByTestId('radar-readout-warning-0')).toBeNull();
    await screen.unmount();

    useWarningsStore.setState({ enabled: false });
    defaultRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout')).toBeTruthy();
    expect(screen.queryByTestId('radar-readout-warning-0')).toBeNull();
  });
});

describe('RadarReadout layout', () => {
  it('lifts the pin card above floating controls via bottomInset', async () => {
    defaultRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} bottomInset={120} />);
    expect(screen.getByTestId('radar-readout').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ bottom: 128 })]),
    );
  });

  it('defaults to an 8px bottom offset', async () => {
    defaultRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ bottom: 8 })]),
    );
  });
});

describe('RadarReadout precision', () => {
  it('uses 2-decimal coordinates and 1-decimal distance under 10 mi', async () => {
    useLocationsStore.setState({
      locations: [{ id: 'home', name: 'Home', context: null, lat: 35.5, lon: -96.5, stationId: null, isHome: true, city: null, isCurrent: false }],
      selectedId: 'home',
    });
    defaultRadarReadoutStore.getState().setPin({ lng: -96.4, lat: 35.55 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout-coords').props.children).toBe('35.55, -96.40');
    expect(screen.getByTestId('radar-readout-distance').props.children).toMatch(/^\d\.\d mi /);
  });

  it('uses whole miles at 10 mi and beyond', async () => {
    useLocationsStore.setState({
      locations: [{ id: 'home', name: 'Home', context: null, lat: 35.5, lon: -96.5, stationId: null, isHome: true, city: null, isCurrent: false }],
      selectedId: 'home',
    });
    defaultRadarReadoutStore.getState().setPin({ lng: -95.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout-distance').props.children).toMatch(/^\d+ mi /);
    expect(screen.getByTestId('radar-readout-distance').props.children).not.toMatch(/\./);
  });
  it('uses kilometers when units are Metric', async () => {
    useWeatherStore.setState({ units: 'm' });
    useLocationsStore.setState({
      locations: [{ id: 'home', name: 'Home', context: null, lat: 35.5, lon: -96.5, stationId: null, isHome: true, city: null, isCurrent: false }],
      selectedId: 'home',
    });
    defaultRadarReadoutStore.getState().setPin({ lng: -95.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout-distance').props.children).toMatch(/^\d+ km E of Home$/);
    useWeatherStore.setState({ units: 'e' });
  });
});

describe('RadarReadout pin card actions', () => {
  it('centers on and clears the pin', async () => {
    useWarningsStore.setState({ enabled: false, warnings: [] });
    defaultRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    const onCenter = jest.fn();
    await render(<RadarReadout controller={controller} frameIndex={0} pinActions={{ onCenter }} />);
    expect(screen.queryByTestId('radar-readout-close')).toBeNull();
    expect(screen.queryByTestId('radar-readout-measure')).toBeNull();
    await fireEvent.press(screen.getByTestId('radar-readout-center'));
    expect(onCenter).toHaveBeenCalledWith({ lng: -96.5, lat: 35.5 });
    await fireEvent.press(screen.getByTestId('radar-readout-clear'));
    expect(defaultRadarReadoutStore.getState().pin).toBeNull();
  });

  it('offers Measure only when the hook is provided', async () => {
    defaultRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(
      <RadarReadout controller={controller} frameIndex={0} pinActions={{ onCenter: jest.fn(), onMeasure: jest.fn() }} />,
    );
    expect(screen.getByTestId('radar-readout-measure')).toBeTruthy();
  });
});

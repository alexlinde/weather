import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import * as api from '../hourly.api';
import { __resetHourlyRequestsForTests, useHourlyStore } from '../hourly.store';
import { FIXTURE_NOW, makeHourly } from '../hourly.fixture';
import { HourlySection } from './HourlySection';
import { HourlyChart } from './HourlyChart';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../hourly.api');
const mockApi = jest.mocked(api);

const props = {
  locationId: 'home',
  lat: 39.3655,
  lon: -120.1571,
  units: 'e' as const,
  stationId: 'KCATRUCK306',
  nowMs: FIXTURE_NOW,
  testID: 'hourly-section',
};

describe('HourlySection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetHourlyRequestsForTests();
    useHourlyStore.setState({ byLocation: {} });
  });

  it('fetches and renders the chart with readout, legend and sources', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await render(<HourlySection {...props} />);
    expect(await screen.findByTestId('hourly-chart')).toBeTruthy();
    expect(mockApi.getHourly).toHaveBeenCalledWith({ lat: 39.3655, lon: -120.1571, units: 'e', stationId: 'KCATRUCK306' });
    expect(screen.getByText('NWS hourly')).toBeTruthy();
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent('Now · 12 PM');
    expect(screen.getByTestId('hourly-source')).toHaveTextContent('NWS REV · updated 3:30 AM');
    expect(screen.queryByTestId('hourly-observed-source')).toBeNull(); // station id is in the dashboard header
    expect(screen.getByTestId('hourly-legend')).toHaveTextContent(/^NWS.*Temp.*Dew pt.*Rain.*Snow/);
  });

  it('says when the location is outside NWS coverage', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: false, data: null });
    await render(<HourlySection {...props} lat={51.5} lon={-0.12} />);
    expect(await screen.findByTestId('hourly-outside')).toHaveTextContent('NWS hourly covers US locations only');
  });

  it('shows one line when NWS is unavailable', async () => {
    mockApi.getHourly.mockRejectedValue(new Error('HTTP 502'));
    await render(<HourlySection {...props} />);
    expect(await screen.findByTestId('hourly-error')).toHaveTextContent('NWS hourly unavailable');
  });

  it('is hidden without coordinates', async () => {
    await render(<HourlySection {...props} lat={null} lon={null} />);
    expect(screen.queryByTestId('hourly-section')).toBeNull();
    expect(mockApi.getHourly).not.toHaveBeenCalled();
  });
});

describe('HourlyChart', () => {
  const width = 358;
  // Plot: left pad 40, right pad 8 → 310 pt over 60 hour steps.
  const xFor = (i: number) => 40 + (i / 60) * 310;

  it('draws NWS and observed series, precipitation as rain and snow, and the now marker', async () => {
    await render(<HourlyChart data={makeHourly()} nowMs={FIXTURE_NOW} width={width} />);
    for (const id of ['hourly-nws-temp', 'hourly-nws-dew', 'hourly-obs-temp', 'hourly-obs-dew', 'hourly-now']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
    // Slots: 0 = 08Z. Rain 18Z–00Z (slots 10–15), snow 00Z–06Z (slots 16–21).
    expect(screen.getByTestId('hourly-rain-10')).toBeTruthy();
    expect(screen.getByTestId('hourly-snow-16')).toBeTruthy();
    expect(screen.queryByTestId('hourly-rain-16')).toBeNull();
    expect(screen.getByTestId('hourly-obs-precip-12')).toBeTruthy();
    expect(screen.queryByTestId('hourly-cursor')).toBeNull();
  });

  it('scrubs to an hour and shows forecast, observed and the difference', async () => {
    await render(<HourlyChart data={makeHourly()} nowMs={FIXTURE_NOW} width={width} />);
    // Slot 4 = 12Z = 4 AM PST, observed and NWS.
    await fireEvent(screen.getByTestId('hourly-scrub'), 'responderGrant', { nativeEvent: { locationX: xFor(4) } });
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent('Sat · 4 AM');
    expect(screen.getByTestId('hourly-readout-temp')).toHaveTextContent('Tempobs 21° · NWS 24° (\u22123°)');
    expect(screen.getByTestId('hourly-cursor')).toBeTruthy();
    await fireEvent(screen.getByTestId('hourly-scrub'), 'responderMove', { nativeEvent: { locationX: xFor(30) } });
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent('Sun · 6 AM');
    expect(screen.getByTestId('hourly-readout-temp')).toHaveTextContent('TempNWS 37°');
  });

  it('says when no hours fall in the window', async () => {
    await render(<HourlyChart data={makeHourly({ hours: [] })} nowMs={FIXTURE_NOW} width={width} />);
    expect(screen.getByTestId('hourly-no-window')).toBeTruthy();
  });
});

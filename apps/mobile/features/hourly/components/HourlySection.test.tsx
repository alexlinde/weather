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
jest.mock('../../../shared/lib/haptics', () => ({ hapticTick: jest.fn(), hapticMark: jest.fn(), hapticPin: jest.fn() }));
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

  it('fetches and renders the time line above the chart, the table below it, and the source (no legend)', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: true, data: makeHourly() });
    await render(<HourlySection {...props} />);
    expect(await screen.findByTestId('hourly-chart')).toBeTruthy();
    expect(mockApi.getHourly).toHaveBeenCalledWith({ lat: 39.3655, lon: -120.1571, units: 'e', stationId: 'KCATRUCK306' });
    expect(screen.getByText('Hourly forecast')).toBeTruthy();
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent('Sat 12 PM · now');
    expect(screen.getByTestId('hourly-source')).toHaveTextContent('NWS REV · updated 3:30 AM');
    expect(screen.queryByTestId('hourly-observed-source')).toBeNull(); // station id is in the dashboard header
    expect(screen.queryByTestId('hourly-legend')).toBeNull();
  });

  it('says when the location is outside NWS coverage', async () => {
    mockApi.getHourly.mockResolvedValue({ covered: false, data: null });
    await render(<HourlySection {...props} lat={51.5} lon={-0.12} />);
    expect(await screen.findByTestId('hourly-outside')).toHaveTextContent('Hourly forecast (NWS) covers US locations only');
  });

  it('shows one line when NWS is unavailable', async () => {
    mockApi.getHourly.mockRejectedValue(new Error('HTTP 502'));
    await render(<HourlySection {...props} />);
    expect(await screen.findByTestId('hourly-error')).toHaveTextContent('Hourly forecast unavailable');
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
  const touch = (event: 'responderGrant' | 'responderMove' | 'responderRelease' | 'responderTerminate', x: number, y = 100) =>
    fireEvent(screen.getByTestId('hourly-scrub'), event, { nativeEvent: { locationX: x, pageX: x + 16, pageY: y } });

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

  it('scrubs to an hour and shows forecast and observed (no Δ column)', async () => {
    await render(<HourlyChart data={makeHourly()} nowMs={FIXTURE_NOW} width={width} />);
    // Slot 4 = 12Z = 4 AM PST, observed and NWS.
    await touch('responderGrant', xFor(4));
    expect(screen.queryByTestId('hourly-cursor')).toBeNull(); // nothing yet: this may be a page scroll
    await touch('responderRelease', xFor(4));
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent('Sat 4 AM · 8 h ago');
    expect(screen.getByTestId('hourly-readout-temp-obs')).toHaveTextContent('21°');
    expect(screen.getByTestId('hourly-readout-temp-nws')).toHaveTextContent('24°');
    expect(screen.queryByTestId('hourly-readout-temp-delta')).toBeNull();
    expect(screen.getByTestId('hourly-readout-precip-nws')).toHaveTextContent(/in$/);
    expect(screen.getByTestId('hourly-cursor')).toBeTruthy();
    await touch('responderGrant', xFor(4));
    await touch('responderMove', xFor(30));
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent('Sun 6 AM · in 18 h');
    expect(screen.getByTestId('hourly-readout-temp-nws')).toHaveTextContent('37°');
    expect(screen.getByTestId('hourly-readout-temp-obs')).toHaveTextContent('');
    expect(screen.getByTestId('hourly-readout-nws')).toHaveTextContent(/NWS|%/);
    expect(screen.getByTestId('hourly-scrub').props.accessibilityValue.text).toMatch(/^Sunday 6 AM, in 18 hours\./);
  });

  it('keeps the hour on a vertical swipe, even one that drifts sideways or that the page takes over', async () => {
    await render(<HourlyChart data={makeHourly()} nowMs={FIXTURE_NOW} width={width} />);
    await touch('responderGrant', xFor(30));
    await touch('responderRelease', xFor(30));
    const title = 'Sun 6 AM · in 18 h';
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent(title);
    await touch('responderGrant', xFor(10), 100);
    await touch('responderMove', xFor(10) + 4, 130);
    await touch('responderMove', xFor(20), 180);
    await touch('responderRelease', xFor(20), 180);
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent(title);
    await touch('responderGrant', xFor(10), 100);
    await touch('responderTerminate', xFor(10), 104);
    expect(screen.getByTestId('hourly-readout-title')).toHaveTextContent(title);
  });

  it('ticks per hour while scrubbing and marks now / midnight; the chart layer stays mounted', async () => {
    const haptics = jest.requireMock('../../../shared/lib/haptics') as { hapticTick: jest.Mock; hapticMark: jest.Mock };
    haptics.hapticTick.mockClear();
    haptics.hapticMark.mockClear();
    await render(<HourlyChart data={makeHourly()} nowMs={FIXTURE_NOW} width={width} />);
    const chart = screen.getByTestId('hourly-svg');
    await touch('responderGrant', xFor(18));
    await touch('responderMove', xFor(14));
    expect(haptics.hapticTick).toHaveBeenCalledTimes(1);
    await touch('responderMove', xFor(14));
    expect(haptics.hapticTick).toHaveBeenCalledTimes(1); // same hour: nothing
    await touch('responderMove', xFor(24));
    expect(haptics.hapticMark).toHaveBeenCalledTimes(1); // Sun midnight
    await touch('responderMove', xFor(11));
    expect(haptics.hapticMark).toHaveBeenCalledTimes(2); // passed now
    expect(screen.getByTestId('hourly-svg')).toBe(chart);
    expect(screen.getByTestId('hourly-cursor')).toBeTruthy();
  });

  it('drops the Obs column when there is no observed overlay', async () => {
    await render(<HourlyChart data={makeHourly({ observed: null })} nowMs={FIXTURE_NOW} width={width} />);
    expect(screen.getByTestId('hourly-readout-temp-nws')).toHaveTextContent('28°');
    expect(screen.queryByTestId('hourly-readout-temp-obs')).toBeNull();
    expect(screen.queryByTestId('hourly-readout-temp-delta')).toBeNull();
  });

  it('says when no hours fall in the window', async () => {
    await render(<HourlyChart data={makeHourly({ hours: [] })} nowMs={FIXTURE_NOW} width={width} />);
    expect(screen.getByTestId('hourly-no-window')).toBeTruthy();
  });
});

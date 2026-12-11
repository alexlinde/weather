import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import * as api from '../nowcast.api';
import { useNowcastStore, __resetNowcastRequestsForTests } from '../nowcast.store';
import { makeNowcast } from '../nowcast.fixture';
import { NowcastCard } from './NowcastCard';

jest.mock('../nowcast.api');
const mockApi = jest.mocked(api);

describe('NowcastCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetNowcastRequestsForTests();
    useNowcastStore.setState({ byLocation: {} });
  });

  it('renders the summary on one line, the bars, and no radar age', async () => {
    mockApi.getNowcast.mockResolvedValue(makeNowcast());
    await render(<NowcastCard locationId="home" lat={38.5} lon={-98} testID="nowcast-card" />);
    expect(await screen.findByTestId('nowcast-summary')).toHaveTextContent('Rain starting in ~13 min');
    expect(screen.getByTestId('nowcast-summary').props.numberOfLines).toBe(1);
    // The summary already names the type; the radar age lives on the timeline.
    expect(screen.queryByTestId('nowcast-precip-type')).toBeNull();
    expect(screen.queryByText(/ago|just now/)).toBeNull();
    expect(screen.getByTestId('nowcast-chart')).toBeTruthy();
    expect(screen.queryByTestId('nowcast-bar-0')).toBeNull(); // dry now
    expect(screen.getByTestId('nowcast-bar-15')).toBeTruthy();
    expect(screen.getByTestId('nowcast-bar-60')).toBeTruthy();
    expect(mockApi.getNowcast).toHaveBeenCalledWith(38.5, -98);
  });

  it('appends the precip type when the summary does not name it', async () => {
    mockApi.getNowcast.mockResolvedValue(
      makeNowcast({ precip_type: 'snow', summary: 'Precipitation starting in ~10 min' }),
    );
    await render(<NowcastCard locationId="home" lat={38.5} lon={-98} testID="nowcast-card" />);
    expect(await screen.findByTestId('nowcast-precip-type')).toHaveTextContent('· Snow');
  });

  it('renders a dry forecast without bars or type', async () => {
    mockApi.getNowcast.mockResolvedValue(
      makeNowcast({
        steps: Array.from({ length: 13 }, (_, i) => ({
          minutes: i * 5,
          dbz: null,
          probability: 0,
          intensity: 'none' as const,
        })),
        precip_type: null,
        summary: 'No precipitation expected in the next hour',
      }),
    );
    await render(<NowcastCard locationId="home" lat={38.5} lon={-98} testID="nowcast-card" />);
    expect(await screen.findByText('No precipitation expected in the next hour')).toBeTruthy();
    expect(screen.queryByTestId('nowcast-precip-type')).toBeNull();
    expect(screen.queryByTestId('nowcast-bar-30')).toBeNull();
  });

  it('is hidden without coordinates', async () => {
    await render(<NowcastCard locationId="home" lat={null} lon={null} testID="nowcast-card" />);
    expect(screen.queryByTestId('nowcast-card')).toBeNull();
    expect(mockApi.getNowcast).not.toHaveBeenCalled();
  });

  it('shows an unavailable state on error', async () => {
    mockApi.getNowcast.mockRejectedValue(new Error('No motion field yet'));
    await render(<NowcastCard locationId="home" lat={38.5} lon={-98} testID="nowcast-card" />);
    expect(await screen.findByTestId('nowcast-error')).toBeTruthy();
  });

  it('refetches on location change', async () => {
    mockApi.getNowcast.mockResolvedValue(makeNowcast());
    const { rerender } = await render(<NowcastCard locationId="home" lat={38.5} lon={-98} />);
    await waitFor(() => expect(mockApi.getNowcast).toHaveBeenCalledTimes(1));
    await rerender(<NowcastCard locationId="loc_2" lat={40} lon={-105} />);
    await waitFor(() => expect(mockApi.getNowcast).toHaveBeenCalledWith(40, -105));
  });

  it('polls for a new radar frame', async () => {
    jest.useFakeTimers();
    try {
      mockApi.getNowcast.mockResolvedValue(makeNowcast());
      mockApi.getLatestFrameTimestamp.mockResolvedValue('2026-12-09T20:16:40Z');
      await render(<NowcastCard locationId="home" lat={38.5} lon={-98} />);
      await waitFor(() => expect(mockApi.getNowcast).toHaveBeenCalledTimes(1));
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(mockApi.getLatestFrameTimestamp).toHaveBeenCalled());
      await waitFor(() => expect(mockApi.getNowcast).toHaveBeenCalledTimes(2));
    } finally {
      jest.useRealTimers();
    }
  });
});

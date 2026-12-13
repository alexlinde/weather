import { describe, it, expect } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import type { HistoryDay } from '@weather-cloud/shared';

import { HistoryChart } from './HistoryChart';

const day = (date: string, hi: number, lo: number, precip: number): HistoryDay => ({
  date,
  tempHigh: hi,
  tempLow: lo,
  tempAvg: null,
  precipTotal: precip,
  humidityHigh: null,
  humidityLow: null,
  windSpeedAvg: null,
  windSpeedHigh: null,
  pressureMax: null,
  pressureMin: null,
});

const history = [
  day('2026-12-06', 41, 22, 0),
  day('2026-12-07', 44, 25, 0.12),
  day('2026-12-08', 38, 20, 0),
  day('2026-12-09', 36, 18, 0.4),
  day('2026-12-10', 40, 21, 0),
  day('2026-12-11', 45, 26, 0),
  day('2026-12-12', 47, 28, 0),
];

describe('HistoryChart', () => {
  it('sizes the chart to the window minus margins until laid out', async () => {
    await render(<HistoryChart history={history} currentTemp={39} units="e" testID="history-chart" />);
    const { width } = Dimensions.get('window');
    expect(screen.getByTestId('history-svg').props.width).toBe(width - 32);
  });

  it('follows its container width once measured (a column on the desktop layout)', async () => {
    await render(<HistoryChart history={history} currentTemp={39} units="e" testID="history-chart" />);
    await act(async () => {
      fireEvent(screen.getByTestId('history-chart-box'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 592, height: 160 } },
      });
    });
    expect(screen.getByTestId('history-svg').props.width).toBe(592);
  });

  it('renders nothing without data', async () => {
    await render(<HistoryChart history={[]} currentTemp={null} units="e" testID="history-chart" />);
    expect(screen.queryByTestId('history-chart')).toBeNull();
  });
});

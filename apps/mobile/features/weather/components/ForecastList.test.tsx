import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { ForecastList } from './ForecastList';

const fd = (date: string, dow: string, hi: number | null, lo: number, precip: number | null): ForecastDay => ({
  dayOfWeek: dow,
  validDate: date,
  dayIcon: hi === null ? null : 32,
  dayPhrase: hi === null ? null : 'Sunny',
  dayPrecipChance: hi === null ? null : precip,
  dayTemp: hi,
  dayHumidity: null,
  dayWindSpeed: null,
  dayWindDir: null,
  nightIcon: 31,
  nightPhrase: 'Clear',
  nightPrecipChance: precip,
  nightTemp: lo,
  nightHumidity: null,
  nightWindSpeed: null,
  nightWindDir: null,
  tempHigh: hi,
  tempLow: lo,
  sunrise: null,
  sunset: null,
  moonPhase: null,
});

describe('ForecastList', () => {
  const days = [fd('d0', 'Friday', null, 20, 10), fd('d1', 'Saturday', 50, 30, 40), fd('d2', 'Sunday', 40, 10, 5)];

  it('renders one row per day, Today first', async () => {
    await render(<ForecastList forecast={days} />);
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Sat')).toBeTruthy();
    expect(screen.getByTestId('forecast-row-d2')).toBeTruthy();
  });

  it('shows precip only when >= 20 %', async () => {
    await render(<ForecastList forecast={days} />);
    expect(screen.getByTestId('forecast-precip-d1')).toHaveTextContent('40%');
    expect(screen.getByTestId('forecast-precip-d2')).toHaveTextContent('');
  });

  it('positions bars on the shared scale', async () => {
    await render(<ForecastList forecast={days} />);
    // scale 10..50: Saturday 30..50 → left 50 %, width 50 %
    expect(screen.getByTestId('forecast-bar-fill-d1')).toHaveStyle({ left: '50%', width: '50%' });
    expect(screen.getByTestId('forecast-bar-fill-d2')).toHaveStyle({ left: '0%', width: '75%' });
  });
});

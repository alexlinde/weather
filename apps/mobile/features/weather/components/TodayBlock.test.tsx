import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { TodayBlock } from './TodayBlock';

const today: ForecastDay = {
  dayOfWeek: 'Friday',
  validDate: '2026-12-11',
  dayIcon: 32,
  dayPhrase: 'Sunny',
  dayPrecipChance: 0,
  dayTemp: 40,
  dayHumidity: 50,
  dayWindSpeed: 5,
  dayWindDir: 'W',
  nightIcon: 16,
  nightPhrase: 'Snow showers',
  nightPrecipChance: 20,
  nightTemp: 20,
  nightHumidity: 60,
  nightWindSpeed: 3,
  nightWindDir: 'N',
  tempHigh: 40,
  tempLow: 20,
  sunrise: '2026-12-11T07:10:50-0800',
  sunset: '2026-12-11T16:37:30-0800',
  moonPhase: 'Waxing Crescent',
  moonrise: '2026-12-11T11:02:00-0800',
  moonset: null,
};

describe('TodayBlock', () => {
  it('shows phrases with precip, sunrise/sunset and the moon line', async () => {
    await render(<TodayBlock today={today} nowcast={<Text testID="nc">nc</Text>} />);
    expect(screen.getByTestId('today-phrases')).toHaveTextContent('Today Sunny.  Tonight Snow showers 20%');
    expect(screen.getByTestId('today-sunrise')).toHaveTextContent(/7:10 AM$/);
    expect(screen.getByTestId('today-sunset')).toHaveTextContent(/4:37 PM$/);
    expect(screen.getByTestId('today-moonrise')).toHaveTextContent(/11:02 AM$/);
    expect(screen.getByTestId('today-no-moonset')).toHaveTextContent('no moonset today');
    expect(screen.getByTestId('today-moon-phase')).toHaveTextContent('Waxing Crescent');
    expect(screen.getByTestId('nc')).toBeTruthy();
  });

  it('never shows day length', async () => {
    await render(<TodayBlock today={today} />);
    expect(screen.queryByText(/Day length|\dh \d+m/)).toBeNull();
  });

  it('hides the moon line when the backend has no moon fields', async () => {
    const { moonrise: _r, moonset: _s, ...old } = today;
    await render(<TodayBlock today={old} />);
    expect(screen.queryByTestId('today-moon')).toBeNull();
  });
});

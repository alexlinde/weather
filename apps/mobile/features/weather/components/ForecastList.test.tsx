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

  it('renders one row per day with 3-letter day names (the first row is today; spoken as "Today")', async () => {
    await render(<ForecastList forecast={days} />);
    expect(screen.queryByText('Today')).toBeNull();
    expect(screen.getByTestId(`forecast-row-${days[0].validDate}`).props.accessibilityLabel).toMatch(/^Today, /);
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

describe('ForecastList amounts', () => {
  it('splits the day total into rain and snow columns, units in the header, blank when none', async () => {
    const days = [
      { ...fd('2026-12-11', 'Friday', 40, 30, null), rain: 0.29, snow: 0 },
      { ...fd('2026-12-12', 'Saturday', 38, 28, null), rain: 0, snow: 2.3 },
    ];
    await render(<ForecastList forecast={days} units="e" />);
    expect(screen.getByTestId('forecast-rain-2026-12-11')).toHaveTextContent('0.29');
    expect(screen.getByTestId('forecast-snow-2026-12-11')).toHaveTextContent('');
    expect(screen.getByTestId('forecast-snow-2026-12-12')).toHaveTextContent('2.3');
    expect(screen.getByTestId('forecast-amount-units')).toHaveTextContent('rain in · snow in');
  });

  it('labels metric columns mm and cm', async () => {
    await render(<ForecastList forecast={[{ ...fd('2026-12-11', 'Friday', 5, -1, null), rain: 6.51, snow: 1.9 }]} units="m" />);
    expect(screen.getByTestId('forecast-rain-2026-12-11')).toHaveTextContent('6.5');
    expect(screen.getByTestId('forecast-amount-units')).toHaveTextContent('rain mm · snow cm');
  });

  it('keeps negative temps on one line with tabular figures', async () => {
    await render(<ForecastList forecast={[fd('n0', 'Monday', -5, -12, 10)]} />);
    const low = screen.getByText('-12\u00b0');
    expect(low.props.numberOfLines).toBe(1);
    expect(JSON.stringify(low.props.style)).toContain('tabular-nums');
  });

  it('keeps the rain/snow header cells in the same columns as their values', async () => {
    await render(<ForecastList forecast={[fd('d1', 'Saturday', 50, 30, 40)]} />);
    expect(screen.getByLabelText('Rain, in').props.className).toContain('w-9');
    expect(screen.getByLabelText('Snow, in').props.className).toContain('w-8');
    expect(screen.getByTestId('forecast-rain-d1').props.className).toContain('w-9');
    expect(screen.getByTestId('forecast-snow-d1').props.className).toContain('w-8');
  });
});

describe('ForecastList alignment', () => {
  it('right-aligns the precip, rain and snow columns and their headers', async () => {
    const d = { ...fd('2026-12-11', 'Friday', 40, 30, 60), rain: 0.29, snow: 1.2 };
    await render(<ForecastList forecast={[d]} units="e" />);
    for (const id of ['forecast-precip-', 'forecast-rain-', 'forecast-snow-']) {
      expect(screen.getByTestId(`${id}2026-12-11`).props.className).toMatch(/text-right/);
    }
  });
});

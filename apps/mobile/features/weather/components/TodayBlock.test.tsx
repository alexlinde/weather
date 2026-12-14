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

const tomorrow: ForecastDay = { ...today, validDate: '2026-12-12', dayOfWeek: 'Saturday', dayIcon: 30, dayPhrase: 'Partly Cloudy', dayPrecipChance: 10, tempHigh: 44 };
const NOON = Date.parse('2026-12-11T12:00:00-08:00');
const EVENING = Date.parse('2026-12-11T18:00:00-08:00');

describe('TodayBlock', () => {
  it('shows Today + Tonight rows on columns before sunset, then the nowcast (no sun/moon times)', async () => {
    await render(<TodayBlock forecast={[today, tomorrow]} now={NOON} nowcast={<Text testID="nc">nc</Text>} />);
    expect(screen.getByTestId('today-row-today-phrase')).toHaveTextContent('Sunny');
    expect(screen.getByTestId('today-row-today-precip')).toHaveTextContent('');
    expect(screen.getByTestId('today-row-today-temp')).toHaveTextContent('H 40°');
    expect(screen.getByTestId('today-row-tonight-phrase')).toHaveTextContent('Snow showers');
    expect(screen.getByTestId('today-row-tonight-precip')).toHaveTextContent('20%');
    expect(screen.getByTestId('today-row-tonight-temp')).toHaveTextContent('L 20°');
    expect(screen.queryByTestId('today-row-tomorrow')).toBeNull();
    expect(screen.queryByTestId('today-astro')).toBeNull();
    expect(screen.queryByText(/7:10/)).toBeNull();
    expect(screen.getByTestId('nc')).toBeTruthy();
  });

  it('switches to Tonight + tomorrow (day name) after sunset', async () => {
    await render(<TodayBlock forecast={[today, tomorrow]} now={EVENING} />);
    expect(screen.queryByTestId('today-row-today')).toBeNull();
    expect(screen.getByTestId('today-row-tonight')).toBeTruthy();
    expect(screen.getByTestId('today-row-tomorrow-phrase')).toHaveTextContent('Partly Cloudy');
    expect(screen.getByTestId('today-row-tomorrow-temp')).toHaveTextContent('H 44°');
    // Day name, not "Tomorrow" (truncated in the label column on iOS); spoken in full.
    const label = screen.getByTestId('today-row-tomorrow-label');
    expect(label).toHaveTextContent(tomorrow.dayOfWeek.slice(0, 3));
    expect(label.props.accessibilityLabel).toBe(tomorrow.dayOfWeek);
  });

  it('never shows day length', async () => {
    await render(<TodayBlock forecast={[today]} now={NOON} />);
    expect(screen.queryByText(/Day length|\dh \d+m/)).toBeNull();
  });
});

describe('TodayBlock amounts', () => {
  it('shows one amount per row after the precip %: snow (range) over rain, unit in the accessibility label', async () => {
    const wet: ForecastDay = { ...today, dayRain: 0.27, daySnow: 0, nightRain: 0.1, nightSnow: 1.4, nightSnowRange: '1-3' };
    await render(<TodayBlock forecast={[wet]} now={NOON} units="e" />);
    expect(screen.getByTestId('today-row-today-amount')).toHaveTextContent(/0\.27$/);
    expect(screen.getByTestId('today-row-today-amount-rain', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('today-row-tonight-amount')).toHaveTextContent(/1–3$/);
    expect(screen.getByTestId('today-row-tonight-amount-snow', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('today-row-tonight-amount').props.accessibilityLabel).toBe('snow 1–3 in');
  });

  it('leaves the amount blank on a dry part', async () => {
    await render(<TodayBlock forecast={[today]} now={NOON} />);
    expect(screen.getByTestId('today-row-today-amount')).toHaveTextContent('');
  });
});

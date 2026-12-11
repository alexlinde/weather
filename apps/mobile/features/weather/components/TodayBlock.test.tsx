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

const tomorrow: ForecastDay = { ...today, validDate: '2026-12-12', dayIcon: 30, dayPhrase: 'Partly Cloudy', dayPrecipChance: 10, tempHigh: 44 };
const NOON = Date.parse('2026-12-11T12:00:00-08:00');
const EVENING = Date.parse('2026-12-11T18:00:00-08:00');

describe('TodayBlock', () => {
  it('shows Today + Tonight rows on columns before sunset, then the sun/moon grid and the nowcast', async () => {
    await render(<TodayBlock forecast={[today, tomorrow]} now={NOON} nowcast={<Text testID="nc">nc</Text>} />);
    expect(screen.getByTestId('today-row-today-phrase')).toHaveTextContent('Sunny');
    expect(screen.getByTestId('today-row-today-precip')).toHaveTextContent('');
    expect(screen.getByTestId('today-row-today-temp')).toHaveTextContent('H 40°');
    expect(screen.getByTestId('today-row-tonight-phrase')).toHaveTextContent('Snow showers');
    expect(screen.getByTestId('today-row-tonight-precip')).toHaveTextContent('20%');
    expect(screen.getByTestId('today-row-tonight-temp')).toHaveTextContent('L 20°');
    expect(screen.queryByTestId('today-row-tomorrow')).toBeNull();
    expect(screen.getByTestId('today-sunrise')).toHaveTextContent(/7:10 AM$/);
    expect(screen.getByTestId('today-sunset')).toHaveTextContent(/4:37 PM$/);
    expect(screen.getByTestId('today-moonrise')).toHaveTextContent(/11:02 AM$/);
    expect(screen.getByTestId('nc')).toBeTruthy();
  });

  it('switches to Tonight + Tomorrow after sunset', async () => {
    await render(<TodayBlock forecast={[today, tomorrow]} now={EVENING} />);
    expect(screen.queryByTestId('today-row-today')).toBeNull();
    expect(screen.getByTestId('today-row-tonight')).toBeTruthy();
    expect(screen.getByTestId('today-row-tomorrow-phrase')).toHaveTextContent('Partly Cloudy');
    expect(screen.getByTestId('today-row-tomorrow-temp')).toHaveTextContent('H 44°');
  });

  it('shows a dash (no sentence) for a missing moon event, the phase in sentence case and its glyph', async () => {
    await render(<TodayBlock forecast={[today]} now={NOON} />);
    expect(screen.getByTestId('today-moonset')).toHaveTextContent(/—$/);
    expect(screen.getByTestId('today-moonset').props.accessibilityLabel).toBe('No moonset today');
    expect(screen.queryByText(/no moonset/i)).toBeNull();
    expect(screen.getByTestId('today-moon-phase')).toHaveTextContent('Waxing crescent');
    // moon-waxing-crescent glyph, not a fixed crescent
    expect(screen.getByTestId('today-moon-glyph', { includeHiddenElements: true })).toHaveTextContent(String.fromCodePoint(0xf0f67));
  });

  it('never shows day length', async () => {
    await render(<TodayBlock forecast={[today]} now={NOON} />);
    expect(screen.queryByText(/Day length|\dh \d+m/)).toBeNull();
  });

  it('hides the moon row when the backend has no moon fields', async () => {
    const { moonrise: _r, moonset: _s, ...old } = today;
    await render(<TodayBlock forecast={[old]} now={NOON} />);
    expect(screen.queryByTestId('today-moon')).toBeNull();
    expect(screen.getByTestId('today-sun')).toBeTruthy();
  });
});

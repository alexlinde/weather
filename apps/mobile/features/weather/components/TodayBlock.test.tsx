import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { DENSE_MAX_FONT_SCALE } from '../../../shared/theme/fontScale';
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
    expect(screen.getByTestId('today-row-today-temp')).toHaveTextContent(/^H\s*40°$/);
    expect(screen.getByTestId('today-row-tonight-phrase')).toHaveTextContent('Snow showers');
    expect(screen.getByTestId('today-row-tonight-precip')).toHaveTextContent('20%');
    expect(screen.getByTestId('today-row-tonight-temp')).toHaveTextContent(/^L\s*20°$/);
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
    expect(screen.getByTestId('today-row-tomorrow-temp')).toHaveTextContent(/^H\s*44°$/);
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
  const wet: ForecastDay = { ...today, dayRain: 0.27, daySnow: 0, nightRain: 0.1, nightSnow: 1.4, nightSnowRange: '1-3' };

  it('shows one amount per row with its unit: rain bare, snow (range) behind a snowflake', async () => {
    await render(<TodayBlock forecast={[wet]} now={NOON} units="e" />);
    expect(screen.getByTestId('today-row-today-amount')).toHaveTextContent('0.27 in');
    expect(screen.queryByTestId('today-row-today-amount-snow', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('today-row-tonight-amount')).toHaveTextContent(/1–3 in$/);
    expect(screen.getByTestId('today-row-tonight-amount-snow', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('today-row-tonight-amount').props.accessibilityLabel).toBe('snow 1 to 3 inches');
  });

  it('labels metric amounts mm (rain) and cm (snow)', async () => {
    await render(<TodayBlock forecast={[{ ...wet, dayRain: 8.26, nightSnow: 20, nightSnowRange: '15-25' }]} now={NOON} units="m" />);
    expect(screen.getByTestId('today-row-today-amount')).toHaveTextContent('8.3 mm');
    expect(screen.getByTestId('today-row-tonight-amount')).toHaveTextContent(/15–25 cm$/);
  });

  it('leaves the amount blank on a dry part', async () => {
    await render(<TodayBlock forecast={[today]} now={NOON} />);
    expect(screen.getByTestId('today-row-today-amount')).toHaveTextContent('');
  });
});

describe('TodayBlock layout and speech', () => {
  const wet: ForecastDay = { ...today, dayPrecipChance: 100, dayRain: 8.3, nightPrecipChance: 10, nightSnow: 0 };

  it('never ellipsizes a number: capped text scale, no line limit, cells are minimum widths', async () => {
    await render(<TodayBlock forecast={[wet]} now={NOON} units="m" />);
    const precip = screen.getByTestId('today-row-today-precip');
    expect(precip).toHaveTextContent('100%');
    for (const text of [precip, screen.getByTestId('today-row-today-amount-value'), screen.getByTestId('today-row-today-label')]) {
      expect(text.props.numberOfLines).toBeUndefined();
      expect(text.props.maxFontSizeMultiplier).toBe(DENSE_MAX_FONT_SCALE);
    }
    const flat = (el: { props: { style?: unknown } }) => Object.assign({}, ...[el.props.style].flat(5).filter(Boolean));
    for (const id of ['today-row-today-temp', 'today-row-today-amount']) {
      const style = flat(screen.getByTestId(id));
      expect(style.minWidth).toBeGreaterThan(0);
      expect(style.width).toBeUndefined();
    }
    // Only the phrase may be cut: two lines at most.
    expect(screen.getByTestId('today-row-today-phrase').props.numberOfLines).toBe(2);
  });

  it('colors the chance as precipitation only from 20 %', async () => {
    await render(<TodayBlock forecast={[wet]} now={NOON} units="m" />);
    expect(screen.getByTestId('today-row-tonight-precip')).toHaveTextContent('10%');
    expect(screen.getByTestId('today-row-tonight-precip').props.className).toContain('text-text-3');
    expect(screen.getByTestId('today-row-today-precip').props.className).toContain('text-precip');
  });

  it('speaks each row as one sentence', async () => {
    await render(<TodayBlock forecast={[wet]} now={NOON} units="m" />);
    const row = screen.getByTestId('today-row-today');
    expect(row.props.accessible).toBe(true);
    expect(row.props.accessibilityLabel).toBe('Today: Sunny, high 40 degrees, 100 percent chance of precipitation, rain 8.3 millimeters');
    expect(screen.getByTestId('today-row-tonight').props.accessibilityLabel).toBe(
      'Tonight: Snow showers, low 20 degrees, 10 percent chance of precipitation',
    );
  });
});

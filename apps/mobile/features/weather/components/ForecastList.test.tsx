import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { DENSE_MAX_FONT_SCALE } from '../../../shared/theme/fontScale';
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

describe('ForecastList dates', () => {
  it('shows the day of month under the weekday, across a month end, and speaks the full date', async () => {
    const days = [
      fd('2026-12-31', 'Thursday', 40, 30, null),
      fd('2027-01-01', 'Friday', 40, 30, null),
      fd('2027-01-02', 'Saturday', 40, 30, null),
    ];
    await render(<ForecastList forecast={days} />);
    expect(days.map((d) => screen.getByTestId(`forecast-date-${d.validDate}`).props.children)).toEqual([31, 1, 2]);
    expect(screen.getByTestId('forecast-row-2026-12-31').props.accessibilityLabel).toMatch(/^Today, December 31, Sunny/);
    expect(screen.getByTestId('forecast-row-2027-01-01').props.accessibilityLabel).toMatch(/^Friday, January 1, Sunny/);
    const date = screen.getByTestId('forecast-date-2027-01-01');
    expect(JSON.stringify(date.props.style)).toContain('tabular-nums');
    expect(date.props.maxFontSizeMultiplier).toBe(DENSE_MAX_FONT_SCALE);
  });

  it('leaves the date out when validDate is not a calendar date', async () => {
    await render(<ForecastList forecast={[fd('d0', 'Friday', 40, 30, null)]} />);
    expect(screen.queryByTestId('forecast-date-d0')).toBeNull();
    expect(screen.getByTestId('forecast-row-d0').props.accessibilityLabel).toMatch(/^Today, Sunny/);
  });
});

describe('ForecastList text size', () => {
  it('caps the text scale and never limits number cells to a fixed width', async () => {
    await render(<ForecastList forecast={[{ ...fd('2026-12-11', 'Friday', 40, 30, 100), rain: 12.5, snow: 12.5 }]} units="m" />);
    for (const id of ['forecast-precip-2026-12-11', 'forecast-rain-2026-12-11', 'forecast-snow-2026-12-11', 'forecast-low-2026-12-11', 'forecast-high-2026-12-11']) {
      const text = screen.getByTestId(id);
      expect(text.props.maxFontSizeMultiplier).toBe(DENSE_MAX_FONT_SCALE);
      expect(text.props.numberOfLines).toBeUndefined();
    }
    expect(screen.getByTestId('forecast-precip-2026-12-11')).toHaveTextContent('100%');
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
    // U+2212 minus; never ellipsized (no numberOfLines: the cell is a minWidth that grows with its text).
    const low = screen.getByText('\u221212\u00b0');
    expect(low.props.numberOfLines).toBeUndefined();
    expect(JSON.stringify(low.props.style)).toContain('tabular-nums');
    expect(screen.getByTestId('forecast-high-n0')).toHaveTextContent('\u22125\u00b0');
  });

  it('keeps the rain/snow header cells in the same columns as their values', async () => {
    await render(<ForecastList forecast={[fd('d1', 'Saturday', 50, 30, 40)]} />);
    const minWidth = (el: { props: { style?: unknown } }) => Object.assign({}, ...[el.props.style].flat(5).filter(Boolean)).minWidth;
    expect(minWidth(screen.getByLabelText('Rain, in'))).toBeGreaterThan(0);
    expect(minWidth(screen.getByLabelText('Rain, in'))).toBe(minWidth(screen.getByTestId('forecast-rain-cell-d1')));
    expect(minWidth(screen.getByLabelText('Snow, in'))).toBe(minWidth(screen.getByTestId('forecast-snow-cell-d1')));
  });
});

describe('ForecastList alignment', () => {
  it('right-aligns the precip, rain and snow columns and their headers', async () => {
    const d = { ...fd('2026-12-11', 'Friday', 40, 30, 60), rain: 0.29, snow: 1.2 };
    await render(<ForecastList forecast={[d]} units="e" />);
    for (const id of ['forecast-precip-', 'forecast-rain-', 'forecast-snow-']) {
      expect(screen.getByTestId(`${id}cell-2026-12-11`).props.className).toMatch(/items-end/);
    }
  });
});

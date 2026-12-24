import { describe, it, expect, jest } from '@jest/globals';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { DENSE_MAX_FONT_SCALE } from '../../../shared/theme/fontScale';
import { HeroModule } from './HeroModule';
import { todayCondition } from '../weather.utils';
import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';
import { ShareModuleContext } from '../../../shared/share/shareContext';

const mockCurrent: CurrentObservation = {
  stationId: 'KCATRUCK306',
  neighborhood: 'Denver Tech Center',
  observationTime: '2026-04-05T14:30:00',
  lat: 39.7,
  lon: -104.9,
  temp: 68,
  feelsLike: 65,
  dewPoint: 42,
  humidity: 35,
  pressure: 29.95,
  precipRate: 0,
  precipTotal: 0,
  windSpeed: 8,
  windDir: 315,
  windGust: 12,
  uv: 4,
  solarRadiation: 600,
  units: 'e',
};

describe('HeroModule', () => {
  it('colors the observation age with the warning role past 15 min and keeps the fallback icon', async () => {
    const now = 1_800_000_000_000;
    const at = (minAgo: number) => ({ ...mockCurrent, observationEpoch: (now - minAgo * 60_000) / 1000 });
    const { rerender } = await render(<HeroModule current={at(7)} units="e" now={now} />);
    expect(screen.getByTestId('hero-station-age-fresh').props.style).toBeUndefined();
    await rerender(<HeroModule current={at(20)} units="e" now={now} />);
    expect(screen.getByTestId('hero-station-age-stale').props.style).toEqual(
      expect.objectContaining({ color: expect.any(String) }),
    );
    await rerender(<HeroModule current={{ ...at(45), fallbackFrom: 'KX1' }} units="e" now={now} />);
    expect(screen.getByTestId('hero-station-age-old')).toBeTruthy();
    expect(screen.getByTestId('hero-station-fallback')).toBeTruthy();
    expect(screen.getByTestId('hero-station')).toHaveTextContent('KCATRUCK306 · 45 min ago');
  });

  it('puts a change-flash layer behind the temperature, wind, feels and strip values', async () => {
    await render(<HeroModule current={mockCurrent} units="e" flashKey="home" />);
    for (const id of ['hero-temp-flash', 'hero-wind-flash', 'hero-feels-like-flash', 'hero-strip-dew-flash']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
  });

  it('separates each obs label from its value with a real gutter (a View, not Text margin)', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    const label = screen.getByTestId('hero-wind-label');
    expect(label.props.className).toContain('pr-2');
    expect(screen.getByTestId('hero-wind-value')).toBeTruthy();
  });

  it('displays rounded temperature', async () => {
    await render(<HeroModule current={mockCurrent} units="e" testID="hero" />);
    expect(screen.getByTestId('hero-temp')).toBeTruthy();
    expect(screen.getByText('68')).toBeTruthy();
  });

  it('renders British units: °C temperature, mph wind, hPa and mm in the strip', async () => {
    const uk: CurrentObservation = {
      ...mockCurrent,
      units: 'h',
      temp: 9,
      dewPoint: 5,
      pressure: 1012.4,
      precipRate: 0.6,
      precipTotal: 2.2,
      windSpeed: 14,
      windGust: 25,
    };
    await render(<HeroModule current={uk} units="h" />);
    expect(screen.getByTestId('hero-unit')).toHaveTextContent('°C');
    expect(screen.getByTestId('hero-wind-value')).toHaveTextContent(/NW 14 G 25.*mph/);
    expect(screen.getByTestId('hero-strip-pressure')).toHaveTextContent(/^Baro1012 hPa/);
    expect(screen.getByTestId('hero-strip-rain')).toHaveTextContent('Rain (hr)0.6 mm');
    expect(screen.getByTestId('hero-strip-total')).toHaveTextContent('Rain (today)2.2 mm');
  });

  it('leaves the location name to the header', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.queryByText('Denver Tech Center')).toBeNull();
  });

  it('renders the strip cells on fixed columns with units after the values', async () => {
    await render(<HeroModule current={mockCurrent} units="e" trend="rising" />);
    expect(screen.getByTestId('hero-strip-dew')).toHaveTextContent('Dew42°');
    expect(screen.getByTestId('hero-strip-rh')).toHaveTextContent('RH35%');
    expect(screen.getByTestId('hero-strip-pressure')).toHaveTextContent(/^Baro29\.95 inHg/);
    expect(screen.getByTestId('hero-strip-trend-rising', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('hero-strip-rain')).toHaveTextContent('Rain (hr)0.00 in');
    expect(screen.getByTestId('hero-strip-total')).toHaveTextContent(/^Rain \(today\)\d\.\d\d in/);
    expect(screen.queryByTestId('hero-data-line')).toBeNull();
  });

  it('shows a dash for null sensors without shifting columns', async () => {
    await render(<HeroModule current={{ ...mockCurrent, humidity: null, precipTotal: null }} units="e" />);
    expect(screen.getByTestId('hero-strip-rh-value')).toHaveTextContent('—');
    expect(screen.getByTestId('hero-strip-pressure')).toBeTruthy();
    expect(screen.getByTestId('hero-strip-total-value')).toHaveTextContent('—');
  });

  it('shows the station line with distance and age', async () => {
    const now = 1_000_000 * 1000 + 7 * 60_000;
    await render(
      <HeroModule current={{ ...mockCurrent, observationEpoch: 1_000_000, distanceMi: 1.24 }} units="e" now={now} />,
    );
    expect(screen.getByTestId('hero-station')).toHaveTextContent('KCATRUCK306 · 1.2 mi · 7 min ago');
  });

  it('uses a typographic minus for negative temperatures', async () => {
    await render(<HeroModule current={{ ...mockCurrent, temp: -12.2, feelsLike: -18 }} units="m" />);
    expect(screen.getByTestId('hero-temp')).toHaveTextContent('\u221212');
    expect(screen.getByTestId('hero-feels-like')).toHaveTextContent('Feels\u221218°');
  });

  it('without a wind sensor shows Wind with a dash and keeps the station line', async () => {
    await render(<HeroModule current={{ ...mockCurrent, windSpeed: null, feelsLike: 68 }} units="e" />);
    expect(screen.getByTestId('hero-wind')).toHaveTextContent('Wind—');
    expect(screen.queryByTestId('hero-feels-like')).toBeNull();
    expect(screen.getByTestId('hero-station')).toBeTruthy();
  });

  it('displays feels-like when available', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.getByTestId('hero-feels-like')).toBeTruthy();
  });

  it('does not show feels-like when null', async () => {
    const current = { ...mockCurrent, feelsLike: null };
    await render(<HeroModule current={current} units="e" />);
    expect(screen.queryByTestId('hero-feels-like')).toBeNull();
  });

  it('hides feels-like within 1 degree of the temperature', async () => {
    await render(<HeroModule current={{ ...mockCurrent, feelsLike: 68.4 }} units="e" />);
    expect(screen.queryByTestId('hero-feels-like')).toBeNull();
  });

  it('shows the unit next to the temperature as a label, not a control', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.getByTestId('hero-unit').props.children).toBe('°F');
    expect(screen.queryByTestId('unit-toggle')).toBeNull();
  });

  it('shows metric unit label when units=m', async () => {
    await render(<HeroModule current={{ ...mockCurrent, units: 'm' }} units="m" />);
    expect(screen.getByText('°C')).toBeTruthy();
  });

  it('shows the forecast condition (icon + phrase) in the observation column, without H/L', async () => {
    const noon = Date.parse('2026-04-05T12:00:00-06:00');
    await render(<HeroModule current={mockCurrent} units="e" condition={todayCondition(today, noon)} />);
    expect(screen.getByTestId('hero-condition-phrase')).toHaveTextContent('Mostly Sunny');
    expect(screen.getByTestId('hero-condition-icon', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('hero-hilo')).toBeNull();
    expect(screen.queryByText('72°')).toBeNull();
  });

  it('omits the condition without a forecast', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.queryByTestId('hero-condition')).toBeNull();
  });

  it('summarizes the wind', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.getByTestId('hero-wind')).toHaveTextContent('WindNW 8 G 12 mph');
    expect(screen.getByText('NW 8 G 12')).toBeTruthy();
  });
});

const today: ForecastDay = {
  dayOfWeek: 'Sunday',
  validDate: '2026-04-05',
  dayIcon: 34,
  dayPhrase: 'Mostly Sunny',
  dayPrecipChance: 10,
  dayTemp: 72,
  dayHumidity: 35,
  dayWindSpeed: 8,
  dayWindDir: 'NW',
  nightIcon: 31,
  nightPhrase: 'Mostly Clear',
  nightPrecipChance: 5,
  nightTemp: 48,
  nightHumidity: 55,
  nightWindSpeed: 5,
  nightWindDir: 'N',
  tempHigh: 72,
  tempLow: 48,
  sunrise: '2026-04-05T06:30:00-0600',
  sunset: '2026-04-05T19:45:00-0600',
  moonPhase: 'Waxing Gibbous',
};

describe('HeroModule station line', () => {
  it('is a button that calls onStationPress', async () => {
    const onStationPress = jest.fn();
    await render(<HeroModule current={mockCurrent} units="e" onStationPress={onStationPress} />);
    const button = screen.getByTestId('hero-station-button');
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('Weather station KCATRUCK306, change');
    await fireEvent.press(button);
    expect(onStationPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('hero-station-fallback')).toBeNull();
  });

  it('flags a fallback station with an icon and in the label', async () => {
    await render(
      <HeroModule
        current={{ ...mockCurrent, stationId: 'KNVRENO99', fallbackFrom: 'KCATRUCK306' }}
        units="e"
        onStationPress={() => {}}
      />,
    );
    expect(screen.getByTestId('hero-station-fallback')).toBeTruthy();
    expect(screen.getByTestId('hero-station-button').props.accessibilityLabel).toBe(
      'Weather station KNVRENO99, KCATRUCK306 offline, change',
    );
    expect(screen.getByTestId('hero-station')).toHaveTextContent(/^KNVRENO99/);
  });

  it('is plain text without a handler', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.getByTestId('hero-station-button').props.accessibilityRole).toBe('text');
  });
});

describe('HeroModule text size', () => {
  const flat = (el: { props: { style?: unknown } }) => Object.assign({}, ...[el.props.style].flat(5).filter(Boolean));

  it('does not scale the display temperature; the rest follows the text size up to the dense cap', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.getByTestId('hero-temp').props.maxFontSizeMultiplier).toBe(1);
    expect(screen.getByTestId('hero-unit').props.maxFontSizeMultiplier).toBe(1);
    expect(screen.getByTestId('hero-strip-pressure-value').props.maxFontSizeMultiplier).toBe(DENSE_MAX_FONT_SCALE);
    expect(screen.getByTestId('hero-station').props.maxFontSizeMultiplier).toBe(DENSE_MAX_FONT_SCALE);
  });

  it('keeps the strip on its axes with minimum widths, so a scaled value widens its cell instead of wrapping', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(['dew', 'rh', 'pressure', 'rain'].map((k) => flat(screen.getByTestId(`hero-strip-${k}`)).minWidth)).toEqual([64, 64, 96, 66]);
    expect(flat(screen.getByTestId('hero-strip-pressure')).width).toBeUndefined();
    expect(flat(screen.getByTestId('hero-strip-total')).flex).toBe(1);
  });

  it('has a share button only inside a shareable module', async () => {
    const hero = <HeroModule current={mockCurrent} units="e" />;
    const share = jest.fn();
    const { rerender } = await render(hero);
    expect(screen.queryByTestId('share-button')).toBeNull();
    const context = { title: 'Current observations', capturing: false, share, setSource: () => undefined, failed: false, area: { current: null } };
    await rerender(<ShareModuleContext.Provider value={context}>{hero}</ShareModuleContext.Provider>);
    await fireEvent.press(screen.getByLabelText('Share Current observations'));
    expect(share).toHaveBeenCalledTimes(1);
  });
});

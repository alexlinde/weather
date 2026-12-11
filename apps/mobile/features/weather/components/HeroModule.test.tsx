import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { HeroModule } from './HeroModule';
import { denseDataItems } from '../weather.utils';
import type { CurrentObservation, ForecastDay } from '@weather-cloud/shared';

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
  it('displays rounded temperature', async () => {
    await render(<HeroModule current={mockCurrent} units="e" testID="hero" />);
    expect(screen.getByTestId('hero-temp')).toBeTruthy();
    expect(screen.getByText('68')).toBeTruthy();
  });

  it('leaves the location name to the header', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.queryByText('Denver Tech Center')).toBeNull();
  });

  it('renders the dense data line items in order', async () => {
    const dataItems = denseDataItems(mockCurrent, 'e', { trend: 'rising', nowMs: 0 });
    await render(<HeroModule current={mockCurrent} units="e" dataItems={dataItems} />);
    expect(screen.getByTestId('hero-data-line')).toHaveTextContent(
      'Dew 42° · RH 35% · 29.95 inHg ↗ · Rain 0 in/hr · UV 4 · KCATRUCK306',
    );
  });

  it('omits the data line without items', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.queryByTestId('hero-data-line')).toBeNull();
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

  it('shows the condition and high/low from today\'s forecast', async () => {
    const noon = Date.parse('2026-04-05T12:00:00-06:00');
    await render(<HeroModule current={mockCurrent} units="e" today={today} now={noon} />);
    expect(screen.getByTestId('hero-condition-phrase').props.children).toBe('Mostly Sunny');
    expect(screen.getByTestId('hero-condition-icon', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('hero-hilo')).toBeTruthy();
    expect(screen.getByText('72°')).toBeTruthy();
    expect(screen.getByText('48°')).toBeTruthy();
  });

  it('omits the condition without a forecast', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.queryByTestId('hero-condition')).toBeNull();
    expect(screen.queryByTestId('hero-hilo')).toBeNull();
  });

  it('summarizes the wind', async () => {
    await render(<HeroModule current={mockCurrent} units="e" />);
    expect(screen.getByText('NW 8 G 12 mph')).toBeTruthy();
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

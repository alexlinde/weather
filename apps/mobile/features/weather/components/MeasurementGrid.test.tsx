import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { CurrentObservation } from '@weather-cloud/shared';
import { MeasurementGrid } from './MeasurementGrid';
import { WindDial } from './WindDial';

const current = {
  stationId: 'S',
  temp: 39,
  humidity: 51,
  dewPoint: 22,
  pressure: 30.124,
  precipRate: 0,
  precipTotal: 0,
  solarRadiation: null,
  uv: null,
  windSpeed: null,
  windGust: null,
  windDir: null,
} as unknown as CurrentObservation;

describe('MeasurementGrid (D-3)', () => {
  it('hides sensors without values instead of showing dashes', async () => {
    await render(<MeasurementGrid current={current} forecast={[]} units="e" />);
    expect(screen.getByTestId('stat-humidity')).toBeTruthy();
    expect(screen.getByTestId('stat-pressure')).toBeTruthy();
    expect(screen.getByText('30.12')).toBeTruthy();
    expect(screen.queryByTestId('stat-solar')).toBeNull();
    expect(screen.queryByTestId('stat-uv')).toBeNull();
    expect(screen.queryByTestId('stat-wind')).toBeNull();
    expect(screen.queryByTestId('stat-sun')).toBeNull();
    expect(screen.queryByText('—')).toBeNull();
  });
});

describe('WindDial', () => {
  it('draws no needle when the direction is missing', async () => {
    await render(<WindDial speed={5} gust={null} dir={null} units="e" testID="wind" />);
    expect(screen.getByTestId('wind')).toBeTruthy();
    expect(screen.queryByTestId('wind-needle', { includeHiddenElements: true })).toBeNull();
  });

  it('draws the needle and direction when known', async () => {
    await render(<WindDial speed={5} gust={9} dir={270} units="e" testID="wind" />);
    expect(screen.getByTestId('wind-needle', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('From W (270°) · gust 9 mph')).toBeTruthy();
  });
});

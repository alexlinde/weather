import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { EVENT_FILL, SunMoonSection } from './SunMoonSection';
import {
  civilTwilight,
  dialAngle,
  isoOffsetMinutes,
  localMinutesAt,
  minutesToTimeParts,
  nextFullMoon,
  solarCrossings,
  sunMoonDial,
} from '../weather.utils';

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

const NOON = Date.parse('2026-12-11T12:00:00-08:00');

describe('sun/moon dial helpers', () => {
  it('puts noon at the top, sunrise on the left and sunset on the right, midnight at the bottom', () => {
    expect(dialAngle(12 * 60)).toBe(0);
    expect(dialAngle(18 * 60)).toBe(90);
    expect(dialAngle(0)).toBe(180);
    expect(dialAngle(6 * 60)).toBe(270);
  });

  it('reads local times and "now" at the location from the forecast offset', () => {
    expect(isoOffsetMinutes('2026-12-11T07:10:50-0800')).toBe(-480);
    expect(isoOffsetMinutes('2026-12-11T07:10:50+05:30')).toBe(330);
    const d = sunMoonDial(today, NOON);
    expect(d).toEqual({ sunrise: 430, sunset: 997, moonrise: 662, moonset: null, now: 720 });
  });
});

describe('SunMoonSection', () => {
  it('draws the dial (night, event dots, now hand) and lists the times on the right', async () => {
    await render(<SunMoonSection today={today} now={NOON} />);
    expect(screen.getByTestId('sun-moon-night', { includeHiddenElements: true })).toBeTruthy();
    for (const id of ['sunrise', 'sunset', 'moonrise']) {
      expect(screen.getByTestId(`sun-moon-dot-${id}`, { includeHiddenElements: true })).toBeTruthy();
    }
    expect(screen.queryByTestId('sun-moon-dot-moonset', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('sun-moon-now', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('sun-moon-sunrise')).toHaveTextContent('Sunrise7:10 AM');
    expect(screen.getByTestId('sun-moon-sunset')).toHaveTextContent('Sunset4:37 PM');
    expect(screen.getByTestId('sun-moon-moonrise')).toHaveTextContent('Moonrise11:02 AM');
  });

  it('shows a dash for a missing moon event, the phase in sentence case and its glyph', async () => {
    await render(<SunMoonSection today={today} now={NOON} />);
    expect(screen.getByTestId('sun-moon-moonset')).toHaveTextContent('Moonset—');
    expect(screen.getByTestId('sun-moon-moonset').props.accessibilityLabel).toBe('No moonset today');
    expect(screen.getByTestId('sun-moon-phase')).toHaveTextContent(/Waxing crescent$/);
    // iOS renders SF Symbols (Icon.native.tsx): the waxing crescent symbol.
    expect(screen.getByTestId('sun-moon-phase-glyph', { includeHiddenElements: true }).props.name).toBe(
      'moonphase.waxing.crescent',
    );
  });

  it('hides the moon rows when the backend has no moon fields, and never shows day length', async () => {
    const { moonrise: _r, moonset: _s, ...old } = today;
    await render(<SunMoonSection today={old} now={NOON} />);
    expect(screen.queryByTestId('sun-moon-moonrise')).toBeNull();
    expect(screen.getByTestId('sun-moon-sunrise')).toBeTruthy();
    expect(screen.queryByText(/Day length|\dh \d+m/)).toBeNull();
  });

  it('renders nothing without a forecast day', async () => {
    await render(<SunMoonSection today={null} now={NOON} testID="sm" />);
    expect(screen.queryByTestId('sm')).toBeNull();
  });
});

describe('SunMoonSection dot colors', () => {
  it('fills sunrise yellow, sunset red, moonrise white and moonset black', async () => {
    expect(EVENT_FILL).toEqual({ sunrise: '#f5c842', sunset: '#e5484d', moonrise: '#ffffff', moonset: '#000000' });
    await render(<SunMoonSection today={{ ...today, moonset: '2026-12-11T23:40:00-0800' }} now={NOON} />);
    for (const id of ['sunrise', 'sunset', 'moonrise', 'moonset'] as const) {
      expect(screen.getByTestId(`sun-moon-dot-${id}`, { includeHiddenElements: true })).toBeTruthy();
    }
  });
});

describe('twilight', () => {
  const TRUCKEE = { lat: 39.33, lon: -120.18 };

  it('matches the forecast sunrise and sunset within a minute', () => {
    const c = solarCrossings('2026-12-11', TRUCKEE.lat, TRUCKEE.lon, -0.833);
    expect(Math.abs(localMinutesAt(c.rise!, -480) - (7 * 60 + 10.8))).toBeLessThan(1);
    expect(Math.abs(localMinutesAt(c.set!, -480) - (16 * 60 + 37.5))).toBeLessThan(1);
  });

  it('puts civil first / last light about half an hour outside sunrise / sunset', () => {
    const t = civilTwilight(today, TRUCKEE.lat, TRUCKEE.lon);
    expect(minutesToTimeParts(t.firstLight)).toEqual({ time: '6:41', period: 'AM' });
    expect(minutesToTimeParts(t.lastLight)).toEqual({ time: '5:08', period: 'PM' });
  });

  it('is null without a location, and for polar night', () => {
    expect(civilTwilight(today, null, null)).toEqual({ firstLight: null, lastLight: null });
    expect(solarCrossings('2026-12-21', 85, 0, -6)).toEqual({ rise: null, set: null });
  });

  it('lists first and last light, shades twilight, and puts the phase under the dial', async () => {
    await render(<SunMoonSection today={today} lat={TRUCKEE.lat} lon={TRUCKEE.lon} now={NOON} />);
    expect(screen.getByTestId('sun-moon-first-light')).toHaveTextContent('First light6:41 AM');
    expect(screen.getByTestId('sun-moon-last-light')).toHaveTextContent('Last light5:08 PM');
    expect(screen.getByTestId('sun-moon-twilight', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('sun-moon-night', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('sun-moon-phase')).toHaveTextContent(/Waxing crescent$/);
  });

  it('shows dashes and no twilight band without a location', async () => {
    await render(<SunMoonSection today={today} now={NOON} />);
    expect(screen.getByTestId('sun-moon-first-light')).toHaveTextContent('First light—');
    expect(screen.queryByTestId('sun-moon-twilight', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('sun-moon-night', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('next full moon', () => {
  const KNOWN = ['2026-12-24T01:28Z', '2027-01-22T12:17Z', '2027-02-20T23:24Z', '2027-03-22T10:44Z'];
  const at = (iso: string) => Date.parse(iso);

  it('matches known instants within a few minutes', () => {
    let from = at('2026-12-01T00:00Z');
    for (const iso of KNOWN) {
      const moon = nextFullMoon(from, 0);
      expect(Math.abs(moon.ms - at(iso))).toBeLessThan(3 * 60_000);
      from = moon.ms + 86_400_000;
    }
  });

  it('dates it at the location and keeps it all day', () => {
    // 01:28 UTC on Dec 24 is Dec 23 in New York, so on Dec 24 there the next one is in January.
    const now = at('2026-12-24T12:00-05:00');
    expect(nextFullMoon(now, -300).short).toBe('Jan 22');
    expect(nextFullMoon(now, 0)).toMatchObject({ short: 'Dec 24', spoken: 'December 24' });
    expect(nextFullMoon(at('2026-12-24T23:59Z'), 0).short).toBe('Dec 24');
    expect(nextFullMoon(at('2026-12-25T00:00Z'), 0).short).toBe('Jan 22');
    expect(nextFullMoon(at('2026-12-23T23:00-05:00'), -300).short).toBe('Dec 23');
  });

  it('shows the date under the times and speaks it in full', async () => {
    await render(<SunMoonSection today={today} now={NOON} />);
    const line = screen.getByTestId('sun-moon-full-moon');
    expect(line).toHaveTextContent('Next full moon Dec 23');
    expect(line.props.accessibilityLabel).toBe('Next full moon December 23');
  });
});

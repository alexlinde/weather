import { beforeEach, describe, it, expect, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { ShareModuleContext, type ShareModule } from '../../../shared/share/shareContext';
import { palette } from '../../../shared/theme/theme';
import { useSchemeStore } from '../../../shared/theme/scheme.store';
import { SunMoonSection } from './SunMoonSection';
import * as sky from '../sky.utils';
import { INK, LEVEL_FILL, MOON } from '../skyColors';
import { SUN_MOON_VIEW_STORAGE_KEY, useSunMoonViewStore } from '../sunMoonView.store';
import {
  civilTwilight,
  dialAngle,
  isoOffsetMinutes,
  localMinutesAt,
  minutesToTimeParts,
  moonSizeWords,
  nextFullMoon,
  skyPositionWords,
  sunMoonDial,
} from '../weather.utils';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const HIDDEN = { includeHiddenElements: true };
const TRUCKEE = { lat: 39.328, lon: -120.183 };

beforeEach(async () => {
  await AsyncStorage.clear();
  useSunMoonViewStore.setState({ view: '2d' });
  useSchemeStore.setState({ scheme: 'light' });
});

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
  it('draws the dial (shades, moon arc with its circles, now hand) and lists the times on the right', async () => {
    await render(<SunMoonSection today={today} {...TRUCKEE} now={NOON} />);
    expect(screen.getByTestId('sun-moon-base-twilight')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-sector-day')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-sector-night')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-moon-arc')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-dial-moonrise')).toBeTruthy();
    expect(screen.queryByTestId('sun-moon-dial-moonset')).toBeNull();
    expect(screen.getByTestId('sun-moon-now')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-sunrise')).toHaveTextContent('Sunrise7:10 AM');
    expect(screen.getByTestId('sun-moon-sunset')).toHaveTextContent('Sunset4:37 PM');
    expect(screen.getByTestId('sun-moon-moonrise')).toHaveTextContent('Moonrise11:02 AM');
  });

  it('shows a dash for a missing moon event, the phase in sentence case and its glyph', async () => {
    await render(<SunMoonSection today={today} now={NOON} />);
    expect(screen.getByTestId('sun-moon-moonset')).toHaveTextContent('Moonset—');
    expect(screen.getByTestId('sun-moon-moonset').props.accessibilityLabel).toBe('No moonset today');
    expect(screen.getByTestId('sun-moon-phase')).toHaveTextContent(/Waxing crescent$/);
    expect(screen.getByTestId('sun-moon-phase-glyph', HIDDEN)).toBeTruthy();
    expect(screen.getByTestId('moon-phase-lit', HIDDEN)).toBeTruthy();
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

describe('list swatches', () => {
  it('shows the shade the dial changes to, and the moon circles, in both views', async () => {
    for (const view of ['2d', '3d'] as const) {
      useSunMoonViewStore.setState({ view });
      const { unmount } = await render(<SunMoonSection today={today} {...TRUCKEE} now={NOON} />);
      const swatch = (id: string) => {
        const st = StyleSheet.flatten(screen.getByTestId(`sun-moon-${id}-swatch`).props.style);
        return [st.backgroundColor, st.borderRadius];
      };
      expect(swatch('first-light')).toEqual([LEVEL_FILL.twilight, 2]);
      expect(swatch('sunrise')).toEqual([LEVEL_FILL.day, 2]);
      expect(swatch('sunset')).toEqual([LEVEL_FILL.twilight, 2]);
      expect(swatch('last-light')).toEqual([LEVEL_FILL.night, 2]);
      expect(swatch('moonrise')).toEqual([MOON, 5]);
      expect(swatch('moonset')).toEqual([INK, 5]);
      await unmount();
    }
  });

  it('outlines both moon circles in one color, which flips with the scheme', async () => {
    for (const [scheme, outline] of [['light', INK], ['dark', MOON]] as const) {
      useSchemeStore.setState({ scheme });
      const { unmount } = await render(<SunMoonSection today={today} {...TRUCKEE} now={NOON} />);
      for (const id of ['moonrise', 'moonset']) {
        expect(screen.getByTestId(`sun-moon-${id}-swatch`)).toHaveStyle({ borderColor: outline });
      }
      await unmount();
    }
  });
});

describe('2D / 3D', () => {
  const show = (props: Partial<Parameters<typeof SunMoonSection>[0]> = {}) =>
    render(<SunMoonSection today={today} {...TRUCKEE} now={NOON} {...props} />);
  const button = () => screen.getByTestId('sun-moon-view-toggle');
  /** Everything rendered, for a NaN check. */
  const dump = () => JSON.stringify(screen.toJSON(), (key, value) => (key.startsWith('_') ? undefined : value));

  it('starts in 2D, flips with the button and remembers the choice', async () => {
    const dome = jest.spyOn(sky, 'sunTrack');
    await show();
    expect(screen.getByTestId('sun-moon-dial')).toBeTruthy();
    expect(dome).not.toHaveBeenCalled(); // nothing of the dome is computed in 2D
    expect(button()).toHaveTextContent('2D');
    expect(button().props.accessibilityLabel).toBe('Switch to 3D');

    await fireEvent.press(button());
    expect(screen.queryByTestId('sun-moon-dial')).toBeNull();
    expect(screen.getByTestId('sun-moon-dome')).toBeTruthy();
    expect(button()).toHaveTextContent('3D');
    expect(button().props.accessibilityLabel).toBe('Switch to 2D');
    expect(JSON.parse((await AsyncStorage.getItem(SUN_MOON_VIEW_STORAGE_KEY)) ?? '{}').state).toEqual({ view: '3d' });

    await fireEvent.press(button());
    expect(screen.getByTestId('sun-moon-dial')).toBeTruthy();
    dome.mockRestore();
  });

  it('computes the tracks once a day, not every minute', async () => {
    const dome = jest.spyOn(sky, 'sunTrack');
    const bands = jest.spyOn(sky, 'skyBands');
    const at = (now: number) => <SunMoonSection today={today} {...TRUCKEE} now={now} />;
    const { rerender } = await render(at(NOON));
    await rerender(at(NOON + 60_000));
    expect(bands).toHaveBeenCalledTimes(1);
    await fireEvent.press(button());
    await rerender(at(NOON + 120_000));
    await rerender(at(NOON + 180_000));
    expect(dome).toHaveBeenCalledTimes(1);
    await rerender(at(NOON + sky.DAY_MS));
    expect(dome).toHaveBeenCalledTimes(2);
    dome.mockRestore();
    bands.mockRestore();
  });

  it('restores a saved view and ignores garbage', async () => {
    const restore = async (view: string) => {
      await AsyncStorage.setItem(SUN_MOON_VIEW_STORAGE_KEY, JSON.stringify({ state: { view }, version: 1 }));
      await useSunMoonViewStore.persist.rehydrate();
      return useSunMoonViewStore.getState().view;
    };
    expect(await restore('3d')).toBe('3d');
    useSunMoonViewStore.setState({ view: '2d' });
    expect(await restore('4d')).toBe('2d');
  });

  it('has no event markers in 3D and keeps the list and the lines below', async () => {
    useSunMoonViewStore.setState({ view: '3d' });
    await show();
    expect(screen.queryByTestId('sun-moon-dial-moonrise')).toBeNull();
    for (const id of ['sunrise', 'moonset', 'phase', 'full-moon', 'position']) {
      expect(screen.getByTestId(`sun-moon-${id}`)).toBeTruthy();
    }
  });

  it('without coordinates: no button, the dial from the forecast, no position line', async () => {
    useSunMoonViewStore.setState({ view: '3d' });
    await show({ lat: null, lon: null });
    expect(screen.queryByTestId('sun-moon-view-toggle')).toBeNull();
    expect(screen.queryByTestId('sun-moon-dome')).toBeNull();
    expect(screen.queryByTestId('sun-moon-position')).toBeNull();
    expect(screen.getByTestId('sun-moon-base-night')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-sector-day')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-drawing').props.accessibilityLabel).toBe('24-hour dial, 12:00 PM, day');
  });

  it('speaks what the drawing shows', async () => {
    await show();
    const label = () => screen.getByTestId('sun-moon-drawing').props.accessibilityLabel;
    expect(label()).toMatch(/^24-hour dial, 12:00 PM, day\. Sun \d+ degrees up, south$/);
    expect(screen.getByTestId('sun-moon-position').props.accessibilityLabel).toMatch(
      /^Moon \d+ degrees (up, [a-z-]+|below the horizon)\. \d+ percent (wider|narrower) than average$/,
    );
    await fireEvent.press(button());
    expect(label()).toMatch(/^Sky dome facing south, 12:00 PM\. Sun .*\. Moon /);
  });

  it('faces north in the southern hemisphere, with the noon sun up in the north', async () => {
    useSunMoonViewStore.setState({ view: '3d' });
    await show({ lat: -33.869, lon: 151.209, now: Date.parse('2026-12-11T12:00:00+11:00') });
    expect(screen.getByTestId('sun-moon-drawing').props.accessibilityLabel).toMatch(/facing north.*Sun \d+ degrees up, n/);
  });

  it('calls a full moon within a day a supermoon', async () => {
    const at = (iso: string) => ({ now: Date.parse(iso) });
    await show(at('2026-12-24T12:00:00-08:00'));
    expect(screen.getByTestId('sun-moon-position')).toHaveTextContent(/Supermoon, 8% wider$/);
    await screen.rerender(<SunMoonSection today={today} {...TRUCKEE} {...at('2026-12-26T12:00:00-08:00')} />);
    expect(screen.getByTestId('sun-moon-position')).toHaveTextContent(/\d% wider than average$/);
    expect(screen.getByTestId('sun-moon-position')).not.toHaveTextContent(/Supermoon/);
  });

  it.each([
    ['polar night', 78.22, 15.65, '2026-12-21T12:00:00Z', 'sun-moon-base-night'],
    ['polar day', 78.22, 15.65, '2026-06-21T12:00:00Z', 'sun-moon-base-day'],
    ['all-night twilight', 64.15, -21.94, '2026-06-21T12:00:00Z', 'sun-moon-base-twilight'],
    ['the pole', 90, 0, '2026-03-01T12:00:00Z', 'sun-moon-base-night'],
  ])('draws %s without NaN, also with no times in the forecast', async (_name, lat, lon, iso, base) => {
    const bare = { ...today, sunrise: null, sunset: null, moonrise: null, moonset: null };
    await show({ today: bare, lat, lon, now: Date.parse(iso) });
    expect(screen.getByTestId(base)).toBeTruthy();
    expect(screen.queryByTestId('sun-moon-now')).toBeNull(); // no UTC offset: no hand
    expect(dump()).not.toMatch(/NaN|undefined|Infinity/);
    await fireEvent.press(button());
    expect(screen.getByTestId('sun-moon-dome')).toBeTruthy();
    expect(dump()).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('follows the scheme: accent button in 3D, surface in 2D', async () => {
    useSchemeStore.setState({ scheme: 'dark' });
    await show();
    expect(dump()).toContain(`"backgroundColor":"${palette.dark.surface}"`);
    await fireEvent.press(button());
    expect(dump()).toContain(`"backgroundColor":"${palette.dark.accent}"`);
  });

  it('leaves the button out of a shared image', async () => {
    const share = { title: 'Sun & moon', capturing: true, share: () => {}, setSource: () => {}, failed: false, area: { current: null } } as ShareModule;
    await render(
      <ShareModuleContext.Provider value={share}>
        <SunMoonSection today={today} {...TRUCKEE} now={NOON} />
      </ShareModuleContext.Provider>,
    );
    expect(StyleSheet.flatten(button().props.style).transform).toEqual([{ scale: 0 }]);
  });
});

describe('position and size words', () => {
  const v = (alt: number, az: number): sky.SkyVector => {
    const r = Math.PI / 180;
    return [Math.cos(alt * r) * Math.sin(az * r), Math.cos(alt * r) * Math.cos(az * r), Math.sin(alt * r)];
  };
  it('says where', () => {
    expect(skyPositionWords(v(43, 90))).toEqual({ short: '43° up, E', spoken: '43 degrees up, east' });
    expect(skyPositionWords(v(0.3, 157))).toEqual({ short: 'on the horizon, SSE', spoken: 'on the horizon, south-southeast' });
    expect(skyPositionWords(v(-0.3, 315)).spoken).toBe('on the horizon, northwest');
    expect(skyPositionWords(v(-12, 10)).short).toBe('12° below the horizon');
  });
  it('says how large', () => {
    expect(moonSizeWords(356_763)).toBe('8% wider than average');
    expect(moonSizeWords(405_000)).toBe('5% narrower than average');
    expect(moonSizeWords(405_000, true)).toBe('5% narrower');
    expect(moonSizeWords(385_100)).toBe('average size');
  });
});

describe('twilight', () => {
  const { solarCrossings } = sky;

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
    expect(screen.getByTestId('sun-moon-base-twilight')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-sector-night')).toBeTruthy();
    expect(screen.getByTestId('sun-moon-phase')).toHaveTextContent(/Waxing crescent$/);
  });

  it('shows dashes and no twilight band without a location', async () => {
    await render(<SunMoonSection today={today} now={NOON} />);
    expect(screen.getByTestId('sun-moon-first-light')).toHaveTextContent('First light—');
    expect(screen.queryByTestId('sun-moon-base-twilight')).toBeNull();
    expect(screen.getByTestId('sun-moon-base-night')).toBeTruthy();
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

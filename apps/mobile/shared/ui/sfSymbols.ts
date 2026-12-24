import type { SFSymbol } from 'expo-symbols';

/**
 * MaterialCommunityIcons name -> closest SF Symbol, used by `Icon.native.tsx`
 * (iOS renders SF Symbols; web keeps the Material glyphs). Weather conditions
 * use the filled variants; chrome uses the standard ones. Every name the app
 * passes to `<Icon>` must be here (`sfSymbols.test.ts` scans the sources).
 */
export const SF_SYMBOLS: Readonly<Record<string, SFSymbol>> = {
  // Weather conditions (ConditionIconName)
  'weather-tornado': 'tornado',
  'weather-hurricane': 'hurricane',
  'weather-lightning': 'cloud.bolt.fill',
  'weather-lightning-rainy': 'cloud.bolt.rain.fill',
  'weather-partly-lightning': 'cloud.bolt.fill',
  'weather-snowy-rainy': 'cloud.sleet.fill',
  'weather-rainy': 'cloud.rain.fill',
  'weather-pouring': 'cloud.heavyrain.fill',
  'weather-partly-rainy': 'cloud.sun.rain.fill',
  'weather-snowy': 'cloud.snow.fill',
  'weather-snowy-heavy': 'wind.snow',
  'weather-partly-snowy': 'cloud.snow.fill',
  'weather-hail': 'cloud.hail.fill',
  'weather-dust': 'smoke.fill',
  'weather-fog': 'cloud.fog.fill',
  'weather-hazy': 'sun.haze.fill',
  'weather-windy': 'wind',
  'snowflake-thermometer': 'thermometer.snowflake',
  'weather-cloudy': 'cloud.fill',
  'weather-night-partly-cloudy': 'cloud.moon.fill',
  'weather-partly-cloudy': 'cloud.sun.fill',
  'weather-night': 'moon.stars.fill',
  'weather-sunny': 'sun.max.fill',
  'thermometer-high': 'thermometer.high',
  thermometer: 'thermometer.medium',

  // Moon phases (MoonIconName)
  'moon-new': 'moonphase.new.moon',
  'moon-waxing-crescent': 'moonphase.waxing.crescent',
  'moon-first-quarter': 'moonphase.first.quarter',
  'moon-waxing-gibbous': 'moonphase.waxing.gibbous',
  'moon-full': 'moonphase.full.moon',
  'moon-waning-gibbous': 'moonphase.waning.gibbous',
  'moon-last-quarter': 'moonphase.last.quarter',
  'moon-waning-crescent': 'moonphase.waning.crescent',

  // Pressure tendency
  'trending-up': 'arrow.up.right',
  'trending-down': 'arrow.down.right',
  'trending-neutral': 'arrow.right',

  // Precipitation marks
  snowflake: 'snowflake',
  water: 'drop.fill',
  'umbrella-outline': 'umbrella',

  // Chrome
  close: 'xmark',
  check: 'checkmark',
  plus: 'plus',
  'chevron-right': 'chevron.right',
  'chevron-down': 'chevron.down',
  'chevron-up': 'chevron.up',
  'cog-outline': 'gearshape',
  play: 'play.fill',
  pause: 'pause.fill',
  'skip-previous': 'backward.frame.fill',
  'skip-next': 'forward.frame.fill',
  navigation: 'location.north.line.fill',
  'crosshairs-gps': 'location',
  'near-me': 'location.fill',
  crosshairs: 'scope',
  'layers-outline': 'square.3.layers.3d',
  'information-outline': 'info.circle',
  alert: 'exclamationmark.triangle.fill',
  'alert-outline': 'exclamationmark.triangle',
  'alert-circle-outline': 'exclamationmark.circle',
  'shield-alert-outline': 'exclamationmark.shield',
  refresh: 'arrow.clockwise',
  restore: 'arrow.counterclockwise',
  'arrow-expand': 'arrow.up.left.and.arrow.down.right',
  'export-variant': 'square.and.arrow.up',
  radar: 'dot.radiowaves.left.and.right',
  ruler: 'ruler',
};

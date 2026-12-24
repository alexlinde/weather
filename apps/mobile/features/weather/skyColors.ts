/**
 * Data colors of the Sun & moon module: one palette for both views (2D dial, 3D dome) and both schemes. The dial's
 * flat shades are the dome's own sky colors: day is the high-sun zenith, twilight the horizon at first / last light,
 * night the horizon in full dark.
 */
import type { SkyLevel } from './sky.utils';

export const LEVEL_FILL: Readonly<Record<SkyLevel, string>> = {
  day: '#3775b3',
  twilight: '#844a70',
  night: '#1c2a45',
};
export const SUN = '#f5c842';
/** Lit moon; also the moonrise circle. */
export const MOON = '#eef1f6';
/** Outlines on the sky; also the moonset circle. */
export const INK = '#10182a';
/** Outline of the moon circles and the phase glyph on the card: one color for both, or the one that fades into the card looks smaller. */
export function moonOutline(scheme: 'light' | 'dark'): string {
  return scheme === 'dark' ? MOON : INK;
}
/** Hand, letters and helper lines on the sky. */
export const ON_SKY = '#ffffff';
/** Average-size ring where it lies on the lit moon. */
export const RING_ON_MOON = '#5b6270';

type Ramp = readonly (readonly [altitude: number, color: string])[];

const ZENITH: Ramp = [[-14, '#0d1526'], [-6, '#243a66'], [0, '#4a6ea6'], [8, LEVEL_FILL.day]];
const HORIZON: Ramp = [[-14, LEVEL_FILL.night], [-6, LEVEL_FILL.twilight], [0, '#e7a173'], [8, '#8fc0e6']];
const LAND: Ramp = [[-14, '#29332f'], [-6, '#3b4840'], [2, '#66755c']];
/** The moon's unlit side, from night to day. */
const MOON_SHADE: Ramp = [[-8, '#3b4354'], [6, '#6d93bd']];

/** Blend of two "#rrggbb" colors, k = 0 (a) to 1 (b). */
function mix(a: string, b: string, k: number): string {
  const channel = (i: number) =>
    Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function rampAt(altitude: number, ramp: Ramp): string {
  const i = ramp.findIndex(([a]) => altitude < a);
  if (i < 0) return ramp[ramp.length - 1][1];
  if (i === 0) return ramp[0][1];
  const [a0, c0] = ramp[i - 1];
  const [a1, c1] = ramp[i];
  return mix(c0, c1, (altitude - a0) / (a1 - a0));
}

/** The dome's colors for the sun's altitude (degrees). */
export function domeColors(sunAltitude: number): { zenith: string; horizon: string; land: string; moonShade: string } {
  return {
    zenith: rampAt(sunAltitude, ZENITH),
    horizon: rampAt(sunAltitude, HORIZON),
    land: rampAt(sunAltitude, LAND),
    moonShade: rampAt(sunAltitude, MOON_SHADE),
  };
}

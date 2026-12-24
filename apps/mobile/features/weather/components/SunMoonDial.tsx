import { useMemo } from 'react';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { useTheme } from '../../../shared/theme/theme';
import type { MoonUp, SkyBand } from '../sky.utils';
import { INK, LEVEL_FILL, MOON, moonOutline, ON_SKY } from '../skyColors';
import { dialAngle } from '../weather.utils';

interface SunMoonDialProps {
  /** Width and height (pt). */
  size: number;
  bands: readonly SkyBand[];
  moonUp: MoonUp;
  /** Rise and set times (minutes after midnight) that get a circle. */
  moonrise: number | null;
  moonset: number | null;
  /** The location's time of day (minutes); no hand without it. */
  now: number | null;
}

const R = 53;
/** The moon's track, just outside the dial. */
const MOON_R = R + 7;
/** Dots: zero-length dashes with round caps. */
const DOTS = { strokeWidth: 1.7, strokeLinecap: 'round', strokeDasharray: [0, 3.8] } as const;

const LABELS: readonly [hour: number, label: string, inset: number][] = [
  [12, '12p', 16],
  [18, '6p', 20],
  [0, '12a', 16],
  [6, '6a', 20],
];

/** Point at a time of day (minutes) on a circle of radius r around c. */
function at(c: number, minutes: number, r: number): { x: number; y: number } {
  const a = (dialAngle(minutes) * Math.PI) / 180;
  return { x: c + r * Math.sin(a), y: c - r * Math.cos(a) };
}

/** Arc clockwise between two times of day; `pie` closes it through the center. */
function arc(c: number, from: number, to: number, r: number, pie: boolean): string {
  const large = (((to - from) % 1440) + 1440) % 1440 > 720 ? 1 : 0;
  const a = at(c, from, r);
  const b = at(c, to, r);
  const d = `${a.x} ${a.y} A ${r} ${r} 0 ${large} 1 ${b.x} ${b.y}`;
  return pie ? `M ${c} ${c} L ${d} Z` : `M ${d}`;
}

/**
 * Sun & moon in 2D: a 24-hour clock, noon at the top. Its face is day, twilight and night; the dotted arc around it is
 * when the moon is up, clockwise from moonrise (pale circle) to moonset (navy circle).
 */
export function SunMoonDial({ size, bands, moonUp, moonrise, moonset, now }: SunMoonDialProps) {
  const { colors, scheme } = useTheme();
  const c = size / 2;
  // Twilight lies under the day and night sectors, so no seam shows the card between two of them.
  const base = bands.length === 1 ? bands[0].level : bands.some((b) => b.level === 'twilight') ? 'twilight' : 'night';
  const sectors = useMemo(
    () =>
      bands.flatMap((b, i) =>
        b.level === base
          ? []
          : [{ level: b.level, d: arc(c, b.from, bands[(i + 1) % bands.length].from, R, true) }],
      ),
    [bands, base, c],
  );
  const hand = now === null ? null : at(c, now, R - 2);
  const circle = (minutes: number | null, rise: boolean) => {
    if (minutes === null) return null;
    const p = at(c, minutes, MOON_R);
    return (
      <Circle
        cx={p.x}
        cy={p.y}
        r={4.4}
        fill={rise ? MOON : INK}
        stroke={moonOutline(scheme)}
        strokeWidth={1.2}
        testID={rise ? 'sun-moon-dial-moonrise' : 'sun-moon-dial-moonset'}
      />
    );
  };

  return (
    <Svg width={size} height={size} testID="sun-moon-dial">
      <Circle cx={c} cy={c} r={R} fill={LEVEL_FILL[base]} testID={`sun-moon-base-${base}`} />
      {sectors.map((s, i) => (
        <Path key={i} d={s.d} fill={LEVEL_FILL[s.level]} testID={`sun-moon-sector-${s.level}`} />
      ))}
      <Circle cx={c} cy={c} r={R} fill="none" stroke={colors['text-3']} strokeOpacity={0.5} strokeWidth={1} />
      {LABELS.map(([hour, label, inset]) => {
        const p1 = at(c, hour * 60, R - 5);
        const p2 = at(c, hour * 60, R);
        const p = at(c, hour * 60, R - inset);
        return [
          <Line
            key={`tick-${label}`}
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke={ON_SKY}
            strokeOpacity={0.7}
            strokeWidth={1.5}
          />,
          <SvgText key={label} x={p.x} y={p.y + 4} fontSize={11} fill={ON_SKY} textAnchor="middle">
            {label}
          </SvgText>,
        ];
      })}
      {hand ? (
        <>
          <Line
            x1={c}
            y1={c}
            x2={hand.x}
            y2={hand.y}
            stroke={ON_SKY}
            strokeWidth={2}
            strokeLinecap="round"
            testID="sun-moon-now"
          />
          <Circle cx={c} cy={c} r={3} fill={ON_SKY} />
        </>
      ) : null}
      {moonUp === 'all-day' ? (
        <Circle cx={c} cy={c} r={MOON_R} fill="none" stroke={colors['text-2']} {...DOTS} testID="sun-moon-moon-ring" />
      ) : moonUp ? (
        <Path
          d={arc(c, moonUp.from, moonUp.to, MOON_R, false)}
          fill="none"
          stroke={colors['text-2']}
          {...DOTS}
          testID="sun-moon-moon-arc"
        />
      ) : null}
      {circle(moonset, false)}
      {circle(moonrise, true)}
    </Svg>
  );
}

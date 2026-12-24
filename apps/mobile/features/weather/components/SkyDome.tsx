import { memo, useId, useMemo } from 'react';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';

import { useTheme } from '../../../shared/theme/theme';
import {
  altitudeDeg,
  moonDistanceKm,
  moonPhaseDeg,
  moonTrack,
  moonWidthExcess,
  sunTrack,
  TRACK_FADE_STEPS,
  type Place,
  type SkyVector,
} from '../sky.utils';
import { domeColors, INK, MOON, ON_SKY, RING_ON_MOON, SUN } from '../skyColors';

interface SkyDomeProps {
  /** Width and height (pt). */
  size: number;
  place: Place;
  /** The location's midnight (UTC ms): the tracks are that day's. */
  dayStart: number;
  now: number;
  sun: SkyVector;
  moon: SkyVector;
}

const RAD = Math.PI / 180;
/** Radius of the horizon and the sky (pt). */
const R = 58;
/** How far the ground is tipped toward the viewer. */
const TILT_DEG = 28;
/** The moon's size changes by ±7 % at most; drawn larger so that it shows. */
const MOON_SIZE_EXAGGERATION = 4;
const SUN_R = 5.5;
/** An average moon. */
const MOON_R = 6.5;

type Point = readonly [x: number, y: number];
type Project = (v: SkyVector) => Point;

/** Northern places look south, southern ones north, so the arcs lean away from the viewer. */
function projection(c: number, north: boolean): Project {
  const flip = north ? -1 : 1;
  const e = TILT_DEG * RAD;
  return (v) => [c + R * flip * v[0], c - R * (v[2] * Math.cos(e) + flip * v[1] * Math.sin(e))];
}

const xy = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** One side of the horizon of a day's track: its full-strength part, and the two ends fading in steps. */
interface TrackPaths {
  full: string;
  fades: { d: string; strength: number }[];
}

function trackPaths(track: readonly SkyVector[], project: Project, above: boolean): TrackPaths {
  const line = (from: number, to: number) => {
    let d = '';
    let pen = false;
    for (let i = from; i <= to; i++) {
      const on = track[i][2] >= 0 === above;
      if (on) d += (pen ? 'L' : 'M') + xy(project(track[i]));
      pen = on;
    }
    // A lone point draws nothing.
    return d.includes('L') ? d : '';
  };
  const n = track.length - 1;
  const fades: TrackPaths['fades'] = [];
  for (let i = 0; i < TRACK_FADE_STEPS; i++) {
    const d = line(i, i + 1) + line(n - i - 1, n - i);
    if (d) fades.push({ d, strength: (i + 0.5) / TRACK_FADE_STEPS });
  }
  return { full: line(TRACK_FADE_STEPS, n - TRACK_FADE_STEPS), fades };
}

/** A track; memoized, as it changes once a day while the dome is redrawn every minute. */
const Track = memo(function Track({
  paths,
  color,
  opacity,
  width,
  dashed = false,
}: {
  paths: TrackPaths;
  color: string;
  opacity: number;
  width: number;
  dashed?: boolean;
}) {
  const stroke = {
    fill: 'none',
    stroke: color,
    strokeWidth: width,
    strokeLinejoin: 'round',
    strokeDasharray: dashed ? [2, 2.5] : undefined,
  } as const;
  return (
    <>
      {paths.full ? <Path d={paths.full} strokeOpacity={opacity} {...stroke} /> : null}
      {paths.fades.map((f) => (
        <Path key={f.strength} d={f.d} strokeOpacity={opacity * f.strength} {...stroke} />
      ))}
    </>
  );
});

/** Direction on the drawing (degrees) from the moon to its bright side: along the sky toward the sun. */
function brightSideDeg(sun: SkyVector, moon: SkyVector, project: Project): number {
  const dot = sun[0] * moon[0] + sun[1] * moon[1] + sun[2] * moon[2];
  const step = (i: 0 | 1 | 2) => moon[i] + (sun[i] - dot * moon[i]) * 0.01;
  const a = project(moon);
  const b = project([step(0), step(1), step(2)]);
  return Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD;
}

/** Lit part of a moon of radius r at the origin, bright side to the right. */
function litPath(r: number, phaseDeg: number): string {
  const c = Math.cos(phaseDeg * RAD);
  const rx = Math.max(0.05, Math.abs(c) * r).toFixed(2);
  return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${c > 0 ? 0 : 1} 0 ${-r}`;
}

const COMPASS: readonly [label: string, v: SkyVector][] = [
  ['N', [0, 0.76, 0]],
  ['E', [0.66, 0, 0]],
  ['S', [0, -0.76, 0]],
  ['W', [-0.66, 0, 0]],
];

/**
 * Sun & moon in 3D: the sky over the place as a dome on the tilted horizon, with today's track of the sun and moon
 * (dashed below the horizon) and both where they are now. A dotted stem runs down to the ground: height and direction.
 */
export function SkyDome({ size, place, dayStart, now, sun, moon }: SkyDomeProps) {
  const { colors } = useTheme();
  const gradientId = `sky${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const c = size / 2;
  const { lat, lon } = place;
  const north = lat >= 0;
  const project = useMemo(() => projection(c, north), [c, north]);
  const tracks = useMemo(() => {
    const sunDay = sunTrack(dayStart, { lat, lon });
    const moonDay = moonTrack(dayStart, { lat, lon });
    return {
      sunUp: trackPaths(sunDay, project, true),
      sunDown: trackPaths(sunDay, project, false),
      moonUp: trackPaths(moonDay, project, true),
      moonDown: trackPaths(moonDay, project, false),
    };
  }, [dayStart, lat, lon, project]);

  const sky = domeColors(altitudeDeg(sun));
  const ry = R * Math.sin(TILT_DEG * RAD);
  const [sunX, sunY] = project(sun);
  const [moonX, moonY] = project(moon);
  const moonUp = moon[2] > 0;
  const moonR = MOON_R * Math.max(0.3, 1 + MOON_SIZE_EXAGGERATION * moonWidthExcess(moonDistanceKm(now)));

  return (
    <Svg width={size} height={size} testID="sun-moon-dome">
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={sky.zenith} />
          <Stop offset="0.85" stopColor={sky.horizon} />
        </LinearGradient>
      </Defs>
      {/* Under the ground. */}
      <Path d={`M${c - R} ${c}A${R} ${R} 0 0 0 ${c + R} ${c}`} fill="none" stroke={colors.border} strokeWidth={1} />
      <Track paths={tracks.sunDown} color={colors.accent} opacity={0.6} width={1} dashed />
      <Track paths={tracks.moonDown} color={colors['text-3']} opacity={0.6} width={1} dashed />
      <Path
        d={`M${c - R} ${c}A${R} ${R} 0 0 1 ${c + R} ${c}A${R} ${ry} 0 0 1 ${c - R} ${c}Z`}
        fill={`url(#${gradientId})`}
        stroke={colors['text-3']}
        strokeOpacity={0.5}
        strokeWidth={0.8}
      />
      <Ellipse cx={c} cy={c} rx={R} ry={ry} fill={sky.land} />
      {COMPASS.map(([label, v]) => {
        const [x, y] = project(v);
        return (
          <SvgText key={label} x={x} y={y + 3.5} fontSize={10} fontWeight="600" fill={ON_SKY} textAnchor="middle">
            {label}
          </SvgText>
        );
      })}
      <Circle cx={c} cy={c} r={1.6} fill={ON_SKY} />
      {/* Outlined, so they read on a bright horizon. */}
      <Track paths={tracks.moonUp} color={INK} opacity={0.55} width={2.9} />
      <Track paths={tracks.moonUp} color={MOON} opacity={1} width={1.5} />
      <Track paths={tracks.sunUp} color={INK} opacity={0.55} width={2.9} />
      <Track paths={tracks.sunUp} color={SUN} opacity={1} width={1.5} />
      {[sun, moon].map((v, i) => {
        if (v[2] <= 0) return null;
        const foot = project([v[0], v[1], 0]);
        return (
          <G key={i}>
            <Path
              d={`M${c} ${c}L${xy(foot)}L${xy(project(v))}`}
              fill="none"
              stroke={ON_SKY}
              strokeOpacity={0.7}
              strokeWidth={0.9}
              strokeDasharray={[1.5, 1.5]}
            />
            <Circle cx={foot[0]} cy={foot[1]} r={1.5} fill={ON_SKY} />
          </G>
        );
      })}
      <Circle
        cx={sunX}
        cy={sunY}
        r={SUN_R}
        fill={SUN}
        stroke={INK}
        strokeWidth={0.7}
        opacity={sun[2] > 0 ? 1 : 0.4}
        testID="sun-moon-dome-sun"
      />
      <G transform={`translate(${moonX} ${moonY})`} opacity={moonUp ? 1 : 0.45} testID="sun-moon-dome-moon">
        <Circle r={moonR} fill={sky.moonShade} />
        <Path
          transform={`rotate(${brightSideDeg(sun, moon, project)})`}
          d={litPath(moonR, moonPhaseDeg(now))}
          fill={MOON}
        />
        <Circle r={moonR} fill="none" stroke={INK} strokeOpacity={0.6} strokeWidth={0.8} />
      </G>
      {/* An average moon, for comparison. */}
      {Math.abs(moonR - MOON_R) > 0.4 ? (
        <Circle
          cx={moonX}
          cy={moonY}
          r={MOON_R}
          fill="none"
          stroke={moonR > MOON_R ? RING_ON_MOON : ON_SKY}
          strokeWidth={0.8}
          strokeDasharray={[1.6, 1.4]}
          opacity={moonUp ? 1 : 0.5}
          testID="sun-moon-dome-average"
        />
      ) : null}
    </Svg>
  );
}

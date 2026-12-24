import { View } from 'react-native';
import { DenseText } from '../../../shared/ui/DenseText';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import type { ForecastDay } from '@weather-cloud/shared';

import { SectionHeader } from '../../../shared/ui/SectionHeader';
import { Icon } from '../../../shared/ui/Icon';
import { useTheme, withAlpha, TNUM } from '../../../shared/theme/theme';
import {
  civilTwilight,
  dialAngle,
  formatTimeParts,
  isoOffsetMinutes,
  minutesToTimeParts,
  moonTimes,
  nextFullMoon,
  sunMoonDial,
} from '../weather.utils';

interface SunMoonSectionProps {
  /** Today's forecast day (sunrise/sunset, moonrise/moonset, moon phase). */
  today: ForecastDay | null | undefined;
  /** Location, for first / last light (civil twilight, computed: the forecast has no twilight times). */
  lat?: number | null;
  lon?: number | null;
  now: number;
  testID?: string;
}

const SIZE = 132;
const C = SIZE / 2;
const R = 56; // ring radius
const DOT_SUN = 5.5;
const DOT_MOON = 4.5;

type AstroEvent = 'sunrise' | 'sunset' | 'moonrise' | 'moonset';

/** Event dot fills (owner choice), the same in both schemes; a thin text-3 ring keeps white and black visible. */
export const EVENT_FILL: Record<AstroEvent, string> = {
  sunrise: '#f5c842', // yellow
  sunset: '#e5484d', // red
  moonrise: '#ffffff', // white
  moonset: '#000000', // black
};

/** Point on a circle of radius r at a dial angle (degrees clockwise from the top). */
function polar(deg: number, r: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: C + r * Math.sin(a), y: C - r * Math.cos(a) };
}

/** Pie sector from angle a to angle b, clockwise. */
function sector(a: number, b: number, r: number): string {
  const sweep = (((b - a) % 360) + 360) % 360;
  const p1 = polar(a, r);
  const p2 = polar(b, r);
  const large = sweep > 180 ? 1 : 0;
  return `M ${C} ${C} L ${p1.x} ${p1.y} A ${r} ${r} 0 ${large} 1 ${p2.x} ${p2.y} Z`;
}

type TimeParts = { time: string; period: 'AM' | 'PM' } | null;

/** One list row: a swatch (event dot, or the twilight shade), label, mono time or "—". */
function TimeRow({
  label,
  time,
  swatch,
  shape = 'dot',
  testID,
}: {
  label: string;
  time: TimeParts;
  /** Fill of the 10 pt swatch. */
  swatch: string;
  /** Square for a shaded band (twilight), circle for a dot on the ring. */
  shape?: 'dot' | 'band';
  testID: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      className="h-6 flex-row items-center"
      accessible
      accessibilityLabel={time ? `${label} ${time.time} ${time.period}` : `No ${label.toLowerCase()} today`}
      testID={testID}
    >
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: shape === 'dot' ? 5 : 2,
          backgroundColor: swatch,
          borderWidth: 1,
          borderColor: colors['text-3'],
        }}
      />
      <DenseText className="ml-2 w-20 text-label text-text-2">{label}</DenseText>
      <View className="flex-1 items-end">
        {time ? (
          <DenseText className="text-label text-text-1" style={{ textAlign: 'right' }}>
            <DenseText style={TNUM}>{time.time}</DenseText>
            <DenseText className="text-caption text-text-2">{` ${time.period}`}</DenseText>
          </DenseText>
        ) : (
          <DenseText style={[TNUM, { textAlign: 'right' }]} className="text-label text-text-3">—</DenseText>
        )}
      </View>
    </View>
  );
}

/**
 * Sun & moon: a 24-hour dial (noon at the top, midnight at the bottom):
 * day, twilight (sunset → last light, first light → sunrise, lighter) and
 * night (darker) shading, rise/set times as dots on the ring and a hand at
 * the location's current time. Times on the right, centred on the dial; below,
 * the moon phase under the dial and the next full moon under the times.
 */
export function SunMoonSection({ today, lat, lon, now, testID }: SunMoonSectionProps) {
  const { colors, scheme } = useTheme();
  if (!today) return null;
  // Night darker than day in both schemes.
  const dayFill = withAlpha(colors.accent, scheme === 'dark' ? 0.28 : 0.14);
  const nightFill = scheme === 'dark' ? 'rgba(0,0,0,0.6)' : withAlpha(colors['text-3'], 0.38);
  const twilightFill = scheme === 'dark' ? 'rgba(0,0,0,0.22)' : withAlpha(colors['text-3'], 0.16);
  const dial = sunMoonDial(today, now);
  const tw = civilTwilight(today, lat, lon);
  // Night spans last light → first light; without twilight times (or none at this latitude) it falls back to
  // sunset → sunrise. Twilight is drawn under it from sunset → sunrise.
  const nightFrom = tw.lastLight ?? dial.sunset;
  const nightTo = tw.firstLight ?? dial.sunrise;
  const moon = moonTimes(today);
  const offset = isoOffsetMinutes(today.sunrise) ?? isoOffsetMinutes(today.sunset);
  const fullMoon = offset === null ? null : nextFullMoon(now, offset);

  const ticks = [0, 6, 12, 18].map((h) => dialAngle(h * 60));
  const tickLabels: [number, string][] = [
    [12, '12p'],
    [18, '6p'],
    [0, '12a'],
    [6, '6a'],
  ];
  const dots: { min: number | null; id: AstroEvent }[] = [
    { min: dial.moonrise, id: 'moonrise' },
    { min: dial.moonset, id: 'moonset' },
    { min: dial.sunrise, id: 'sunrise' },
    { min: dial.sunset, id: 'sunset' },
  ];

  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="Sun & moon" />
      <View className="mx-4 rounded-lg bg-surface p-3">
        <View className="flex-row items-center">
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Svg width={SIZE} height={SIZE} testID="sun-moon-dial">
              <Circle cx={C} cy={C} r={R} fill={dayFill} />
              {dial.sunrise !== null && dial.sunset !== null && tw.firstLight !== null && tw.lastLight !== null && (
                <Path
                  d={sector(dialAngle(dial.sunset), dialAngle(dial.sunrise), R)}
                  fill={twilightFill}
                  testID="sun-moon-twilight"
                />
              )}
              {nightFrom !== null && nightTo !== null && (
                <Path
                  d={sector(dialAngle(nightFrom), dialAngle(nightTo), R)}
                  fill={nightFill}
                  testID="sun-moon-night"
                />
              )}
              <Circle cx={C} cy={C} r={R} fill="none" stroke={colors.border} strokeWidth={1.5} />
              {ticks.map((a) => {
                const p1 = polar(a, R - 5);
                const p2 = polar(a, R);
                return (
                  <Line key={a} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={colors['text-3']} strokeWidth={1.5} />
                );
              })}
              {tickLabels.map(([h, label]) => {
                const p = polar(dialAngle(h * 60), R - 15);
                return (
                  <SvgText key={label} x={p.x} y={p.y + 4} fontSize={11} fill={colors['text-2']} textAnchor="middle">
                    {label}
                  </SvgText>
                );
              })}
              {dial.now !== null &&
                (() => {
                  const p = polar(dialAngle(dial.now), R - 2);
                  return (
                    <>
                      <Line
                        x1={C}
                        y1={C}
                        x2={p.x}
                        y2={p.y}
                        stroke={colors['text-1']}
                        strokeWidth={2}
                        strokeLinecap="round"
                        testID="sun-moon-now"
                      />
                      <Circle cx={C} cy={C} r={3} fill={colors['text-1']} />
                    </>
                  );
                })()}
              {dots.map((d) => {
                if (d.min === null) return null;
                const p = polar(dialAngle(d.min), R);
                return (
                  <Circle
                    key={d.id}
                    cx={p.x}
                    cy={p.y}
                    r={d.id.startsWith('sun') ? DOT_SUN : DOT_MOON}
                    fill={EVENT_FILL[d.id]}
                    stroke={colors['text-3']}
                    strokeWidth={1}
                    testID={`sun-moon-dot-${d.id}`}
                  />
                );
              })}
            </Svg>
          </View>
          <View className="ml-4 flex-1" testID="sun-moon-times">
            <TimeRow
              label="First light"
              time={minutesToTimeParts(tw.firstLight)}
              swatch={twilightFill}
              shape="band"
              testID="sun-moon-first-light"
            />
            <TimeRow
              label="Sunrise"
              time={formatTimeParts(today.sunrise)}
              swatch={EVENT_FILL.sunrise}
              testID="sun-moon-sunrise"
            />
            <TimeRow
              label="Sunset"
              time={formatTimeParts(today.sunset)}
              swatch={EVENT_FILL.sunset}
              testID="sun-moon-sunset"
            />
            <TimeRow
              label="Last light"
              time={minutesToTimeParts(tw.lastLight)}
              swatch={twilightFill}
              shape="band"
              testID="sun-moon-last-light"
            />
            {moon && (
              <>
                <TimeRow
                  label="Moonrise"
                  time={formatTimeParts(today.moonrise)}
                  swatch={EVENT_FILL.moonrise}
                  testID="sun-moon-moonrise"
                />
                <TimeRow
                  label="Moonset"
                  time={formatTimeParts(today.moonset)}
                  swatch={EVENT_FILL.moonset}
                  testID="sun-moon-moonset"
                />
              </>
            )}
          </View>
        </View>
        {/* Same columns as above: phase centred under the dial, full moon under the times, on one centre line. */}
        <View className="mt-1 flex-row items-center">
          <View className="flex-row items-center justify-center" style={{ width: SIZE }}>
            {moon?.phase ? (
              <View className="flex-row items-center" testID="sun-moon-phase">
                <Icon name={moon.icon} size={14} role="text-2" testID="sun-moon-phase-glyph" />
                <DenseText className="ml-1.5 text-caption text-text-2" numberOfLines={1}>
                  {moon.phase}
                </DenseText>
              </View>
            ) : null}
          </View>
          <View className="ml-4 flex-1 items-center">
            {fullMoon ? (
              <DenseText
                className="text-center text-caption text-text-2"
                accessibilityLabel={`Next full moon ${fullMoon.spoken}`}
                testID="sun-moon-full-moon"
              >
                {`Next full moon ${fullMoon.short}`}
              </DenseText>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

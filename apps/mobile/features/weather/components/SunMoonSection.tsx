import { Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import type { ForecastDay } from '@weather-cloud/shared';

import { SectionHeader } from '../../../shared/ui/SectionHeader';
import { Icon } from '../../../shared/ui/Icon';
import { useTheme, withAlpha } from '../../../shared/theme/theme';
import { dialAngle, formatTimeParts, moonTimes, sunMoonDial } from '../weather.utils';

interface SunMoonSectionProps {
  /** Today's forecast day (sunrise/sunset, moonrise/moonset, moon phase). */
  today: ForecastDay | null | undefined;
  now: number;
  testID?: string;
}

const SIZE = 132;
const C = SIZE / 2;
const R = 56; // ring radius
const DOT_SUN = 5.5;
const DOT_MOON = 4.5;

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

function TimeRow({
  label,
  iso,
  kind,
  testID,
}: {
  label: string;
  iso: string | null | undefined;
  kind: 'sun' | 'moon';
  testID: string;
}) {
  const { colors } = useTheme();
  const t = formatTimeParts(iso);
  return (
    <View
      className="h-6 flex-row items-center"
      accessible
      accessibilityLabel={t ? `${label} ${t.time} ${t.period}` : `No ${label.toLowerCase()} today`}
      testID={testID}
    >
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          backgroundColor: kind === 'sun' ? colors.accent : colors.surface,
          borderWidth: kind === 'moon' ? 2 : 0,
          borderColor: colors['text-1'],
        }}
      />
      <Text className="ml-2 w-20 text-label text-text-2">{label}</Text>
      {t ? (
        <Text className="text-label text-text-1">
          <Text className="font-mono">{t.time}</Text>
          <Text className="text-caption text-text-2">{` ${t.period}`}</Text>
        </Text>
      ) : (
        <Text className="font-mono text-label text-text-3">—</Text>
      )}
    </View>
  );
}

/**
 * Sun & moon: a 24-hour dial (noon at the top, midnight at the bottom) with
 * the night shaded, today's rise/set times as dots on the ring and a hand at
 * the location's current time; the times listed on the right.
 */
export function SunMoonSection({ today, now, testID }: SunMoonSectionProps) {
  const { colors, scheme } = useTheme();
  if (!today) return null;
  // Night darker than day in both schemes.
  const dayFill = withAlpha(colors.accent, scheme === 'dark' ? 0.28 : 0.14);
  const nightFill = scheme === 'dark' ? 'rgba(0,0,0,0.5)' : withAlpha(colors['text-3'], 0.3);
  const dial = sunMoonDial(today, now);
  const moon = moonTimes(today);

  const ticks = [0, 6, 12, 18].map((h) => dialAngle(h * 60));
  const tickLabels: [number, string][] = [
    [12, '12p'],
    [18, '6p'],
    [0, '12a'],
    [6, '6a'],
  ];
  const dots: { min: number | null; kind: 'sun' | 'moon'; id: string }[] = [
    { min: dial.moonrise, kind: 'moon', id: 'moonrise' },
    { min: dial.moonset, kind: 'moon', id: 'moonset' },
    { min: dial.sunrise, kind: 'sun', id: 'sunrise' },
    { min: dial.sunset, kind: 'sun', id: 'sunset' },
  ];

  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="Sun & moon" />
      <View className="mx-4 flex-row items-center rounded-lg bg-surface p-3">
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Svg width={SIZE} height={SIZE} testID="sun-moon-dial">
            <Circle cx={C} cy={C} r={R} fill={dayFill} />
            {dial.sunrise !== null && dial.sunset !== null && (
              <Path
                d={sector(dialAngle(dial.sunset), dialAngle(dial.sunrise), R)}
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
              return d.kind === 'sun' ? (
                <Circle
                  key={d.id}
                  cx={p.x}
                  cy={p.y}
                  r={DOT_SUN}
                  fill={colors.accent}
                  stroke={colors.surface}
                  strokeWidth={1.5}
                  testID={`sun-moon-dot-${d.id}`}
                />
              ) : (
                <Circle
                  key={d.id}
                  cx={p.x}
                  cy={p.y}
                  r={DOT_MOON}
                  fill={colors.surface}
                  stroke={colors['text-1']}
                  strokeWidth={2}
                  testID={`sun-moon-dot-${d.id}`}
                />
              );
            })}
          </Svg>
        </View>
        <View className="ml-4 flex-1">
          <TimeRow label="Sunrise" iso={today.sunrise} kind="sun" testID="sun-moon-sunrise" />
          <TimeRow label="Sunset" iso={today.sunset} kind="sun" testID="sun-moon-sunset" />
          {moon && (
            <>
              <TimeRow label="Moonrise" iso={today.moonrise} kind="moon" testID="sun-moon-moonrise" />
              <TimeRow label="Moonset" iso={today.moonset} kind="moon" testID="sun-moon-moonset" />
              {moon.phase ? (
                <View className="h-6 flex-row items-center" testID="sun-moon-phase">
                  <Icon name={moon.icon} size={14} role="text-2" testID="sun-moon-phase-glyph" />
                  <Text className="ml-2 text-label text-text-2" numberOfLines={1}>
                    {moon.phase}
                  </Text>
                </View>
              ) : null}
            </>
          )}
        </View>
      </View>
    </View>
  );
}

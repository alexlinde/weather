import { useMemo } from 'react';
import { View } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';

import { Icon } from '../../../shared/ui/Icon';
import { DenseText } from '../../../shared/ui/DenseText';
import { SectionHeader } from '../../../shared/ui/SectionHeader';
import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { useTheme, TNUM } from '../../../shared/theme/theme';
import {
  bandLevelAt,
  dayStartMs,
  forecastBands,
  moonDistanceKm,
  moonPosition,
  moonUpHours,
  skyBands,
  sunPosition,
  supermoonKm,
  type Place,
} from '../sky.utils';
import { INK, LEVEL_FILL, MOON } from '../skyColors';
import { useSunMoonViewStore } from '../sunMoonView.store';
import {
  civilTwilight,
  forecastOffsetMinutes,
  formatTimeParts,
  minutesToTimeParts,
  moonSizeWords,
  moonTimes,
  nextFullMoon,
  skyPositionWords,
  sunMoonDial,
} from '../weather.utils';
import { SkyDome } from './SkyDome';
import { SunMoonDial } from './SunMoonDial';
import { SunMoonViewButton } from './SunMoonViewButton';

interface SunMoonSectionProps {
  /** Today's forecast day (sunrise/sunset, moonrise/moonset, moon phase). */
  today: ForecastDay | null | undefined;
  /** Location, for the sun's and moon's positions and first / last light. Without it: the dial only. */
  lat?: number | null;
  lon?: number | null;
  now: number;
  testID?: string;
}

/** Width and height of either drawing (pt). */
const SIZE = 132;
/** Width the time list needs (pt): swatch column, then text that grows with the text size. */
const SWATCH_COLUMN = 18;
const LIST_TEXT_WIDTH = 120;

type TimeParts = { time: string; period: 'AM' | 'PM' } | null;

/** What the dial shows at a time: a square in the shade it changes to, a circle for the moon's track. */
type Swatch = { fill: string; circle?: { stroke: string } };

const SWATCHES = {
  firstLight: { fill: LEVEL_FILL.twilight },
  sunrise: { fill: LEVEL_FILL.day },
  sunset: { fill: LEVEL_FILL.twilight },
  lastLight: { fill: LEVEL_FILL.night },
  moonrise: { fill: MOON, circle: { stroke: INK } },
  moonset: { fill: INK, circle: { stroke: MOON } },
} satisfies Record<string, Swatch>;

/** One list row: swatch, label, time or "—". */
function TimeRow({ label, time, swatch, testID }: { label: string; time: TimeParts; swatch: Swatch; testID: string }) {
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
          borderRadius: swatch.circle ? 5 : 2,
          backgroundColor: swatch.fill,
          borderWidth: swatch.circle ? 1.2 : 1,
          borderColor: swatch.circle?.stroke ?? colors['text-3'],
        }}
        testID={`${testID}-swatch`}
      />
      <DenseText className="ml-2 text-label text-text-2">{label}</DenseText>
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
 * Sun & moon: a 24-hour dial (2D) or the sky dome (3D), flipped with the button in the title row, and the day's times on
 * the right. Below: the moon phase and the next full moon, then where the moon is now and how large it looks.
 * The times come from the forecast (first / last light: computed); positions are computed for the location.
 */
export function SunMoonSection({ today, lat, lon, now, testID }: SunMoonSectionProps) {
  const view = useSunMoonViewStore((s) => s.view);
  // Beside the drawing; on very narrow screens the row wraps and it takes the full width below.
  const besideDrawing = {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: SWATCH_COLUMN + LIST_TEXT_WIDTH * useDenseFontScale(),
  };
  const place = useMemo<Place | null>(
    () => (Number.isFinite(lat) && Number.isFinite(lon) ? { lat: lat as number, lon: lon as number } : null),
    [lat, lon],
  );
  const offset = forecastOffsetMinutes(today);
  // Without any time in the forecast (polar days), midnight by the sun: good enough to shade the dial.
  const dayStart = dayStartMs(now, offset ?? (place ? Math.round(place.lon / 15) * 60 : 0));
  const dial = sunMoonDial(today, now);
  const in3d = view === '3d' && place !== null;
  const bands = useMemo(
    () => (in3d ? null : place ? skyBands(dayStart, place) : forecastBands(dial.sunrise, dial.sunset)),
    [in3d, place, dayStart, dial.sunrise, dial.sunset],
  );
  if (!today) return null;

  const tw = civilTwilight(today, lat, lon);
  const moon = moonTimes(today);
  const fullMoon = offset === null ? null : nextFullMoon(now, offset);
  const sunNow = place && sunPosition(now, place);
  const moonNow = place && moonPosition(now, place);
  const sunWords = sunNow && skyPositionWords(sunNow);
  const moonWords = moonNow && skyPositionWords(moonNow);
  const supermoon = supermoonKm(dayStart);
  const moonSize = supermoon === null ? moonSizeWords(moonDistanceKm(now)) : `Supermoon, ${moonSizeWords(supermoon, true)}`;
  const clock = minutesToTimeParts(dial.now === null ? null : Math.floor(dial.now));

  // Spoken for the drawing: what it shows that the texts around it do not say.
  const spoken = [
    [
      in3d ? `Sky dome facing ${place.lat >= 0 ? 'south' : 'north'}` : '24-hour dial',
      clock && `${clock.time} ${clock.period}`,
      bands && dial.now !== null && bandLevelAt(bands, dial.now),
    ],
    [sunWords && `Sun ${sunWords.spoken}`],
    [in3d && moonWords && `Moon ${moonWords.spoken}`],
  ]
    .map((sentence) => sentence.filter(Boolean).join(', '))
    .filter(Boolean)
    .join('. ');

  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="Sun & moon" right={place ? <SunMoonViewButton /> : null} />
      <View className="mx-4 rounded-lg bg-surface p-3">
        <View className="flex-row flex-wrap items-center justify-center gap-x-4">
          <View accessible accessibilityRole="image" accessibilityLabel={spoken} testID="sun-moon-drawing">
            {in3d && sunNow && moonNow ? (
              <SkyDome size={SIZE} place={place} dayStart={dayStart} now={now} sun={sunNow} moon={moonNow} />
            ) : bands ? (
              <SunMoonDial
                size={SIZE}
                bands={bands}
                moonUp={moonUpHours(dial.moonrise, dial.moonset, moon !== null && moonNow !== null && moonNow[2] > 0)}
                moonrise={dial.moonrise}
                moonset={dial.moonset}
                now={dial.now}
              />
            ) : null}
          </View>
          <View style={besideDrawing} testID="sun-moon-times">
            <TimeRow
              label="First light"
              time={minutesToTimeParts(tw.firstLight)}
              swatch={SWATCHES.firstLight}
              testID="sun-moon-first-light"
            />
            <TimeRow
              label="Sunrise"
              time={formatTimeParts(today.sunrise)}
              swatch={SWATCHES.sunrise}
              testID="sun-moon-sunrise"
            />
            <TimeRow
              label="Sunset"
              time={formatTimeParts(today.sunset)}
              swatch={SWATCHES.sunset}
              testID="sun-moon-sunset"
            />
            <TimeRow
              label="Last light"
              time={minutesToTimeParts(tw.lastLight)}
              swatch={SWATCHES.lastLight}
              testID="sun-moon-last-light"
            />
            {moon && (
              <>
                <TimeRow label="Moonrise" time={moon.rise} swatch={SWATCHES.moonrise} testID="sun-moon-moonrise" />
                <TimeRow label="Moonset" time={moon.set} swatch={SWATCHES.moonset} testID="sun-moon-moonset" />
              </>
            )}
          </View>
        </View>
        {/* Same columns as above: phase centred under the dial, full moon under the times, on one centre line. */}
        <View className="mt-1 flex-row flex-wrap items-center justify-center gap-x-4">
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
          <View className="items-center" style={besideDrawing}>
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
        {moonWords ? (
          <View
            className="mt-2.5 flex-row flex-wrap justify-between gap-x-3 border-t border-border pt-2"
            accessible
            accessibilityLabel={`Moon ${moonWords.spoken}. ${moonSize.replace('%', ' percent')}`}
            testID="sun-moon-position"
          >
            <DenseText className="text-caption text-text-1">{`Moon ${moonWords.short}`}</DenseText>
            <DenseText className="text-caption text-text-1">{moonSize}</DenseText>
          </View>
        ) : null}
      </View>
    </View>
  );
}

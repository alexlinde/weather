/**
 * Help (`/help`; `/radar-help` redirects to `/help?section=map`). Opened by the
 * "i" button on the radar screen (`?section=map`) and by "Help" in the Settings
 * sheet (gear on the home screen). A plain-language guide for family members in three groups:
 * the radar map, home screen readings, staying safe. A contents block at the
 * top scrolls to each group or subsection. Explains the radar, every
 * product chip (with the real color legends from the product registry),
 * warnings, the pin card, 2D / 3D, the timeline and the gestures.
 *
 * Colors come from the same data the map uses: `NWS_DBZ_COLORS` for
 * reflectivity, the registry's ramp via `RadarLegendStrip` for the other
 * products, `ALERT_COLORS` for warnings.
 */
import { createContext, type ComponentRef, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { Platform, ScrollView, Text, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { API_BASE_URL } from '../../../shared/lib/constants';
import { Icon } from '../../../shared/ui/Icon';
import { SheetHeader } from '../../../shared/ui/SheetHeader';
import { SHEET_EDGES } from '../../../shared/lib/closeModal';
import { ALERT_COLORS } from '../../alerts/alerts.utils';
import { useWeatherStore } from '../../weather/weather.store';
import { NWS_DBZ_COLORS } from '../../radar/colors';
import { productForUnits } from '../../radar/radarLegendStrip.utils';
import { useRadarProductStore } from '../../radar/radarProduct.store';
import type { RadarProduct } from '../../radar/radarProducts.utils';
import { RadarLegendStrip } from '../../radar/components/RadarLegendStrip';

const rgb = (i: number) => {
  const b = NWS_DBZ_COLORS[i];
  return `rgb(${b.r},${b.g},${b.b})`;
};

/** Reflectivity color groups (indices into `NWS_DBZ_COLORS`), mildest first. */
const DBZ_GROUPS: { id: string; range: string; colors: number[]; name: string; meaning: string }[] = [
  {
    id: 'green',
    range: '5 to 25',
    colors: [0, 1, 2, 3],
    name: 'Greens',
    meaning: 'Light. Drizzle or light rain. Some of it may dry up before it reaches the ground.',
  },
  { id: 'yellow', range: '25 to 35', colors: [4, 5], name: 'Yellow and gold', meaning: 'Moderate rain. Umbrella weather.' },
  { id: 'orange', range: '35 to 40', colors: [6], name: 'Orange', meaning: 'Heavy rain. Roads can start to pond.' },
  {
    id: 'red',
    range: '40 to 50',
    colors: [7, 8],
    name: 'Red and dark red',
    meaning: 'Very heavy rain. Usually a thunderstorm. Small hail is possible.',
  },
  {
    id: 'purple',
    range: '50 to 60',
    colors: [9, 10],
    name: 'Magenta and purple',
    meaning: 'Intense. Torrential rain and hail are likely.',
  },
  {
    id: 'white',
    range: '60 and up',
    colors: [11, 12],
    name: 'White and pale blue',
    meaning: 'Extreme. Large hail is likely. Take shelter.',
  },
];

/** The warning types drawn on the map (`POLYGON_EVENTS` in backend/alerts.py), in the order shown. */
const WARNING_ROWS: { event: string; meaning: string }[] = [
  { event: 'Tornado Warning', meaning: 'A tornado is happening or about to. Take shelter now.' },
  { event: 'Severe Thunderstorm Warning', meaning: 'Damaging wind (58 mph or more) and/or hail an inch or larger.' },
  {
    event: 'Flash Flood Warning',
    meaning: 'Flooding is happening or about to. Stay off flooded roads. (Shown green, not red, so it stands out on the map.)',
  },
  { event: 'Special Marine Warning', meaning: 'Strong storm winds over coastal waters or large lakes. Same orange as severe thunderstorm.' },
  { event: 'Extreme Wind Warning', meaning: 'Extreme straight-line winds, as in a hurricane eyewall. Take shelter.' },
  { event: 'Snow Squall Warning', meaning: 'A short, intense burst of snow and wind. Roads can turn white and slick in minutes.' },
  { event: 'Dust Storm Warning', meaning: 'Blowing dust that cuts visibility to near zero.' },
];

/** Per-product help. Units and color words match the registry (`backend/products.py`). */
const PRODUCTS: {
  id: string;
  chip: string;
  title: string;
  what: string;
  scale: string;
  use: string;
}[] = [
  {
    id: 'mesh',
    chip: 'Hail',
    title: 'Hail (MESH)',
    what: 'The biggest hail the radar thinks a storm has made, as the width of the stones. MESH stands for Maximum Estimated Size of Hail.',
    scale: 'Inches (millimeters if your app is set to Metric or British). Blue is under an inch. Green is 1 to 2 inches (already severe), yellow and orange are 2 to 3 inches, and red, magenta and white are the very largest, 3 inches and up. A quarter is 1 inch, a golf ball is about 1.75.',
    use: 'Color on your area means the radar thinks hail may be falling there. Hail of 1 inch or more counts as severe. This is an estimate, so it can run big or small.',
  },
  {
    id: 'vil',
    chip: 'VIL',
    title: 'VIL (storm water content)',
    what: 'VIL is Vertically Integrated Liquid: how much water is stacked up inside a storm, from the ground to the top of the cloud.',
    scale: 'kg per square meter. Blue and green are ordinary rain clouds. Yellow to red is a strong storm. Purple and white are the heaviest.',
    use: 'The higher the number, the bigger and stronger the storm. Very high values often go with hail and strong winds. Handy for spotting which storm in a cluster is the worst.',
  },
  {
    id: 'echotop18',
    chip: 'Tops',
    title: 'Echo tops (storm height)',
    what: 'How high the top of each storm reaches. The radar looks for the highest point where it still sees rain or ice.',
    scale: 'Thousands of feet (kft). Gray and teal are low clouds, then blue, green, yellow and red as the tops climb past 30, 40 and 50 thousand feet.',
    use: 'Taller means a stronger updraft, the rising air that feeds a storm. Ordinary showers top out around 20 to 30 thousand feet. Tops over about 40 thousand feet usually mean a strong thunderstorm.',
  },
  {
    id: 'rotation60',
    chip: 'Rot',
    title: 'Rotation tracks (last hour)',
    what: 'Where air inside a storm has been spinning near the ground during the past 60 minutes. The map paints a streak along the path of that spin.',
    scale: 'Spin strength in thousandths of a second (0.001 per second). Gray is weak, yellow is notable, red is strong, pink and white are very strong, cyan is the strongest.',
    use: 'A bright streak shows where a storm has been rotating, which is how tornadoes form. It is a clue, not proof: many rotating storms never make a tornado. Only the NWS can issue a Tornado Warning, so check the warnings too.',
  },
  {
    id: 'qpe1h',
    chip: 'Rain',
    title: 'Rain (past hour)',
    what: 'How much rain the radar estimates has fallen in the last hour. It is the radar alone, with no rain gauges.',
    scale: 'Inches (millimeters if Metric or British). Gray is under a quarter inch, cyan and green are a quarter inch to about an inch, purple and blue are 1 to 2 inches, and yellow, orange and red are 2½ inches or more.',
    use: 'Good for judging flooding risk: a lot of rain in an hour on the same spot is what causes flash floods. A real rain gauge beats the radar when you have one, and the estimate is weaker for snow and hail.',
  },
  {
    id: 'preciptype',
    chip: 'Type',
    title: 'Rain / snow (type)',
    what: 'What is falling, not how hard. NOAA (the US weather agency) works it out from the radar together with temperatures from a weather model.',
    scale: 'Four kinds, no numbers. Green is steady rain, orange is convective rain (the bursts that come from showers and thunderstorms), blue is snow, and magenta is rain mixed with hail.',
    use: 'Good for seeing where rain turns to snow, for example along a mountain road. It is an estimate, so expect it to be off near the line between the two. Sleet and freezing rain are not shown separately: they appear as rain or snow, so do not use this layer to rule out ice.',
  },
];

const HelpLayout = createContext<(id: string, y: number) => void>(() => {});

/** Top-level group heading. A direct child of the scroll content, so its `y` is a scroll offset. */
function GroupHeader({ id, title, blurb }: { id: GroupId; title: string; blurb: string }) {
  const onLayout = useContext(HelpLayout);
  return (
    <View
      className="mt-10 border-b border-border pb-2"
      onLayout={(e: LayoutChangeEvent) => onLayout(id, e.nativeEvent.layout.y)}
      testID={`help-group-${id}`}
    >
      <Text className="text-title font-semibold text-text-1" accessibilityRole="header">
        {title}
      </Text>
      <Text className="mt-1 text-label text-text-2">{blurb}</Text>
    </View>
  );
}

function BackToTop({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      className="mt-5 min-h-[44px] justify-center self-start"
      accessibilityRole="button"
      accessibilityLabel="Back to top"
      testID="help-back-to-top"
    >
      <Text className="text-label font-semibold text-accent">Back to top</Text>
    </TouchableOpacity>
  );
}

type GroupId = 'map' | 'home' | 'safety';

/** Sharing a section as a picture is in the iOS app only. */
const CAN_SHARE = Platform.OS === 'ios';

const GROUPS: { id: GroupId; title: string; blurb: string; subs: { id: string; label: string }[] }[] = [
  {
    id: 'map',
    title: 'The radar map',
    blurb: 'The colors, layers, buttons and gestures on the radar screen.',
    subs: [
      { id: 'basics', label: 'What you see' },
      { id: 'reflectivity', label: 'Reflectivity' },
      { id: 'products', label: 'Other layers' },
      { id: 'warnings', label: 'Warnings' },
      { id: 'locations', label: 'Locations' },
      { id: 'pin', label: 'Pin card' },
      { id: '3d', label: '2D / 3D' },
      { id: 'slice', label: 'Slice' },
      { id: 'timeline', label: 'Timeline' },
      { id: 'gestures', label: 'Gestures' },
    ],
  },
  {
    id: 'home',
    title: 'Home screen readings',
    blurb: 'What the numbers and arrows on the home screen tell you.',
    subs: [
      { id: 'station', label: 'Weather station' },
      { id: 'humidity', label: 'Dew point and humidity' },
      { id: 'pressure', label: 'Pressure trend' },
      { id: 'sunmoon', label: 'Sun and moon' },
      ...(CAN_SHARE ? [{ id: 'share', label: 'Sharing' }] : []),
    ],
  },
  { id: 'safety', title: 'Staying safe', blurb: 'What this app is, and is not.', subs: [] },
];

const SCROLL_MARGIN = 8;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const onLayout = useContext(HelpLayout);
  return (
    <View
      className="mt-7"
      onLayout={(e: LayoutChangeEvent) => onLayout(id, e.nativeEvent.layout.y)}
      testID={`radar-help-section-${id}`}
    >
      <Text className="text-headline font-semibold text-text-1" accessibilityRole="header">
        {title}
      </Text>
      <View className="mt-2 gap-2">{children}</View>
    </View>
  );
}

function P({ children, muted }: { children: string; muted?: boolean }) {
  return <Text className={`text-body ${muted ? 'text-text-2' : 'text-text-1'}`}>{children}</Text>;
}

function Bullet({ label, children }: { label?: string; children: string }) {
  return (
    <View className="flex-row gap-2">
      <Text className="text-body text-text-3">{'•'}</Text>
      <Text className="flex-1 text-body text-text-1">
        {label ? <Text className="font-semibold">{`${label}  `}</Text> : null}
        {children}
      </Text>
    </View>
  );
}

function Swatch({ color }: { color: string }) {
  return <View style={{ width: 18, height: 18, borderRadius: 4, backgroundColor: color }} className="border border-border" />;
}

function Card({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View className="gap-2 rounded-lg bg-surface p-3" testID={testID}>
      {children}
    </View>
  );
}

function ProductCard({ p, product }: { p: (typeof PRODUCTS)[number]; product: RadarProduct | null }) {
  return (
    <Card testID={`radar-help-product-${p.id}`}>
      <View className="flex-row items-center gap-2">
        <Text className="rounded-md border border-border px-2 py-0.5 text-label font-semibold text-text-1">{p.chip}</Text>
        <Text className="flex-1 text-body font-semibold text-text-1">{p.title}</Text>
      </View>
      <Text className="text-body text-text-1">{p.what}</Text>
      {product ? (
        <View className="py-1">
          <RadarLegendStrip product={product} testID={`radar-help-legend-${p.id}`} />
        </View>
      ) : null}
      <Text className="text-label text-text-2">{p.scale}</Text>
      <Text className="text-body text-text-1">
        <Text className="font-semibold">{'How to use it  '}</Text>
        {p.use}
      </Text>
    </Card>
  );
}

export function HelpScreen() {
  const router = useRouter();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Record<string, number>>({});
  const pending = useRef<string | undefined>(section);

  const scrollTo = useCallback((id: string) => {
    const y = offsets.current[id];
    if (y === undefined) return false;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - SCROLL_MARGIN), animated: true });
    return true;
  }, []);

  // Every group and section reports its offset (a direct child of the scroll
  // content, so `y` is the scroll offset). A pending `section` param scrolls as
  // soon as its target has been laid out.
  const onItemLayout = useCallback(
    (id: string, y: number) => {
      offsets.current[id] = y;
      if (pending.current === id && scrollTo(id)) pending.current = undefined;
    },
    [scrollTo],
  );

  // The param changed while mounted (same screen, new link).
  useEffect(() => {
    pending.current = section;
    if (section && scrollTo(section)) pending.current = undefined;
  }, [section, scrollTo]);

  const toTop = () => scrollRef.current?.scrollTo({ y: 0, animated: true });
  const registry = useRadarProductStore((s) => s.registry);
  const units = useWeatherStore((s) => s.units);

  // Opened cold (a bookmarked /radar-help): the registry is not loaded yet.
  useEffect(() => {
    void useRadarProductStore.getState().loadRegistry(API_BASE_URL).catch(() => {});
  }, []);

  const productFor = (id: string): RadarProduct | null => {
    const p = registry?.find((r) => r.id === id);
    return p ? productForUnits(p, units) : null;
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={SHEET_EDGES} testID="radar-help-screen">
      <SheetHeader title="Help" doneTestID="radar-help-done" doneLabel="Close help" />

      <HelpLayout.Provider value={onItemLayout}>
      <ScrollView ref={scrollRef} contentContainerClassName="px-4 pb-12" testID="radar-help-scroll">
        <Text className="text-body text-text-2">
          How to read the radar map and the readings on the home screen.
        </Text>

        <View className="mt-4 gap-3 rounded-lg bg-surface p-3" testID="help-contents">
          <Text className="text-label font-semibold text-text-2">Contents</Text>
          {GROUPS.map((g) => (
            <View key={g.id} className="gap-2">
              <TouchableOpacity
                onPress={() => scrollTo(g.id)}
                className="min-h-[44px] justify-center"
                accessibilityRole="button"
                accessibilityLabel={`Jump to ${g.title}`}
                testID={`help-toc-${g.id}`}
              >
                <Text className="text-body font-semibold text-accent">{g.title}</Text>
              </TouchableOpacity>
              {g.subs.length ? (
                <View className="flex-row flex-wrap gap-2">
                  {g.subs.map((c) => (
                    <TouchableOpacity
                      key={c.id}
                      onPress={() => scrollTo(c.id)}
                      className="min-h-[36px] justify-center rounded-md border border-border px-2"
                      accessibilityRole="button"
                      accessibilityLabel={`Jump to ${c.label}`}
                      testID={`help-toc-${c.id}`}
                    >
                      <Text className="text-label text-text-1">{c.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </View>
          ))}
        </View>

        <GroupHeader id="map" title={GROUPS[0].title} blurb={GROUPS[0].blurb} />

        <Section id="basics" title="What you are looking at">
          <P>
            The map shows where it is raining, snowing or hailing right now. Radar works by sending out a beam and
            measuring how much bounces back from raindrops, snowflakes and hail.
          </P>
          <P>
            The picture is a national mosaic from NOAA (the US weather agency), built from about 180 weather radars
            around the country. It refreshes about every 2 minutes.
          </P>
          <P>
            The radar loops the most recent hour or so. The right end of the timeline is the newest picture. The top
            bar shows the time of the picture on screen and how old it is.
          </P>
          <P muted>
            Now and then a picture is missing (a radar went offline, or data arrived late). Those gaps show as short
            red marks on the timeline, and the map simply skips ahead.
          </P>
        </Section>

        <Section id="reflectivity" title="Reflectivity (Refl): the main view">
          <P>
            This is the standard rain map. Each color shows how strongly the radar beam bounced off what is in the
            air. That strength is measured in dBZ. You do not need to remember the numbers: low numbers are light
            rain, high numbers are heavy rain and hail. The map shows the strongest signal at any height above each
            spot.
          </P>
          <Card testID="radar-help-dbz-table">
            {DBZ_GROUPS.map((g) => (
              <View key={g.id} className="gap-1" testID={`radar-help-dbz-${g.id}`}>
                <View className="flex-row items-center gap-2">
                  <View className="flex-row gap-0.5">
                    {g.colors.map((i) => (
                      <Swatch key={i} color={rgb(i)} />
                    ))}
                  </View>
                  <Text className="flex-1 text-label font-semibold text-text-1">{`${g.name} (${g.range} dBZ)`}</Text>
                </View>
                <Text className="text-label text-text-2">{g.meaning}</Text>
              </View>
            ))}
          </Card>
          <P>
            If you see purple, magenta or white near you, expect very heavy rain and possibly hail. Red means a strong
            thunderstorm. Check the warnings (below) as well.
          </P>
          <P muted>
            Snow usually shows up in weaker colors than rain of the same intensity, so do not judge snow by the
            colors. A very faint green speck can also be something other than rain, such as insects or birds.
          </P>
          <Text className="mt-1 text-label font-semibold text-text-1">Echo filter (in Layers)</Text>
          <P>
            Layers has an Echo filter that hides the weaker colors so only the strong stuff stands out. It works on
            Reflectivity only.
          </P>
          <Bullet label="All">Everything from the faintest green up (5 dBZ and above). The full picture.</Bullet>
          <Bullet label="Precip">Hides the faintest echoes (below 15 dBZ), so what is left is mostly real rain.</Bullet>
          <Bullet label="Severe">Shows only 40 dBZ and above: heavy rain, hail and strong storms.</Bullet>
          <Bullet label="Custom">Lets you set your own minimum and maximum with two sliders.</Bullet>
          <P>The Opacity slider in Layers makes the radar more see-through so you can read the map underneath.</P>
        </Section>

        <Section id="products" title="The other layers: Hail, VIL, Tops, Rot, Rain, Type">
          <P>
            The chips along the top switch between views of the same storms. Each one answers a different question.
            Tap a chip to switch; tap Refl to go back. The color bar at the bottom of the radar screen always shows
            the colors of the layer you are looking at.
          </P>
          <P muted>
            These layers are 2D only. If you pick one while in 3D, the map switches back to 2D. Going into 3D
            returns you to Reflectivity.
          </P>
          {PRODUCTS.map((p) => (
            <ProductCard key={p.id} p={p} product={productFor(p.id)} />
          ))}
          <P muted>
            When there is nothing to show (for example no hail anywhere on screen) a small note says so, such as "No
            hail detected in view".
          </P>
        </Section>

        <Section id="warnings" title="Warnings">
          <P>
            Open Layers and switch Warnings on to draw official National Weather Service (NWS) warnings on the map.
            Each warning is an outlined, tinted shape showing the area it covers, and the Layers panel shows how many
            are active.
          </P>
          <Card testID="radar-help-warning-table">
            {WARNING_ROWS.map((w) => (
              <View key={w.event} className="flex-row items-start gap-2">
                <View style={{ marginTop: 2 }}>
                  <Swatch color={ALERT_COLORS[w.event] ?? '#C0C0C0'} />
                </View>
                <View className="flex-1">
                  <Text className="text-label font-semibold text-text-1">{w.event}</Text>
                  <Text className="text-label text-text-2">{w.meaning}</Text>
                </View>
              </View>
            ))}
          </Card>
          <P>
            Tap inside a shape to drop a pin there. The pin card then lists the warning, including when it ends. If
            you are inside a shape, the warning applies to you. Watches and advisories cover large areas, so they are
            not drawn here. They appear as alert rows on the home screen.
          </P>
          <P muted>A warning means it is happening or about to. A watch only means conditions are right for it.</P>
        </Section>

        <Section id="locations" title="Your locations">
          <P>
            The big gold dot with a name is your selected location (the one at the top of the home screen). Smaller
            gray dots are your other saved locations. Their names appear once you zoom in far enough.
          </P>
          <P>
            The crosshair button on the right edge recenters the map on your selected location. Add, remove or switch
            locations by tapping the location name at the top of the home screen. When you follow your current
            location, the name there is the city you are in, with a location symbol in front of it.
          </P>
        </Section>

        <Section id="pin" title="The pin card">
          <P>Tap anywhere on the map to drop a pin. A card appears with:</P>
          <Bullet>The value under the pin for the layer you are viewing, such as "42 dBZ", "1.25 in" or "Snow". It says "No echo" or "None" where there is nothing. For reflectivity, in 2D and 3D, it is the strongest echo at any height above the pin.</Bullet>
          <Bullet>Where there is nothing, for Reflectivity and Rain / snow: how much of the air radar cannot see there, such as "Radar can't see the lowest 3,100 ft". The beam rises with distance and mountains block it, so low clouds can rain or snow without showing up.</Bullet>
          <Bullet>The latitude and longitude, and how far away it is and in which direction from your selected location, for example "12 mi NE of Home" (kilometers when Units is Metric).</Bullet>
          <Bullet>Any warnings that cover that spot.</Bullet>
          <P>
            Center moves the map to the pin. Slice draws a vertical slice line centered on it. Clear (or the x) removes
            the pin. To move the pin, press and hold it for a moment, then drag. On a computer, just hover the mouse over
            the map to read values.
          </P>
          <P muted>The value is for the picture shown. Slide the timeline to see how it changed.</P>
        </Section>

        <Section id="3d" title="2D, 3D and Volume">
          <P>
            The 2D / 3D button switches between a flat map and a tilted 3D view that shows radar at different heights
            in the sky. It is great for seeing how tall a storm is and how it leans.
          </P>
          <Bullet label="Stacked">Several flat slices of radar at different heights, one above another.</Bullet>
          <Bullet label="Volume">A filled-in 3D cloud of the radar echoes.</Bullet>
          <P>
            Pick Stacked or Volume under View in Layers. The Vertical scale slider stretches the height, because
            storms are much taller than they are wide and look squashed at true scale.
          </P>
          <P>
            In 3D, twist with two fingers to rotate and slide two fingers up or down to tilt. The compass button
            appears when you have turned or tilted the map. Tap it to reset. The flat 2D map always keeps north at
            the top.
          </P>
          <P muted>3D shows Reflectivity only. The Echo filter and Opacity still apply.</P>
        </Section>

        <Section id="slice" title="Vertical slice">
          <P>
            The Slice button on the right of the full-screen map puts a line with ends A and B across the map. The panel
            at the bottom is a side view of the radar above that line: A is on the left, B is on the right, and height
            goes up in thousands of feet (kft) above sea level.
          </P>
          <Bullet label="Move the line">
            Drag A or B to change it, or both at once with two fingers. Drag the middle handle to move all of it. It can be up to about 185 mi (300 km)
            long.
          </Bullet>
          <Bullet label="Read a spot">
            Tap or drag inside the slice to see the strength and the height above sea level and above the ground. A dot
            on the map shows the place.
          </Bullet>
          <Bullet label="In 3D">
            The slice also stands up on the map along the line. The storm in front of it is cut away, so turn the map to
            see either side. The Vertical scale is set to 5x while a slice is open. If you move the slider, it stays where
            you put it.
          </Bullet>
          <Bullet label="Suggested lines">
            The buttons above the slice, when there are any, are lines worth a look, such as through the strongest storm.
            Tap one to move the line there.
          </Bullet>
          <Bullet label="Top line">The strongest echo on the line, its height, and how high the echo reaches.</Bullet>
          <Bullet label="Line underneath">
            How far above the ground radar starts to see. Lower than that, it cannot tell.
          </Bullet>
          <Bullet label="Possible terrain echo">
            The strongest return may be a mountain or other clutter, not a storm.
          </Bullet>
          <Bullet label="Melting layer">
            A band where snow is melting into rain. It looks stronger than the rain really is.
          </Bullet>
          <Bullet label="Aloft only">Echo high up with nothing below it may not be reaching the ground.</Bullet>
          <Bullet label="Tall colors">A strong storm.</Bullet>
          <Bullet label="Overhang">
            Strong echo high up with weak echo underneath is a sign of a strong updraft (fast rising air).
          </Bullet>
          <Bullet label="Stops short">
            Echo that ends above the ground may be rain that is evaporating before it lands.
          </Bullet>
          <Bullet label="Brown">
            The ground. It is averaged over about half a mile, so narrow peaks look lower than they are.
          </Bullet>
          <Bullet label="Dashed line">
            The freezing level (32°F / 0°C): snow above it, melting below. It comes from a weather model, once an hour, and is
            one to three hours old.
          </Bullet>
          <Bullet label="Hatched">
            No coverage: radar cannot see there (below the beam or behind mountains). That is not the same as dry.
          </Bullet>
          <P>
            The timeline plays the slice too. It always shows Reflectivity, whatever layer the map shows, and all of it:
            the Echo filter and Opacity do not change it. In the
            mountains, shallow snow or rain near the ground can be missed, so use it as a guide, not a warning.
          </P>
          <P muted>
            Terrain: 3DEP, SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 courtesy of NOAA; contains
            information licensed under the Open Government Licence – Canada; INEGI, Continental relief, 2016.
          </P>
        </Section>

        <Section id="timeline" title="Timeline and playback">
          <Bullet label="Play / Pause">Plays the loop of recent pictures, oldest to newest, then starts over.</Bullet>
          <Bullet label="Step buttons">Move one picture back or forward (about 2 minutes each).</Bullet>
          <Bullet label="Scrubber">Drag along the bar to jump to any picture in the loop. The left end shows the time the loop starts. The right end is marked "now", the newest picture.</Bullet>
          <Bullet label="Color bar">Above the timeline, the colors and units for the layer you are viewing. It hides while a pin card is open.</Bullet>
          <P>
            Watching the loop is the best way to tell where a storm is heading. Look at which way the colors have
            moved over the last hour, then picture where they will be soon. Remember that "now" is the newest picture,
            which can be a few minutes behind real time.
          </P>
        </Section>

        <Section id="gestures" title="Gestures and buttons">
          <Card testID="radar-help-gestures">
            <Bullet label="Drag">One finger moves the map.</Bullet>
            <Bullet label="Pinch">Zoom in or out.</Bullet>
            <Bullet label="Tap">Drop a pin (it takes a moment, in case you meant to double-tap).</Bullet>
            <Bullet label="Double-tap">Zoom in.</Bullet>
            <Bullet label="Two-finger tap">Zoom out.</Bullet>
            <Bullet label="Press and hold, then drag">Move the pin.</Bullet>
            <Bullet label="Twist (3D)">Rotate the map.</Bullet>
            <Bullet label="Two fingers up or down (3D)">Tilt the view.</Bullet>
          </Card>
          <P muted>
            On a computer: scroll or pinch to zoom, drag to move, right-drag to rotate and tilt in 3D. Keys: Space plays
            or pauses, the arrow keys step, 1 to 7 pick a layer, L opens Layers, Esc closes.
          </P>
          <Text className="mt-1 text-label font-semibold text-text-1">Buttons on the right</Text>
          <Bullet label="Crosshair">Center on your location.</Bullet>
          <Bullet label="Layers">Warnings, View, Vertical scale, Echo filter, Opacity.</Bullet>
          <Bullet label="2D / 3D">Flat map or tilted view.</Bullet>
          <Bullet label="Slice">A side view of the storms along a line.</Bullet>
          <Bullet label="i">This help page.</Bullet>
          <Bullet label="Compass">Resets north and tilt (only when turned).</Bullet>
        </Section>

        <BackToTop onPress={toTop} />

        <GroupHeader id="home" title={GROUPS[1].title} blurb={GROUPS[1].blurb} />

        <Section id="station" title="Weather station">
          <P>
            The current readings come from a personal weather station near the place. The small line under Wind and
            Feels shows which one: its ID, how far it is, and how old the reading is (for example "KCATRUCK306 · 1.2 mi ·
            7 min ago").
          </P>
          <P>Tap that line to change the station. Home can also be changed in Settings under Home station.</P>
          <Bullet label="Automatic">The nearest station that is reporting right now. A good default.</Bullet>
          <Bullet label="Chosen">
            A station you picked from the nearby list or typed in. The app keeps using it as long as it reports.
          </Bullet>
          <P>
            If a chosen station stops reporting, the app shows the nearest working one instead and puts a small red
            warning sign in front of the station line. The station screen then says which station is offline.
          </P>
        </Section>

                <Section id="humidity" title="Dew point and humidity">
          <P>
            Dew point (Dew) is the temperature the air would have to cool to before its moisture condenses into dew,
            fog or frost. It is the best single measure of how much moisture is in the air, whatever the temperature.
          </P>
          <Bullet label="Below 50°F (10°C)">Dry and comfortable.</Bullet>
          <Bullet label="55 to 65°F (13 to 18°C)">Noticeably humid, sticky in summer.</Bullet>
          <Bullet label="Above 65°F (18°C)">Muggy and oppressive; fuel for thunderstorms.</Bullet>
          <P>
            When the temperature falls close to the dew point, usually overnight, expect dew, frost or fog.
          </P>
          <P>
            Relative humidity (RH) is how close the air is to being saturated at the current temperature, as a percent.
            It rises when the air cools even if the moisture stays the same, so it is usually high on cool mornings and
            lower in the afternoon. 100% means fog or rain. For comfort, dew point is the better guide; very low RH
            (below about 25%) dries things out quickly and raises fire danger.
          </P>
        </Section>

        <Section id="pressure" title="Pressure trend">
          <P>
            Air pressure (Baro) is the weight of the air above you. Weather systems push it up and down: high pressure
            means sinking air and usually fair weather; low pressure means rising air, clouds and storms. Readings are
            adjusted to sea level so places can be compared: about 1013 hPa (29.92 inHg) is average, and most days fall
            between about 990 and 1035 hPa (29.2 to 30.6 inHg).
          </P>
          <P>
            Next to the Baro reading on the home screen, a small arrow shows how air pressure has changed over the last
            few hours: up is rising, down is falling, flat is steady (a change of less than about 0.5 hPa, or 0.015
            inHg, in 3 hours).
          </P>
          <Bullet label="Rising">Usually drier, settling weather.</Bullet>
          <Bullet label="Falling">Often clouds, wind or rain on the way.</Bullet>
          <Bullet label="Falling fast">
            A drop of more than about 3 hPa (0.09 inHg) in 3 hours can mean a strong storm is approaching.
          </Bullet>
          <P muted>
            The arrow appears once the app has seen about an hour of readings from the station, so it can be missing
            right after you switch to a place or open the app.
          </P>
        </Section>

        <Section id="sunmoon" title="Sun and moon">
          <P>
            The button next to the title switches between two pictures of the same day. It shows the one you are looking
            at, and the app remembers your choice.
          </P>
          <Bullet label="2D">
            A 24-hour clock with noon at the top and midnight at the bottom. Blue is day, plum is twilight, navy is
            night, and the white hand is the time at the place. The dotted line around it shows when the moon is up:
            clockwise from the pale circle (moonrise) to the navy one (moonset).
          </Bullet>
          <Bullet label="3D">
            The sky over the place, as if you stood in the middle of the green disc. The yellow line is the path of the
            sun today and the white line that of the moon; dashed parts are below the horizon. The thin dotted line
            from the center points toward the sun or moon and shows how high it is.
          </Bullet>
          <P>
            First light and last light are when the sun is 6 degrees below the horizon: outdoors you can usually still
            see without a lamp. The colored squares in the list are the colors the clock changes to at that time.
          </P>
          <P>
            The bottom line says where the moon is now and how large it looks. The moon's distance changes, so it can
            look up to about 8% wider or narrower than average. The 3D picture exaggerates this four times, with a
            dashed ring for an average moon. A full moon that is especially close is called a supermoon.
          </P>
        </Section>

        {CAN_SHARE ? (
          <Section id="share" title="Sharing a picture">
            <P>
              The share button (a box with an up arrow) at the right of each section on the home screen makes a picture
              of that section, ready to send in a message or save to your photos. The one for the current readings is
              level with the big temperature.
            </P>
            <P>
              On the full-screen map it is on the right, below the i button. That picture shows the map without the
              buttons, with the layer name and its colors above it. If you moved the map away from your place, it gives
              the coordinates of the middle of the map instead.
            </P>
            <P muted>
              The picture also says which place and what time it shows. On the radar it includes the pin card, with its
              coordinates, if you dropped a pin. If a vertical slice is open, it covers the
              bottom of the map, as on the screen.
            </P>
          </Section>
        ) : null}

        <BackToTop onPress={toTop} />

        <GroupHeader id="safety" title={GROUPS[2].title} blurb={GROUPS[2].blurb} />

        <View className="mt-4" testID="radar-help-section-safety">
          <Card testID="radar-help-safety">
            <View className="flex-row items-center gap-2">
              <Icon name="shield-alert-outline" size={20} role="text-1" />
              <Text className="flex-1 text-body font-semibold text-text-1">
                This is a personal tool, not an official warning system.
              </Text>
            </View>
            <P>
              If the NWS issues a warning for your area, or local officials give instructions, follow them, even if
              the map looks calm.
            </P>
            <P>
              Radar can miss things. Its beam climbs higher the farther you are from a radar site, so it may overshoot
              light rain, snow and low storms far away. It cannot see wind directly, and hail and tornadoes can
              appear between updates.
            </P>
            <P>When in doubt, go inside and check official sources such as weather.gov.</P>
          </Card>
        </View>

        <BackToTop onPress={toTop} />
      </ScrollView>
      </HelpLayout.Provider>
    </SafeAreaView>
  );
}

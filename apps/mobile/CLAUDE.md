# Weather Mobile — Frontend

Expo SDK 58, React Native 0.88, React 19.3, expo-router 58, NativeWind v4, Zustand 5 (`persist`), zod 4, Jest 30.
Repo-wide conventions and gotchas are in the root `CLAUDE.md`; this file covers the app only.

## Screen structure

Dashboard (`app/index.tsx`): one vertical ScrollView. Above the fold on a phone (checked at 390×844 and 375×667; budgets
must include the iOS safe area. The map's "Radar" title costs 26 pt. At 390×844, inset 47 + home indicator 34, the radar
stays fully visible with 2 alert rows and a wet nowcast, or 3 rows and a dry one; at 375×667, inset 20, with 1 row and a dry
nowcast: a second row or the wet chart pushes the end of its timeline bar below the fold). The top section (observations, today / tonight, nowcast) is one card, `CurrentCard`: no title on a phone, "Current observations" with `fill` on desktop. Its content sits on shared axes, 0 / 60 / 120 from the card's content edge; spacing 4 inside a group, 8
between groups, 8 + hairline + 8 between observed and forecast, 12 before the "Radar" title (part of the `top` slot, so a shared image has it too), 4 between that title and the map (`SectionHeader dense`). Numbers use tabular figures (`TNUM`,
`fontVariant: ['tabular-nums']`; no monospace face anywhere); negatives use U+2212 (`formatTemp` / `formatSigned`).
1. `LocationHeader` — the location name (`displayName`: the place for the current location, with a `crosshairs-gps` icon) is the switcher (opens the `/locations` sheet), alert count pill, settings gear (opens the `/settings` sheet). The pill
   (a button from 1 alert) hides / shows the whole alert list.
2. `AlertRows` (`features/alerts/`) — one 36 pt row per alert, all shown unless hidden: event, right-aligned until-time;
   tap opens the alert detail (`/alert?id=`). Hidden is kept per location across restarts (`hiddenAlerts.store.ts`,
   `useAlertList`). The list reopens for a new alert (neither its id nor any of its `references` is remembered:
   `decideAlertList`); updates and ended alerts leave it hidden, pending / failed loads change nothing.
3. `HeroModule` — observed: temperature block (120 wide) + observation column at 120 (70 pt row): forecast condition
   icon + phrase (`todayCondition`, kept by owner decision), Wind (label cell is a View with a real 8 pt gutter), Feels (when ≥ 1° off), and the
   station line (id, distance, "7 min ago") bottom-aligned, one line; it is a button (`hero-station-button`, `onStationPress`
   from `app/index.tsx`) opening `/station?locationId=<selected>`; a fallback obs (`fallbackFrom`) gets a small
   `alert-circle-outline` (danger) before it and "{id} offline" in its label; missing rows leave space. Then the strip (`stripCells`,
   columns 60/60/94/54/flex, 4 pt kept free at their end): Dew, RH, Baro + tendency icon (`pressureTrend.store.ts`), Rain (hr), Rain (day) (the
   station's since-midnight total); labels carry no unit, the unit follows the value in caption size ("29.92 inHg",
   "0.12 in"); hPa is rounded to whole numbers to fit; null → "—". Wind always shows its label ("—" without a wind sensor).
   Text size (see Styling): the 56 pt display temperature and its unit never scale (`maxFontSizeMultiplier={1}`: "−10" fills the
   120 pt block as designed); everything else is `DenseText`, and the 70 pt row, the 18 pt observation rows and the strip's
   20 pt value line are heights × `k`. Strip columns are `minWidth`s (a scaled "29.92 inHg" + trend widens its cell instead of
   wrapping); the last cell may run 8 pt into the card's padding (the cell is 66 + 8 at 390, 51 + 8 at 375).
4. `TodayBlock` — hairline, then two forecast rows (`forecastRows`; 20 pt each, 2 apart; label-size text on a 20 pt line),
   every cell left-aligned on the strip's axes, in reading order label → temperature → precipitation → condition:
   label 60 at 0 (semibold `text-2`) | H / L 60 at 60 (kind in a 13 pt slot, `text-2`, then the value in `text-1`, so
   both rows' values start on one axis) | chance 40 at 120 (any chance > 0; `precip` blue from 20 % (`PRECIP_SIGNIFICANT_PCT`,
   the 5-day rule), `text-3` below it) | amount 60 at 160 (value + unit in caption size, "8.3 mm" / "0.27 in", as in the
   strip; one per part (`partAmount`): snow when any (the forecast's range, "1–3", else the depth) behind a snowflake, else
   rain, which is bare; the column is shared by both rows (`amountColumnWidth`): absent when both parts are dry (the condition
   then starts at 160), wider than 60 only for long snow amounts ("15–25 cm" → 83)) | condition: icon 18 + 6 + phrase
   (flex, `text-1`, wraps to 2 lines, then truncates). Rows: Today (H) + Tonight (L) until sunset, Tonight + tomorrow after,
   labelled with its 3-letter day name ("Sat": "Tomorrow" is wider than the label column), spoken in full. Each row is one
   accessible element speaking `row.spoken` ("Tonight: Snow, low minus 6 degrees, 60 percent chance of precipitation, snow 2 to
   5 centimeters"; `spokenAmount`). No number can ellipsize: the cells in front of the phrase are `minWidth`s around text
   without `numberOfLines`, and the chance / amount widths, the kind slot and the row height are × `k` (`useDenseFontScale`,
   see Styling: Text size), e.g. chance 45 and amount 67 at iOS XL. Then
   `NowcastCard`: one line (no radar age: the dashboard map's status chip carries the frame time and age), 40 pt chart across the card when wet; 12 pt above it (`NOWCAST_GAP`). When wet the line is a button with a chevron at its right end: it opens `NowcastLegend` under the bars (closed by default, not remembered; class limits in `legendBands` mirror `intensity_of` in `backend/nowcast.py`). `Animated.View` ignores `className` on web: style it with `style`. No day length anywhere.
5. `RadarMap` (`features/radar/`) — the live GL radar (height `dashboardRadarHeight`, 300–440; desktop 420–640), expand → `/radar`; a reset button
   (bottom right, above the timeline: `actions.resetView` → the location at zoom 7, 2D north-up, reflectivity, default
   echo filter / opacity / vertical scale, no pin, paused on the latest frame; the Warnings toggle is kept). The
   dashboard map never carries playback over from the radar screen (`pauseOnResume`: on regaining focus, and on
   mount since web may remount it).
   Compact when quiet (`useRadarQuiet` + pure `radarQuiet.utils.ts`; Settings → Dashboard radar, `dashboardRadar.store.ts`
   persisted: Auto (default) / Always full / Compact). Quiet = reflectivity composite, newest frame's overview loaded and
   ≤ 20 min old, no echo ≥ 20 dBZ within 150 mi (`RadarScene.nearestEcho`: one pass over the newest frame's overview bytes,
   memoized per frame + point), nowcast dry (`hasPrecip`), no hourly PoP ≥ 30 % in the next 3 h (outside NWS coverage
   counts as dry), no pin, no gesture; anything unknown = full. Compact: `dashboardRadarHeight(h, layout, true)` (170 phone /
   260 desktop), zoom 6 via `actions.setZoomOverride` (local: the camera isn't published, so `/radar` and the shared view keep
   zoom 7), no timeline / reset, a bottom scrim bar "No echoes ≥20 dBZ within 150 mi · Nearest 180 mi NE" (`quietLabel`;
   km in metric; no "Nearest" without any echo) with a chevron (`radar-compact-expand`) that expands in place (remembered
   until the location changes); the expand button still opens `/radar`. Hysteresis (`nextCompactState`): full → compact
   only within 20 s of a trigger (initial load, location change, foreground, setting change); compact → full at any time
   (rain, unknown input, pin, gesture: a gesture keeps the user's camera and publishes it). The height animates on a clip
   container on web only (240 ms, JS-driven `Animated`, skipped with Reduce Motion; native switches in one step with the
   surface filling the clip: the animated offset surface drew the map in the top half of the compact box on iOS); the GL surface is resized once per transition (native: `GLHost.native.tsx` reports `onLayout` to `onResize`;
   expo-gl resizes its buffer on layout and the renderer / camera must follow) (to
   the larger height first, the target after), vertically centered in the clip, so the location stays put.

Below the fold: `HourlySection` (`features/hourly/`, right under the map: "Hourly forecast" (NWS data), 12 h past + 48 h ahead;
layout: the selected hour's time line above the chart, the readout table below it (a tap, a sideways drag or mouse hover selects; a vertical swipe scrolls the page and selects nothing, `touchIntent`) (fixed height, never moves while scrubbing; no Rain / Snow legend): time line "Sat 4 AM · 5 h ago" / "· now" (+ "obs to 9:42 AM", the partial-hour note) / "· in 36 h"; column heads Obs (solid sample) | NWS (dashed sample), 104 pt each (no Δ column: owner decision; the difference is only spoken in the accessibility sentence); rows Temp, Dew, Precip, Wind with series swatches; numbers are right-aligned tabular figures, no adjustsFontSizeToFit (iOS shrank nested text to ~5 pt). Precip row compares the observed hour with the NWS hourly share (what the chart bar draws; "<0.01" / "<0.1" when tiny), unit on each value ("1.1mm"). Wind "SSW 12 G 24", "Calm" under 1, gust only when it beats the speed by 5 mph / 8 km/h. Past hours with a missing obs show "—", future hours leave Obs and Δ blank; with no observed overlay (no station / unavailable / no recent hours) the table is label | NWS for the whole session. The NWS line under the table: chance, NWS weather text, and the period amount as issued with its clock range ("0.31 in · 12–6 AM", snow glyph + snowfall when snowy). All formatting and the per-row screen-reader sentences live in `readout()` in `hourly.utils.ts`; the scrub element's `accessibilityValue` speaks the whole readout) over
`HourlyChart` (react-native-svg: temperature + dew point (NWS dashed, observed solid; series colors are data
colors in `SERIES_COLORS`), past tinted `surface-2`, now line, precip panel (PoP faint, NWS hourly share of the
period amount in rain `precip` / snow color, observed as a narrow `text-1` bar), wind arrows every 6 h, wind
speed / gust panel); tap / drag selects an hour (native: responder; web: pointer events only, x from the element rect: the responder and compatibility mouse events made the web selection jump on lift), default is
now; legend (Rain and Snow only: the readout's column heads and row swatches key the lines); source line "NWS {office} · updated {time}" (an "Observed: …" line only when the overlay is missing or stale). Outside the US: one line
"Hourly forecast (NWS) covers US locations only". Store keyed by location like the weather store; pull to refresh
refetches it), then `ForecastList` (5-day rows: 3-letter day names (the first row is today, spoken "Today") with the day of month stacked under them (`calendarDate`: read from the `validDate` string, never via `Date`; caption `text-2`, line heights 18 + 14 so the pair stays inside the 44 pt row at the dense text cap; spoken "Today, December 24"), precip % only when ≥ 20 %, then the day's rain and snow totals in their
own right-aligned columns under icon-only marks, units in the section header ("rain in · snow in"; metric mm / cm), high–low bars on a shared scale; columns (pt, gap 6): day 36 / icon 22 /
precip 40 / rain 34 / snow 32 / low 38 / bar flex (min 8) / high 38, the header marks on the same widths; text columns are `minWidth` × `k` around text without `numberOfLines`
(see Styling: Text size), so "100%", "102.4" or "−10°" widen a cell and never ellipsize; at the largest dense text size on a 390 pt screen the bar shrinks to a stub), `SunMoonSection`
(see Sun & moon) and `HistoryChart`. Sun and moon times are not in the top section. (The
Station section was removed: the top section shows every station value.)

Sun & moon (`SunMoonSection`): a 132 pt drawing on the left, the times on the right (wraps below it on very narrow screens), then moon
glyph (`MoonPhaseGlyph`: lit part pale, rest navy) + phase | "Next full moon Jan 22" (`nextFullMoon`), then where the moon is now | its size ("Supermoon, 8% wider" within a local day of
a full moon under 360,000 km). `SunMoonViewButton` in the title row flips the drawing (`sunMoonView.store.ts`, persisted, default 2D);
everything else is the same in both, so the height never changes.
- 2D, `SunMoonDial`: 24-hour clock, noon on top; sectors from the sun's altitude (`skyBands`), hand = now, dotted arc outside = the moon is up
  (`moonUpHours`), from the pale moonrise circle clockwise to the navy moonset one (both outlined in `moonOutline(scheme)`, so they look the same size). No sun markers: the shade changes there, and
  the list's squares are the shade it changes to.
- 3D, `SkyDome`: tilt 28°, moon size exaggerated 4x, no event markers (the tracks meet the horizon). Track ends cross-fade: a day's
  path does not close. It faces south, or north for places south of the equator. Its tracks are computed once a day, and only in 3D.
- Astronomy: `sky.utils.ts` (pure; UTC ms in, tested against independent times). Colors: `skyColors.ts`, one data palette for both views and
  schemes; everything else uses theme roles.
- Event times come from the forecast, first / last light from `civilTwilight` (computed; the forecast has none). "Now" and midnight use the
  forecast's UTC offset (`forecastOffsetMinutes`), never the device's zone. No coordinates: dial only, from sunrise / sunset, no button or position line.

Desktop (web ≥ 1024, `useDashboardLayout` in `features/weather/`, `DESKTOP_LAYOUT_PX`; separate from the radar screen's
768 `WIDE_LAYOUT_PX`): `DashboardGrid` lays the same modules out in rows, content capped at 1280 and centered (the phone
layout caps at 720, centered; phones are unchanged). Rows: header, alert rows, error banner (full width); `top` = hero +
today block (with nowcast), one slot because they are one shareable module | `ForecastList` (1:1 columns, equal heights: the observations card fills its column (`fill`); a wet nowcast's bars take the free height, else the rows spread out); `RadarMap` full width (`dashboardRadarHeight(h, 'desktop')`:
55 % of the window, 420–640; the map's timeline bar is capped at 560, anchored left); `HourlySection`; `SunMoonSection` |
`HistoryChart` (`fill`: its plot grows so both cards end level). Modules keep their own 16 px margins (32 px gutter). Charts size to their measured container
(`onLayout`; the window width is only a first-frame fallback, clipped). Stable tree rule: both layouts render the same children at the same positions (rows only
switch flexDirection), so crossing 1024 never remounts the map (a remount disposes its GL context and forces context
loss on web); only the stateless `ForecastList` moves (top row's right column on desktop, start of the bottom row on
phone, which keeps the phone order). iPad gets the phone layout by design: drop the `Platform.OS === 'web'` test in
`dashboardLayoutFor` to give it the grid.

Sharing (`shared/share/`, iOS only; needs `react-native-view-shot` in the build, 1.4.0+): `app/index.tsx` wraps the six modules
in `ShareableModule` (title, place, UTC offset, optional `when`), and `RadarScreen` wraps itself in one with `fill`. On web that file is a plain pass-through, so the context is
null, nothing renders a button and view-shot stays out of the bundle; Android gets no context either (RN's `Share` takes files on iOS only).
- Button: `SectionHeader` shows `ShareButton` after its `right` slot when the context exists; the untitled hero puts it at the
  right end of its first observation row, out of the flow (`SHARE_GUTTER` keeps the phrase clear). 18 pt icon, 44 pt target through
  hitSlop; `slopTop` 8 in the hero, below the last alert row. Under the Radar title the map takes the touches first (about 37 pt remain).
  One share at a time (`share.store.ts`).
- Capture (`useModuleCapture.native.tsx`), two steps: the live module, then an off-screen `ShareCard` (that picture + place, time,
  "Wx", map credit), so the caption never shows on screen. Then `Share.share({ url })`. `cache/share/` keeps the last image only;
  temp files are released (copied, not moved: the temp folder is not writable for expo-file-system).
- `useCaptureHide()` leaves a control out of the picture. It scales to 0; opacity would not work, TouchableOpacity fades it over 250 ms.
- GL map: view-shot cannot read it. `RadarMap` registers `useCaptureSource`: `RadarController.freeze()` holds a playing loop
  (`RadarEngine.hold`) and `GLHost.native.tsx` lays a still over the surface (`glSnapshot.native.ts`: the multisampled frame is
  resolved into a temporary framebuffer for `takeSnapshotAsync`). `release` is always called, also after a timeout (15 s).
- Radar screen: the button is in `RadarButtonColumn`, below "i" (in a low wide window the column starts beside the top bar so
  all six buttons fit, `COLUMN_MAX_HEIGHT`). Only the view behind `useCaptureArea()` is pictured
  (`RadarSurface` `mapRef`: map, markers, pin), so no chrome has to be hidden or moved. What the chrome said is drawn into the
  `ShareCard` (`radarCapture.tsx`, through the `CaptureHold` fields): `header` = layer name (mode only in 3D / Volume) + `RadarLegendStrip`,
  `overlay` = `RadarPinCard` without buttons, `place` = the location, or "Map center 39.10°N, 94.58°W" when it does not project into the
  picture, `footer` = the vertical slice (`sectionFooter`; only when that exact frame's slice is loaded, `SectionLoader.exact`; with its
  own reflectivity legend when the map shows another product). `cover`: header, slice and caption cover the map's top and bottom, so the
  image is exactly as large as the screen (`coveredWindow`); `place` goes by the part left visible. All of it is read in the same task as the draw (`holdRadarFrame`), so it matches the frame of a playing loop.
- `RadarController.freeze()` also holds gestures, camera animation and drawing until the release, which comes when the image file is
  ready (controls show again earlier, once the live view is read).
- Failure: a 4 s "Couldn’t create the image" pill (`ShareNotice`; a `fill` module places it itself) and a Sentry event with the module name and error text only.
- `FramePacer` (`framePacer.ts`): `endFrameEXP()` only queues a frame, so the render loop waits for the GL thread (`gl.flushEXP()`,
  skipped while the app is inactive) after every frame when it is slow, every 32nd when it keeps up. Without it a slow device queued
  minutes of frames and the snapshot timed out behind them.
- Checking it: Expo Go on a simulator has both native modules. Simulator GL is drawn on the CPU: a full-screen frame takes about 2 s in 2D, 6 s in
  3D and over a minute in Volume (past the capture timeout), and JS waits for each, so taps are slow there while the map moves.
- Metro picks by extension before platform: a web `x.ts` beats `x.native.tsx`. Give both files of a pair the same extension.

Routes: `app/radar.tsx` (`RadarScreen`, full screen; params `lat`, `lon`, `z`, `product`, `alert`; see `radarRoute.utils.ts`;
on web the URL follows the camera so it is bookmarkable; close = history back, or `/` when opened directly) and
`app/help.tsx` (modal; `features/help/components/HelpScreen`: plain-language guide for family; opened by the radar "i" button as `/help?section=map` and by "Help in Settings" (gear on the dashboard) as `/help`; `app/radar-help.tsx` is a redirect to `/help?section=map` for old links; see Help) and
`app/alert.tsx` (`AlertDetailScreen`: headline, area, times, impact tags, text, "Show on radar" → `/radar?alert=<id>`,
which fits the warning polygon clear of the floating chrome, or centers on the location for alerts without one).
Push taps open `/alert?id=`. `app/station.tsx` (modal, `features/stations/components/StationPickerScreen`; param
`locationId`, default the selected location; see Weather stations). `app/welcome.tsx` (`features/onboarding/components/HomeSetupScreen`,
see Built-in locations): first run `/welcome` (full screen, no swipe-dismiss, Skip), from Settings `/welcome?mode=edit` (sheet, Done);
`app/_layout.tsx` picks the presentation from the `mode` param.

Radar views share state, not GL: each mounted view (dashboard map, radar screen) has its own GL context and
`RadarController`; `radarView.store.ts` holds camera, paused frame / play state, mode, preset / opacity / dBZ range,
vertical scale and the pin. The focused view publishes; a view that mounts or regains focus applies it (product and
warnings toggle are their own persisted stores). The unfocused dashboard map is suspended (`RadarController.suspend`:
no render loop, animation or refresh). Unmount disposes the engine, scene GPU resources and renderer; the web GL host
also forces context loss. Hover readout stays per view.

Dashboard map gestures (`gestureMode="page"`): native — one-finger swipe scrolls the page, two fingers pan / pinch
(then one remaining finger keeps panning), tap drops the pin, long-press drag moves it; the page scroll is locked while
the map owns the gesture. Web — a
plain wheel scrolls the page (a "⌘/Ctrl + scroll to zoom" hint shows), ctrl/cmd + wheel and trackpad pinch zoom, mouse
drag pans; touch uses `touch-action: pan-y` (vertical swipe scrolls, horizontal drag pans).

Radar screen (`RadarScreen.tsx`, map first; chrome measured at 390×844: ~22 % of the screen, was ~44 %):
- `RadarTopBar` (scrim, below the safe area): location, product · mode, frame time + age, close (44 pt); then all seven
  product chips in one row (short labels below 520 px: Refl, Hail, VIL, Tops, Rot, Rain, Type; in 3D/volume a "2D" tag under the
  label: beside it they would not fit. The widest short label is 31 pt, a chip has 35 pt inside at 320 pt, so an eighth chip needs another layout).
- `RadarButtonColumn` (right, 44 pt): recenter, Layers, 2D/3D (composite ↔ the 3D style chosen in Layers), Slice (`radar-section-button`), "i" help (`radar-help-button`, below Slice; gives way to the share button when the slice panel reaches the column on a small phone, and recenter too if that is not enough → `/help?section=map`), share (iOS), and a compass that resets north/tilt, shown only off the mode's default
  (`radarOrientation.utils.ts`).
- `RadarLayersPanel`: bottom sheet on a phone, popover beside the column from 768 px (`WIDE_LAYOUT_PX`); backdrop tap,
  close button or Esc dismiss. Warnings + count, echo filter presets (reflectivity only; Custom = dBZ sliders),
  opacity, view (2D / Stacked / Volume), vertical scale (3D only). State: `radarScreenUi.store.ts` (session).
- Bottom bar: `RadarLegendStrip` (color bar + ticks + units, or a labeled swatch per category for Rain / snow; the screen's only legend, hidden while a pin card shows)
  over `RadarTimeline` (step back / play / step forward, then a responder-based scrubber filling the rest of the row:
  a tick per frame or per 10 min, gap ticks in `danger`, "now" marker; under it the loop start time left-aligned and
  "now" right-aligned; the frame time is only in the top bar). Helpers: `radarTimeline.utils.ts`,
  `radarLegendStrip.utils.ts` (QPE and MESH in mm with metric and British units, readout included).
- Help (`HelpScreen`, `/help[?section=map|home|safety|<subsection id>]`, in `features/help/`): scrolling themed guide in three groups: The radar map (basics, Reflectivity color table + echo filter, each product chip with its real `RadarLegendStrip` from the registry, warnings, locations, pin card, 2D/3D, vertical slice, timeline, gestures), Home screen readings (weather station, dew point and humidity, pressure trend, sun and moon; add new readings here), Staying safe. A contents block at the top (group links plus subsection chips) scrolls to a group or section; groups and sections are direct children of the ScrollView content and report their `y` via `onLayout`, so the same code works on native and web, and a `section` param scrolls once its target has laid out. Each group ends with a Back to top link. Done goes back, else `/`. Colors from `NWS_DBZ_COLORS` / `ALERT_COLORS`; the text is hand-written, so update it when products, presets or gestures change.
- Vertical slice (reflectivity above a line, whatever product the map shows). State `radarSection.store.ts` (session, closed on
  leaving the screen): line, dragging, probe. Opens level, 60 % of the screen wide, through the pin (which is cleared to make room) or the
  middle of the visible map. Dragging: `DragHandles` in `RadarGestureController` (grab on finger down within 26 px of A, B
  or the middle handle; one `drag` per flush; a second finger on the other end drags both, anywhere else it drops the handle and moves the map), implemented by `radarSectionHandles.ts`; 5–299 km.
  Data: `SectionLoader` (`radarSection.api.ts`): while dragging one request at a time for the shown frame and newest line; at rest
  the shown frame first, then the loop (4 at once), ground once per line, failures retried 5 s → 60 s; frames without `has_volume`
  say so. Drawing: `RadarSectionPanel` in SVG, one path per color step (2 px cells, `sectionPaths`, ~2–6 ms on a Mac, cached per slice),
  not in GL; `seen` painted over hatching (radar can't see), ground from `/api/radar/terrain`, freezing level dashed (`/api/radar/freezing-level`, an extra: without it the slice is still ready; panel only, not on the wall); scale top 20–60 kft from the loop's
  highest echo. Line overlay `RadarSectionLine` inside `mapRef`. The panel's header repeats the frame time (`radar-section-time`).
  `RadarSectionPlot` (plot + axes) is shared with the picture's `footer`.
  Facts: the cross-section response's `X-Facts` (parsed once per response into `SectionTexels.facts`; missing = as before)
  give the header its summary ("Max 52 dBZ at 2.5 kft · top 13 kft"; a point being read replaces it) and the always
  reserved notes line under the axis (`RadarSectionNotes`: notes that don't fit wrap out of sight whole, least important
  last; not in the shared picture). Suggested lines: chips on top of the panel (`RadarSectionSuggestions`,
  `radarSliceSuggest.store.ts`, `/api/radar/slices/suggest` for the visible map), asked by `useSliceSuggestions` when the
  slice opens, after the camera rests 600 ms somewhere new, for a new pin and for a newer frame; never per played frame or during a
  drag. A tap sets the line and moves the camera only as far as needed (`revealMove`).
  In 3D / volume the slice also stands on the map: `SectionWall.ts` (one quad, 256×128 cells from `wallCells`, drawn last), fed by
  `RadarScreen` → `controller.setSection`. No depth buffer: the radar shaders drop the echo between the camera and the wall
  (`WALL_CUT_GLSL`, uniforms shared by all 3D materials). While a frame's slice loads the wall stands empty.
  Vertical scale: `useWallScale` keeps it automatic (`autoScale` in `radarView.store.ts`: 1x, 5x while a slice is open) until the
  slider is moved; `resetView` makes it automatic again. The echo filter and opacity don't apply to the slice. With the slice open the
  pin card is one row (`compact`) and, on small phones, the compass sits left of the column. With another product on the map the
  panel gets its own dBZ legend. Layers panel: View (2D / Stacked / Volume), presets never touch the opacity.
- Pin card (`RadarReadout` with `pinActions`): value, coordinates, distance/bearing, at "No echo" the layer radar can't see (`radarCoverage.store.ts`, not on the compact card), warnings; Center, Slice, Clear
  (`onMeasure` is the hook for "Measure from here", hidden until implemented).
- Wide screens: top and bottom bars max 560 px, anchored left. Web keys (`radarKeys.utils.ts`): Space play/pause,
  ←/→ step, 1–7 products, L Layers, Esc closes Layers, then the slice, else the screen.
- Gestures: ONE camera gesture controller (`RadarGestureController.ts`, pure; math in `radarGestureMath.ts`) fed by a single
  RNGH `Gesture.Manual()` in `useRadarGestures` (no simultaneous Pan / Pinch / Rotation recognizers: they tracked fingers
  separately, re-based differently when a finger lifted and fought over the camera on iOS). Touches are tracked by id;
  camera steps go from a reference snapshot to the current positions of the SAME touch set; any finger down / up /
  cancel first applies what is pending, then re-bases and applies nothing (no lift / land jumps by construction). One
  finger pans (4 px slop, then catches up); two (the two earliest of 3+) give centroid move + distance ratio + angle
  change as one `RadarCamera.applyGesture` step about the centroid (on a flat map with rotation both fingers stay on their
  map points). Steps are coalesced: moves only record positions and `RadarController.requestGestureFlush` runs one flush
  at the start of the next render tick. Rotation: radar screen, 3D / volume only (2D north-up, owner decision
  2026-12-12, `rotationAllowed`), `RotationLock` on the gesture's cumulative twist / scale / span (30°, 45° once the pinch
  zoomed ~10 %, 25 px finger arc); tilt: radar screen 3D / volume, `classifyTwoFinger` on the cumulative movement,
  nothing moves until classified and the class holds for the touch sequence. Taps come from the same stream: tap drops
  the pin (one finger only, ≤ 10 px; radar screen waits 350 ms for a double tap, which zooms in), two-finger tap zooms
  out (radar screen, fingers did not move the map), long press (350 ms) then drag moves the pin. Web: wheel zooms and
  right-drag rotates (3D / volume) / tilts in `GLHost.tsx` (`onRightDrag`). Haptics (`shared/lib/haptics.native.ts`, `expo-haptics`;
  web no-op): light impact on pin drop, selection tick on frame step. Dashboard (`page` mode, native): one finger never
  moves the map (the page scrolls; the RNGH gesture is failed on lift); a second finger or a long press claims it and
  locks the page scroll until every finger is up or the touches are cancelled (the remaining finger keeps panning).
- Overlays (location markers, pin) on native follow the GL frame, not gesture events: `RadarController` notifies view
  listeners once per render-loop tick, after `endFrameEXP`, and `lngLatToScreen` projects with the camera of the frame
  on screen (`frameLag.ts`, `NATIVE_OVERLAY_LAG_FRAMES` = 0: 1 made the markers trail the tiles on device). Web is synchronous.
- Memory (3D on iOS): visible radar / basemap tiles are bounded (`tileSelection.ts`; pitch 70 used to select ~700 atlas tiles):
  nearest first in 2D, coarser with distance in 3D and for the basemap (`lodTiles`: a tile set of several zooms that always covers
  the whole view; Volume finds the tile of a point through `buildPageTable`), on-screen frames are pinned in the LRU, evicted textures are never re-uploaded, tile fetches
  are limited and aborted when the view moves on (`requestLimiter.ts`). Atlas tiles hold only the levels up to their highest
  echo (0-20 × 64 KB; none = one zero texel), so their cache is capped by bytes (`MAX_ATLAS_BYTES`) and the prefetch by
  `framesThatFit`. Details: docs/MRMS.md (Tile cache sizing).
- Overviews (`RadarScene`): the newest frame's loads at once; the loop's others wait until the on-screen tiles have settled
  (`ensureTextures`; at most `OVERVIEW_REST_MAX_WAIT_MS`), then run 3 at a time, newest first, the frame on screen ahead of the queue.
  A product switch, leaving 2D, dispose or a frame leaving the loop aborts its queued and in-flight loads.
- Load failures (`decode.ts`) are logged as one string (Sentry keeps nothing else) without the URL (tile coordinates); aborts are silent
  by `signal.aborted` (native abort errors aren't named AbortError). `glPixelStorei.ts` drops the `gl.pixelStorei` parameters expo-gl
  only logs about; its test fails if an expo-gl upgrade changes the supported set.
- Basemap zoom: while a new zoom level's tiles load, the nearest loaded ancestor (≤ 4 levels up) or the loaded children
  draw underneath (`BasemapLayer` fallback), so zooming never shows the clear color (light clear color = surface-2
  under the basemap tint).

`app/locations.tsx` is the Locations modal (re-exports `features/locations/components/LocationsScreen.tsx`: the saved list, or search after "Add location"). The saved list is `SavedLocationsList` (props in `SavedLocationsList.types.ts`; the screen wires the store and closes on select): on iOS (`.native.tsx`) a SwiftUI inset-grouped `List` from `@expo/ui/swift-ui` in a `Host` (flex 1; list bg `bg`, rows `surface`, text `text-1` / `text-2`, accent tint): tap selects (checkmark), swipe left deletes (explicit destructive swipe action; `List.ForEach` `onDelete` + `deleteDisabled` on the built-ins, which have no delete; `canDelete` / `canRename` in the types file; the current location has no rename either and a `location.fill` arrow, `crosshairs-gps` on web), swipe right or long-press context menu renames via `promptRename` (`features/locations/renamePrompt.ts`, `Alert.prompt` prefilled; an empty name is ignored), "Add location" is the group's last row; on web the React Native rows (check on the selected one, inline Rename editor, Delete, footer "+ Add location"). `LocationsScreen.test.tsx` mocks `./SavedLocationsList` with the web file so it drives real rows; `SavedLocationsList.native.test.tsx` mocks `@expo/ui/swift-ui` with RN stand-ins. `app/settings.tsx` is the Settings modal (re-exports `features/settings/components/SettingsScreen`: Display (Appearance, Units, Dashboard radar), Home location row (home's `context` or "Not set" → `/welcome?mode=edit`) and Home station row (home's id or "Automatic" → `/station?locationId=home`), Alerts (push), Help row, version footer). On iOS (`SettingsScreen.native.tsx`) a SwiftUI `Form` in a `Host` (same theming as the saved list): menu `Picker`s (`pickerStyle('menu')`, options as `Text` + `tag`; the units summary / radar note as the label's second line), link rows (label, value, `chevron.right`), `PushSection.native.tsx` (`Toggle`, status as the section footer, Open Settings / Send test rows), Help + "Check for update" (`useUpdateCheck`: `checkForUpdateAsync` → `fetchUpdateAsync` → "Restart to apply" = `reloadAsync`; release builds only) and the version footer. On web the React Native screen: `DisplaySettings` puts each label on its own line over a full-width `Segmented` (`fill`: equal segments, no wrapping at 320 px), `PushSettings` (hidden on web), `VersionFooter`. Options / notes / `unitsSummary` live in `features/settings/settingsOptions.ts`; push status text in `features/push/pushStatus.utils.ts`. Footer lines (`appVersion.utils.ts`, read by `appVersion.ts`): "Wx 1.3.0 (build 14) · d9e3b57" (build = CFBundleVersion via `Constants.platform.ios.buildNumber`; commit = `EXPO_PUBLIC_GIT_SHA`, set for `eas update` (docs/IOS.md) and the Docker web export (`GIT_SHA` build arg), absent in EAS builds) and, on native, "Update 01a2870d · Dec 17, 3:31 PM" / "Built-in" / "Development" / "Updates off", then the channel on its own line ("Production", `environmentLine`). `SettingsScreen.test.tsx` loads the web file (`requireActual('./SettingsScreen.tsx')`, Jest runs as iOS); `SettingsScreen.native.test.tsx` mocks `@expo/ui/swift-ui` and `expo-updates`. The location search (debounced input + results) is shared by Locations and the home setup: `LocationSearch.tsx` (`useLocationSearch`, `LocationSearchInput`, `LocationSearchResults`). Both close via `shared/lib/closeModal.ts`. The Locations, Settings, Station, Help and Alert sheets share `shared/ui/SheetHeader` (`doneLabel` for a spoken Done label): on iOS (`.native.tsx`) it configures the native navigation bar through `<Stack.Screen options>` (centered title, Done as a system bar button item via `unstable_headerRightItems` (a React view in `headerRight` got an iOS 26 glass capsule hugging the text), optional two-line `headerTitle` for the station subtitle; shared bar styling is `sheetOptions` in `app/_layout.tsx`), and the screens' `SafeAreaView` drops the top edge (`SHEET_EDGES`); on web it is the custom title row + Done. Tests mock `expo-router`'s `Stack.Screen` with `shared/test/mockStackScreen.tsx`, which renders the header slots inline (Done's testID is the item's `identifier`). `app/+html.tsx` is the web root HTML (web-only).

## Key files

- `features/weather/weather.store.ts` — Zustand: per-location weather (`byLocation`, data persisted for offline start, see Network resilience), persisted global `units` (`'e' | 'm' | 'h'` = Imperial / Metric / British, picked in Settings via `setUnits`; unknown persisted values load as `'e'`), `hasHydrated`
- `features/weather/useSelectedLocationWeather.ts` — selected location + its weather + render units
- `features/weather/weather.api.ts` / `weather.utils.ts` — typed backend calls; icon codes, per-quantity unit helpers (`tempUnit`, `speedUnit`, `rainUnit`, `snowUnit`, `pressureUnit`, `distanceUnit`, `spoken…`, `imperialMeasures` / `imperialSpeed`: British `'h'` is mph / miles with metric for the rest), formatting
- `features/weather/sky.utils.ts` — sun and moon positions, day / twilight / night, full moons (see Sun & moon)
- `features/locations/locations.store.ts` — persisted saved locations (home, current location, added), selection, `onboarded`
- `features/locations/currentLocation.ts` (+ `currentLocation.store.ts`, `useCurrentLocation.ts`) — device location (expo-location; `navigator.geolocation` on web), see Built-in locations
- `shared/share/` — share a module as an image (iOS only), see Sharing
- `features/stations/` — `StationPickerScreen` (`/station`), `stations.api.ts` (`getNearbyStations` → `/api/weather/stations/near`), `stations.utils.ts` (`stationHref`, `isReportingObservation`: ≤ 30 min old with a temp)
- `features/locations/locations.api.ts` — location search and reverse geocoding via backend (`/api/weather/locations/search`, `reverseGeocode` → `/api/weather/locations/point`)
- `features/radar/` — `RadarMap.tsx` (dashboard; the same `RadarTimeline` as the radar screen, frame time in the status chip) and `RadarScreen.tsx` (`/radar`; chrome above); `radarView.store.ts` (shared view state), `radarRoute.utils.ts` (params, fit-to-alert); `RadarController`/`RadarEngine`/`RadarScene` (three.js), `shaders.ts`, `decode.ts`, `BasemapLayer.ts`; `GLHost.native.tsx` vs `GLHost.tsx` (web)
- `features/alerts/` — `AlertRows`, `AlertDetailScreen`, `usePointAlerts`, `warnings.store.ts` (active polygons for the map), `pointAlerts.store.ts` (alerts at a location), `hiddenAlerts.store.ts` + `useAlertList` (hidden list per location), `alerts.utils.ts` (event colors, ranking, bounds, `findAlert`, `alertHref`)
- `features/radar/WarningsLayer.ts` — GL warning polygons; Warnings toggle in `RadarLayersPanel`, warning lines in `RadarReadout`
- `features/nowcast/` — `NowcastCard`, `nowcast.store.ts`, `nowcast.api.ts`
- `features/hourly/` — `HourlySection` (fetch + states), `HourlyChart`, `hourly.store.ts` (10 min fresh), `hourly.api.ts`, `hourly.utils.ts` (model, scales, readout, source lines), `hourly.fixture.ts`
- `features/push/` — `PushSettings` switch (web / RN), `PushSection.native.tsx` (iOS Settings form section), `push.store.ts`, `usePushSync` (registration sync), `usePushNotifications` (tap routing, mounted in `app/_layout.tsx`), `pushDevice.native.ts` vs `pushDevice.ts` (web no-op)
- `features/radar/basemapTexture.native.ts` — native tile loader: downloads into its own `basemap-v2/` cache and keeps a tile only for HTTP 200 + image/* (expo-asset had cached a 502 page from a deploy restart as a black tile forever); `BasemapLayer` retries failed tiles with a 2 s → 60 s backoff
- `features/radar/BasemapLayer.ts` — `basemapUrlTemplate(config, scheme, proxyBase?)`: native passes the API base (`RadarController.nativeProxyBase`) so tiles come from `/api/basemap/...` (MapTiler key is origin-restricted; native sends no Origin); web uses MapTiler directly; null (no tiles) until `/api/config` has loaded and when it has no MapTiler key (no fallback source)
- App identity / distribution: `app.json` (name Wx, `com.somefamilies.weather`, scheme `wx`, `expo-updates`), `eas.json` channels; see `docs/IOS.md`. Icon: line-art sun (`assets/images/icon.png` light, `icon-dark.png` / `icon-tinted.png` for iOS 18+ dark and tinted home screens via `ios.icon`; Android `adaptive-icon.png`, `splash-icon.png`, `favicon.png`), generated by a Pillow script (ring + 8 round-capped rays). Web: `<title>Wx · Weather & Radar</title>` and `public/apple-touch-icon.png` in `app/+html.tsx`.
- `shared/lib/` — `api-client.ts`, `fetchWithTimeout.ts`, `retryWithBackoff.ts`, `useAppForeground.ts` (see Network resilience), `constants.ts` (API base URL, default station), `persist-storage.ts`
- Types/schemas come from `@weather-cloud/shared` (`packages/shared`); never hand-write API types.

## Built-in locations

Two built-ins, guaranteed by `repairLocations` on hydrate: home (`HOME_ID`, first) and the current location (`CURRENT_ID`,
"Current location", second, `isCurrent`). Neither can be deleted; the current location can't be renamed or pinned either
(`setStation` refuses; always automatic) and is ignored by `addLocation`'s dedupe. Its `lat` / `lon` are null until a device fix;
`context` holds its reverse-geocoded place (`placeText`: "Flushing, Queens"), the second line of its Locations row. The dashboard
header and shared pictures show `displayName(location)` (`locations.utils.ts`): that text up to the comma ("Flushing"), so the two always
agree (not the geocoder's `city`, which is "New York City" there); the own name until it is known. The Locations row's first line, push registration, radar markers, radar screen and pin card keep "Current location".
- Tracking (`useCurrentLocation`, mounted once in `app/_layout.tsx`, after the locations store hydrates): a fix on start and on
  foreground without ever prompting; selecting the current location calls `refreshCurrentLocation({ prompt: true })`, which requests
  permission when undetermined. A fix = last known (≤ 10 min) then `getCurrentPositionAsync` Balanced (15 s timeout). Coordinates are
  written only when missing or moved ≥ 1 km (`setCurrentCoordinates`, haversine `distanceKm`); a write clears `context`
  and force-refetches the weather if it is selected. Every fix, written or not, looks the place up (`lookUpPlace`, best effort, for the
  stored coordinates) while `context` is missing: one lookup at a time, a failure retries on the next fix, a point without a place is not
  asked again that session. Permission / locating / error live in the session
  store `useCurrentLocationStore` (subtitles "Locating…", "Allow location access", "Location access off").
- A moved location (current after a fix, home set elsewhere): the weather store drops its data (or, while selected, keeps it stale
  until the refetch lands) and ignores its in-flight request. Hourly, nowcast and point alerts key on the rounded point and the
  dashboard map recenters on coordinate change, so they follow by themselves. `fetchLocation` is a no-op for the current location
  without a fix; the dashboard then shows `CurrentLocationPending` (header + "Finding your location…", "Allow location access", or
  "Location access is off" with Open Settings on native) instead of the error state. The hero station line is not a button there.
- Push registers it only with coordinates (`toPushLocations`), as "Current location".
- First run (`onboarded` false: nothing persisted; existing installs repair to true): the dashboard pushes `/welcome` once hydrated.
  `HomeSetupScreen`: "Use current location" (`getDeviceFix`, permission prompt; denied → inline note + Settings, search stays) or the
  shared address search; the place becomes home via `setHome({lat, lon, context, stationId})` (one update: coordinates, place text,
  the first `reporting` station from `getNearbyStations` or automatic when none, select home, `onboarded`), then a forced refetch and
  close. Station-lookup errors are inline with Retry; Skip = `completeOnboarding()`, home unchanged.
- iOS needs `NSLocationWhenInUseUsageDescription` (the `expo-location` plugin in `app.json`): a new native build, not an OTA update.

## Weather stations

`SavedLocation.stationId` set = pinned, null = automatic (nearest reporting station; needs lat/lon). `locations.store`
`setStation(id, stationId | null)` (trims / uppercases; automatic refused without coordinates). `weather.store`
`currentQueryFor`: pinned with coordinates → `{stationId, lat, lon}` (backend falls back to the nearest reporting station
and sets `fallbackFrom`), pinned without (home before its first obs) → `{stationId}`, automatic → `{lat, lon}`. Home's
coordinates are never filled from a fallback obs. Picker (`StationPickerScreen`): fallback banner, Automatic row (disabled
without coordinates), Nearby stations (id, neighborhood, distance, age or "Not reporting" dimmed but selectable, temp;
check on the pinned one), Enter station ID (checked with `getCurrentObservation({stationId})`: 404 / 422 → "No station
with that ID"; stale or no temp → "Not reporting right now" and a second tap, "Use anyway"). A change force-refetches
that location (`fetchLocation(..., { force: true })`) and closes.

## Run

```bash
pnpm start    # expo start  (from apps/mobile; or `pnpm dev:mobile` at the repo root)
pnpm test     # jest --watchAll=false
```

The backend must be running (`pnpm dev:backend`, :8000). Web defaults to same origin; override with `EXPO_PUBLIC_API_URL`.

## Gotchas

- `babel.config.js` sets `unstable_transformImportMeta: true`: zustand's `persist` ESM build uses `import.meta`, which crashes the web bundle without it (blank "Loading weather…").
- `tailwind.config.js` uses `darkMode: 'class'`; `media` mode throws on web under expo-router 58.
- `app/+html.tsx` must use `useServerDocumentContext()` (expo-router 58).
- Persisted stores wait on `hasHydrated` before fetching (see `app/index.tsx`); fetching earlier uses the wrong units.
- Expo web with `CI=1` does not watch files; restart after edits.
- Jest `transformIgnorePatterns` in `package.json` whitelists RN/expo/three packages; add new ESM-only deps there if tests fail to parse them.
- NativeWind's rem is 14 on native and 16 on web (`withNativeWind` `inlineRem` default, `metro.config.js`): every rem-based Tailwind
  class is 12.5 % smaller on iOS than its nominal value (`w-16` = 56 pt, `w-11` = 38.5, `h-5` / `leading-5` = 17.5, `px-4` = 14, so
  the native page margin and axes are x = 14 / 78 / 142 / 238). Type-scale classes and arbitrary values (`w-[64px]`, `leading-[20px]`)
  and `style` numbers are true points. Anything that must hold measured text or sit on the axes uses the latter (hero strip, Today
  rows, 5-day columns); web screenshots do not show the difference. Setting `inlineRem: 16` would make native match web and the
  documented sizes, but it grows every rem-based margin and height on iOS at once: an owner decision, not done.
- Jest's React Native preset reports `fontScale: 2`, so `useDenseFontScale()` is at its cap (1.2) in tests unless `useWindowDimensions` is mocked.

## Forced update (min app version)

`features/updates/`: on native only, `UpdateGate` (wraps the Stack in `app/_layout.tsx`) fetches `/api/config` on launch and on
foreground (`useUpdateRequired`; its own single `apiFetch`, separate from the radar controller's retrying config load) and compares
`Constants.expoConfig.version` with `minAppVersion` (`compareVersions` in `version.utils.ts`, numeric dotted, missing parts = 0).
Older → `UpdateRequiredScreen` replaces the app (blocking, "Open TestFlight": `itms-beta://`, falling back to the TestFlight web
page). A failed fetch, a null minimum or web never blocks. Backend: env `MIN_APP_VERSION` (docs/IOS.md → Forcing an update).

## Monitoring (Sentry)

`@sentry/react-native` 8.39 (newer than Expo 58's pinned 8.28: that one can't find expo-router 58's navigation ref; `expo.install.exclude`
in `package.json` keeps `expo install --check` quiet). `shared/lib/sentry.ts` (imported first by `app/_layout.tsx`) calls `Sentry.init` only
when `EXPO_PUBLIC_SENTRY_DSN` is set (eas.json device profiles; not tests / local dev / web export) and never in the web export's Node render.
Root layout: `Sentry.wrap(RootLayout)` and `export const ErrorBoundary = Sentry.wrapExpoRouterErrorBoundary(...)` (render errors show
Expo Router's Retry screen and are reported). `expoRouterIntegration` traces navigation; traces 1.0 in dev / 0.1 in prod; `sendDefaultPii: false`;
logs on (console capture included); environment = dev ? `development` : the EAS Update channel. Replay: native only, errors only (`replaysOnErrorSampleRate` 1,
session 0), default full masking, and the radar GL view is wrapped in `Sentry.Mask` (`GLHost.native.tsx`; the map shows the user's location).
`shared/lib/sentry.utils.ts` (pure, tested): `beforeSend` drops `TimeoutError` / `APIError` / `AbortError` (handled UI states), and lat / lon
query values are replaced with `x` in breadcrumbs, spans, logs and request URLs. Web works (verified: an event reached somefamilies/wx-mobile) but
is off in production because the Docker web build sets no DSN; web has no replay / feedback (`metro.config.js`) and no uploaded source maps.
Metro: `getSentryExpoConfig` builds the base config, `withNativeWind` wraps it. The plugin `@sentry/react-native/expo` (app.json) is native config:
a new build, not an OTA. Source map / dSYM upload, the auth token and OTA uploads: `docs/IOS.md` → Crash reporting. Tests never load the SDK
(`sentry.utils.ts` has no SDK import); `@sentry` is in `transformIgnorePatterns` for any test that does.

## Network resilience

- Every JSON request goes through `shared/lib/fetchWithTimeout.ts` (`fetchJson` / `fetchWithTimeout`, `DEFAULT_TIMEOUT_MS` 15 s
  covering headers and body; iOS otherwise keeps a trickling request alive for minutes). A timeout rejects with `TimeoutError`
  ("Request timed out — check your connection"), never `AbortError`, so callers that ignore their own aborts (RadarEngine) still
  show it. Non-2xx → `APIError` (FastAPI `{detail}`). Tile / basemap / motion / overview fetches (decode.ts, basemapTexture*) are not wrapped.
- Stores dedupe in-flight requests (weather `inFlight`, hourly / nowcast `loading` + `loadingSince`, point alerts and warnings shared
  promises); one older than `STALE_IN_FLIGHT_MS` (2 × 15 s + 5 s) is dead: a non-forced call starts a new one, and only the current
  request applies its result or clears the shared entry.
- `useAppForeground` (`shared/lib/`, AppState background / inactive → active): the dashboard weather (non-forced, FRESH_MS applies),
  `HourlySection`, `NowcastCard` (`refreshIfNewFrame`), `usePointAlerts` and the active (not suspended) radar view (`engine.refresh()`) reload.
- Dashboard: non-forced `fetchLocation` every `WEATHER_POLL_MS` (10 min) while focused; the full-screen loading state shows
  "Slow connection…" + Retry (`loading-retry-button`, forced) after 10 s (`LOADING_RETRY_AFTER_MS`). The full-screen error state (nothing loaded) retries non-forced every 30 s while
  focused (`ERROR_RETRY_MS`), with a "Retrying automatically" line under its Retry.
- Offline cold start: `weather.store` persists each saved location's data (current, forecast, history, units, `fetchedAt`, `coords`;
  ~6 KB a location; persist v2). Restore drops bad shapes (shared Zod schemas), other units, > 24 h (`RESTORE_MAX_AGE_MS`), removed
  locations and moved ones (`coords` ≠ the location's, checked once both stores hydrate), and sets `lastUpdated` null so the first fetch
  refetches; the hero's "3 h ago" marks it stale and a failed fetch shows the banner. Hourly, nowcast and alerts stay memory-only.
- Radar `/api/config` and the product registry (`loadRegistry` resolves false on failure) retry with `retryWithBackoff`
  (`shared/lib/`, 2 s doubling to 60 s) until loaded, and at once on foreground.
- A failed first point-alert load (error, `loadedAt` 0) shows one muted "Alerts unavailable" row in `AlertRows` (`alerts-unavailable`,
  tap retries; `usePointAlertsUnavailable`); after any success the old alerts stay.

## Styling

Light and dark themes. Tokens are defined once in `shared/theme/tokens.js` (CommonJS, read by
`tailwind.config.js` and `shared/theme/theme.ts`): color roles `bg`, `surface`, `surface-2`, `scrim`,
`border`, `text-1/2/3`, `accent` (gold; interactive/selected only), `on-accent`, `precip`, `danger`, `warning` (amber; stale data, warm change tint),
and the type scale `text-display/title/headline/body/label/caption` (min 12 pt). Role classes
(`bg-surface`, `text-text-2`) resolve through CSS variables emitted for `:root` and `.dark:root`, so
components never use `dark:` variants or hex values. SVG/StyleSheet/GL code uses `useTheme()`
(`shared/theme/theme.ts`). Text is the system sans everywhere (no monospace); numbers that align in columns use tabular figures via `style={TNUM}` from `shared/theme/theme.ts` (a style prop, not the `tabular-nums` class: NativeWind does not reliably map that class on native). Radar StyleSheet code uses `MONO` (misnamed: tabular-nums only).
Icons: `shared/ui/Icon.tsx` (web: MaterialCommunityIcons, theme-tinted; call sites use Material names) and `Icon.native.tsx` (iOS: SF Symbols via `expo-symbols`, mapped in `shared/ui/sfSymbols.ts`, Material glyph as fallback; a new icon name needs an entry there, `sfSymbols.test.ts` fails otherwise); weather codes map to glyphs in
`weather.utils.ts`. Radar chrome (`features/radar/**`) uses StyleSheet built per scheme from the
roles (`components/radarChrome.ts`: `useThemedStyles`, `typeStyle`, `scrimPanel`): `scrim` for
panels floating over the map, `accent` + `on-accent` for every selected control (mode, product,
preset, legend, warnings, play, slider thumbs). Only data colors (radar ramps, NWS alert colors)
are literal. GL colors (clear color, warning halo, basemap tint) come from
`features/radar/radarTheme.ts` via `RadarController.setScheme`, which also swaps the basemap style.

Text size (iOS Dynamic Type; nothing to do on web, where `fontScale` is 1 and browser zoom scales the page). React Native
scales every `Text` by the system setting unless told otherwise (L 1.0 default, XL 1.118, XXL 1.235, XXXL 1.353, accessibility
sizes 1.786–3.571); the owner's phone runs above the default. `Text.defaultProps` is not an option (React 19 ignores it on
function components), so the policy is per surface, carried by the component used:
- Dense, fixed-layout surfaces use `DenseText` (`shared/ui/DenseText.tsx`: `Text` with `maxFontSizeMultiplier` =
  `DENSE_MAX_FONT_SCALE`, 1.2, in `shared/theme/fontScale.ts`): the dashboard top section (`LocationHeader`, `AlertRows`,
  `HeroModule`, `TodayBlock`, `NowcastCard`), `SectionHeader`, `ForecastList`, the hourly readout (`HourlyChart` /
  `HourlySection`), `SunMoonSection`, `HistoryChart` and all radar chrome (`features/radar/**`). Text there follows the setting
  up to +20 % and stops. The hero's display temperature does not scale at all.
- Reading surfaces keep plain `Text` and scale freely: Help, alert detail, Settings (incl. `Segmented`, push and display
  settings), Locations, the station picker, and the dashboard's full-screen loading / error states.
- SVG chart text (`react-native-svg`) is drawn in chart units and never scales.
- Fixed columns that hold numbers: width = base × `k`, `k = useDenseFontScale()` (the system scale clamped to 1 … 1.2; never
  below 1, so smaller text keeps the nominal axes), applied as `minWidth` on a View around a `DenseText` without
  `numberOfLines`. A number may widen its cell and push what follows; it never ellipsizes or wraps. Only free text (phrases,
  names) gets `numberOfLines`. Heights that hold one text line are × `k` too. Done this way: Today rows, 5-day table, hero
  rows and strip. Not yet: the hourly readout's 104 pt columns and fixed table height, radar chrome's fixed 44 pt controls and
  chip row (capped only; check on a device at XL before relying on them).
- Above-the-fold budgets are stated at the default size; at XL the top section is about 19 pt taller (hero row 70 → 78, strip,
  Today rows and nowcast line × 1.118), at the cap about 33 pt (web simulation at 402 / 390 pt wide).
New dense UI: use `DenseText`, explicit point widths, `minWidth` × `k` for number columns. New reading UI: plain `Text`.

Appearance (System / Light / Dark) is persisted in `shared/theme/appearance.store.ts` and applied by
`useApplyAppearance` (`shared/theme/appearance.ts`, mounted in `app/_layout.tsx`) via NativeWind's
`colorScheme`: native calls `Appearance.setColorScheme`; web resolves "system" from `matchMedia` and
toggles the `dark` class on `<html>`. `app/+html.tsx` has a pre-paint script doing the same from
localStorage, so the static export does not flash. `useTheme` reads `scheme.store.ts`, not
NativeWind's `useColorScheme` (that hook subscribes during render and triggers React warnings).
The settings (Appearance, Units, Dashboard radar, push alerts, Help) are on the Settings screen (gear button in the dashboard header).

## Motion

Iron rule: a new value is in the tree on the first frame. Motion only decorates (color, opacity, transform); it never
delays data or blocks interaction. Reduce Motion (iOS setting, web `prefers-reduced-motion`) makes every animation instant.
Nothing animates in or around `RadarMap` (GL context): no `layout` / `entering` on it or on a view wrapping it. No number
odometers, entrance / stagger animations, chart draw-on, loops, or haptics on passive updates.
- `shared/ui/motion.ts`: `DURATION` (fast 120 / base 180 / slow 240 ms), `EASING` (one decelerate curve), `useMotionOK()`
  (reanimated `useReducedMotion` + a live listener: `AccessibilityInfo` on native, `matchMedia` on web), and the layout
  builders `fadeIn` / `fadeOut` / `linearLayout(ok)` (undefined without motion; `linearLayout` is native only: on web reanimated
  animates from the rect measured while the screen was hidden under a modal, 0×0 at the top-left, so views "zoomed in" from the corner). Reanimated 4.7 (worklets plugin added by
  `babel-preset-expo`); Jest uses `shared/test/reanimatedMock.tsx` via `jest.setup.ts` (reanimated's own mock loads its web
  build and needs a DOM): animations jump to their end, layout props are dropped.
- `shared/lib/haptics.native.ts` (web no-op `haptics.ts`): `hapticTick` (selection), `hapticPin` (light), `hapticMark`
  (medium). Only on direct user actions.
- Where: hero change flash (`HeroMotion.tsx` `ChangeFlash`, rules in `heroMotion.utils.ts`: a poll that changes a displayed
  value tints its cell, warm `warning` for a rise, cool `precip` for a fall, neutral otherwise, fading over 600 ms; reset on
  location / units / station change, none on first render); station-line age in `warning` past 15 min and one slow opacity
  dip per minute past 30 (`useStalePulse`; the danger fallback icon is unaffected); hourly scrub ticks per hour and a mark at
  "now" / midnight (`scrubHaptic` in `hourly.utils.ts`), the chart SVG is memoized and only the cursor layer
  (`CursorSvg`) re-renders while scrubbing; alert rows: `LinearTransition` on the card, rows fade on hide / show, the pill chevron
  turns 180°; loading: `DashboardSkeleton` (static placeholders at the hero / today heights) and the hero + today block fade
  in (150 ms) when data replaces it; `NowcastCard`: its own frame eases (`LinearTransition`) and the chart fades in / out
  (the map below just moves).

## Testing

Co-locate tests (`Name.test.tsx`, `x.store.test.ts`) for new components and stores, and use `testID` on interactive/assertable elements. Not every existing component has a test yet (e.g. radar components).

# Plan: UI redesign for pro users

**Status:** approved 2026-12-11; Phases 0, 1a and 1b merged 2026-12-11; Phase 2 implemented on `ui/phase2-dashboard`.
**Inputs:** first-principles design review of 2026-12-11 (14 screenshots of the live site at 390×844 and
1440×900), adjusted by the owner's direction below. Finding IDs (IA-3, D-1, R-4, …) refer to that review.

## Direction (owner decisions)

- **Pro users, not casual users.** The app brings GRLevelX / RadarScope-style capability to mobile.
  Density is a feature. The problem is legibility and hierarchy, not the amount of data. Don't hide
  detail behind sheets or replace values with plain-language labels.
- **Above the fold on a phone** (390×844 pt with safe areas), with no scrolling:
  1. location header;
  2. alert rows (only when there are alerts);
  3. current conditions;
  4. today's forecast, **including sunrise and sunset**;
  5. the live radar map.
- **Light and dark mode.** The current dark UI is too hard to read. Follow the system appearance, with
  a manual override (System / Light / Dark).

Not adopted from the review: a static radar preview on the dashboard, the plain-language readout
bands ("moderate rain"), and hiding product selection behind a sheet.

## Target layouts

### Now (dashboard, phone)

```
┌──────────────────────────────────────┐
│ Home ▾                     ⚙   [⚠ 1] │  location name = switcher; settings; alert count
│ ⚠ Winter Storm Warning · until 4 PM ›│  ≤2 compact rows + "N more"; tap → alert detail
├──────────────────────────────────────┤
│ 4°  ☀ Mostly sunny       H 5°  L −6° │  condition from today's daypart, not an emoji
│ Feels 2° · SW 8 G 15 km/h            │  feels-like hidden when |Δ| < 1°
│ Dew −4° · RH 56% · 1018.2 hPa ↗ ·    │  dense data line, mono numbers, nulls hidden
│ 0 mm/h · UV 1 · KCATRUCK306 · 4m     │
├──────────────────────────────────────┤
│ Today  Sunny, high 5°. Snow 20% tonight│ day + night phrase, precip %
│ ☀↑ 7:10 AM   ☀↓ 4:37 PM              │  sunrise / sunset
│ ☾↑ 9:27 AM   ☾↓ 6:38 PM  Waxing cresc.│  moonrise / moonset (+ phase); no day length
│ ☂ Dry for the next hour              │  nowcast: 1 line dry, chart row when wet
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │  LIVE radar (animated, pin readout), shares the
│ │ ● Home   echoes   ⚠ polygons     │ │  Radar screen's controller; 1-finger vertical
│ │ Reflectivity · 14:02 · 2m ago  ⛶ │ │  swipe scrolls the page, 2 fingers pan/zoom
│ └──────────────────────────────────┘ │
╞═════════════ fold ═══════════════════╡
│ 5-day: rows with shared high–low range bars, precip % when ≥ 20 %             │
│ Station: wind dial, pressure, solar/UV, daylight arc, 7-day history           │
└──────────────────────────────────────┘
```

Vertical budget (pt): safe area 59 + header 44 + conditions ~110 + today ~84 + radar ≥ 300 + gaps
~48 ≈ 645, leaving room for up to two alert rows (~32 each) and the home indicator. Phase 2 must check
this at 390×844 and 375×667 (on the smaller phone the radar may start partly below the fold; the
conditions and today rows must not).

### Radar screen

- Top bar: location, product, frame time and "N min ago".
- Product chips always visible: all six fit without horizontal scrolling on a phone (two rows or
  short labels).
- Right-hand column of 44 pt buttons: recenter, Layers, 2D/3D, legend.
- Bottom: timeline with tick marks and a "now" marker; compact horizontal legend strip.
- Layers panel: Warnings (with count), echo filter (today's presets), opacity, vertical scale, 3D style
  (Stacked / Volume).
- Pin card: exact value, coordinates, distance and bearing; warnings at the point; actions (center,
  measure from here; later cross-section).
- Markers for home and saved locations.
- 3D: two-finger tilt and rotate; double-tap zoom; haptic on pin drop.
- Desktop: keyboard shortcuts (Space, ←/→, 1–6, L, Esc).

## Visual system

**Typography.** System sans (SF Pro on iOS; Inter or system-ui on web) for all text. No monospace face: numeric values and coordinates use
tabular figures (`fontVariant: tabular-nums`). Minimum 12 pt anywhere; body 15; sentence-case section labels without
letter-spacing.

| Role | Size/line | Weight |
|---|---|---|
| Display (hero temperature) | 56/60 | 600, tabular |
| Title | 20/26 | 600 |
| Headline | 17/22 | 600 |
| Body | 15/20 | 400 |
| Label | 13/18 | 500 |
| Caption | 12/16 | 400 |

**Color roles.** Defined once; values for both modes. Every component reads roles, never hex.

| Role | Dark | Light | Use |
|---|---|---|---|
| `bg` | `#0b0d10` | `#f6f7f9` | App background |
| `surface` | `#15181d` | `#ffffff` | Cards |
| `surface-2` | `#1d2127` | `#eef0f3` | Raised: sheets, map chrome |
| `scrim` | `rgba(11,13,16,0.78)` | `rgba(255,255,255,0.85)` | Chrome floating over the map |
| `border` | `#2a2f37` | `#d9dde3` | Hairlines |
| `text-1` | `#f2f4f7` | `#0f1215` | Primary text and data values |
| `text-2` | `#a9b1bc` | `#4a525c` | Secondary |
| `text-3` | `#8a929e` | `#5f6773` | Tertiary (≥ 4.5:1 on `bg` in both modes) |
| `accent` | `#f5c842` | `#8a6200` | Interactive/selected only |
| `on-accent` | `#0b0d10` | `#ffffff` | Text on accent fills |
| `precip` | `#5aa9ff` | `#1462c2` | Precipitation chance, nowcast rain |
| `danger` | `#ff6b6b` | `#c62828` | Errors and destructive actions |
| `alert-*` | from `alerts.utils.ts` | same | Alert severity only, never UI state |

Final values (Phase 1a): every text role is ≥ 4.5:1 on bg, surface and surface-2 in both modes, enforced by `shared/theme/theme.test.ts`. Source of truth: `apps/mobile/shared/theme/tokens.js`.

**Spacing.** 4-pt grid (4/8/12/16/24/32); 16 gutters, 12 inside cards, 16–24 between sections. Fewer
boxes: hairlines and space instead of border-in-border.

**Icons.** One family. SF Symbols via `expo-symbols` on iOS with a matching `@expo/vector-icons` set on
web, or one cross-platform set. A condition-icon set replaces the emoji in `ICON_CODE_MAP`. Every
icon-only button has an `accessibilityLabel` and a 44 pt target.

**Map in light mode.** Light basemap (MapTiler `streets-v2` or `dataviz-light`; Carto `light_all`
fallback). Radar color tables stay standard, but light mode needs: radar opacity default tuned,
low-dBZ greens/yellows checked against the light basemap (consider a thin dark edge or slightly
darker low bins), warning polygon halos inverted, GL clear color from the theme.

## Phases

### Phase 0: fixes and quick wins (radar side) — done

| Item | Review ID |
|---|---|
| Pin readout scoped per radar view; no stale pin on the dashboard map | IA-3 |
| Legend no longer covers the close button; ☰ replaced by a legend control with a label | R-4, R-5 |
| Timeline shows "N min ago"; "30/30" frame counter removed | R-3 |
| "Intensity" renamed "Opacity" | R-9 |
| Home and saved-location markers on the radar | R-2 |
| Product chips: show that 2D-only products switch 3D back to composite; all six reachable | R-6 |
| Empty-product feedback ("No hail detected in view") | R-12 |
| Readout precision: distance and coordinates rounded sensibly; values stay exact | RL-1 (partial) |
| `accessibilityLabel`/`Role` on radar buttons, chips and sliders | A11y-1 |

### Phase 1a: theme system and dashboard readability — done

- Theme tokens for both modes (`tailwind.config.js` with NativeWind `dark:` variants, keeping
  `darkMode: 'class'`; plus `shared/theme.ts` for StyleSheet and GL code).
- Appearance setting (System / Light / Dark), persisted; follows the OS by default.
- Type scale; sans for text, tabular figures for numbers; legible gray text.
- Apply to the dashboard, alerts, nowcast, locations and forecast components.
- Hero: real condition icon and phrase, high/low, wind summary; feels-like hidden when equal (D-1).
- Hide null sensors; no wind needle pointing north on missing data (D-3).
- One icon family for the dashboard; condition icons replace emoji.

### Phase 1b: theme the radar

After Phase 0 merges (same files). Radar chrome (`RadarControls`, `RadarReadout`, `RadarLegend`,
`RadarSurface`, `RadarMap`) moves to theme roles; one selection color; light basemap; GL clear color,
warnings halo and pin marker from the theme; light-mode radar legibility check.

Implemented on `ui/phase1b-radar-theme`: chrome on theme roles (`scrim` panels, one `accent`
selection, type scale, Warnings on = selected style); basemap `streets-v2-light` / Carto
`light_all` in light mode, swapped at runtime with old textures disposed; GL clear color,
warning halo and basemap tint from `features/radar/radarTheme.ts`. Legibility fix: the light
basemap is tinted darker (0.75 linear) so the 25-30 dBZ yellow and 60-75 dBZ white bands stay
visible; color tables and readout values unchanged. Details: docs/MRMS.md (Light and dark schemes).

### Phase 2: dashboard layout

- Above-the-fold layout per the wireframe, including sunrise/sunset and, below them, moonrise/moonset in
  the today block (day length removed, owner decision 2026-12-11).
- Compact data line replaces the eight station tiles above the fold; full station section below.
- One radar controller shared by the dashboard map and the radar screen (view carries over).
- Gestures on the dashboard map: one-finger vertical swipe scrolls the page; two fingers pan and zoom;
  tap drops a pin; expand button opens the radar screen.
- 5-day list with shared high–low range bars.
- Alert detail with "Show on radar" (fit to polygon); push taps for warnings open the radar there.
- Radar as a route (`/radar`, with `lat`, `lon`, `product`, `alert` params) instead of a `<Modal>`.

Implemented on `ui/phase2-dashboard` (owner additions: moonrise/moonset line under sunrise/sunset from the 5-day
forecast's `moonriseTimeLocal`/`moonsetTimeLocal`; day length removed everywhere). Measured on web (alerts: 2 rows +
"1 more"; moon line shown): at 390×844 header 0–44, alerts 44–148, conditions 152–276, today 284–395, radar 407–745
(fully above the fold; 279–617 without alerts); at 375×667 today ends at 395 and the radar starts at 407 (partly
below the fold, as allowed). Pressure tendency is logged client-side per station (the 7-day history has only daily
max/min). Push taps open the alert detail rather than the radar directly. Not verified on a device: iOS gestures
(two-finger pan in the scroll view, scroll lock), `fullScreenModal` presentation. Details: apps/mobile/CLAUDE.md.

### Phase 3: radar screen

Top bar, button column, Layers panel, timeline ticks, legend strip, pin card actions, 3D tilt/rotate,
double-tap zoom, haptics.

Implemented on `ui/phase3-radar`. Chrome at 390×844 (web, measured): top bar 374×92, button column 44×200, bottom bar
374×81, about 22 % of the screen (was about 44 %: controls panel 366×318 + legend 108×242 + close button). All six
product chips fit one row (short labels under 520 px). The 2D/3D button toggles composite and the 3D style picked in
Layers (Stacked / Volume). Composite may rotate (bearing) but stays flat; the reset button appears off the default.
Gap frames get taller `danger` ticks. Metric units show QPE and MESH in mm. Desktop (≥ 768 px): bars max 560 px,
anchored left; Layers is a popover beside the column; keyboard Space, ←/→, 1–6, L, Esc. Measure from here is a hidden
hook (`pinActions.onMeasure`). Not verified on a device: two-finger rotate / tilt / two-finger tap, haptics, safe-area
spacing on iOS; web right-drag rotate/tilt could not be driven by the test browser. Details: apps/mobile/CLAUDE.md.

### Phase 4: desktop web

Map plus a Now column at ≥ 1024 px, floating radar control panel with a max width, max content widths,
keyboard shortcuts.

### Later (from `docs/GR2Analyst.md`)

Measure tool, county lines and range rings, cross-section.

## Later option: native iOS radar view (recorded 2026-12-12)

If the single-handler gesture rewrite (branch `radar/gesture-controller`) still leaves iOS pinch / rotate unstable,
laggy, or 3D out-of-memory crashes, consider, in this order:
1. **Gestures on the UI thread** (Reanimated worklets feeding the camera), keeping the JS / expo-gl renderer: cuts
   touch-to-frame latency; doesn't help GPU memory.
2. **Native radar view** (Expo module, Swift + Metal): UIKit gesture recognizers, camera and rendering on the
   native side, overlays drawn in the same pass, tighter GPU memory control (expo-gl is on deprecated OpenGL ES).
   Cost: the renderer (camera, tiles, composite / 3D / volume shaders, warnings, basemap) re-implemented natively
   and maintained beside the web version; weeks, not days.
Decide on device evidence: stable + bounded memory → stay; correct but laggy → 1; memory crashes or lag 1 can't
fix → 2.

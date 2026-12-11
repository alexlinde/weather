# Weather Mobile — Frontend

Expo SDK 58, React Native 0.88, React 19.3, expo-router 58, NativeWind v4, Zustand 5 (`persist`), zod 4, Jest 30.
Repo-wide conventions and gotchas are in the root `CLAUDE.md`; this file covers the app only.

## Screen structure

Dashboard (`app/index.tsx`): vertical ScrollView with a `LocationSwitcher` chip row on top, then an `AlertBanner` (NWS alerts at the location; expandable), then:
1. `HeroModule` — large temp, forecast condition icon/phrase, high/low, feels-like (when ≥ 1° off), wind (`LocationSourceLine` shows which station/distance backs a non-home location)
2. `NowcastCard` (`features/nowcast/`, rain in N minutes; sits between the hero and the grid)
3. `MeasurementGrid` — humidity, dew point, pressure, precip, solar, UV, wind dial, sun arc (sensors without a value are hidden)
4. `RadarMap` (`features/radar/`) — custom GL radar fed by the backend's MRMS pipeline, with mode (composite / 3D / volume), play/scrub, presets and legend controls
5. `ForecastStrip` — horizontal 5-day forecast cards
6. `HistoryChart` — 7-day high/low temperature bar chart

`app/locations.tsx` is the Locations modal (re-exports `features/locations/components/LocationsScreen.tsx`: search, add, rename, delete). `app/+html.tsx` is the web root HTML (web-only).

## Key files

- `features/weather/weather.store.ts` — Zustand: per-location weather (`byLocation`), persisted global `units`, `hasHydrated`
- `features/weather/useSelectedLocationWeather.ts` — selected location + its weather + render units
- `features/weather/weather.api.ts` / `weather.utils.ts` — typed backend calls; icon codes, unit labels, formatting
- `features/locations/locations.store.ts` — persisted saved locations (home + added) and selection
- `features/locations/locations.api.ts` — location search via backend (`/api/weather/locations/search`)
- `features/radar/` — `RadarMap.tsx` entry; `RadarController`/`RadarEngine`/`RadarScene` (three.js), `shaders.ts`, `decode.ts`, `BasemapLayer.ts`; `GLHost.native.tsx` vs `GLHost.tsx` (web)
- `features/alerts/` — `AlertBanner`, `warnings.store.ts` (active polygons for the map), `pointAlerts.store.ts` (alerts at a location; `expandAlertId`), `alerts.utils.ts` (event colors, ranking)
- `features/radar/WarningsLayer.ts` — GL warning polygons; Warnings toggle in `RadarControls`, warning lines in `RadarReadout`
- `features/nowcast/` — `NowcastCard`, `nowcast.store.ts`, `nowcast.api.ts`
- `features/push/` — `PushSettings` switch, `push.store.ts`, `usePushSync` (registration sync), `usePushNotifications` (tap routing, mounted in `app/_layout.tsx`), `pushDevice.native.ts` vs `pushDevice.ts` (web no-op)
- `shared/lib/` — `api-client.ts`, `constants.ts` (API base URL, default station), `persist-storage.ts`
- Types/schemas come from `@weather-cloud/shared` (`packages/shared`); never hand-write API types.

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

## Styling

Light and dark themes. Tokens are defined once in `shared/theme/tokens.js` (CommonJS, read by
`tailwind.config.js` and `shared/theme/theme.ts`): color roles `bg`, `surface`, `surface-2`, `scrim`,
`border`, `text-1/2/3`, `accent` (gold; interactive/selected only), `on-accent`, `precip`, `danger`,
and the type scale `text-display/title/headline/body/label/caption` (min 12 pt). Role classes
(`bg-surface`, `text-text-2`) resolve through CSS variables emitted for `:root` and `.dark:root`, so
components never use `dark:` variants or hex values. SVG/StyleSheet/GL code uses `useTheme()`
(`shared/theme/theme.ts`). Text is the system sans; Space Mono (`font-mono`) only for numbers.
Icons: `shared/ui/Icon.tsx` (MaterialCommunityIcons, theme-tinted); weather codes map to glyphs in
`weather.utils.ts`. Radar chrome (`features/radar/**`) uses StyleSheet built per scheme from the
roles (`components/radarChrome.ts`: `useThemedStyles`, `typeStyle`, `scrimPanel`): `scrim` for
panels floating over the map, `accent` + `on-accent` for every selected control (mode, product,
preset, legend, warnings, play, slider thumbs). Only data colors (radar ramps, NWS alert colors)
are literal. GL colors (clear color, warning halo, basemap tint) come from
`features/radar/radarTheme.ts` via `RadarController.setScheme`, which also swaps the basemap style.

Appearance (System / Light / Dark) is persisted in `shared/theme/appearance.store.ts` and applied by
`useApplyAppearance` (`shared/theme/appearance.ts`, mounted in `app/_layout.tsx`) via NativeWind's
`colorScheme`: native calls `Appearance.setColorScheme`; web resolves "system" from `matchMedia` and
toggles the `dark` class on `<html>`. `app/+html.tsx` has a pre-paint script doing the same from
localStorage, so the static export does not flash. `useTheme` reads `scheme.store.ts`, not
NativeWind's `useColorScheme` (that hook subscribes during render and triggers React warnings).
The settings (Appearance, Units) are on the Locations screen (gear button next to the chips).

## Testing

Co-locate tests (`Name.test.tsx`, `x.store.test.ts`) for new components and stores, and use `testID` on interactive/assertable elements. Not every existing component has a test yet (e.g. `HistoryChart`, `MeasurementGrid`, radar components).

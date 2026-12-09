# Weather Mobile — Frontend

Expo SDK 58, React Native 0.88, React 19.3, expo-router 58, NativeWind v4, Zustand 5 (`persist`), zod 4, Jest 30.
Repo-wide conventions and gotchas are in the root `CLAUDE.md`; this file covers the app only.

## Screen structure

Dashboard (`app/index.tsx`): vertical ScrollView with a `LocationSwitcher` chip row on top, then:
1. `HeroModule` — large temp, feels-like, condition, unit toggle (`LocationSourceLine` shows which station/distance backs a non-home location)
2. `MeasurementGrid` — humidity, dew point, pressure, precip, solar, UV, wind dial, sun arc
3. `RadarMap` (`features/radar/`) — custom GL radar fed by the backend's MRMS pipeline, with mode (composite / 3D / volume), play/scrub, presets and legend controls
4. `ForecastStrip` — horizontal 5-day forecast cards
5. `HistoryChart` — 7-day high/low temperature bar chart

`app/locations.tsx` is the Locations modal (re-exports `features/locations/components/LocationsScreen.tsx`: search, add, rename, delete). `app/+html.tsx` is the web root HTML (web-only).

## Key files

- `features/weather/weather.store.ts` — Zustand: per-location weather (`byLocation`), persisted global `units`, `hasHydrated`
- `features/weather/useSelectedLocationWeather.ts` — selected location + its weather + render units
- `features/weather/weather.api.ts` / `weather.utils.ts` — typed backend calls; icon codes, unit labels, formatting
- `features/locations/locations.store.ts` — persisted saved locations (home + added) and selection
- `features/locations/locations.api.ts` — location search via backend (`/api/weather/locations/search`)
- `features/radar/` — `RadarMap.tsx` entry; `RadarController`/`RadarEngine`/`RadarScene` (three.js), `shaders.ts`, `decode.ts`, `BasemapLayer.ts`; `GLHost.native.tsx` vs `GLHost.tsx` (web)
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

Always-dark theme: bg `#080808`, accent `#f5c842` (gold), surface `#111111`, border `#1e1e1e`.
Colors are defined in `tailwind.config.js`. Use NativeWind classes; the radar GL controls and some SVG charts use `StyleSheet`/inline styles for historical reasons.

## Testing

Co-locate tests (`Name.test.tsx`, `x.store.test.ts`) for new components and stores, and use `testID` on interactive/assertable elements. Not every existing component has a test yet (e.g. `HistoryChart`, `MeasurementGrid`, radar components).

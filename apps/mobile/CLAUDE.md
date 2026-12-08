# Weather Cloud Mobile — Frontend

Expo SDK 54, React Native, Expo Router v4, Nativewind, Zustand.

## Screen Structure

Dashboard (`app/index.tsx`) with vertical ScrollView composing (`LocationSwitcher` chip row on top):
1. `HeroModule` — large temp, feels-like, condition, unit toggle
2. `MeasurementGrid` — humidity, dew point, pressure, precip, solar, UV, wind dial, sun arc
3. `RadarMap` — RainViewer tile overlay with scrub/play controls
4. `ForecastStrip` — horizontal 5-day forecast cards
5. `HistoryChart` — 7-day high/low temperature bar chart

## Key Files

- `app/index.tsx` — main screen
- `app/locations.tsx` — Locations modal (re-exports `features/locations/components/LocationsScreen.tsx`: search, add, rename, delete)
- `features/weather/weather.store.ts` — Zustand store: per-location weather (`byLocation`), global persisted `units`
- `features/weather/useSelectedLocationWeather.ts` — hook: selected location + its weather + render units
- `features/locations/locations.store.ts` — Zustand store: saved locations (home + added), selection; persisted
- `features/locations/locations.api.ts` — location search via backend
- `features/weather/weather.api.ts` — typed API calls to backend
- `features/weather/weather.utils.ts` — icon codes, unit labels, formatting helpers
- `features/weather/components/` — all UI components

## Run Commands

```bash
pnpm start    # expo start
pnpm test     # jest --watchAll=false
```

## Gotchas

- `babel.config.js` sets `unstable_transformImportMeta: true`: zustand's `persist` middleware ESM build uses `import.meta`, which crashes the web bundle without it (blank "Loading weather…").

## Styling

Dark theme: bg `#080808`, accent `#f5c842` (gold), surface `#111111`, border `#1e1e1e`.
All colors defined in `tailwind.config.js`. Use Nativewind classes, not inline styles.

## Testing

All components must have co-located `.test.tsx` files.
Use `testID` props on all interactive/assertable elements.

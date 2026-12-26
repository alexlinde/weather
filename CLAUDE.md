# Weather — Agent Constitution

One repo: a Python (FastAPI) backend and one Expo React Native app (iOS + web), in a pnpm
workspace driven by Turbo. Single deployable: the Docker image serves the API and the web export.

## Structure

```
weather/
  backend/                 # FastAPI: MRMS radar pipeline + Weather Company proxy
    main.py                # endpoints, startup seeding/refresh, static web export mount
    pipeline.py, mrms.py, cache.py, disk_cache.py, tiles.py, motion.py, render.py
    volume.py, terrain.py  # vertical slice: all 33 levels per frame (/api/radar/cross-section) + ground height (/api/radar/terrain)
    coverage.py, freezing.py # air no radar sees above a point (/api/radar/coverage, also in the nowcast) + freezing level (/api/radar/freezing-level)
    alerts.py              # NWS alerts proxy (/api/alerts/*)
    nowcast.py             # rain-in-N-minutes radar extrapolation (/api/radar/nowcast)
    push.py, push_rules.py # push alerts: device registry, poller, Expo sender; filter/escalation rules
    grib2/                 # custom pure-Python GRIB2 decoder (see docs/GRIB2.md)
    weather/               # Weather Company proxy (routes, service, cache, schemas); nws.py (NWS hourly), forecast_log.py
  apps/mobile/             # Expo RN app (see apps/mobile/CLAUDE.md)
    app/                   # expo-router: index.tsx (dashboard), locations.tsx + settings.tsx (modals), welcome.tsx (home setup), radar.tsx, alert.tsx, +html.tsx
    features/weather/      # dashboard + per-location weather store
    features/locations/    # saved locations (home, current location, added), search, switcher
    features/onboarding/   # first-run home setup (/welcome)
    features/radar/        # GL radar map (three.js + expo-gl), WarningsLayer
    features/alerts/       # NWS alert banner + warning/point-alert stores
    features/nowcast/      # NowcastCard (rain in N minutes)
    features/hourly/       # HourlySection / HourlyChart (NWS hourly + observed overlay)
    features/push/         # push alerts switch, registration sync, tap routing
    shared/lib/            # api-client, constants, persist-storage
    shared/share/          # share a dashboard module or the radar screen as an image (iOS only)
  packages/shared/         # shared TS contract (Zod schemas + generated OpenAPI types)
  tests/                   # backend pytest suite
  scripts/                 # gen_openapi.py, test_fetch.py
  Dockerfile, docker-compose*.yml, Caddyfile, deploy.sh   # deployment (see docs/CLOUD.md)
```

Other docs: `README.md` (overview), `docs/MRMS.md` (radar pipeline — source of truth for
levels, endpoints, caching), `docs/GRIB2.md` (decoder), `docs/CLOUD.md` (deploy/ops),
`docs/GR2Analyst.md` (feature wishlist, partly implemented).

## Stack

Expo SDK 58, React Native 0.88, React 19.3, expo-router 58, NativeWind v4, Zustand 5,
zod 4, three.js + expo-gl, Jest 30 (`jest-expo`), pnpm 11 (pinned in `packageManager`),
Turbo. Backend: Python 3.15 in Docker (`python:3.15-slim`), FastAPI, numpy/scipy, Pillow.
Docker web-build stage is `node:26-slim` with pnpm installed via `npm i -g` (no corepack).

## Conventions (frontend)

- Components: `PascalCase.tsx`. Feature files: `featureName.store.ts`, `.api.ts`, `.utils.ts`.
- Co-locate tests as `Name.test.tsx` / `name.store.test.ts`. Add `testID` to interactive/assertable elements.
- NativeWind classes for styling. Zustand for shared state (no `useState` for shared state).
  Persisted stores use `persist` with `getPersistStorage()` from `shared/lib/persist-storage.ts`
  (AsyncStorage; localStorage on web; no-op during static export).
- No `any`. The mobile app never calls the Weather Company API directly — only via the backend.
- Platform splits use Metro extensions: `*.native.tsx` (iOS/Android) vs `*.tsx`/`*.web.tsx` (web).

## Conventions (backend)

- Radar scientific code (`grib2/`, `pipeline.py`, `tiles.py`, `motion.py`) is battle-tested — change with care.
- Weather proxy lives in `backend/weather/`; response shapes mirror `packages/shared`.
  After changing a response model run `pnpm gen:types` (regenerates `openapi.json` and `packages/shared/src/api-types.ts`).
- Heavy CPU work is offloaded with `asyncio.to_thread` / `ThreadPoolExecutor`.

## Weather Company API (important limits)

The key is a PWS-contributor key. Only these upstream calls are authorized: 5-day daily
forecast (`/v3/wx/forecast/daily/5day`), PWS current/daily-summary (`/v2/pws/*`), and
location search/point/near (`/v3/location/*`). 7-day/10-day/hourly forecasts and v3
observations return 401 — do not try them.

The 5-day forecast also carries precipitation amounts, passed through per day part (`dayRain`/`daySnow`/
`daySnowRange`, `night…`) and per day (`rain`, `snow`): rain in in / mm, snow depth in in / cm.

Backend endpoints (`/api/weather/*`): `current` has three modes: `stationId` alone (that station, whatever
its age); `lat`+`lon` alone (automatic: the nearest QC-passing PWS that is *usable*, up to 5 tried, returns
`distanceMi`); `stationId`+`lat`+`lon` (pinned with fallback: the pinned station if usable, else the automatic
pick excluding it, with `fallbackFrom` = pinned id; if no fallback is found the pinned observation is returned
when it was fetched, else the fallback's error). Usable = observation within 30 min AND `temp` not null
(`service.is_usable`). `stations/near?lat=&lon=` lists the 8 nearest QC-passing stations in distance order
(`NearbyStation`: neighborhood, distanceMi, observationEpoch, temp, `reporting` = usable), sharing the
`near:` (24 h) and `current:{id}:{units}` (300 s) caches. Also `locations/search`, `locations/point` (reverse geocode: `lat`+`lon` → 0 or 1 `LocationResult`), `forecast`, `history`.
Home station is `KCATRUCK306` (`WU_DEFAULT_STATION`).

Units (`units` param, `Units` in `backend/weather/schemas.py` / `UnitsSchema` in packages/shared): `e` imperial,
`m` metric, `h` British (mph and miles for speed and distance, metric for everything else: °C, mm, cm, hPa).
`h` is never sent upstream (TWC's `uk_hybrid` payloads are not used): the service fetches `m` and converts the
speed fields to mph itself (`upstream_units` / `speed_out` in `service.py`); NWS hourly converts per quantity
(`nws.py`). App: never branch on `units === 'e'`; use the per-quantity helpers in `features/weather/weather.utils.ts`
(`tempUnit`, `speedUnit`, `rainUnit`, `snowUnit`, `pressureUnit`, `distanceUnit`, `spoken…`, `imperialMeasures` /
`imperialSpeed`). Distances follow the setting too (`formatDistance(miles, units)`: station distance, radar pin
distance; km in metric). Exceptions only where a unit is customary regardless of system: Echo Tops stays kft.

## Multi-location

`features/locations/` holds the persisted store (built-ins + added locations, selection, `onboarded`), search /
reverse-geocode API and UI (`LocationHeader` on the dashboard, `LocationsScreen`, shown by the
`app/locations.tsx` modal: saved list, check on the selected one, "+ Add location" search). Two built-ins, never deletable:
home (first) and "Current location" (second; device location via `expo-location`, always automatic, coordinates rewritten only
on a ≥ 1 km move, permission asked only when it is selected; the dashboard header shows its city, `LocationResult.city`). First run opens `/welcome` (`features/onboarding/`: set home from
GPS or an address search, nearest reporting station pinned; Skip keeps the default); Settings → Home location reopens it. Settings
(appearance, units, push alerts, help) are a separate sheet: `features/settings/` `SettingsScreen`, `app/settings.tsx`, opened by the header gear. The weather store is keyed per location (`byLocation`);
components read the selected one through `useSelectedLocationWeather`.
Weather station per location: pinned (`stationId`) or automatic (null: nearest reporting station from lat/lon). A pinned
location with coordinates is fetched as `stationId+lat+lon`, so an offline station falls back to the nearest reporting
one (`fallbackFrom`, red icon on the hero station line). The station line and Settings → Home station open the
`/station` picker (`features/stations/`: Automatic, `/api/weather/stations/near` list, typed ID). See apps/mobile/CLAUDE.md.

## Radar GL component

- Renders its own Web-Mercator camera, raster basemap tiles, and ported GLSL shaders
  (composite / 3D stacked / volume). No MapLibre, no WebView.
- GL host: `expo-gl` `GLView` on native, a WebGL2 `<canvas>` on web (platform-split `GLHost`).
- Two views: the dashboard map (`RadarMap`, page gestures) and the `/radar` route (`RadarScreen`; params `lat`, `lon`,
  `z`, `product`, `alert`). Each has its own GL context and controller; they share view state through
  `radarView.store.ts` (camera, frame, mode, style, pin). See apps/mobile/CLAUDE.md.
- Radar tiles and motion fields are fetched as raw bytes (`.bin`) on both web and native and
  uploaded straight into `DataTexture`s — no PNG decode anywhere (`features/radar/decode.ts`).
  Composite mode uses `composite-raw` tiles plus the `overview-raw` fallback; 3D/volume use
  `levels-raw` (20 of the levels, `LEVEL_HEIGHTS_M` = `LEVELS_3D` in `tiles.py`, cut from the frame's `volume.bin`; only up to the tile's
  highest echo, so 0-1.25 MB; `atlas-raw` with 8 levels is for app builds before 1.6). The 33 MRMS levels are altitudes in km MSL, not tilt angles.
  Data format, levels, endpoints: see `docs/MRMS.md`, not here.
- Products: MESH, VIL, EchoTop_18, RotationTrack60min, RadarOnly_QPE_01H, PrecipFlag (rain / snow) are 2D layers
  (`/api/radar/products`, `product-raw/{product}/...`, `overview-raw?product=`, `products: {id: rev}`
  in timestamps). `backend/products.py` is the single source of truth for codecs, ramps (AWIPS II
  colormaps) and legends; the client builds a LUT from it (`radarProducts.utils.ts`) and renders
  non-reflectivity bytes through the composite shader's `u_productMode` path. PrecipFlag (`preciptype`) is categorical
  (`categories` in the registry: codes, label, color): codes are never blended or max-pooled (nearest filtering, overview = prevailing category). 2D only: picking a
  product in 3D/volume switches to composite, entering 3D/volume resets to reflectivity.
- Vertical slice (radar screen, Slice button or pin card): line A–B on the map, panel over the bottom bar; `radarSection*.ts`,
  `components/RadarSectionPanel.tsx` / `RadarSectionLine.tsx`; in 3D it also stands on the map (`SectionWall.ts`). Always reflectivity. See apps/mobile/CLAUDE.md.
  Its facts (`X-Facts` header of the cross-section) head the panel, and suggested lines (`/api/radar/slices/suggest`) are chips
  above it; schemas in `packages/shared/schemas/slices.schema.ts`. No model involved.
- Readout: tap drops a pin, long-press then drag moves it, web has a hover bar; value is sampled
  from loaded tile bytes (`RadarScene.sampleAt`), plus lat/lon and distance/bearing from the
  selected location.
- Basemap (`BasemapLayer.ts`): MapTiler only; `MAPTILER_API_KEY` is required on the backend (no fallback
  source: without it, or until `/api/config` loads, no basemap tiles are fetched). Style per scheme: `streets-v2-dark` /
  `streets-v2-light`, swapped at runtime with the app scheme;
  light mode tints the basemap darker for radar legibility (`radarTheme.ts`, docs/MRMS.md).
  The MapTiler key is origin-restricted: native iOS tile requests send no Origin header and get
  403, and on web only the allowed dev origin (localhost:8081) gets tiles. **Native therefore loads tiles through the
  backend proxy** `GET /api/basemap/{style}/{z}/{x}/{y}.png` (`backend/basemap.py`: allowlisted styles, z 0-18, MapTiler
  fetched with `Origin` = `BASEMAP_ORIGIN`, memory + `DATA_DIR/basemap` cache, per-IP rate limit); web stays direct.
  Needs a backend deploy before a native build can show the map.
- Radar chrome uses theme roles (`components/radarChrome.ts`; `scrim` for panels over the map,
  `accent` for every selected control); GL chrome colors come from `radarTheme.ts`.

## NWS warnings

`backend/alerts.py` proxies api.weather.gov (generic User-Agent): `GET /api/alerts/active`
(warning polygons for the map) and `GET /api/alerts/point?lat=&lon=` (all alerts at a point).
60 s cache, one shared in-flight fetch, stale fallback on upstream failure; tests, cancels,
ended and superseded alerts are filtered out. Client: `features/alerts/` (`AlertRows` under
the header, `AlertDetailScreen` at `/alert?id=` with "Show on radar" → `/radar?alert=`), `features/radar/WarningsLayer.ts` (GL fill +
halo + outline, screen-constant line width, near-plane trimming; renders above radar, below the
pin), the Warnings toggle in the radar screen's Layers panel (`RadarLayersPanel`), warning lines in `RadarReadout`. Flash Flood
Warning is deliberately green (#00FF00), not the NWS table's dark red, for contrast on the dark
basemap. Details: `docs/MRMS.md` (Warnings overlay).

## Nowcast

`GET /api/radar/nowcast?lat=&lon=[&tz=]` (`backend/nowcast.py`): 5-min steps to 60 min with
probability, dBZ and precip type (`PrecipFlag_00.00`). Motion is recomputed with the same
`motion.compute_motion_field` from frames ~10/20/30 min back (the stored 2-min fields are
too coarse to extrapolate with), built once per frame under a pipeline decode slot. UI:
`features/nowcast/` `NowcastCard` below the hero. Snow thresholds are not yet verified against
observations. When dry where radar can't see the low air (`coverage.may_miss_precip`) the line says so instead
(`nowcastSummary`). Algorithm, parameters and hindcast: `docs/MRMS.md` (Nowcast).

## NWS hourly + forecast log

`GET /api/weather/hourly?lat=&lon=&units=e|m|h[&stationId=]` (`backend/weather/nws.py`): api.weather.gov
`/points` (cached 3 days, misses 1 day) → `/gridpoints/{office}/{x},{y}` (10 min cache, then served up to
45 min old while one background task refreshes it; shared in-flight fetch, stale fallback, never replaced by an older `updateTime`), expanded to one entry per hour from 24 h
ago to the grid's end (~7 days). State fields take the value of the period containing the hour; QPF and
snowfall are spread evenly over their period (the issued periods are returned too: `precipPeriods`,
`snowPeriods`). `covered: false` outside NWS coverage. `observed`: the station's past 24 h from the
Weather Company `/v2/pws/observations/hourly/7day` (fetched in imperial, converted), one record per
clock hour, hour precip from the since-midnight total. Daily rows stay Weather Company; the forecast is
never blended with observations (owner decision): the chart overlays them.
Logging (`backend/weather/forecast_log.py`): every distinct issuance to
`DATA_DIR/forecastlog/{office}_{x}_{y}/{updateTime}.json.gz`, station hours to
`DATA_DIR/obslog/{stationId}/{YYYY-MM}.json.gz`; a poller (env `FORECAST_LOG`, default on, `0` off;
`FORECAST_LOG_INTERVAL_S` 1800; `FORECAST_LOG_RETENTION_DAYS` 400) refreshes cells / stations requested in
the last 7 days. `GET /api/weather/forecastlog/stats` shows what is logged. Tests set `FORECAST_LOG=0`
(`tests/conftest.py`). Layout, disk use, evaluation: `docs/FORECAST.md`.

## Push alerts

`backend/push.py`: `POST/DELETE /api/push/register`, `POST /api/push/test`; a 60 s poller
compares NWS alerts to registered devices' locations and sends via Expo push (receipts checked;
`DeviceNotRegistered` removes the device). Per-IP rate limits and caps (50 devices, 25
locations each); state in `DATA_DIR/push/{devices,sent}.json`. `backend/push_rules.py` holds the
filter list and escalation rules. A device gets at most one notification per alert, naming every location it covers;
an update re-notifies only on escalation (judged per device). Devices not opened for 90 days expire, with a notice 7 days before
(`expire_devices`; the app renews its registration on launch and, at most daily, on foreground). Client:
`features/push/` (switch on the Settings screen, platform-split device module, hidden on web;
tap routing in `app/_layout.tsx`). Push needs a device dev build, not Expo Go, and `eas init`
first. Setup: `eas init`, `eas device:create`, `eas build --profile development-device --platform ios`
(accept push credential setup), install, enable the switch, Send test notification.

## iOS distribution

App name "Wx", bundle id `com.somefamilies.weather`, scheme `wx`, `expo-updates` (runtimeVersion policy `appVersion`,
channels in `eas.json`), placeholder icon. TestFlight / OTA / device setup: `docs/IOS.md`. Agents may run release commands (`pnpm release:ios`, `eas update`) when asked to release; account/credential setup (`eas init`, `eas device:create`, credentials) stays with the owner.

Versioning: **features ship as over-the-air updates; the version changes only when the app needs a new build**, i.e. the
commit adds or upgrades a native module, the Expo SDK or native config in `app.json` (plugins, permissions, icon). That
commit bumps the minor version (`pnpm version:minor`, edits `app.json` `expo.version`), so updates from `main` can't reach
builds without the native code. Everything else, new features included, keeps the version and goes out with `eas update`
(docs/IOS.md). Why: every version is its own OTA runtime (an update reaches only builds of that exact version), and the free
Expo plan has 15 iOS builds a month. After a bump, updates from `main` reach nobody until that build is installed.
Builds go through `pnpm release:ios`: if the current version already shipped (git tag `ios-v<version>`) it bumps the patch
and commits, then `eas build --auto-submit` and tags. The build number auto-increments in EAS.

## Run and test

```bash
pnpm install
pnpm dev:backend          # uvicorn :8000  (DEV_MODE=1 skips S3 seeding, warms from disk cache)
pnpm dev:mobile           # expo start (w = web, i = iOS)
pnpm build:web            # export web into backend/web (git-ignored; served at /)
pnpm gen:types            # regenerate openapi.json + packages/shared types from the backend
pnpm test                 # all workspaces; pnpm test:mobile for the app only
```

Backend tests: there is no committed venv. Create one from `backend/requirements-dev.txt`,
then `python -m pytest tests` from the repo root. Decoder tests need a fixture: run
`python scripts/test_fetch.py` once to download an MRMS file into git-ignored
`tests/fixtures/` (tests skip without it).

## Gotchas

- `apps/mobile/babel.config.js` sets `unstable_transformImportMeta: true`; zustand `persist`'s ESM build uses `import.meta`, which otherwise blanks the web bundle.
- Every Babel preset/plugin that `apps/mobile/babel.config.js` (or a preset it loads, e.g. `react-native-css-interop/babel`
  naming `@babel/plugin-transform-react-jsx`) references by name must be a direct dependency of `apps/mobile`: pnpm doesn't
  hoist, and the EAS Xcode bundle step resolves from `apps/mobile`. Local `expo export` resolves them anyway, so it won't catch this;
  check with `node -e "require.resolve('<name>')"` from `apps/mobile`.
- `tailwind.config.js` must keep `darkMode: 'class'` — `media` throws on web with expo-router 58 async routes.
- expo-router 58: `app/+html.tsx` must render via `useServerDocumentContext()` or the exported page has no scripts.
- `backend/main.py` `ExpoStaticFiles` maps extensionless routes to `<route>.html`, so deep links like `/locations` work in the production build. New routes need no backend change.
- Expo web started with `CI=1` disables file watching; restart after edits.
- `eas update` ignores `eas.json` build-profile `env`: pass `EXPO_PUBLIC_API_URL=https://wx.somefamilies.com` and `EXPO_PUBLIC_SENTRY_DSN` (and `--environment production`) or the OTA bundle points native at `localhost:8000` and turns crash reporting off. See `docs/IOS.md`.
- `deploy.sh` without a service-account key runs git on the VM without sudo and fails; use the SA key (which adds sudo) or run the commands via `./deploy.sh ssh` with sudo. See `docs/CLOUD.md`.

## Environment

- Backend (`.env`, see `.env.example`): `WU_API_KEY` (required), `WU_DEFAULT_STATION`, `MAPTILER_API_KEY` (required for the map basemap), `STADIA_API_KEY` (exposed by `/api/config`, unused by the app), `DATA_DIR`, `DEV_MODE`, `GCP_SA_KEY` (deploy only). Memory budgets (MB; docs/CLOUD.md → Memory & Swap): `TILT_CACHE_MB` (3072), `TILE_CACHE_MB` (256), `COMPOSITE_TILE_CACHE_MB` (192), `OVERVIEW_CACHE_MB` (96); optional count caps `TILT_CACHE_SIZE` (30), `TILE_CACHE_SIZE`, `COMPOSITE_TILE_CACHE_SIZE`, `OVERVIEW_CACHE_SIZE`. Push: `EXPO_PUSH_URL`, `EXPO_RECEIPTS_URL` (Expo endpoints, defaulted), `MIN_APP_VERSION` (dotted version, served as `/api/config` `minAppVersion`; older native builds get a blocking "Update required" screen; unset = off), `PUSH_POLLER` (default on; `0` disables the poller), `PUSH_POLL_INTERVAL_S` (default 60), `PUSH_TIME_SENSITIVE` (needs the iOS time-sensitive entitlement). Forecast log: `FORECAST_LOG`, `FORECAST_LOG_INTERVAL_S`, `FORECAST_LOG_RETENTION_DAYS`. Sentry (`backend/observability.py`, off unless set): `SENTRY_DSN`, `SENTRY_ENVIRONMENT` (default `production`, `development` with `DEV_MODE=1`), optional `SENTRY_RELEASE` (default `GIT_SHA`, baked into the image by `cloudbuild.yaml`); see docs/CLOUD.md → Monitoring.
- Mobile (`apps/mobile/.env`): `EXPO_PUBLIC_API_URL` (backend base URL; web defaults to same origin, native to `http://localhost:8000`), `EXPO_PUBLIC_DEFAULT_STATION`, `EXPO_PUBLIC_SENTRY_DSN` (Sentry on when set; eas.json sets it for device builds). Build-time only: `SENTRY_AUTH_TOKEN` (EAS secret / `apps/mobile/.env.local`; source maps + dSYMs, see docs/IOS.md).
- Production: `.env` lives at `/opt/weather/.env` on GCE VM `weather-radar` (project `weather-radar-prod`, zone `us-east4-c`), behind Caddy (domain in `Caddyfile`). Never commit or paste secrets.

# Weather

A unified weather monorepo combining a live NOAA MRMS weather-radar pipeline and a
detailed weather dashboard into a single backend and a single React Native app.

## Architecture

```
weather/
├── apps/
│   └── mobile/          # Expo React Native app (iOS + web)
│       └── features/
│           ├── weather/   # dashboard (current, forecast, history), per-location store
│           ├── locations/ # saved locations, search, switcher, Locations modal
│           └── radar/     # GL radar map (three.js + expo-gl / WebGL2)
├── backend/             # Python FastAPI: MRMS radar pipeline + Weather Company proxy
│   ├── main.py          # app, radar endpoints, startup seeding, static web export
│   ├── pipeline.py …    # radar S3 (33 levels) → GRIB2 → composite + 8 display-level sparse grids → raw tiles/motion (see docs/MRMS.md)
│   ├── grib2/           # custom pure-Python GRIB2 decoder
│   └── weather/         # Weather Company (Weather Underground) proxy
├── packages/
│   └── shared/          # shared TS contract (Zod schemas + generated OpenAPI types)
├── Dockerfile           # multi-stage: build Expo web + Python runtime
├── docker-compose*.yml  # local + prod (Caddy)
├── deploy.sh            # GCE VM lifecycle
├── tests/, scripts/     # backend pytest suite; gen_openapi.py, test_fetch.py
└── pnpm-workspace.yaml  # apps/*, packages/*
```

The backend is a single FastAPI service:

- `/api/radar/*` — MRMS radar as raw single-channel `.bin` tiles (no PNG): `composite-raw` (33-level composite), `overview-raw` (low-res CONUS composite), `atlas-raw` (8 display levels, 3D/volume only), `motion-raw`, plus `timestamps` (details in [`docs/MRMS.md`](docs/MRMS.md)).
- `/api/weather/{current,forecast,history,locations/search}` — proxy to the Weather Company API.
  `current` takes a PWS `stationId`, `lat`+`lon` (nearest usable PWS, with `distanceMi`), or all three (pinned station, falling back to the nearest usable one with `fallbackFrom`). `stations/near?lat=&lon=` lists nearby stations with a `reporting` flag.
- `/api/config` — basemap keys and default station for the radar/app.
- `/health`, `/ready` — cache status and readiness (503 while seeding).
- `/` — serves the Expo web static export (extensionless routes like `/locations` map to `<route>.html`).

The radar map is a true native GL component (three.js running on `expo-gl` on iOS and a
WebGL2 canvas on web) — there is no MapLibre and no WebView. It renders its own
Web-Mercator camera, raster basemap tiles, and the ported GLSL radar shaders
(composite, 3D stacked, and volumetric ray-march).

## What the app shows

An at-a-glance dashboard for a power user, per saved location (home PWS plus searched places):

- **Hero:** location (and source station for non-home locations), observation time, temperature, feels-like, condition, °F/°C toggle.
- **Measurements:** humidity, dew point, pressure, precip rate and today's total, solar radiation, UV, wind speed/direction/gust, and a twilight diagram (dawn, sunrise, sunset, dusk) with the sun's current position.
- **Radar:** map with a scrubbable timeline of recent frames and play/stop.
- **NWS alerts:** banner for active alerts at the location, and warning polygons on the radar (Warnings toggle; also in the pin readout).
- **Nowcast:** "rain in N minutes" for the next hour from radar extrapolation (`GET /api/radar/nowcast`).
- **Push alerts:** native-only notifications for NWS alerts at saved locations (device build required; `/api/push/*`).
- **5-day forecast:** per day, day and night icon, precipitation chance and temperature.
- **7-day history:** daily high/low chart with today's current temperature.

## Development

```bash
# Backend (Docker image uses Python 3.15)
python -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements-dev.txt   # includes pytest
cp .env.example .env   # set WU_API_KEY (and optionally MAPTILER_API_KEY)
pnpm dev:backend       # uvicorn on :8000  (DEV_MODE=1 to skip S3 seeding)

# Mobile app (web + iOS)
pnpm install
cp apps/mobile/.env.example apps/mobile/.env
pnpm dev:mobile        # Expo;  press 'w' for web, 'i' for iOS

# Backend tests (decoder tests need a fixture: python scripts/test_fetch.py once)
python -m pytest tests
pnpm test                # mobile (Jest)

# Build the web export into the backend (served at /)
pnpm build:web
```

## Deploy

Single Docker image (Expo web export built on Node 26 + FastAPI on Python 3.15) on a GCE VM behind Caddy. See
[`deploy.sh`](deploy.sh) and [`docs/CLOUD.md`](docs/CLOUD.md).

## Docs

- [`docs/MRMS.md`](docs/MRMS.md) — radar data pipeline deep dive
- [`docs/GRIB2.md`](docs/GRIB2.md) — custom GRIB2 decoder
- [`docs/CLOUD.md`](docs/CLOUD.md) — GCE deployment and operations
- [`docs/GR2Analyst.md`](docs/GR2Analyst.md) — radar interpretation feature wishlist (partly implemented)
- [`docs/FORECAST.md`](docs/FORECAST.md) — parked side project: own point forecasts from NOAA AIGFS
- [`CLAUDE.md`](CLAUDE.md) — agent/contributor conventions

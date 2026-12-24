# Per-location forecast corrections

Status (2026-12-12): **NWS gridded data is now the base forecast** for this work, replacing the
AIGFS idea below (kept for reference). The app shows the NWS hourly forecast with the station's
observed hours overlaid (no blending: owner decision), and the backend logs every NWS issuance and
the stations' hourly observations so corrections can be fitted later. Daily rows stay Weather Company.

## Why NWS instead of AIGFS

- api.weather.gov gridded forecasts (NDFD, 2.5 km) are already blended / bias-corrected (NBM +
  forecaster edits), hourly to ~7 days, with dew point, sky cover, gusts, PoP, QPF, snowfall and
  weather text: everything AIGFS lacks. Free, JSON, no GRIB decoding, US only.
- 2.5 km cells average far less terrain than AIGFS's 25 km, but a mountain valley station
  (`KCATRUCK306`) still differs from its cell: that residual is what per-location corrections learn.

## What is logged

Written by `backend/weather/forecast_log.py` (env `FORECAST_LOG`, default on) whenever the backend
fetches a grid or a station's history, and by a poller every `FORECAST_LOG_INTERVAL_S` (30 min) for
every cell / station requested through `/api/weather/hourly` in the last 7 days:

- `DATA_DIR/forecastlog/{office}_{x}_{y}/{updateTime:%Y%m%dT%H%M%SZ}.json.gz`: one file per distinct
  issuance (deduped on cell + `updateTime`). Fields as issued, in NWS's SI units, as periods
  `[start epoch s, hours, value]`: temperature, dewpoint (degC), skyCover, probabilityOfPrecipitation
  (%), windSpeed, windGust (km_h-1), windDirection (deg), quantitativePrecipitation, snowfallAmount
  (mm per period); `weather` as `[start, hours, text]`; plus `updateTime` (issued at), `fetchedAt`,
  `validTimes`, `timeZone`. Lead time of an hour = hour − `updateTime`.
- `DATA_DIR/obslog/{stationId}/{YYYY-MM}.json.gz` (UTC month): `obs: [{h: hour start epoch s, t: last
  observation epoch s, tempAvg, tempHigh, tempLow, dewptAvg, windspeedAvg, windspeedHigh, windgustHigh,
  precipRate, precipTotal (since local midnight), pressureMax, pressureMin, humidityAvg, winddirAvg,
  qcStatus}]`, imperial units (°F, mph, in, inHg), one record per clock hour (a later fetch replaces a
  partial hour).
- `DATA_DIR/forecastlog/tracked.json`: cells and stations with their last request time.
- Check it: `GET /api/weather/forecastlog/stats` (issuances / hours / bytes per cell and station).

Disk: 2.5–3.5 KB per issuance, ~24–48 issuances a day → ~2–5 MB per location per month; observations
~15–25 KB per station per month. Retention `FORECAST_LOG_RETENTION_DAYS` (400 days, pruned daily);
at most 100 cells and 100 stations tracked.

Freshness: `/api/weather/hourly` caches a grid for 10 min. Past that, a grid fetched less than 45 min ago
is returned at once (`stale: false`, `fetchedAt` tells its age) while one background task refreshes it
(and logs a new issuance); older, the request waits for api.weather.gov. The poller always waits for the
real fetch. Station observations load concurrently with the grid.

Gaps: logging only covers cells / stations someone opened in the app in the last 7 days, and only
while the backend runs (a restart loses nothing on disk; the poller resumes from `tracked.json`). The
PWS hourly feed covers 7 days, so an outage under a week is back-filled for observations, not for
forecasts.

## How to evaluate (after 2–4 weeks)

1. Expand each issuance with `nws.field_periods` + `nws.state_at` / `nws.amount_in` (the same rules as
   the API: state values hold over their period; amounts spread evenly).
2. Join to observations on the hour: NWS value valid at hour H vs the station's record with `h == H`
   (the station's average over H:00–H:59; a ~30 min offset, fine for bias, note it for diurnal ramps).
   Hourly precip = diff of `precipTotal` within a local day.
3. Bucket by lead time (0–6, 6–12, 12–24, 24–48, 48–96 h), hour of day, sky cover / wind, season.
   Score temperature / dew point bias and MAE, precip hit rate vs PoP (reliability) and QPF vs
   observed totals per 6 h period.
4. Fit per-location corrections (e.g. temperature bias by hour of day × sky cover × wind; a
   linear MOS on lead time) and compare against the Weather Company daily highs / lows on the same
   days. Only then decide on showing a corrected forecast (as a separate line, never silently).

A natural follow-up for the chart: draw what earlier issuances predicted for the past hours (from the
log) instead of the current issuance's own past hours, which NWS has already nudged toward reality.

---

# Earlier idea (parked): own point forecasts from NOAA AIGFS

Idea: generate our own forecast for each saved location from NOAA's AI global model
(AIGFS), corrected against our own stations, and show it next to the Weather Company
forecast. Parked on 2026-12-08; pick up after the radar 33-level work is merged.

## What AIGFS provides (checked 2026-12-08)

- Source: NOMADS, `https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/prod/aigfs.YYYYMMDD/CC/model/atmos/grib2/`
  - Files: `aigfs.tCCz.sfc.fFFF.grib2` (surface) and `aigfs.tCCz.pres.fFFF.grib2` (pressure levels, ~80 MB each).
  - `.idx` files exist, so single fields can be fetched with HTTP byte ranges (~0.5–1 MB per field).
  - NOMADS returned empty listings to curl's default user agent; requests with a browser UA worked.
  - No AWS bucket found (`noaa-nws-aigfs-pds` does not exist).
- 4 runs a day (00/06/12/18Z), 0.25° global grid (~25 km), 6-hourly steps to f384 (16 days).
- Surface fields (sfc.f024 inventory, 12Z 2026-12-08), and nothing else:
  - `UGRD`/`VGRD` 10 m (wind)
  - `TMP` 2 m
  - `PRMSL` (sea-level pressure)
  - `APCP` (6-hour and daily precipitation)
- Missing entirely: humidity/dew point, cloud cover, gusts, precipitation type, weather
  conditions. So no icons or phrases; keep the Weather Company's for those.
- GRIB2 packing is template 5.3 (complex packing). `backend/grib2` only supports 5.0,
  5.40 and 5.41 (what MRMS uses): extend the decoder, or use eccodes for this path.
- AIGEFS (AI ensemble) exists and could give precipitation probabilities later; member
  count and availability not yet checked (NWS SCN 25-89).

## Why raw output isn't enough

- A 25 km cell averages terrain: big 2 m temperature errors at a mountain station like
  home (`KCATRUCK306`), especially cold valley nights; coastal cells skew Brooklyn.
- The Weather Company's (and NWS's NBM) forecasts are blended and bias-corrected; raw
  model output is an input to that, not a finished forecast.
- AI models are smooth: good large-scale patterns, weak precipitation intensity, no
  probabilities from a single run.

## The angle that makes it worthwhile

We have long hourly records from our own PWS and the nearest station to each saved
location. Log AIGFS forecasts against those observations and learn per-location
corrections (MOS-style, e.g. "AIGFS runs 4°F warm here on clear winter nights"). A
corrected forecast could beat the Weather Company for highs/lows at home, with a visible
track record.

## Plan

1. **Collect:** scheduled fetcher (4×/day) that byte-range downloads TMP 2 m, winds and
   APCP for f006–f168, extracts values at saved locations, and stores them alongside PWS
   observations. No UI. Roughly 100–200 MB of downloads a day.
2. **Compare:** after 2–4 weeks, score raw AIGFS vs the Weather Company 5-day forecast for
   highs, lows and precipitation per location.
3. **Correct and show:** fit simple per-location corrections; add an "our forecast" row
   beside the Weather Company forecast (their icons/phrases stay).
4. Later: AIGEFS for precipitation chances.

Constraint: the Weather Company key is PWS-contributor only (5-day forecast, PWS data,
location APIs), so a 7-day+ view would have to come from this project.

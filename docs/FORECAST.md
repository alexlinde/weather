# Own point forecasts from NOAA AIGFS (side project, not started)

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

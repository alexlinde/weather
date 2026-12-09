# Plan: tap readout + MRMS severe-weather products

**Status:** implemented 2026-12-09 (branches feat/radar-readout, feat/mrms-products, feat/radar-products). Kept as the design record; docs/MRMS.md is the source of truth. Covers roadmap items 1 (tap readout, distance/bearing)
and 3 (MESH / VIL / echo tops / rotation tracks / QPE as product modes). Items 2
(warnings + push), 4 (nowcast), 5 (cross-section inspector), 6 (ProbSevere) and
7 (NEXRAD Level III) come later.

## Facts this plan rests on (checked 2026-12-09)

- The `noaa-mrms-pds` bucket publishes, under `CONUS/`: `MESH_00.50` (+ `MESH_Max_{30..1440}min`),
  `POSH_00.50`, `SHI_00.50`, `VIL_00.50`, `VIL_Density_00.50`, `EchoTop_{18,30,50,60}_00.50`,
  `RotationTrack{30..1440}min_00.50` (+ `RotationTrackML*`), `MergedAzShear_{0-2,3-6}kmAGL_00.50`,
  `RadarOnly_QPE_01H_00.00`, `MultiSensor_QPE_{01..72}H_Pass{1,2}_00.00`, `PrecipRate_00.00`,
  `Reflectivity_{0C,-10C}_00.50`, `LightningProbabilityNext{30,60}minGrid_scale_1`.
- **Stamp alignment.** MESH, POSH, VIL and EchoTop carry **exactly** the reflectivity volume stamp
  (e.g. `20261209-175239` for both) and land 10–30 s after it. RotationTrack, PrecipRate and
  RadarOnly QPE use even-minute stamps (`…175200`) about 30–40 s before the reflectivity stamp.
  AzShear has its own stamps. MultiSensor QPE is hourly and ~55 min late (not useful live).
- File sizes are 30–870 KB compressed: each product is one 2D grid, far cheaper than the 33-level
  reflectivity volume.
- The frontend already has what the readout needs: tile bytes live in `DataTexture.image.data`
  (`RadarScene.ts` `TileTextureCache`), and `RadarCamera.unproject()` maps screen → lng/lat.
  There is no `project()` (lng/lat → screen) yet.
- The composite shader (`shaders.ts`) hard-codes the dBZ decoding (`encoded * 127.5 - 30`) and a
  dBZ-based alpha ramp, so it has to be generalized for other products.

**Phase 0 (done):** our `backend/grib2` decoder handles every product above with no changes
(all grid template 3.0, PNG packing 5.41, no bitmap). Findings that change the design:

- **Sentinels differ.** Products use `-3` (no coverage) and `-1` (no data). The decoder never
  returns NaN, and `mask_sentinel_values` (threshold -30) doesn't catch them, so each product
  needs its own mask.
- **Grids.** The 1 km products share reflectivity's 3500×7000 0.01° grid exactly. RotationTrack
  and AzShear are **0.005°, 7000×14000**, and decoding one peaks at **~1.5 GB RSS**, the same as a
  whole reflectivity frame build.
- **Alignment.** "Exact" products match the reflectivity stamp to the second ~95% of the time and are
  otherwise ≤12 s off. Even-minute products (RotationTrack, QPE, PrecipRate) are 26–44 s before it.
- **Real zeros.** VIL and QPE contain genuine 0 values ("none", "dry"). RotationTrack has no
  sentinel and is 99.7% zeros.
- **S3 race.** One POSH download came back 0 bytes (read while NOAA was still writing it). Retry
  on an empty body.

## Design

### Product registry (backend is the single source of truth)

New `backend/products.py`, one entry per product:

| id | S3 product | align | codec (byte 1..255 → value) | display units | interpolate |
|---|---|---|---|---|---|
| `reflectivity` | (existing composite) | — | dBZ = b/2 − 30 (unchanged) | dBZ | advect |
| `mesh` | `MESH_00.50` | exact | mm, 0–76 mm, scale 0.3; no-data v ≤ −0.5 | in | advect |
| `vil` | `VIL_00.50` | exact | kg/m², 0–76, scale 0.3; no-data v < 0 | kg/m² | advect |
| `echotop18` | `EchoTop_18_00.50` | exact | km, 0–25.4, scale 0.1; no-data v < 0 | kft | advect |
| `rotation60` | `RotationTrack60min_00.50` | nearest | 0.001 s⁻¹, offset 0.5, scale 0.25 (0.5–64); v < 0.5 = none | 0.001 s⁻¹ | none (accumulation) |
| `qpe1h` | `RadarOnly_QPE_01H_00.00` | nearest | mm, 0–127, scale 0.5; no-data v < 0 | in | none (accumulation) |

Observed maxima on a July 2026 storm stamp: MESH 56 mm, VIL 58, EchoTop_18 19 km, rotation 63,
QPE 81 mm. Per-product sentinel masks live in the registry.

- Encoding is `byte = clip(round((v − offset)/scale) + 1, 1, 255)`, byte 0 = no data (same convention
  as reflectivity: sparse zero = no data). The registry also carries the color-ramp stops (in
  physical units), legend labels and the readout format.
- **Colors:** use the AWIPS/CAVE colormaps for these products as reference, so the layers look
  like what NWS forecasters see. Copy the stop values only, not code. NOAA publishes the AWIPS source
  through the VLab AWIPS Technical Library and the Unidata `awips2` GitHub mirror. The NSSL MRMS
  GRIB2 table is the reference for units and missing values.
- `GET /api/radar/products` returns the registry (id, label, units, codec, ramp stops, interpolate,
  legend). Pydantic models → `pnpm gen:types`.

### Backend pipeline: products attach to reflectivity frames

Reflectivity frames stay the timeline. Products are attached to them **after** the frame is
published, so they never delay or block it:

1. After `_sync_frames` in refresh/seed/warm, `_sync_products(published_frames)` decides, for each
   frame × product that's missing or stale, which key to use: the exact stamp for `exact` products,
   (±15 s) for `exact` products, else the nearest stamp within 60 s.
2. Download (raw cache `data/raw/{product}/`, same 1 h retention, retry on a 0-byte body), decode
   under the **same** `DECODE_CONCURRENCY` semaphore, mask the product's sentinels, store as CSR
   `data/tilt_grids/{ts}/products/{id}.npz`, and record `meta.products[id] = {key, rev}`.
   **0.005° products (rotation):** decode while holding *every* decode slot (they peak at ~1.5 GB),
   then 2×2 max-pool to the shared 0.01° grid, so storage, tiles and the sampler stay one grid. This
   loses a little detail at z8 only. Check the production VM's RAM before enabling.
   **Zeros:** sparse zero stays "no data". A VIL/QPE of exactly 0 is stored as nothing, which
   draws the same and reads out as "none". Coverage gaps (−3) and dry areas are not distinguished
   in v1.
3. A product that never appears is retried until the frame is `COMPLETE_TIMEOUT_S` old, then marked
   failed (like `level_failed`) so it can't loop.
4. `ConusTiltCache` entries gain `products: {id: csr}`. Measure RAM. QPE and echo tops are denser
   than reflectivity, so budget roughly +5–10 MB per frame and adjust the frame cap if needed.
5. Purge, rebuild and invalidation follow the frame: a frame rebuild keeps its products (they come
   from different files), and a product re-fetch bumps only that product's rev.

Endpoints:

- `/api/radar/product-raw/{product}/{ts}/{z}/{x}/{y}.bin?v={rev}`: a generalized
  `render_composite_raw(grid, codec, …)` via `_TileSampler`. The tile cache key is
  `(ts, product, rev, z, x, y)`. `composite-raw` stays as is: it is `product=reflectivity`.
- `/api/radar/overview-raw/{ts}.bin?factor=&product=`: the overview max-pool works per product
  (max is still correct: worst hail, tallest top, max rotation).
- `/api/radar/timestamps` entries gain `products: {id: rev}` (missing = not available).
- z=4 pre-render: reflectivity only. Product tiles render on demand (~5 ms).

### Frontend

**Readout (independent of products, ships first):**
- `TileTextureCache.sampleAt(frame, z, x, y, fx, fy)` reads `tex.image.data`. The backend samples
  pixel `i` at `t = i/255` (inclusive), so `px = round(fx * 255)`. Fall back to the overview raster
  when the tile isn't loaded.
- `RadarScene.sampleAt(lng, lat)` → `{ byte, product }` for the frame being shown (frame A).
  Composite mode only. In 3D/volume the readout shows the composite tile if one is cached, else "—".
- `RadarCamera.project(lng, lat)`: the inverse of `unproject`, for placing the pin.
- Gestures: tap drops a pin and long-press-drag moves it. On web, the pointer hover also updates a
  readout bar (GR2Analyst style). Pan and pinch stay as they are (`Gesture.Exclusive` so a tap
  doesn't fire on pan end).
- `RadarReadout.tsx`: value with units (decoded by the product codec), lat/lon, and distance +
  bearing from the selected location (`radar.utils.ts` `haversine`/`bearing`, unit-tested). The pin
  is an RN overlay re-projected on camera change and on frame change (the value updates while the
  loop plays).

**Products:**
- `product: ProductId` state next to `ViewMode`. Products are 2D only: picking one while in 3D or
  volume switches to composite.
- `TileTextureCache` keyed by product, URLs from `productTileUrl`, and overview per product. Switching
  product clears the other product's caches (same budget as composite today).
- Shader: the composite fragment shader takes the ramp texture and two byte thresholds instead of
  `u_dbzMin/Max` + hard-coded dBZ alpha. Alpha comes from the ramp's alpha channel. The ramp for
  reflectivity is built so the visuals are unchanged (verify with a screenshot diff).
  `interpolate: none` products disable motion advection and step between frames.
- Ramp textures and legend bands are built from the registry's stops (`colors.ts` stays as the
  reflectivity definition, and the server's stops for reflectivity must match it; add a test).
- `RadarControls`: product chips (Reflectivity · Hail · VIL · Echo tops · Rotation · Rain 1h);
  `RadarLegend` reads the active product.
- Units: US customary for display (in, kft), metric in the codec.

### Docs

Update `docs/MRMS.md` (products section, endpoints table, caching), fix `docs/GR2Analyst.md`
(MESH/VIL/echo tops come from MRMS directly; mark items done), and update the root `CLAUDE.md`
radar section.

## Phases, owners, verification

| Phase | Work | Delegate | Verify |
|---|---|---|---|
| 0 | Decode spike for every product | Sonnet (done) | Decoder OK for all; findings above |
| 1 | Tap readout + distance/bearing + `project()` | Sonnet | Jest tests for sampling math, haversine and codec; screenshot on web + iOS sim; readout matches a known dBZ at a known point |
| 2 | Registry, `_sync_products`, endpoints, types | Opus | pytest: key alignment, codec round-trip, failed-product no-loop, rev bump on refetch; RSS measured on a 60-frame seed |
| 3 | Product modes in the GL client | Opus | Reflectivity unchanged (screenshot diff); each product renders and its legend matches; readout shows product units |
| 4 | Docs | Sonnet | — |
| — | Integration review of 2 + 3 (pipeline concurrency, rev/caching, shader) | Fable/orchestrator | Full `pnpm test` + backend pytest; local run end to end |

Phase 1 can run in parallel with Phase 2. Phase 3 depends on Phase 2's endpoint contract.

## Decisions taken (change if you disagree)

- v1 products: MESH, VIL, echo tops 18 dBZ, 60-min rotation track, 1-h radar-only QPE.
  POSH, echo tops 50, AzShear and PrecipRate can be added later as registry entries.
- Products are 2D only. No product data in 3D/volume.
- Product fetch never delays reflectivity frame publication.
- AWIPS is used for color-table reference only. We don't port its code.

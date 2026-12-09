# MRMS Data Source & Pipeline

## Data Source: MRMS on AWS

**Bucket:** `noaa-mrms-pds` (public, no credentials needed)
**Region:** `us-east-1`
**Docs:** https://registry.opendata.aws/noaa-mrms-pds/

### Data path

We fetch **level reflectivity** (`MergedReflectivityQC`) as the single data source, not NOAA's pre-computed composite. One fetch path gives both 2D (composite) and 3D (levels).

```
s3://noaa-mrms-pds/CONUS/MergedReflectivityQC_{XX.XX}/{YYYYMMDD}/MRMS_...grib2.gz
```

**Important:** The bucket prefix is `CONUS/` (uppercase), and files are organized by date subdirectory.

`XX.XX` is **not a tilt angle**: the product is 33 **constant-altitude levels**, and the name is the height in **km MSL** (GRIB2 level type 102, e.g. `level_value = 500.0` m for `00.50`):

```
00.50 00.75 01.00 01.25 01.50 01.75 02.00 02.25 02.50 02.75 03.00 03.50
04.00 04.50 05.00 05.50 06.00 06.50 07.00 07.50 08.00 08.50 09.00 10.00
11.00 12.00 13.00 14.00 15.00 16.00 17.00 18.00 19.00
```

We fetch **all 33 levels** per frame (`ALL_LEVELS` in `pipeline.py`, ~11 MB of `.grib2.gz` per frame, 40–650 KB per level) and store:

- **The composite**: `np.fmax` over all 33 levels (`composite_of` / `composite_accumulate`), stored as its own sparse grid. On stamp 20261208-224842 this matches NOAA's `MergedReflectivityQCComposite_00.50` at 81% of pixels exactly (IoU at ≥20 dBZ 0.91). An fmax over only the 8 display levels matched 43–50% (IoU 0.80): it misses cores between 2.75 and 5.5 km.
- **8 display levels** for 3D/volume (`TILT_LEVELS`), placed at their real altitudes:

```
00.50 → 0.5 km, 01.00 → 1 km, 01.50 → 1.5 km, 02.50 → 2.5 km,
04.00 → 4 km,   07.00 → 7 km, 10.00 → 10 km,  19.00 → 19 km
```

The client uses `LEVEL_HEIGHTS_M = [500, 1000, 1500, 2500, 4000, 7000, 10000, 19000]` (`features/radar/radar.utils.ts`) for the 3D planes, and passes them to the volume shader as normalized `u_levelFrac` values (piecewise-linear band lookup). We store 8 levels, not 33, to bound disk and RAM.

### Stamps and completeness

- **Levels of one volume are stamped a few seconds apart.** For example, `…230634` carries 14 levels and `…230635` the other 19. Keys are clustered into frames by time proximity (`STAMP_CLUSTER_S = 30`, `group_level_keys`), not by exact stamp. The frame id is the stamp already on disk if any, else the 00.50 stamp, else the most common one.
- **Publication timing.** All 33 levels of a stamp usually land ~33–103 s after the stamp time (NOAA's composite lands at ~45 s). This is publication latency, not radar scan order: higher levels do not systematically arrive later.
- **A frame is built once all 33 levels are listed**, or `COMPLETE_TIMEOUT_S = 240` s after its stamp, after which it is built with whatever exists. Frames are built strictly oldest-first, and building stops at the first frame that is still waiting, so frames are published in time order.
- **Late levels.** Each refresh lists every level for the last `REFRESH_LOOKBACK_S = 30` min (one `list_objects_v2` with `StartAfter` per level, ~0.4 s for all 33). If NOAA published a level after the frame was built, the frame is **rebuilt** (`decide_frame_action` → `rebuild`). Levels that failed to decode are recorded in `level_failed` so they can't cause a rebuild loop.
- **Revisions and immutable caching.** Tile URLs are cached `public, max-age=3600, immutable`. Every build stamps `meta.rev` (ms epoch), and every motion computation stamps `meta.motion_rev`. Both are returned by `/api/radar/timestamps`. The client appends `?v={rev}` to tile URLs and `?v={motion_rev}` to motion URLs, and keys its texture caches by them, so a rebuilt frame always gets fresh URLs. A rebuild also drops the frame's backend tile-cache entries (keyed `(ts, rev, z, x, y)`) and deletes the motion fields prev→frame and frame→next, which are then recomputed.
- **Legacy frames** (built before the composite existed, without `composite.npz`) are never served. They are excluded from `/timestamps` and `composite-raw` returns 404. Within the refresh/seed window they are rebuilt from S3; in DEV_MODE they are rebuilt offline from the raw cache with the levels on disk, and the provenance records how many.

### File naming convention
```
MRMS_MergedReflectivityQC_{XX.XX}_{YYYYMMDD}-{HHmmSS}.grib2.gz
```

### How to list available files

`mrms.list_keys_since(product, since)` lists each date prefix from `since` to now, using `StartAfter` on the first day so only the recent tail of the listing comes back:

```python
prefix = f"CONUS/MergedReflectivityQC_{level}/{date_str}/"
paginator.paginate(Bucket="noaa-mrms-pds", Prefix=prefix,
                   StartAfter=f"{prefix}MRMS_MergedReflectivityQC_{level}_{since:%Y%m%d-%H%M%S}")
```

### Sentinel value handling

MRMS uses large negative values (e.g., -999, -99) as sentinels for missing/no-data. These are masked to NaN after decoding:
```python
data[data < -30.0] = np.nan
```

The -30 dBZ threshold preserves legitimate weak reflectivity values while catching all known sentinel patterns.

### MRMS data gotchas

- **Files are gzipped.** Decompress in memory with `gzip.decompress()` before passing to the decoder.
- **Bucket prefix is uppercase.** Use `CONUS/MergedReflectivityQC_{XX.XX}/` not `conus/`.
- **Day boundary spanning.** Listings walk every UTC date from the window start to now.
- **Data freshness.** All levels of a stamp appear ~33–103 s after the stamp. We publish a frame once it is complete (or after 4 min), so the newest frame is typically 2–3 min old.
- **File size.** A level is 40–650 KB compressed, ~11 MB for all 33. The full CONUS grid is 3500×7000 at 0.01° resolution.
- **Decode memory.** One GRIB2 decode peaks at ~450 MB RSS. Downloads run 8-wide, but decodes are capped at `DECODE_CONCURRENCY = 3`, and each dense level is folded into the composite and dropped inside its slot. A frame build peaks at ~1.5 GB RSS; the previous 8 parallel decodes peaked at ~2.6 GB.
- **Data sparsity.** 95-99% of CONUS grid cells are NaN/sentinel. This is why scipy.sparse is so effective.
- **CORS.** S3 bucket does not serve CORS headers. All data flows through the backend.
- **No credentials.** S3 access uses unsigned requests (`botocore.UNSIGNED`).
- **Scanning direction.** MRMS grids scan left→right, top→bottom (NW corner first). The decoder checks scanning mode flags and flips the array if needed.
- **Sparse zero = NaN.** When converting to CSR, NaN becomes implicit zero. When reading back for rendering, explicit zeros are treated as NaN (no echo). This is valid because dBZ < -30 is already masked.

## Data Pipeline (`pipeline.py`)

The pipeline works on one principle: **fetch every level once, fold it into the composite, keep only the 8 display levels plus the composite as sparse matrices, and derive tiles on demand.**

### Frame build (`_build_frame`)

1. Download all available level keys of the frame concurrently (8 threads; raw bytes are cached in `data/raw/{level}/`).
2. Decode each level (≤ 3 at once) → mask sentinels (< -30 → NaN) → `fmax` into the running composite. Display levels are also converted to sparse CSR.
3. `_fill_from_recent()` carries forward missing **display** levels (3D virtual volume, below).
4. `_carry_forward_composite()` folds carried-forward data for every level NOAA **didn't publish** into the composite (below).
5. Save to `data/tilt_grids/{YYYYMMDD-HHMMSS}/`: 8 level `.npz`, `composite.npz` and `meta.json`, written atomically with `meta.json` last.

Measured per frame (M-series laptop, 3500×7000 grid): ~3.2 s including downloads in a 60-frame seed (the whole seed took ~3.2 min), ~3–4 s rebuilt from the raw cache; peak RSS ~1.5 GB during a build, ~570 MB steady state with 30 frames in memory.

### Seed flow (startup)

1. List all 33 levels for the last `count × 2 min + 10 min` and cluster the keys into frames.
2. Run `_sync_frames` oldest-first: frames already on disk with a composite and no late levels are skipped, so a restart only fetches what's new. Legacy frames are upgraded.
3. Pre-render z=4 composite tiles for the 30 most recent frames (CONUS default viewport: 8 tiles × ~5 ms).
4. Compute motion fields for consecutive frame pairs from the stored composites.

In `DEV_MODE`, `warm_from_disk()` does the same offline from the raw cache (no S3) and never downloads.

### Periodic refresh (every 30 s)

1. **Discover**: list every level for the last 30 min (`StartAfter`; 33 small requests).
2. **Build / rebuild**: build frames that are complete or past the 4-min timeout, and rebuild frames with late levels (see *Stamps and completeness*).
3. **Pre-render** z=4 composite tiles for built frames.
4. **Motion**: compute motion fields for new or invalidated pairs.
5. **Purge**: remove frame grids older than 3 hours, raw GRIB2 older than 1 hour (`RAW_MAX_AGE_H`), and trim to 60 frames.

Seed, warm and refresh are serialized by `_build_lock`, and refresh skips while a seed runs.

### Caching architecture

**ConusTiltCache (`cache.py`):**
- Thread-safe LRU; key: timestamp → `{"grids": 8 sparse CSR, "composite": CSR, "meta"}`
- ~19 MB per frame in RAM (display levels ~13 MB plus composite ~6 MB on a stormy frame); max 30 entries
- `put` replaces the entry when a frame is rebuilt; misses fall back to disk

**Tile caches (`tiles.py`):** `composite_tile_cache` (max 3000 × 64 KB) and `raw_tile_cache` (atlas, max 2000 × 512 KB). Both are keyed `(timestamp, rev, z, x, y)`, so a rebuilt frame can never hit a stale tile, and `drop_timestamp()` frees the old entries. Empty tiles share one zero buffer.

**On-disk (`disk_cache.py`):**
- `data/raw/{level}/`: raw `.grib2.gz` from S3 for all 33 levels (~11 MB per frame, 1 h retention ≈ 330 MB in steady state; ~650 MB for the first hour after a full 60-frame seed, because retention is by file mtime). Used for late-level rebuilds, composite carry-forward and offline DEV rebuilds.
- `data/tilt_grids/{YYYYMMDD-HHMMSS}/`: 8 level `.npz` + `composite.npz` + `meta.json` (~2.8 MB per frame, of which the composite is ~0.9 MB), plus `motion.npz` / `motion.png`.
- 24-hour eviction on startup; rolling eviction (grids 3 h, raw 1 h) every refresh.

### Sparse storage rationale

MRMS data is extremely sparse: 95-99.3% of grid cells are NaN/sentinel after masking. scipy.sparse CSR exploits this:
- Memory: ~19 MB per frame for 8 levels + composite (vs ~880 MB dense)
- Disk: ~2.8 MB per frame (60 frames ≈ 170 MB)
- The LRU holds 30 frames in well under 1 GB.

## Tile Rendering (`tiles.py`)

Tiles are rendered on demand from the sparse grids and served as **raw single-channel uint8** (`application/octet-stream`, gzip via middleware, `Cache-Control: public, max-age=3600, immutable`). They upload straight into an R8 `DataTexture` on web and native. There is no PNG path.

| Endpoint | Payload | Used by |
|---|---|---|
| `/api/radar/composite-raw/{ts}/{z}/{x}/{y}.bin` | 256×256 (64 KB): the 33-level composite | composite (2D) mode |
| `/api/radar/atlas-raw/{ts}/{z}/{x}/{y}.bin` | 256×2048 (512 KB): 8 stacked display-level bands | 3D and volume modes |
| `/api/radar/motion-raw/{ts}.bin` | RGB motion field (`X-Width`/`X-Height`) | all modes |
| `/api/radar/overview-raw/{ts}.bin?factor=4\|8` | low-res full-CONUS composite (`X-Width`/`X-Height`, edges in `X-North/South/West/East`) | composite-mode fallback |

For each tile, `_TileSampler` computes the Mercator-correct nearest-neighbour sampling once (pixel positions span [0, 1] inclusive, so adjacent tiles agree at their seams), then samples each sparse grid. Encoding: `uint8 = round((dBZ + 30) * 2)`, NaN/zero → 0 (no echo); rows are north-first. The GPU reverses this with `dBZ = pixel / 2 - 30`. Atlas bands are ordered bottom-up: rows 0–255 = 00.50 (0.5 km) … rows 1792–2047 = 19.00 (19 km).

Render cost: composite ~5 ms per z4 tile (~1 ms at z5+); atlas ~30 ms per z4 tile. On-demand rendering is fast enough, but z=4 composite tiles (8 per frame) are pre-rendered for new frames because it is nearly free (~40 ms and ~0.5 MB per frame) and removes the cold-start latency of the default viewport. The old PNG atlas endpoint and its z4/z5 PNG pre-render had no callers and were removed.

### Overview (low-resolution full-CONUS composite)

`overview_from_composite()` block-reduces the frame's 3500×7000 composite with **max pooling** (not mean, so cores keep their peak dBZ at low zoom), working directly on the CSR non-zeros (~15 ms). It uses the same uint8 encoding as the tiles and is cached per `(ts, rev, factor)`.

| factor | resolution | raster | raw | gzip (storm stamp 20261208-224842) | 30 frames on GPU |
|---|---|---|---|---|---|
| 8 (mobile) | 0.08° ≈ 6–9 km | 875×438 | 374 KB | 18 KB | ≈ 11.5 MB |
| 4 (desktop) | 0.04° ≈ 3–4.5 km | 1750×875 | 1.5 MB | 56 KB | ≈ 46 MB |

Factor 4 matches z5 tile resolution (~4–5 km/px at CONUS latitudes). Factor 8 keeps mobile within its ~15 MB overview budget and is only ~2× magnified at z5.

## Frontend Texture Management

Mobile WebGL contexts die at ~250–500 MB of GPU memory, so caches are sized per device class (`isMobile`).

### Tile textures

- **Composite mode** fetches `/composite-raw` tiles, one 64 KB R8 texture per tile and frame. The shader samples it once, with no per-band max, and keeps the semi-Lagrangian motion-advected interpolation between frames.
- **3D / volume** fetch `/atlas-raw` (512 KB R8 per tile) only while one of those modes is active. The atlas cache is cleared when switching back to composite.
- Cache keys and URLs include the frame `rev` (`?v=`), and motion keys/URLs include `motion_rev`.

### Tile cache sizing (`tileCacheTarget` in `radar.utils.ts`)

- **Composite:** `min(cap, max(24, visibleTiles × frameCount))`, cap 450 (mobile, ≈ 29 MB) / 900 (desktop, ≈ 58 MB). The whole 30-frame loop fits, so a loop no longer re-fetches every tile on every pass. Before, a 6-frame window meant 226 requests for 40 unique tiles.
- **Atlas (3D/volume):** `min(cap, max(24, visibleTiles × 6))`, cap 80 (mobile) / 150 (desktop).
- **Cross-zoom eviction:** `evictByZ(keepZs)` after every mesh rebuild drops tiles from previous zoom levels from both caches.

### Overview fallback (composite mode)

On every `/timestamps` update the client loads the newest frame's overview first, then the rest of the loop. Overviews are R8 textures, one per frame. They are disposed when their frame leaves the loop or is rebuilt with a new rev, and count toward the texture budget: mobile ≈ 29 MB of tiles + 11.5 MB of overviews.

- A tile mesh whose composite texture for the current frame isn't loaded renders from the overview instead (`u_useOverview`). It samples by converting the fragment's Mercator position to lon/lat, since the overview is a regular lat/lon grid, and keeps the same motion-advected interpolation between frames A and B.
- A full-CONUS background mesh renders the overview everywhere **outside** the visible tile set: it discards inside `u_excludeRect`, the Mercator rect of the tile meshes. So each screen area is drawn by exactly one mesh and nothing is alpha-blended twice.
- When the current frame's overview is loaded, zoom/pan applies the new tile set immediately and drops the stale meshes, instead of waiting up to 3 s for every new tile.

### Motion cache: bounded LRU

`MotionTextureCache` enforces 20 (mobile) / 40 (desktop) entries.

### Volume mode: R8 DataTexture atlas, half-height on mobile

Two `DataTexture`s backed by `Uint8Array`s. `_drawVolAtlas()` copies R8 rows from each tile's atlas texture into the volume atlas. On mobile, `VOLUME_ATLAS_HEIGHT = 1024` (row decimation `yStride = 2`). `_disposeVolumeResources()` frees it when leaving volume mode. The ray-march maps altitude to band through the real level heights (`u_levelFrac`), not uniform spacing.

### Prefetch budget

`PREFETCH_AHEAD` / `PREFETCH_BURST` in `RadarEngine.ts` are 3/5 on mobile and 5/10 on desktop.

## NWS Reflectivity Color Scale

Standard palette for mapping dBZ to RGBA. Alpha is 0 below 5 dBZ (no echo).

```python
NWS_DBZ_COLORS = [
    # (min_dbz, max_dbz, r, g, b)
    (5,   10,  64, 192, 64),    # light green
    (10,  15,  48, 160, 48),
    (15,  20,  0,  144, 0),     # green
    (20,  25,  0,  120, 0),
    (25,  30,  255, 255, 0),    # yellow
    (30,  35,  230, 180, 0),    # gold
    (35,  40,  255, 100, 0),    # orange
    (40,  45,  255, 0,   0),    # red
    (45,  50,  200, 0,   0),    # dark red
    (50,  55,  180, 0,  120),   # magenta
    (55,  60,  150, 0,  200),   # purple
    (60,  65,  255, 255, 255),  # white
    (65,  75,  200, 200, 255),  # light blue-white
]
```

The GLSL shader uses a dBZ-proportional alpha curve shaped by the opacity slider.

## Motion-Compensated Interpolation (`motion.py`)

Between consecutive 2-minute radar frames, a simple crossfade causes storms to ghost/pulse. Motion-compensated interpolation fixes this by sliding storm cells along their displacement vectors.

### Backend: FFT block matching

`compute_motion_field()` in `motion.py`:
1. Take the frame's stored 33-level composite
2. Downsample 8x → ~438×875 for efficiency
3. For each 32×32 block (stride 16), find best match in next frame via `scipy.signal.fftconvolve` within a ±12 pixel search window
4. Record displacement (U east-west, V north-south) in degrees and NCC confidence
5. Median-filter 3×3 to remove outlier vectors
6. Output: ~26×53 motion field arrays

### Motion PNG encoding

`encode_motion_png()` encodes U, V, confidence into an RGB PNG:
- **R** = `clamp(U_deg / 0.5 * 127.5 + 128, 0, 255)` — east-west displacement, ±0.5° range
- **G** = `clamp(V_deg / 0.5 * 127.5 + 128, 0, 255)` — north-south displacement
- **B** = `clamp(confidence * 255, 0, 255)` — NCC match quality

Value 128 in R/G = zero displacement. One global CONUS-wide PNG per frame pair (~2-5 KB).

### Frontend: Semi-Lagrangian advection shader

The GLSL fragment shader's `getMotion()` function:
1. Converts tile UV → geographic lon/lat (via Mercator inverse)
2. Maps lon/lat → motion texture UV using the CONUS grid bounds
3. Samples the motion PNG to get (U, V, confidence)
4. Converts displacement from degrees to tile UV space (with latitude-dependent Mercator correction)

The `sampleInterp()` function performs semi-Lagrangian advection:
- Traces backward from the current position by `α * displacement` to sample frame A
- Traces forward by `(1-α) * displacement` to sample frame B
- Blends via `mix(sA, sB, α)` for the advected result
- Returns `mix(crossfade, advected, confidence)` — confidence-weighted blend

Fallback: if motion data is unavailable, the shader reverts to plain crossfade. The animation never stalls waiting for motion data.

## Gap-Aware Animation

MRMS data has inherent gaps — the ~2-minute cadence is nominal, not guaranteed. Upstream causes include radar scan cycle timing, ingestion latency from the ~180 WSR-88D sites, product generation failures, and individual radar outages.

The `/timestamps` endpoint computes the median inter-frame cadence and annotates each entry with `gap_before_s` and `is_gap` (flagged when the gap exceeds 1.5× the median cadence).

The frontend uses this to:
1. **Weight animation timing** — per-frame weight array proportional to gap duration (capped at 3×), so transitions spanning larger gaps play proportionally slower.
2. **Show gap markers on the scrubber** — amber tick marks at gap positions with tooltip showing gap duration.
3. **Annotate the frame time display** — shows e.g. "14:08 (+4m)" on gap frames.

## Virtual Volumes (Level Carry-Forward)

Because frames now wait for all 33 levels, or 4 minutes, and are rebuilt when late levels appear, carry-forward only applies to levels **NOAA did not publish for a stamp** (rare: e.g. 20261208-223638 had 6/33). Previously most frames were built ~35 s after the stamp from whatever had landed, and never revisited, so many levels were carried forward permanently.

In 3D mode each display level is its own plane, so a missing level would blink in and out while scrubbing. In composite mode a missing level could drop echoes that only that level sees.

### Approach: WDSS-II virtual volumes

Following NOAA's WDSS-II system (Lakshmanan et al. 2002), we build "virtual volumes": each frame inherits the most recent available data for every level it lacks.

Implementation in `pipeline.py`:

1. **`_fill_from_recent()`** — after decoding a frame's native display levels, walks backward through the disk cache to find prior frames that have the missing display levels. Copies the sparse CSR grids forward, applying advection correction when motion data is available.
2. **Advection correction** — when a carried-forward level has an associated motion field, `advect_tilt()` in `motion.py` warps the grid using semi-Lagrangian backward advection so storm features slide to their estimated position at the current timestamp. The motion displacement is scaled linearly by `age_s / frame_interval` (Lagrangian persistence). See details below.
3. **Chain-aware staleness tracking** — if a prior frame's level was itself carried forward or advected, the true origin timestamp is used for the age check, preventing stale data from propagating through long chains.
4. **10-minute staleness cap** (`MAX_CARRY_FORWARD_S = 600`) — levels older than 10 minutes (5x the nominal cadence) are left empty rather than showing badly stale data. Handles radar maintenance outages.
5. **Composite carry-forward:** `_carry_forward_composite()` applies the same rules to the composite. Missing display levels reuse the grids `_fill_from_recent` produced. Other missing levels are decoded from the raw cache of the most recent prior frame where they were native (within 10 min; never downloaded), fmax-merged per source frame, advected once, then folded into the composite. Provenance is stored in `meta.composite_sources`.

The old `backfill_virtual_volumes()` pass was removed. Frames are filled at build time, and mutating a published frame without bumping its rev would leave stale tiles in immutable caches.

### Advection correction (`advect_tilt` in `motion.py`)

When carrying a level forward from a prior frame, the raw grid has storm features at their old positions. `advect_tilt()` warps the grid using the existing motion field to slide features to their estimated current position:

1. **Downsample 4x** — the full 3500x7000 grid is reduced to 875x1750 via block averaging to keep transient memory bounded (~6 MB per array vs ~98 MB at full res). This matters most during the startup seed, when many such arrays are allocated concurrently across 8 worker threads (see CLOUD.md → Memory & Swap).
2. **Upsample motion** — the coarse 26x53 motion field (U, V, confidence) is upsampled to 875x1750 via `scipy.ndimage.zoom`, then scaled by `time_scale = age_s / frame_interval`.
3. **Semi-Lagrangian backward trace** — for each output pixel, trace backward along the scaled motion vector and sample the input via `scipy.ndimage.map_coordinates` (bilinear interpolation).
4. **Confidence blend** — `warped * confidence + raw * (1 - confidence)`. Where motion estimation is unreliable (cell initiation, dissipation), the unwarped data is preserved.
5. **Upsample back** — zoom to 3500x7000 and convert back to scipy.sparse CSR.

Performance: ~500ms per level. Falls back to raw (unwarped) carry-forward if advection fails or no motion data exists.

### Provenance tracking

Each frame's `meta.json` includes `level_keys` (the native levels' S3 keys, so native count = its length), `level_failed`, `total_levels` (33), `composite_sources` (provenance of each non-native level in the composite), `rev`, `motion_rev`, and the display-level `tilt_sources` dict:

```json
{
  "tilt_sources": {
    "00.50": {"origin": "native"},
    "01.00": {"origin": "native"},
    "01.50": {"origin": "advected", "from": "2026-04-15T16:08:41Z", "age_s": 120},
    "02.50": {"origin": "carried_forward", "from": "2026-04-15T16:08:41Z", "age_s": 120},
    "19.00": {"origin": "missing"}
  }
}
```

Provenance types: `native` (decoded from NOAA), `advected` (carried forward with motion correction), `carried_forward` (carried forward without motion data), `missing` (no data within staleness cap).

The `/timestamps` API exposes per frame: `native_levels` / `total_levels` (e.g. 33/33), `composite_levels` (native + carried forward), the display-level `native_tilts` / `total_tilts` (of 8), and `rev` / `motion_rev`.

## Design Decisions

### Why level data instead of the pre-computed composite

One fetch path gives both 2D and 3D. The fmax over all 33 levels reproduces NOAA's composite closely (81% exact, IoU@20 dBZ 0.91), and the stored composite also drives motion estimation. The 8-level shortcut used previously did not (43–50% exact).

### Why raw uint8 tiles with GPU-side rendering

Tiles are raw R8 bytes: a 64 KB composite tile, or a 512 KB 8-band atlas for 3D/volume, both compressed by gzip in transit. A three.js scene with GLSL shaders does the dBZ decode, color ramp, motion advection and volume rendering. URLs are immutable-cached and versioned by frame `rev`.

### Why FFT block matching for motion

Dense optical flow (Farnebäck) is too slow on CONUS-scale grids and requires OpenCV. FFT block matching is fast (~0.5-1s per pair), uses existing scipy/numpy, and produces a low-resolution motion field that's naturally smooth. The confidence output enables graceful fallback to crossfade.

### Deferred tile rebuild to prevent zoom flicker

When zooming, `updateVisibleTiles()` stores the new tile set as `_pendingTiles` instead of rebuilding immediately. Old meshes keep rendering. Once ALL pending tile textures are cached, they swap atomically. A 3-second safety timeout force-applies if some tiles fail. Never use `anyTextured` for the stale purge condition — it causes partial tile visibility.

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
- **8 display levels** (`TILT_LEVELS`), for the `atlas-raw` tiles of older app builds (current 3D/volume tiles come from `volume.bin`, see *3D level tiles*), placed at their real altitudes:

```
00.50 → 0.5 km, 01.00 → 1 km, 01.50 → 1.5 km, 02.50 → 2.5 km,
04.00 → 4 km,   07.00 → 7 km, 10.00 → 10 km,  19.00 → 19 km
```

Their grids are stored on disk per frame and loaded into RAM only when `atlas-raw` is asked for.

### Stamps and completeness

- **Levels of one volume are stamped a few seconds apart.** For example, `…230634` carries 14 levels and `…230635` the other 19. Keys are clustered into frames by time proximity (`STAMP_CLUSTER_S = 30`, `group_level_keys`), not by exact stamp. The frame id is the stamp already on disk if any, else the 00.50 stamp, else the most common one.
- **Publication timing.** All 33 levels of a stamp usually land ~33–103 s after the stamp time (NOAA's composite lands at ~45 s). This is publication latency, not radar scan order: higher levels do not systematically arrive later.
- **A frame is built once all 33 levels are listed**, or `COMPLETE_TIMEOUT_S = 240` s after its stamp, after which it is built with whatever exists. Frames are built strictly oldest-first, and building stops at the first frame that is still waiting, so frames are published in time order.
- **Late levels.** Each refresh lists every level for the last `REFRESH_LOOKBACK_S = 30` min (one `list_objects_v2` with `StartAfter` per level, ~0.4 s for all 33). If NOAA published a level after the frame was built, the frame is **rebuilt** (`decide_frame_action` → `rebuild`). Levels that failed to decode are recorded in `level_failed` so they can't cause a rebuild loop.
- **Revisions and immutable caching.** Tile URLs are cached `public, max-age=3600, immutable`. Every build stamps `meta.rev` (ms epoch), and every motion computation stamps `meta.motion_rev`. Both are returned by `/api/radar/timestamps`, together with a per-product rev (`products: {id: rev}`, see *Products*). The client appends `?v={rev}` to tile URLs and `?v={motion_rev}` to motion URLs, and keys its texture caches by them, so a rebuilt frame always gets fresh URLs. A rebuild also drops the frame's backend tile-cache entries (keyed `(ts, product, rev, z, x, y)`; a rebuild keeps the frame's attached products and only the reflectivity entries are dropped) and deletes the motion fields prev→frame and frame→next, which are then recomputed.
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

The two sentinels differ: **-99** = covered by radar, no echo; **-999** = no radar covers the cell (below the beam, behind terrain, off the network). The frame grids fold both into "no data"; only the 33-level volume (`volume.py`) keeps them apart.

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
5. Save to `data/tilt_grids/{YYYYMMDD-HHMMSS}/`: 8 level `.npz`, `composite.npz`, `volume.bin` (see *Volume and cross-section*) and `meta.json`, written atomically with `meta.json` last.

Measured per frame (M-series laptop, 3500×7000 grid): ~3.2 s including downloads in a 60-frame seed (the whole seed took ~3.2 min), ~3–4 s rebuilt from the raw cache; peak RSS ~1.5 GB during a build, ~570 MB steady state with 30 frames in memory (before products; see *Products → Cost*).

Products are **not** part of the build: they are attached to the published frame afterwards by `sync_products` (see *Products*).

### Seed flow (startup)

1. List all 33 levels for the last `count × 2 min + 10 min` and cluster the keys into frames.
2. Run `_sync_frames` oldest-first: frames already on disk with a composite and no late levels are skipped, so a restart only fetches what's new. Legacy frames are upgraded.
3. Warm the nowcast (`nowcast.start_warm`, own thread), then pre-render the reflectivity overviews (factors 8 and 4) and z=4 composite tiles (CONUS default viewport: 8 tiles × ~5 ms) of the 30 most recent frames, newest first.
4. Compute motion fields for consecutive frame pairs from the stored composites.
5. Attach products to the published frames (`sync_products`, below).

In `DEV_MODE`, `warm_from_disk()` does the same offline from the raw cache (no S3) and never downloads (product sync runs offline too, from `data/raw/{S3 product name}/`).

### Periodic refresh (every 30 s)

1. **Discover**: list every level for the last 30 min (`StartAfter`; 33 small requests).
2. **Build / rebuild**: build frames that are complete or past the 4-min timeout, and rebuild frames with late levels (see *Stamps and completeness*).
3. **Warm / pre-render**: warm the nowcast in its own thread, pre-render overviews and z=4 composite tiles for built and rebuilt frames. The frames are already published by then.
4. **Motion**: compute motion fields for new or invalidated pairs.
5. **Products**: start `sync_products` in a background thread unless one is already running (`start_product_sync`).
6. **Purge**: remove frame grids older than 3 hours, raw GRIB2 older than 1 hour (`RAW_MAX_AGE_H`), and trim to 60 frames.

Seed, warm and refresh are serialized by `_build_lock`, and refresh skips while a seed runs.

### Caching architecture

**ConusTiltCache (`cache.py`):**
- Thread-safe LRU; key: timestamp → `{"grids": 8 sparse CSR | None, "composite": CSR, "meta", "products": {id: CSR}, "product_revs": {id: rev}}`
- RAM per frame scales with the echo (CSR = 8 bytes per non-zero cell). Measured on an active day (2026-12-14, composite nnz ~3.4 M): **~145 MB per frame**: display levels ~86 MB, composite ~26 MB, products ~33–45 MB (QPE 12, VIL 11, echo tops 7, rotation 0.8, MESH ~0; before `preciptype`, see *Products: Cost*). A quiet frame is ~19 MB.
- Bounded by bytes (`TILT_CACHE_MB`, default 3072) and entries (`TILT_CACHE_SIZE`, default 30). The display levels are only read by the `atlas-raw` tiles of older app builds, so they are **lazy**: a freshly built frame is cached without them, a miss loads the composite and products only, and the atlas endpoint asks for `get(ts, with_grids=True)`. Over the byte budget, the display grids of the least recently used entries are dropped first, then whole entries; the entry being served is never evicted. So the 2D data of the animation window stays in memory (all 30 frames at the default budget, even at the ~87 MB per 2D frame of 2026-12-24).
- `put` replaces the entry when a frame is rebuilt (a rebuilt frame keeps its products); `set_product` attaches or replaces one product; misses fall back to disk

**Tile caches (`tiles.py`):** `composite_tile_cache` (`COMPOSITE_TILE_CACHE_MB`, default 192 MB of 64 KB tiles; holds the 2D tiles of every product), `raw_tile_cache` (level tiles of 0–1.25 MB and atlas tiles of 512 KB, `TILE_CACHE_MB`, default 256 MB) and `overview_cache` (`OVERVIEW_CACHE_MB`, default 96; gzipped rasters with their `X-*` headers). Byte-bounded LRUs (the `*_SIZE` variables add an optional entry cap). The 2D cache is keyed `(timestamp, product, rev, z, x, y)`, where `rev` is the product's own rev (the frame rev for reflectivity), so a rebuilt or refetched product can never hit a stale tile. `drop(ts, product)` frees one product's entries of a frame, `drop_timestamp()` all of them. Empty tiles share one zero buffer (charged only a per-entry overhead). The tile and overview endpoints look their entry up first with the current revs from the timestamps list, so a cached tile or overview is served without loading its frame.

**On-disk (`disk_cache.py`):**
- `data/raw/{level}/`: raw `.grib2.gz` from S3 for all 33 levels (~11 MB per frame on a quiet day, ~45 MB on an active one (2026-12-14); 1 h retention ≈ 30 frames: 330 MB – 1.4 GB in steady state, about twice that for the first hour after a full 60-frame seed, because retention is by file mtime). Used for late-level rebuilds, composite carry-forward and offline DEV rebuilds.
- `data/raw/{S3 product name}/` (e.g. `MESH_00.50/`, `RotationTrack60min_00.50/`): raw `.grib2.gz` of each MRMS product, ~2.3 MB per frame for all five on a quiet day, ~4.5 MB on an active one, same 1 h retention.
- `data/tilt_grids/{YYYYMMDD-HHMMSS}/`: 8 level `.npz` + `composite.npz` + `meta.json` (~2.8 MB per frame on a quiet day, of which the composite is ~0.9 MB), plus `motion.npz` / `motion.png`, plus `products/{id}.npz` (+2.0 MB per frame for all five products). On an active day (2026-12-14) a frame is ~18 MB in all (products 4.2 MB): 60 frames ≈ 1.1 GB.
- 24-hour eviction on startup; rolling eviction (grids 3 h, raw 1 h) every refresh.

### Sparse storage rationale

MRMS data is extremely sparse: 95-99.3% of grid cells are NaN/sentinel after masking. scipy.sparse CSR exploits this:
- Memory: ~19 MB per frame for 8 levels + composite on a quiet frame, ~110 MB on an active day (2026-12-14), plus ~33–45 MB for the products (vs ~880 MB dense)
- Disk: reflectivity ~2.8 MB per frame on a quiet frame, ~18 MB per frame including products on an active day (2026-12-14: 60 frames = 1.1 GB)
- 30 full frames would be ~4.4 GB on an active day, which is why the frame cache is byte-bounded (`TILT_CACHE_MB`) and keeps only the 2D data of older frames.

## Products (`products.py`, `pipeline.sync_products`)

Besides reflectivity, six MRMS products are served as 2D layers. They are 2D only: there is no 3D/volume representation.

| id | label | S3 product | align | native units (codec) | display | interpolation |
|---|---|---|---|---|---|---|
| `reflectivity` | Reflectivity | (the 33-level composite) | n/a | dBZ (historical) | dBZ | advect |
| `mesh` | Hail (MESH) | `CONUS/MESH_00.50` | exact | mm, 0–76.2 (scale 0.3) | in | advect |
| `vil` | VIL | `CONUS/VIL_00.50` | exact | kg/m², 0–76.2 (scale 0.3) | kg/m² | advect |
| `echotop18` | Echo tops | `CONUS/EchoTop_18_00.50` | exact | km, 0–25.4 (scale 0.1) | kft | advect |
| `rotation60` | Rotation (60 min) | `CONUS/RotationTrack60min_00.50` | nearest | 0.001 s⁻¹, 0.5–64 (scale 0.25) | 0.001 s⁻¹ | none |
| `qpe1h` | Rain (1 h) | `CONUS/RadarOnly_QPE_01H_00.00` | nearest | mm, 0–127 (scale 0.5) | in | none |
| `preciptype` | Rain / snow | `CONUS/PrecipFlag_00.00` | nearest | code (byte = code, *Categorical products*) | name | none |

Rotation is the 60-minute track of max 0–2 km AGL azimuthal shear, an MRMS proxy for rotation; it is not velocity.

### Registry

`backend/products.py` is the **single source of truth**: id, label, S3 product, alignment, native/display units and scale, readout decimals, `Codec`, interpolation mode, color-ramp stops (in native units) and legend ticks. `GET /api/radar/products` serves it (`public_registry()`, minus the internal S3, alignment and no-data fields) and the client builds everything from it: no ramp or codec is duplicated in the app, except the historical reflectivity path (`colors.ts`, kept bit-identical).

- **Codec**: `byte 0` = no data, `byte 1..255` → `value = offset + (byte − 1) × scale`; encode is `clip(round((v − offset) / scale) + 1, 1, 255)`. Zero/NaN encode to 0. Reflectivity keeps its original encoder (`encode_dbz`, same bytes as before products existed), which the same formula decodes with offset −29.5 / scale 0.5. Every codec is monotonic, so max-pooled overviews of encoded bytes equal the encoding of the max value (categorical products are not max-pooled, see below).
- **Ramps**: stops come from the AWIPS II colormaps (Unidata `awips2` mirror, `colormaps/mrms/*.cmap`, branch `unidata_23.4.3`) converted from the style rules' display-unit ranges back to native units; each product's `ramp_source` names its file. 256-entry maps are subsampled to band endpoints plus a few interior points. Colors interpolate linearly between stops, below the first stop is transparent, above the last clamps; band breaks are stop pairs a fraction of a unit apart.

### Categorical products

`preciptype` holds codes, not a quantity. A product with `categories` (codes, label, color; public in the registry, `null` for the others) is categorical: `ramp` and `legend` are empty, colors, legend swatches and readout names come from the categories.

| category | codes (`PrecipFlag`) |
|---|---|
| Rain | 1 warm stratiform, 10 cool stratiform, 91 tropical / stratiform |
| Convective rain | 6 convective, 96 tropical / convective |
| Snow | 3 |
| Rain and hail | 7 rain mixed with hail |

`-3` (no coverage) and `0` (no precipitation) are both stored as nothing and read "None". NOAA derives the type from the radar and model temperatures; it has no class for sleet or freezing rain. The codec (offset 1, scale 1) makes byte = code. The grid is kept as uint8 codes, not floats.

Codes must never be averaged or max-pooled into other codes (halfway between rain 1 and convective 6 is not snow 3):

- **Tiles** sample the nearest grid cell, as for every product, so they only hold codes of the file.
- **Overview** (`overview_from_codes`): a pixel is wet if any of its cells is, like the max-pooled overviews, so small showers stay visible. Its category is the **prevailing one among its wet cells**, and its byte the most common code of that category in the block. The maximum would have been an existing code too, but it favors whichever type has the higher number (one tropical cell, 96, would turn a block of snow, 3, into rain). Codes vote by category because rain has three of them and would otherwise lose to snow while covering more cells. A tie goes to the later category in the registry's order (rain, convective rain, snow, rain and hail). The cost of the majority rule: a hail core smaller than half its block shows as rain until the tiles load.
- **Client**: nearest texture filtering for tiles and overviews (`dataFilter` in `RadarScene.ts`), and `interpolate: "none"`.

The colors are our own: green rain, orange convective rain, blue snow, magenta rain and hail. They were picked by the smallest OKLab distance between any two and to dark and light map tones at 80 % opacity, for normal, protan, deutan and tritan vision (Machado); the green is dark because a lighter one comes too close to the blue and the orange for color-blind users.

### Stamp alignment

Products are published as their own S3 files, not with the reflectivity volume, so each product's key is matched to a reflectivity frame stamp (`match_key`):

- `exact` (MESH, VIL, echo tops carry the volume stamp): within ±15 s.
- `nearest` (rotation, QPE, precipitation type are on their own even-minute cadence): the nearest key within ±60 s.

The closest key wins (ties go to the earlier key); none in range means the product is not available for that frame yet. Each listing reaches back 2 min further than the lookback window so edge frames still find their key.

### Grids, sentinels, pooling

All products end up as sparse CSR matrices on the reflectivity grid (0.01°, 3500×7000), **sparse zero = no data**. Products use `-3` (no coverage) and `-1` (no data) sentinels, so the reflectivity mask (`< -30`) is not used: each product has its own rule (`mask_nodata`: `<= -0.5` for MESH, `< 0` for VIL and echo tops and QPE, `< 0.5` for rotation, `<= 0` for precipitation type) that sets those cells to 0. A real zero (no hail, no rain) is therefore stored as nothing and reads as "None".

`RotationTrack60min` is published on a **0.005°** grid (7000×14000). It shares the outer edge (N 55.0 / W −130.0) with the 0.01° grid, so `pool_to_grid` takes the **2×2 max-pool** (fine rows/cols 2i, 2i+1 → coarse i; worst rotation in the cell) after masking. Any other mismatched grid is rejected (`same_grid`) and the product is not attached.

### Sync flow and concurrency

`sync_products(lookback_s, offline, blocking, timestamps)` runs after frames are published, never inside `_build_lock`, so products never delay a frame:

1. List each product's keys since the lookback (6 listings, concurrent; offline: the raw product cache).
2. For each published frame (newest first) and product, `match_key` picks a candidate and `decide_product_action(state, candidate, age_s)` returns `fetch` (new key, or a different key than the attached one), `skip`, `wait` (no key yet, frame younger than `COMPLETE_TIMEOUT_S`) or `fail`.
3. Fetch jobs run on 6 workers (`PRODUCT_WORKERS`). A decode takes one slot of the shared decode semaphore (`DECODE_CONCURRENCY = 3`); the 0.005° rotation decode takes **all** slots (`_all_decode_slots`, serialised by its own lock so two exclusive decoders cannot deadlock) because its dense decode peaks at ~1.5 GB, and releases them after pooling.
4. `_attach_product` writes `products/{id}.npz` atomically, then `meta.json`, bumps only **that product's rev** (`max(now_ms, previous + 1)`), updates the frame in the LRU (`set_product`) and drops only that product's tile and overview entries. Frame rev, other products and reflectivity tiles are untouched.

`sync_products` is called by the seed/warm paths (blocking) and by every refresh (`start_product_sync`, background thread, skipped if a sync is already running).

### Failure handling

- No key in range after the frame is `COMPLETE_TIMEOUT_S` (240 s) old: recorded as given up (`key: null`) so the frame is not retried forever. The client then sees no entry for that product on that frame.
- A key that fails to download or decode: retried each sync until the frame is `COMPLETE_TIMEOUT_S` old, then added to `failed` (never retried); an existing good attachment is kept.
- `fetch_raw` retries an **empty S3 body** (NOAA still writing the object) a few times, never caches it, and then reports the key as not found, so it is treated as "not available yet".
- A later, closer key for an attached product triggers a refetch (rev bump) instead of a skip.

### Storage

- `data/tilt_grids/{ts}/products/{id}.npz`: the product CSR in native units (float; uint8 codes for a categorical product), one per attached product; removed with the frame.
- `meta.json` → `products`: `{id: {"key": s3_key | null, "rev": ms_epoch, "failed": [s3_keys]}}`. `key: null` means never appeared (given up); `failed` lists keys that did not decode. A rebuild of the frame keeps this field.
- Raw files: `data/raw/{S3 product name}/` (see *On-disk*).

### Cost

Measured on a local 10-frame seed (2026-12-09, active weather):

- ~2.5 s of work per frame for all five products.
- Peak RSS 1.74 GB while building frames, **2.22 GB while attaching products**: the rotation decode is the peak (~1.5 GB for the decoder alone, while holding every decode slot).
- RAM ~22 MB per cached frame for the products (VIL 8.7, QPE 8.6, echo tops 4.6, rotation 0.5, MESH ~0).
- Disk: +2.0 MB per frame for `products/*.npz`, ~2.3 MB per frame of raw product files.

These figures are for the five products without `preciptype`, which adds (M-series laptop, files of 2026-01-08, 05-20 and 12-26, 0.7–1.0 M wet cells): ~0.15 s decode and ~0.03 s to write, 3.4–5.2 MB RAM, 0.17–0.25 MB `.npz`, 0.16–0.26 MB raw file (shared with the nowcast, which fetches the same one). Its overviews take 21–29 ms (factor 4) and 9–13 ms (factor 8) with gzip, 15–28 KB and 5–10 KB. It takes one decode slot like the other 0.01° products and doesn't raise the peak.

## Tile Rendering (`tiles.py`)

Tiles are rendered on demand from the sparse grids and served as **raw single-channel uint8** (`application/octet-stream`, gzip level 6 via middleware, `Cache-Control: public, max-age=3600, immutable`). They upload straight into an R8 `DataTexture` on web and native. There is no PNG path.

| Endpoint | Payload | Used by |
|---|---|---|
| `/api/radar/composite-raw/{ts}/{z}/{x}/{y}.bin` | 256×256 (64 KB): the 33-level composite | composite (2D) mode |
| `/api/radar/levels-raw/{ts}/{z}/{x}/{y}.bin?v={rev}` | k×256×256 (k ≤ 20, `X-Bands`; empty without echo): stacked level bands, see *3D level tiles* | 3D and volume modes |
| `/api/radar/atlas-raw/{ts}/{z}/{x}/{y}.bin` | 256×2048 (512 KB): 8 stacked display-level bands | 3D and volume modes of older app builds only |
| `/api/radar/product-raw/{product}/{ts}/{z}/{x}/{y}.bin?v={rev}` | 256×256 (64 KB): any registry product, encoded with its codec (`product=reflectivity` equals `composite-raw`) | composite (2D) mode, non-reflectivity products |
| `/api/radar/motion-raw/{ts}.bin` | RGB motion field (`X-Width`/`X-Height`) | all modes |
| `/api/radar/overview-raw/{ts}.bin?factor=4\|8&product=` | low-res full-CONUS raster of a product (default `reflectivity` = the composite; `X-Width`/`X-Height`, edges in `X-North/South/West/East`) | composite-mode fallback |
| `/api/radar/cross-section/{ts}.bin?lat1=&lon1=&lat2=&lon2=` | levels × distance, all 33 levels (see *Volume and cross-section*) | radar screen's vertical slice (`X-Facts`: what it shows) |
| `/api/radar/slices/suggest?timestamp=&west=&south=&east=&north=[&lat=&lon=]` | JSON: up to 3 lines worth a slice in a map view | slice |
| `/api/radar/terrain?lat1=&lon1=&lat2=&lon2=` | JSON: ground height along the same line | slice |
| `/api/radar/freezing-level?lat1=&lon1=&lat2=&lon2=` | JSON: 0 °C height along the same line | slice |
| `/api/radar/coverage?lat=&lon=` | JSON: the layer above a point no radar sees | pin card (the nowcast carries the same object) |
| `/api/radar/products` | product registry: codec, units, ramp stops, legend ticks, categories | client LUTs, legend, readout |

`product-raw` and `overview-raw` return 404 for an unknown product or a frame without it. `/api/radar/timestamps` lists, per frame, the attached products as `products: {id: rev}`; the client appends `?v={rev}` with that product's rev (the frame rev for reflectivity). A missing id means the product is not available for that frame.

For each tile, `_TileSampler` computes the Mercator-correct nearest-neighbour sampling once (pixel positions span [0, 1] inclusive, so adjacent tiles agree at their seams), then samples each sparse grid. Reflectivity encoding: `uint8 = round((dBZ + 30) * 2)`, NaN/zero → 0 (no echo); rows are north-first. The GPU reverses this with `dBZ = pixel / 2 - 30`. Other products use their registry codec (see *Products*), rendered by the same sampler (`render_product_raw`). Atlas bands are ordered bottom-up: rows 0–255 = 00.50 (0.5 km) … rows 1792–2047 = 19.00 (19 km).

Render cost: composite ~5 ms per z4 tile (~1 ms at z5+); atlas ~30 ms per z4 tile. On-demand rendering is fast enough, but z=4 composite tiles (8 per frame) are pre-rendered for new frames because it is nearly free (~40 ms and ~0.5 MB per frame) and removes the cold-start latency of the default viewport. The old PNG atlas endpoint and its z4/z5 PNG pre-render had no callers and were removed.

### Overview (low-resolution full-CONUS composite)

`overview_from_composite()` block-reduces the frame's 3500×7000 composite with **max pooling** (not mean, so cores keep their peak dBZ at low zoom), working directly on the CSR non-zeros (~20 ms at 4 M cells). A categorical product takes the prevailing category instead (*Categorical products*). It uses the same uint8 encoding as the tiles (the product's codec for `?product=`) and is cached per `(ts, product, rev, factor)`.

The client requests the whole loop's overviews (~29) at once on open, so the reflectivity ones are pre-rendered (both factors, ~10 MB for 30 frames; other products on demand). They are stored gzipped (level 6) and sent as is with `Content-Encoding: gzip`, or decompressed for a client that doesn't accept gzip. Concurrent identical misses render once (`overview_lock`).

| factor | resolution | raster | raw | gzip (storm stamp 20261208-224842) | 30 frames on GPU |
|---|---|---|---|---|---|
| 8 (mobile) | 0.08° ≈ 6–9 km | 875×438 | 374 KB | 18 KB (~78 KB on 2026-12-24) | ≈ 11.5 MB |
| 4 (desktop) | 0.04° ≈ 3–4.5 km | 1750×875 | 1.5 MB | 56 KB (~264 KB) | ≈ 46 MB |

Factor 4 matches z5 tile resolution (~4–5 km/px at CONUS latitudes). Factor 8 keeps mobile within its ~15 MB overview budget and is only ~2× magnified at z5.

### 3D level tiles

`levels-raw` carries 20 levels (`LEVELS_3D` in `tiles.py`, km MSL; the client has the same list): **0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10, 11, 13, 15, 18**. They are read from the frame's `volume.bin` (not the sparse grids) and sampled like the atlas tiles (same `_TileSampler`: nearest cell, inclusive edges). The body is k×256×256 bytes, lowest band first, each north-first; **trimmed**: k = the highest band with any echo (byte ≥ 2) + 1, so empty bands above the storm cost nothing, those below k are always present, and a tile without echo (or off the grid) has an empty body. No coverage is written as 0. A level NOAA didn't publish for the frame is filled from the nearest one in height (ties: the lower). `X-Bands` = k. 404 for an unlisted frame or one without a volume. Why 20: see *3D tiles on the client*. `atlas-raw` remains only for app builds that predate this endpoint.

Cost (storm complex of 2026-12-08, M-series laptop): 20–50 ms per tile from z3 to z8, up to ~210 KB gzipped (z7).

## Volume and cross-section (`volume.py`)

`volume.bin` holds every level NOAA published for a frame at full resolution, for the newest `VOLUME_KEEP_FRAMES` = 32 frames (the 30 served plus those just rolled off; `purge_stale_data` deletes the rest, and a long seed doesn't write them).

- **Bytes:** 0 = no echo, 1 = no coverage, 2–255 = `round((dBZ + 30) * 2)` (the tiles' encoding).
- **Layout:** each level is cut into 100×100-cell chunks, zlib-compressed one by one; a chunk of one repeated byte is only an index entry. Chunks are ordered row, column, level, so a column of levels is contiguous.
- **Build:** each level is encoded inside its decode slot, before its sentinels are masked. A failure is logged and the frame is published without a volume (`has_volume: false` in `/timestamps`). Levels NOAA didn't publish are left out, not carried forward.
- **Cost** (2026-12-08, 11 MB raw frame, M3 Pro): 9.4 MB per frame, build 2.2 → 2.6 s, peak RSS unchanged. Size follows the raw files.

`GET /api/radar/cross-section/{ts}.bin?lat1=&lon1=&lat2=&lon2=&v={rev}` samples the nearest cell along the line, every 0.5 km or less. The line is straight **on the map** (a rhumb line, at most ~2 km from the great circle at the 300 km limit), so it samples what is drawn. Raw uint8, lowest level first; `X-Width` columns over `X-Length-Km`, `X-Height` rows at `X-Heights-M` (metres MSL, comma separated: use it, a frame can have fewer than 33). Equal points return one column. 400 over 300 km; 404 for an unlisted frame or one without a volume. A 300 km slice is ~1.5 KB gzipped and takes 5–9 ms.

**Terrain** (`terrain.py`). `GET /api/radar/terrain?lat1=&lon1=&lat2=&lon2=` returns `heights_m`, the ground height above sea level at the same points as the slice's columns (one request per line: it doesn't change with the frame). `backend/terrain_conus.png` (4.4 MB, ~25 MB in RAM once used) holds the mean height of each 0.01° cell in 20 m steps, so peaks and valleys narrower than ~1 km are smoothed. Built once by `scripts/build_terrain.py` from the zoom-8 [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS. Alignment check against MRMS: of the cells more than 300 m underground at 1–3 km, at most 0.06 % are marked as covered by radar; with the terrain shifted by 0.15° it is 1–10 % at 2–3 km. Attribution (to be shown in the app's help with the slice): 3DEP, SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 courtesy of NOAA; contains information licensed under the Open Government Licence – Canada; INEGI, Continental relief, 2016.

**Freezing level** (`freezing.py`). `GET /api/radar/freezing-level`, same line parameters, returns `valid` and `heights_m` (metres MSL, null = unknown) at the slice's columns, from MRMS `Model_0degC_Height_00.50`: hourly, published ~85 min after its valid time (~390 KB). Every 5th cell is kept (~2 MB). It is looked for every 10 min, after a frame and on use, in the background; older than 6 h counts as none (503; the slice is then drawn without it). It can lie below the ground.

**What radar can't see** (`coverage.py`). `GET /api/radar/coverage?lat=&lon=` gives `ground_m`, `lowest_m` (lowest level a radar covers in the newest frame with a volume), `gap_m` between them, `freezing_m` and `may_miss_precip`; the nowcast has the same object as `coverage` (null when unknown). On a winter frame the median gap over land is ~740 m (2,400 ft), ~1,260 m west of 105° W; 2 % of land has no coverage at all. So a gap alone is no reason to doubt a dry forecast. `may_miss_precip` is true when nothing covers the point, when the gap is ≥ 2 km, or when it is ≥ 600 m and the lowest covered level is above the freezing level: radar then sees only snow-cloud air, and shallow snow can stay under it. Thresholds are judgement, not verified against observations. App: the pin card names the gap from 600 m where reflectivity or rain / snow has nothing; the nowcast line says "Radar blind in lowest 3,100 ft, no echo above" when it is dry and `may_miss_precip`. The nowcast's numbers are unchanged.

### Slice facts (`ai/facts_slice.py`, header `X-Facts`)

Each slice carries compact ASCII JSON measured from its own bytes, the terrain and the newest loaded freezing level; no model is involved. If it can't be computed it is logged and the header is left out. SI units; heights are MSL unless `_agl_`; null = unknown or none.

| Field | Meaning |
|---|---|
| `max_dbz`, `max_height_m`, `max_agl_m`, `max_dist_km` | strongest echo, its height and its distance from point 1; ties: the lowest, then the nearest |
| `top18_m`, `top30_m`, `top50_m` | highest level at the threshold, followed up in its column from the lowest one with at most one level missing in a row |
| `echo_fraction` | share of all columns with ≥ **5 dBZ** at any level |
| `beam_min/median/max_agl_m` | lowest covered level above the ground, over the columns with any coverage; 0 where the level just under the ground is covered too |
| `blind_fraction` | share of columns no radar covers at any level |
| `freezing_m` | median freezing level along the line |

Cells below the ground count as not covered. Echo above 15 km that nowhere reaches 10 dBZ and isn't connected to anything lower is dropped as speckle. Flags are true, false, or null when the deciding cells aren't covered or the line is too short. All thresholds are provisional (no convective season checked yet):

| Flag | Rule |
|---|---|
| `overhang` | ≥ 40 dBZ with everything ≥ 1.5 km below it under 20 dBZ, seen without a gap, over 3 km in a row. Null when ≥ 1.5 km below it is unseen |
| `bright_band` | in ≥ 60 % of some 10 km: a maximum ≥ 20 dBZ within 750 m of the freezing level, ≥ 4 dB above the echo 0.5–1 km over and under it; not in columns with ≥ 35 dBZ more than 1 km above the freezing level (convective). Null without a freezing level |
| `aloft_only` | ≥ 80 % of the columns with ≥ 20 dBZ (at least 2 km) have < 5 dBZ at the lowest covered level, that level being within 1 km of the ground. Null when it is higher |
| `terrain_return_suspect` | **the strongest echo on this line looks like a terrain return or clutter**: the connected echo within 20 dB of it is ≤ 2 levels thick and ≤ 5 km wide, touches "no coverage" or lies within 500 m of the highest ground 5 km around, and has no comparable echo that is deeper or widespread beside it. The maximum is still reported |

Checked on 2026-12-26 00:18Z: true for the Mt. Baker and Cheyenne returns, false for the Washington coast shower; of 1,500 lines through separate echo patches 8 were flagged, all but Mt. Baker with ≤ 24 dBZ. **Not caught:** a return inside real precipitation (a ridge near Idaho Falls, 42 dBZ in 20 dBZ snow, the same spot for 2 h).

### Suggested slices (`ai/candidates.py`)

`GET /api/radar/slices/suggest` returns at most 3 lines for a map view, best first, possibly none. `lat`/`lon` = the user's place or pin, used only inside the box. A box over 400 km is searched around the place, else its centre. 400 for a bad box, 404 for an unlisted frame or one without a volume. `Cache-Control` 10 min.

| `kind` | Line |
|---|---|
| `core`, `across` | through the strongest storm / other storms: connected composite ≥ 35 dBZ (also ≥ 50), at least 4 cells, ranked by the 4th strongest cell. Along the motion (else across the long axis, else W–E); 45°, 90° and 135° to it are tried too and win only by a clear margin |
| `band` | the short way across an area ≥ 100 km² at ≥ 20 dBZ (15 where PrecipFlag says snow), at most a quarter of it ≥ 35 dBZ |
| `place_terrain` | through the place, 100 km, across the slopes within 50 km; offered with or without echo where the ground varies by ≥ 500 m along it |
| `place_flow` | through the place along the motion, when ≥ 10 % of it has echo |

- **Clutter:** a storm needs ≥ 35 dBZ over an unbroken 1,000 m at its peak, a band ≥ 10 dBZ over 500 m. In 2 h of frames 7 spots kept ≥ 35 dBZ in place (hilltops, Mt. Baker, Cheyenne); this rejects them in 159 of 162 cases, also inside real snow. It also drops shallow showers. A line whose slice says `terrain_return_suspect` is not offered; a terrain line then reports no echo.
- **Lines** are 30–150 km (echo + 15 km each side), cut to the view if at least 30 km fit, both ends on the grid, west to east. Bearings are rounded to 15° and ids are the kind (`across-2` for a second one), so both are steady from frame to frame.
- **Score:** strength 0.30 (35–65 dBZ), depth 0.20 (18 dBZ top 3–15 km above ground), overhang or bright band 0.20, within 50 km of the place 0.15, share of the echo seen to within 1 km of the ground 0.15; −0.15 under 10 % echo. Dropped: near-duplicates (middles within 20 km, bearings within 20°), a second line through a storm within 15 km of a chosen one (place lines: a third). One of the three is kept for a place line.
- **Cost:** cells come from the composite in memory, lines from chunks of `volume.bin`, each decompressed once: 2–60 ms on an M-series Mac (120 ms for a synthetic view full of storms), plus ~80 ms once for the terrain; not measured on the VM. One computation at a time, 300 ms deadline (then the best so far), results cached per frame rev, view and place (0.01°). Motion is the nowcast's model if one is built; this never builds one.

App side: apps/mobile/CLAUDE.md (Vertical slice). Other uses of the volume: `docs/PLAN-cross-section.md`.

## Frontend Texture Management

Mobile WebGL contexts die at ~250–500 MB of GPU memory, so caches are sized per device class (`isMobile`).

### Tile textures

- **Composite mode** fetches `/composite-raw` tiles, one 64 KB R8 texture per tile and frame. The shader samples it once, with no per-band max, and keeps the semi-Lagrangian motion-advected interpolation between frames.
- **Other products** (`product-raw`) use the same 64 KB R8 tiles and the same composite cache, keyed by product: the cache key includes the product and its rev, and switching product drops the previous product's tiles and overviews (same texture budget). A frame without the product loads nothing (no 404s).
- **3D / volume** fetch `/levels-raw` (up to 1.25 MB R8 per tile) only while one of those modes is active. A tile taller than `maxTextureSize` (over 16 bands at 4096, e.g. the iOS simulator) is uploaded in two columns (`atlasLayout`, `sampleBand`). The atlas cache is cleared when switching back to composite.
- Cache keys and URLs include the frame `rev` (`?v=`) (the product's rev for other products), and motion keys/URLs include `motion_rev`.

### Product rendering

- **Registry and selection**: `radarProduct.store.ts` loads `/api/radar/products` once (session only) and persists only the selected product id (`weather.radar.product`); an id the server no longer offers falls back to reflectivity. `radarProducts.utils.ts` holds the pure helpers (codec decode, ramp colors, legend rows, readout formatting).
- **LUT path**: reflectivity keeps its original `colorize()` shader path. Any other product is colored by `u_productMode`: `buildProductLut` makes a 256×1 RGBA table (entry b = ramp color at the codec value of byte b, or its category's color; byte 0 transparent) uploaded as a nearest-filtered texture, and the composite shader looks up the nearest byte, so hard ramp steps stay hard. Alpha = LUT alpha × the opacity slider.
- **Interpolation**: products with `interpolate: "advect"` (MESH, VIL, echo tops) use the same motion-advected blend between frames as reflectivity; `"none"` (rotation, QPE, precipitation type) shows frame A only, with no advection or blend.
- **2D only**: picking a product while in 3D/volume switches to composite; switching to 3D/volume resets the product to reflectivity. The echo filter presets (Layers panel) apply to reflectivity only; the legend lists the registry's ticks (or a labeled swatch per category) for other products and keeps the NWS dBZ bands for reflectivity.

### Tap readout

A tap drops a pin and a 350 ms long-press followed by a drag moves it (`RadarGestureController.ts`, fed by one RNGH manual gesture in `useRadarGestures.ts`; on the radar screen a single tap waits 350 ms for a double tap); on web a hover bar follows the pointer. On the radar screen the pin card adds Center and Clear actions. The card shows the value, lat/lon and distance/bearing from the selected location. `RadarCamera.project()` maps lng/lat back to screen for the pin marker.

The value is sampled from bytes already on the client, with no extra request and no GPU readback (`RadarScene.sampleAt`): the loaded composite tile of the active product for the frame being shown, at the current tile zoom (nearest pixel); else, in composite mode only, the overview. The byte is decoded with the product's codec and shown in its display units (`formatProductValue`): "42.5 dBZ", "1.25 in", or the category's name ("Snow"); byte 0 reads "No echo" (reflectivity) or "None"; an em dash means nothing is loaded or the frame lacks the product. In 3D / volume, where no composite tile is loaded, it is the strongest of the 20 levels of the 3D tile there (`TileTextureCache.sampleAt`): the same quantity, though an echo peaking between two of those levels can read lower than in 2D.

### Tile cache sizing (`tileCacheTarget` in `radar.utils.ts`)

- **Composite:** `min(cap, max(24, visibleTiles × frameCount))`, cap 450 (mobile, ≈ 29 MB) / 900 (desktop, ≈ 58 MB). The whole 30-frame loop fits, so a loop no longer re-fetches every tile on every pass. Before, a 6-frame window meant 226 requests for 40 unique tiles.
- **Atlas (3D/volume):** `min(cap, max(24, visibleTiles × 6))`, cap 80 (mobile) / 150 (desktop).
- **Cross-zoom eviction:** `evictByZ(keepZs)` after every mesh rebuild drops tiles from previous zoom levels from both caches (and aborts their fetches).
- **Visible tiles are bounded** (`tileSelection.ts`): a tile must intersect the visible ground quadrilateral (`RadarCamera.footprint`), and there are at most `MAX_VISIBLE_RADAR_TILES` (mobile: composite 32, 3D 20, volume 16; desktop 96 / 48 / 24). 2D keeps those nearest to the ground under the lower middle of the screen. **3D, Volume and the basemap take coarser tiles with distance** (`lodTiles`): the camera's zoom up to the screen center's distance, one level less per doubling beyond it. That covers the whole view at pitch 70 with 15–20 tiles, where one zoom needed 142–218 and the cap dropped the farthest 14 % of the ground. Where a set doesn't fit the cap the distance gets coarser faster (`LOD_FALLOFFS`); near tiles stay sharp. Tiles outside the radar area are not requested. The old lng/lat bounding box held up to ~700 z7/z8 tiles at pitch 70 on a phone (×8 meshes and a 512 KB atlas texture each per frame): the iOS out-of-memory path. The basemap has its own caps (40 mobile / 80 desktop, 20–29 used at pitch 70 on a phone; 512 px tiles = 1 MB each; texture cap 48 / 120).
- **On-screen frames are pinned**: frames A and B of the visible (and pending) tiles are never evicted, so a prefetch arrival cannot evict what is drawn; prefetch is limited to what fits next to them (`framesThatFit(tiles) − 2` frames).
- **Disposed textures are never re-uploaded**: evicted textures are flagged (`isDisposedTexture`); a material still pointing at one drops it (three.js would otherwise silently re-upload it, outside the LRU's count).
- **Fetches**: at most 6 (mobile) / 12 radar tile requests in flight (`RequestLimiter`); a tile set the view has left is aborted, and a tile arriving after the view moved on is not cached.
- **Stale meshes**: at most one replaced tile set is kept while the new one loads (a fast zoom / pan in 3D used to pile every replaced set up, all drawn).
- In 3D / volume the composite cache shrinks to 64 tiles (4 MB). Volume refuses an atlas wider than `maxTextureSize`. `RadarScene.memoryStats()` reports cache bytes / counts.

### Overview fallback (composite mode)

On every `/timestamps` update the client loads the newest frame's overview at once, then the rest of the loop when the on-screen tiles have settled (10 s at the latest), 3 at a time, newest first. Overviews are R8 textures, one per frame. They are disposed when their frame leaves the loop or is rebuilt with a new rev, and count toward the texture budget: mobile ≈ 29 MB of tiles + 11.5 MB of overviews.

- A tile mesh whose composite texture for the current frame isn't loaded renders from the overview instead (`u_useOverview`). It samples by converting the fragment's Mercator position to lon/lat, since the overview is a regular lat/lon grid, and keeps the same motion-advected interpolation between frames A and B.
- A full-CONUS background mesh renders the overview everywhere **outside** the visible tile set: it discards inside `u_excludeRect`, the Mercator rect of the tile meshes. So each screen area is drawn by exactly one mesh and nothing is alpha-blended twice.
- When the current frame's overview is loaded, zoom/pan applies the new tile set immediately and drops the stale meshes, instead of waiting up to 3 s for every new tile.
- The newest frame's overview bytes also feed the dashboard's quiet check (`RadarScene.nearestEcho`): the nearest pixel ≥ byte 100 (20 dBZ) to the location, with great-circle distance and bearing, from one pass over the raster (~380 k bytes mobile, 1.5 M web), memoized per frame. With none within 150 mi (and a dry nowcast / hourly forecast) the dashboard map goes compact (apps/mobile/CLAUDE.md). The 0.08° mobile pixels (~9 km) are max-pooled, so a small cell still shows.

### Motion cache: bounded LRU

`MotionTextureCache` enforces 20 (mobile) / 40 (desktop) entries.

### 3D tiles on the client: trimmed, capped by bytes

A level tile becomes one R8 texture of k × 256 rows (`decode.ts` checks that the length is a whole number of bands ≤ `NUM_BANDS`); an
empty body becomes one zero texel. The shader gets the band count of each frame's texture (`u_bands0` / `u_bands1`) and reads 0 above it;
Stacked hides planes above both frames' top band, and draws level by level across all tiles. Since tiles differ in size the atlas cache is capped by bytes (`MAX_ATLAS_BYTES`: 40 MB
phones, 80 MB desktop, what the 8-level cache held), and the prefetch takes only the frames that fit at the average tile size
(`framesThatFit`). Measured on the Mississippi storm complex of 2026-12-08 (23:48Z), tile sets
of a 430×932 phone at pitch 45–70, against 10 MB per frame at 20 tiles with 8 levels: 5–6 MB at z6, 5–7 MB at z7.4, 7–10 MB at z8, and at
most 475 KB per frame to download.

**How many levels** (same frame; linear blend between levels, missed = share of the volume ≥ 5 dBZ; MB = largest phone tile set, z8 pitch 70):

| Levels | Storm: error, missed | Whole country: error, missed | MB per frame |
|---|---|---|---|
| 8 (until 1.5) | 6.3 dB, 25 % | 6.8 dB, 32 % | 10 |
| 12 | 3.0 dB, 15 % | 3.2 dB, 16 % | 6.3 |
| 16 | 1.7 dB, 8 % | 2.0 dB, 9 % | 8.1 |
| **20** | 1.0 dB, 4 % | 1.2 dB, 6 % | 10.4 |
| 33 | 0 | 0 | 15.6 |

20 is what fits the memory 8 full bands took. Drawing (Chrome, 570×883, GPU time while playing): Stacked 2.1 ms with 12, 3.6 ms with 20; Volume 6–7 ms
with either (its cost is the ray steps).
Frames without a volume (`has_volume: false`) draw nothing in 3D and don't stall the loop. Each Stacked plane's alpha is thinned
(`1 - (1 - a)^0.32`, fitted to the 8-level look), which keeps the 20-plane stack as see-through as the 8-plane one it was tuned for.
Both 3D views let the strongest echo along the line of sight set the color, or a storm's weak top would hide its core and the map
would not match the slice: Stacked fades a plane by `exp(-(stronger echo below it, dBZ) / 8)` (4 of the levels below are sampled),
Volume weights each step's color by `exp(dBZ / 5)`; the opacity in Volume is unchanged.

### Volume mode: R8 DataTexture atlas, half-height on mobile

Two `DataTexture`s backed by `Uint8Array`s. `_drawVolAtlas()` copies R8 rows from each tile's atlas texture into the volume atlas. It has a column per tile and 20 bands of 256 rows, 128 on phones or where 256 exceed `maxTextureSize` (`_volumeBandRows`; every other row). Tiles of different zooms share it: the shader looks up the column and coarseness for a point in `u_pages` (`buildPageTable`, a cell per tile of the finest zoom); bands a trimmed tile lacks stay 0. `_disposeVolumeResources()` frees it when leaving volume mode. The ray-march maps altitude to band through the real level heights (`u_levelFrac`), not uniform spacing.

### Prefetch budget

`PREFETCH_AHEAD` / `PREFETCH_BURST` in `RadarEngine.ts` are 3/5 on mobile and 5/10 on desktop.

### Light and dark schemes

The radar follows the app color scheme at runtime (`useRadarController` -> `RadarController.setScheme`). The basemap style switches (MapTiler `streets-v2-dark` / `streets-v2-light`; no basemap without the backend's `MAPTILER_API_KEY`) and `BasemapLayer.setTemplate` disposes every old tile texture, mesh and in-flight load. `RadarScene.setTheme` applies the chrome-like GL colors from `features/radar/radarTheme.ts`: clear color (`surface-2`), warning halo (black 0.55 on dark; `text-1` at 0.4 on light, so bright yellow/green/orange outlines keep a dark edge on the near-white map) and a basemap tint. Light-mode legibility: on the untinted near-white map the 25-30 dBZ yellow and the 60-75 dBZ white / blue-white bands wash out, so in light mode the basemap texture is multiplied by `LIGHT_BASEMAP_TINT` (0.75 linear, about 0.88 in sRGB). Radar colors, alpha curves and product LUTs are identical in both schemes; readout values are unaffected. `streets-v2-light` was chosen over `dataviz-light` (too sparse: few labels and roads) and `streets-v2` (green/yellow/blue land and water fills compete with the radar colors).

### Warnings overlay

`features/radar/WarningsLayer.ts` draws active NWS warning polygons (`GET /api/alerts/active`, from `features/alerts/warnings.store.ts`) as GL meshes in the radar scene: translucent fill, a wider soft halo and a crisp outline. Line width is constant in screen pixels (expanded in the shader), and polygons are trimmed against the camera near plane so tilted 3D views do not blow up. Render order is above the radar, below the readout pin. Colors come from `alerts.utils.ts`; Flash Flood Warning is deliberately green (#00FF00) rather than the NWS table's dark red, for contrast on the dark basemap. The Warnings toggle lives in the radar screen's Layers panel (`RadarLayersPanel`, with the active count); `RadarReadout` lists the warnings covering the pinned point.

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
4. **Sub-pixel refinement.** The integer correlation peak is refined with a 3-point parabolic fit along each axis, clamped to ±0.5 px and skipped on a flat or non-maximal peak or at the edge of the search window/grid. The fit is done twice — the frame-A block matched in B around the peak, and the B block at the peak matched back in A — and the two offsets are averaged: a fixed block window biases a one-sided 3-point fit by up to ~0.15 px, and the symmetric average cancels it, so zero motion and whole-pixel shifts stay exact. Without this every vector was a whole multiple of 0.08° (~8 km) per 2-min pair, so most storms read 0 or jumped 8 km. The extra cost is a dozen 32×32 dot products per block.
5. Record displacement (U east-west, V north-south) in degrees and NCC confidence (of the integer peak, as before)
6. Median-filter 3×3 to remove outlier vectors
7. Output: ~26×53 motion field arrays

**Recompute on algorithm change.** `motion.MOTION_ALGO_VERSION` (2 = sub-pixel) is stored as `motion_algo` in each frame's `meta.json` by `disk_cache.put_motion`. `pipeline.compute_all_motion()` treats a field whose `motion_algo` differs (or is absent, i.e. written before versioning) as missing and recomputes it once; that bumps the frame's `motion_rev`, so clients refetch the immutable-cached `?v=` motion URL. The old field keeps being served until then. Bump the constant whenever `compute_motion_field` output changes for the same input.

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
2. **Show gap markers on the scrubber** — taller tick marks (`danger` role) at gap frames on the radar screen timeline (`radarTimeline.utils.ts`).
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

The `/timestamps` API exposes per frame: `native_levels` / `total_levels` (e.g. 33/33), `composite_levels` (native + carried forward), the display-level `native_tilts` / `total_tilts` (of 8), and `rev` / `motion_rev`, and `products` (`{product id: rev}` of the attached MRMS products).

## Nowcast (`nowcast.py`)

`GET /api/radar/nowcast?lat=&lon=[&tz=]` forecasts reflectivity at a point for the next 60 minutes (5-min steps) by semi-Lagrangian extrapolation of the newest frame's 33-level composite.

1. **Motion.** `motion.compute_motion_field` (the same function as the animation fields) is rerun from frames ~10, 20 and 30 min before the newest frame (older frame accepted within +/-3 min) to the newest one. Each field is converted to px/min using its own interval, then combined with confidence-weighted Gaussian smoothing (sigma 1 block); blocks with no echo are filled from neighbours (sigma 4), then a wide-area mean. Built once per frame, under a pipeline decode slot (four dense CONUS composites, ~400 MB transient).
2. **Trajectory.** From the point, trace upstream through the motion field in 1-minute midpoint steps, resampling the field each step so curved flow bends the path.
3. **Neighbourhood.** Sample a disc around the upstream point of radius 2 + 0.3 * t km (max 20 km); representative dBZ = 75th percentile of the disc (no echo counts as dry); probability = fraction of the disc at or above 20 dBZ (15 dBZ for snow).
4. **Precip type.** `PrecipFlag_00.00` is fetched in `nowcast.py` (own one-entry cache, apart from the `preciptype` layer; they share the raw file) and sampled along the trajectory (5 km radius, near-term leads only).

**Warm-up.** `warm()` builds the model and fetches PrecipFlag in a background thread as soon as a seed or refresh has built frames, so requests find both ready. Until the new frame is ready (a few seconds), requests get the previous frame's nowcast (`_ready`, at most `HANDOVER_MAX_S` = 5 min older); with no previous one (after a start) or after a failed warm-up they compute on the same locks themselves. If PrecipFlag isn't published yet it looks again every `FLAG_RETRY_S` (60 s), up to 3 tries, while the frame is the newest.

**Why motion is recomputed.** The stored per-frame motion fields (2-min pairs, used for animation) come from block matching on 8x-subsampled data. Before sub-pixel refinement (motion algorithm v2) they moved in whole 0.08 deg steps per frame, about 4 km/min: only 0 or ~4 km/min was resolvable, and in the hindcast they scored no better than no motion at all. Matching over 10-30 min baselines resolves speeds finely and averages out frame-to-frame noise, so the nowcast still uses its own longer baselines (now also sub-pixel refined); the 2-min fields have not been re-tested as a nowcast input.

**Hindcast** (test set 2026-12-06, 33,000 points per lead, base rate 19.6%; parameters tuned on 2026-12-09). CSI at the 20 dBZ threshold:

| Lead (min) | Extrapolation | Point persistence |
|---|---|---|
| 10 | .780 | .683 |
| 20 | .720 | .611 |
| 30 | .668 | .560 |
| 45 | .621 | .496 |
| 60 | .585 | .450 |

Brier skill vs climatology: 0.66. Snow thresholds (15 dBZ) are not yet verified against observations. UI: `features/nowcast/` `NowcastCard` below the hero.


## Design Decisions

### Why level data instead of the pre-computed composite

One fetch path gives both 2D and 3D. The fmax over all 33 levels reproduces NOAA's composite closely (81% exact, IoU@20 dBZ 0.91), and the stored composite also drives motion estimation. The 8-level shortcut used previously did not (43–50% exact).

### Why raw uint8 tiles with GPU-side rendering

Tiles are raw R8 bytes: a 64 KB composite tile, or up to 20 stacked level bands for 3D/volume, both compressed by gzip in transit. A three.js scene with GLSL shaders does the dBZ decode, color ramp, motion advection and volume rendering. URLs are immutable-cached and versioned by frame `rev`.

### Why FFT block matching for motion

Dense optical flow (Farnebäck) is too slow on CONUS-scale grids and requires OpenCV. FFT block matching is fast (~0.5-1s per pair), uses existing scipy/numpy, and produces a low-resolution motion field that's naturally smooth. The confidence output enables graceful fallback to crossfade.

### Deferred tile rebuild to prevent zoom flicker

When zooming, `updateVisibleTiles()` stores the new tile set as `_pendingTiles` instead of rebuilding immediately. Old meshes keep rendering. Once ALL pending tile textures are cached, they swap atomically. A 3-second safety timeout force-applies if some tiles fail. Never use `anyTextured` for the stale purge condition — it causes partial tile visibility.

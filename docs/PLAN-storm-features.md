# Plan: severe-storm overlays (SPC, storm reports, ProbSevere)

Status: plan, nothing implemented. Written 2026-12-12 (a quiet December day: no active watches or MDs, 17
ProbSevere cells, one convective LSR in 24 h), so the watch / MD samples below come from the archive (2024-05-06).

Three features, one pattern: a backend proxy module per upstream (like `backend/alerts.py`), a session store per
data set plus a persisted toggle (like `features/alerts/warnings.store.ts`), a GL layer in the radar scene (like
`features/radar/WarningsLayer.ts`), lines in the pin readout (like the warning lines in `RadarReadout`), and an
optional row in `AlertRows`.

1. **SPC**: Day 1–3 convective outlooks (categorical + tornado / wind / hail probabilities), watch boxes,
   mesoscale discussions (polygon + text), and an "SPC Day 1: Slight" row for the selected location.
2. **Local Storm Reports**: tornado / hail / wind / flood points with time and magnitude.
3. **ProbSevere**: cell outlines colored by probability, motion track with 15/30/45/60 min ticks, per-cell
   ProbSevere / Hail / Wind / Tor, and "cell reaches you in ~18 min" for the selected location (and the pin). Opt-in
   push for an approaching cell.

---

## 1. Data sources (all checked live 2026-12-12 with `User-Agent: weather-radar-app/1.0`)

| Data | URL | Status | Format | Cadence | Size |
|---|---|---|---|---|---|
| SPC outlooks | `https://www.spc.noaa.gov/products/outlook/day{1,2,3}otlk_{layer}.nolyr.geojson` | 200 | GeoJSON (`application/geo+json`) | D1 06/13/1630/20/01Z, D2 ~06/1730Z, D3 ~0730Z | 0.4–5 KB each today |
| Watch boxes | `https://mesonet.agron.iastate.edu/json/spcwatch.py` (active; `?ts=YYYYMMDDHHMI` for history) | 200, empty now; 2024 sample OK | GeoJSON | as issued | 45 B empty |
| Watch boxes (alt) | `https://mesonet.agron.iastate.edu/api/1/spc_watch_outline.geojson[?valid=ISO]` | 200 | GeoJSON (no hail/wind/PDS fields) | as issued | — |
| MDs (polygons) | `https://mesonet.agron.iastate.edu/api/1/nws/spc_mcd.geojson[?valid=ISO&hours=N]` | 200, empty now; 2024 sample OK | GeoJSON | as issued | — |
| MD text | `https://mesonet.agron.iastate.edu/api/1/nwstext/{product_id}` | 200 | plain text | immutable | ~2–4 KB |
| MD metadata by point | `https://mesonet.agron.iastate.edu/json/spcmcd.py?lat=&lon=` | 200 | JSON (archive, no geometry) | — | not needed |
| LSRs | `https://mesonet.agron.iastate.edu/geojson/lsr.geojson?hours=24` | 200 | GeoJSON (`application/vnd.geo+json`) | minutes after each LSR product | 570 B (24 h, quiet); 351 KB / 682 features for 72 h |
| ProbSevere v3 | `https://mrms.ncep.noaa.gov/ProbSevere/PROBSEVERE/MRMS_PROBSEVERE_YYYYMMDD_HHMMSS.json` | 200 | GeoJSON-ish JSON | ~2 min | 52 KB for 17 cells (~3 KB/cell) |
| ProbSevere listing | `https://mrms.ncep.noaa.gov/ProbSevere/PROBSEVERE/` (Apache index; `?C=M;O=D` = newest first) | 200 | HTML | — | 137 KB, ~790 files (~26 h retention) |

Checked and **not** usable:
- `https://www.spc.noaa.gov/products/watch/ActiveWW.kml` → 404. `ActiveWW.kmz` / `products/md/ActiveMD.kmz` → 200,
  but they are KMZ (zip + KML) and their timestamps were days old ("No Active Watches as of Mon Dec 7"), i.e. only
  rewritten on change. Fallback only, and untested with real content (nothing active today).
- `https://mesonet.agron.iastate.edu/geojson/spcmcd.geojson` / `geojson/spcmcd.py` → HTML error page. Use the `api/1` URL.
- `https://mesonet.agron.iastate.edu/json/spcmcd.py` without lat/lon → 382 KB archive list of every 2026 MD, no geometry.
- `https://cimss.ssec.wisc.edu/severe_conv/probsev/` → 404. CIMSS is the research version anyway; NCEP's operational
  copy above is the one to use.
- ProbSevere on AWS (`noaa-mrms-pds` `CONUS/`): not there (only LightningProbability / WarmRainProbability prefixes).
- `https://www.spc.noaa.gov/climo/reports/today.csv` (SPC preliminary reports): 200, header-only today. Hail / wind /
  tornado only, local `HHMM` times. IEM LSRs are better (flood types, magnitudes, ISO times, remarks).
- `mapservices.weather.noaa.gov/.../hazards/spc_mesoscale_discussion/MapServer` → 404 (the SPC outlook MapServer exists,
  but the GeoJSON files are simpler).
- NWS watches: `api.weather.gov/alerts/active?event=Tornado Watch,Severe Thunderstorm Watch` → 200, empty today. Watches
  are zone/county based (geometry normally null, `affectedZones` only), so they cannot draw the box. The app already
  gets them per point through `/api/alerts/point` (AlertRows, push).

Terms: SPC, NCEP and NWS data are US-government public domain. IEM (Iowa State) is free with "be reasonable" use and
permissive CORS; one server-side poll per 60–120 s with a shared cache is fine. Generic User-Agent everywhere (as
`alerts.USER_AGENT`), no personal info.

### 1.1 SPC outlooks

Layers per day (all 200 today):
- Day 1: `cat`, `torn`, `wind`, `hail`, `sigtorn`/`sigwind`/`sighail`, `cigtorn`/`cigwind`/`cighail`.
- Day 2: `cat`, `torn`, `wind`, `hail`, `prob`, `sigprob`.
- Day 3: `cat`, `prob`, `sigprob`.
- Day 4–8: `https://www.spc.noaa.gov/products/exper/day4-8/day4prob.nolyr.geojson` (200, out of scope).

Sample (Day 1 categorical, trimmed):
```json
{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[-94.6,29.7], "..."]]},
 "properties":{"DN":3,"VALID":"202612121300","EXPIRE":"202612131200","ISSUE":"202612121206",
  "VALID_ISO":"2026-12-12T13:00:00+00:00","EXPIRE_ISO":"2026-12-13T12:00:00+00:00",
  "ISSUE_ISO":"2026-12-12T12:06:00+00:00","FORECASTER":"Hart/Broyles",
  "LABEL":"MRGL","LABEL2":"Marginal Risk","stroke":"#005500","fill":"#66A366"}}
```
Day 2 tornado labels today: `0.02` "2% Tornado Risk", `0.05`, `CIG1` "Tornado Conditional Intensity Group 1 Risk".

Fields used: `DN` (order / level), `LABEL`, `LABEL2`, `stroke`, `fill`, `ISSUE_ISO`, `VALID_ISO`, `EXPIRE_ISO`, geometry.

Quirks:
- Features are **nested, not disjoint**: the TSTM polygon contains MRGL, which contains SLGT... Draw in ascending `DN`;
  point lookup takes the highest `DN` that contains the point.
- An empty layer is one feature with `"geometry":{"type":"GeometryCollection","geometries":[]}` and empty
  `LABEL`/`stroke`/`fill`. Skip these.
- **`sig*` files are stale**: `day1otlk_sigtorn` still carries `ISSUE_ISO 2026-03-03T12:48`. SPC replaced the hatched
  significant-severe areas with **Conditional Intensity Groups**: `CIG1`.. features inside `torn`/`wind`/`hail`, plus the
  `cig*` files. Ignore `sig*` for Day 1/2. Parse `LABEL` starting with `CIG` as intensity, not probability. Day 3
  `sigprob` still has real content (DN 10). Treat it as a hatched area in the `prob` view.
- Mixed `Polygon` / `MultiPolygon`. `alerts.geometry_polygons` already handles both and drops the rest.
- Headers: `Last-Modified`, `ETag`, `cache-control: max-age=120` (CloudFront). Use conditional GETs.

### 1.2 Watches (IEM)

Sample (`spcwatch.py?ts=202405062000`, trimmed):
```json
{"type":"Feature","properties":{"sel":"SEL9","type":"TOR","number":189,"max_hail_size":4.0,
  "max_wind_gust_knots":65.0,"is_pds":true,"year":2024,
  "spcurl":"https://www.spc.noaa.gov/products/watch/2024/ww0189.html",
  "issue":"2024-05-06T19:00:00Z","expire":"2024-05-07T06:52:00Z"},
 "geometry":{"type":"MultiPolygon","coordinates":[[[[-96.11,38.39],[-96.23,33.97],[-99.9,33.97],[-99.99,38.39],[-96.11,38.39]]]]}}
```
Fields: `type` (`TOR`/`SVR`), `number`, `is_pds`, `max_hail_size` (in), `max_wind_gust_knots`, `issue`, `expire`, `spcurl`.
Quirks:
- The geometry is SPC's 4-sided parallelogram, not the county union. The NWS county list is still in the point
  alert (`/api/alerts/point`).
- `spcwatch.py?ts=202605061800` returned empty. That could be a real gap or an IEM archive gap; confirm against a
  2026 spring event in Phase 1.
- Cancelled / early-expired watches: IEM's `expire` should update when the watch is cancelled. Also filter
  `expire > now` ourselves.

### 1.3 Mesoscale discussions (IEM)

Sample (`api/1/nws/spc_mcd.geojson?valid=2024-05-06T20:00:00Z`, trimmed):
```json
{"type":"Feature","properties":{"product_id":"202405061858-KWNS-ACUS11-SWOMCD","year":2024,"num":651,
  "issue":"2024-05-06T18:58:00Z","expire":"2024-05-06T20:30:00Z","watch_confidence":null,
  "concerning":"TORNADO WATCH 187"},
 "geometry":{"type":"Polygon","coordinates":[[[-99.51,40.51],[-99.27,41.1],"...",[-99.51,40.51]]]}}
```
The archive endpoint (`json/spcmcd.py`) also carries `most_prob_tornado` ("100-125 MPH"), `most_prob_hail`
("1.00-1.75 IN") and `most_prob_gust` (SPC's 2025 intensity tags), and `watch_confidence` as a number (20, 60...). The
`api/1` GeoJSON has `watch_confidence` but not the `most_prob_*` fields. Parse those from the text (`MOST PROBABLE
PEAK ...` lines) if wanted.

Text via `api/1/nwstext/202405061858-KWNS-ACUS11-SWOMCD` (starts):
```
Mesoscale Discussion 0651
NWS Storm Prediction Center Norman OK
0158 PM CDT Mon May 06 2024
Areas affected...Central KS and south-central NE
Concerning...Tornado Watch 187...
Valid 061858Z - 062030Z
SUMMARY...Overall severe threat, primarily in the form of large hail ...
```
Quirks:
- With no params it returns MDs valid now (empty today).
- `watch_confidence` is null for "concerning ... WATCH 187" MDs.
- Text is an immutable product, so cache it forever (LRU).

### 1.4 Local Storm Reports (IEM)

Samples (`lsr.geojson?hours=72`, trimmed):
```json
{"properties":{"wfo":"GSP","type":"H","magf":1.25,"typetext":"HAIL","city":"3 NW Kings Mountain Sta","county":"Cherokee",
  "st":"SC","source":"Public","unit":"Inch","valid":"2026-12-10T21:50:00Z","lat":35.16,"lon":-81.41,"qualifier":"E",
  "magnitude":"1.25","remark":"&&","product_id":"202612110113-KGSP-NWUS52-LSRGSP"},"geometry":{"type":"Point","coordinates":[-81.41,35.16]}}
{"properties":{"type":"D","magf":null,"typetext":"TSTM WND DMG","city":"Tega Cay","source":"Emergency Mngr",
  "unit":null,"valid":"2026-12-10T22:44:00Z","magnitude":"","remark":"Trees down in the Tega Cay area. Time estimated from radar."}}
{"properties":{"type":"T","magf":null,"typetext":"TORNADO","city":"2 NW Grover","source":"NWS Storm Survey",
  "valid":"2026-12-10T21:38:00Z","remark":"... EF1, with maximum winds of 105 mph ..."}}
```
Type mix in 72 h: 528 `NON-TSTM WND GST`, 141 `SNOW`, 3 `TSTM WND DMG`, 1 each `HAIL`, `TORNADO`, `WATERSPOUT`,
`MARINE TSTM WIND`, ...

Quirks:
- Filter on `typetext`, not the one-letter `type`, because codes are case-sensitive (`S` snow vs `s` sleet). Kinds:
  - tornado = `TORNADO`, `FUNNEL CLOUD`, `WATERSPOUT`
  - hail = `HAIL`, `MARINE HAIL`
  - wind = `TSTM WND GST`, `TSTM WND DMG`, `MARINE TSTM WIND`
  - flood = `FLASH FLOOD`, `FLOOD`
  - Everything else is dropped. `NON-TSTM WND GST` dominates volume and is not convective.
- `magf` is null for damage and tornado reports, and `remark` can be `"&&"` (treat as empty).
- `qualifier`: M measured / E estimated / U.
- `valid` is event time, not issue time. Late reports and storm surveys arrive hours later (the EF1 survey above).
- Optional bbox params `west/east/north/south` and `states=`. Not needed: CONUS 24 h is small.

### 1.5 ProbSevere v3 (NCEP operational)

Envelope (live):
```json
{"source":"NOAA/NCEP Central Operations","product":"ProbSevere 3.0","validTime":"20261212_160638 UTC",
 "productionTime":"20261212_160749 UTC","type":"FeatureCollection","features":[...]}
```
One cell, properties trimmed to what we use (live, Gulf coast):
```json
{"geometry":{"type":"Polygon","coordinates":[[[-94.6,29.71],[-94.5,29.71],[-94.42,29.67],"... 32 vertices"]]},
 "properties":{"ID":"115191","ProbSevere":"38","ProbHail":"8","ProbWind":"35","ProbTor":"14",
  "MOTION_EAST":"9.9","MOTION_SOUTH":"-3","MESH":"0.27","VIL":"16","COMPREF":"57.5","EchoTop_50":"5.1",
  "MAXLLAZ":"0.01","FLASH_RATE":"8","MLCAPE":"827","EBSHEAR":"53","SRH01KM":"262","SIZE":"541",
  "MLAT":"29.62","MLON":"-94"}}
```
Full property list: `AVG_BEAM_HGT, AccumFCD, AvgGroupArea, CAPE_M10M30, COMPREF, DCAPE, EBSHEAR, EchoTop_50, FLASH_DENSITY,
FLASH_RATE, H50_Above_0C, ICP, ID, LCL, LJA, LLLR, MAXLLAZ, MAXRC_EMISS, MEANWIND_1-3kmAGL, MESH, MLAT, MLCAPE, MLCIN,
MLLR, MLON, MOTION_EAST, MOTION_SOUTH, MUCAPE, MaxFCD, MaxFED, MaxTE, MinFlashArea, P98LLAZ, P98MLAZ, PWAT, ProbHail,
ProbSevere, ProbTor, ProbWind, REF10, REF20, SIZE, SRH01KM, SRW02KM, SRW46KM, TE@MaxFCD, VIL, WETBULB_0C_HGT`.

Quirks:
- **Every property is a string.** Parse with a tolerant float, and drop a cell whose probabilities do not parse.
- **No "latest" alias** (`MRMS_PROBSEVERE_latest.json` → 404). Find the newest file from the listing. Request
  `?C=M;O=D` and stream only until the first `MRMS_PROBSEVERE_*.json` href, so the 137 KB page is never read in full.
  Remember the last name and skip the download when it has not changed.
- `/data/ProbSevere/...` 301-redirects to `/ProbSevere/...`. Use the final path and keep `follow_redirects=True`.
- Latency: validTime 16:06:38, production 16:07:49, file Last-Modified 16:08:02, so ~1.5 min. Cadence ~2 min at
  irregular seconds (`:00:36`, `:02:43`, `:04:38`...).
- **Motion units: m/s** (east component, and *south* component: negative = moving north). Not in the file. Checked
  empirically by tracking 5 cells over 40–126 min across 14 files: centroid speed east 7–15 m/s against
  `MOTION_EAST` 7.4–9.9. Knots would be 3.8–5.1 m/s, which contradicts that. Confirm against CIMSS documentation in
  Phase 5 before shipping ETA.
- Several young cells share an identical motion (`7.4, -1`): apparently a background / first-guess motion until the
  cell has history. ETA must not over-trust it (see 4.3).
- `SIZE` appears to be km². `MLAT`/`MLON` is a reference point, not necessarily the centroid; compute the centroid
  from the polygon. IDs persist across scans; splits and merges create new IDs.

---

## 2. Backend design

### 2.1 Shared cache (refactor first)

Move `_Entry` / `_store` / `_locks` / `_prune` / `_cached` out of `backend/alerts.py` into
`backend/upstream_cache.py`:

```python
class UpstreamError(Exception): ...
class UpstreamCache:
    def __init__(self, name: str, ttl_s: float, max_keys: int = 512): ...
    async def get(self, key: str, fetcher: Callable[[], Awaitable[T]]) -> tuple[T, float, bool]  # (value, fetched_at, stale)
    def clear(self) -> None
```

- Same semantics as today: TTL, one shared in-flight fetch per key, stale fallback on `UpstreamError`, and 502 when
  nothing is cached.
- `alerts.NWSUpstreamError` becomes a subclass, so `tests/test_alerts.py` passes unchanged.
- Add an optional `min_retry_s` so a failing upstream with a stale copy is not hammered: after a failure, extend
  the stale entry's expiry by `min_retry_s`.
- Each module owns one `httpx.AsyncClient` with `USER_AGENT = alerts.USER_AGENT` and a 10 s timeout (20 s for
  ProbSevere).

### 2.2 `backend/spc.py`: router `/api/spc`

| Endpoint | Upstream | Cache TTL | Notes |
|---|---|---|---|
| `GET /api/spc/outlooks` | 11 SPC files (D1 cat/torn/wind/hail, D2 cat/torn/wind/hail, D3 cat/prob/sigprob) fetched concurrently | 300 s, `If-Modified-Since` per file | all days in one response, gzip ~10–60 KB |
| `GET /api/spc/point?lat=&lon=` | none (derived from the outlooks + active caches) | 60 s per point rounded to 3 dp | dashboard row and push |
| `GET /api/spc/active` | IEM `spcwatch.py` + IEM `api/1/nws/spc_mcd.geojson` | 60 s | watches + MDs |
| `GET /api/spc/md/{product_id}` | IEM `api/1/nwstext/{id}` | forever, LRU 64 | `product_id` validated `^\d{12}-KWNS-ACUS11-SWOMCD$` |

Models (Pydantic, mirror in zod):

```python
class OutlookArea(BaseModel):
    label: str            # "MRGL", "0.05", "CIG1", "SIGN"
    label2: str           # "Marginal Risk"
    level: int            # DN, ascending draw order
    kind: Literal["category", "probability", "intensity", "significant"]
    stroke: str           # "#005500" from the feed (official SPC color)
    fill: str
    polygons: list[list[list[list[float]]]]   # same layout as WarningPolygon.polygons

class OutlookLayer(BaseModel):
    hazard: Literal["categorical", "tornado", "wind", "hail", "any"]  # "any" = D3 prob(+sigprob)
    issued: str; valid: str; expires: str
    areas: list[OutlookArea]

class OutlookDay(BaseModel):
    day: Literal[1, 2, 3]
    layers: list[OutlookLayer]

class OutlooksResponse(BaseModel):
    days: list[OutlookDay]; updated: str; stale: bool = False

class SpcPointDay(BaseModel):
    day: int
    category: Optional[str] = None       # "SLGT"; None below TSTM
    categoryLabel: Optional[str] = None  # "Slight Risk"
    categoryLevel: int = 0               # 0 none, 1 TSTM .. 6 HIGH (ordinal, not DN)
    tornado: Optional[int] = None        # percent
    wind: Optional[int] = None
    hail: Optional[int] = None
    any: Optional[int] = None            # D3 total severe
    intensity: dict[str, str] = {}       # {"tornado": "CIG1"}

class SpcWatch(BaseModel):
    id: str               # "2024-189"
    number: int; type: Literal["TOR", "SVR"]; pds: bool
    issued: str; expires: str
    maxHailIn: Optional[float] = None; maxGustKt: Optional[float] = None
    url: Optional[str] = None
    polygons: list[list[list[list[float]]]]

class SpcMd(BaseModel):
    id: str               # product_id
    number: int; issued: str; expires: str
    concerning: str; watchProbability: Optional[int] = None
    polygons: list[list[list[list[float]]]]

class SpcActiveResponse(BaseModel):
    watches: list[SpcWatch]; mds: list[SpcMd]; updated: str; stale: bool = False

class SpcPointResponse(BaseModel):
    days: list[SpcPointDay]; watches: list[str]; mds: list[SpcMd]  # mds without polygons
    updated: str; stale: bool = False

class SpcMdText(BaseModel):
    id: str; text: str
```

Filtering and robustness:
- Skip empty `GeometryCollection` features and any area whose `EXPIRE_ISO` is past.
- Skip `sig*` Day 1/2 files entirely.
- If one of the 11 files fails, keep that layer's last good copy and mark the response `stale`. Use per-file
  sub-entries, not one fetcher: an outlook update must not blank other layers.
- `categoryLevel` maps by `LABEL` (TSTM 1, MRGL 2, SLGT 3, ENH 4, MDT 5, HIGH 6), never by `DN`.
- Point-in-polygon in Python: add `point_in_polygons(lon, lat, polygons)` to `alerts.py` (even-odd, holes),
  matching `pointInRing` in `alerts.utils.ts`.

### 2.3 `backend/storm_reports.py`: `GET /api/storms/reports?hours=1..24` (default 3)

- One upstream key: IEM `lsr.geojson?hours=24`, TTL 120 s. `hours` is filtered locally, so every value shares
  the cache.
- Keep only the convective `typetext` list above, and drop `valid` > now + 5 min (bad clocks).

```python
class StormReport(BaseModel):
    id: str               # f"{product_id}:{lon}:{lat}:{valid}:{typetext}" hashed to 12 hex (IEM "id" is a row index, not stable)
    kind: Literal["tornado", "hail", "wind", "flood"]
    type: str             # typetext verbatim
    magnitude: Optional[float] = None; unit: Optional[str] = None   # 1.25 "Inch", 58 "MPH"
    qualifier: Optional[Literal["M", "E", "U"]] = None
    time: str             # valid (event time, UTC ISO)
    lat: float; lon: float
    place: str            # "3 NW Kings Mountain Sta, SC"
    source: Optional[str] = None; remark: Optional[str] = None; wfo: Optional[str] = None

class StormReportsResponse(BaseModel):
    reports: list[StormReport]; updated: str; stale: bool = False
```

### 2.4 `backend/probsevere.py`: `GET /api/storms/cells`

Fetcher (TTL 60 s; the upstream cadence is 2 min, so the data is at most ~3.5 min old):
1. Stream the listing (`?C=M;O=D`) until the first file name.
2. If the name is unchanged, re-serve the parsed copy.
3. Otherwise download (`follow_redirects=True`) and parse in `asyncio.to_thread` (busy days can reach a few MB).

```python
class StormCell(BaseModel):
    id: str
    polygon: list[list[float]]   # outer ring [lon, lat], 3 dp
    centroid: tuple[float, float]
    motionEast: float; motionNorth: float   # m/s (north = -MOTION_SOUTH)
    probSevere: int; probHail: int; probWind: int; probTor: int
    meshIn: Optional[float] = None; vil: Optional[float] = None; compRef: Optional[float] = None
    echoTop50Km: Optional[float] = None; maxLlaz: Optional[float] = None; flashRate: Optional[float] = None
    mlcape: Optional[float] = None; ebShearKt: Optional[float] = None; srh01: Optional[float] = None
    sizeKm2: Optional[float] = None

class StormCellsResponse(BaseModel):
    validTime: str               # ISO, parsed from "20261212_160638 UTC"
    cells: list[StormCell]; updated: str; stale: bool = False
```

- No probability filter on the server: the client filters by threshold; ~250 B per cell after slimming.
- Treat data older than 15 min (pipeline outage) as stale. If it is still older after the TTL, serve an empty
  `cells` with `stale: true`, so ETA never runs on old cells.
- ETA (used by push, mirrored in TS): `cell_eta(cell, lat, lon, now, horizon_min=60) -> CellEta | None` in
  `probsevere.py` (pure). The algorithm is in 4.3.

### 2.5 Wiring, types, footprint

- `backend/main.py`: `app.include_router(spc_router)`, `storm_reports_router`, `probsevere_router` beside
  `alerts_router`. No background tasks: all on demand. The push poller (Phase 6) calls the same cached getters.
- `pnpm gen:types` regenerates `openapi.json` and `packages/shared/src/api-types.ts`.
- Hand-written zod in `packages/shared/schemas/spc.schema.ts` and `storms.schema.ts` (pattern:
  `nowcast.schema.ts`), exported from `packages/shared/src/index.ts`. The client parses responses with them; the
  alerts feature predates this and keeps its TS types.
- Memory: under 20 MB total (outlooks < 1 MB, LSR 24 h < 1 MB, ProbSevere parsed copy a few MB on a busy day, MD
  text LRU < 1 MB). CPU: one JSON parse per 2 min, plus point-in-polygon per request. Negligible against the
  radar pipeline on the `e2-standard-2`. No disk state.
- Tests (`tests/test_spc.py`, `test_storm_reports.py`, `test_probsevere.py`), with mocked httpx like
  `tests/test_alerts.py`. Fixtures are committed JSON in `tests/fixtures/storms/` (only `*.grib2` / `*.gz` are
  git-ignored), recorded from the live URLs plus the 2024-05-06 watch / MD archive. Cover:
  - Nested categorical lookup, the empty `GeometryCollection`, `CIG` labels, the stale `sig*` skip, and keeping
    one layer's stale copy when its file fails.
  - Watch expiry filter, MD-id validation, and MD text caching.
  - LSR kind mapping (`S` vs `s`), `&&` remarks, the `hours` filter, and stable ids.
  - ProbSevere: string parsing, unchanged-listing reuse, the 301 path, and the stale cutoff.
  - ETA vectors shared with Jest (4.3).

---

## 3. Client design

### 3.1 Files

```
features/spc/
  spc.api.ts               getOutlooks(apiBase), getSpcActive(apiBase), getSpcPoint(lat, lon), getMdText(id)
  spcOutlook.store.ts      persisted {day: 0|1|2|3 (0 = off), hazard}; session outlooks (load like warnings.store)
  spcActive.store.ts       persisted {watchesEnabled, mdsEnabled}; session watches + mds; 60 s refresh
  spcPoint.store.ts        per selected location (like pointAlerts.store), session only
  spc.utils.ts             categoryName, outlookRowText, watch/MD colors, spcAtPoint (reuse pointInRing)
  components/SpcMdScreen.tsx       app/spc-md.tsx?id=  (MD number, times, concerning, monospace text, "Show on radar")
features/storms/
  stormReports.store.ts    persisted {window: 0|1|3|24 h}; session reports; 120 s refresh
  stormCells.store.ts      persisted {threshold: 0 (off)|10|30|50}; session cells; 60 s refresh
  stormReports.utils.ts    kind → color/shape, formatReport ("Hail 1.25 in (est.) · 3 NW Kings Mountain Sta · 4:50 PM")
  cellEta.utils.ts         cellEta(), projectPolygon(), probSevereColor(), formatEta()
features/radar/
  PolygonLayer.ts          generalized from WarningsLayer (fill + halo + line, optional dash); WarningsLayer wraps it
  OutlookLayer.ts, WatchesLayer.ts, MdLayer.ts   thin wrappers: data → PolygonLayer items
  StormCellsLayer.ts       outlines + track line + tick marks (line shader) + projected-position outlines
  StormReportsLayer.ts     GL point markers (SDF shapes), screen-constant size
```

All stores follow `warnings.store.ts`:
- Module-level `inflight`, `MIN_RELOAD_MS`, and keep the previous data on error.
- `persist` with `getPersistStorage()`; `partialize` keeps only the toggles.
- A `selectVisibleX` selector that returns `EMPTY` when off.
- Loading is driven from `useRadarController` next to the warnings effect (interval while mounted and focused,
  paused while suspended).

### 3.2 GL layers and draw order

`WarningsLayer` already does the hard part: earcut fill, screen-constant outlines extruded in the vertex shader,
and near-plane trimming. Generalize it once into `PolygonLayer` with per-item `{rings, color, fillAlpha, widthPx,
dash?}` and per-layer `{orderFill, orderHalo, orderLine}`.
- Dash: add `a_along` (0 at start / 1 at end per segment), compute the segment's pixel length in the vertex shader,
  pass `v_alongPx`, and `discard` in the fragment shader when `mod(v_alongPx, 12.0) > 7.0`. The pattern restarts at
  each vertex; that is acceptable for MD outlines.
- `WarningsLayer` becomes a wrapper with identical output (screenshot-diff it).

| renderOrder | Layer | Notes |
|---|---|---|
| 0 | basemap | existing |
| 0.5 | outlook fill | **under** the radar, so echoes stay readable; alpha from `radarTheme.ts` (`outlookFillAlpha`: dark 0.22, light 0.30) |
| 1 | radar meshes | existing |
| 2 / 2.1 | outlook halo / line | 1.5 px, above the radar so boundaries stay visible |
| 3 / 3.1 / 3.2 | watch fill (0.08) / halo / line | 2 px, PDS 3 px |
| 4 / 4.1 | MD halo / dashed line | 2 px, no fill |
| 5 / 6 / 7 | warnings | existing, unchanged |
| 8 / 8.1 / 8.2 | cell projected outlines (dashed, alpha 0.5) / track + ticks / cell outline | |
| 9 | LSR markers | |
| RN views | location markers, pin, readout | existing |

- In 3D / volume modes the overlays still draw on the ground plane: they already use `depthTest: false`, like
  warnings.
- Overlays stay visible with non-reflectivity products (MESH, VIL...): they are context, not data on the same scale.

`StormReportsLayer`: one `THREE.Points` with a ShaderMaterial.
- `gl_PointSize` = 14 CSS px × pixelRatio, and the fragment shader draws a signed-distance shape per kind:
  tornado ▼, hail ●, wind ■, flood ◆, with a 1.5 px halo using `theme.warningHalo`.
- Age fade: alpha 1 → 0.45 across the window.
- Test `gl_PointSize` on expo-gl iOS early (Phase 2). Fallback: instanced quads in the same shader style as the
  warning lines.

`StormCellsLayer` (only cells with `probSevere >= threshold`):
- Outline in `probSevereColor(probSevere)`, 2 px; 3 px when `probTor >= 30`.
- Motion track from the centroid to centroid + v·60 min, with ticks (6 px cross-segments) at 15/30/45/60 min.
- Projected outline (dashed, alpha 0.5) at 30 and 60 min only for the **selected** cell (the cell under the pin, or
  the one threatening the location). Drawing 4 ghosts for every cell is clutter.
- Positions are extrapolated from `validTime` to the displayed frame time:
  - Frame time ≥ `validTime` − 4 min (the live end of the timeline): draw, shifted by `v·(now − validTime)` so the
    outline sits on the current echo.
  - Older frames: hide cells (ProbSevere history is out of scope).

`StormReportsLayer` follows the timeline: show reports with `time` in `[frameTime − window, frameTime]`, so scrubbing
shows reports appearing as the storm passes.

### 3.3 Colors (literal data colors only for official products)

- Outlook categorical, straight from the feed's `stroke` / `fill` (official SPC). Seen live:
  - TSTM `#55BB55` / `#C1E9C1`
  - MRGL `#005500` / `#66A366`
  - SLGT `#DDAA00` / `#FFE066`
  - SPC standard, not live today: ENH `#FF6600` / `#FFA366`, MDT `#CD0000` / `#E06666`, HIGH `#CC00CC` / `#EE99EE`
  - TSTM is drawn outline-only (its pale fill flattens the whole map).
- Outlook probabilities: feed colors. Seen live: 2% `#1A731D` / `#79BA7A`, 5% `#8B4726` / `#C5A392`, 15% `#FF9600` / `#FFEB7F`.
  `CIG*` / `sigprob` areas: outline only with a hatch pattern (fragment-shader diagonal stripes in screen space)
  in the feed's stroke color, else black.
- Watches: the NWS hazard colors already in `ALERT_COLORS` (`alerts.utils.ts`): Tornado Watch `#FFFF00`, Severe
  Thunderstorm Watch `#DB7093`. These match the watch rows the user already sees in AlertRows.
- MDs: no official color. Use the theme role `text-1` (dashed), so they read on both basemaps without inventing a
  data color.
- LSRs: SPC storm-report map convention: tornado `#FF0000`, wind `#0000FF`, hail `#00C000`. Flood uses NWS Flash
  Flood Warning `#8B0000` (the app's map FFW green `#00FF00` would collide with hail). Shape carries the type; color
  is secondary.
- ProbSevere: a probability ramp, a data color like the radar LUTs. Following the NOAA ProbSevere display
  convention: ≥10 `#00FF00`, ≥30 `#FFFF00`, ≥50 `#FFA500`, ≥70 `#FF0000`, ≥90 `#FF00FF`.
- Chrome (labels, readout, panel rows) uses theme roles only (`components/radarChrome.ts`). Halos come from
  `radarTheme.ts` (`warningHalo`), so light mode gets the lighter dark edge already tuned for warnings.

### 3.4 Layers panel (`components/RadarLayersPanel.tsx`)

An "Overlays" section above "Echo filter" (the panel already scrolls; `maxHeight` 55% on a phone):

| Row | Control | Default |
|---|---|---|
| Warnings | On/Off + "N active" (existing) | On |
| Watches & MDs | On/Off + "2 watches · 1 MD" | On |
| Outlook | segmented Off / D1 / D2 / D3; when on, second row Cat / Tor / Wind / Hail (D3: Cat / Any) | Off |
| Storm cells | segmented Off / ≥10 / ≥30 / ≥50 + "N cells" | ≥30 |
| Reports | segmented Off / 1h / 3h / 24h + "N reports" | 3h |

- Selected segments use `accent` / `on-accent`, like every other selected control.
- Each toggle lives in its own persisted store (like `useWarningsStore.enabled`), so the dashboard map and the radar
  screen agree.
- The dashboard map draws the same overlays; there are no separate dashboard toggles.
- Add `RadarControlsActions`: `toggleSpcActive`, `setOutlook(day, hazard)`, `setCellThreshold`, `setReportWindow`.

### 3.5 Pin readout (`components/RadarReadout.tsx`)

Rows after the warning lines, in this order, each `caption` sized with a 3 px color bar like the warning rows:
1. **Storm cell** (pin inside a cell polygon at the displayed time):
   - "Cell 115191 · ProbSevere 38%"
   - "Tor 14 · Wind 35 · Hail 8 · → E 22 mph"
   - "MESH 0.27 in · VIL 16"
   - And, if the cell's track crosses the selected location: "Reaches Truckee in ~18 min".
2. **Report** when the pin is snapped to one: "Hail 1.25 in (est.) · 4:50 PM (2 h ago)", then the place and source,
   then the remark (2 lines max).
3. **Watch**: "Tornado Watch 189 (PDS) · until 11:52 PM · hail 4 in, gust 65 kt".
4. **MD**: "MD 651 · Concerning Tornado Watch 187" plus a "Read" link → `/spc-md?id=`.
5. **Outlook** (only when the outlook layer is on): "SPC D1 Slight · Tor 5% · Wind 15%".

Tap handling stays "tap drops the pin" (`useRadarGestures`). Two additions:
- **Snap**: if the tap is within 22 px (screen) of a visible LSR marker, the pin moves to the report's position and
  `radarReadout.store` records `pinReportId`.
- The **cell under the pin** becomes the selected cell, which draws its projected outlines.

There is no separate hit-test mode and no new gesture. Long-press drag clears the snap.

### 3.6 Dashboard (above-the-fold budget unchanged)

New rows go **into `AlertRows`' existing 2-row budget**, ranked below NWS alerts of the same or higher urgency, so
the top section never grows. `buildAlertRowModels(pointAlerts, spcPoint, cellThreat)` in
`features/alerts/alertRows.utils.ts` returns typed rows, ranked:
1. NWS warnings.
2. **Approaching cell**: "Storm in ~18 min · Tor 34%", color = `probSevereColor`. Tap → `/radar?lat=&lon=&cell=<id>`.
3. NWS watches / other alerts.
4. **SPC MD** covering the location: "SPC MD 651: Tornado watch likely". Tap → `/spc-md?id=`.
5. **SPC outlook** for the location: "SPC Day 1: Slight · Tor 5%". Shown only when Day 1 ≥ MRGL; otherwise
   "SPC Day 2: Enhanced" if Day 2 or 3 ≥ SLGT. TSTM is never shown. Bar color = the category fill. Tap →
   `/radar?lat=&lon=&outlook=1` (turns the outlook layer on for that day).

Collapsed shows the top 2; the header pill still counts NWS alerts. Change the `rowsExpanded` toggle condition to
"total rows > 2". On a quiet day with no NWS alerts the SPC row is the only row (36 pt), within the documented
"2 alert rows + wet nowcast" budget. The `TodayBlock` was considered and rejected: its rows are on fixed columns and
already full.

`radarRoute.utils.ts` gains `cell` (select and fit the cell) and `outlook` (1|2|3) params.

### 3.7 ETA (`cellEta.utils.ts`, mirrored by `probsevere.cell_eta`)

Inputs:
- The cell polygon at `validTime`.
- Motion v = (motionEast, motionNorth) in m/s.
- The target point P.
- `now`, with lead time measured from `now`: `t0 = now − validTime` (≥ 0).

Steps:
1. Project the polygon to a local plane around P: x = (lon − lonP)·111.32·cos(latP) km, y = (lat − latP)·110.57 km.
2. P is inside the moved polygon at time t ⇔ the point −v·t lies in the original polygon. Cast the ray r(t) = −v·t
   from the origin. Collect the ray-edge intersection parameters t over every edge (concave polygons and holes work),
   then sort them.
3. Classify:
   - `over`: the origin is inside at t = t0 (even-odd test on the shifted point). `exitMin` = the next crossing.
   - `approaching`: first entering crossing at t ∈ (t0, t0 + 60 min]. `etaMin = t − t0`, rounded to the nearest
     minute and displayed as "~N min" (≥ 10 min: rounded to 5).
   - `near`: no crossing, but the closest approach of the ray segment [t0, t0 + 60] to the polygon is ≤ 8 km. Gives
     `passDistanceKm` plus the side ("passes 3 mi north"). Readout only, not the dashboard and not push.
   - `none` otherwise.
4. Edge cases:
   - |v| < 1.5 m/s: no projection, show "nearly stationary". `over` still applies.
   - Default-motion young cells (identical motion shared with ≥ 3 other cells in the file, or the cell absent from
     the previous scan): show ETA as "~" but suppress push.
   - Data age > 10 min: no ETA.
   - Cells split / merge and IDs change: dedupe in push by location plus time window (Section 4), not only by ID.
   - Long tracks: the straight-line assumption beyond 60 min is not used.
   - Uncertainty grows with lead. Do not show minutes for ETA > 45 min with low ProbSevere; show "within the hour".
5. Parity: `packages/shared/fixtures/cell-eta-cases.json` holds ~15 cases (inside, crossing, concave notch, miss,
   stationary, stale, edge-graze). The cases are run by `tests/test_probsevere.py` and `cellEta.utils.test.ts`.
   Fable reviews this function pair.

---

## 4. Push (`backend/push.py`, `backend/push_rules.py`)

Existing coverage, which needs no change:
- County watches already notify through `/api/alerts/point` (`event_level` WATCH, and a watch-to-warning
  escalation).
- Do **not** add SPC watch-box push (duplicate).

New, all evaluated in `poll_once` for the same rounded locations, after the NWS pass:

1. **Approaching storm cell** (opt-in per device):
   - Add to `RegisterRequest`: `stormCells: bool = False`. The client adds a second switch, "Approaching storms
     (experimental)", on the Locations screen under the existing push switch.
   - Trigger when `cell_eta` returns `approaching` with `etaMin ≤ 45`, or `over`, and one of:
     - `probTor ≥ 30`
     - `probSevere ≥ 70`
     - `probHail ≥ 60` with `meshIn ≥ 1.0`
     - `probWind ≥ 60`
   - Skip when motion is default/young (3.7) or data age > 10 min.
   - Message: "Severe storm approaching Truckee: ~18 min. ProbTor 34%, ProbWind 55%." Tap data `{url: "/radar?..&cell=<id>"}`.
   - Dedup and escalation in `push_rules.py`:
     - `CellState(tor_tier, severe_tier)` with tiers ProbTor 30/60/90 and ProbSevere 70/90.
     - `cell_escalated(prev, cur)`: true when a tier rises.
     - Sent records key `(token, location id, "cell:<ID>")`, pruned 2 h after the last match.
   - **Cooldown**: at most one cell push per location per 30 min unless escalated. This covers ID changes on merges.
   - **Suppression**: if an NWS Tornado or Severe Thunderstorm Warning covering that location was sent to the device in
     the last 30 min, skip unless `probTor` tier escalation. The warning is the authoritative alert.
2. **MD with watch likely** (default on with push): an MD covering the location with `watchProbability ≥ 60` or
   `concerning` containing "TORNADO WATCH LIKELY" / "SEVERE THUNDERSTORM WATCH LIKELY". Once per MD id; not a warning,
   so not time-sensitive. Optional; ship after cells.
3. **Not proposed**: outlook upgrades (too chatty); LSR push (reports describe the past).

Rules stay pure functions in `push_rules.py` with unit tests. `push.py` gets a `_poll_storms(now)` step.
`build_message` grows a cell variant. Keep it outside the NWS loop so a ProbSevere outage cannot block warnings
(`try/except` + log).

---

## 5. Phases

Effort: S ≤ ½ day, M 1–2 days, L 3+ days. Models per `~/.claude/CLAUDE.md`.

| # | Phase | Effort | Depends | Model | Verification |
|---|---|---|---|---|---|
| 0 | `backend/upstream_cache.py` extraction (alerts.py behavior-preserving); `scripts/record_storm_fixtures.py` writes the live and archive samples into `tests/fixtures/storms/` | S | — | Sonnet | `python -m pytest tests/test_alerts.py tests/test_push.py` unchanged; fixtures committed |
| 1 | `backend/spc.py` (outlooks, point, active, MD text) + models + zod `spc.schema.ts` + `pnpm gen:types` | M | 0 | Sonnet | `tests/test_spc.py`; live: `curl localhost:8000/api/spc/outlooks`, `/api/spc/point?lat=29.7&lon=-94.5` (in today's MRGL area), `/api/spc/active` |
| 2 | GL groundwork: `PolygonLayer` (from WarningsLayer, + dash + hatch), `StormReportsLayer` points (SDF), track-line support; WarningsLayer as a wrapper | M–L | — | **Opus** | `WarningsLayer.test.ts` + new geometry tests; pixel-identical warnings before/after (web, a day with warnings, or a fixture injected through the store); `gl_PointSize` on an iOS device build |
| 3 | SPC client: stores, Outlook / Watches / MD layers, Layers-panel rows, readout lines, `SpcMdScreen` + `app/spc-md.tsx`, AlertRows row model + SPC row, route params | M | 1, 2 | Sonnet | store / utils / AlertRows tests; `pnpm test:mobile`; screenshots 390×844 light + dark: dashboard with SPC row (fixture), radar with D1 cat + an archived watch / MD fixture, readout |
| 4 | LSRs: `backend/storm_reports.py` + zod + store + layer + snap-to-report readout + timeline filtering | M | 2 | Sonnet | `tests/test_storm_reports.py`; Jest for kind mapping / formatting / snap; live check against `lsr.geojson?hours=72`; screenshots light / dark |
| 5 | ProbSevere: `backend/probsevere.py` + `cell_eta` + zod; client store, `StormCellsLayer`, ETA util (parity fixture), readout cell lines, AlertRows ETA row, `cell=` route param; confirm motion units (CIMSS docs + a 2 h track comparison) | L | 2, 3 | **Opus** (ETA + layer); Fable reviews ETA and parity | pytest + Jest on the shared ETA cases; live: overlay `/api/storms/cells` on the radar and check outlines sit on echoes at the live frame; screenshots light / dark with a synthetic cell aimed at the home location |
| 6 | Push: `stormCells` opt-in, `_poll_storms`, `CellState` rules, cooldown / suppression, MD-watch-likely; Locations screen switch | M | 5 | **Opus**; Fable reviews rules | `tests/test_push.py` extensions (dedup, escalation, cooldown, suppression, outage isolation); device dev build test with `POST /api/push/test` plus a fixture-driven dry run |
| 7 | Docs: `docs/MRMS.md` "SPC, reports and storm cells" section, root and app `CLAUDE.md` lines, `docs/GR2Analyst.md` status; deploy and check RSS (`sudo docker stats --no-stream`) | S | all | Sonnet | doc review; VM RSS delta < 50 MB |

Phases 1 and 2 can run in parallel. Ship order for value: 1+3 (SPC), then 4 (LSR), then 5, then 6. Because it is
December, verify Phases 3–5 with recorded fixtures (2024-05-06 archive via IEM `valid=`/`ts=`, and ProbSevere files
captured on a Gulf-coast thunderstorm day). Re-verify live on the first active spring day.

---

## 6. Risks

- **Seasonality**: no live watches or MDs to test against until spring. Fixtures cover parsing, not upstream format
  drift.
- **IEM dependency** (a university service) for watches, MDs and LSRs. Stale fallback covers outages. SPC
  `ActiveWW.kmz` / `ActiveMD.kmz` are a possible fallback, but their non-empty structure is unverified.
- **ProbSevere motion units / default motion**: verified empirically only. A wrong unit makes ETA off by ~2×. That
  is why Phase 5 starts by confirming it, and why young cells never push.
- **SPC format churn**: the 2026 CIG change already orphaned `sig*` files. Parse by `LABEL` prefix, skip unknown
  labels, and log them.
- **Clutter and GL cost** on the dashboard map: five polygon layers are a few thousand vertices, fine. LSR points
  stay < 2k for 24 h on a busy day. Keep defaults conservative (outlook off, cells ≥ 30).

## 7. Open questions for the owner

1. Defaults: Watches & MDs on, Outlook off, Storm cells ≥ 30, Reports 3 h. OK, or cells off until trusted?
2. Dashboard: is the SPC / approaching-cell row inside `AlertRows` (sharing the 2-row cap, below NWS alerts) the
   right home?
3. Storm-cell push thresholds: within 45 min and (ProbTor ≥ 30 or ProbSevere ≥ 70 or ProbHail ≥ 60 with MESH ≥ 1 in
   or ProbWind ≥ 60), opt-in, suppressed for 30 min after an NWS warning push. Acceptable?
4. Watch geometry: SPC's 4-sided box (proposed, one request) vs the official county union (needs county shapes,
   ~25 MB source, out of scope)?
5. IEM as primary for watches, MDs and LSRs. Acceptable, given it is the only parsed GeoJSON source?

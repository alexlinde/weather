# Plan: severe-storm overlays (SPC, storm reports, ProbSevere)

Status: plan, nothing implemented. Written 2026-12-12 (a quiet December day: MD 2528 is the only active product, no
active watches (latest SAW 2026-12-07), header-only SPC report CSVs, 17 ProbSevere cells), so the watch and MD samples
below are real NOAA text, trimmed.

Three features, one pattern: a backend proxy module per upstream (like `backend/alerts.py`), a session store per
data set plus a persisted toggle (like `features/alerts/warnings.store.ts`), a GL layer in the radar scene (like
`features/radar/WarningsLayer.ts`), lines in the pin readout (like the warning lines in `RadarReadout`), and an
optional row in `AlertRows`.

1. **SPC**: Day 1–3 convective outlooks (categorical + tornado / wind / hail probabilities), watch boxes,
   mesoscale discussions (polygon + text), and an "SPC Day 1: Slight" row for the selected location.
2. **Storm reports**: tornado / hail / wind points with time and magnitude (SPC report CSVs). Flood and winter
   reports via NWS LSR text are an optional later phase.
3. **ProbSevere**: cell outlines colored by probability, motion track with 15/30/45/60 min ticks, per-cell
   ProbSevere / Hail / Wind / Tor, and "cell reaches you in ~18 min" for the selected location (and the pin). Opt-in
   push for an approaching cell.

---

## 1. Data sources (all checked live 2026-12-12 with `User-Agent: weather-radar-app/1.0`)

NOAA only: NWS API, SPC and NCEP. There is no third-party source and no runtime fallback other than the stale copy.

| Data | URL | Status | Format | Cadence | Size |
|---|---|---|---|---|---|
| SPC outlooks | `https://www.spc.noaa.gov/products/outlook/day{1,2,3}otlk_{layer}.nolyr.geojson` | 200 | GeoJSON (`application/geo+json`) | D1 06/13/1630/20/01Z, D2 ~06/1730Z, D3 ~0730Z | 0.4–5 KB each today |
| Watches | `https://api.weather.gov/products/types/SAW` (list, newest first), then `https://api.weather.gov/products/{id}` → `productText` | 200; 36 products, latest 2026-12-07 | NWS API JSON wrapping a text bulletin | per issuance / cancellation | ~1 KB each |
| Watch context | same API, types `SEL` (public watch text), `WWP` (probabilities), `WOU` (county list), `SEV` | listed; only SEL / WWP used, best effort | text | as issued | — |
| MDs | index `https://www.spc.noaa.gov/products/md/`, pages `https://www.spc.noaa.gov/products/md/mdNNNN.html` | 200 (MD 2528 live today) | HTML, text in `<pre>` | as issued | — |
| Storm reports | `https://www.spc.noaa.gov/climo/reports/today.csv`, `yesterday.csv` (also `_filtered`) | 200, headers only today | CSV, three sections | rolling | — |
| LSR text (optional, later) | `https://api.weather.gov/products/types/LSR`, then `/products/{id}` | 200; 1200 listed, latest today | fixed-column text | per WFO product | — |
| ProbSevere v3 | `https://mrms.ncep.noaa.gov/ProbSevere/PROBSEVERE/MRMS_PROBSEVERE_YYYYMMDD_HHMMSS.json` | 200 | GeoJSON-ish JSON | ~2 min | 52 KB for 17 cells (~3 KB/cell) |
| ProbSevere listing | `https://mrms.ncep.noaa.gov/ProbSevere/PROBSEVERE/` (Apache index; `?C=M;O=D` = newest first) | 200 | HTML | — | 137 KB, ~790 files (~26 h retention) |

Checked and **not** usable:
- `https://www.spc.noaa.gov/products/watch/ActiveWW.kml` → 404. `ActiveWW.kmz` / `products/md/ActiveMD.kmz` → 200,
  but they are KMZ (zip + KML) and their timestamps were days old ("No Active Watches as of Mon Dec 7"), i.e. only
  rewritten on change. Not used (the SAW text products and MD pages replace them); no other fallback.
- NWS API product types for MDs: there is no `SWOMCD` type in the `api.weather.gov/products/types` list, hence the
  direct SPC pages in 1.3.
- `https://cimss.ssec.wisc.edu/severe_conv/probsev/` → 404. CIMSS is the research version anyway; NCEP's operational
  copy above is the one to use.
- ProbSevere on AWS (`noaa-mrms-pds` `CONUS/`): not there (only LightningProbability / WarmRainProbability prefixes).
- `mapservices.weather.noaa.gov/.../hazards/spc_mesoscale_discussion/MapServer` → 404 (the SPC outlook MapServer exists,
  but the GeoJSON files are simpler).
- NWS watches: `api.weather.gov/alerts/active?event=Tornado Watch,Severe Thunderstorm Watch` → 200, empty today. Watches
  are zone/county based (geometry normally null, `affectedZones` only), so they cannot draw the box. The app already
  gets them per point through `/api/alerts/point` (AlertRows, push).

Terms: SPC, NCEP and NWS data are US-government public domain. NOAA is the only runtime source: when a NOAA source
fails, the backend serves its last good copy (stale fallback, the same pattern as `backend/alerts.py`) and nothing
else. One server-side poll per 60–120 s with shared caches; generic User-Agent everywhere (as `alerts.USER_AGENT`),
no personal info.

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

### 1.2 Watches (NWS API text product SAW)

Flow: `GET https://api.weather.gov/products/types/SAW` lists products newest first (`@graph[]` with `id` and
`issuanceTime`; 36 listed today, latest 2026-12-07), then `GET https://api.weather.gov/products/{id}` → `productText`.
SAW is "Prelim Notice of Watch & Cancellation Msg (Aviation)": one product per watch issuance or cancellation. Products
are immutable, so cache them by `id` (LRU 64) and fetch only unseen ids within the last 36 h.

Sample (WW 724, `productText`):
```
WWUS30 KWNS 070303
SAW4
SPC AWW 070303
WW 724 TORNADO NC 070305Z - 071000Z
AXIS..50 STATUTE MILES EAST AND WEST OF LINE..
30NNW RDU/RALEIGH NC/ - 40SW SOP/SOUTHERN PINES NC/
..AVIATION COORDS.. 45NM E/W /26NNW RDU - 36NNW FLO/
HAIL SURFACE AND ALOFT..0.5 INCH. WIND GUSTS..60 KNOTS.
MAX TOPS TO 500. MEAN STORM MOTION VECTOR 24035.

LAT...LON 36257808 34817900 34818076 36257987

THIS IS AN APPROXIMATION TO THE WATCH AREA.  FOR A
COMPLETE DEPICTION OF THE WATCH SEE WOUS64 KWNS
FOR WOU4.
```
A cancellation has the form `WW 722 SEVERE THUNDERSTORM CANCELLED` (full text to be recorded in Phase 0).

Parse:
- Issuance day / time from the `WWUS30 KWNS DDHHMM` header; month and year from the API `issuanceTime`.
- `WW (\d+) (TORNADO|SEVERE THUNDERSTORM) <states> DDHHMMZ - DDHHMMZ`: watch number, type (→ `TOR` / `SVR`), state
  codes, and valid start / end. `DDHHMMZ` takes the issuance month; an end day below the start day rolls to the
  next month.
- `HAIL SURFACE AND ALOFT..0.5 INCH` → max hail (in); `WIND GUSTS..60 KNOTS` → max gust (kt); `MEAN STORM MOTION
  VECTOR 24035` → 240° at 35 kt; `MAX TOPS TO 500` (hundreds of ft) is not used.
- The `LAT...LON` box via the decoder in 1.2.1.
- `WW (\d+) (TORNADO|SEVERE THUNDERSTORM) CANCELLED` marks the number cancelled.
- Active watches = the latest issuance per watch number that is not cancelled and not past its end time.

Quirks:
- The box is SPC's 4-point approximation ("THIS IS AN APPROXIMATION TO THE WATCH AREA"), not the county union. The
  complete depiction is the WOU product; the NWS county list is also in the point alert (`/api/alerts/point`).
- SAW carries no PDS flag. "PARTICULARLY DANGEROUS SITUATION" appears in the SEL (public watch text) and WWP (watch
  probabilities: tornado / hail / wind per watch) products. v1 reads them best-effort for `pds` and the readout
  probabilities (Phase 1 spike: find the SEL / WWP product whose text names `WW 724`; WOU, the county list, and SEV
  are not used). When none is found, `pds` is false.
- The PIL suffix (`SAW4`) appears to be the watch number's last digit (724 → 4). Do not rely on it for matching.

#### 1.2.1 `LAT...LON` decoding (shared by SAW and MD)

- Take the whitespace-separated tokens after `LAT...LON`, across line breaks, while each token is exactly 8 digits;
  stop at the first token that is not.
- Each token is `LLLLOOOO`: latitude = `LLLL / 100`; longitude (west) = `OOOO / 100`, and when `OOOO / 100 < 50`
  it is 100 + that (`0123` → 101.23 W). Emit `[−lon, lat]`.
- Close the ring (append the first point when it differs from the last). Reject a ring with fewer than 3 distinct
  points.
- Examples: `36257808` → (36.25 N, 78.08 W); `34818076` → (34.81 N, 80.76 W); a constructed `32100123` → (32.10 N,
  101.23 W).

### 1.3 Mesoscale discussions (SPC pages)

MDs are not in the NWS API product list (no SWOMCD type). Source is SPC directly: the index
`https://www.spc.noaa.gov/products/md/` (HTML, links like `md2528.html`) and each
`https://www.spc.noaa.gov/products/md/mdNNNN.html`, whose `<pre>` block holds the text. Live example today (MD 2528):
```
   Mesoscale Discussion 2528
   NWS Storm Prediction Center Norman OK
   1021 AM CST Sat Dec 12 2026

   Areas affected...parts of upper Texas into  southwestern Louisiana
   coastal areas

   Concerning...Severe potential...Watch unlikely

   Valid 121621Z - 121815Z

   Probability of Watch Issuance...20 percent

   SUMMARY...Strong thunderstorm development, ...
```
The text continues with DISCUSSION and ends with a `LAT...LON` polygon in the 8-digit encoding (1.2.1).

Parse:
- Number from `Mesoscale Discussion NNNN`, `Areas affected...` (may wrap), `Concerning...`, `Valid DDHHMMZ - DDHHMMZ`
  (UTC; month and year from the date on the local issue line, e.g. "Sat Dec 12 2026"), `Probability of Watch
  Issuance...N percent` (may be absent), `SUMMARY...` paragraph, and the polygon.
- Unescape HTML entities inside `<pre>`.

Quirks:
- Cache the index ~2 min and fetch only new / unknown numbers (cap 10 per refresh). Drop MDs past their valid end.
  Treat a fetched page as immutable (not verified; if MDs are re-issued under the same number, cache active pages
  for 10 min instead).
- `Concerning...` is either "Severe potential...Watch unlikely" / "...Watch likely", or "Tornado Watch 187" for an
  MD about an existing watch, so `watchProbability` is often absent. The "watch likely" push rule (Section 4)
  uses `watchProbability ≥ 60` or `concerning` matching "watch likely".
- The index lists links only; a page that fails to parse is skipped and logged.
- SPC's 2025 intensity tags may appear as `MOST PROBABLE PEAK ...` lines in the discussion; unverified, not parsed
  in v1.

### 1.4 Storm reports (SPC report CSVs)

`https://www.spc.noaa.gov/climo/reports/today.csv` and `yesterday.csv` (also `_filtered` variants), 200. One file with
three sections, each preceded by its own header line:
```
Time,F_Scale,Location,County,State,Lat,Lon,Comments     (tornado)
Time,Speed,Location,County,State,Lat,Lon,Comments       (wind; Speed may be UNK)
Time,Size,Location,County,State,Lat,Lon,Comments        (hail; Size in hundredths of an inch, 125 = 1.25 in)
```
Today both files are headers only. Use the `csv` module (comments can contain commas and quotes); the section kind
comes from the header's second column (`F_Scale` / `Speed` / `Size`). Wind speed is taken as mph (unverified).

Time: `HHMM`, no date, in the convective-day convention: the SPC day runs 12Z to 12Z, so `today.csv` covers the
convective day that began at 12Z on its date `D` (the previous UTC date when now is before 12Z) and `yesterday.csv`
the day before.
- Convert `HHMM` on date `D` from the file's time basis to UTC (the owner's notes say CST / CDT, so use
  `America/Chicago` with DST; keep the basis as one constant).
- If the result is before `D` 12Z, add one day (so 0030 belongs to `D + 1`).
- The basis is unverified because the files are empty today. Phase 4 must check the first non-empty file against
  the matching NWS warning or LSR times.

Covers tornado / wind / hail only. Flood, flash flood, snow, ice and non-thunderstorm wind reports exist only in NWS
LSR text products (1.4.1).

#### 1.4.1 Optional later: LSR text (`LSR` products)

`GET https://api.weather.gov/products/types/LSR` (1200 listed, latest today), then `/products/{id}`: the standard
fixed-column Local Storm Report format. Parsing it is the optional Phase 4b: it adds flood-type and winter reports,
and is not a fallback for 1.4. No sample captured yet (record one in Phase 0 if 4b is scheduled).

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
| `GET /api/spc/active` | `api.weather.gov/products/types/SAW` + `/products/{id}`; SPC `products/md/` index + `mdNNNN.html`; optional SEL / WWP products for PDS and probabilities | SAW list 60 s, MD index 120 s; individual SAW products and MD pages cached by id (LRU 64) | watches + MDs, parsed (Sections 1.2, 1.3) |
| `GET /api/spc/md/{id}` | the cached SPC `products/md/mdNNNN.html` text | forever, LRU 64 | `id` validated `^\d{4}-\d{4}$` (year-number); current year only |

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
    id: str               # "2026-724" (year of issuance + number)
    number: int; type: Literal["TOR", "SVR"]; pds: bool = False   # pds from SEL / WWP text when found, else False
    states: list[str]
    issued: str; expires: str                    # UTC ISO, from the SAW valid times
    maxHailIn: Optional[float] = None; maxGustKt: Optional[float] = None
    motionDeg: Optional[int] = None; motionKt: Optional[int] = None   # "MEAN STORM MOTION VECTOR 24035"
    probabilities: Optional[dict[str, int]] = None   # tornado / hail / wind from WWP, optional (readout only)
    url: str              # https://www.spc.noaa.gov/products/watch/2026/ww0724.html
    polygons: list[list[list[list[float]]]]      # the SAW LAT...LON box

class SpcMd(BaseModel):
    id: str               # "2026-2528" (year + number)
    number: int; issued: str; expires: str       # issued = Valid start
    areas: str; concerning: str; summary: str
    watchProbability: Optional[int] = None       # "Probability of Watch Issuance...20 percent"; absent on some MDs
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
- Watches: latest issuance per watch number; drop cancelled ones and `expires <= now`; ignore SAW products older than
  36 h. A bulletin with no `WW` line or no `LAT...LON` is logged and skipped, never a failed response.
- MDs: drop `expires <= now`; fetch at most 10 unseen pages per refresh; one failing page skips that MD only.
- Stale fallback is per source (SAW list, each SAW product, MD index, each MD page, each outlook file, each report
  CSV): a failing NOAA source serves its own last good copy with `stale: true`, and nothing else. There is no
  secondary feed.

### 2.3 `backend/storm_reports.py`: `GET /api/storms/reports?hours=1..24` (default 3)

- Upstream keys: SPC `today.csv` and `yesterday.csv` (fetched concurrently), TTL 120 s each. `hours` is filtered
  locally, so every value shares the cache. A failing file serves its last good copy (stale), nothing else.
- Parse the three sections (Section 1.4), convert `HHMM` to UTC with the convective-day rule, and keep reports with
  `time` in `[now − hours, now + 5 min]`.
- Tornado, hail and wind only. Flood and other kinds come with the optional LSR text phase (4b), which extends `kind`.

```python
class StormReport(BaseModel):
    id: str               # first 12 hex of sha1(f"{time}|{lat}|{lon}|{kind}|{magnitude}|{place}"); the CSV has no ids
    kind: Literal["tornado", "hail", "wind"]
    magnitude: Optional[float] = None; unit: Optional[str] = None   # 1.25 "in", 58 "mph"; None when UNK
    rating: Optional[str] = None    # tornado F_Scale ("EF1"); None when UNK
    time: str             # UTC ISO
    lat: float; lon: float
    place: str            # "3 NW Kings Mountain Sta, Cherokee Co, SC" (Location, County, State)
    remark: Optional[str] = None    # Comments column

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
- Tests (`tests/test_spc.py`, `test_spc_parsers.py`, `test_storm_reports.py`, `test_probsevere.py`), with mocked httpx
  like `tests/test_alerts.py`. Fixtures are committed in `tests/fixtures/storms/` (only `*.grib2` / `*.gz` are
  git-ignored): JSON, text and CSV recorded from the live NOAA URLs (the WW 724 SAW text, a cancellation SAW, the
  MD 2528 page, outlook GeoJSON, a ProbSevere file) plus hand-built non-empty report CSVs (the live ones are
  header-only). Optionally, a one-time manual capture of an archived outbreak (e.g. 2024-05-06) from the Iowa
  Environmental Mesonet gives busy watch / MD / report fixtures; that is a fixture-capture step only and the app
  never calls it. Cover:
  - Parsers, `test_spc_parsers.py`, using the Section 1 samples as fixtures:
    - `LAT...LON`: 8-digit decode (`36257808` → 36.25, −78.08), longitude ≥ 100°W (`…0123` → −101.23), points
      wrapped over several lines, ring closing (open and already closed), stopping at the first non-8-digit token,
      and rejecting fewer than 3 distinct points.
    - SAW: all fields from WW 724, the cancellation line, an end time on the next day or the next month,
      missing hail / gust lines, latest issuance per watch number wins, expiry filter.
    - MD: the 2528 page (probability 20, "Watch unlikely"), a page without a probability line, HTML entities in
      `<pre>`, polygon decode.
    - Report CSV: three sections with their own headers, `UNK` speed / F_Scale, hail in hundredths, quoted commas in
      comments, a header-only file, and time conversion across the 12Z convective-day boundary.
  - Outlooks: nested categorical lookup, the empty `GeometryCollection`, `CIG` labels, the stale `sig*` skip, and
    keeping one layer's stale copy when its file fails.
  - Watches / MDs: stale copy served when one NOAA source fails (and nothing else), MD-id validation, MD text
    caching, unseen-page fetch cap.
  - Reports: kind mapping, the `hours` filter, stable ids.
  - ProbSevere: string parsing, unchanged-listing reuse, the 301 path, and the stale cutoff.
  - ETA vectors shared with Jest (3.7).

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
  stormReports.utils.ts    kind → color/shape, formatReport ("Hail 1.25 in · 3 NW Kings Mountain Sta · 4:50 PM")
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
  tornado ▼, hail ●, wind ■ (flood ◆ joins with the optional LSR text phase), with a 1.5 px halo using `theme.warningHalo`.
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
- Storm reports: SPC storm-report map convention: tornado `#FF0000`, wind `#0000FF`, hail `#00C000`. Flood (optional
  LSR text phase) uses NWS Flash Flood Warning `#8B0000` (the app's map FFW green `#00FF00` would collide with hail).
  Shape carries the type; color is secondary.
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
2. **Report** when the pin is snapped to one: "Hail 1.25 in · 4:50 PM (2 h ago)", then the place (location, county, state),
   then the comment (2 lines max).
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
2. **MD with watch likely** (default on with push): an MD covering the location with `watchProbability ≥ 60`
   (parsed from "Probability of Watch Issuance...N percent") or `concerning` matching "watch likely" (case-insensitive;
   "Watch unlikely" does not match). Once per MD id; not a warning, so not time-sensitive. Optional; ship after cells.
3. **Not proposed**: outlook upgrades (too chatty); LSR push (reports describe the past).

Rules stay pure functions in `push_rules.py` with unit tests. `push.py` gets a `_poll_storms(now)` step.
`build_message` grows a cell variant. Keep it outside the NWS loop so a ProbSevere outage cannot block warnings
(`try/except` + log).

---

## 5. Phases

Effort: S ≤ ½ day, M 1–2 days, L 3+ days. Models per `~/.claude/CLAUDE.md`.

| # | Phase | Effort | Depends | Model | Verification |
|---|---|---|---|---|---|
| 0 | `backend/upstream_cache.py` extraction (alerts.py behavior-preserving); `scripts/record_storm_fixtures.py` records the live NOAA samples (SAW list + products, MD index + page, outlook GeoJSON, report CSVs, a ProbSevere file) into `tests/fixtures/storms/` | S | — | Sonnet | `python -m pytest tests/test_alerts.py tests/test_push.py` unchanged; fixtures committed |
| 1 | `backend/spc.py` (outlooks, point, active, MD text) + the text parsers (`LAT...LON` decoder, SAW watch parser, MD page parser) + models + zod `spc.schema.ts` + `pnpm gen:types`. Parsers get their own unit tests (Section 2.5); about a day more than a GeoJSON-only version | M–L (2–3 d) | 0 | Sonnet | `tests/test_spc.py`, `tests/test_spc_parsers.py`; live: `curl localhost:8000/api/spc/outlooks`, `/api/spc/point?lat=29.7&lon=-94.5` (in today's MRGL area), `/api/spc/active` (MD 2528 today; watches empty until the next SAW), `curl -s https://api.weather.gov/products/types/SAW` to cross-check the newest watch |
| 2 | GL groundwork: `PolygonLayer` (from WarningsLayer, + dash + hatch), `StormReportsLayer` points (SDF), track-line support; WarningsLayer as a wrapper | M–L | — | **Opus** | `WarningsLayer.test.ts` + new geometry tests; pixel-identical warnings before/after (web, a day with warnings, or a fixture injected through the store); `gl_PointSize` on an iOS device build |
| 3 | SPC client: stores, Outlook / Watches / MD layers, Layers-panel rows, readout lines, `SpcMdScreen` + `app/spc-md.tsx`, AlertRows row model + SPC row, route params | M | 1, 2 | Sonnet | store / utils / AlertRows tests; `pnpm test:mobile`; screenshots 390×844 light + dark: dashboard with SPC row (fixture), radar with D1 cat + a recorded watch / MD fixture, readout |
| 4 | Storm reports: `backend/storm_reports.py` (SPC report CSVs) + zod + store + layer + snap-to-report readout + timeline filtering; confirm the CSV time basis against the first non-empty file | S–M | 2 | Sonnet | `tests/test_storm_reports.py`; Jest for kind mapping / formatting / snap; live: `curl 'localhost:8000/api/storms/reports?hours=24'` against `today.csv` on an active day; screenshots light / dark |
| 4b | Optional, later: LSR text parsing (`api.weather.gov/products/types/LSR` fixed-column parser) adding flood / flash flood / snow / ice / non-thunderstorm wind kinds, their marker shapes and filters. Not a fallback for Phase 4 | M | 4 | Sonnet | parser tests on recorded LSR products; live: compare counts against the SPC CSV for the tornado / hail / wind subset |
| 5 | ProbSevere: `backend/probsevere.py` + `cell_eta` + zod; client store, `StormCellsLayer`, ETA util (parity fixture), readout cell lines, AlertRows ETA row, `cell=` route param; confirm motion units (CIMSS docs + a 2 h track comparison) | L | 2, 3 | **Opus** (ETA + layer); Fable reviews ETA and parity | pytest + Jest on the shared ETA cases; live: overlay `/api/storms/cells` on the radar and check outlines sit on echoes at the live frame; screenshots light / dark with a synthetic cell aimed at the home location |
| 6 | Push: `stormCells` opt-in, `_poll_storms`, `CellState` rules, cooldown / suppression, MD-watch-likely; Locations screen switch | M | 5 | **Opus**; Fable reviews rules | `tests/test_push.py` extensions (dedup, escalation, cooldown, suppression, outage isolation); device dev build test with `POST /api/push/test` plus a fixture-driven dry run |
| 7 | Docs: `docs/MRMS.md` "SPC, reports and storm cells" section, root and app `CLAUDE.md` lines, `docs/GR2Analyst.md` status; deploy and check RSS (`sudo docker stats --no-stream`) | S | all | Sonnet | doc review; VM RSS delta < 50 MB |

Phases 1 and 2 can run in parallel. Ship order for value: 1+3 (SPC), then 4 (reports), then 5, then 6; 4b is
optional and later. Because it is December, verify Phases 3–5 with recorded fixtures (the SAW / MD samples in
Section 1, hand-built report CSVs, and ProbSevere files captured on a Gulf-coast thunderstorm day). Re-verify live
on the first active spring day; the first non-empty report CSV also settles the time basis (Section 1.4).

---

## 6. Risks

- **Seasonality**: no live watches or MDs to test against until spring. Fixtures cover parsing, not upstream format
  drift.
- **Text-bulletin parsing**: watches (SAW), MDs (HTML `<pre>`) and reports (CSV) are fixed-format text, not GeoJSON.
  Format drift or an unusual bulletin (long state lists, odd MD layouts, cancellations with extra text) breaks a
  parse. Mitigation: tolerant regexes, skip-and-log per product (a bad product never fails the response), a counter
  of unparsed products in the log, and parser unit tests on real samples (Section 2.5).
- **NOAA is the only source**: no secondary feed. An api.weather.gov or spc.noaa.gov outage means the last good
  copy with `stale: true` (expired watches / MDs are still filtered out). That is the accepted trade-off.
- **Report CSV time basis** is documented but unverified (the live files are header-only). The first non-empty file
  settles it (Phase 4).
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

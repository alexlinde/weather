# GR2Analyst-Inspired Radar Interpretation Features

**Status (2026-12-25): items 1–4 are done, 5 mostly, 6 not.** What is still missing against a pro desktop app is under
*Gaps* below. Written when the radar was a MapLibre/DOM
frontend; the file/function names below have been updated to the current stack (custom
three.js GL radar in `apps/mobile/features/radar/`, no MapLibre). The pipeline now
fetches all 33 altitude levels (km MSL, not tilt angles), serves the composite as its own tile
(`composite-raw`) and 20 levels via `levels-raw` for 3D/volume; there is no PNG tile
pipeline. See `MRMS.md` before designing against any level/atlas assumption here.

## Gaps against a pro desktop app (2026-12-25)

Data sources checked live that day (public buckets, no key).

| Gap | Source | Size | Notes |
|---|---|---|---|
| **Single-radar data: velocity, storm-relative velocity, dual-pol (CC, ZDR, KDP), lowest tilt at full resolution** | Level III `unidata-nexrad-level3` (`RGX_N0G_…` velocity 33 KB, `RGX_N0B_…` reflectivity 91 KB, ~3 min old); Level II `unidata-nexrad-level2` (~4 MB a volume) | L | The defining gap: rotation, wind, debris. Needs a radar-site picker, a polar renderer and a new decoder. Level III first: small files, already dealiased. |
| **SPC outlooks, watches, discussions; storm reports; storm cells with tracks and arrival times** | NOAA only | L, in phases | Fully designed, nothing built: `PLAN-storm-features.md`. Little to test against before spring. |
| **Lightning** | GOES GLM, `noaa-goes19` `GLM-L2-LCFA` (a ~340 KB NetCDF every 20 s); MRMS `LightningProbabilityNext30min` / `60min` | M | GLM locates flashes to ~10 km, not strike points. |
| **Low-level radar** (what falls near the ground) | our `volume.bin` + terrain; MRMS `SeamlessHSR` | M | `PLAN-cross-section.md`, item 4. Blind spots are marked (pin card, nowcast, slice). |
| **-20 °C level on the slice** (hail growth) | a model sounding | S–M | The freezing level is there. |
| **Past events** | `noaa-mrms-pds`, NEXRAD buckets | M–L | We keep about an hour. |
| **Ruler, range rings, county lines** | client; county shapes | S each | The slice line already shows length and direction. |

## Recommended features, in priority order

### 1. Cursor data readout (highest priority) — IMPLEMENTED

**Implemented as a tap readout** (see `MRMS.md` → *Tap readout*): a tap drops a pin, a 350 ms long-press then drag moves it (`useRadarGestures.ts`), and web also has a hover bar. It shows the value of the selected product in its display units, lat/lon, and distance/bearing from the selected location (`RadarReadout.tsx`, `RadarPinMarker.tsx`, `radarReadout.store.ts`; `RadarCamera.project()` for the marker, `RadarScene.sampleAt` for the value from the loaded tile bytes). There is no always-visible bottom bar and no altitude (in 2D and 3D the value is the strongest echo at any height). The original design notes follow.

GR2Analyst's readout bar is always visible at the bottom of the screen, showing the exact dBZ, lat/lon, and altitude under the mouse. This is the single most useful feature for interpretation — without it, the user is guessing from color alone.

**Implementation:** Pure frontend. On `mousemove`, project the cursor to lat/lon (the radar camera's screen-to-lat/lon unproject in `RadarCamera.ts` / `mercator.ts`), then sample the loaded radar tile bytes at that point and reverse the encoding (`dBZ = pixel / 2.0 - 30.0`, see `features/radar/colors.ts`; `decode.ts` fetches tiles as raw bytes, so retaining them CPU-side avoids GPU readback). Show a persistent readout bar at the bottom with: lat, lon, dBZ value, and current level (or "composite").

- Add a `readValueAt(lat, lon)` method to `RadarController`/`RadarScene` that reads from the current frame's tile bytes
- Add a readout bar to `features/radar/components/` next to `RadarControls`
- Wire pointer-move (web) / long-press (native) in `useRadarGestures.ts` to update it

### 2. Derived products: VIL and Echo Tops — IMPLEMENTED (as MRMS products)

**Implemented without any GPU computation:** MRMS publishes `VIL`, `EchoTop_18`, `MESH`, `RotationTrack60min`, `RadarOnly_QPE_01H` and `PrecipFlag` (rain / snow type) itself, so they are fetched and served as 2D layers (see `MRMS.md` → *Products*), not derived from our 33 levels. Rotation tracks are an MRMS proxy for rotation (max 0–2 km azimuthal shear); true velocity still needs NEXRAD Level II/III. The GPU/backend-derived designs below were not used and are kept for reference only.

GR2Analyst displays VIL (Vertically Integrated Liquid) and Echo Tops alongside reflectivity. These are the primary tools for assessing storm severity without dual-pol data:

- **VIL** = vertical integral of Z (converted from dBZ) through the column height. High VIL (>40 kg/m^2) indicates severe hail potential.
- **Echo Top** = maximum altitude where reflectivity exceeds 18 dBZ. Deep echoes (>40k ft) indicate strong updrafts.

**Implementation:** The 3D/volume tiles carry 20 levels (altitudes, not tilts); all 33 live in each frame's `volume.bin` on the backend, so products needing all 33 levels need backend work. Two approaches:

- **GPU-side (preferred):** Add new shader modes that operate on the same tile textures. Instead of `fmax`, the VIL shader converts each level's dBZ to Z (linear), integrates over the level height intervals, and maps the result to a VIL color scale. Echo Tops walks levels top-down and returns the height of the first level exceeding 18 dBZ.
- **Backend-side:** Add new tile endpoints (`/api/radar/vil/...`, `/api/radar/echotop/...`) that compute VIL/ET from the sparse grids and serve them as tiles. Simpler but slower and doesn't benefit from the existing tile pipeline.

GPU-side is better — it reuses the existing tile loading with zero new network requests, and the user can toggle between products instantly.

- Add VIL and Echo Top to `ViewMode` (`features/radar/types.ts`) and the mode bar in `RadarControls.tsx`
- Add VIL/ET color ramps to `features/radar/colors.ts` (VIL: green/yellow/red/purple, 0-80 kg/m^2; ET: blue/green/yellow/red, 0-60 kft)
- Add VIL and Echo Top GLSL fragments to `features/radar/shaders.ts` and wire them in `RadarScene.ts`

### 3. NWS warning polygon overlays — IMPLEMENTED

Implemented as `backend/alerts.py` (`GET /api/alerts/active`, `GET /api/alerts/point`; the planned `/api/warnings` became `/api/alerts/*`), `features/radar/WarningsLayer.ts`, the Warnings toggle in `RadarControls` and `features/alerts/` (banner, stores). It covers all alert types with polygons, not just TOR/SVR/FFW; Flash Flood Warning is green (#00FF00) for contrast on the dark basemap. See `docs/MRMS.md` (Warnings overlay). The original plan follows.

GR2Analyst prominently displays active NWS warnings (tornado, severe thunderstorm, flash flood) as colored polygons on the map. This is critical context — the whole point of looking at radar is often to see what's happening relative to warnings.

**Implementation:**

- Fetch active warnings from `https://api.weather.gov/alerts/active?area=US&event=Tornado%20Warning,Severe%20Thunderstorm%20Warning,Flash%20Flood%20Warning` (returns GeoJSON).
- Render the polygons as an overlay in `RadarScene.ts` (projected with the Web-Mercator camera) with standard NWS colors (red = TOR, orange = SVR, green = FFW).
- Refresh every 60 seconds. Toggle on/off from the control panel.
- Add a small warnings summary badge showing active count.

- Backend: proxy through a new endpoint `/api/warnings` in `backend/main.py` (avoids CORS issues with api.weather.gov and gives native the same path)
- Frontend: add a "Warnings" toggle in `RadarControls.tsx` and an overlay layer in `features/radar/`

### 4. Vertical cross-section tool — IMPLEMENTED

GR2Analyst's cross-section lets you draw a line across a storm and see reflectivity in a height-vs-distance plane. This is the primary way to assess storm structure (overhang, bounded weak echo region, etc.).

`GET /api/radar/cross-section/{ts}.bin` serves it from a 33-level volume stored per frame. The original idea here, sampling the stored level grids, doesn't work: only 8 of the 33 levels are stored, with nothing between 4, 7, 10 and 19 km. In the app: a line dragged on the map, a panel with terrain and blind areas, and the slice standing on the map in 3D. Design: `docs/PLAN-cross-section.md`; format: `docs/MRMS.md` (Volume and cross-section).

### 5. Distance / bearing measurement tool — PARTLY IMPLEMENTED

The readout card shows distance and bearing from the selected location to the pin, and the vertical slice line shows its length and direction (up to 300 km). There is no separate ruler.

GR2Analyst has a ruler tool for measuring distances. Simple but frequently used (e.g., "how far is that hook echo from town?").

**Implementation:** Pure frontend. Click two points, show distance (km/mi) and bearing using the Haversine formula. Draw a geodesic line on the map.

- Add a "Measure" button to `RadarControls.tsx`
- Capture taps in a measurement mode via `useRadarGestures.ts`
- Display result in a small tooltip or the readout bar

### 6. County / political boundaries toggle

GR2Analyst shows county lines prominently because NWS warnings are issued by county. The raster basemap shows them faintly, but a dedicated high-contrast county boundary layer would help.

**Implementation:** Add a toggleable line overlay in the GL scene sourced from public US county boundaries data (GeoJSON, or vector tiles rasterized like the basemap). Style with thin white/gray lines.

---

## What to skip (for now)

- **Velocity / dual-pol products (ZDR, CC, KDP):** Requires individual radar site data (Level-II or Level-III), not MRMS. Completely different data pipeline. Major architectural change.
- **Storm cell tracking / IDs:** MRMS publishes tracking products but they're a different format. Large scope.
- **Hail size (MESH):** ~~needs a temperature profile~~ — wrong: MRMS publishes MESH directly. Implemented (see *Products* in `MRMS.md`).
- **Rotation / velocity:** MRMS's 60-minute rotation track is implemented as a proxy for rotation. True radial velocity and storm-relative velocity still need NEXRAD Level II/III.
- **Storm Relative Motion:** Requires velocity data.

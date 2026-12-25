# Plan: vertical cross-section (and what the 33-level volume changes)

**Status (2026-12-25):** Phase 1 (backend, terrain included) implemented. Phase 2 (app) not started. The knock-on changes
below are proposals. Expands `docs/GR2Analyst.md` item 4; `docs/MRMS.md` is the source of truth for what is built.

Draw a line on the radar map and see reflectivity on the vertical plane above it: storm tops, overhang, weak-echo regions.

## Why a new store

A frame keeps 8 of the 33 MRMS levels, with nothing between 4, 7, 10 and 19 km. A slice from those 8 stretches a 10 km
storm top to over 14 km and smears the mid levels, which is what a cross-section is for.

| Source | Measured (frame 20261208-224842, 11 MB raw, M3 Pro) |
|---|---|
| 8 stored levels | free, misleading |
| Decode the raw GRIB2 per request | ~2.9 s of decoding per frame |
| **`volume.bin` written during the frame build** | 9.4 MB per frame, +0.4 s per build (+1.2 s CPU), same peak RSS; 5–9 ms per request |

It also keeps what the pipeline used to drop: MRMS marks "covered, no echo" (-99) and "no radar sees this" (-999)
differently, and the frame grids fold both into "no data".

## Phase 1: backend (done)

- `backend/volume.py`: one chunked file per frame, all published levels, written in the decode slot. Newest 32 frames.
- `GET /api/radar/cross-section/{ts}.bin?lat1=&lon1=&lat2=&lon2=&v={rev}`; `has_volume` in `/timestamps`.
- Terrain: `GET /api/radar/terrain` gives the ground height at the slice's columns, from a static 0.01° grid
  (`backend/terrain_conus.png`). Moved up from Phase 3: home is in the mountains.
- A volume failure never fails the frame. Frame grids are byte-identical with and without it (6 frames compared); a
  296 km slice matches the raw GRIB2 at every cell.
- Frames built before the deploy have no volume (404), so the loop fills in over about an hour.
- **Check after deploy:** build time and RSS on the 2-vCPU VM, and file size on an active day. Size follows the raw
  data, so about 45 MB per frame / 1.4 GB in all is expected, not measured.

## Phase 2: app

- **Line:** Slice button in `RadarButtonColumn`, "Slice from here" on the pin card. Tap two points, then drag an end or the
  whole line. Handle drags go through `RadarGestureController` (like the pin drag). Highest risk: test on a phone.
  The overlay is projected with `RadarCamera.project()`, inside `mapRef` so a shared image includes it.
- **Panel:** at the bottom, over the timeline. The slice is an extra quad pass in the existing GL context (a second
  context costs memory; the color ramp is already there); axes and labels are react-native-svg on top. Fixed height.
- **Heights:** use `X-Heights-M`, never a fixed list. Interpolate between two levels only when both have echo, else take the
  nearest. Byte 1 = hatched above the ground. Ground = solid fill from `/api/radar/terrain`, one request per line. Height axis kft MSL (as Echo Tops), distance in the user's units.
- **Loop:** only the shown frame while dragging, the other frames on release, through `RequestLimiter`.
- **Readout:** touch the slice for dBZ, height above sea level and above ground, and distance, with a marker on the map line.
- Reflectivity only, whatever product the map shows. Help section (with the terrain attribution, `docs/MRMS.md`), minor version bump.

## Phase 3: later

Slice curtain in the 3D view, freezing / -20 °C lines.

## What else the volume changes

Measured on one winter frame; repeat on a deep convective day before choosing numbers.

1. **3D and Volume views have the same distortion as the 8-level slice.** Rebuilding each echo column from the stored
   levels, against all 33:

   | Levels | Mean error | False echo | Missed echo |
   |---|---|---|---|
   | current 8 | 3.7 dB | 9 % | 10 % |
   | best of two other sets of 8 | 3.2 dB | 6 % | 7 % |
   | 12 | 2.2 dB | 5 % | 5 % |
   | 16 | 1.2 dB | 4 % | 3 % |

   Another set of 8 hardly helps; 16 does, but doubles an atlas tile to 1 MB. Desktop first; phones need a GPU memory check.
2. **The 8 display grids can go.** Reading 8 levels' chunks from the volume takes ~5 ms for a z4-sized area against ~27 ms to
   render the tile today (read time only, not a finished tile). They are ~86 of the ~145 MB a frame takes in RAM on an
   active day, and the lazy-grid logic in `cache.py` exists only for them. Do this with item 1; carry-forward
   (`_fill_from_recent`) must move to the volume too.
3. **"No echo" is not always "nothing there".** A blind spot reads "No echo" on the pin, and the nowcast counts it as dry:
   it says "No radar coverage here" only off the grid. Winter storms over the Sierra can stay below the beam. Return the lowest
   covered level at the point, above ground (terrain is there now; Truckee: lowest covered level 2.75 km MSL, about 1 km
   above ground), and say so in the pin card and nowcast.
4. **The map can show rain that may not reach the ground.** The composite is the strongest echo at any height. Of the cells at
   20 dBZ or more, 10.6 % have under 5 dBZ at the lowest level radar sees there. The nowcast treats composite ≥ 20 dBZ as
   precipitation at the ground. Candidate: a lowest-altitude reflectivity layer, then a nowcast hindcast against it.
5. **Profile at the pin.** Equal end points already return the column above one point: echo top and height of the strongest
   echo in the pin card, for one small request.

Unchanged: 2D tiles, motion, products, alerts, push, and older app versions.

**Suggested order:** Phase 2, then 3 (coverage wording, small and about trust), then 1 + 2 together, then 5, then 4.

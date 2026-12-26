# Plan: vertical cross-section (and what the 33-level volume changes)

**Status (2026-12-25):** Phase 1 (backend, terrain included) deployed. Phase 2 (app) released as iOS 1.5.0. The knock-on changes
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
- **On the VM (quiet winter day):** frame build 11.7 s → 13.6–14.7 s, 19 MB per frame (~0.6 GB for 32). Still to check:
  file size on an active day (size follows the raw data; ~45 MB per frame / 1.4 GB in all expected).

## Phase 2: app (done)

How it works: apps/mobile/CLAUDE.md (Vertical slice). Changed from the plan:

- **SVG, not a GL pass.** The map's GL view lies under the whole screen, so a slice drawn in it would have to follow the panel's
  position and miss its rounded, translucent background. A real 230 km storm slice is 15 paths / 9.5 k characters, built in
  2–6 ms on a Mac. If playback stutters on an older phone, this is the first thing to look at.
- **The line appears ready to drag** instead of asking for two taps: one step less, and taps keep dropping the pin.
- The shared image has the panel too, in the same place as on the screen.

## Phase 3: later

The slice standing in the 3D view is built (`SectionWall.ts`). So is the freezing level (`freezing.py`, dashed on the panel). Left: the -20 °C line, both on the 3D wall, raised terrain in 3D.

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

   On live winter storms (2026-12-25, 17:20Z; W–E slices every 0.2°, linear blend between levels):

   | | Echo columns | 8 now: error, missed | 12 | 16 |
   |---|---|---|---|---|
   | Sierra | 195 | 7.1 dB, 37 % | 2.5 dB, 11 % | 2.0 dB, 8 % |
   | Oregon / Washington | 3104 | 4.2 dB, 20 % | 2.5 dB, 11 % | 2.0 dB, 8 % |
   | Maine | 4697 | 3.6 dB, 14 % | 1.9 dB, 8 % | 1.1 dB, 4 % |

   Another set of 8 hardly helps; 16 does, but doubles an atlas tile to 1 MB. Desktop first; phones need a GPU memory check.
   **Built in 1.6.0 (2026-12-25) with 20 levels.** Tiles are trimmed above their highest echo and get coarser with distance, which pays for
   the extra levels: phone memory stays where it was. Numbers: MRMS.md, *3D tiles on the client*. More levels need a phone GPU check first.
2. **The 8 display grids can go.** (1.6.0: no longer kept in RAM; still written to disk for `atlas-raw` until older builds are gone.) Reading 8 levels' chunks from the volume takes ~5 ms for a z4-sized area against ~27 ms to
   render the tile today (read time only, not a finished tile). They are ~86 of the ~145 MB a frame takes in RAM on an
   active day, and the lazy-grid logic in `cache.py` exists only for them. Do this with item 1; carry-forward
   (`_fill_from_recent`) must move to the volume too.
3. **"No echo" is not always "nothing there".** A blind spot reads "No echo" on the pin, and the nowcast counts it as dry:
   it says "No radar coverage here" only off the grid. Winter storms over the Sierra can stay below the beam. Return the lowest
   covered level at the point, above ground (terrain is there now; Truckee: lowest covered level 2.75 km MSL, about 1 km
   above ground), and say so in the pin card and nowcast.
   **Built (2026-12-25):** `coverage.py`; rule and numbers in MRMS.md, *What radar can't see*. The same evening the home station
   measured 0.02 in in an hour under a Winter Storm Warning with nothing on radar.
4. **The map can show rain that may not reach the ground.** The composite is the strongest echo at any height. Of the cells at
   20 dBZ or more, 10.6 % have under 5 dBZ at the lowest level radar sees there. The nowcast treats composite ≥ 20 dBZ as
   precipitation at the ground. Candidate: a lowest-altitude reflectivity layer, then a nowcast hindcast against it.
5. **Profile at the pin.** Equal end points already return the column above one point: echo top and height of the strongest
   echo in the pin card, for one small request.

Unchanged: 2D tiles, motion, products, alerts, push, and older app versions.

**Suggested order:** Phase 2, then 3 (coverage wording, small and about trust), then 1 + 2 together, then 5, then 4.

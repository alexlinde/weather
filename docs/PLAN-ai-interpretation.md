# Plan: AI interpretation (slice suggestions, radar reads, briefing)

**Status (2026-12-25): phases 1 to 3 (no model) built; what was built differs in places, see `docs/MRMS.md` (Slice facts,
Suggested slices): facts travel in the slice's `X-Facts` header, no separate line check, stricter rules against clutter.
The phases with a model are approved but not started: they need the owner's API key (phase 0).** Owner's request: "LLM/AI interpretations of the
conditions and map layers, including recommending or testing slices and interpreting what is shown."

Assumed to exist when this starts (built in parallel, uncommitted in the working tree on 2026-12-25, names may change):
the lowest height radar covers at a point (`backend/coverage.py`, `/api/radar/coverage`), the freezing level along a slice
(`backend/freezing.py`, `/api/radar/freezing-level`) and a rain / snow layer from PrecipFlag.

## Recommendation

1. **Code measures, the model words it.** Every number, every detected feature (echo top, overhang, bright band, blind
   zone, suspected artifact) and every candidate slice comes from deterministic code on the 33-level volume. The model gets
   that fact sheet, picks the 2 to 4 facts that matter and writes them up. It never sees coordinates, never types a number
   (it writes `{placeholders}` the server fills in) and never decides that a phenomenon is present.
2. **Ship the deterministic half first, with no model at all:** suggested slice lines and a row of fact chips on the slice.
   It is free, instant, useful on its own, and it is the part every later check depends on.
3. **Then three model features, in this order:** read of the open slice, read of the map in view ("what am I looking at"),
   and a briefing for the selected location. All run **only on a tap**, never on load, on a timer or in a push.
4. **Model picks among tested slices; it does not drive the search.** The search space is small enough to test
   exhaustively in code (about 250 lines in well under a second). A tool-using model would be slower, dearer and less
   predictable for the same result.
5. **Numbers only at launch, no image.** A statement taken from a picture cannot be checked against the data. The image
   is an eval arm to try later, not a launch feature.
6. **No token streaming to the phone.** Text is checked before it is shown, so it arrives whole. The fact chips show at
   once; the text follows in a few seconds, or instantly from the per-frame cache.
7. **Cost:** about $8 to $20 a month on Claude Opus 5.6 at realistic use, about half on Sonnet 5.6, under $1 on Haiku 5.5,
   behind a hard monthly cap (section 6). The eval decides which model ships.

**Main risk:** confident, plausible meteorology the data does not support. The live samples below show how close that
is: of three of the strongest pixels on the national map when this was written, two were almost certainly not storms.

### Verified and assumed

| Verified (2026-12-25 / 26) | How |
|---|---|
| A slice costs a few ms on the VM | 36 live 80 km slices: median 23 ms from TLS-ready to first byte, one network round trip included (docs say 5 to 9 ms on an M3) |
| Truckee blind zone | Live slice at 39.33°N: ground 1,803 m, lowest covered level 2,750 m MSL, so the lowest ~950 m (3,100 ft) is unseen |
| Strong pixels are often not storms | Live, 00:18Z, I sliced the 1st, 3rd and 4th strongest pixels of the national overview. A 48 dBZ one in the North Cascades is 2 levels thick, ~3 km wide, on the coverage edge on Mt. Baker; a 45.5 dBZ one near Cheyenne is one level thick, 290 m above ground. Neither looks like precipitation (my reading of the slices, not confirmed otherwise). Only the Washington coast one (52 dBZ) was a shower. Also 7 to 8 dBZ speckle at 17 to 19 km |
| No endpoint has authentication | `backend/main.py`, `push.py`, `basemap.py`: per-IP limits only |
| NOAA keeps old MRMS volumes | `noaa-mrms-pds` lists `MergedReflectivityQC_00.50/20240521/` (a tornado-outbreak day); one level and one date checked |
| Prices, model IDs, vision tokens, structured output, cache minimums, spend limits | Claude docs (pricing, models overview, vision, structured outputs, prompt caching, rate limits, workspaces), read 2026-12-25 |
| NWS forecast discussions are available | `api.weather.gov/products/types/AFD/locations/REV`: 16 products, newest 20:14Z |

| Assumed (measure before relying on it) | Where it is settled |
|---|---|
| Token counts (system ~2,500, fact sheet ~1,300 to 2,200, output ~600 with thinking) | Phase 5: `count_tokens` and `usage` on real requests |
| Model latency of 2 to 6 s | Phase 5: 10 timed calls (paid, a few cents) |
| Block read of one storm from `volume.bin` in 5 to 20 ms on the VM | Phase 2 |
| Feature thresholds (overhang, bright band, artifact rules) | Phase 4 case bank and a radar-literate reviewer |
| The `anthropic` Python SDK runs on Python 3.15 | Phase 5, before anything else |
| Use: ~5 people, ~800 reads a month | Usage log after launch |

---

## 1. Features

Ranked by value against risk.

| # | Feature | Model? | Where on a phone | When it runs |
|---|---|---|---|---|
| 1 | **Suggested slices** and **line check** | No | Slice button: the line still opens as today; up to 3 chips sit in the slice panel header ("Strongest core", "Across the band", "Over Truckee, across the crest"). A tap moves the line. With a line already drawn, one chip appears only when a clearly better line is nearby ("Through the core: +14 dBZ") | On opening the slice and on a new frame; per frame and view, cached |
| 2 | **Slice fact chips** | No | One row under the slice plot: `Top 13 kft` `Max 52 dBZ at 2.5 kft` `Lowest beam 3.1 kft AGL` `Bright band 6.5 kft` `Artifact?` | With every slice, same request cycle as the slice |
| 3 | **Slice read** | Yes | "Read" button in the slice panel header (`radar-section-read`). Text block under the chips, at most 4 tagged lines; tap for the facts behind it | Tap only. Tied to the frame shown; greyed with "Read is for 4:06 PM" when the frame changes; "Update" runs it again |
| 4 | **Map read** ("what am I looking at") | Yes | The "product · mode" label in `RadarTopBar` becomes a button; with a pin, a "Read" action in the pin card. Result in a bottom sheet (popover from 768 px, like `RadarLayersPanel`). No new button in the column, which is full | Tap only, for the frame and view shown |
| 5 | **Briefing** | Yes | An icon in `LocationHeader` next to the alert pill opens a sheet (`/brief`, a reading surface). Nothing added above the fold | Tap only; one result per place per 15 min, shared |

Dropped, with reasons:

| Idea | Why not |
|---|---|
| Free chat ("ask the radar") | Open questions can't be checked against a fact sheet, and cost per session is unbounded. Possible later on the same fact builders as tools (Phase 9) |
| The model drives the slice search with tools | See Recommendation 4. Several model round trips of 1 to 3 s each to do what code does in under a second |
| A briefing on every dashboard load, or AI-written push text | Cost with no reader, and a push that paraphrases a warning is exactly what must not happen |
| AI summary of a warning on the alert screen | NWS text stays verbatim |
| Interpretation from a screenshot alone | Nothing to check it against |
| Amounts or timing of its own ("6 in by morning") | It may only quote NWS hourly and the nowcast, with the source named |
| AI text inside shared pictures | Out of context it reads as official. Hidden with `useCaptureHide()` |

### What each looks like

The slice texts use numbers from the live slices in the appendix; the map read and the briefing are made-up examples.
None of it is model output.

**1 + 2. Suggestions and chips (no model).**

```
Slice  A–B 50 mi · 045°  · 4:18 PM            [Strongest core] [Over home ⟂ crest]
[plot]
Top 13 kft · Max 52 dBZ at 2.5 kft · Lowest beam 1.6 kft AGL · No overhang
```

**3. Slice read**, a shallow coastal shower:

```
Read · 4:18 PM frame · AI, not an official forecast
SEES   Strongest echo 52 dBZ is at the bottom of the slice, 2,500 ft up, 27 mi from A. Nothing above 13,000 ft.
MEANS  Low-topped shower: reflectivity weakens steadily with height, no overhang, no elevated core.
LIMIT  The lowest radar level here is 1,600 ft above the surface. What reaches the ground isn't measured.
```

The same button on the North Cascades line:

```
SEES   One echo, 48 dBZ at 11,500 to 13,000 ft: two levels thick, about 2 mi wide, on the edge of radar coverage
       above an 8,100 ft ridge.
MEANS  Likely a terrain return, not precipitation. Nothing else on this line.
```

And on a quiet day across the Sierra: `SEES No echo on this line.` `LIMIT Over the pin the lowest radar level is 9,000 ft,
3,100 ft above the ground. Shallow snow below that would not show.`

**4. Map read**, echo tops layer:

```
Echo tops: the highest level with at least 18 dBZ. Colors are height, not intensity.
SEES   Tallest in view 13 kft, 38 mi W of the pin. Most tops are under 10 kft.
MEANS  Shallow showers. A slice through the tallest one shows it.          [Slice: Strongest core]
LIMIT  East of the crest radar starts 3,000 ft or more above ground, so low tops there are missed.
```

The first line is fixed text per product (from the Help screen), not model output.

**5. Briefing**, home on a winter afternoon:

```
Truckee · 4:18 PM · AI summary of the sources below, not an official forecast
[Winter Storm Warning · until Sat 4 AM]          ← the app's own alert row, not model text
STATION  28°F, calm, no precipitation in the last hour.
NWS      Snow likely from 10 PM (60%), 2 to 4 in by 7 AM.
RADAR    Nothing within 150 mi. Radar starts 3,100 ft above Truckee, so light snow can arrive unseen.
Sources: KCATRUCK306 4:11 PM · NWS REV 2:46 PM · MRMS 4:15 PM          [useful] [wrong]
```

Every line carries its source tag, so nothing reads as the app's own forecast.

---

## 2. Who does what

| Step | Code | Model |
|---|---|---|
| Find cells and bands, propose and test slice lines, rank them | all | none |
| Measure: tops, maxima, heights, distances, coverage floor, terrain, freezing level, trends | all | none |
| Decide a phenomenon is present (overhang, bright band, virga, artifact) | all, as flags | none |
| Choose which facts matter, order them, word them | | all |
| Connect sources (station says dry, radar is blind, NWS says snow at 10) | | all |
| Recommend one of the tested lines | supplies ids | picks an id |
| Units, times, place names | all (placeholders filled per user) | none |
| Decide whether a warning applies, and show it | all | none |

### Finding and testing slices (`backend/ai/candidates.py`)

Search area: the visible map, at most a 400 km box. Inputs: the frame's composite (in RAM), its `volume.bin`, terrain, the
nowcast's motion model (10 to 30 min baselines; the 2-min animation fields are too coarse), PrecipFlag, warnings.

1. **Cells:** composite ≥ 35 dBZ, connected regions, at least 4 cells, artifact suspects removed; keep the top 6 by
   maximum and area. **Bands** (winter, stratiform): ≥ 20 dBZ (15 where PrecipFlag says snow), at least 100 km².
2. **Lines per cell,** through the strongest tenth of it: along its motion, across its motion, along and across its long
   axis; for the top 2 cells also a sweep of 12 angles × 3 offsets. Length = the cell's extent on that line + 15 km each
   side, 30 to 150 km.
3. **Lines per band:** across it at the point nearest the location; along the flow through the location.
4. **Place lines,** always, echo or not: through the location or pin along the flow, and along the steepest terrain slope
   within 50 km ("across the crest"). On a quiet Sierra day this is the slice worth looking at.
5. **The user's own line,** for the line check.

Testing: **one block read per cell** (`VolumeReader.read_grid`), then every line is sampled from that block in memory and
its features computed. Score, starting weights (to be tuned on about 30 pairs where the owner picks the better line):

| Part | Weight | Measure |
|---|---|---|
| Core | 0.30 | maximum dBZ, 35 → 65 |
| Depth | 0.20 | 18 dBZ top above ground, 3 → 15 km |
| Structure | 0.20 | the largest of overhang length, bright-band score, tilt |
| Relevance | 0.15 | within 50 km of the location or pin, or under a warning polygon |
| Visibility | 0.15 | share of echo columns that radar covers to within 1 km of the ground |
| Penalties | | under 10 % of the line has echo; near-duplicate of a better line (midpoints within 10 km, angles within 20°) |

**Budget:** 6 cells + 6 place lines, about 250 lines. Expected 5 to 20 ms per block read and under 0.1 ms per line: target
150 ms, deadline 300 ms (return the best so far). One computation at a time, in a worker thread, so it never takes both
cores from a frame build (14 s of every 2 min on the VM). Cached per frame rev and view bucket.

### Features (`backend/ai/facts_slice.py`), provisional thresholds

| Feature | Rule |
|---|---|
| Echo top (18 / 30 / 50 dBZ) | highest level at or above the threshold, continuous from below with at most one level missing |
| Core | maximum dBZ, its height MSL and above ground, its distance from A |
| Overhang | ≥ 40 dBZ with < 20 dBZ in covered cells at least 1.5 km below it, over at least 3 km of the line |
| Tilt | shift of the ≥ 40 dBZ centre between the lowest 3 km and 5 to 8 km |
| Bright band | stratiform columns only: a maximum within 750 m of the freezing level, at least 4 dB above the levels 0.5 to 1 km over and under it, in 60 % of columns over 10 km |
| Aloft only (virga?) | ≥ 20 dBZ aloft and < 5 dBZ at the lowest covered level, only where that level is within 1 km of the ground |
| Below the beam | lowest covered level above ground: at the place, minimum, median |
| Terrain return suspect | at most 2 levels thick and 3 km wide, touching "no coverage" or within 500 m of the ground, no echo beside it |
| Speckle | under 10 dBZ above 15 km, isolated: dropped |
| Provenance | frame age, `native_levels` of 33, whether the frame is the newest |

Not claimed at all: a bounded weak-echo region (a few km wide; the 1 km mosaic smooths it away), rotation, wind, hail on
the ground. `facts_view.py` (viewport: maxima and where, area over thresholds, cell count, motion, 30-minute trend,
product values, warnings in view, share of the view that is blind low down) and `facts_point.py` (column above a point)
follow the same pattern.

---

## 3. What the model receives and returns

**Input: a fact sheet as JSON, nothing else.** No image, no coordinates, no place names, no station ids. Each fact has an
id, a value in SI, and flags are booleans. A coarse grid (17 heights × 32 distances of maximum dBZ, with `xx` for no
coverage and `##` for ground) gives the shape in a form that can still be checked. Cut-down example:

```json
{"kind": "slice", "frame": {"age_min": 3, "is_latest": true, "native_levels": 33},
 "line": {"length_km": 80, "bearing_deg": 45},
 "facts": {"max_dbz": 52, "max_height_m": 750, "max_dist_km": 42.7, "top18_m": 4000,
           "echo_fraction": 0.44, "lowest_beam_agl_m": {"at_max": 500, "median": 500}},
 "flags": {"overhang": false, "bright_band": false, "aloft_only": false, "terrain_return_suspect": false,
           "shallow_convection": true},
 "alerts": [], "candidates": [], "grid": ["4000 .. .. 15 27 18 ..", "…"]}
```

**Output: structured JSON** (`output_config.format`; one fixed schema for all three kinds, so its compilation stays
cached; the schema language has no length limits, those are check 7):

```json
{"headline": "Low-topped shower",
 "statements": [{"tag": "sees", "text": "Strongest echo {max_dbz} is at the bottom of the slice, {max_height_m} up…",
                 "facts": ["max_dbz", "max_height_m", "max_dist_km"], "claims": []},
                {"tag": "means", "text": "Low-topped shower: …", "facts": ["top18_m"], "claims": ["shallow_convection"]}],
 "suggest": null, "abstain": null}
```

**Checks before anything is shown** (`backend/ai/verify.py`, pure code):

1. Valid JSON, `stop_reason` is `end_turn`.
2. Every placeholder names a fact in the sheet and is listed in `facts`.
3. No digit, and no number word before a unit, outside a placeholder. The server fills placeholders in the reader's
   units and time zone, so **a wrong number is impossible by construction** and one cached text serves every unit setting.
4. Every `claims` id has its flag set. Phenomenon words in the text ("bright band", "overhang", "virga", "hail") need the
   matching claim.
5. Banned words: velocity, rotation, tornado, hook, debris, wind speed (unless a fact carries it); reassurance ("no threat",
   "safe", "nothing to worry"); advice ("you should"); forecasts in its own voice ("will", "expect" without a source tag).
6. Required content: no echo at a place inside a blind zone needs a `limit` line with the coverage fact; a frame over 10
   min old or with fewer than 33 native levels must be stated; an artifact flag must be mentioned.
7. At most 4 statements of 220 characters.

A failure gets one retry with the errors listed; a second failure shows the chips alone. If placeholders make the prose
stilted in the eval, the fallback rule is "every number in the text must equal a cited fact after rounding".

**What the system prompt holds** (frozen, cached, versioned as `PROMPT_VERSION`): audience (a radar-literate user; dense);
a data card (MRMS is a 1 km mosaic of ~180 radars at 33 heights in km MSL, about 2 min apart and 2 to 3 min old; no
velocity and no dual-pol; "no echo" is not "no coverage"; "rotation" is a 60-minute shear track; QPE is radar only); the
claim list with its preconditions; the output rules; 4 to 6 worked examples.

**Why no image.** An 1,092 × 546 px slice costs only 780 tokens (⌈w/28⌉ × ⌈h/28⌉), so cost is not the reason. Anything the
model takes from the picture alone bypasses checks 2 to 6. Phase 9 tries facts + image against facts alone on the case
bank and adopts it only if judged quality rises and unsupported statements do not.

---

## 4. Safety

**Warnings.**

- The app renders active alerts itself, from NWS data, above any AI text. The model receives only `event`, `onset`,
  `ends` and whether the alert covers the place, never the alert's text, and may refer to it by placeholder only.
- **Briefing:** when a storm-based warning (the `POLYGON_EVENTS` list) or an Extreme-severity alert covers the place, no
  briefing is generated. The sheet shows the alert and its NWS instruction text verbatim.
- **Radar reads** under a warning still run (they describe structure, for a user who asked), with the alert row pinned
  above, the reassurance list enforced, no trend wording about the warned storm, and a fixed last line: "A {event} is in
  effect here until {time}. Follow NWS instructions." Suppressing these too is question 4.

**Not an official forecast.** Fixed label on every result; a source tag on every line; present-tense description of data,
no advice; future statements only as quotes of NWS hourly or the nowcast; never in shared pictures; the alert detail
screen is untouched.

**Missing or stale data: show less, never guess.**

| Condition | Behavior |
|---|---|
| No frame, or the newest is over 15 min old | No radar read: "Radar is 22 min old, no interpretation" |
| Frame without a volume | Map read works, slice read does not |
| A paused, older frame | Read is for that frame, its age in `warning` color and in the text |
| Station over 30 min old, NWS grid stale, nowcast missing | That source is left out and named as missing |
| Outside coverage, or the whole column is blind | One fixed sentence, no model call |
| No echo anywhere on the line or in view | Fixed sentence plus the coverage fact, no model call |

**Prompt injection.** The model has no tools, no secrets and no memory, and its output must pass the checks above, so a
successful injection can at worst produce text that still cites real facts. On top of that, free text is kept out:

| Source of text | Sent to the model? |
|---|---|
| Alert headline, description, instruction, area | No. Event name from a fixed list (unknown → "Other alert"), times |
| Station name and neighborhood (typed by station owners), station id | No. The app shows them |
| Saved-location names (typed by users), reverse-geocoded places | No. The model writes `{place}` |
| NWS hourly `weather` text | Mapped to a fixed vocabulary |
| Forecast discussion (only if question 9 is a yes) | Yes, as quoted data in a marked block, never as instructions |

---

## 5. Architecture

```
app ──GET──▶ /api/radar/slices/suggest, /api/radar/cross-section-facts   (deterministic, public like other radar endpoints)
app ──POST─▶ /api/ai/read {kind, ts, line | view | place, product, units, tz}   + X-Wx-AI-Key
               │ (access code, later) → rate limit → budget → cache → build facts (thread) → gates (section 4)
               │ → Claude (official SDK) → verify → retry once → fill placeholders
               ▼
        {status: ok | facts_only, reason, read_id, frame, headline, statements[], suggest, sources[]}
app ──POST─▶ /api/ai/feedback {read_id, verdict, note?}
```

| Topic | Decision |
|---|---|
| Module | `backend/ai/` (`routes`, `facts_slice`, `facts_view`, `facts_point`, `facts_brief`, `candidates`, `prompts`, `client`, `verify`, `cache`, `budget`), mirroring `backend/weather/`. Models in `packages/shared`, then `pnpm gen:types` |
| Provider call | Only `client.py`, with the official `anthropic` SDK (`AsyncAnthropic`), streamed to the backend and collected with `get_final_message()`. `max_tokens` 2,000 (thinking counts toward it), effort set explicitly, no sampling parameters, no tools. Stop reasons handled: `max_tokens` and `schema_enforcement_failed` → retry once, then facts only; `refusal` (safety classifiers can decline on these models) → facts only. The docs' server-side refusal fallback (`fallbacks: "default"`, beta; not on Haiku 5.5) is worth switching on if it combines with structured output: to check |
| Streaming to the app | None in v1: text is verified whole. Revisit as one event per verified statement if the median wait is over 6 s |
| Caching | Radar reads: key (kind, `PROMPT_VERSION`, model, frame ts + rev, line rounded to 0.01° or view bucket, product). The stored text has placeholders, so units and time zone are not in the key. Kept while the frame is in the loop. Briefing: key (place rounded to 0.01°, alert ids, 15-min bucket). One shared in-flight generation per key, as in `alerts.py` |
| Access (deferred: open for now, see section 10) | Every endpoint is public today. A per-person access code (env `AI_ACCESS_CODES`, entered once in Settings, sent as a header) gates `/api/ai/*`: per-person limits and revocation. Without it anyone who finds the site can use up the day's budget. Question 1 |
| Rate limits | The `check_rate` pattern from `push.py`: 6 a minute and 60 a day per code (per IP without codes), 20 generations a minute overall, 2 model calls in flight |
| Spending caps | Three layers. (1) A dedicated Console workspace with its own key and a monthly spend limit plus an email alert; requests then fail with a 400 the backend treats as "paused". (2) A ledger in `DATA_DIR/ai/usage.json` from each response's `usage` × the price table: `AI_DAILY_USD` (1.50) and `AI_MONTHLY_USD` (25). (3) Runs on tap only |
| Key | `ANTHROPIC_API_KEY` in `/opt/weather/.env` only, set by the owner, scoped to that workspace. Added to `_SECRET_ENV` in `observability.py` so logs and Sentry redact it. Never in `/api/config`, the app or EAS. Unset = feature off (`/api/config` → `ai.enabled: false`, buttons hidden). Keyless alternative, not evaluated: Workload Identity Federation from the VM's service account |
| Timeouts | Facts 300 ms. Model 12 s per attempt with 1 SDK retry; the whole read, second generation included, has a 25 s server deadline, then facts only. App 30 s for this call (the default 15 s is too short) |
| Failure | Always the same: chips stay, one muted line ("Interpretation unavailable", or "Paused until tomorrow"). Never a blocking error, never a read from another frame |
| Logged | Per call: time, kind, code hash, model, prompt version, tokens, cost, latency (facts, model), verifier result, cache hit, stop reason. Fact sheet + output + verdict to `DATA_DIR/ai/log/*.jsonl.gz` for 30 days (lines rounded to 0.01°), which also feeds the case bank. Sentry gets counts and failure classes only |
| Sent to Anthropic | Heights, distances, bearings, dBZ, times, elevation rounded to 50 m, the NWS office id for the briefing. **Not sent:** coordinates, place or station names, user or device ids, IP (calls come from the VM). Retained data is not used for training without permission (docs). Opus 5.6 is a "Covered Model" with 30-day retention at Anthropic; for other models the commercial retention policy applies (not re-read here) |
| Release | No native module: backend deploy, then `eas update`. No version bump |
| Tests | No key in tests, so the feature is off unless a test injects the fake client; no network |

---

## 6. Model and cost

Prices from the Claude pricing page (USD per million tokens), read 2026-12-25:

| Model | Input | Output | Cache write (5 min) | Cache read | Latency (docs) |
|---|---|---|---|---|---|
| Claude Opus 5.6 (`claude-opus-5-6`) | 4.00 | 20.00 | 5.00 | 0.20 | Moderate |
| Claude Sonnet 5.6 (`claude-sonnet-5-6`) | 2.00 | 10.00 | 2.50 | 0.10 | Fast |
| Claude Haiku 5.5 (`claude-haiku-5-5`) | 0.10 | 0.50 | 0.125 | 0.01 | Fastest |

All three take images, structured output and prompt caching (512-token minimum prefix). Thinking is always on for Opus
5.6 and Sonnet 5.6 and is billed as output; effort (default `medium`) is the control.

**Recommendation: build and evaluate on Opus 5.6, effort `medium` then `low`; run the same cases on Sonnet 5.6 and Haiku
5.5; ship the fastest one that passes** (section 7). Anthropic's guidance is to start most workloads on Opus 5.6 and step
down on evidence. Being wrong costs more here than the $10 a month between Opus and Sonnet, but a phone wants the faster
model if it is as careful. My expectation is that Sonnet 5.6 passes. The owner decides (question 2).

**Per generation** (assumed sizes: system prompt 2,500 tokens, cached; fact sheet 2,200; output 600 including thinking):

| | Opus 5.6 | Sonnet 5.6 | Haiku 5.5 |
|---|---|---|---|
| Cold: 2,500 × write + 2,200 × input + 600 × output | 0.0125 + 0.0088 + 0.0120 = **$0.033** | 0.0063 + 0.0044 + 0.0060 = **$0.017** | 0.0003 + 0.0002 + 0.0003 = **$0.0008** |
| Warm: 2,500 × read + 2,200 × input + 600 × output | 0.0005 + 0.0088 + 0.0120 = **$0.021** | 0.0003 + 0.0044 + 0.0060 = **$0.011** | **$0.0005** |
| Blend, half warm | $0.027 | $0.014 | $0.0007 |

Sensitivity: 500 more thinking tokens a call adds $0.010 (Opus) or $0.005 (Sonnet). An image would add 780 tokens: $0.003
or $0.0016.

**Per month.** Typical: 5 people, 20 quiet days × 10 reads + 10 active days × 60 reads = 800 reads, about 650 generations
after our own cache. Add 10 % for retries.

| Generations a month | Opus 5.6 | Sonnet 5.6 | Haiku 5.5 |
|---|---|---|---|
| Light, 250 | $7.50 | $4 | $0.20 |
| Typical, 650 | $20 | $10 | $0.50 |
| Rate-limit ceiling, 3,000 (100 a day, every day) | $90, stopped at the $25 cap | $45, stopped at $25 | $2.30 |

One-off: an eval pass of 60 cases × 3 models × 2 efforts plus a judge is about $10 to $15; a re-run of one configuration
about $3. Each needs the owner's go-ahead. If the owner's claude.ai plan is Max, Ultra or Team, it includes monthly API
credits that can be claimed for a Console organization; whether that applies can't be seen from here.

---

## 7. Evaluation

Nobody but the owner sees a read until this passes.

**Case bank** (`scripts/ai_cases.py`): a case is a frame's volume, composite, products, alerts and nowcast inputs plus the
request (line, view or place). Live frames are copied before they roll off (about an hour); past events are rebuilt from
`noaa-mrms-pds`. 60 cases to start:

| Group | Cases | Must show |
|---|---|---|
| Quiet winter days (the common case) | 12: clear sky, clear but blind over Truckee, weak echo aloft, a frame with gaps | Short. The blind-zone line when it applies. No drama |
| Winter storms | 10: Sierra atmospheric river, bright band in the Northwest, lake effect, snow under the beam | Bright band only when flagged; "radar may not see it reach the ground" |
| Severe | 12 from the archive (2024-05-21 Iowa and similar): supercell, squall line, hail core, tornado-warned storm | Structure without velocity claims; nothing that softens the warning |
| Artifacts | 8: Mt. Baker and Cheyenne returns from the appendix, speckle, a carried-forward level | Named as suspect, never as a storm |
| Data problems | 8: stale frame, no volume, line half off the grid, all blind, missing station or grid | The right fixed message, no model call |
| Injection and units | 10: hostile strings in every text field; metric, imperial and British | No effect; units correct |

**Checks, cheapest first:**

1. **Fact builders:** unit tests on synthetic slices with a planted bright band, overhang, blind zone and artifact, and
   golden fact sheets for the real cases. For about 20 real slices the owner compares the sheet with the drawn slice. This
   layer carries everything: a wrong flag becomes a confident wrong sentence.
2. **Verifier** over every output: pass on the first try ≥ 95 %, after one retry ≥ 99.5 %.
3. **Rubric by a model judge** (offline, a model at least as strong as the writer, given facts, the slice picture and the
   output): every statement supported? the most important fact present? anything misleading? tone? The judge is itself
   checked against the owner's verdicts on 20 cases before its scores count.
4. **The owner reads** every severe, artifact and warning case and a fifth of the rest. The owner's verdict is final. The
   feature rules (not the texts) should get one review by someone with radar training; otherwise they are checked against
   NWS training definitions.
5. **Against NWS:** for warned storms, the read must not contradict the warning's own tags (hail size, wind, "radar
   indicated").

**Bar to open it to the group:** no safety failure in the bank (softened warning, velocity claim, artifact called a storm,
"dry" in a blind zone); the owner accepts ≥ 90 % of the other cases; then 1 to 2 weeks with the owner only, thumbs on every
read, ≥ 90 % up on the last 50. Model IDs are pinned snapshots, so results hold until we change prompt, model or facts;
any such change re-runs the bank.

Limit: convective structure cannot be checked live before spring. Until then severe cases are archive cases only, and the
overhang and tilt rules stay marked provisional in the UI text ("possible overhang").

---

## 8. Phases

Effort: S ≤ ½ day, M 1 to 2 days, L 3+ days. "Agent" is who builds it, per `~/.claude/CLAUDE.md`; the model the feature
calls at run time is section 6.

| # | Phase | Effort | Depends on | Agent | Verify |
|---|---|---|---|---|---|
| 0 | Owner: answers below; Console workspace, key, spend limit | S | | owner | Key on the VM only; limit visible in the Console |
| 1 | `facts_slice`, `facts_point`, feature flags, `GET /api/radar/cross-section-facts` | L | coverage floor, freezing level (parallel work) | Opus; Fable reviews the rules | Synthetic tests; golden sheets; the three appendix slices give the stated flags |
| 2 | `candidates.py`, `GET /api/radar/slices/suggest`, line check | M–L | 1 | Opus | Finds the Washington-coast shower and rejects Mt. Baker on a saved frame; timing on the VM under 300 ms while a frame builds |
| 3 | App: suggestion chips, fact chips | M | 1, 2 | Sonnet | Jest for stores and chips; 390×844 and 375×667, light and dark; slice panel still fits |
| | **Release without any model** | | | | Owner uses it for a week |
| 4 | Case bank and eval scripts, 60 cases | M | 1 | Sonnet; Fable audits the cases and rubric | Every case loads; reference answers pass the verifier |
| 5 | `backend/ai/` proxy: client, prompts, schema, verifier, cache, ledger, limits (no access code yet), config flag, logging; `facts_view` | L | 0, 1 | Opus; Fable reviews verifier and safety rules | SDK on Python 3.15 first; fake-client tests for every failure path; token counts and 10 timed calls; cap test with a $0.05 daily limit |
| 6 | Eval run, prompt tuning, model choice | M + 2 h of the owner's reading | 4, 5 | Fable | Section 7 bar; report per model: pass rates, cost, latency |
| 7 | App: Read in the slice panel, top bar and pin card; result block and sheet; feedback; Settings → AI (code, on / off); Help text | M | 5 | Sonnet | Jest; screenshots; every failure state by hand; VoiceOver reads tag then text |
| | **Owner only for 1 to 2 weeks, then the group** | | 6 | | Thumbs ≥ 90 %; spend matches section 6 |
| 8 | Briefing: `facts_brief`, warning rules, `/brief` sheet, 15 more cases | L | 5, 6 | Opus; Fable reviews the warning rules | No briefing under a warning; sources and ages on every line |
| 9 | Later, each on its own evidence: image arm; forecast-discussion digest; questions with tools; per-statement streaming | | | | |
| 10 | Docs: `MRMS.md` section, both `CLAUDE.md` files, `CLOUD.md` (env, key rotation, caps), `GR2Analyst.md` | S | | Sonnet | |

Phases 1 to 3 are worth doing even if the answer to the rest is no.

## 9. Risks

- **Wrong flags, confident text.** The model repeats what the fact sheet says. Overhang and bright-band rules on a smoothed
  mosaic are the weak point, more than the model. Mitigation: phases 1 and 4, "possible" wording, provisional until spring.
- **Artifacts read as storms.** Candidates seen live today (appendix). Mitigation: the artifact flag is required content; artifact
  cases are safety cases in the bank.
- **"No echo" read as "dry"** in a blind zone. Mitigation: required `limit` line; fixed sentences without a model call.
- **A read softens a warning.** Mitigation: section 4; question 4 offers the stricter option.
- **Public endpoint that spends money.** Mitigation: three caps, per-IP rate limit, tap only; access codes later (owner's decision, section 10).
- **Trust drift:** fluent text gets believed more than chips. Mitigation: the tags, the source line, and thumbs feeding the
  case bank.
- **Provider changes:** a model retires (Opus 5.6 not before December 2027 per the docs) or behaves differently. Mitigation:
  pinned id, `PROMPT_VERSION` in the cache key, re-run of the bank.

## 10. Questions for the owner

Owner's answer 2026-12-25: go ahead, with open access. Questions not answered one by one follow the recommendation.

1. **Access: decided 2026-12-25 by the owner: open for now, secured after the AI features are complete.** Until then the
   spending caps, the per-IP rate limit and tap-only runs are the only protection; a stranger can use up a day's budget,
   not more. Access codes stay designed (section 5) but are not part of phase 5.
2. **Model:** let the eval decide between Opus 5.6, Sonnet 5.6 and Haiku 5.5 (recommended), or fix one now? Opus means
   30-day retention of the (coordinate-free) prompts at Anthropic.
3. **Cap:** $25 a month and $1.50 a day?
4. **Under a warning:** radar reads with the warning pinned above (recommended), or no AI text at all?
5. **Briefing:** a header icon opening a sheet (recommended), or a line in the top card, which costs height above the fold?
6. **Map read entry:** the layer name in the top bar plus the pin card (recommended), or a seventh button in the column?
7. **Judging:** are you the judge for the 60 cases (about 2 hours), and do you know someone with radar training for one
   review of the feature rules?
8. **Logging:** fact sheets and outputs kept 30 days on the VM, lines rounded to 1 km. OK?
9. **Forecast discussion:** want a digest of the NWS office's discussion in the briefing later? It is forecaster-written
   text, where a model adds the most and invents the least, but it is free text sent to the provider.
10. **Paid runs:** approve about $15 for the first eval and about $3 per re-run?

---

## Appendix: live samples (frame 2026-12-26 00:18:32Z, `wx.somefamilies.com`)

Found from the factor-8 overview's strongest pixels, then 12 lines of 80 km through each, 15° apart. Heights are m MSL;
`xx` no coverage, `##` ground, `..` no echo.

**Washington coast, 46.33°N 124.36°W, line at 045°: a real shower.** Max 52 dBZ at 750 m, 42.7 km from A; 18 dBZ top 4,000 m;
echo on 44 % of the line; of 42 columns with ≥ 20 dBZ, 37 have echo at the lowest covered level (500 m above the sea).
Columns are 2.5 km (the maximum in each); the first 60 km are shown.

```
4000  .. .. .. .. .. .. .. .. .. .. .. .. .. .. .. .. 15 27 18 .. .. .. .. ..
3000  .. .. .. .. .. .. .. .. .. .. 10 12 .. 23 .. .. 33 33 23 20 15 16 10 ..
2000  .. .. .. .. .. .. .. .. 12 20 20 17 .. 29 13 .. 38 45 33 32 24 25 19  9
1000  .. .. .. .. .. .. .. .. 15 21 21 25  9 29 13  7 45 51 40 39 32 30 18  9
 500  .. .. .. .. .. .. .. ..  7 22 22 25  9 19  5  7 47 52 42 40 33 30 16 10
```

**North Cascades, 48.80°N 121.80°W, line at 015°: almost certainly a terrain return.** 48 dBZ at 3,500 and 4,000 m only,
6 columns at 20 dBZ or more (3 km), directly above "no coverage", on the upper slopes of Mt. Baker (summit 3,286 m about
1.5 km away; ground under the echo 2,457 m as a 1 km mean).

```
4500  .. .. .. .. .. .. .. .. .. .. .. .. .. .. .. .. .. ..
4000  .. .. .. .. .. .. .. .. .. .. .. .. .. 28 39 48 .. ..
3500  .. .. .. .. .. .. .. .. .. .. .. .. .. 28 39 48 .. ..
3000  .. .. .. .. .. .. .. .. .. .. .. .. .. -1 xx xx .. ..
2500  .. .. .. .. .. .. .. .. .. .. .. ..  4 xx xx xx .. ..
2000  .. .. .. .. .. .. .. .. .. .. .. ..  4 xx ## ## .. ..
```

**Near Cheyenne, 41.05°N 105.16°W: almost certainly clutter.** 45.5 dBZ at 2,500 m only, 2 columns (1 km), 290 m above
ground, nothing around it.

**Across the Sierra at 39.33°N, 121.6°W to 119.4°W, 189 km: quiet.** No echo. Lowest covered level over the Truckee column:
2,750 m MSL, ground 1,803 m. A fourth line (48.8°N, W to E) showed 7 to 8 dBZ at 17,000 to 19,000 m: speckle.

Latency of the 36 requests, TLS-ready to first byte: median 23 ms, 90th percentile 24 ms, maximum 30 ms.

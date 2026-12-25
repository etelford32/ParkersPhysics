# EarthView — terrain and close-zoom plan

*Written 2026-12-20. Status: PHASE 0 BUILT on 2026-12-20 except 0.4; PHASE 1 items 1.1–1.5 BUILT on 2026-12-21, 1.6 measured not needed yet; PHASE 2 SLICE 1 (the 30 m HLS median tier) BUILT on 2026-12-21 (status blocks below); 4.1 (the sky and the haze from inside the atmosphere), 4.2 SLICE 1 (soft per-pixel terrain shadows), 4.3 (cloud shadows from the cloud field) 4.4 SLICE 1 (WorldCover 10 m water) and 4.5 (eye adaptation) BUILT on 2026-12-22; the rest of Phases 2–5 are PLAN.*

> **Phase 0 status (2026-12-20)** — gates: `node tests/earth-detail-inset.mjs tests/earth-drainage.mjs`
> + `npx playwright test tests/earth-terrain-zoom.spec.js --workers=1`.
> - **0.1 B1 FIXED — cause CONFIRMED on live GIBS (2026-12-20).** Two causes, both measured:
>   (1) GIBS's own capabilities show `VIIRS_SNPP_CorrectedReflectance_TrueColor` ENDING on
>   2026-11-02, and its `default` tile over Oklahoma is 100 % black — production had drawn black
>   ground there every day since; (2) on the live layers (NOAA-20, NOAA-21) `default` is today,
>   still being imaged, and is 100 % black too, while yesterday is complete (0 % black). The
>   layer is now VIIRS on NOAA-20, asked for YESTERDAY UTC (`layerTime`), falling back one more
>   day on a 404 (`DAILY_FALLBACK_DAYS`); pixels with r, g, b ≤ 6 are masked to alpha 0
>   (`maskNoData`) and `DETAIL_GLSL` blends the inset PREMULTIPLIED, so a gap is the base map.
>   The readout prints the imagery's date and coverage. Live A/B over Oklahoma at 1.3 Mm: old
>   behaviour 56 % of the view black, fixed 0.2 %. `?imagerymask=0` is the A/B and the browser
>   gate's control.
> - **B10 (found by that check) FIXED: blocky dark streaks over every close-up.** The topology
>   inset (`ASTER_GDEM_Greyscale_Shaded_Relief`) is a HILL-SHADED 8-bit JPEG and the bump pass
>   differentiated it as height, so its JPEG blocks and 8-bit steps drew streaks everywhere — the
>   black ground had hidden them. Measured live: present with it, gone with only that layer
>   blocked. It is now off by default (`?topoinset=1`); the 16-bit SRTM15+ relief and the DEM
>   terrain patch carry close-range relief.
> - **0.2 B2 FIXED.** The stale 0.012 pivot clamp is `MIN_PIVOT_DIST` 0.002; the wheel now
>   reaches CAM_FLOOR (25.5 km, was 44.6 km).
> - **0.3 B3 FIXED — cause found.** The drag's own closing `click` reached the click fallback,
>   which resolved it as a tap on the nearest city dot, and `_selectCity` flew to
>   max(dist, 1.35) R = 2 229 km. A click that ends a drag is now refused, and a city tap keeps
>   the altitude (capped at 3.2 R).
> - **0.4 B4 MEASURED, NOT CHANGED.** 200 → 60 km re-planned and settled after 14.8 s; 60 →
>   200 km after 2.5 s: the zoom-in cost is cold tile loads for the finer rings, not the
>   footprint throttle. Re-measure on a GPU with production's edge cache before changing it.
> - **0.5 B5 FIXED.** A river is drawn at its modelled width in ground metres
>   (`riverWidthM` = 0.6·√A m, `verified: false`) and fades below a texel instead of keeping a
>   pixel floor: a 262 000 km² trunk on a 4 km/px ring covers ~300 m of light, where the old
>   log-area law drew 17 km (kept as the node gate's control).
> **Phase 1 status (2026-12-21)** — gates: `node tests/earth-terrain-lod.mjs tests/earth-terrain-patch.mjs`
> + `npx playwright test tests/earth-terrain-zoom.spec.js --workers=1`.
> - **1.1 BUILT — the camera comes down to 300 m above the DRAWN ground.** `terrainPatch.groundHeightAt`
>   reads the finest ring holding the point (`sampleLevel` in the LOD kernel: bilinear between that
>   ring's vertices, null outside it or next to an unknown vertex), × the drawn exaggeration, + 300 m
>   (`GROUND_CLEARANCE_M`); where no ring knows the height the constant 25 km floor stands. Measured on a
>   planted 2 km plateau: floor 2.289 km above sea level, 300 m above the ground it read (1989 m), ring 0
>   at a 31 m cell; `?camfloor=fixed` (the control) stops at 25.5 km. The near plane follows the height
>   above the ground (down to 1e-5 R = 64 m; the old 0.0005 R clamp was 3.2 km), and the finest cell is
>   sized from the height above the GROUND while the horizon still comes from the height above SEA LEVEL
>   (`planClipmap`'s `reachAltKm`).
> - **1.2 ALREADY TRUE — the exaggeration is ×1 below ~14.7 km** (`terrainExaggerationAt`: 0.6 ×
>   altitude ÷ Everest, floored at 1), so at the floor relief is true scale; the gate asserts ×1 there.
>   Above that its headroom rule keeps drawn Everest under 60 % of the camera's height, so the floor never
>   binds where the ground is exaggerated — no feedback between floor and factor.
> - **1.4 BUILT — the wheel zooms toward the ground under the cursor.** The point under the cursor when
>   the wheel starts (`globeHits`, analytic, stored in the EARTH's frame) is held under it by turning the
>   camera and its pivot about the globe's centre, through OrbitControls' damping tail, never longer than
>   1.5 s past the last notch (the page may start a motion, it may not hold the camera). Measured at 400 →
>   244 km: the cursor's ground moved 0.25 km; with `?zoomcursor=0` (the old centre dolly, the control)
>   37.6 km.
> - **1.5 BUILT (terrain) — ring vertices are stored RELATIVE TO THE RING'S CENTRE** (`u_center` in
>   TERRAIN_VERT; the centre rides `mesh.position`, composed in float64 by three). A frame comparison
>   cannot see this (a camera moved centimetres does not cross float32's 0.4–0.8 m steps — tried, both
>   arms identical), so the node gate emulates the GPU's float32 model-view product operation by
>   operation over a camera gliding 2 m at 300 m up: absolute positions 1.04 px off (the control),
>   centre-relative 0.0001 px. `?terrainrtc=0` is the browser A/B. The globe, clouds and overlays are
>   still absolute — they are under or beyond the terrain at the floor.
> - **1.3 BUILT** (Orbit / Map / Fly). `js/earth-camera-modes.js` (PURE, `node tests/earth-camera-modes.mjs`,
>   98 checks) holds the state `{ lat, lon, heading, pitch, altM }` in the EARTH's frame and every pose and
>   move: Map = nadir, screen-up the heading; Fly = local horizon; great-circle moves that TRANSPORT the
>   heading (holding the bearing is the control: 100+ km off a 4000 km circle); a Map drag keeps the
>   grabbed ground under the pointer, the wheel zooms toward it (centre zoom is the control). earth.html
>   does NOT rebuild OrbitControls: it is disabled while a ground camera drives and `camera.up` returns to
>   +Y before it takes over. Zoom-through: a second wheel push in at the orbit floor lands in the Map at the
>   pointer, a second push out at the Map's 1 500 km ceiling returns; one push or one long fling only arms
>   (events closer than 150 ms are one push). Browser gate (`tests/earth-terrain-zoom.spec.js`, two 1.3
>   tests): Map opens over the pointer's ground (< 2 km), looks straight down with north up, a drag keeps
>   the grabbed ground under the pointer (0 m vs 2.5 km moved), Map zoom held the pointer's ground to 10 m
>   over 21 → 9 km, W flew along the heading, Esc gives back `camera.up` = +Y and a working orbit wheel;
>   with the globe turning the Map's centre ground moved 0.0 m in 12 s vs 4.4 km with `?camride=0` (the
>   control: the pose held in world space). On a software renderer CDP wheel events arrive 1.3 s apart
>   whatever the test waits, so the gate dispatches the double push in the page. NOT YET: touch pinch in
>   Map/Fly (one finger pans/looks), terrain AHEAD of a Fly camera (only the ground under it is held).
> - **1.3b BUILT 2026-12-24 — the GIMBAL camera** (fourth camera, button "Gimbal", `&cam=free&look=h,p`).
>   `js/earth-gimbal.js` (PURE, `node tests/earth-gimbal.mjs`, 551 checks) on the same Earth-frame state:
>   drag pans (the grabbed ground stays under the pointer at any tilt — a rigid turn about the Earth's
>   centre), right / Ctrl-drag turns and tilts ABOUT the ground under the pointer, Shift-drag or a drag
>   on the sky looks around in place up to +89°, the wheel zooms toward the pointer (eased), Alt-wheel is
>   the lens (12–90°), W A S D / arrows / Q E move and turn, two fingers pinch / twist / tilt, and a dial
>   in the layer panel carries a compass, tilt and lens sliders, Down · Level · Sky · Ground and a
>   readout with the sea-level horizon's distance and dip (geometry). Browser gate
>   `tests/earth-gimbal.spec.js` (pan 0.0 m, orbit pivot 0 m, zoom 13 m of 40 km, Shift-look and Fly's
>   +30° as controls; the sky above the horizon with the sky model off as the control). This closes the
>   touch-pinch item above for the gimbal (Map/Fly are unchanged). NOT DONE: an eye lower than 300 m
>   (the near plane's 1e-5 R clamp and the 30 m mesh), release inertia on a pan, roll.
> - **1.6 NOT NEEDED YET — measured.** At the 300 m floor (near 64 m, far 200 R) a daylight oblique view
>   of a planted ridge 13 km away drew no depth fighting on SwiftShader. Re-check on a GPU and when
>   Phase 3 adds closer geometry before converting EarthView's raw shaders to log depth.
*Read with: `EARTHVIEW_LOD_UX_PLAN.md` (data + LOD framework), `EARTHVIEW_VISUAL_DIALIN_PLAN.md`
(colour / compositing), the CLAUDE.md row "EarthView 3D terrain" (what #1106 built and why).* The on-screen control is a 3-D attitude ball standing alone in the lower left of the stage (same day, owner request): it replaced the dial in the layer panel, follows every camera, and takes the Gimbal camera when touched.

The goal: a visitor can zoom from the whole planet down to a few hundred metres above a real
valley and see **real** ground the whole way — real elevation, real imagery, real light — with
no black holes, no pops, no camera that fights them. "Bleeding edge" here means what Google
Earth / Cesium / MSFS-class globes do, built the way this repo builds things: every pixel traced
to a dataset or a disclosed model, every claim gated with a negative control.

---

## 1. What is wrong today — MEASURED

Two sources: the owner's production screenshot (Firefox, macOS, 2026-12-20 20:38 UTC, 1.3 Mm
over Oklahoma) and a scripted zoom ladder over the Alps on this branch
(`?terrain3d=1&at=46.5,8.0,800`, SwiftShader, real AWS + GLO-30 tiles through the dev server).

| # | Symptom | Measured | Likely cause | Confidence |
|---|---|---|---|---|
| B1 | **The sunlit ground draws BLACK** (production) | Oklahoma at 13:56 local solar time, readout says "Imagery 2.0 km/px"; ground black, only rivers + city lights visible | `earthDetailInset` requests VIIRS with `time: 'default'` = GIBS's most recent day, which for a daily swath layer is often **today, partly unacquired** — no-data is black JPEG, and `detailBlendDay` mixes it in at full weight (no no-data test). GIBS is egress-blocked here, so not reproduced | High — reproduce on a networked machine first |
| B2 | **The camera floor is 45 km, not 25 km** | `__evSetCamDist(1+25/6371)` lands at **44.6 km** | `controls.minDistance = max(0.012, CAM_FLOOR − targetR)`: with the tilt pivot at 0.995 R the 0.012 clamp wins → floor = 0.995 + 0.012 = 1.007 R | Certain (arithmetic + measurement) |
| B3 | **A drag at the floor throws the camera to 2 200 km** | one 150 px drag at 45 km → `dist` 1.35 R, band "regional", LOD dropped to 2 rings at 11 km | Not isolated. Candidates: the drag's pointerup read as a globe click (location pick + fly — the "Fly here" panel appeared), or the tilt pivot / `minDistance` feedback | Measured; cause open |
| B4 | **Terrain lags a zoom step** | 200 → 60 km: 4.5 s later still `settled:false`, still the 200 km plan (1.4 km mesh) | focus-footprint throttle + generational relayout waits for every ring's heights | Measured once on SwiftShader; re-measure on a GPU |
| B5 | **Rivers read as fat blue veins** (production) | at 1.3 Mm, "channels draining ≥ 16 370 km²" on a 7.9 km grid draw as a continuous bright network over the black ground | drainage is painted as WATER with a pixel floor; at coarse rings a channel cell is km wide. B1 makes it worse (only thing lit) | High |
| B6 | **Imagery is 10–100× coarser than the terrain** | at 45 km the mesh is 340 m, slope 170 m, GLO-30 30 m; imagery VIIRS 250 m at best (2 km/px at 1.3 Mm) | ONE stitched inset canvas over the footprint, VIIRS max level 8 | Certain |
| B7 | **No way below ~45 km** | floor is a constant shell; terrain-aware clearance does not exist | by design (CLAUDE.md: floor 1.0040) | Certain |
| B8 | **Float32 precision runs out near the ground** | globe radius = 1.0; float32 ε ≈ 6e-8 → 0.38 m steps in world space, worse after the view transform | positions are absolute, not camera-relative | Arithmetic; will show as vertex jitter below ~2 km |
| B9 | Data-layer noise in the owner's view | "Cloud Cover: met-norway:72x36 fallback upstream" chip | the weather-grid fallback (`EARTHVIEW_LOD_UX_PLAN.md` Phase 0 / Open-Meteo rate limits) | Known, separate plan |

---

## 2. Phase 0 — make what exists work (days, not weeks)

Each item ships with a gate that FAILS on the old code.

- **0.1 No black ground (B1).** (a) Ask GIBS for **yesterday UTC** (a complete day) for daily
  swath layers, never `default`; (b) stitch with a COVERAGE alpha: a tile pixel that is pure
  black (≤ 2 code values in all channels) is alpha 0, and `detailBlendDay` multiplies its weight
  by that alpha, so the Blue Marble base shows through; (c) the LOD readout says "imagery
  YYYY-MM-DD, N % covered". Gate: a stubbed GIBS tile half black → ground under the black half
  equals the base texture; control = old blend. *First:* load production on a networked machine
  at the same UT and confirm VIIRS is the black layer (swap `?detail=0` if that switch exists, or
  add one).
- **0.2 The real floor (B2).** `minDistance` computed so the floor is CAM_FLOOR *as a globe
  distance* regardless of pivot — drop the 0.012 clamp or derive it from the pivot. Gate:
  `__evSetCamDist(floor)` lands within 1 % of the floor with tilt = 1.
- **0.3 A drag never changes altitude (B3).** Reproduce with the recorded pointer path; isolate
  click-vs-drag (the pick must use the repo's TAP rule: pointerup ≤ 6 px / 700 ms on
  `event.timeStamp`). Gate: 20 seeded drags at the floor, |Δalt| < 5 %.
- **0.4 Terrain follows a zoom (B4).** Emit the footprint at once when the *finest cell* would
  change (not only on span/centre thresholds); draw the new inner rings from the global map while
  heights load instead of holding the whole generation. Gate: after a zoom step the plan matches
  the camera within 1 s of wall time on a GPU, within N frames headless.
- **0.5 Rivers sized by the river, not the cell (B5).** Width ∝ √(upstream area) in METRES
  (hydraulic geometry, coefficients `verified: false`), alpha fading to 0 below one pixel; never
  a pixel floor on a channel wider than its cell. Gate: at 1.3 Mm drawn channel coverage < X %.

## 3. Phase 1 — a camera that can land

- **1.1 Terrain-aware clearance.** Replace the constant floor with `max(ground(lat,lon)·exag +
  clearance(alt), 1.0040 R)` sampled from the terrain kernel's own heights (the Mars
  `anchorRadiusAtLatLon` lesson: ONE `radiusAt`). Floor goes from 45 km to **~300 m AGL**.
- **1.2 Exaggeration to 1× at the ground.** `terrainExaggerationAt` already falls with range;
  extend it so below ~20 km the drawn relief is TRUE scale (true-scale-on-final, the Mars ramp),
  driven by camera distance only (the AGL feedback trap).
- **1.3 Three camera modes, one rig** (the Mars architecture, ported): *Orbit* (today),
  *Map* (nadir, north-up, pan + zoom-to-cursor), *Fly* (local horizon, WASD, look around).
  `camera.up` = local radial in Map/Fly ⇒ `controls` is a `let` and gets REBUILT
  (vendored-r160 orbit-axis scar). Zoom-through (two wheel pushes at a limit) moves between them.
- **1.4 Zoom to cursor** on the globe: dolly toward the analytic ray–sphere hit (`globeHits`,
  never a mesh UV), so the ground under the cursor stays under the cursor (Sea Floor
  `globe-view.js` already does this — import its rule).
- **1.5 Camera-relative rendering (B8).** Earth-local positions split into high/low float pairs
  (RTE, "relative to eye") for the terrain rings, or a floating origin re-centred on the
  sub-camera point; uniforms carry the camera offset in double-split form. Gate: vertex jitter
  < 0.25 px at 200 m altitude between two frames 1 cm apart.
- **1.6 Logarithmic depth** for the near/far range (0.3 m … 10 R) — the orbit-precision page
  already runs three's log depth buffer; every EarthView raw shader must include the chunks.

## 4. Phase 2 — imagery as fine as the terrain (the biggest visible win)

> **STATUS 2026-12-21 — SLICE 1 BUILT: the 30 m tier, browser-side, no bake.**
> GIBS serves HLS as two DAILY swath layers at 31.25 m (`HLS_S30_Nadir_BRDF_Adjusted_Reflectance`
> = Sentinel-2, `HLS_L30_…` = Landsat; matrix set `31.25m`, levels 0–11, 512-px PNG, read from
> GIBS's WMTSCapabilities). Measured on the live tiles: a day with no pass is a fully transparent
> ~1.1 KB PNG, alpha is binary where a satellite passed, and a look keeps its clouds (a
> 2026-12-03 Front Range look was a white sheet) — so no single day is the picture.
> `js/hls-composite.js` (PURE, `node tests/hls-composite.mjs`, 30 checks) keeps, per pixel, the
> LOWER MEDIAN BY LUMINANCE of the valid samples as a WHOLE sample (never a channel-wise median,
> which invents colours) — cloud above and shadow below both drop out while ≥ half the looks are
> clear — and leaves a pixel with < 3 valid looks TRANSPARENT (the VIIRS window shows), never
> filled from one look. `js/earth-fine-inset.js` switches on below a 0.3° footprint (level ≥ 9,
> 122 m/px; level 10–11 = 61–31 m/px closer in; ≤ 2×2 tiles), probes the tile under the camera
> newest-first over 45 days × both sensors until it has 7 looks that imaged ≥ 5 % of it, fetches
> the rest of the window for those looks only, composites tile by tile (yielding), and dispatches
> `earth-fine-inset`. Measured LIVE over the Front Range at 14 km: 7 looks 2026-12-11 → 12-19,
> 96 % clear, drawn 13–16 s after arrival; Denver's street grid and the snow on the foothills
> appear where VIIRS alone (that day: one cloud) showed grey. The readout prints
> "Imagery 60 m/px (median of 7 looks · dates · Landsat + Sentinel-2 (HLS), N % clear)".
> **The sampler slot**: the terrain patch's program already binds 16 samplers (measured; 16 is
> the WebGL2 minimum and many laptop/phone GPUs have exactly 16), so `u_fine` is compiled under
> `EARTH_FINE_IMAGERY` in place of the shaded-relief inset's `u_topo_detail` (off by default since
> Phase 0); `?topoinset=1` swaps back, `?hls=0` is the A/B. Gate: `tests/earth-hls.spec.js`
> (stub: two newest looks cloud, three older clear → the window draws the clear looks and says
> "median of 5"; control `?hls=0`). Found on the way and fixed: VIIRS's "yesterday" can EXIST and
> be 0 % imaged (Front Range, 2026-12-20) — the inset only stepped back on a 404; a day under
> `MIN_DAY_COVERAGE` (5 %) now also steps back and the better-covered day is drawn.
> NOT YET: the window is a footprint-centred inset, not tiles on the terrain rings (2.1's
> quadtree); no colour matching to VIIRS (2.2); no de-lighting (2.4); the median's dates float
> with "now" (a cached window is re-keyed daily).
>
> **STATUS 2026-12-21 — SLICE 2 BUILT: the 10 m tier, our own Sentinel-2 mosaic (owner's
> decision: build it ourselves).** Source: the public Sentinel-2 L2A COGs on
> `sentinel-cogs.s3.us-west-2.amazonaws.com` (listable; per scene `TCI.tif` 8-bit RGB 10 m,
> DEFLATE + predictor 2, 1024² tiles, nodata 0; `SCL.tif` 20 m classes; MEASURED, not assumed).
> Built ON DEMAND per GIBS-4326 tile at levels 12 (15 m/px) and 13 (7.6 m/px) by
> `/api/imagery/s2` over the PURE `js/s2-mosaic.js`, then kept in R2 under
> `imagery/s2/v1/<period>/<z>/<row>/<col>.png` — a PERIOD is the 1st or 16th and its window the
> 75 days before it, so a tile is immutable and cached for a year; only tiles someone looked at
> are ever built. Per output pixel: its MGRS 100 km square (UTM by the Krüger series; zone
> exceptions 32V / 31–37X), that square's scenes in the window RANKED BY THEIR OWN SCL PIXELS
> OVER THE TILE (a scene's whole-scene cloud figure is unreliable — `tileinfo` said 0.0 % for a
> 98.4 % cloudy scene — and says nothing about 4 km), the clearest 5 sampled (bilinear RGB,
> nearest SCL; a pixel is a look only on ground classes 2/4/5/6/7/11 with no nodata in its
> stencil), and hls-composite's lower median by luminance kept as one whole sample, ≥ 2 looks
> else transparent. Three things the real data taught: (1) a tile's origin is NOT a fixed
> offset from its square (0, 20 or 40 m, measured on four tiles), so the reader takes it from
> each file's own tie point and refuses one > 100 m from the square; (2) a square straddling a
> band line is filed under either band (Denver's 13TDE is a "T" square at 39.75°), so bands are
> tried in order; (3) ESA's STAC footprint is the tile inset by exactly 1 m — the UTM gate uses
> that and matches to 0.1 mm. MEASURED cold over downtown Denver (z13): 4 squares, 37 candidate
> scenes each, 5 looks per square 2026-11-16 → 12-13, 100 % clear, 13–15 s, 354 range requests,
> ~66 MB read, a 580 KB lossless PNG (Paeth + RGB-if-opaque); Coors Field, tower shadows and the
> street grid are sharp and the four squares meet without a visible seam. In EarthView
> (`js/earth-fine-inset.js`): below a 0.14° footprint the window becomes ≤ 3×3 level-12/13
> tiles; the 30 m HLS composite of the same ground is drawn first and dispatched at once, then
> each 10 m tile is drawn OVER it as it arrives (a route 404 = nothing clear, or a failure,
> keeps the 30 m picture under it), and the readout says "our Sentinel-2 10 m mosaic · dates ·
> N/M tiles · contains modified Copernicus Sentinel data; under it median of …". `?s2=0` is the
> A/B. Gates: `node tests/s2-mosaic.mjs` (UTM against ESA's corners with a wrong-zone control;
> MGRS ids of four real tiles with a row-parity control; real TCI/SCL tiles decoded bit-identical
> to numpy with undifferenced / wrong-spp controls; tie-point refusal; cloud rejection with an
> SCL-blind control) and `tests/earth-s2.spec.js` (route stubbed: 10 m tiles where served, the
> 30 m green where it 404s, no grey; `?s2=0` asks nothing). NOT YET: TCI is ESA's display
> stretch — looks of different dates differ in sun and season and are not colour-balanced to the
> 30 m tier (2.2); a seam can appear where two squares chose different days; the first view of
> a place waits ~15 s per tile (the showcase places are now baked ahead — below); the window
> is still a footprint inset, not tiles on the rings (2.1).
>
> **FOUND WHILE TESTING IT, FIXED (2026-12-21)**: `js/focus-footprint.js` — the one tracker every
> close-up window subscribes to — computed NO footprint below 1.0005 R (3.2 km) and counted no move
> under 0.5° (~55 km), so since Phase 1 let the camera down to 300 m every window (imagery, 30 m,
> 10 m, clouds, terrain) froze at its 3.2 km state and a close-up pan never re-planned. Now 1 m
> and 1e-5°; `node tests/focus-footprint.mjs`. The readout also printed 15 m as "20 m/px" and 2 m
> as "0 m/px" (`formatScale` now reads to the metre below 100 m).
>
> **SHOWCASE BAKE (2026-12-21, owner's call: pre-build first)**: eight places
> (`js/s2-showcase.js`: Denver, Grand Canyon, Manhattan, Giza, Palm Jumeirah, Venice, Cape
> Town, Uluru — 680 tiles) are built AHEAD of each period by `scripts/build-s2-showcase.mjs`
> (workflow `s2-showcase.yml`, the 2nd and 17th) through `api/_lib/s2-tile.js`, the route's OWN
> build/encode/keep code, so a baked tile is what the route would have made. The tile list is
> derived from the client's planner (≤ 2 tiles across a footprint, snapped outward ⇒ wander + 2
> tile spans) and sampled against `planInset` itself. Each place has a link,
> `earth.html?at=lat,lon,6&cam=map`, that lands the Map camera at 6 km — the orbit camera's `?at=`
> floor is ~89 km, above the 10 m tier, so a plain `?at=` link never reached it. MEASURED here
> (no R2 in the sandbox, so built but not kept): Giza 67 tiles 1.9 min, Manhattan 85 tiles, both
> 100 % clear; ~6.5 s a tile at 4 in parallel, ~540 KB a tile (~370 MB a period for all eight).
> Venice came out 20 % clear — not cloud: ESA publishes NO tile for square 33TTL (zone 33's
> western edge); the ground is filed under 32TQR. A square with nothing listed now re-groups into
> the neighbouring zone (`neighbourZone`/`regroupInZone`) → Venice 100 %; and pixels within half a
> source pixel of a file's edge are held to it (`clampEdge`), which removed a 1-px hairline on that
> cross-zone join. All eight places then measured 100 % clear (412 tiles for the other five in 11.5
> min); 7 tiles were lost to transient network errors, so one archive request is now retried once
> on a network error and the bake re-runs failed tiles once (injected 1-in-150 request failures:
> 0 tiles lost). Old periods' tiles are never read again and are not yet pruned.

Replace the single stitched inset with a **quadtree of imagery tiles on the terrain rings**
(a virtual texture: one atlas + an indirection table, or per-ring texture arrays).

- **2.1 Imagery ladder**, each tier disclosed with source, date and native resolution:
  | Tier | Source | Res | Licence / access | Status |
  |---|---|---|---|---|
  | base | Blue Marble NG (self-hosted, exists) | 500 m | public domain | exists |
  | daily | GIBS VIIRS / MODIS true colour, *yesterday* | 250 m | public, browser-direct | exists (fix B1) |
  | 30 m | GIBS HLS (Harmonized Landsat–Sentinel) or our own Landsat-8/9 bake | 30 m | public | verify GIBS layer ids |
  | 10 m | **Our own cloudless Sentinel-2 mosaic**, baked from the public L2A COGs on AWS (`sentinel-cogs`), median of the clear pixels over a season, int8 RGB → KTX2/JPEG tiles in R2 | 10 m | Copernicus free & open (attribution) | new bake; EOX s2cloudless is the reference look (2016 = CC BY 4.0, later years NC — from memory, verify) |
  | 1 m (US) | NAIP on AWS (`naip-visualization`) | 0.6–1 m | public domain (verify requester-pays) | optional |
  Claims rule: the map is ARCHIVAL, the view is LIVE (the Mars rule) — every tier prints its
  epoch; nothing is called a current observation.
> **STATUS 2026-12-21 — 2.2 BUILT, OPT-IN (`?tiermatch=1`), REFERENCE LOOK UNDECIDED.**
> `js/tier-match.js` fits one robust per-channel gain/offset per window on block means
> (Theil–Sen start + trimmed least squares; refused, with a reason, when the scenes
> disagree) — 30 m → the VIIRS window, 10 m (pooled over every tile) → the matched 30 m.
> Measured live: Denver 10 m→30 m ΔE 12.7 → 4.2 (gain ≈ 0.45), 30 m→VIIRS REFUSED
> (negative gain: yesterday's swath was snow/cloud-bright); Giza 10 m→30 m ΔE 26.3 → 2.5
> (gain ≈ 0.35), 30 m→VIIRS ΔE 15.4 → 3.2. The seams close, but matching DOWN gives the
> 10 m tier the 30 m composite's low contrast — GIBS's HLS rendering is the pale one, so
> the plan's rule below costs the sharpest tier its look. Owner decision pending: match
> down (this rule), match the 30 m UP to our 10 m look, or leave the tiers as published.
> A single VIIRS day is a weather-dependent reference either way.
>
> **STATUS 2026-12-21 (later) — OWNER CHOSE "MATCH UP"; BUILT AS THE DEFAULT.** The 30 m
> composite is drawn through ONE baked per-channel tone curve to our 10 m look; the 10 m tiles
> and VIIRS are untouched. Why a curve and not a line: measured at 13 places (real HLS medians
> against real 10 m tiles, 8-px blocks), per-place moment-fit gains ran 0.5–2.5 with offsets
> −240…+54 — the TCI stretch saturates bright ground, so the relation is a tone CURVE, and the
> 30 m view has no 10 m tiles to fit a local line against anyway. `fitToneCurve` (bin medians +
> weighted PAV, held above the last knot) over the pooled pairs; `scripts/build-tier-looks.mjs`
> bakes `js/tier-looks-data.js` from `data/imagery/tier-looks-pairs.json.gz` (REAL, `--measure`
> to refresh, `--check` in CI). LEAVE-ONE-OUT median block ΔE to the 10 m look: 16.2 → 8.7
> (each place's own in-sample line: 7.1). WORSE at 2 of 13 — Sahara 19.3 → 24.7 and Palm
> Jumeirah 15.5 → 21.0 (bright desert, where the pooled curve over-stretches); the Amazon is
> unchanged (16.6). `?tiermatch=0` = as published; `?tiermatch=down` = the per-window match-down
> above. NOT YET: a curve per land-cover class or latitude band (would likely fix the deserts);
> VIIRS is not toned (a 250 m swath with a weather-dependent look).
- **2.2 Colour-matched tiers.** Each finer tier is histogram-matched to the one below over its
  overlap (a per-tile gain/offset fitted on the overlap, stored with the tile), so the handoff
  is a sharpening, not a colour jump. Gate: ΔE at the tier seam < 3 on real tiles.
- **2.3 Sampling done right.** Anisotropic filtering, mips per tile, trilinear across tiers by
  screen-space derivative (never a hard tier edge), KTX2/Basis-compressed GPU textures.
- **2.4 Imagery is ALBEDO, not a photograph.** Satellite RGB has the sun, haze and shadows of
  its acquisition baked in. De-light it once at bake time (divide by a cos-incidence estimate
  from the DEM at acquisition sun angle, subtract a dark-object haze) so our own lighting is the
  only lighting. Disclosed; A/B switch.

## 5. Phase 3 — terrain geometry to the source's limit

> **STATUS 2026-12-21 — 3.2 MEASURED FIRST, AND A CHEAPER FIX SHIPPED.** What GPU heights would
> buy is the cost of a ring RE-CENTRE: each ring re-centred on the camera every two of its own
> cells — at the ground the finest ring (1″ cells) every 62 m, each a new 256² mesh (~19 ms of
> `buildPatchArrays` on the main thread, measured in node) plus new heights and new light /
> drainage / detail passes. So in Fly mode the finest ring was rebuilt several times a second.
> `planClipmap` now keeps a ring where it is until the camera is `LAG_CELLS` (SEGS/8 = 32) of its
> cells off its centre (`lagCells: 0` is the old rule and the gate's control): over a 20 km flight
> at 300 m, 23 ring re-centres instead of 608, every child still nested, the camera always in the
> finest ring's middle half, and the outermost ring still reaching the horizon from wherever it
> lags (its stop rule now counts the lag). 3.2 proper (heights in textures, toroidal updates, the
> ring geometry reused across re-centres) is DEFERRED until a GPU measurement says the remaining
> re-centres still hitch. **3.1 is CANCELLED: the owner decided REAL DATA ONLY (2026-12-21)** —
> nothing finer than GLO-30's 30 m is drawn, and no synthesised relief is added below it.

- ~~**3.1 Clipmap down to 1″ (exists in principle).**~~ *Cancelled — real data only (owner, 2026-12-21).* With 1.1 the finest ring reaches GLO-30's
  30 m; add a ring below it with **disclosed procedural sub-30 m detail** (fractal displacement
  constrained to the measured local roughness, area-mean zero — the `SYNTHESISED` suffix the Sun
  page uses), off by default in Map mode (anything invented is indistinguishable from data in a
  plan view — the Mars rule).
- **3.2 Heights on the GPU.** Move per-vertex `aDem` to a height texture array per ring
  (R16F/R32F), fetched in the vertex shader; the CPU only uploads tiles. Ring re-snaps become
  a uniform change, not a geometry rebuild (kills most of B4's cost).
- **3.3 Silhouette quality.** Per-ring geomorphing exists; add screen-space-error ring selection
  (CDLOD: Strugar 2010) so oblique views spend vertices near the horizon line where silhouettes are.
  **Measured and a first step built 2026-12-21.** At 300 m looking at the horizon, every cell
  beyond the finest ring was 10–20 px tall on screen (a ring's cells span 1/64–1/128 rad of its
  own distance band, whatever the ring; 4 px is the target under the camera) — and half of every
  ring lay behind the camera. While the view is less than 35° below the horizon (off above 45°)
  each ring's centre now LEADS half its half-span along the heading, quantised to 45° and held
  within 35°: over 2–60 km ahead, across the 40° view, a cell is ×1.22–×1.4 finer on screen
  (mean ×1.28; geometric-mean cell 13.7 → 9.9 px looking north, 8.1 px north-east), for the
  same vertices plus at most one ring (the horizon BEHIND the camera stays covered). Costs: the
  lag drops to 16 cells while leading (nesting margin), and a turn past 35° re-centres every ring
  once. The morph band is now measured from each ring's CENTRE, not the viewer — identical with
  the camera at the centre, and a viewer-centred band collapsed on the side nearer a lagging or
  leading camera. `?terrainlead=0` is the A/B and both gates' control. Still open: a true
  screen-space-error quadtree (CDLOD) with frustum culling — roughly 4× fewer cells than needed
  for 4 px to the horizon would fit the same budget, but it replaces the ring system that light,
  drainage, detail and inflow are all built on.
- **3.4 STATUS (2026-12-23): SLICE 1 BUILT — THE WATER BY ITS DEPTH, MESH AT SEA LEVEL.** Two
  facts measured first: the SRTM15+ archive is NOT published (`/api/seafloor/tile` on production →
  `no_archive_published`), and the AWS Terrain Tiles carry the sea floor only to z10 — at z12 (the
  close-up zoom) the sea is exactly 0 m off the Florida Keys, the Bahamas, Palm Jumeirah and Tampa,
  while z10 over the Keys is 80.6 % sea floor, 74 % of it 0–30 m deep (fixture
  `tests/fixtures/water-depth/`, REAL). So `EarthDemSource` reads depths at `BATHY_Z` 10 (~150 m a
  pixel) through the ONE tile store, only for rings that draw sea level somewhere, never awaited,
  into a per-vertex `aBathy` (no new sampler). The MESH STAYS AT SEA LEVEL — the surface, its glint
  and sky reflection are what a camera sees — and `js/earth-water-depth.js` (PURE) changes only the
  light coming back up from the floor: T = exp(−K·d·(1/cos θw − 1)) per channel, θw by Snell
  (n 1.34), a RATIO to the nadir view (exactly 1 straight down: the photo as published), mixing the
  water toward `EL_DEEP_OCEAN` — the shallow-water form R∞ + (R_b − R∞)e^(−K·path) as a change from
  nadir. Refraction caps the extra path at +51 %. K (r 0.40, g 0.08, b 0.045 m⁻¹, clear coastal
  water) is FROM MEMORY, `verified: false`. `?bathy=0` / `__evTerrain().setBathy(false)` is the A/B.
  Browser gate (`tests/earth-water-depth.spec.js`, planted 3 m bank beside an 80 m sea, Fly camera 35°
  down): the deep half moves 18.6 colour units and loses its red (24,34,53 → 9,28,54), the bank 3.1;
  halves apart 15.7 on, 0.1 off (the control); Map centre within 0.1 on and off (nadir identity).
  Open: the 15″ archive as the source once published (plug into `bathyPlan`), floor GEOMETRY under a
  translucent surface (parallax — only matters in the top ~30 m, and the depth data are coarser than
  the 10 m imagery that already shows the floor), a measured K map, and the deep-water colour is the
  shader's constant rather than each place's own.
- **3.4 Bathymetry.** Draw the sea floor under translucent water near coasts from SRTM15+
  (Sea Floor's archive — import its reader, never a second one).
- **3.5 Seams with the globe.** The clipmap's outer ring blends into the icosphere; verify no
  crack at any latitude incl. the lon-factor switch latitudes (gate exists — extend to Fly mode).
  **Ring-to-ring part done 2026-12-21** (`tests/earth-terrain-lod.mjs` §3b): four 22 km Fly
  flights at 300 m (the equator, and across the three longitude-factor switches at 50.4°, 71.4°
  and 80.8°, hysteresis included), lagged rings, every adjacent pair every ~1 km and at each
  switch — all nest, and every child edge lies on its parent's triangles (worst 2.4e-4 m). The
  OUTERMOST ring's join to the globe's icosphere is still covered only by its skirt and is not
  gated.

## 6. Phase 4 — light and air at the ground

- **4.1 Physically based atmosphere seen from inside.** Precomputed scattering (Bruneton & Neyret
  2008 / Hillaire 2020 LUTs: transmittance, multi-scattering, sky-view, aerial-perspective froxels)
  so the sky, the horizon haze and the blueing of distant ridges come from one model. The
  existing march shell stays the orbit view; the LUT path takes over below ~50 km.

> **STATUS 2026-12-22 — 4.1 BUILT (direct evaluation, no LUTs yet).** MEASURED FIRST: from a Fly
> camera 2.5 km up in daylight the sky was black space with stars, and the terrain sat under
> limb-strength haze — the surface model's haze is the Kasten–Young air mass of the view angle
> AT THE GROUND, which for a camera just above the terrain is grazing (9.3 air masses at a ridge
> 5 km away seen from 500 m above it: blue transmittance 0.06), so with a 5° Sun ahead no terrain
> showed at all. `js/earth-sky.js` (PURE) is ONE model for the sky and the haze, built on the
> surface model's OWN column (Rayleigh / aerosol / ozone optical depths, aerosol phase, skylight;
> the vertical column integrates back to `SURFACE_LIGHT` to 0.3 %, gated): optical depth along
> any segment in CLOSED FORM (Chapman as √(πX/2)·erfcx(μ√(X/2)), erfcx by a two-parameter
> rational FITTED here, 0.29 % worst; within 0.5 % of quadrature below the horizon too, 0.67 %
> on a chord that dips below both ends), the sky as single scattering marched along the view
> ray (24 steps; 12 on a software renderer) with the Sun's transmittance and the Earth's shadow
> at every sample + an isotropic second order lit by the surface model's own skylight, and the
> haze in front of the ground as the SAME march stopped at the ground point — so a far ridge
> fades into exactly the sky at its horizon (gated to 1 %). The imagery keeps the surface
> model's convention: only the EXCESS over the vertical column from the ground up to the camera
> is added (straight down: exactly nothing — the Map camera shows the imagery as published).
> EARTH_FRAG runs it under `EARTH_SKY_INSIDE` (physical path only, interpolating
> `EARTH_SKY_GLSL` — never a second copy); `js/earth-sky-pass.js` draws the sky as an additive
> far-plane triangle in the transparent queue; the page fades both in below 100 km of camera
> altitude (whole below 60 km), fades the orbit glow shells out over the same band
> (`ATM_FADE`, earth.html's copies only) and dims the star points by day. `?sky=0` is the A/B.
> Gates: `node tests/earth-sky.mjs` (quadrature, the surface column, march convergence, the
> nadir/seam/orbit-join rules, the orbit rule as the low-view NEGATIVE CONTROL) and
> `tests/earth-sky.spec.js` (the GLSL compiled alone reproduces the JS to 0.045 %; on the page:
> day sky 37,71,122 vs black space 6,22,47, stars by day 0 vs 79 and back at night (90), far/near
> ground brightness 3.0 vs 1.6 — the haze now grows with distance — and the near ground no
> longer buried, 48 vs 106; the Map view at nadir and the orbit frame unchanged). STILL OPEN:
> the LUTs (sky-view + aerial-perspective froxels) as the cost step if a GPU measurement says
> the direct march is too dear; multiple scattering beyond the isotropic second order; ground
> bounce; the clouds and rain shafts get no aerial perspective yet; exposure is the orbit view's
> (dusk from the ground reads very dark — an eye adapts, the page does not; that is 4.5).
- **4.2 Terrain shadows at pixel scale.** Cast shadows exist per vertex (stepped on the Alps);
  move to a **horizon map** per ring (8–16 azimuths, baked in the worker) → soft, per-pixel,
  sun-angle-correct shadows; plus horizon-based ambient occlusion from the same data.

> **STATUS 2026-12-22 — 4.2 SLICE 1 BUILT: soft per-pixel shadows from the horizon toward the
> Sun.** Not a multi-azimuth horizon MAP yet — one azimuth, the Sun's, recomputed when the Sun
> moves (the existing light pass, in the worker). What changed: Climalytix's `horizonGrid`
> (js/climalytix/sun-terrain.js) is shadowGrid's own ray followed to the end, so each vertex
> carries the terrain's horizon ANGLE toward the Sun instead of a 0/1 flag; the page uploads
> `aSunMargin` = Sun altitude − horizon (its own ring's terrain and what the outer rings hand in,
> `externalHorizon` + `sampleParent`), and EARTH_FRAG turns the interpolated margin into the EXACT
> visible share of the Sun's 0.53° disc per pixel (`sunDiscVisible` / `SUN_DISC_GLSL`, the patch
> prepends it). The margin varies smoothly over the ground where the 0/1 mask steps, so the edge
> lands BETWEEN the vertices. Measured: horizon > Sun ⇔ shadowGrid's shadow at all 208 400
> node-Sun cases with `refine: 1` (real Grand Canyon + synthetic); a cliff's shadow edge within
> 0.009 cell of the closed form vs 0.49 cell for the per-vertex mask; the crest REFINED to 1/8 step
> (on a diagonal cliff the whole-cell march read the crest a step short or long, node by node — a
> sawtooth no interpolation removes) — mean horizon error 0.037° vs 0.207° against a 1/16-step
> reference on the real canyon; in the browser a diagonal cliff's shadow edge scatters 33 m about
> a straight line vs 95 m per vertex (finest cell 494 m), mean within 2 % of the geometry. The
> march stops 16° under the Sun (`HORIZON_WINDOW_DEG`; moves no edge > 0.143 cell, measured).
> Cost: ~110–130 ms per 257² ring at a low Sun (was ~50), ~20 ms at midday — worker side.
> `?softshadow=0` / `__evTerrain().setSoftShadow(false)` is the A/B and the browser control. STILL
> OPEN: a texture so the shadow is finer than the mesh (the 16-sampler limit — the margin rides a
> vertex attribute for that reason).
>
> **STATUS 2026-12-23 — 4.2 SLICE 2 BUILT: horizon AO, the sky the terrain leaves.**
> `skyViewRings` (`js/earth-terrain-light.js`) gives every vertex its SKY-VIEW FACTOR
> V = (1/N)Σ cos² e_k over N = 12 azimuths of Climalytix `horizonGrid` (floor 0, refine 1, a new
> additive `steps` option: a SPARSE local march of 12 step multiples to 48 cells — every cell to
> 48 cost ~1 s per ring), the isotropic sky on a horizontal receiver under that horizon. It
> multiplies EARTH_FRAG's skylight only (`aSkyView` vec2 → `vSkyView`, morphed to the parent's V in
> the outer band like the slope; skirts 1); the beam is untouched. Identities, gated
> (`tests/earth-terrain-light.mjs` §11): flat ground exactly 1; a node on a plane of slope α reads
> (1 + cos α)/2 (4e-6) — the tilted surface's own view factor, so the slope needs no separate term;
> a V-trough floor reads cos β (1.4e-3). THE RINGS: each ring takes, per azimuth, the larger of
> its own horizon and its PARENT's at the same ground (the parent's already holds its parent's), so
> a valley wider than the finest ring still shades its floor — alone, that ring reads 1 (the
> control). Sun-independent: computed once per change of heights, ~2.2 s for seven rings, in a
> worker of its OWN (it must never queue the Sun's shadows behind it; no worker ⇒ not run, open
> sky). New heights reset to 1 until it lands. LIMITS: the horizontal-receiver weighting is an
> approximation on a tilted facet; mesh resolution; the sparse march can miss a notch narrower
> than its step. `?ao=0` / `__evTerrain().setAO(false)` is the A/B; browser gate
> `tests/earth-terrain-ao.spec.js` (a planted N–S valley, the Sun along it: floor darker, upland
> unchanged).
>
> **STATUS 2026-12-23 — 4.2 SLICE 3 BUILT: shadows finer than the mesh.** The finest two rings
> march the same `horizonGrid` on their DETAIL grid (2× the mesh's cells, from the same tiles —
> `detailHorizon`), on the second worker after each vertex light pass (~0.9 s a 513² ring at an
> 8° Sun, measured — inside the light job it would have held the vertex shadows back ~2 s), and
> the margin (Sun − max(own fine horizon, the horizon handed in from outside)) rides as 16 bits in
> the FREE B/A channels of the ring's material texture, which is now always made — no new sampler.
> Measured: a fin narrower than a mesh cell shades 100 % right on the detail grid vs 53 % from the
> mesh; on the browser cliff the edge sits at 8.66 km vs 8.56 for the mesh margin (truth 8.66),
> scatter 43 vs 49 m — on SMOOTH ground the vertex margin was already close; the gain is ridges
> the mesh cannot carry. Further rings keep the vertex margin. `?fineshadow=0` is the A/B.
>
> **MEASURED 2026-12-23 — 3.4 does NOT need the 15″ archive.** SRTM15+ V2.7 read by HTTP range from
> Scripps against the z10 Terrain Tiles at the same points: in water < 50 m deep they agree to a
> median 0.7–1.0 m (Keys, Palm Jumeirah, Tampa Bay; 0.7–1.2 m on SRTM15+'s MEASURED cells) and the
> drawn fade moves by a median 0.013–0.020; the one big difference (Bahamas, ~126 m) is on a wall
> deeper than the effect resolves. Publishing the archive (workflow `seafloor-srtm15`, by hand —
> this session's token cannot dispatch it) is for the Sea Floor page's dives, not for EarthView.
- **4.3 Cloud shadows on the ground** from the cloud volume's own optical depth (one copy of the
  cloud field; no second shadow model).

> **STATUS 2026-12-22 — 4.3 BUILT.** `js/cloud-volume.js` now exports the field as ONE chunk,
> `CLOUD_FIELD_GLSL` (uniforms, noise, column, `densityGeo(nObj, altKm, …)`, `sigmaPerKm`); the
> march's `densityAt` only converts its exaggerated world point to those two and calls it.
> `js/cloud-shadow-map.js` renders, over a window round the camera (`js/cloud-shadow.js`
> `shadowBox`: the horizon angle × 1.4, snapped; the globe past 50°), the Sun's beam
> transmittance exp(−τ) from each ground point up through THAT field in REAL km (24 samples
> uniform in altitude, the cancellation-free path length), 512² (256² on a software renderer),
> re-rendered only when the window, the Sun or the cloud clock moves (≥ 250 ms / 2 s apart).
> EARTH_FRAG (`EARTH_CLOUD_SHADOW_MAP`, earth.html's physical path only) multiplies the DIRECT
> BEAM by it — the sky light is untouched, so a shadowed field keeps its skylight. Outside the
> window the globe keeps the legacy model shade, feathered in; the terrain patch compiles
> without it, which FREES two samplers (16 → 14, measured). MEASURED (planted 0.7–2.3 km deck,
> the Sun in the west): the shadow pattern lies due east of the same pattern marched straight
> up by 4.0 km at a 25° Sun and 13.2 km at 8° (inside h·cot e for the deck: 1.5–4.9 and
> 5.0–16.3 km), ratio 3.26 against cot's 3.32; shaded ground ×0.32, sunlit ground ×0.99. The
> legacy shade put a fixed 7.5 km deck's offset at H / max(sin e, 0.20): 4× too far at noon
> and frozen below 11.5° (the node gate's control). `?cloudshadow=legacy` is the A/B.
> Not done: the ground is the sphere (terrain height is not subtracted, as for the drawn
> volume); one Sun direction per window; the cost (~1 ms per render on a desktop GPU, by
> estimate) is unmeasured on real hardware. Gates: `node tests/cloud-shadow.mjs` +
> `npx playwright test tests/earth-cloud-shadow.spec.js --workers=1`.
- **4.4 STATUS (2026-12-22): SLICE 1 BUILT — WATER.** ESA WorldCover v200 (2021, 10 m, CC BY 4.0 —
  checked: the dataset's own attribution text is in `WC_ATTRIBUTION` and on the LOD readout's
  hover) is read by `/api/landcover/worldcover` (range reads of the public COGs on
  esa-worldcover.s3.eu-central-1.amazonaws.com — reachable from the sandbox; 3° files, 8-bit,
  DEFLATE, PixelIsArea, 7 overviews) through the PURE `js/worldcover.js`, which writes each
  Mercator tile as MATERIAL FRACTIONS (R water, G permanent snow/ice, B tree, A coverage) from a
  4 × 4 grid of samples per output pixel — fractions filter, class codes do not. The client loads
  them through the ONE tile store beside each ring's heights (never awaited by the mesh; the detail
  pass re-runs once when they land) and folds water + coverage into the detail texture's unused
  ALPHA as `w·c + 2·(1 − c)`, so the terrain shader reads it with NO new sampler (14 of 16 then; slice 2 took the 15th)
  and `wcAlphaWater` puts it in place of the globe's 20 km mask; where WorldCover has no file (open
  sea) the globe's mask decides as before. Water then gets the existing glint/Fresnel/seafloor path.
  MEASURED: on the real Chatfield Reservoir tile (Denver, z12) the independent AWS elevation is
  flattest under WorldCover's water at ZERO offset (median deviation 0.24 m; every 1–6 px shift is
  worse, 5 px doubles it); cold tile 1.9 s, a neighbour 0.9 s. Browser gate: a planted lake over
  Colorado (where the globe mask says land) draws as water (colour gap 45 vs 0.9 with it off).
  Open: snow/ice and trees are in the tiles but not drawn yet (seasonal snow needs MODIS);
  roughness per class; small-scale water normals; the map is 2021's (a reservoir drained since is
  still water) and is not yet checked against the 10 m imagery's own water.
- **4.4 STATUS (2026-12-23): SLICE 2 BUILT — FORESTS (and snow/ice plumbed).** The WorldCover
  tiles' tree and permanent snow/ice fractions go into one RGBA8 material texture per ring
  (`materialSampler`, coverage-premultiplied, bilinear; ~1 MB a ring), the terrain's 15th of 16
  samplers. `js/earth-canopy-brdf.js` (PURE) is MODIS's kernel-driven BRDF (RossThick with
  Maignan's 1.5° hotspot + LiSparse-Reciprocal, the operational h/b = 2, b/r = 1) drawn as the
  RATIO R(view)/R(nadir) under the same Sun, multiplying the direct beam only: straight down it is
  exactly 1 (the imagery as published), oblique it brightens a canopy with the Sun behind the camera
  (the hotspot: 1.19× at θs 30°/θv 45°) and darkens it looking toward the Sun (0.77×). Angles are
  taken about the TERRAIN normal. The class weights (tree f_vol 0.6, f_geo 0.2; snow f_vol 0.1) are
  FROM MEMORY, `verified: false` — a search found the product's definition but no per-class table.
  Snow stays near Lambert on purpose: real snow peaks FORWARD at grazing angles, which this kernel
  family cannot express. MEASURED on the real Chatfield tile: tree share 6.3 % on the detail grid vs
  6.1 % in the tile's own pixels. Browser gate (`tests/earth-canopy.spec.js`, planted forest half, Fly
  camera 35° down): forest/bare 1.336 with the Sun behind vs 0.868 ahead (×1.54); Lambert 1.009 / 1.009
  (the control); Map centre 41.47 both ways (nadir identity). Open: snow's forward peak (needs a snow BRDF), seasonal snow
  (MODIS), canopy colour change with angle (the ratio is grey), and the ring-edge sharpness step
  (no parent material texture — the 16th sampler is not spent on it).
- **4.4 Materials from land cover.** ESA WorldCover 10 m (CC BY 4.0 — verify) classes → roughness,
  specular, water mask; snow from the daily MODIS snow product; water gets the existing Cox–Munk
  glint with the live 10 m wind plus small-scale normal maps.
- **4.5 STATUS (2026-12-22): BUILT — EYE ADAPTATION.** `js/earth-exposure.js` (PURE, `node
  tests/earth-exposure.mjs`) sets the exposure from THE LIGHT AT THE CAMERA, never from the frame:
  the sky model's own beam (`sunTransmittance`, weighted by the Sun's height above the APPARENT
  horizon, so a camera above the sunset keeps it) + the surface model's skylight + night floor. So
  no framing can move it — the Sun page's controller had to learn that a frame mean is not a light
  level; here the model already knows the light. Gain = (E_ref/E)^0.5, BRIGHTEN-ONLY (exactly 1
  with the Sun ≥ 30° up, so every daylight number is unchanged), capped ×4 (night stays night),
  opening over 3 s and closing over 0.6 s on wall time (exact exponential), applied as gain^w with
  the sky's inside weight (exactly TONE_EXPOSURE above 100 km). All four numbers are DISPLAY
  choices, printed in the LOD readout while it brightens. MEASURED at 2 km: ×1.29 at 15°, ×2.45
  at 5°, ×3.63 at 2°, ×4 from twilight. `?exposure=0` / `__evExposure().setEnabled(false)` is the
  A/B; `tests/earth-exposure.spec.js` holds four poses at one point to the same exposure while the
  frame mean moves > 2× (the control). Not done: the rain layer's dots are colour-matched to the
  BASE exposure and drift brighter at dusk; the `?hdr=0` path has no exposure to adapt.
  FOUND WHILE GATING IT, AND FIXED (2026-12-23): `tests/earth-sky.spec.js`'s orbit check compared
  two PAGE LOADS at 400 km (< 1 % of pixels moved) and failed 4–16 % with the inside path off on both
  sides. Two causes, both measured: the shot was taken while the page was still redrawing after the
  fly and the Sun move (first pair of shots 47 % apart, every later pair 0.00 %), and two loads of the
  SAME url a minute apart, settled, still differ by 7.9 % on the lit globe (A vs `?sky=0`: 0.7 %) —
  something drawn follows the wall clock between loads. The gate now takes SETTLED shots and judges
  orbit inside one page: the frame repeats (0.00 %), and `__evSky().force(1)` at the same pose — the
  negative control — moves 69 %. The cross-load number is logged, not gated.
- **4.5 HDR + exposure.** Ground views need eye adaptation (the Sun page's exposure controller is
  the pattern: meter, accommodate, never let framing change brightness).

## 7. Phase 5 — beyond the ground (optional, owner's call)

- 3D buildings from Overture Maps (ODbL/CDLA — verify) as extruded footprints beyond ~2 km
  zoom; vegetation impostors from WorldCover + canopy height (Meta/WRI 1 m canopy, verify licence).
- WebGPU renderer behind a flag (three r16x WebGPURenderer) once the shader set is ported —
  compute-shader tile decode, mesh shading-like culling. Not before Phases 0–4.

## 8. Performance budget

Desktop GPU: 60 fps at 1440p in Fly mode at 300 m AGL. Phone: 30 fps, imagery to 30 m, no
procedural detail. Software GL: terrain stays off (exists). Rules: all tile decode in workers
(the DEM store pattern), GPU-compressed textures, one generation swap per frame max, render
cost measured per phase on a GPU and recorded here — headless timings are not a budget.

## 9. Gates (every one with a negative control)

Node: B2 floor arithmetic; river width law; tier colour match; RTE split exactness;
terrain-clearance never below ground. Browser (`tests/earth-terrain-zoom.spec.js`, new): the
zoom ladder above (orbit → 300 m) asserting plan, floor, imagery tier and no black ground at
each rung; seeded drags at the floor (B3); stubbed half-black GIBS tile (B1). Real-hardware:
a `@gpu` visual baseline at five fixed poses (Alps, Grand Canyon, Himalaya oblique, Oklahoma
noon — the owner's view —, Norwegian coast), captured on a networked GPU machine.

## 10. Order and rough size

| Phase | What | Size |
|---|---|---|
| 0 | B1–B5 fixes | 1 PR each, small |
| 1 | landable camera, RTE, log depth | 2–3 PRs |
| 2 | imagery quadtree + Sentinel-2 bake | the big one: bake pipeline + renderer, 3–5 PRs |
| 3 | GPU heights, CDLOD, sub-30 m synthesis | 2–3 PRs |
| 4 | atmosphere LUTs, horizon maps, materials | 3–4 PRs |
| 5 | buildings / WebGPU | owner's call |

Decisions the owner needs to make: (1) is 0.1's fix — yesterday's VIIRS + coverage alpha — the
right default, or should the base be a cloudless mosaic and VIIRS an opt-in "today" layer?
(2) build our own Sentinel-2 cloudless mosaic (R2 storage + a GitHub Actions bake) vs. a third-
party tile service; (3) is disclosed procedural sub-30 m detail acceptable on this site at all.
**Answered:** (2) build our own (2026-12-21, built); (3) NO — real data only (2026-12-21): the
finest terrain is GLO-30's own 1″ posting and nothing is synthesised beneath it.

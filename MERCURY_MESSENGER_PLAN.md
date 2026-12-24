# Mercury from MESSENGER — real surface for mission planning

Status: **M0 + M1 BUILT** (2026-12-20) — `scripts/build-mercury-surface.py`, `js/mercury/surface.js`,
`tests/mercury-surface.mjs`; **M3 BUILT** (2026-12-21) — `js/mercury/shadow.js`,
`tests/mercury-shadow.mjs`; **M2 BUILT** (2026-12-21) — `js/mercury/cog.js`,
`js/mercury/tiles.js`, `api/mercury/tile.js`, `tests/mercury-tiles.mjs`; M4 BUILT (`js/mercury/slope-thermal.js`, `tests/mercury-slope-thermal.mjs`); M5 BUILT on the bucket's data (`scripts/build-mercury-polar.mjs`, `js/mercury/polar.js`, `js/mercury/polar-view.js`, `tests/mercury-polar.mjs`; north heights MLA since 2026-12-21, checked against the published cold traps — south an undercount, measured); M6 first slice BUILT (spacecraft in orbit: `scripts/build-mercury-orbits.mjs`, `js/mercury/spacecraft.js`, `js/mercury/orbit-view.js`, `tests/mercury-spacecraft.mjs`; landing-site screening BUILT 2026-12-22: `js/mercury/landing.js`, `js/mercury/landing-view.js`, `tests/mercury-landing.mjs`). Owner goal: mercury.html detailed
enough to plan missions to Mercury. Today the globe's craters are a STATISTICAL
pattern (`moon-craters.js` bands) and the page says so; every close-up number
that depends on the ground (elevation, slope, shadow, sunlit hours) is missing.
This plan replaces the invented ground with MESSENGER's, layer by layer, with the
same rules as the rest of the site: baked, pinned, gated against an independent
read, every number badged measured / derived / modelled / assumed.

---

## 1. What exists, and where (MEASURED 2026-12-20)

USGS Astrogeology's public bucket **`asc-pds-services.s3.us-west-2.amazonaws.com`**
is reachable from this environment AND from a browser (CORS `*`, `Range` allowed).
The PDS nodes (pds-imaging.jpl.nasa.gov, pds-geosciences.wustl.edu), USGS's web
hosts and messenger.jhuapl.edu are NOT reachable here. Everything in §2 comes
from the bucket; §5 (poles) is the one phase that needs a host allowed.

| Product | Key (bucket) | Layout | Notes |
|---|---|---|---|
| USGS global DEM v2 (Becker et al. 2016), 64 ppd = 665 m/px | `mosaic/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif` (530,934,581 B, md5 `3f23d69d…fa3`) | **uncompressed** int16, 23040×11520, 1 row/strip, data from byte 92981, clon 180°, scale 0.5 m, offset 0, radius 2439.4 km | Also a COG (LZW, 512² tiles, 6 overviews, clon 0): `wms_basemaps3/Mercury/Messenger/…_DEM_Global_665m_v2_32bit_clon0_cog_noOffset.tif` |
| MDIS low-incidence (LOI) basemap, 256 ppd = 166 m/px | `mosaic/Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_166m.tif` (4.25 GB, md5 `51a4a939…374b`) | uncompressed uint8, 92160×46080 | `MESS-H-MDIS-5-RDR-LOI-V1.0`. Low Sun ⇒ mostly ALBEDO, little shading |
| MDIS BDR basemap, 166 m/px | `mosaic/…_BDR_Mosaic_Global_166m.tif` (4.25 GB) + COG `wms_basemaps3/…/…_BDR_…_256ppd_cog.tif` (JPEG, 512² tiles, 6 overviews) | | `MESS-H-MDIS-5-RDR-BDR-V1.0`, moderate incidence: morphology + albedo mixed |
| MDIS v8 750 nm mosaic, 250 m/px | `wms_basemaps3/…/mdis_v8_750nm_250mpp_dd0_cog.tif` (JPEG COG, 61200×30600) | | final mono mosaic |
| Enhanced / MD3 colour, 665 m/px | `mosaic/…EnhancedColor…665m.tif`, `…MD3Color…665m.tif` | 3-band uint8 | colour units (PC/ratio stretch) — a LAYER, never the true colour of the ground |
| Polar mosaics, 250 m/px | `wms_basemaps3/Mercury/{north,south}_pole/*_cog.tif` | JPEG COG, polar stereographic | |

Measured on the DEM (every 32nd row × 16th column, 518,400 samples): **no
nodata anywhere** (holes were filled upstream), range **−5,334 m … +4,359 m**,
median −268 m. ~~The southern high latitudes are interpolated~~ — CORRECTED
2026-12-20 on the full bake: that came from one row at 89.5° S (a row that close
to the pole is a tiny circle). Cell-to-cell relief on the 5.3 km grid is 46–68 m
south of 55° S against 33–58 m north of 55° N, so the south is NOT smoother and
no such claim is made. The file carries no per-pixel quality layer.

The DEM's real resolving power is coarser than its 665 m posting (stereo +
MLA tracks; the effective scale is km). Every readout prints the posting AND
says the effective resolution is coarser.

Licence: NASA mission data and USGS products are US-government works (public
domain). Credit line: *NASA / Johns Hopkins APL / Carnegie Institution of
Washington; USGS Astrogeology (DEM: Becker et al. 2016)*.

---

## 2. Phases

### M0 — Frame and provenance gate (first, small)

Before drawing a pixel, prove the map and the page agree on WHERE things are.
- `data/mercury/SOURCES.md`: every key, size, md5 (the bucket's own `.md5`), label fields.
- Prime meridian: IAU puts 20° W through crater Hun Kal. The page's body frame is
  `orbit.js IAU_ROTATION` (from memory, checked only by consequence). Gate: a
  bake-time DEM/image check that named features sit where the nomenclature says
  (Caloris, Rachmaninoff, Rembrandt, Hun Kal: deepest/brightest point within a
  few km of the catalogue centre). The centres are from memory (`verified:
  false`) unless the IAU gazetteer can be fetched — mark them so.
- Both clon conventions exist in the bucket (180° in the uncompressed DEM, 0° in
  the COG). The reader resolves it from each file's own georeference, never
  from the filename (the GLO-30 PixelIsPoint lesson): planted-pixel test + a
  negative control with the half-turn applied.

### M1 — The real globe (baked baseline, in the repo)

`scripts/build-mercury-surface.py` (stdlib + numpy, `--check` byte-for-byte,
md5 of the full source verified while streaming) writes:
- `data/mercury/dem-8ppd.bin.gz`: 2880×1440 int16 metres (5.3 km/px), BOX MEANS
  of 8×8 source pixels, row-delta + byte-shuffled (the sea-floor world-grid
  encoding, read by its ONE decoder). (built: 4.6 MB).
- `data/mercury/albedo-10ppd.jpg` (3840×1920, ≈4 km; 24×24 box means — 3840 stays
  under the 4096 texture limit of many phones) from the LOI mosaic, JPEG q85.
- Built sizes: DEM 4.6 MB, albedo 2.2 MB (6.8 MB, loaded after the first frame).
Renderer (stage.js, which still computes no physics):
- The globe becomes displaced relief through ONE `radiusAt` that every ground
  layer reads (the moon-relief / Mars anchoring rule), exaggeration printed and
  removable (×1 must be one click).
- The lighting normal comes from the DEM's slope (2-node Sobel with cos φ, the
  EarthView / Climalytix rule), so the terminator gets real ridges and basins;
  the finite-disc insolation from the sixth pass stays.
- The albedo map multiplies the airless law. **The LOI mosaic still holds some
  shading from its original lighting**: measure its correlation with the DEM's
  shading at low incidence; if it is not negligible, divide it out (gated, with
  the raw mosaic as the negative control). Never multiply image shading by
  model shading without that check.
- The statistical crater bands fade out wherever the real data out-resolves
  them and remain only BELOW the map's resolution, labelled "synthesised
  below 5 km" (the Mars / sun.html rule). `?surface=stat` keeps today's globe as
  the A/B.
- Ground HUD: elevation (measured, DEM, with posting), slope and aspect
  (derived).
- NOT built in M1: hover / click picking of a lat/lon on the real ground (the
  readout reads the view centre only).

### M2 — Close-ups (regional tiles on demand) — BUILT 2026-12-21

At the subsolar / terminator altitudes (~1,000 km) the baseline is ~5 km/px; the
sources are 166 m (image) and 665 m (DEM). Under the camera the page now draws a
regional WINDOW of the same two products, finer.

**What was measured on the bucket first (2026-12-21):**
- The tiled MDIS LOI file (`mosaic/…LOI_Mosaic_Global_256ppd.tif`, 3.2 GB) is the
  SAME mosaic as the uncompressed one M1 baked from: one real tile matched
  99.71 % of pixels exactly and the rest by ±1 DN (r = 1.00000; one row off,
  r = 0.961). It is LZW, 256² tiles, NO overviews, tiles contiguous row by row,
  and its georeference sits AFTER its 518 KB tile tables (a fixed-size header
  read misses it — the reader fetches what it lacks).
- The DEM COG holds the uncompressed DEM's heights (0.5 m per DN) rounded to
  whole metres: |difference| ≤ 0.5 m on every pixel read. LZW without a
  predictor barely compresses int16 heights (454 KB per 512² tile, 87 % of raw);
  the route re-sends them row-differenced and byte-shuffled, 192 KB gzipped.
  Its tiles sit 8 bytes apart (GDAL's leader/trailer) — one request spans them.
- The image used is the LOI, NOT the sharper-looking BDR: the BDR carries its
  own Sun's shading, and the page lights the ground itself (M1's reason).

**Built:**
- `js/mercury/cog.js` (PURE): classic-TIFF IFDs (values fetched wherever they
  lie), the tile tables read in 4 KB blocks, LZW (MSB-first, early change),
  neighbouring tiles coalesced into one range, a decoded-tile LRU.
- `js/mercury/tiles.js` (PURE): the pyramid — heights at 16 / 32 / 64 px/° as
  the file's OWN 512² tiles (no resampling), brightness at 256 px/° as the file's
  own 256² tiles or the mean of 2×2 / 4×4 / 8×8 of them (zeros = no image, left
  out); the transfer encoding; the window plan (`planWindow`: below 3,000 km,
  within 78° of the equator, half-width 30 km + 1 × altitude ≤ 1,000 km, ≤ 8 tiles
  a side, the finest image level ≤ 2 × what the screen resolves, heights capped
  at 64 px/°); assembly with the baseline filling any missing height; bilinear
  reads at the GPU's texel centres; `INSET_GLSL`.
- `api/mercury/tile` (Node, dual-mode export): a FROZEN two-file catalogue,
  validated layer / ppd / x / y, gzip body, immutable at the edge; upstream down
  is a 502 with no-store, never a cached hole; the no-argument probe opens both
  files (registered: `mercury-tiles`). Decision 1 below: built as a route (edge
  caching, one place to change the source); browser-direct stays possible.
- Renderer: the window is its OWN mesh (≤ 256² segments, body-frame vertices,
  same shaders with `#define PATCH`, shared uniforms); the globe discards the
  window's core; the outer 12 % feathers both height and brightness into the
  baseline, so the patch's edge lies on the globe.
- **The window casts its own shadows** (`shadow.js windowHorizonGrid` /
  `horizonTowardWindow`): the M3 march at the window's pixel while inside it, the
  global grid's step beyond; same geometry, floor, staleness rule and first-sample
  slope term. Only for 64 px/° windows (≤ ~300 km up), ≤ 560 nodes a side.
  MEASURED on Rachmaninoff's 8° window: 2.9 s in the worker at a 2° Sun (0.4 s
  at 30°); at a 10° Sun it finds 4,617 shaded pixels where the 5.3 km map finds
  1,516 (small craters), at 2° 28 % of the window against 20 %.
- Readout: elevation and slope from the window at its posting (labelled
  "665 m grid"), the terrain toward the Sun marched over the window, and a
  Close-up row with an on/off switch and its tile count / failures; `?closeup=0`.

**Measured on real tiles (dev server, empty cache):** 1,000 km dusk view → a
56° × 56° window at 1.3 km (32 px/°), 69 tiles, 19 s; 112 km → 8° × 8° at 166 m
image / 665 m heights, 66 tiles, 13 s. Per tile 0.3–1.0 s cold; cached at the
edge thereafter. The improvement is large: craters, rims and rays that were a
blur at 4–5 km are sharp (screenshots in the PR / session).

**Limits (said where they matter):** the DEM's real resolving power is coarser
than its 665 m posting; no window poleward of 78° (M5); the patch is ≤ 256
segments, so a 56° window's geometry is ~10 km facets (its LIGHT is per pixel);
beyond the window the baked map draws; shadows from a window at 32 px/° or
coarser are the global grid's.

### M3 — Shadows and sunlight at a site (the first planning tool) — BUILT 2026-12-21

Mercury's Sun stands low over the terminator for weeks (one solar day = 176 Earth
days; the 3:2 lock gives double sunrises at 90°/270° E), so terrain shadows are long
and decide power and temperature.

**Built, and how it departs from the plan above.** Climalytix `sun-terrain.js` was NOT
generalised: it marches a fixed bearing in a tangent plane with a d²/2R drop and takes
ONE Sun position for its whole grid — fine for a ±4° map, wrong for a global grid where
the Sun's direction differs at every node. `js/mercury/shadow.js` (PURE) marches the
GREAT CIRCLE toward the Sun from every DEM node, exact on the sphere
(elevation = atan2((R+h) cos θ − (R+h₀), (R+h) sin θ)), and Climalytix is untouched.
- **The globe** reads the horizon toward the Sun per node (half-float texture, same layout
  as the DEM) and multiplies the slope's lighting by the share of the solar DISC above it,
  relative to the sphere's own horizon (`terrainShadow` / `SHADOW_GLSL`, transliterated
  back by the gate). Switch: **Shadows** in the camera bar; `?shadows=0` is the A/B.
- **The grid is computed in the worker** — MEASURED: 1.0–1.5 s for 2.2 M marched nodes
  (~12.8 M samples) — and again only when the subsolar longitude has moved by 0.25°
  (`shadowGridStale`). The march stores max(horizon, e − 0.9° − 0.5°): below that floor
  it cannot touch the disc while the Sun is within the 0.5° margin, which is what lets most
  of the planet stop after a step or two. A local 5×5-block height bound lets it stop
  sooner still; the gate requires the grid to be IDENTICAL with and without it, and every
  floored node's full horizon to be under its floor.
- **The first sample** of a march is 5.3 km away; on a smooth sphere it lies −Δθ/2 below
  the horizontal, which a naive march would report as a dip. The bilinear ground between
  the point and that sample has elevation → the local slope as θ → 0, so the horizon of a
  smooth sphere is exactly 0 (gated).
- **"The Sun at one place"** (`siteSunDay`, new section on the page): the horizon profile
  at 1° steps, the Sun's elevation and azimuth over one solar day (2880 steps, uniform in
  time) against it, terrain sunrises/sunsets (the disc's centre crossing the horizon),
  sunlit days vs level ground, the longest night, the highest Sun, mean sunlight on level
  ground; typed coordinates, four example sites (centres from memory), or the view centre.
  The ground readout gained the terrain's height toward the Sun and the shadowed sunlight.

**MEASURED, recorded, not tuned:**
- Curvature decides more than relief: a 3 km wall's shadow on the equator reaches the
  terminator whenever the Sun is below 4.9° at the wall (closed form: min of
  H/(Rθ) + θ/2), and a 3 km wall 128 km away is below the horizon (flat ground would put it
  1.3° up — the gate's negative control).
- From Rachmaninoff's floor (27.6° N 57.6° E, centre from memory) the rim 145 km away is
  hidden by curvature: the terrain takes only 0.5 Earth days of sunlight per solar day.
  The basin's shadow at a low morning Sun lies inside its EAST (sunward) wall — gated, with
  marching away from the Sun as the control.
- The near-polar example first used (85.8° N 62.8° W, "Prokofiev", centre from memory) turned out,
  on M5's 1 km polar map, to be PLAINS (−1.5 km, sunlit 42 % of the day): the big deep crater near
  86° N is at 56–63° E. The example was then "North polar crater floor" at 86.35° N 56.82° E; on the MLA-height map
  (2026-12-21) that floor is sunlit 21 % of the day, so the example is now "North polar cold trap"
  at 87.76° N 79.56° E — NP 3, the largest published northern cold trap (Deutsch et al. 2016 as
  reprinted by Steckloff et al. 2026), permanently dark on the polar map.

Limits, said on the page: 5.3 km cells (no crater under ~20 km casts a shadow), the
shadow multiplies the slope's Lambert term (a slope already turning from the Sun is dimmed
twice over less than a solar radius), Mercury's 2′ obliquity and the Sun's 0.003° parallax
are ignored, sunlight is on level ground (no panel tilt).

### M4 — Temperature on real slopes — BUILT (2026-12-21)

`js/mercury/slope-thermal.js` (PURE) drives the SAME regolith column
(`thermal.js runColumn`, through an additive `flux` hook — omitted, bit-identical)
with what a FACET at a site absorbs: the direct Sun on the tilted surface, cut by
the facet's own plane and by M3's horizon profile (taken as the smaller visible
share — exact on level ground, where it IS M3's sunlight × (1 − A), gated to
1e-14); plus, from the share Ψ of its sky that is ground — max((1 − cos β)/2,
⟨sin²H⁺⟩), never the sum, because the horizon march already sees the hillside
the facet lies on — that ground's infrared (ε²σT_g⁴) and once-scattered sunlight,
with the ground at the LEVEL-ground temperature of the same moment (an estimate,
said). Level ground with no terrain is bit-identical to the page's column
(Object.is). The site card ("The ground's temperature here") runs it in the
worker (`'sitethermal'`, ~35 ms on the DEM's own slope) for the DEM's slope, level
ground, or a facet the reader types (a pad, a radiator), beside level ground with
no terrain on the site chart's time axis.

Measured / gated: at 60° N a 20° equator-facing slope peaks at 664 K against level
ground's 594 K and a pole-facing one at 465 K; noon peaks sit within 12 K of
radiative equilibrium at the facet's own Sun elevation; at 90° E a 25° east
slope peaks at hour angle −38° and a west one at +38° (level 0°); a 15° rim makes
6.7 % of the floor's sky ground and warms its night minimum by more than 3 K
against the same rim with Ψ forced to 0 (the control). At the default site
(Rachmaninoff's floor) the DEM's slope is 0.7° over 11 km and the floor's
temperature barely differs from level ground — the planning value is at sites
with real slopes and in typed facets.

Not modelled, said on the page: lateral heat flow, roughness below the 5.3 km
grid (which warms the morning side of every small crater), different regolith on
slopes, a wall's own temperature (it is taken as level ground's).

### M5 — The poles — BUILT on the bucket's data (2026-12-21)

Built: `scripts/build-mercury-polar.mjs` (Node; reads the bucket through `js/mercury/cog.js`, whose
`CogReader` gained an additive `global: false` for projected files) → `data/mercury/polar-{north,south}.bin.gz`
+ `polar.json` (`--check` recomputes byte for byte; ~5 min on 4 cores, ~300 MB downloaded) →
`js/mercury/polar.js` (PURE) → `js/mercury/polar-view.js` (the page's "the poles" section) and a row on the
site card for sites within 10° of a pole.

- **Grid:** polar stereographic on the 2439.4 km sphere, true scale at the pole, central meridian 0° —
  the projection USGS's polar mosaics use (their GeoKeys are read and checked: transform 15, PixelIsArea,
  sphere 2440 km, scale 1). Heights are the SAME USGS DEM v2 (its 64 px/° COG, polar caps to 71°)
  resampled to 500 m; the map is 1 km poleward of 80°.
- **Shadow:** shadow.js's march, made reusable (`marchWith`: any sampler, a ceiling as well as a floor —
  additive, the global march is unchanged and its 39 checks still pass). For every cell the Sun is walked
  through every hour angle (1°); the horizon toward it is clamped to [e − m, e + m] with m = 0.9° + 2′,
  which decides the disc's visible share exactly and stops most marches at once. Permanently dark = no part
  of the disc ever visible with the Sun at its largest and raised by its full declination (conservative).
  Sunlit share = the time-average of the visible share over one solar day (720 samples, uniform in time).
- **Measured (first build, DEM v2 at both poles; the north is superseded below):** north 1,907 km² permanently dark poleward of 80° (0.34 %), 1,062 km² poleward of 85°;
  south 2,596 km² (0.46 %) and 1,141 km². Mean sunlit share poleward of 80°: 43 % north, 41 % south.
- **Checks** (`tests/mercury-polar.mjs`, 54): map heights against M1's independently baked 5.3 km DEM
  r 0.9987 / 0.9984 (mirrored: 0.06 / −0.05); permanently dark cells image at a median 4 DN (north) and
  14 DN (south) in MESSENGER's basemap against 85 / 80 overall, the same cells turned 180° or mirrored at
  54–58 DN; 86 % of north permanent-shadow cells image at ≤ 10 DN (south 40 %); permanent shadow lies below
  its 5 km neighbourhood 88–89 % of the time against 51–53 % for all cells; the polar march equals the
  global march on one analytic hill to 0.002°; a walled pit at the pole is dark iff the wall stands above
  the raised Sun. The 750 nm polar mosaic against the tiled LOI is only weakly correlated (r 0.34 / 0.21,
  controls ≤ 0.07 — its images carry their own shading); the darkness check carries the orientation.
- **The south polar DEM has planar interpolations** (TIN facets) around the pole: 12,700 km² poleward of
  80° (2.2 %; 19 % of the cap poleward of 88°), detected as a 5 × 5 native window of second differences
  ≤ 1 m and flagged per cell; nothing is claimed there — and one of those places is the darkest crater in
  the south's imagery. The north has 147 km². (This corrects M1's statement that the far south is not
  interpolated: at 5.3 km cells it is not visible; at 665 m it is.)
- **Checked against the published cold traps (2026-12-21).** The PDS node (now reachable) holds no
  permanent-shadow or illumination product, only MLA's gridded topography; the published traps were
  taken from Steckloff et al. 2026 (arXiv:2606.05024) Tables A1–A2, which reprint the 20 largest
  northern (Deutsch et al. 2016) and southern (Chabot et al. 2018) cold traps as equal-area circles
  (`js/mercury/polar-literature.js`, `verified: 'search'` — a CHECK, never imported by polar.js).
  On DEM v2 heights the north map recovered only 14–16 % of the published area: DEM v2 is ~3×
  smoother than MLA at 1 km (relief 28–36 m vs 88–93 m) and its correlation with MLA falls from
  0.93 at 80–84° to 0.29 at 88–90°. **The north is now built on MLA's 250 m polar grid**
  (`hdem_75n_250m.img`, PDS MESSMLA_2101, sha-pinned; box-averaged to 1 km — the box size chosen by
  the IMAGE check, not by any total; blended in from DEM v2 over 75.5–76°). Measured: published traps
  found 95 % (84–90°) and 69 % (80–84°) by area (mirrored / turned circles: 34 % / 7 %); north
  permanent shadow 18,804 km² poleward of 80°, 9,686 km² poleward of 85°; 77 % of it images at
  ≤ 10 DN. **The south has no MLA grid** (MESSENGER's orbit was eccentric over the north) and stays on
  DEM v2: it finds 6 % (84–90°) and 19 % (80–84°) of the published southern traps — pinned in the gate
  as a MEASURED SHORTFALL (the largest published southern trap, SP 271, is a shallow, half-sunlit
  floor on the DEM while imaging at 1 DN). The published totals (north 12,500–14,600 km², south
  43,000 ± 14,000 km²) are quoted on the page and NOT compared: their latitude range is not stated.
- **Not done / owed:** a southern grid fine enough to find the published traps; the radar-bright deposits (ice); craters under ~2 km (the DEM's resolution —
  our map surely undercounts); terrain past 72°; scattered light; temperatures in permanent shadow
  (M4's column at a polar cell is the next step).

### M6 — Mission geometry (beyond MESSENGER's map)

BepiColombo MPO/Mio and MESSENGER's own orbits from JPL Horizons
(`ssd.jpl.nasa.gov` is allowed): ground tracks over the real map, eclipse
seasons, the planet's IR load on a spacecraft at periapsis (a Mercury design
driver), and landing-site screening (slope, sunlit hours, temperature).

**First slice BUILT (2026-12-21): spacecraft in orbit.**
- **Data.** `scripts/build-mercury-orbits.mjs` fetches Horizons state vectors
  (ICRF, Mercury-centred, TDB, 5-minute step, CSV) and packs them as delta-coded,
  byte-shuffled int32 metres and mm/s (`data/mercury/orbits/*.bin.gz`, ~0.7 MB
  for four tracks; index `data/mercury/orbits.json` carries each file's Horizons
  revision date). `--check` re-fetches and names what moved. Tracks: BepiColombo
  MPO (−121, 2026-11-21 → 2027-04-11, revised 2026-12-15 — a PREDICTION past the
  last executed manoeuvre), MESSENGER (−236) for its first Mercury year, a 2012
  week in the 8-hour orbit and its last week. Mio has no Horizons trajectory yet
  (said on the page).
- **MEASURED, against Horizons itself** (`tests/fixtures/mercury/orbits-check.json`,
  REAL, written by the bake — never hand-edit): cubic Hermite at 5 min reproduces
  Horizons' 1-minute rows to 0.10 km (MPO), 0.32 km (MESSENGER 2015, 200 km
  periapsis); linear interpolation is the control. The sub-spacecraft point,
  turned into Mercury's frame with the page's own IAU rotation (`bodyMatrix`,
  recalled constants), agrees with Horizons' own planetodetic sub-observer point
  to 0.016° on all three — which also checks those IAU constants and the
  UTC→TDB step; reading UTC as TDB is the control. The Sun direction from the
  page's mean elements agrees with Horizons to 0.01°. MPO's science orbit reads
  474.6 × 1506.7 km, 2.361 h, i ≈ 90°.
- **Kernel** `js/mercury/spacecraft.js` (PURE): the pack, Hermite state, body
  point, osculating elements about Mercury's equator (round trip gated), eclipse
  as the visible share of the solar disc at true radii (`eclipse-geometry.js`),
  β, orbit cutting by periapsis, and the planet's load on a nadir-facing plate
  — every direction the plate sees followed to the ground (rings uniform in
  τ = 1 − √(1 − w/w_max), refining the limb: uniform in w a terminator near the
  limb cost 10 %, measured), εσT⁴ from the page's ground temperature plus
  Lambert-reflected sunlight at the Bond albedo. Gated as an identity on a
  uniform sphere (εσT⁴(R/r)², exact) and against an independent integral over
  the GROUND on a non-uniform field (≤ 1 %); the plate without its cosine is the
  control.
- **Page** (`#mc-craft-sec`, `js/mercury/orbit-view.js`, computes nothing): picker,
  time slider within the track, Now (only inside the span), Play (one orbit in
  20 s); ground track over MESSENGER's brightness map with the night side, the
  spacecraft's horizon and the periapsis, orange in sunlight / blue in shadow; the
  readouts (altitude, sub-point, speed, sunlight on the spacecraft, β, osculating
  orbit, this orbit's eclipse, the planet's load); one orbit's altitude and load;
  every orbit's eclipse minutes, β and periapsis altitude (click to go there). A
  map tap sends the point to "The Sun at one place". The orbit is also drawn on
  the 3D stage over the ground it overflies (`toStageMso`, the stage's drawn
  subsolar longitude), switch `#mc-craft-3d`.
- **MEASURED on MPO's file:** eclipses up to 102 min per orbit in the early
  8.3-hour orbit and ~40 min per 2.36-hour orbit in March 2027, in seasons set by
  β; at a dayside periapsis the planet puts ~3.7 kW/m² of infrared on a
  nadir-facing plate (with the heat-flow ground) — the design driver the
  mission is known for.
- **Not done / owed:** Mio (no trajectory); thermal loads for other plate
  orientations and the spacecraft's own attitude; terrain in the planet's view
  (the load sees a sphere); a refresh path when ESA revises MPO's plan (re-run
  the bake; the fixture moves with it).

**Second slice BUILT (2026-12-22): landing-site screening.**
- **Kernel** `js/mercury/landing.js` (PURE): every 1° cell judged on three things
  a lander team asks first, each from a model the page already runs —
  - *slope*: the share of the cell's 64 DEM nodes whose slope (surface.js
    `slopeAt`'s own central difference over 11 km, computed once per node; equal
    to `slopeAt` at 400 nodes to 1e-4°, no cos φ is the control) is under the
    limit. A lower bound on what a lander meets at its few-metre scale, said;
  - *hottest level ground* over the solar day: the heat-flow field's per-column
    maxima, interpolated (within 6 K of a column run at 25° N 37° E; the 3:2 lock
    checked by running 217° E: same peak to 0.5 K);
  - *landing light*: Earth days per solar day with the Sun's centre between two
    elevations, level ground. With the axis upright sin e = cos φ cos(λ − λ☉), so
    it is a fraction of ONE sorted list of cos(λ − λ☉(t)) per longitude, read at
    sin e / cos φ — equal to direct sampling within one time step (dropping cos φ
    misses by > 5 d, the control).
  Passing cells are grouped 8-connected across the antimeridian (wrap off is the
  control) and the SMOOTHEST passing cells (median slope, then relief in the
  cell), ≥ 400 km apart, are the ranked candidate sites. A flat synthetic DEM
  passes the slope test everywhere, a 5° tilt fails a 3° limit everywhere.
- **Defaults** (3° on ≥ 95 % of the cell, ≤ 600 K, Sun 5–30° for ≥ 10 d) are the
  reader's starting point, `verified: false` — no mission's requirements were read.
- **MEASURED on the real DEM:** 25.6 % of the surface passes, in 681 patches;
  the hot poles (0°/180° E) fail on heat (705 K peak vs 573 K at the warm pole) and
  the high latitudes on light; the smoothest sites are equatorial plains near the
  warm poles (≈ 586 K peak, ~43 d of landing light) and southern plains around
  60–70° S (80 m relief in a 1° cell). Smooth on a 5.3 km grid can also mean
  poorly resolved: the screen cannot tell the two apart.
- **Page** (`#mc-ld-sec`, `js/mercury/landing-view.js`, computes nothing; the
  screen runs in the worker, `'landing'`, ~0.6 s once then ~70 ms per change):
  limit sliders, the map (teal passes; "Why not" colours each failing cell by the
  limit it fails), the ranked table, a hover read-out per cell, and a tap or
  "Open" that hands the point to "The Sun at one place" for the terrain horizon
  and the slope's own temperature. The browser gate holds the page's pass share
  and sites equal to the kernel run in node on the page's own field.
- **Not in the screen (said):** rocks and craters below 5.3 km, the polar maps'
  1 km shadows, the terrain horizon (the site card), communication with Earth,
  reachability, the science.

---

## 3. Order and cost

M0 → M1 is the visible step (real globe, real terminator, real HUD numbers);
~1 bake script, 1 decoder module, stage.js changes, ~4 MB of data. M2 and M3
are the planning step. M4–M6 follow.

## 4. Open decisions (owner)

1. Tiles: route (`/api/mercury/tile`) or browser-direct from the USGS bucket. — BUILT as a route (2026-12-21); say if browser-direct is wanted.
2. Repo budget for the baseline (~4–6 MB proposed).
3. Default vertical exaggeration on the real relief (proposal: ×1 up close,
   ×5 from orbit, printed).
4. Allow `pds-geosciences.wustl.edu` when M5 starts. — DONE; it serves MLA's north polar grid (no PSR product).

## 5. Gates to add

`node tests/mercury-surface.mjs` (decoder vs a second read of the same bytes,
clon/half-turn control, named features, LOI shading check, M3 closed forms) +
`python3 scripts/build-mercury-surface.py --check` + the existing
`tests/mercury-kernels.mjs` and both Mercury browser specs.

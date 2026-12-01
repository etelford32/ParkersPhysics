# data/seafloor — sources and what is measured

Baked for `sea-floor.html`. Never hand-edit the files here; re-run the bakes.

| File | What | Baked by |
|------|------|----------|
| `index.json` | grid geometry + the deepest cell FOUND in each window | `scripts/build-seafloor-bathymetry.py` |
| `<id>.bin.gz` | one 1 arc-minute bathymetry window per site (int16 LE metres of elevation, row 0 north) | same |
| `world.bin.gz` | the whole planet at 0.25° for the globe (10 m steps, row-delta coded, byte-shuffled) — since 2026-11-29 from **SRTM15+ V2.7** (mean of each cell's 60 × 60 15″ cells) | `scripts/build-seafloor-srtm15.py` |
| `coverage.json`, `coverage-world.bin.gz` | how much of the sea floor has been MEASURED (SRTM15+ source-ID grid), by depth / ocean / latitude / cell size / source, and the 0.125° grid behind the globe's "Measured" layer | `scripts/build-seafloor-srtm15.py` |
| R2 `seafloor/srtm15/v2.7/15s/<ty>/<tx>.bin.gz` | all 64 800 one-degree tiles of SRTM15+ V2.7 at 15″ with each cell's source class, read by dives anywhere through `/api/seafloor/tile` | `scripts/build-seafloor-srtm15.py` via `.github/workflows/seafloor-srtm15.yml` |
| `casts.json.gz` | the 8 deepest real temperature casts within 150 km of each site | `scripts/build-seafloor-casts.py` |

## Bathymetry — a grid, not a survey

Source: the public **AWS Terrain Tiles** bucket (`s3.amazonaws.com/elevation-tiles-prod`, Terrarium
encoding; Mapzen/Tilezen). Its ocean is **NOAA ETOPO1** (1 arc-minute, doi:10.7289/V5C8276M) with
**GEBCO 2014** where finer. Most deep-ocean cells are depth PREDICTED from satellite altimetry,
tied to sparse ship tracks. Expect tens to a few hundred metres of difference from a multibeam or
lander sounding in a trench; `js/seafloor/bathy.js` `GRID_VERTICAL_UNCERTAINTY_M` (150 m) is a
stated order of magnitude, not a measured error of this bake.

gebco.net and ncei.noaa.gov were egress-blocked at build time; the AWS bucket is the one
bathymetry host that was reachable. A direct GEBCO 2024 (15 arc-second) bake would be the upgrade.

Attribution: ETOPO1 — NOAA NCEI (public domain). GEBCO — GEBCO Compilation Group. Terrain Tiles —
Mapzen / Linux Foundation, see https://github.com/tilezen/joerd/blob/master/docs/attribution.md

## SRTM15+ V2.7 — the 15″ grid and what has been measured (2026-11-29)

Source: **SRTM15+ V2.7** (April 2025) and its source-ID grid **SID_V2.7**, Scripps Institution of
Oceanography, `topex.ucsd.edu/pub/srtm15_plus/` (reachable from the build environment; GEBCO's own
hosts are not). Tozer, B., Sandwell, D. T., Smith, W. H. F., Olson, C., Beale, J. R. & Wessel, P. (2019),
Global bathymetry and topography at 15 arc sec: SRTM15+, Earth and Space Science 6, 1847–1864,
doi:10.1029/2019EA000658. V2.7 is the base layer of GEBCO_2025; its README credits SWOT-improved
predicted depth and Deep Argo soundings. Files sha256-pinned in the baker.

LICENCE, as stated: the SRTM15 README says the data "are derived from public domain sources and these
data are also in the public domain" — that sentence is in its 2014 section and is not repeated for V2.x,
and some listed sources are marked "private" (shown only through the gridded product). Recorded as
stated, not as a ruling; credit Tozer et al. 2019 and the README.

- **Depth everywhere** (globe + dives): SRTM15+ replaces ETOPO1. A dive reads the 15″ tiles from R2 and
  samples them bilinearly onto the page's 1′ dive grid; the 15″ cells inside the window are also read
  directly (deepest cell, measured share). If the archive cannot be read the dive falls back to ETOPO1
  Terrain Tiles and says so.
- **The 28 named site windows, their trench fits and the published comparisons are STILL ETOPO1 (1′).**
  Moving them re-measures every fitted number; coverage.json carries an SRTM15+-vs-ETOPO1 deepest-cell
  table for the 28 sites so the difference is visible meanwhile.
- **Measured vs predicted**: a 15″ ocean cell (elevation < 0, not a lake source) is MEASURED when its SID
  is non-zero. The class of source comes from `sid_filelist_metadata.txt.V2.4` — the only list published
  — by the provider category's own text (`CLASS_OF_CATEGORY` in the baker); ids newer than that list are
  counted as "unlisted". Charts & compilations are counted inside "measured" and also reported on their
  own, because a digitised chart contour is not a sounding. The share depends on the cell size used to
  count it, so coverage.json gives 15″, 1′ and 5′; never quote one without its cell size.
- **Ocean basins** in coverage.json are our own approximate split (rule in the file), not IHO.

## Satellite gravity — the instrument that measures everywhere (2026-11-30)

Source: **Sandwell & Smith global marine gravity V34.1** (September 2026) and its error grid,
`topex.ucsd.edu/pub/global_grav_1min/` (`grav_34.1.nc`, `grav_error_34.1.nc`; 1′ pixel-registered,
±80° latitude; sha256-pinned in `scripts/build-seafloor-gravity.py`). Free-air anomaly from satellite
ALTIMETRY only — no ship soundings go into it, which is why it can be scored against them.
Cite Sandwell et al. (gravity from satellite altimetry; the README lists the versions). Licence not
stated in the README beyond attribution; recorded as such.

- `<id>.grav.bin.gz` + `gravity-index.json` (`scripts/build-seafloor-gravity.py`): per site, 2′ cells
  ±3.5°, SRTM15+ depth (mean of 8×8 15″), gravity (mean of 2×2 1′), its error (max of 2×2) and how many of
  the 64 15″ cells were measured. Molloy Deep is skipped (its window passes 80°N, where the gravity grid
  stops) — never filled.
- `gravity-scores.json` (`scripts/build-seafloor-gravity-scores.mjs`, `--check`): the kernel's block
  hold-out scores. MODEL constants (density contrast, the 160 km band edge, the cutoff candidates) are
  textbook / from memory, `verified: false`. The ~138 m figure quoted beside it is the SRTM15+ V2.6
  README's own global number — not comparable to a whole-block hold-out in trench country, and the page
  says so.

## Multibeam — real ships' soundings (2026-11-30)

`multibeam-index.json` + `<id>.mb.bin.gz` (12 sites) are baked by `scripts/build-seafloor-multibeam.py`
from NOAA NCEI's multibeam archive on the public AWS bucket `noaa-dcdb-bathymetry-pds` (`mb/ships/…`),
reading MB-System's generated `.fbt` (format 71, record version V4 only), `.fnv` and `.inf` per swath
file. Every file used is pinned (key, bytes, sha256 of all three) in the index, with the checks it passed
against its own `.inf` and `.fnv`; `--check` re-reads the pinned files and reproduces the outputs byte for
byte. The cruise per site is the one SRTM15+'s own source list credits most near the site. Stored per
15″ cell: the ship's mean depth, the first ping that reached it, and SRTM15+'s depth and source flags on
the same cell. Two real swath files with their `.fnv` and `.inf` are kept in
`tests/fixtures/seafloor/mb/` for `tests/seafloor_multibeam_test.py` — never hand-edit them.
Absorption (Francois & Garrison 1982) is written from memory and marked `verified: false`.

## Survey simulator inputs (2026-11-30)

`survey-inputs.json` is DERIVED by `scripts/build-seafloor-survey.mjs` (`--check`) from files above: the
coverage grid's unmeasured area placed in 250 m bands at the 0.25° world depths, and the swath law
(swath width ÷ depth) measured on the baked multibeam cruises. `survey-grav-error.bin.gz` is the mean of
Sandwell & Smith V34.1's own 1′ error grid in each 0.25° cell (`scripts/build-seafloor-survey-grav.py`,
`--check`, same pin as the gravity windows; 255 past ±80°, never filled). Fleet speeds and days at sea
are ASSUMPTIONS shown as controls; the published fleet estimate is from memory, `verified: false`.

## Diving anywhere — read live, same source

Away from the 28 baked windows, `sea-floor.html` reads the SAME tiles at the moment of the dive,
through the existing `/api/climalytix/dem` route (no new route, no passthrough URL), and samples
them onto the same 1′ grid (`js/seafloor/free-dive.js`). A missing tile is a failed dive, never a
flat sea floor. Tiles stop at 85° of latitude; dives stop at 80°.

## Temperature casts — measured

Source: **NOAA NCEI World Ocean Database** (Boyer et al.), the public `noaa-wod-pds` S3 bucket:
`ctd` and `osd` (bottle) files for every year, `pfl` (profiling floats) from 2014. US Government
work, public domain; cite the World Ocean Database.

Kept as archived: in-situ temperature (°C) and practical salinity. Levels flagged by WOD's own
quality control are DROPPED, never repaired. Profiles are thinned (never averaged). No
IPTS-68 → ITS-90 conversion (millikelvin at these temperatures).

The baker reads byte RANGES of the per-year netCDF files (every variable is contiguous and
uncompressed), so a year costs about a megabyte of transfer rather than the 0.1–3.5 GB file.

## What is MODEL on the page

- Sunlight with depth: Beer–Lambert with K_d = 0.04 m⁻¹ (`js/seafloor/light.js`), written from
  memory and marked unverified. The dive view's clear water and lit sea floor are display choices.

- Temperature below a cast's deepest level: the adiabat (`js/seafloor/profile.js`), labelled.
- Sound speed, potential temperature, pressure↔depth: UNESCO 1983 (EOS-80) algorithms in
  `js/seafloor/seawater.js`, gated against `tests/fixtures/seafloor/seawater-oracle.json`
  (generated by python-seawater and gsw).
- "Commonly quoted" depths in `js/seafloor/sites.js`: written from memory, `verified: false`.

## Plates and slabs — imported, not baked here

The page reads the Inner Earth page's own files, through its own kernels:

- `data/earth-interior/plates-pb2002.json.gz` — Peter Bird's PB2002 plate model (boundaries,
  Euler poles, boundary-step table). Credit Bird (2003) and Ahlenius/Nordpil (ODC-By).
- `data/earth-interior/slab2.json.gz` — USGS Slab2 (Hayes et al. 2018), top of the subducted plate.

A closing or sliding rate is the rigid rotation of one plate relative to the other at that spot.

- The bending plate (`js/seafloor/trench-model.js`): the universal elastic-plate trench profile
  (Caldwell et al. 1976; Turcotte & Schubert) on a fitted straight regional slope, fitted to the
  median of nine parallel sections of this page's own bathymetry. MODEL. The effective elastic
  thickness is printed only when the fit passes its tests, one of which is that it survives leaving
  out the farthest quarter of the profile; E, ν and the densities are textbook constants. The formula
  was written from the textbook derivation and is checked by its own identities and by planted-plate
  recovery, and since 2026-11-23 against two published tables (below).

## Published trench measurements — the check, not an input

`js/seafloor/trench-literature.js`, transcribed from the papers' own tables on 2026-11-23:

- Garcia, E. S. M., Sandwell, D. T. & Bassett, D. (2019), Outer trench slope flexure and faulting at
  Pacific basin subduction zones, Geophys. J. Int. 218, 708–728, doi:10.1093/gji/ggz155 — Table 2.
  PDF read from the Sandwell lab's publication list (topex.ucsd.edu).
- Zhang, F., Lin, J., Zhou, Z., Yang, H. & Zhan, W. (2018), Geophys. J. Int. 212, 1429–1449 — Tables 1
  and 3. PDF read from the co-author's publication list (cuhk.edu.hk). The printed "Te reduction"
  column is reproduced from the transcribed thicknesses in all 28 rows (the transcription gate).
- Levitt, D. A. & Sandwell, D. T. (1995), JGR 100, 379–400 — read for its conclusion (large scatter in
  single-profile thicknesses); its scanned table is not transcribed.

Not obtained: Hunter & Watts (2016, GJI 207, 288–316) — the repository link returned 404; Bry & White
(2007). The sea-floor ages shown come from Garcia's table (Müller et al. age grid), not from the grid itself.

A site's thickness is quoted only from FIVE such fits 80 km apart along the trench (median and full range,
at least three passing), with seamounts masked by a stated rule; a single cross-section is never quoted
where five are available.

## Wide windows — the same source, further out

`<id>.wide.bin.gz` (the 17 sites of kind `trench`): ±5° of latitude at 2 arc-minutes (3.7 km), sampled
from the same AWS Terrain Tiles at zoom 6 by the same baker, same encoding; geometry in the site's
`wide` entry of `index.json`. Read only by the bending-plate fit, for the sea floor 200–520 km seaward
of the trench. Depths, the 3D block and the sounder never use it.

## Sea-floor age — Seton et al. 2020 (CC BY 4.0)

`<id>.age.bin.gz` + `age-index.json` (the 17 trench sites): the age of the oceanic crust from Seton, Müller,
Zahirovic et al. (2020), *A global dataset of present-day oceanic crustal age and seafloor spreading
parameters*, G-cubed, doi:10.1029/2020GC009214 — version 2020.1, the 6 arc-minute grid on the GTS2012
timescale, from EarthByte's public server. Licence: Creative Commons Attribution 4.0. Baked by
`scripts/build-seafloor-age.py` (sha256-pinned; `--check` rebuilds byte for byte) as ±6° windows of the
source's own nodes, age in 0.1 Myr steps, no-data where the grid has no oceanic crust (continents, unmapped
crust — the Hellenic window is 6 % ocean). Nothing is interpolated in the bake.

Checked against an independent source: at the 20 of Garcia et al.'s 26 sites that fall inside these windows,
their table's ages (from the older Müller grids) agree with ours to a median 2.3 Myr, worst 5 (ours run ~4 Myr
older on the old plates — the newer grid and timescale). The windows read upside down miss (the gate's control).

What it is used for: thermal subsidence (GDH1, Stein & Stein 1992 — `js/seafloor/age.js`, coefficients from
memory, `verified: false`) is removed from the sea floor before the TWO-THICKNESS plate is fitted, the method
both published trench studies use. The grid is masked at the mapped plate boundary, so the first 0–32 km
seaward of a trench axis has no age; those points take the age of the nearest dated point seaward (within
40 km, flagged). Sediment is removed first (next section).

## Sediment thickness — GlobSed (Straume et al. 2019)

`<id>.sed.bin.gz` + `sediment-index.json` (the 17 trench sites): total sediment thickness from Straume, Gaina,
Medvedev et al. (2019), *GlobSed: Updated total sediment thickness in the world's oceans*, G-cubed,
doi:10.1029/2018GC008115, at 5 arc-minutes. NOAA NCEI distributes it as `GlobSed-v3.nc`, but NOAA, Zenodo,
PANGAEA and figshare are all egress-blocked here, so `scripts/build-seafloor-sediment.py` reads an UNOFFICIAL
copy committed (Git LFS) to the public GitHub repository AAC-Open-Source-Pool/Ocean-Floor-Mapping, sha256-pinned
(the pin equals the LFS pointer's own oid; `--check` rebuilds byte for byte). The file's own `history` attribute
(copied into the index) names `GlobSed_v2.nc` although it is distributed as v3 — which release it is cannot be
settled from here. Baked as ±6° windows of the source's own nodes, whole metres, no-data on land.

Because the copy is unofficial it is checked against an INDEPENDENT dataset: under the same windows, sediment must
thin toward young crust in Seton et al.'s ages. It does — median 119 m on 0–5 Myr crust against 305 m on
100–200 Myr; read upside down the windows give 322 vs 315 m (the gate's control).

What it is used for: the sediment's isostatic load is taken off before the two-thickness plate is fitted —
Zhang et al. 2018 eq. 1, ΔT = H·(ρm − ρs)/(ρm − ρw) with their Table 1 densities (ρs 2000, ρm 3300, ρw 1030
kg/m³), i.e. 0.573 m deeper per metre of sediment (`js/seafloor/sediment.js`). One density for the whole column
(real sediment compacts, so the true correction is smaller for a thick pile); local Airy, not flexural; crustal
thickness is not removed (Zhang removes it; no crustal model is baked). A point without a sediment value is
dropped, never treated as zero, and a section with < 90 % coverage falls back to the age correction alone.

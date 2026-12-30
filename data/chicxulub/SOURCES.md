# Chicxulub — sources and what was checked

The evidence table is `js/chicxulub/observations.js` (the ONE copy; this file
is its prose). Built 2026-11-22.

## How the numbers were checked (second pass, 2026-12-27)

The table was first built with every paper host blocked, so rows were either seen in a search result or written from memory. On
2026-12-27 the papers that can be opened from the build machine were opened: PMC's open-access bucket, arXiv, Imperial's copy of
Collins et al. 2005, one PNAS article on PMC. Each row now says how its number was checked, and is marked by its WEAKEST number:

| `verified` | Meaning | Rows |
|---|---|---|
| `true` | Read in the paper that reports it (`readIn`, `says`) | 24 |
| `'quoted'` | Read in a paper that quotes the original | 8 |
| `'search'` | Seen only in a web-search result quoting the source | 25 |
| `false` | Written from memory: the crust density and the iridium in chondrites | 2 |

`PAPERS` in `observations.js` lists what was opened, with links. **Not opened**: Range et al. 2022 and Senel et al. 2023 (their
publishers refuse automated readers), Brugger et al. 2017, Artemieva & Morgan 2017,
Renne et al. 2013, Fischer-Gödde et al. 2024. Their rows stay at `'search'`.

### What it changed

- **Sulfur**: Rodiouchkina et al. 2025 measure **67 ± 39 Gt** (2σ) from five boundary sections in North America; the 325 ± 130 Gt this
  table carried alone is Artemieva & Morgan's simulation. Both are shown. They do not overlap.
- **The sulfate climate row** paired Brugger et al.'s −26 °C with 325 Gt. Their model was given 100 Gt (Gulick et al. 2019). Fixed.
- **Global iridium**: 55 ± 3 ng/cm² is Donaldson & Hildebrand 2001, which Goderis et al. 2021 quote.
- **Energy**: now the published impactors' own ½mv², 2.7–7.6 × 10²³ J (it was a typed 1–4). The held-out energy row went from
  +1.2σ to +0.4σ; that is the published range being read properly, not the model moving.
- **Earthquake**: magnitude 10–11.5 (it was 10–11); the held-out row stays at −0.9σ with the wider width.
- **Rate**: bodies over 10 km strike 2–4 times per billion years (it said "about every 250 Myr").
- **Artemieva & Morgan's impactor**: 12 km in the press release, 10 km in Rodiouchkina et al.'s table. Not settled; the row says so.
- **Soot**: Kaiho et al. 2016 have 500–2,600 Tg of black carbon, 6–30 times less than Bardeen et al.'s 15,000 Tg. New row.
- **New rows**: ~130 m laid down on the first day; the sea back over the peak ring in 30–60 min; the peak ring's centre 7.6 km to the
  south-west and the mantle uplift's 9.3 km to the north-north-east.

### What it did not change

Nothing the reconstruction is FITTED to moved, so the asteroid is the same (16.5 km at 17.9 km/s). Raton's thickness went from memory to
search-confirmed; its width in the fit (a factor of 2.5) was left alone on purpose. Measured: a factor of 2 would move the median body to
16.1 km.

### Two new tests, never fitted

- **South-west North Dakota's spherule layer**, 0.7–1.7 cm (DePalma et al. 2019): predicted 1.5 cm, +0.5σ.
- **The sea over the peak ring**: this page's flood covers it 21 minutes after the impact, sooner than Gulick et al.'s 30–60. A miss, kept.

`scripts/chicxulub-report.mjs` prints the reconstruction; `node tests/chicxulub.mjs` gates the table (§1).

## The crater today (2026-12-29)

`data/chicxulub/today.*` and `core/*.webp`, written by `scripts/build-chicxulub-today.py` (every input sha-pinned in `today.json` `pins`). Never hand-edit.

- **Ground**: AWS Terrain Tiles, zoom 10 (~143 m at this latitude): SRTM on land, ETOPO1 at sea. Treetops and roofs are in it.
- **Gravity**: Sandwell & Smith V34.1 (topex.ucsd.edu), read by byte range. From satellites over the sea; over land the grid carries a global gravity model its notes do not name. Turned into a Bouguer anomaly with flat slabs
  (0.1119 mGal per metre of land, 0.0687 per metre of water).
- **Seen from space**: Landsat WELD annual true colour 1998–2000 (the middle of three years at each point) with Blue Marble's large-scale colour, both NASA GIBS.
- **The core**: photographs out of the PDFs of the Expedition 364 Proceedings (Gulick et al. 2017, chapters 105, 106 and 107; **CC BY 4.0, credit on the page**), turned so that down is down. Unit boundaries and the 17 fossil dates: the same,
  read. Section tops and densities: PANGAEA 862027 and 883480 (CC BY 3.0).
- **Wells** (`today.js WELLS`): M0077 in the expedition's report. Chicxulub-1 (1,080 m), Sacapuc-1 (1,000 m), Yucatán-6 (1,040–1,080 m), with their coordinates: Urrutia-Fucugauchi et al. 2025 (doi 10.3389/feart.2025.1550746), **read**; the
  oil company's own reports had put the breccia at 910–938, 925 and 1,000 m. Yaxcopoil-1 (794 m, 62 km out) and UNAM-5 (332 m, 110 km): Urrutia-Fucugauchi et al. 2011, Geofísica Internacional, **read**; it gives the three UNAM wells as
  "between 222 and 332 m". UNAM-6 and -7 one by one (282.8, 222.2 m) in search results only; their distances (152, 127 km) read in the 2025 paper.
- **Rings** (`today.js RINGS`): 40, 75 and 95 km read in Morgan et al. 2022; the sinkholes' ring, 165 ± 5 km across, more than two hundred of them, centred on the coast 17 km east of Progreso, read in Pope, Ocampo & Duller 1993 (NASA-CR-204937).
- **Water over the ring just after the impact**: 600–700 m, Lowery et al. 2018, read.
- **How it was found** (oil surveys in the 1970s, shocked rock from old wells in 1990): search results.

## The years after: one run's own output, and eight off a figure (2026-12-29)

**Tabor et al. 2019**, *Simulations of the Impact Winter at the Cretaceous-Paleogene Boundary*, PANGAEA, doi 10.1594/PANGAEA.909529, **CC BY 4.0** (keep the
credit): the output behind Tabor et al. 2020, GRL 47, e60121. `cntl_mon_30yr.nc.gz`, `soot_mon_20yr.nc.gz`, `dust_mon_20yr.nc.gz` and `SO2_mon_20yr.nc.gz` (sha-pinned, not committed). The first two, reduced to
`js/chicxulub/soot-run-data.js` by `scripts/build-chicxulub-soot-run.py --dir <dir> [--check]`. **Changes made**: sunlight at the ground averaged over the planet and divided by the
same month's before; air temperature averaged over 24 belts of latitude, land and sea apart (a mask of our own: how fast the skin cools without light), over a year around each moment;
the first six months' pace from the tropics (the run starts in January). Since 2026-12-30 the same script writes `js/chicxulub/winter-runs-data.js`: the dust and the sulfur run reduced the same way, what each calendar month adds in all three runs (steps of
0.4 °C), and rain and evaporation at the latitudes of Tanis, the Gulf shore and the Deccan. How much sulfur that run was given was not found in the files. The big file is on tape: the server answers "please wait" for some minutes.

**Morgan et al. 2022**, *The Chicxulub impact and its environmental consequences*, Nature Reviews Earth & Environment 3, 338–354, doi 10.1038/s43017-022-00283-y, read in full from
the accepted copy (par.nsf.gov, purl 10349743; sha-pinned). `js/chicxulub/climate-runs-data.js` is read off its Fig. 4 by `scripts/build-chicxulub-climate-runs.py --pdf <file> [--check]`: 4a's
eight curves (Tabor et al. 2020 and Senel et al. 2021, each with soot, sulfate and dust; two of Brugger et al. 2021; vector art, one vertex a year), and 4b,c, Brugger et al. 2021's
temperature before the impact and in the coldest year (colour bands; CC BY 4.0). The land and sea cooling of the soot study as the press gave it, 28 and 11 °C, was seen in search results; the run's own
output gives 27 and 12.

**Bardeen et al. 2017**, *On transient climate change at the Cretaceous−Paleogene boundary due to atmospheric soot injections*, PNAS 114, doi 10.1073/pnas.1708980114, was read on 2026-12-30 (PMC5594694; two days earlier the site had
served a check page). It gives: 15,000 Tg of fine soot (and 750, 1,500, 5,000 and 35,000 Tg), −16 °C, 28 on land, 11 in the ocean, sunlight under 1 % for nearly two years; soot put in near the tropopause and lifted to as much as 90 km; more than 200 °C of
warming at 45–60 km; ozone down to 20 % and an ultraviolet index about three times normal from the sixth year. Its two evidence rows are now `true`; the fine dust's mass (2 × 10¹⁸ g) is `true`, read in Toon, Bardeen & Garcia 2016 (ACP 16, 13185, doi 10.5194/acp-16-13185-2016), which calls it an upper limit with a lower limit of zero; the same paper puts the dust and most of the sulfur in at about 70 km and lets them sink below 50.

## Read from the source: the crater's opening and collapse (2026-12-27)

Collins et al. 2020, *A steeply-inclined trajectory for the Chicxulub impact*, Nature Communications 11, 1480,
doi 10.1038/s41467-020-15269-x, **CC BY 4.0**. Read directly from PMC's open-access bucket: Supplementary Movies 1–4 and the
supplementary PDF (Table 1). `js/chicxulub/crater-runs-data.js` and `crater-section.json` + `.bin.gz` are derived from them and
carry the credit; keep it with any copy. **Changes made**: the ground was traced in each frame and rounded to 50 m; the 60° run's
rock was classified by colour onto a 0.25 km raster; the page scales sizes and times to its own crater and blends between angles.
The supplement also confirms the runs' set-up: 2630 kg/m³ body and crust, 3 km of sediment (marked rock, not a separate
material), 33 km of crust, no sea.
`js/chicxulub/rock-data.js` is derived in turn from `crater-section.*` (`node scripts/build-chicxulub-surface-rock.mjs`, `--check`): which rock lies
at the ground, the path of the sea-floor rock's broken edge, and how thick the asteroid's remains lie on the melt. Same licence and credit.

## Read from the source: Tanis (2026-12-27)

DePalma et al. 2019, *A seismically induced onshore surge deposit at the KPg boundary, North Dakota*, PNAS 116, 8190,
doi 10.1073/pnas.1817407116. Read in full from PMC's open-access bucket. Used by `js/chicxulub/witness.js` (`TANIS_PAPER`): distance
~3,050 km; P, S and Rayleigh waves at 6, 10 and 13 min; rock launched at 30°–60° at the top of the air from 13 to 25 min; run-up of at
least ~10 m, at least two surges, "tens of minutes" each; spherules 0.3–1.4 mm, rare ones ~3 mm; and, from Smit et al. 1992 as quoted
there, 3–5 mm and up to 15 mm at El Mimbral. The times are a CHECK (this page's own were made without them); the height, the number of
surges and the grain sizes are inputs. The blown-down-tree figures (30 % above 40 m/s, up to 90 % above 62) are Glasstone & Dolan's, read
in Collins, Melosh & Marcus 2005.

Search-confirmed only: the heat at the ground, 5–15 kW/m² at its peak (Goldin & Melosh 2009, Geology 37, 1135; LPSC abstract 2342).
Recalled: the drag law for a sphere (Schiller & Naumann 1935), starlight 0.001 lux, spherule sizes in India.

## The rows themselves

`js/chicxulub/observations.js` is the one copy; the page prints every row with its badge, its link and what the paper says. (This file used
to repeat the values in two tables; they drifted.)

Outside that table: the crater scaling coefficients (Collins, Melosh & Marcus 2005) were read in the paper and all match, except the
excavation depth ratio, which it does not give (`SCALING.recalled`); the asteroid speed prior has a mean of 20.4 and a median of 19.0 km/s
against Nesvorný et al.'s 20.3 and 19.3; the aerosol extinction coefficients are still from memory.

## Deliberately left empty

- **Senel 2023 dust mass.** Not confirmed, and recalled with a possible 1000×
  ambiguity (Tg vs 10¹⁸ g). `null`, and the climate box is not run for dust.

## Still missing

`OPEN_DATA` in `observations.js`, printed on the page.

## Which rows the model is fitted to

`js/chicxulub/constraints.js` splits the evidence into rows the model is
FITTED to and rows that are HELD OUT and only predicted.

| Fitted | Held out |
|---|---|
| inner rim 155 km | peak ring 85 km (through a recalled "half the rim" rule) |
| El Mimbral 50 cm, Raton 1.5 cm (blanket law) | outer ring 190 km, as if it were the rim |
| global iridium 55 ng/cm² | Beloc 46 cm (at its 66 Ma distance, 1078 km, from the plate model) |
| trajectory angle 45–60° | spherule layer in south-west North Dakota, 0.7–1.7 cm |
| priors: asteroid speed, CM density | published energy 2.7–7.6×10²³ J; published magnitude 10–11.5 |

The one number from memory the result still leans on is the iridium content of
a CM chondrite (595 ng/g); it sets the share of the asteroid's iridium found in the layer, not its size.

## Geography at 66 Ma

The crater's latitude and compass, and each ejecta site's distance at the
time, come from the Müller et al. 2019 plate model (see `data/paleo/SOURCES.md`;
CC BY-SA 4.0), read by `js/paleo/rotations.js` and written into
`js/chicxulub/paleo-sites.js` by `scripts/build-chicxulub-paleo.mjs`. This is
the first input on the page read directly from its source's own files, not
from memory or a search result. Its frame is the mantle's, not the spin
axis's.

## The sea floor and coasts at 66 Ma (the tsunami run)

`data/chicxulub/paleodem-66.json.gz` is the 1° PALEOMAP PaleoDEM for the K–Pg
boundary — Scotese, C. R. & Wright, N. (2018), *PALEOMAP Paleodigital
Elevation Models (PaleoDEMS) for the Phanerozoic*, map 16 — with the rotation
rows of the PALEOMAP 2016 plate model on the chain of the Yucatán block
(plate 205) and of the plates whose places the page names on the globe, so
`js/paleo/rotations.js` can place them in the grid's own frame. Both are **CC BY 4.0** (the collection's `License.txt`), fetched from
EarthByte's server and sha256-pinned in `scripts/build-chicxulub-paleodem.py`
(`--check`, needs h5py + numpy and the two archives or the network). The grid's
node values are kept as published, rounded to whole metres.

Since 2026-12-27 it is also THE PLANET THE STAGE DRAWS (`js/chicxulub/paleo-globe.js`),
so the land, the sea and the wave are one map; `paleo-map-66.json` (below, the
Müller et al. crust) is only the fallback if it does not load. The same authors
publish a 0.2° grid; it was fetched, compared and NOT used: it differs from the
1° grid by 193 m rms and along nearly every coast, so the wave would have run
over its land. The two plate models are 407 km apart at the Deccan and 82 km at
Tanis: marks on the globe are the map's own, distances and times on the page are
Müller et al.'s.

`data/chicxulub/tsunami-66.json` is DERIVED from it by
`scripts/build-chicxulub-tsunami.mjs` (`--check`, ~3 min): the shallow-water
run of `js/chicxulub/tsunami.js`. It carries the credit. Its frame is the
PaleoDEM's (palaeomagnetic), not the mantle frame of the page's other 66 Ma
positions; the two are lined up at the crater by how far the Yucatán block has
turned (12.96° in PALEOMAP, 12.21° in Müller 2019).

The wave's starting state is Range et al. 2022 as read in search results
(`SOURCE` in tsunami.js; rows in `observations.js` `TSUNAMI`): 1.5 km high,
220 km out, 10 min after impact, "about 50 km wide" (NOAA PMEL's summary).

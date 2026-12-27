# Chicxulub — sources and what was checked

The evidence table is `js/chicxulub/observations.js` (the ONE copy; this file
is its prose). Built 2026-11-22.

## How the numbers were gathered

Every paper host (nature.com, PMC, arXiv, Wiley/AGU, PNAS, NSF PAR, Wikipedia)
was **egress-blocked** from the build machine, so nothing here was read from a
paper's own page. Two kinds of row result, and the table flags each:

| `verified` | Meaning |
|---|---|
| `'search'` | The number appeared in a web-search result quoting the source (abstract, press release, repository record) on 2026-11-22. |
| `false` | Written from memory of the literature. **Not checked.** |

49 rows: 35 search-confirmed, 14 recalled. `scripts/chicxulub-report.mjs`
prints the reconstruction; `node tests/chicxulub.mjs` gates it.

## Read from the source: the crater's opening and collapse (2026-12-27)

Collins et al. 2020, *A steeply-inclined trajectory for the Chicxulub impact*, Nature Communications 11, 1480,
doi 10.1038/s41467-020-15269-x, **CC BY 4.0**. Read directly from PMC's open-access bucket: Supplementary Movies 1–4 and the
supplementary PDF (Table 1). `js/chicxulub/crater-runs-data.js` and `crater-section.json` + `.bin.gz` are derived from them and
carry the credit; keep it with any copy. **Changes made**: the ground was traced in each frame and rounded to 50 m; the 60° run's
rock was classified by colour onto a 0.25 km raster; the page scales sizes and times to its own crater and blends between angles.
The supplement also confirms the runs' set-up: 2630 kg/m³ body and crust, 3 km of sediment (marked rock, not a separate
material), 33 km of crust, no sea.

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

## Search-confirmed

| Quantity | Value | Source |
|---|---|---|
| Crater centre | 21°20′N 89°30′W | crater listings |
| Outer rim | 180–200 km | Morgan et al. 1997; Gulick et al. 2008 |
| Inner (topographic) rim | 140–170 km | Gulick et al. 2013 |
| Peak ring | 80–90 km, ≤ 400 m relief | Morgan et al. 1997; Rae et al. 2019 |
| Hole M0077A | 21°26.996′N 89°56.968′W; core 505.70–1334.69 mbsf; suevite/melt 617.33–747.02; granitoid below | IODP–ICDP Exp. 364 |
| First-day deposit | ~130 m, lowest 40–50 m in minutes | Gulick et al. 2019 PNAS |
| Age | 66.043 ± 0.011 Ma | Renne et al. 2013 |
| Trajectory | 45–60° to horizontal, from the NE; < 30° ruled out | Collins et al. 2020 Nat. Commun. 11, 1480 |
| Asymmetry | peak-ring centre ~5 % of D downrange, mantle uplift uprange | Collins et al. 2020 |
| Global Ir fluence | 55 ± 3 ng/cm² (52 sections); 10–45 near the crater | Goderis et al. 2021 Sci. Adv. |
| Lower Ir fluence | 28 ng/cm² | Moore & Sharma 2013 (LPSC 2431) |
| Impactor type | CM2-like (⁵⁴Cr); carbonaceous, outer Solar System (Ru); fossil meteorite | Trinquier 2006; Fischer-Gödde 2024; Kyte 1998 |
| Source region | main belt, ~60 % beyond 2.5 au; ≥ 10 km every ~250 Myr | Nesvorný, Bottke & Marchi 2021 |
| Energy | ~10²³ J (4×10²³ J also quoted) | Morgan et al. 2022 |
| Earthquake | Mw 10–11 | DePalma et al. 2019 and refs |
| Tsunami | 14 km body at 12 km/s; 4.5 km wave at 2.5 min; 1.5 km at 220 km, 10 min; > 100 m Gulf; > 10 m far coasts; 30 000 × 2004 | Range et al. 2022 AGU Adv. |
| Volatiles | 325 Gt S, 425 Gt CO₂ | Artemieva & Morgan 2017 |
| Soot | 15 000 Tg → −16 °C, < 1 % light for ~2 yr | Bardeen et al. 2017 PNAS |
| Dust | up to −15 °C, photosynthesis off ~2 yr | Senel et al. 2023 Nat. Geosci. |
| Ejecta | Beloc 46 cm (reworked to 125 cm); NE Mexico 0–1 m; distal ~3 mm beyond 5000 km | Kring (LPI); Morgan et al. 2022 |

## Recalled — check before relying on them

- Artemieva & Morgan's model inputs (12 km, 18 km/s). (Collins 2020's are now read from its supplement, above.)
- Transient cavity ~100 km, Moho uplift 1.5–2 km, burial ~1 km, 3 km sediment cover.
- Chondrite iridium abundances (CM 595 ng/g, Wasson & Kallemeyn 1988).
- Impactor bulk density range; Raton Basin thickness; all ejecta-site coordinates.
- Boreal-spring season (During et al. 2022); Brugger 2017's −26 °C; ~75 % species loss.
- **The crater scaling coefficients themselves** (Collins, Melosh & Marcus 2005) —
  `SCALING.verified` is false in `js/chicxulub/impact-model.js`.
- The asteroid impact-speed prior and the aerosol extinction coefficients.

## Deliberately left empty

- **Senel 2023 dust mass.** Not confirmed, and recalled with a possible 1000×
  ambiguity (Tg vs 10¹⁸ g). `null`, and the climate box is not run for dust.

## Still missing (`OPEN_DATA`)

a spin-axis (palaeomagnetic) position at 66 Ma · Collins 2020 centre offsets in
km · Nesvorný 2021 impact-speed distribution · a fitted ejecta thickness table
with K–Pg distances · GCM land/ocean splits · the gravity and magnetic grids.

One networked session reading the six open-access papers settles most of the
recalled rows: flip each flag as it is checked, and correct the value if the
paper disagrees — the gate does not pin recalled values.

## Which rows the model is fitted to

`js/chicxulub/constraints.js` splits the evidence into rows the model is
FITTED to and rows that are HELD OUT and only predicted.

| Fitted | Held out |
|---|---|
| inner rim 155 km | peak ring 85 km (through a recalled "half the rim" rule) |
| El Mimbral 50 cm, Raton 1.5 cm (blanket law) | outer ring 190 km, as if it were the rim |
| global iridium 55 ng/cm² | Beloc 46 cm (at its 66 Ma distance, 1078 km, from the plate model) |
| trajectory angle 45–60° | published energy 1–4×10²³ J |
| priors: asteroid speed, CM density | published magnitude 10–11 |

Checking a recalled row changes what it can be used for: Raton's 1.5 cm and
the peak-ring ratio are the two recalled values the result leans on most.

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
(plate 205), so `js/paleo/rotations.js` can place the crater in the grid's own
frame. Both are **CC BY 4.0** (the collection's `License.txt`), fetched from
EarthByte's server and sha256-pinned in `scripts/build-chicxulub-paleodem.py`
(`--check`, needs h5py + numpy and the two archives or the network). The grid's
node values are kept as published, rounded to whole metres.

`data/chicxulub/tsunami-66.json` is DERIVED from it by
`scripts/build-chicxulub-tsunami.mjs` (`--check`, ~3 min): the shallow-water
run of `js/chicxulub/tsunami.js`. It carries the credit. Its frame is the
PaleoDEM's (palaeomagnetic), not the mantle frame of the page's other 66 Ma
positions; the two are lined up at the crater by how far the Yucatán block has
turned (12.96° in PALEOMAP, 12.21° in Müller 2019).

The wave's starting state is Range et al. 2022 as read in search results
(`SOURCE` in tsunami.js; rows in `observations.js` `TSUNAMI`): 1.5 km high,
220 km out, 10 min after impact, "about 50 km wide" (NOAA PMEL's summary).

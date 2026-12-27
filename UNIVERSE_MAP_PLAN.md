# Universe map — the far end of galactic-map.html

**Status:** phases 0 to 3 BUILT, 2026-12-27 (§6). Of phase 4, the horizons are
drawn as rings in `cosmic-web.html`; the CMB as a picture is not started. §1
describes the page as it was before that day.

The question asked: *what more exotic, far-away objects should the map carry?*
The short answer is §3 (twenty objects with checked coordinates) and §4 (three
things that are not objects: the cosmic web, the CMB, the horizons). §1 comes
first because the far end of the map as it stands is wrong in ways that new
objects would inherit.

---

## 1. What is wrong today (measured)

### 1.1 Positions: 16 of 71 checkable objects are more than 1° off

`tests/skyview-catalog.mjs` checks only stars with a pinned Hipparcos number.
No galaxy, quasar, nebula or faint star has ever been checked, and SkyView
draws the same (l, b) in a visitor's sky. Each stored (l, b) was turned into
RA/Dec with `sky-engine.js galacticToEquatorial` and compared with a reference:

| Object | Off by | Reference |
|---|---|---|
| TRAPPIST-1 | **100.1°** | Open Exoplanet Catalogue 23 06 29.4 −05 02 29 → l 69.713, b −56.645 |
| Wolf 359 | **20.8°** | Open Exoplanet Catalogue 10 56 28.8 +07 00 52 → l 244.054, b 56.120 |
| J0529-4351 | **13.8°** | its own name → l 249.53, b −32.76 |
| APM 08279+5255 | 5.1° | its own name (B1950), J2000 position from memory |
| GRB 090423 | 4.7° | from memory — confirm |
| Proxima Centauri | 3.9° | exactly 2 × 1.93°: the sign of b is flipped (it is −1.93) |
| WR 104 | 3.7° | 18 02 04.07 −23 37 41.2 |
| Stephan's Quintet | 3.6° | OpenNGC, NGC 7318A |
| J0313-1806 | 2.8° | its own name |
| Boötes Void | 2.3° | an extended region; not an error worth much |
| ULAS J1342+0928 | 2.2° | its own name |
| MACS0647-JD | 1.7° | cluster name J0647+7015 |
| MoM-z14 | 1.4° | discovery paper, 150.0933255 +2.2731627 → l 236.73, b 42.14 |
| HD1 | 1.1° | from memory (COSMOS field) — confirm |
| TON 618 | 1.1° | SDSS J1228+3128 |
| EGSY8p7 | 1.0° | from memory — confirm |

The other 55 agree to better than 1°, most to 0.01°. Control on the converter:
ORC 1's discovery paper prints both frames (315.74292 −62.00444 ↔ 333.416
−39.009) and `equatorialToGalactic` returns 333.42 −39.01.

Not checkable as points: GW150914 and GW190521. The GW150914 card itself says
"~600 deg²", yet the map draws a dot at a definite place.

### 1.2 Cards the literature has overtaken

| Card says | Now |
|---|---|
| J0313-1806 "Most distant quasar known" | J1504+6252 "Dún Aonghasa", z = 8.129 ± 0.005 (arXiv:2611.31385, Nov 2026) |
| HD1 at z ≈ 13.27, in Cosmic Dawn | JWST spectrum: **z = 4.0** (arXiv:2406.18352). It is a foreground interloper |
| JADES-GS-z14-0 "Most distant spectroscopically confirmed object" | MoM-z14 (z = 14.44) holds that. Two cards claim the same record |
| JADES-GS-z14-0 z = 14.32 | ALMA [O III]: 14.1793 / 14.1796 ± 0.0007 (two teams) |
| MoM-z14 is "CAPERS-LRD-z14", a Little Red Dot | It is from the Mirage or Miracle survey; the paper treats LRDs as a separate class |
| Earendel "Most distant individual star" | A star cluster fits its spectrum as well (arXiv:2507.05483). Open |
| TON 618 "66 billion M☉" | ~40.7 billion from a later line; the page's own tour comment says 40–66 |
| Boötes Void "largest known void" | Larger supervoids are claimed; the Cold Spot one is R = 220 ± 50 Mpc/h (arXiv:1405.1566) |
| Andromeda path ends in "T+6 Gyr Merger" | Close to 50 % chance of **no** merger in 10 Gyr (arXiv:2408.00064) |
| HCB Great Wall "largest known structure" | Disputed; a 2023 re-analysis finds its significance weak (arXiv:2312.10050) |

### 1.3 The far end has no room

Far distances are stored as LIGHT-TRAVEL distance and then log-compressed. Both
squeeze the same end:

- Everything from z = 6.2 to z = 14.44 — sixteen objects — spans **600 scene
  units** of radius. One sprite there is 9,400–14,600 units wide.
- The CMB would sit **270 units** beyond MoM-z14.
- In comoving distance the same spans are 2,592 and 3,785 units: better, and
  still less than one sprite.

The "Distance (Gpc)" beside several far objects is the light-travel time
converted to parsecs (APM 08279: 12.1 Gly → "3.71 Gpc"; its comoving distance
is 23.7 Gly = 7.27 Gpc). That number means nothing and should go.

### 1.4 The cosmic web is random numbers

`buildUniverseGuides` scatters 1,400 `Math.random()` points and calls them the
cosmic web. The galaxy itself was moved onto measurements on 2026-12-25; this
is the same step for the universe.

### 1.5 Deep fields are keyholes

JWST's record objects come from a few tiny patches, so they share sightlines:
COSMOS (MoM-z14, CAPERS-LRD-z9, the Infinity galaxy), UDS (MoM-BH*-1, The
Cliff), Abell 2744 (QSO1, UHZ1, GHZ2), GOODS-S (four JADES galaxies). Stacked
sprites hide this. Drawn as a narrow cone per field it becomes the most honest
picture on the page of how little of the sky has been searched.

---

## 2. Rules for anything added

1. **Store RA, Dec and z as published**, with the source. Derive l, b, distance,
   look-back time and cosmic age in one PURE module. Nothing derived is typed.
   `js/bootes-void-model.js` already has the ΛCDM distance (`COSMOLOGY`,
   `comovingDistanceMpc`) — import it, do not write a second one; its 256-panel
   rule must be checked, and radiation added, before it is used at z ≈ 1090.
2. **Every far object says which distance it quotes**: where it is now
   (comoving) and how long its light took. Never one number called "distance".
3. **A status badge**: confirmed · candidate · disputed. RBH-1, the Infinity
   galaxy, UHZ1's black hole, the Big Ring and the Giant Arc are not settled.
4. **No dot for something with no position.** A gravitational-wave event without
   a host is a patch of sky.
5. A "most distant" claim carries the date it was checked.

---

## 3. The objects

"Now" = comoving distance today; "light" = travel time; "age" = age of the
universe when it left (flat ΛCDM, H₀ 67.66, Ωm 0.3111). Coordinates were read
from the discovery paper's source text unless marked †.

### First wave — coordinates and redshift in hand

| Object | What it is | z | l, b | now / light / age | Status |
|---|---|---|---|---|---|
| **Dún Aonghasa** J1504+6252 | Most distant quasar; ~3.6 × 10⁸ M☉ | 8.13 | 100.86, 48.14 | 29.9 Gly / 13.16 Gyr / 0.62 Gyr | confirmed |
| **UHZ1** | X-ray black hole behind Abell 2744 | 10.07 | 8.99, −81.23 | 31.5 / 13.32 / 0.47 | black hole re-examined in 2026 |
| **CAPERS-LRD-z9** | Broad-line black hole in a red dot | 9.288 | 236.72, 42.19 | 30.9 / 13.26 / 0.52 | confirmed |
| **MoM-BH\*-1** | "Black hole star": a black hole inside a glowing gas shell | 7.757 | 169.78, −59.92 | 29.5 / 13.12 / 0.66 | the interpretation is a model |
| **The Cliff** | The nearer, brighter black-hole-star case | 3.548 | 169.79, −59.91 | 22.8 / 12.02 / 1.77 | same |
| **Abell2744-QSO1** | Nearly naked black hole: more than twice its stars' mass | 7.04 | 8.82, −81.24 | 28.8 / 13.03 / 0.75 | dynamical mass published |
| **SN Eos** | Most distant supernova with a spectrum; seen five times by lensing | 5.133 | 12.58, −20.09 | 26.1 / 12.65 / 1.13 | confirmed |
| **FRB 20240304B** | Most distant fast radio burst | 2.148 | 269.87, 72.10 | 18.0 / 10.73 / 3.05 | confirmed |
| **AT 2022cmc** | Star torn apart, jet pointed at us | 1.193 | 68.63, 78.85 | 12.6 / 8.64 / 5.14 | confirmed |
| **Infinity galaxy** | Two ring galaxies with a black hole *between* them | 1.14 | 236.76, 42.08 | 12.2 / 8.46 / 5.32 | direct collapse is a candidate |
| **GRB 250702B** | Longest gamma-ray burst, ~25,000 s | 1.036 | 26.74, −5.20 | 11.4 / 8.08 / 5.71 | confirmed; cause open |
| **RBH-1** | Runaway black hole, ~950 km/s, 200,000 ly wake | 0.964 | 182.35, −57.85 | 10.8 / 7.79 / 6.00 | candidate |
| **Porphyrion** | Longest jets known, ~23 million ly | 0.896 | 95.11, 47.43 | 10.2 / 7.49 / 6.30 | confirmed |
| **ORC 1** | Odd radio circle: a ring seen only in radio | 0.551 | 333.42, −39.01 | 6.9 / 5.56 / 8.23 | cause open |
| **Cosmic Horseshoe** | Near-complete lens ring round a 3.6 × 10¹⁰ M☉ black hole | 0.444 | 237.48, 73.69 † | 5.7 / 4.77 / 9.01 | confirmed |
| **Alcyoneus** | 16-million-ly radio galaxy | 0.2467 | 166.18, 33.61 | 3.35 / 3.00 / 10.8 | confirmed |
| **FRB 20180916B** | Bursts on a ~16-day clock | 0.0337 | 129.71, 3.73 | 0.48 / 0.48 | confirmed |
| **Ansky** | Black hole waking up; X-ray flares every ~4.5 days | 0.024 | 332.84, 67.75 | 0.34 / 0.34 | confirmed |
| **HLX-1** | Best intermediate-mass black hole candidate | 0.022 † | 292.91, −70.68 | 0.32 / 0.32 | candidate |
| **GW170817** in NGC 4993 | Neutron-star collision; a gravitational-wave source with a known home | 0.0098 | 308.38, 39.29 (OpenNGC) | 0.14 / 0.14 | confirmed |

### Second wave — good candidates, coordinates still to source

Cloud-9 (starless hydrogen cloud held by dark matter, 14 Mly, beside M94);
FRB 20200120E (a burster in an M81 globular cluster: l 142.20, b 41.22);
NGC 1052-DF2 (galaxy with almost no dark matter); the Bullet Cluster and El
Gordo; the Einstein Cross; Hoag's Object and the Cartwheel; AT2018cow and
AT2024wpp ("the Cow" class); the twin-ring radio circle RAD J1313+5003
(z ≈ 0.94, photometric); GRB 221009A ("the BOAT"); GRB 250314A (z ≈ 7.3, a
likely supernova, not spectroscopic); PAN-z14-1; MRG-M0138's dormant 6 × 10⁹ M☉
black hole; NGC 1068 (neutrinos).

### Structures

- **Hoʻoleilana** — a single fossil sound wave of the Big Bang, a shell 155 h₇₅⁻¹
  Mpc in radius. The paper gives the centre in supergalactic Mpc (−24, 242, 58)
  → 250 h₇₅⁻¹ Mpc = 815 Mly, l 9.6, b 81.0. The Sloan Great Wall and the Boötes
  region are already on the map and belong to it. Best structure on this list:
  it is a sphere, it has a published centre and radius, and it explains itself.
- **Quipu** — 428 Mpc chain of 68 clusters, z 0.027–0.065 (arXiv:2501.19236).
  Needs its member table drawn, not a sprite.
- **CMB Cold Spot + its supervoid** — l 209, b −57; void at z = 0.22 ± 0.03.
- **Dipole Repeller** — the counterpart to the Great Attractor the map has.
- **Big Ring / Giant Arc** (z ≈ 0.8) — only with the *disputed* badge: a ΛCDM
  simulation makes structures like the Arc routinely (arXiv:2502.03515).

---

## 4. The three things that are not objects

### 4.1 The real cosmic web — DESI Data Release 1

`s3://desidata/dr1` is public, reachable from the build machine and **CC BY
4.0** (credit: DESI Collaboration 2025, arXiv:2503.14745). Its redshift tables
are row-major FITS, so rows can be read by HTTP Range: 120,000 rows took 52 s
and gave 75,652 good galaxies and quasars out to z ≈ 6.

Two things were learned by drawing it:

- **On the map's log scale it does not work.** Galaxies pile into a shell and
  no filament survives. (The radial streaks of a chunk-sampled plot are the
  sampling — 40 neighbouring rows share a sightline — not structure.)
- **In a thin slice at LINEAR comoving scale it is spectacular.** One strip near
  the celestial equator (RA 128–242°, z 0.003–0.32) gave 352,018 galaxies in
  28 s; the 279,241 of them between declination −0.5° and +3° show walls, voids
  and, at about 1.06 Gly, the Sloan Great Wall.

So the web needs its own linear view, not a layer on the log map. DR1 covers
two caps of the sky, not all of it; the empty wedges are *not observed* and must
be drawn as that. Fingers-of-God (radial smearing by cluster motions) are
real in redshift data and need one line of explanation.

### 4.2 The CMB — the farthest thing that can be seen

z = 1090, 45.3 Gly away now. The WMAP nine-year ILC temperature map
(`nasa-lambda` bucket, `wmap/dr5/dfp/ilc/wmap_ilc_9yr_v5.fits`, 25 MB) is
reachable; it is in galactic coordinates, which is the page's own frame.
Planck's sharper map is not reachable from here (irsa.ipac.caltech.edu is not
on the allow list). The Cold Spot is then an object *on* the wall. The data's
terms of use are to be confirmed before baking.

### 4.3 The horizons

Three shells, all from the one cosmology: the particle horizon (46.2 Gly, the
edge of the observable universe), the event horizon (16.6 Gly: light leaving
beyond it today never arrives) and the Hubble radius (14.5 Gly). Every object
past 16.6 Gly gets a line that is true and surprising: *we can see it, and
nothing sent today can ever reach it.* In §3 that is the first eight rows.

---

## 5. Order of work

| Phase | What | Gate |
|---|---|---|
| **0 — correct** | §1.1 positions, §1.2 cards, re-bake SkyView | extend `tests/skyview-catalog.mjs` with a reference RA/Dec for every non-star object; the old values are the negative control |
| **1 — kernel** | `js/cosmos-objects.js` (PURE): published RA/Dec/z → everything else; comoving radius for the far map; both distances on every card | published distances; the ORC 1 frame pair; z → distance against an independent code |
| **2 — objects** | §3 first wave, badges, a tour called "Exotica", the JWST keyholes | UX + travel gates; label declutter at universe zoom |
| **3 — cosmic web** (built, §6) | DESI bake + the linear view, replacing the random dots | the slice's Great Wall at its published z; a shuffled-redshift web as the control |
| **4 — the edge** | CMB sphere, Cold Spot, horizons | the dipole-free map's Cold Spot at l 209, b −57; mirrored longitude as the control |

Phases 0 and 1 are small and make everything after them cheaper. Phase 3 is the
one a visitor will remember.

---

## 6. Progress

### 2026-12-27 — phases 0, 1, 2

**Built.** `js/cosmology.js` (the one parameter set, moved out of
bootes-void-model.js, plus radiation), `js/galaxy-far.js` (published RA/Dec/z →
place, both distances, card rows, the far scale, shared sightlines),
`js/galaxy-exotic-sprites.js` (fifteen drawings), the twenty objects of §3's
first wave, an "Exotica" sidebar section and tour, a status badge, one line per
deep field with two or more objects. SkyView re-baked through the same
`resolveFar`. Gate: `tests/galaxy-far.mjs`; browser: two tests in
`tests/galactic-map-ux.spec.js`.

**The far scale.** Logarithmic to 2 Gly, then linear in comoving distance at the
slope the log has there: value and slope continuous, no free constant. Earendel
(z 5.9) to MoM-z14 (z 14.4) is 42,000 units; it was 621.

**Errors found while fixing, beyond §1:**

| Was | Now |
|---|---|
| Saraswati ~36° from its place | Abell 2631, its richest cluster (arXiv:1707.03082) |
| HCB Great Wall and Huge-LQG misplaced | the papers' own positions; both *disputed* |
| GN-z11 z = 10.957 | 10.603 (JWST) |
| Earendel z = 6.2 | 5.926, and star-or-cluster is open |
| IC 1101 "~6 Mly", 10¹⁴ stars, 4 × 10¹⁵ M☉ | 1.7 Mly edge to edge, 3.4 × 10¹² M☉ of stars (arXiv:2607.15340). The 6 Mly figure has no measurement behind it |
| GW190521 "most massive merger to date" | GW231123 is heavier |
| Antennae 0.8° off | OpenNGC |

**Known limits.** WR 104's distance is quoted between 2.6 kpc and 7,500 ly and
the card keeps the latter. ORC 1's redshift is photometric.
Proxima's position is its Hipparcos entry, read from d3-celestial. `ton618.html` and its
social previews still say 66 billion M☉ — a separate page, not changed here.
The look was judged on a software renderer.

### 2026-12-27 — phase 3, the cosmic web

**Built.** `cosmic-web.html`: a million real galaxies and quasars (1,009,914)
from DESI DR1 on one linear scale. A sheet 100 Mly thick along Earth's equator,
the nearby universe in 3-D, all four DESI samples out to z 3.5, and the whole
visible universe with the event horizon and the oldest light drawn as rings
(the horizons half of §4.3). A button scrambles the distances. Any dot opens a
card. On the Galaxy Map 6,000 real galaxies replaced the 1,400 random points,
with a button to the new page.

**Changed from the plan.** The source is DESI's clustering catalogues, not the
raw redshift table: only confident redshifts, 1.25 GB in total, and they carry
each galaxy's colours. A sheet of constant thickness replaced the wedge. DESI
also publishes its own void list, which became both a layer and a check.

**Measured** (all in `data/cosmic-web/measured.json`):

| | as measured | control |
|---|---|---|
| Neighbours within 10 Mly | 6.95 | 1.12 scrambled |
| … of red / blue galaxies | 8.7 / 5.2 | 1.13 / 1.10 scrambled |
| Galaxies inside DESI's voids, per 10⁴ Mly³ | 0.58 | 1.36 three degrees away |
| Sloan Great Wall against its surroundings | 2.5× at z 0.083 | 1.5× scrambled |
| Abell 1650, along / across the sightline | 12 : 1 | found blind, 1.8′ from its published place |

**Known limits.** Galaxies nearer than 145 Mly are not in the catalogue, so
Virgo is missing. No K-correction in the volume's brightness limit. Crowding
reads low beside the edge of the surveyed sky. DR1 covers two thirds of the
sky within 20° of the Boötes Void. The look was judged on a software renderer.
The photos on the cards were checked on 42 real cutouts (north, south, near and
far, 2026-12-27): the galaxy is in the centre; past z ~ 1 it is a faint dot, a few barely
above the noise.

**Still open.** Phase 4's CMB as a picture (the Cold Spot) and not only a ring;
the 480 Mly ruler DESI was built to measure.

# Sagittarius A*: a page constrained by data

Status: **built, 2026-12-30.** The page opens on our own simulation of the hole (§10); the fitted ring and the stars round it come second (§7–§9), with the star that could measure the spin (§12). §1 describes the page it replaced; §4 is the prototype, kept as the record.

Goal (owner, 2026-12-29): make sagittarius.html realistic and real time, with its look constrained by real-world data.

## 1. What is wrong today (measured)

| On the page | Measured |
|---|---|
| "S2 — Live" | Every star starts at closest approach when the page loads. No date is used. |
| S2 today | Should be 1,943 AU out at 490 km/s, just past its farthest point (epoch 2026.99). |
| Black hole size | Drawn about 2,400× too large beside the orbits, so S2's closest approach falls inside it. |
| Shadow and ring | A dark sphere with glowing tori. No light is bent. The catalogue blurb says "ray-marched Kerr spacetime". |
| Orbits | S1 has the wrong eccentricity and period. S62's 9.9-year orbit is contradicted by GRAVITY (arXiv:2011.03058), which found S29 at that position. |
| Flares | Random numbers on a timer. The 10–20 min X-ray delay is credited to Dodds-Eden 2009; not checked yet. |
| HUD | `10&sup6;` and `10³&sup5;` print as raw text. |

`rust-sstar` feeds the **Galaxy Map** and has its own errors:

- Its axes are swapped. The comments say x = East, y = North; x is North. Swapped back, S2 lands within 3 mas and S38 within 7 mas of GRAVITY 2024.
- S29 and S55 use old or wrong elements. They are 281 and 216 mas from their true positions.

## 2. What the data fix, and what they do not

All values were read in the papers' own LaTeX sources on arXiv.

| Quantity | Value | Source |
|---|---|---|
| Mass, distance | 4.2996 ± 0.0118 ×10⁶ M☉, 8275.9 ± 8.6 pc | GRAVITY 2024, 2409.12261 |
| Orbits of S2, S29, S38, S55 | full elements with errors | same |
| Orbits of about 36 more stars | full elements with errors | Gillessen 2017, 1611.09144 |
| Ring diameter, width/diameter, asymmetry | 51.8 ± 2.3 μas, 30–50 %, 0.04–0.3 | EHT I, 2311.08680 |
| First visibility minimum; 6–8 Gλ amplitude | 2.5–3.5 Gλ; below 8 % after descattering | EHT V, 2311.09478 |
| 230 GHz flux and its variation | 2.43 Jy, σ 0.29 Jy, τ about 8 h (τ poorly constrained) | Wielgus 2022, 2207.06829 |
| 86 GHz flux and size | 2.0 ± 0.2 Jy (2σ), 146 +11/−12 μas | EHT V |
| Near-infrared flux, 5/14/50/86/95 % | 0.28 / 0.4 / 1.1 / 3.4 / 6.9 mJy | GRAVITY 2020, 2004.07185 |
| Hot-spot orbit | 8.9 r_g, 60 ± 3 min, inclination 155 ± 5°, clockwise | GRAVITY 2023, 2307.11821 |
| Scattering blur at 1.3 mm | 23.6 × 12.1 μas at PA 82° | EHT II, 2311.08679 |

**Not fixed by data, and the page must say so:**

- **Spin.** The prototype fits at spin 0, 0.5 and 0.94 about equally well. The EHT's preferred models are 0.5 and 0.94.
- **Which side of the ring is bright.** The EHT gives no orientation.
- **The gas pattern at this moment.** Nobody images it continuously.
- **Colour.** The image is a radio map. The colour scale is a display choice.

## 3. What "real time" can honestly mean

There is no live feed of Sgr A*. The Swift telescope, which monitored it in X-rays, made its last observation on 20 October 2026.

| Layer | Claim |
|---|---|
| Stars | **Computed for now** from measured orbits, with the error bar for today |
| Clock | **True speed.** GM/c³ = 21.16 s, so gas at the innermost stable orbit circles in 33, 20 or 8.5 min for spin 0, 0.5 or 0.94 |
| Sgr A* in your sky | **Computed for now**, plus which EHT sites have it above their horizon |
| Gas pattern, flares, brightness | **A possible Sgr A\*.** Random, with the measured statistics, seeded by the UTC date so everyone sees the same one. Never labelled as today's observation |

## 4. Prototype results

Method: null geodesics from the site's gated Kerr kernel (`js/observatory3d/geodesic.js`), a thick sub-Keplerian flow, thermal synchrotron emission and absorption, then the image measured the way the EHT measured theirs.

Checks with nothing fitted:

| | Prototype | Reference |
|---|---|---|
| Angular size of GM/c² | 5.124 μas | 5.125 (GRAVITY) |
| Shadow width, spin 0 | 10.41 M | 10.39 M (2√27) |
| Orbital period at 8.9 r_g | 60.0 min | 60 ± 3 min |

One fit (spin 0.94, inclination 150°, five shape parameters plus the density scale):

| | Model | Data |
|---|---|---|
| 230 GHz flux | 2.41 Jy | 2.4 ± 0.2 |
| Ring diameter | 52.4 μas | 51.8 ± 2.3 |
| Width / diameter | 0.55 | 0.3–0.5 (**slightly wide**) |
| Asymmetry | 0.24 | 0.04–0.3 |
| First minimum | 2.8 Gλ | 2.5–3.5 |
| 6–8 Gλ amplitude | 2.3 % | < 8 % |
| 86 GHz flux | 2.10 Jy | 2.0 ± 0.2 |
| 86 GHz size | 133 μas | 146 +11/−12 (**slightly small**) |

**Against the EHT's own measurements** (1,822 two-minute amplitudes from 7 April 2017, up to 8.6 Gλ, scattering applied). The model was fitted only to the published summary numbers above. Here only its rotation on the sky and total flux were free.

| Picture | Miss (rms, dex) | Flux it needs | Free in this test |
|---|---|---|---|
| Gaussian blob | 0.303 | 1.6 Jy | size, flux |
| Uniform disc | 0.253 | 2.9 Jy | size, flux |
| Plain blurred ring | 0.204 | 2.0 Jy | diameter, blur, flux |
| Model, spin 0 / 0.5 / 0.94 | 0.218 / 0.203 / 0.206 | 2.5–2.6 Jy | rotation, flux |

What it shows:

- The data demand a ring. Fitted freely, the plain ring comes out at 56 μas, close to the EHT's 51.8 ± 2.3.
- The model beats the blob and the disc and **ties** with the plain ring. Amplitudes alone do not prove the plasma physics. Closure phases, not used yet, are the next test.
- Rotation on the sky is weakly preferred (0.206 at best against 0.229 typical), so the bright side is not known.

Known faults:

- With turbulence added, asymmetry rises to 0.30–0.31, and the blurred crescent looks more one-sided than the EHT's.
- The fit prefers cooler, denser gas than the EHT's one-zone estimate (Θe 4 against 10, 10⁷ against 10⁶ cm⁻³), and its temperature sits near the edge of the search range.
- Thermal electrons give no near-infrared light, so flares need a separate non-thermal population.

## 5. Build order

1. **Stars.** `js/sgra/orbits.js` (pure): the 2024 and 2017 elements with errors, precession, light delay, redshift. Correct `rust-sstar` and check the Galaxy Map. Gate: S2's published period, closest approach and precession; old elements as the negative control.
2. **Flow model.** `js/sgra/flow.js` + `observables.js` (pure) and a fit script that writes the shipped parameters. Gate: the table in §4, with a ring drawn without light bending as the negative control.
3. **The page.** One true-scale zoom from the star cluster (1″) down to the shadow (100 μas). A switch between *sharp* and *as the EHT sees it*. Every number marked measured, computed, modelled or invented. A low-cost rung for software renderers.
4. **Time.** Date-seeded brightness, turbulence and hot spots at true speed, with 60× and 600×. Gate: variability against the ALMA values.
5. **The EHT's own visibilities.** Draw the model over the real 2017 measurements, baseline by baseline, then add closure phases. The data are in hand: Zenodo record 10004402 carries a copy of the EHT release (DOI 10.25739/m140-ct59). Check the release's reuse terms before baking any of it into the site.

New files: `js/sgra/*`, `tests/sgra-*.mjs`, one browser spec. Rewritten: `sagittarius.html`. Retired once nothing uses it: `js/sgr-a-star.js`.

## 6. Rules

- The page never says "live" for anything except the clock, the star positions and your sky.
- Spin is a control with "not measured" beside it, not a fact.
- A row that misses its published range is shown as a miss.

## 7. What shipped (2026-12-29)

`stars-data.js` → `orbits.js`; `flow.js` + `observables.js` → `model.js` → `fit-data.js`; `variability.js`; `lens-map.js` → `stage.js`; `eht.js` → `eht-scores.js`; `page.js`. `rust-sstar` and the Galaxy Map use the same orbits.

**Refit.** The first fit chose a thin disc 65 times denser than the EHT's one-zone estimate, and the ring could not tell. The scale height now starts at 0.3 (assumed: gas this hot stays thick) and the one-zone density and temperature are held loosely. Misfit 5.0 / 4.0 / 5.8 at spin 0 / 0.5 / 0.94: still no preferred spin. The ring is slightly too wide at every spin (0.53–0.56 against 0.3–0.5), and slightly too large at spin 0 and 0.5 (55 μas).

**Variability.** One tuned number, the spread of the gas pattern. The 230 GHz light varies 4.4 % within 3 hours; ALMA's five 2017 values have a median of 4.0 %. The infrared follows GRAVITY's percentiles.

**Against the EHT's data** (10-minute averages, scattering applied; the model at its own 2.4 Jy with nothing adjusted, the plain shapes at their best size and flux):

| rms, dex | 6 April | 7 April |
|---|---|---|
| Blob | 0.286 | 0.379 |
| Disc | 0.240 | 0.232 |
| Plain blurred ring | **0.161** | **0.182** |
| Model, spin 0 / 0.5 / 0.94 | 0.202 / 0.212 / 0.190 | 0.223 / 0.231 / 0.212 |

Closure phases do not favour the direction taken from the flares: 64–93° rms, against 60–63° for the plain ring and 104° for a random guess. The page says both.

**Bugs worth remembering.** Light delay counted from the camera wound the gas pattern into rings. Slots shared between the near and far side of the disc drew false streaks beside the photon ring. A light hash left neighbouring random draws 17 % correlated.

**Open.** A non-thermal electron tail (steady infrared, wider spectrum). Magnetic field structure and polarisation, which is where GRAVITY and ALMA constrain the flares best. A time-variable fit to the closure phases. How it looks and runs on a real GPU has not been seen.

## 8. In three dimensions (2026-12-29)

The owner asked for 3D and films of it turning.

**Any direction.** From Earth the page still draws the map traced once. From anywhere else `march.js` traces one light ray per pixel on the graphics card, with the same spacetime, gas motion, glow and absorption. Checked against `flow.js` at 70 points from each of four cameras:

| Camera | Miss | Quick setting | Gas without height (control) | Mirrored (control) |
|---|---|---|---|---|
| From Earth | 0.47 % | 0.60 % | 8 % | 36 % |
| Level with the disc | 0.48 % | 0.66 % | 24 % | 131 % |
| Above it | 0.44 % | 0.70 % | 13 % | 98 % |
| Close in | 0.44 % | 0.35 % | 13 % | 114 % |

**Gas with height.** The pattern was one flat sheet stretched up and down, which from the side is a curtain. It is now two independent layers blended by height; one scale height up the gas is alike by 0.36 (assumed). Nothing was retuned: the 230 GHz light now varies 4.2 % within 3 hours (it was 4.4 %; ALMA's median is 4.0 %).

**What is real from the side.** The stars (their orbits are measured in three dimensions) and the bending of light. The gas is as simulated as before. Nobody can check that view, and the page says so. The brighter stars behind the hole are the S-stars where they stand today; the faint ones are invented and labelled.

The traced-once map from Earth is within 2.3 % on the same points (it averages the gas inside each slot).

**Films.** `js/sgra/films.js` holds the camera moves, the page draws each frame, `scripts/capture-sgra-videos.mjs` films it: once round the hole, the view from Earth, and the stars from 1995 to 2055.

**Closed by this:** tilts below 120°. **Still open:** how fast the 3D view runs on a real graphics card. It starts at 60 % sharpness and climbs or drops by itself.

## 9. Stars, winds and hole together (2026-12-29)

The owner asked to simulate them together and give the stars emissions. The two are linked twice: the stars shine, and the gas round the hole is what the biggest of them blow off.

**Light.** `js/sgra/starlight.js`. A star is a hot ball. Eight S-stars have a temperature and size from their spectra (Habibi et al. 2017); the other young ones get a temperature scaled from those eight and the size that makes them as bright as observed; the old giants' 4,500 K is assumed. Check: for the seven of the eight that are in the orbit table, size from infrared light ÷ size from the spectrum is 1.02, 1.33, 1.17, 0.94, 1.12, 1.28 and 1.05 (leaving the dust in gives a third of that).

**Winds.** `rust-sgra-winds`: our own 3D gas code (MUSCL-Hancock, HLLC, six nested cubes of 96³ cells, smallest cell 80 AU), 30 stars with measured winds (Cuadra et al. 2008) on orbits from measured positions and speeds (Paumard et al. 2006), started 1,100 years ago. Same recipe as Ressler et al. 2018. The depth of most stars is not measured; as in both papers, stars of the clockwise disc take the disc's depth and the rest the depth that makes their orbit roundest. Two would be unbound and have their line-of-sight speed eased inside its error.

Nothing in the run was adjusted. What came out (mean of 1995–2026, free winds cold):

| | Measured | Ours, 96³ cells | A coarser run, 64³ |
|---|---|---|---|
| X-rays within 1.5″, 10³³ erg/s | 1.8–5.4 (Chandra) | **4.6** | 4.5 |
| X-rays from 1.5″ to 10″, 10³³ erg/s | 18–32 (Chandra) | **11, too faint** | 16 |
| Electrons per cm³ at 1.5″ | about 130 | **80** | 79 |
| Falling in at 200 AU, 10⁻⁶ Suns a year | 0.2–1.75 (Ressler's simulation) | **1.9** | 3.5, at 600 AU |

The numbers near the hole barely move with the grid. The outer X-rays do: they fall as the cells shrink, so that miss is ours and is not settled. No line emission is counted, and gas from the ordinary young stars is left out; either would raise it. Near the hole the gas turns about an axis 15° from that of the disc of young stars (a random direction would do that well one time in sixty) and 65° from the orbit the infrared flares follow, at half of orbital speed. 0.3 % of the winds gets inside 200 AU.

**Known answers** (`cargo test --release`): a shock tube to 0.5 % in density, the same along all three axes; a lone wind keeps its flux to 0.3 % and its energy per gram to 0.06 % across the joins; a wind in a stream stops at 1.05 of the distance where the pushes balance, and at about half that for a quarter of the wind; free fall to 0.1 %, with 0.7 % of what falls in lost at the joins.

**One picture.** `js/sgra/cosmos.js` adds up the gas's X-ray glow along each sightline in three X-ray colours and draws every star, the small stars' wind shells and the hole on top. The shader agrees with the plain sum in `wind-gas.js` within 0.3 % on nine sightlines in ten, from Earth and from the side (mirrored sky: 25 % off). It stopped after 420 steps until the sixth cube ran it out of them at the test's fine setting; the page and films take longer steps and were not affected.

**Bugs worth remembering.** All of a wind's energy put in as speed, in a ball two cells wide, blew three times harder along the grid's diagonals than along its axes. The first time step was sized before the winds switched on and broke the run. The ball where a star's gas goes in glows in X-rays because part of the energy is still heat there; it is written out cold. So is any gas still flying straight out from its star at over three quarters of its wind's speed: it had kept some of that heat, and every star sat in a glowing ball until it was.

**Open.** Magnetic fields. Joining the wind gas to the ring's model (they are separate, each with its own measurements). Winds of the ordinary young stars. How it runs on a real GPU has not been seen.

## 10. The hole itself (2026-12-30)

The owner: "where is the actual black hole?" and "I want to understand the dynamics of the black hole through simulation". The page had become scenery. It now opens on the hole, and the star scene comes second.

**The code.** `rust-grmhd`: magnetised gas in the curved space of a spinning hole, in coordinates that pass through the horizon. The scheme is HARM's (Gammie, McKinney & Tóth 2003) with sharper reconstruction. Two things make it affordable on four cores: shells of the grid step at their own pace (3 times fewer cell updates), and thin cells at the poles act in groups. Known answers it must reproduce:

| | Result |
|---|---|
| Steady infall (Michel) | error falls ×3.8 per doubling of the grid; with a radial field ×3.0 |
| A ring held up by its spin and pressure | 0.9 % change in 60 GM/c³; 3 % too slow: 12 % |
| Power from a spinning hole in a radial field (Blandford & Znajek) | 1.08 of theory; field lines turn at 0.500 of the hole's rate, theory 0.5 |
| Field with no loose ends | 1e-14, across seams and poles |
| Shells against one short step for all | 0.7 % after 12 GM/c³ (a quarter turn: 30 %) |
| Gas stirred inside the hole | 0.02 % shows just outside after a step (the first version: 1.3 %) |
| Field ripples two cells long | fade to 0.41 in three steps; a wave once round keeps all of its size |

**The runs.** Each starts from the same ring of gas round the hole (inner edge at 10 GM/c², densest at 20) with a loop of field a twelfth as strong as the gas's own push, and nothing is adjusted afterwards. Time is in GM/c³ (21 s).

| | Spin 0.94 | No spin | Spin 0.94, no field |
|---|---|---|---|
| On the page | 1280–1875 (3.5 h) | 1600–1895 | 1275–1875 |
| Falling in, 10⁻⁹ Suns a year | 3.5 | 1.5 | 0.0001 |
| Field through the hole's edge, gauss | 600 falling to 370 | 270 falling to 140 | 0 |
| Magnetic power leaving the hole, against the falling mass's whole energy | **1.8 times** (0.89 of Blandford & Znajek's formula) | −0.01 | 0 |
| Radio at 1.3 mm, same gas | 2.4 Jy (set) | 0.22 Jy | none |

What came out by itself: field piles up on the hole for the first 1,300 (7.6 hours), then breaks out through the gas in two or three channels that are swept round. It happens without spin too, later (from 1,620). So breakouts need field, outgoing power needs spin, and falling in at all needs field.

**Where it misses.** The radio glow changes by 27 % within three hours, ALMA's by 4 %; the EHT's own simulations are mostly too lively as well. The gaps go round in about 150 minutes at 8 GM/c², where flares are seen circling in about 60. The ring of gas is not refilled. A finer grid may change any of this: only one grid was run.

**What was wrong first.** Three things, the first two in the code. (1) The electric field on the cells' edges was the plain mean of the four faces round it, so it took a share from *downstream*. Noise from inside the hole climbed out, and round a hole without spin it grew until gas was being made from nothing at the edge: 20 times more energy went in than the gas carried. The cure is the usual one, leaning toward the side the gas and the waves come from (Gardiner & Stone 2005; Londrillo & Del Zanna 2004). The spinning run had looked healthy; it was done again anyway. (2) Field patterns two or three cells long going round the hole are all but invisible to this kind of stepping, so they stayed put and grew; a sixth-order filter in φ takes them out. (3) A starting ring with a field a hundred times weaker than the gas pressure held too little magnetic flux to choke the hole: 82 in the usual units, of which 46 had arrived after 1,600 GM/c³. The runs on the page start at a twelfth of the gas pressure, about 160 to 185 arrive. The efficiency 1 − Ė/Ṁ is not spin power: gas releases that much just by falling. The page quotes the magnetic power leaving the horizon instead, measured from the frames.

**Between frames.** The run is stored every 5 GM/c³ (1.8 min). Mixing neighbours draws every blob twice, and carrying them round at the speed of the gas is worse still: the gaps are shapes the gas flows round, and they turn at a seventh (3 GM/c²) to nearly half (12 GM/c²) of the pace of an orbit there. The bake measures the pattern's own rate at each radius; a left-out frame is then missed by 2.5 steps of 255 instead of 3.2 (3.8 at the gas's speed).

**Checked in the browser.** The shader against the plain sum along 90 rays from three sides: 1.0–1.2 % with short steps, 2.4–3.2 % at the page's setting, 2.5–5.2 % at the one for slow machines; mirrored 44–72 %. The gas is a thin sheet beside the hole, so the steps shorten toward the middle plane; without that the miss was 7–42 %.

**Throw something in.** `orbit-lab.js` integrates exact paths in the plane of the spin. Checked: fall time against the closed form, circular rates with and against the spin, the light ring, light bending against Einstein's series to third order, and the fading of a falling clock (e-fold 85 s without spin, 167 s at 0.94).

**Open.** Finer grid (this one is 96 × 48 × 48). Electron heating and infrared flares from the bursts themselves. Joining the star winds to the ring's edge. Polarisation. How it looks and runs on a real GPU has not been seen.

## 11. Stars and plasma in one picture (2026-12-30)

The owner: "so you cant see the s stars and the plasma clouds together at all?" They could, but it was easy to miss: the shared view sat below the first screen, its gas was a faint haze, and the plasma at the hole was not in it at all. The sizes are why. The ring is 0.4 AU wide, S2 never comes nearer than 120 AU, and the star view is 12,000 AU tall, so the ring there is a fortieth of a dot.

**The lens** (`js/sgra/magnifier.js`). A round inset beside the hole with lead-in lines to it. It shows the simulation of §10 from exactly the side the stars are seen from, and prints how much it enlarges: 5,200 times in the star view, 79,000 among the giant stars. The rest of the picture stays at true scale. It is beside the hole and not over it, because a lens that size over the hole would cover S2's whole orbit. It has its own pace, 3 minutes each second, printed under it: S2 takes 16 years to go round and this plasma minutes to hours.

| Checked in the browser | |
|---|---|
| Light at 260 places found on the lens with the printed number, against the calculation (rank correlation) | 0.993 |
| The same with a number 20 % too big / too small, or the picture turned over | 0.83 / 0.79 / 0.73 |
| Roll the stars half round: does the plasma roll with them? | 1.000 |
| The same without rolling it back, or against the view from Earth | 0.44 / 0.36 |

**The gas among the stars** is now drawn with local contrast: each patch by how it compares with the gas around it, over about a ninth of the picture. The streams, gaps and shock fronts were in the simulation all along. This is display only; what the shader adds up is unchanged and still held to the kernel.

**First test that was wrong:** the edge of the dark patch was expected at 25 μas, the edge of the shadow. It is at 18 at that moment, because gas in front of the hole covers part of the shadow when it is seen almost face-on.

**Two older bugs the brighter clouds brought to light, both in the picture and neither in the simulation.** (1) Turning away from Earth's direction made the gas blink out and come back box by box. The eye stands at 1/u, and just off Earth's direction u is almost 0, so the shader was adding a distance of light-years to a position of AU in 32-bit numbers. Positions are now counted from the plane through the hole; the browser gate looks from three viewpoints within 3° of Earth's (old code: 66 % off, now under 0.2 %). (2) A box showed round the hole on some dates. The inner cubes are kept every 8 years and the outer ones every 24, and where they met the density jumped by 6 % typically and up to 4.4 times. Each set is now read at its own dates and the two are blended across the join; the jump is gone.

**Still apart:** the gas among the stars does not feed the plasma in the lens. The page says so.

## 12. S301, the star that could measure the spin (2026-12-30)

The owner: "how can we learn more about the extreme physics of such a compact object?" The best new way is a star announced in August 2026 (GRAVITY+ Collaboration, arXiv:2607.12664). S301 goes round in 8.7 years, comes within 12 AU of the hole, ten times closer than S2, and moves at 8 % of the speed of light there. That is close enough for the hole's spin to turn its orbit.

**The orbit.** The paper's table does not say which date its numbers describe. Its Figure 2 is vector art, so the 20 measured positions could be read out of it exactly (19 printed dates come back to 0.002 years) and used to find out: they are the orbit before the pass of 2023.

| The published orbit against the 20 points | Chi-square, 39 of the 40 numbers |
|---|---|
| As the orbit before the pass, either mirror image | 26.7 / 26.2 (paper: 25.9 / 25.5 on all 40) |
| As the orbit after the pass | 1,325 / 1,214 |
| With no relativity | 1,301 / 1,194 |

The 40th number has an error bar of 0.02 mas, finer than the printed orbit. Fitting all 40 again gives 29.0 and the paper's own error bars to within 25 %. The star's velocity as quoted in the paper's text (27 mas a year northward in 2023) does not match its own points, which moved at about 47 between April and July of that year; the points were used.

**The spin.** `orbits.js` gained frame dragging and the flattening of a spinning hole. The referee is exact motion in Kerr spacetime, written separately in the gate.

| One pass, spin 0.94 | Page | Exact | Paper's formula |
|---|---|---|---|
| Gravity alone turns the orbit | 2.027° | 2.035° | 2.003° |
| Spin the same way as the star | −0.111° | −0.111° | −0.108° |
| Spin the opposite way | +0.115° | +0.114° | +0.108° |
| Spin sideways: tips the plane | 0.055° | 0.055° | 0.054° |

**What the panel says.** The two predictions are the same until October 2031 and then part by about 0.3 mas. On the paper's observing plan the spin would be known to ± 0.13 by 2035 if it lines up with the star's orbit (paper: better than 0.2), but only after the pass of 2040 if the hole spins the way this page draws it, 65° from it.

**Open.** S301 is not on the Galaxy Map, and the films were made before it. Other mass near the hole is not in the orbits. Polarised light from our own simulation, against the Event Horizon Telescope's polarised picture, is the other route to the spin and is not started.

## 13. The picture first (2026-12-31)

Owner: "i want the canvas at the top of the page". The picture now starts right under the menu, edge to edge, with the title below it. It is about a fifth taller on a 1440 × 900 screen (638 against 528 pixels) and a third taller on 1280 × 720 (458 against 348).

The page had two main pictures, and the second, the stars round the hole, stood more than 2,000 pixels further down. Both now share the top: two buttons under the picture swap them in place (`js/sgra/top-picture.js`). The one that is put away stops drawing. The tables that belong to the stars still load by themselves when they come near the screen, and picking a star in the table brings its picture to the top.

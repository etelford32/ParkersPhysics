# Orbit Precision Lab

Run `node dev-server.mjs` and open [/orbit-precision.html](http://localhost:3000/orbit-precision.html).
No scientific packages or live data connections are required by the page.
Run `node tests/orbit-precision.mjs` for the 54 combinations and the analytic jerk check.
Run `node tests/orbit-precision-ladder.mjs` for the force ladder, relativity and live mode.
Run `node js/gravity-lab/test/run.mjs` for the shared integrators.
The browser gate is `npx playwright test tests/orbit-precision.spec.js` (CI: `orbit-precision-kernels.yml` runs the node gates).

## The force-model ladder (2026-12-12)

The original benchmark's 313.72 m gap was reproduced exactly in a separate harness. Then one force at a time was added and the gap measured again. The ladder is cumulative and in this order. Peak sampled Moon position gap to DE440, from the independent numpy DOP853 solution:

| Rung | 30 days | 1 year | 10 years |
| --- | ---: | ---: | ---: |
| Point masses | 844.12 m | 13.60 km | 144.4 km |
| + Earth J₂, J2000 pole | 313.72 m | 4.647 km | 64.29 km |
| Earth J₂–J₄, pole of date | 313.78 m | 4.643 km | 64.01 km |
| + Planets (Mercury–Pluto barycentres) | 264.45 m | 3.747 km | 37.92 km |
| + General relativity (EIH 1PN) | 47.82 m | 688.1 m | 6.731 km |
| + Moon J₂ (IAU 2009 pole) | 19.92 m | 287.9 m | 2.726 km |
| + Moon C₂₂ (IAU 2009 body frame) | **0.108 m** | **4.42 m** | **267.8 m** |

What was measured not to matter at this level: J₃, J₄ and the precession of Earth's pole (0.06 m in 30 days), and the Sun acting on the Moon's figure. The remaining 10-year gap is what is not modelled. That includes the tidal acceleration of the Moon (about 25″/century² in longitude, a few hundred metres over ten years), integrated lunar librations instead of the IAU orientation model, asteroids, and higher lunar harmonics. Each is the next candidate rung. Measure it before claiming it.

`js/orbit-precision/forces.js` is the browser model. `scripts/bake-orbit-ladder.py` transcribes the same formulas in numpy. They share a derivation, so they are independent implementations, not independent physics. DE440 is the physics check. The JS integration reproduces the numpy one to ≤ 3 cm over 30 days at standard precision (`tests/orbit-precision-ladder.mjs`). A planted sign error in a relativity term reads 1.6 m and fails. The EIH code reproduces Einstein's 42.98″/century perihelion advance for a Sun–Mercury two-body orbit, and the Newtonian rung shows none.

With the full model, integrator error is no longer hidden. At the 1 h step Yoshida-4 is 19 m off and RK4 0.75 m, while RKF 7/8 stays at the model's 0.11 m. With J₂-only physics all three sat under a 314 m model gap.

## Earth's orbit around the Sun (2026-12-12)

The lab integrates the Sun, Earth and Moon (and from rung 3 the planets) as one
system, so Earth's heliocentric orbit has always come out of every run; until
2026-12-12 only the Moon's was scored. The settings' **Orbit measured** switch
(`?orbit=earth`) scores Earth's centre relative to the Sun's against DE440 with
the same quantities: radial / along / cross in the frame of DE440's Earth–Sun
orbit, the Sun–Earth range, the heliocentric angle (equally the error in the
Sun's direction seen from Earth; 1 mas ≈ 725 m at 1 AU), and the timing.

`scripts/bake-orbit-earth.py` writes `earth.f64` (per moon.f64 row: DE440's
Earth − Sun, then each rung's DOP853 Earth − DE440's, 48 float64 — float32 would
leave a ~6 m floor on the 10⁸ m point-mass error) and `earth.json`. It IMPORTS the
two other bakers' equations of motion (rungs 0–1 from bake-orbit-precision.py,
2–6 from bake-orbit-ladder.py), so each rung has one implementation. The page
fetches it only when Earth is measured. `--check` reproduces it byte for byte.

| Force model | 30 days | 1 year | 10 years |
|---|---:|---:|---:|
| Sun, Earth, Moon point masses | 216.3 km | 12,377 km | 55,489 km |
| + Earth J₂ (J2000 pole) | 216.3 km | 12,376 km | 55,489 km |
| Earth J₂–J₄, pole of date | 216.3 km | 12,376 km | 55,489 km |
| + Planets | 604.7 m | 56.82 km | 575.5 km |
| + General relativity (EIH 1PN) | 0.604 m | 179.8 m | 1.486 km |
| + Moon J₂ | 0.502 m | 176.0 m | 1.438 km |
| + Moon C₂₂ | **0.545 m** | **173.8 m** | **1.410 km** |

For Earth the planets and relativity are each worth more than ×100 over a year.
Earth's own figure and the Moon's shape act on Earth only through the Moon
(tens of centimetres). The remaining 174 m a year is what the ladder does not
model; the leading suspect is the asteroids (DE440 integrates 343 of them, and
Ceres, Vesta and Pallas pull Earth and the Sun differently), but that is NOT yet
measured — it is the next rung to try, and it needs asteroid states the lab does
not have (JPL's sb441-n16 file). The browser integrators reproduce the baked
DOP853 Earth to under 1 cm in 30 days at every rung (`tests/orbit-precision-earth.mjs`).

The timeline marks Earth's events too: perihelion and aphelion are zeros of
r·v for Earth's CENTRE (the almanac's convention; the Earth–Moon barycentre's
are an hour or more away — the gate's control), and equinoxes and solstices
are the Sun's apparent geocentric longitude of date crossing 0°/90°/180°/270°
(aberration, IAU 1976 precession, sun-precise.js's 4-term nutation). 18
published times for 2025–2027 (USNO, from memory, ±2 min) agree within 49 s;
without precession the seasons are 8.5 h late (control). Live mode prints the
Earth–Sun distance, Earth's orbital speed, the Sun's longitude of date with the
next equinox or solstice, and the week-long Earth check.

**The week-long check read metres too high until 2026-12-12.** It stopped 1e-9
day (86 µs) short of the next weekly row so as not to re-seed from it: 8.8 cm of
the Moon's motion and 2.6 m of Earth's. `createLive().endOfStep(row)` now
integrates exactly one step. Measured over the table: the Moon lands a median
1.2 cm (worst 3.8 cm) from DE440's next row, Earth 19 cm (worst 29 cm). The
gate keeps the early stop as its negative control.

## Live mode

`data/orbit-precision/live.f64` holds DE440 barycentric states of the eleven bodies weekly from 2025-01-01 to 2035-12-27 TDB (523 rows × 66 float64). The page seeds the full model at the latest row ≤ now and integrates to the current second. UTC→TDB is 69.184 s (37 leap seconds) plus the 1.657 ms annual term. Earth's rotation in the view uses Bulletin A's UT1 − UTC and polar motion (see below). A whole-week integration lands within 6 cm of the next DE440 row for the Moon and 40 cm for the Earth–Sun vector everywhere in the table (gated; median 1.2 cm and 19 cm). The quick lunar series in `js/horizons.js` (Meeus ch. 47 top terms) is printed for comparison. It is up to 490 km from DE440 over 2025–2035 (measured).

Regenerate with `python3 scripts/bake-orbit-ladder.py ../de440s.bsp` (about 10 minutes). `--check` rebuilds and compares bytes, and `--live` rebuilds only the live table.

## The 3D view: the Sun, shadows and eclipses

The view is geocentric and in true scale, so the Sun is 1,500 Moon distances away. **The page OPENS on the Sun view (2026-12-12, after "I still don't see the Sun")**: the camera stands off Earth's night side, looking back past Earth, with the Sun beside it (to the right and slightly low, clear of the readouts top-left and the camera buttons top-right) at 0.6 × the frame's horizontal half-angle, capped at 20°, so it stays in frame on a portrait phone. In the other framings it is usually off screen and a marker on the frame's edge points to it. At true size the Sun is 0.53° across, a few pixels in that shot, so the "Bodies ×8" switch (on by default) now enlarges the drawn Sun as well as Earth and the Moon; shadows still use `u_rSun`, the true radius. The browser gate requires the Sun on screen, uncovered (`elementFromPoint` is the 3D canvas) and drawn near-white, at 1440 and 390 px in both modes. **The Sun view holds its framing while the clock runs** (it was a pose taken once at load; the benchmark auto-plays at a day a second and the Sun, moving ~1°/day around Earth, left the frame within seconds — the owner never saw it). A drag, zoom or pinch releases it, and the Sun button brings it back; the gate seeks through 30 days and a mode switch with the Sun fixed in frame, then shows that the same 25 days move it across the frame once released. A second bug hid behind it: `#lab canvas {display:block}` beat the hidden 2D fallback canvas's `[hidden]`, so that transparent canvas lay over the 3D view and took every pointer — no one could orbit or zoom the 3D camera. `#lab canvas[hidden]` now hides it, and the gate checks that the element under the Sun is the 3D canvas itself.

Shadows are computed per fragment, not painted. Each point on Earth and the Moon finds how much of the solar disc it can see past the other body. This uses the `occultedFraction` mirror in `js/airless-body.js` at TRUE radii: a fragment on an enlarged (×8) body is first mapped back onto the true sphere. Earth's umbra and penumbra, and the Moon's umbra, are also drawn as faint guide cones.

Live mode names eclipses from the integrated vectors (`live.js` `eclipse`). Lunar eclipses use the classical parallax form for the shadow radii (Meeus ch. 54, no atmospheric enlargement). Solar eclipses use the Moon's shadow axis against Earth's sphere. `tests/orbit-precision-ladder.mjs` checks every eclipse type in 2025–2027 against the published catalogue, including the contacts of the 7 Sep 2025 total lunar eclipse. It also checks the shadow-axis ground point at greatest eclipse against NASA's: 2026-08-12 lands at 65.2°N 26.1°W against 65.2°N 25.2°W. The browser gate reads the Moon's centre at totality against the same Moon five hours earlier. With the shadow term removed it fails at 210 vs < 68.

Display choices, disclosed on the page:
- **Umbral copper:** 4× the real 1.2 % transmission.
- **Earthshine:** far above its real ~10⁻⁴ level.
- **Night lights:** a composite NASA map.
- **Atmosphere:** a glow about 140 km deep, faded by each sight-line's tangent height so the shell's silhouette is never drawn.
- **Sun halo:** decorative.

## Earth and the Sun turn in real time (2026-12-12)

`js/orbit-precision/orient.js` (PURE) owns both orientations and the 3D view only draws them.

- **Earth** is turned by the laser-ranging chain itself (`observe.js earthToJ2000`, now on `siderealAngle`): polar motion → GAST → nutation → precession, with Bulletin A's UT1 − UTC and polar motion and DE440's nutation in live mode. The view used GMST + precession with UT1 = UTC until now. That is 3–8″ (1.5–3.7e-5 rad, 100–240 m at the surface) off the station's frame, measured in the browser. The gate (`tests/orbit-precision.spec.js`) reads the day map's (lat, lon) back through the drawn mesh at five places and holds it to the chain within 1e-6 rad (measured ≤ 3e-8, float32 matrix). The old formula is the negative control, and so are the antipode and the east/west mirror. The benchmark (2024) is before the Bulletin A table, so UT1 = UTC there and the page says so. GAST is checked against Meeus 12.a: GMST to 0.0000 s, GAST 4.5 ms off with the 4-term nutation.
- **The Sun** is turned by the IAU/WGCCRE elements (`SUN_IAU`: pole 286.13°/63.87°, W = 84.176° + 14.1844°·d, written from memory, `verified: false`) at the instant its light left. The RESULT is checked against Meeus ch. 29 (`sun-observed.js solarEphemeris`, an independent derivation) at seven dates 1992–2030: L0 to 0.06°, B0 to 0.003°, P to 0.16°, and against Meeus's worked example 29.a. P is from J2000 north, his is from north of date.
- **Today's NOAA regions** (`/api/noaa/regions` → `hero-sun-model latestRegions` / `regionAt`, the differential-rotation law every Sun on the site uses) are drawn on the disc in live mode at their Stonyhurst positions. They are drawn within 7 days of the 00 UTC report, one cap per region holding its reported area (cos ρ = 1 − A·1e-6). `stonyhurstToJ2000` builds Stonyhurst from the integrated Sun vector and the IAU pole. A W60 region has a smaller RA than the Sun's centre (node gate, with the east-positive mirror as control), and the browser gate finds W62 right and E58 left of the disc centre through the "Sun from Earth" telescope, dark against the mirrored photosphere point. Removing the regions is its control. A dead feed draws nothing and says so (gated).
- **The live readout panel** now scrolls inside the stage on desktop: eighteen rows were taller than the stage and ran under the source note. On phones the camera row uses short labels so the six buttons stay one row high.
- **Found, not fixed:** on 2026-12-12 SWPC's `carrington_longitude` for today's regions implies L0 ≈ 52° at 00 UTC, while Meeus and the IAU model both give ≈ 65°. That is about one day of rotation. The lab does not read that field. The orrery converts it (`carrington_longitude` → Stonyhurst), so its regions may sit ~13° east of NOAA's own Stonyhurst positions. Measure before changing anything.

## Time sliders and their events (2026-12-12)

Both sliders carry marks for the Moon's events, found by `js/orbit-precision/timeline.js` (PURE) in the SAME states the page draws, interpolated with the same cubic Hermite polynomial (positions and velocities) and refined by bisection / golden section to 0.1 s:
- **Phases**: apparent geocentric ecliptic longitude of the Moon minus the Sun's at 0/90/180/270°. Apparent = light time with the geocentric relative velocity (r − v·r/c), the Sun's 20.5″ of aberration, ~40 s of phase. Longitudes on the J2000 ecliptic: precession and nutation are common to both and cancel in the difference.
- **Perigee / apogee**: zeros of r·v. At the bench's 6 h spacing the Hermite VELOCITY is O(h³), so these are good to ~16 s (measured); phases and eclipses to 0.05 s.
- **Greatest eclipse**: minimum of the Moon's angle from Earth's shadow axis (lunar) or of the Moon's shadow axis from Earth's centre (solar, `eclipse().axisM`, additive), within ±6 h of each full/new Moon; type from `live.js eclipse()`.

`tests/orbit-precision-timeline.mjs` checks closed forms (two circular orbits, a Kepler ellipse), the 6 h bench spacing against 15 min, 14 NASA/USNO times for 2025–2026 written from memory (±2 min, worst 32 s), and three controls: linear interpolation (phases 1.6 s vs 0.04 s), geometric longitudes (45 s), the Sun–Moon angle's minimum as "new Moon" (34 min off).

The thumb is styled 16 px in every engine and marks/ticks sit at `8px + f·(100% − 16px)` — the thumb centre's own formula — so the browser gate clicks the bare track under every mark and reads back that event's sample. Spans: 30 d all events, 1 yr new/full + eclipses, 10 yr eclipses only. Live: ±15 d around an anchor, integrated once at 1.5 h (the drawn orbit and the events share it), moved when the clock leaves it, Now is pressed or a date is typed; a picked mark or a typed date PAUSES the clock (rate 0). `,`/`.` step between marks; Space plays the bench. `window.__orbitLab.state()` / `.events()` are the test hooks. `tests/orbit-precision-timeline.spec.js` runs on Chromium and (slider tests only) Firefox + WebKit in `orbit-precision-kernels.yml`; it also pins zero overlap between the stage's panels at 1440/1024/390 px, with the old phone layout as its negative control.

## Measurement: where the error goes, and what each force does (2026-12-12)

`js/orbit-precision/measure.js` (PURE) turns an error vector into what would
actually be measured. Error = model − reference throughout, geocentric, SI.

- **Radial / along-track / cross-track** in the RTN frame of the REFERENCE
  orbit (R = r̂, N ∥ r × v, T = N × R). R² + T² + N² = |Δr|² exactly (gated).
- **Range**: |r_model| − |r_ref|, what lunar laser ranging measures. The CSV
  also carries the round trip 2·range/c. This is centre to centre. Station
  and reflector positions are NOT modelled.
- **Angle seen from Earth's centre**: atan2(|a×b|, a·b). The gate shows
  that acos of the dot product cannot resolve 1 mas; that is its negative
  control.
- **Timing**: along-track error ÷ along-track speed, in seconds; positive
  means the model Moon is ahead. On an exact Kepler orbit, a pure time shift
  δ comes back as δ to 2e-4 (gated).

**The force budget** (`forceBudget` in benchmark.js) integrates nothing. It
differences the stored DOP853 solutions, rung k minus rung k−1, at every
sample: rungs 0–1 come from moon.f64 and rungs 2–6 from ladder.f32. DE440
cancels exactly, and the six contributions telescope back to the full
model's error minus the point-mass error, component by component (gated).
Rung 1 → 2 mixes the two bakers. Their own numerical error is at the
millimetre level (the refinement column).

Measured, and pinned as measured (not physics to tune toward):

- Over 30 days, relativity's effect is ~99.8 % along-track: the Newtonian
  Moon runs ~0.30 s ahead of the relativistic one.
- Over 30 days, Earth's J₂ moves the Moon by up to 1.13 km, against 64 m
  for the planets, 312 m for relativity, and 29 m / 20 m for the Moon's J₂
  and C₂₂.
- The full model's remaining 30-day error ends at ~0.1 ms of timing and
  0.06 mas of angle.

The page shows the budget as six small multiples, one per force, because
six series cannot be kept apart on one plot. Each panel has its own
symmetric scale, and the table follows the timeline. Live mode adds:

- range rate, the radial velocity Doppler ranging would see;
- angular diameter, using the IAU mean radius of 1737.4 km;
- the centre-to-centre round trip;
- a model uncertainty, which is the measured one-week gap to DE440.

Run `node tests/orbit-precision-ladder.mjs` (the measurement section) and
the browser spec's measurement test after ANY edit to `measure.js`,
`forceBudget` or the panel.

## From an observatory: predicting a laser-ranging round trip (2026-12-12)

`js/orbit-precision/observe.js` (PURE) predicts what a lunar-laser-ranging
station records: the round trip of a 532 nm pulse from a telescope on the
turning Earth to a retroreflector on the turning Moon. Live mode only, in the
"Laser ranging from an observatory" panel.

- **Station**: WGS84 geodetic → Earth-fixed → GAST (GMST of UT1 + the
  equation of the equinoxes) → nutation transposed (sun-precise.js's 4-term
  series) → precession transposed into J2000. With nutation off the chain is
  EXACTLY the inverse of live.js `subPoint` (gated to 1e-12 rad at six
  stations). The nutation step is gated on the equation of the equinoxes
  (the true equinox lands at RA −Δψ cos ε in mean coordinates), with the
  reversed rotation as the negative control. Polar motion: see the next section (applied since 2026-12-12).
- **Reflector**: selenographic → the IAU 2009 body axes (`moonAxes`, the
  same that orient the C₂₂ force) at the bounce time. Gate: selenographic
  (0, 0) faces Earth within 10° (libration).
- **Light time** is solved in the BARYCENTRIC frame the dynamics are
  integrated in, both legs iterated to 1e-14 s. Bodies move on
  r + v·dt + ½a·dt² (three point masses; jerk over 2.6 s is µm). This needs
  `bary` (Sun, Earth, Moon 6-states) from `createLive().state()`. Gate:
  re-measuring the legs from the exported pieces closes to 1 mm; the light-time
  correction equals the bounce geometry plus ½ û·(Δ₁ − Δ₂) plus the
  transverse wander |Δ⊥|²/2ρ per leg. The control shows first-order ρ̇·t₁
  alone misses it by metres: Earth's 30 km/s barycentric motion is why the
  solve is barycentric.
- **Shapiro** (γ = 1) for Sun (~8 m one-way), Earth (~4–8 cm) and Moon (mm),
  closed form gated against a numerical integral to 1e-6.
- **Troposphere**: Saastamoinen zenith hydrostatic delay at standard-atmosphere
  pressure × the Marini–Murray wavelength factor at 532 nm ÷ its radio limit
  × Chao's mapping. ~1.75 m zenith at Apache Point. All coefficients are FROM
  MEMORY (`TROPO.verified: false`).
- **Error budget**: each input is perturbed by its stated uncertainty and the
  shot re-solved (`errorBudget`). UT1 − UTC unknown (±0.9 s) dominates at
  ~200 m; it is gated against ω × r along the line of sight × 0.9 s (within
  5 %), and once entered (±0.1 ms) it drops to centimetres. Then the station
  and reflector coordinates (written from memory, ±100 m each, an upper
  bound) and the IAU 2009 vs mean-Earth lunar frame (~150 m at the surface,
  from memory) dominate. Tides, loading, GCRS→BCRS and plate motion are
  listed with typical sizes, not computed (`BUDGET_NOT_MODELLED`).

Measured on 12 Dec 2026 00:00 UTC, APOLLO → Apollo 15 at 20° elevation:
2.684 s round trip, light-time correction +293 m, solar Shapiro 8.08 m,
troposphere 4.97 m, budget ± 261 m one-way with UT1 unknown. A real LLR
analysis reaches millimetres; this prediction is good to the size of its
budget. Checking the station and reflector coordinates against the ILRS site
logs and the published reflector solutions is the next step that would
shrink it.


## Published coordinates, Earth orientation and the solid tide (2026-12-12)

- **Coordinates are COPIED, not remembered.** Stations: Pavlov, Williams &
  Suvorkin 2016 (Celest. Mech. Dyn. Astr. 126, 61; arXiv:1606.08376) Table 9,
  Solution III — east longitude, r·cos φ, r·sin φ at each station's own epoch
  (MLRS2 1991, CERGA 2000, Matera 2008, Apache 2009-06) — moved along Table 6's
  velocities (fitted to LLR for McDonald and CERGA, GNSS for Apache and Matera).
  Reflectors: Table 8, metres in the lunar PRINCIPAL-AXIS frame, turned to
  mean-Earth with DE430's angles (δx 0.285″, δy 78.580″ quoted in the paper;
  δz 67.573″ FROM MEMORY, budget ±0.1″). Wettzell and Yunnan are not in that
  solution and stay from memory at ±100 m. Gates: each station reproduces the
  printed numbers to 1 µm and moves by exactly velocity × time; PA → ME keeps
  length and lands within 15 m of the mean-Earth values this module carried from
  memory before, while the UNROTATED PA vectors miss by > 400 m (control).
- **Earth orientation is IERS Bulletin A**, baked by `scripts/bake-orbit-eop.py`
  (finals2000A.all via the astropy-iers-data wheel on PyPI, sha-pinned; stdlib;
  `--check` re-downloads and compares byte for byte) into `eop.json`: daily
  x_p, y_p, UT1 − UTC with Bulletin A's own errors and I/P flags, 2025-01-01 to
  the end of its predictions (Dec 2027). `eopAt` interpolates linearly and
  refuses outside the table; the bake refuses a leap second inside it. Polar
  motion is W = R3(−s′)R2(x_p)R1(y_p) (s′ dropped), gated by carrying the CIP
  (x_p, −y_p, 1) onto z, with y_p sign-flipped as the control. An entered
  UT1 − UTC still overrides the table. **Refresh the table** by bumping the
  wheel URL/sha in the script once a year — past its last prediction the
  page honestly falls back to "UT1 unknown".
- **Solid-Earth tide**: IERS 2010 §7.1.1 step 1 (degree 2 with the latitude
  dependence of h₂ and l₂, plus degree 3), applied in full because the ITRF is
  tide-free. Love numbers FROM MEMORY (`TIDE.verified: false`); step 2 (K1
  ~1.3 cm) is in the budget. Gated on its closed forms: overhead = h₂(φ), on the
  horizon −h₂/2, horizontal at 45° = 3l₂/2, the real Moon overhead 0.22 m.

Measured, same shot (12 Dec 2026 00:00 UTC, APOLLO → Apollo 15, 20° up,
Bulletin A predicted 16 d past its last observation): round trip
2.684150579 s; polar motion moves it 4.9 m, plate motion since 2009 −0.18 m,
the tide 1.4 cm (the Moon is low). Budget **±58.5 m**, of which the lunar
orientation (IAU 2009 vs mean-Earth) is 58.4 m, the 4-term nutation 3.7 m,
UT1 (±1.8 ms predicted) 0.42 m, troposphere 0.28 m; coordinates are now
centimetres. The next step is therefore the Moon's orientation (DE440's own
librations) and the full IAU 2000A nutation.
## What the curves measure

The benchmark begins at JD 2460401.5 TDB, 1 April 2024. A module worker evolves three free bodies in their barycentric frame with J2000 equatorial axes. All quantities in the integrator are SI. Gravity is Newtonian with the option of a fixed-axis Earth quadrupole (J₂ = 0.00108263, equatorial radius 6,378,137 m) including the reaction on Earth. No softening, relativity, other planets, time-dependent tides, pole motion or lunar harmonics are included. The solar tide diagnostic describes differential gravity, without any body deformation.

The reference is JPL DE440s. The geometric Sun and Moon vectors relative to Earth come from the SPK segments 0→10 minus 0→3 minus 3→399 and 3→301 minus 3→399. Only the initial state seeds the model. An independent DOP853 calculation evolves both relative vectors including acceleration of their origin. Its maximum step is 6 h, relative tolerance 3e-14 and absolute tolerance 1e-10. The 12 h comparison in epoch.json measures sensitivity to refinement. It does not bound absolute error.

For each Moon minus Earth position or velocity, write browser solution B, independent solution D and ephemeris J. The identity B − J = (B − D) + (D − J) holds for the vectors. The lab plots Euclidean norms. Peak discrepancies can occur at different times, and partial cancellation can make a less accurate integrator appear closer to JPL. The same-force comparison tests numerical implementation. Agreement with a fitted ephemeris alone cannot establish physical validity.

The solar diagnostic uses q from each target to the Sun, v = dq/dt, r = |q|. Evaluate a = GM q/r³ and j = GM (v − 3q(q·v)/r²)/r³ for each body, then subtract Earth’s result from the Moon’s. The display shows the magnitudes. The CSV preserves components. Total energy includes the quadrupole potential when enabled. Angular momentum uses its axial component since the fixed pole breaks full rotational symmetry.

## Reproduce the data

Download the [JPL DE440s kernel](https://ssd.jpl.nasa.gov/ftp/eph/planets/bsp/de440s.bsp) outside the repository. Check its SHA-256 against [epoch.json](data/orbit-precision/epoch.json). The gravitational parameters follow [JPL's table](https://ssd.jpl.nasa.gov/astro_par.html). From the root in a Python 3.12 virtual environment run

```sh
python3 -m pip install jplephem==2.24 numpy==2.3.5 scipy==1.17.0
python3 scripts/bake-orbit-precision.py ../de440s.bsp
node tests/orbit-precision.mjs
```

The binary table contains 4,748 rows of 19 little-endian float64 values. Each row holds elapsed seconds, then three six-component geometric lunar states (x, y, z, vx, vy, vz) from DE440s, point-mass DOP853 and J₂ DOP853. Sample spacing is 6 h through day 365 and daily after that. The 3,652-day run uses daily samples throughout. The worker shortens adaptive steps to land on each sample. All maxima are sampled. The viewer interpolates only the projected path and displayed distance between samples.

## Baseline check

At standard precision (1 h fixed or 1e-12 adaptive tolerance), peak 30-day position differences in meters with J₂ enabled are approximately

| Method | vs DE440 | vs independent solver |
| --- | ---: | ---: |
| RK4 | 314.35 | 0.658 |
| RKF 7/8 | 313.72 | 0.010 |
| Yoshida 4 | 295.55 | 18.32 |

The independent model differs from DE440 by up to 313.72 m with J₂ and 844.12 m without it. The 100 m goal is still open. The 365-day and 3,652-day J₂ gaps are about 4.65 km and 64.3 km. Compare the same dates and sampling when introducing new forces. For each addition, regenerate the matching independent solution before attributing any improvement to the physics.

## JPL DE440's own Moon: orientation, nutation, position (2026-12-12)

`scripts/bake-de440-moon.py` copies DE440's Chebyshev records VERBATIM from
JPL's ASCII ephemeris (ssd.jpl.nasa.gov, `header.440`, `ascp01950.440`,
`testpo.440`, sha-pinned; stdlib; `--check`) for 2025-01 to 2036-01 into
`data/moon/de440-moon.f64` + `.json`: item 10 (the geocentric Moon), item 12
(Earth's nutation, the IAU 1980 series DE440 was fitted with) and item 13
(the Euler angles of the lunar mantle's principal-axis frame — what the binary
de440s.bsp lacks). `js/de440-moon.js` (PURE) reads them; `tests/de440-moon.mjs`
gates it against JPL's own testpo.440 values (1e-13) and against the lab's
SPK decoding (live.f64, a different file and decoder): 29 µm at 523 weekly rows.

What it changed, measured:
- **The laser shot** places Pavlov's principal-axis reflectors with DE440's
  librations (no IAU axes, no PA → ME step) and uses DE440's nutation. The
  budget falls from ±58 m to about ±0.75 m at 20° elevation (≤ 2.9 m over 125
  shots, the worst at 0.5° where the air dominates). The switch moves the
  predicted range by up to 40 m — always inside the old IAU-path budget, which
  was therefore honest. Remaining assumed terms: the reflectors' (EPM) PA frame
  vs DE440's, ±0.1″; IAU 1980 nutation vs the observed pole, ±0.06″ / ±0.01″
  (from memory). Without the data the old path runs and the page says so.
- **The orbit** does NOT improve, and the gate pins why: the Moon's J₂/C₂₂
  forces oriented by DE440 instead of IAU 2009 move a week's Moon by under 3 mm
  (the weekly gap is ~1 cm either way; the ~9 cm read at the time was the
  week-check's own 86 µs early stop, fixed later the same day). Live integration stays on the IAU axes
  the ladder pins.
- **Live readouts**: "Model vs DE440 now" measures the integrated Moon against
  DE440's at the current instant (not only at the weekly seeds), and the 3D
  pink arrow shows that gap live (×10⁸). The 3D Moon is turned by DE440's
  librations in live mode.
- **The Moon page** (`js/moon-ephemeris.js`, `lunarGeometry(when, { de })`):
  distance, phase and the sub-Earth / sub-solar points now come from DE440's
  Moon and orientation (TOTAL libration, turned to mean-Earth), Sun VSOP87D.
  Against the old Meeus path over 2025–2035: up to 478 km in distance, 0.08° in
  the libration point, 0.05° at the sub-solar point, 0.0005 in illumination.

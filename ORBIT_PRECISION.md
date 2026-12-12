# Orbit Precision Lab

Run `node dev-server.mjs` and open [/orbit-precision.html](http://localhost:3000/orbit-precision.html).
No scientific packages or live data connections are required by the page.
Run `node tests/orbit-precision.mjs` for the 54 combinations and the analytic jerk check.
Run `node js/gravity-lab/test/run.mjs` for the shared integrators.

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

## Phase 2 sensitivity experiment

Run `python scripts/orbit-tides.py` with NumPy and SciPy. No kernel download is
needed. Levels 0, 1 and 2 are point masses, Earth J₂, and both J₂ terms.
Both integrators share a force function. Levels 0 and 1 additionally check
the independent relative-coordinate tracks to 1 cm. The jerk test uses
a centered derivative along the instantaneous velocity.

The lunar term uses an illustrative unnormalized J₂ of 0.0002033 at 1738 km
and fixed approximate ecliptic north. See [GRAIL degree-two research](https://doi.org/10.1002/2013JE004559).
This is a sensitivity test without a measured pole or C₂₂. Sampled peaks
over the first 30 days are 844.12, 313.72 and 343.49 m. Do not infer the
sign of a full lunar figure correction from the change in peak norm.
Before browser adoption, test a matching principal-axis orientation and
degree-two field against an independent force implementation and other epochs.

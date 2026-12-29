//! S-Star Orbital Engine — Galactic Center S-star propagator (WASM)
//!
//! Computes 3D positions and velocities of S-stars orbiting Sgr A*
//! using Keplerian orbital mechanics with first-order post-Newtonian
//! (1PN) corrections:
//!
//!   - Schwarzschild orbital precession (apsidal advance)
//!     S2: ~12 arcmin/orbit — confirmed by GRAVITY (2020)
//!   - Gravitational redshift contribution to radial velocity
//!     S2 at periapsis: ~100 km/s — confirmed by GRAVITY (2018)
//!
//! Orbital elements:
//!   S2, S29, S38, S55: GRAVITY Collaboration 2024 (arXiv:2409.12261)
//!   S1, S12, S14, S21: Gillessen et al. 2017 (arXiv:1611.09144)
//!
//! Output coordinate frame (astrometric):
//!   x → East on sky  (increasing RA direction)
//!   y → North on sky (increasing Dec direction)
//!   z → away from observer (line-of-sight depth)
//!   (Until 2026-12 x and y came out SWAPPED: the first Thiele-Innes row is
//!   North. The gate reads both axes against js/sgra/orbits.js.)
//!   Positions: AU relative to Sgr A*
//!   Velocities: km/s

use std::f64::consts::PI;
use wasm_bindgen::prelude::*;
use serde::Serialize;

// ═══════════════════════════════════════════════════════════════════
// Physical Constants
// ═══════════════════════════════════════════════════════════════════

const TWOPI: f64 = 2.0 * PI;
const DEG2RAD: f64 = PI / 180.0;

/// Sgr A* mass [M☉] — GRAVITY Collaboration (2024, arXiv:2409.12261)
const _M_SGRA: f64 = 4.2996e6;

/// Distance to Sgr A* [pc] — used to convert arcsec → AU
const _D_SGRA_PC: f64 = 8275.9;

/// GM/c² for Sgr A* [AU]
/// = 4.2996e6 × 9.87063e-9 AU  (Schwarzschild radius = 2 × this)
const GM_C2_AU: f64 = 0.042440;

/// 1 AU in km — IAU 2012 exact definition
const AU_KM: f64 = 1.495_978_707e8;

/// 1 Julian year in seconds (365.25 days)
const YR_S: f64 = 365.25 * 86400.0;

/// AU/yr → km/s  (≈ 4.74047)
const AU_YR_KMS: f64 = AU_KM / YR_S;

/// Speed of light [km/s]
const C_KMS: f64 = 299_792.458;

/// Julian Date of J2000.0 epoch
const J2000: f64 = 2_451_545.0;

/// Days per Julian year
const DAYS_PER_YR: f64 = 365.25;

// ═══════════════════════════════════════════════════════════════════
// S-Star Catalog
// ═══════════════════════════════════════════════════════════════════

/// Keplerian orbital elements for an S-star orbiting Sgr A*.
struct SStar {
    name: &'static str,
    spectral: &'static str,
    mass_msun: f64,     // Stellar mass [M☉]
    a_arcsec: f64,      // Semi-major axis [arcsec on sky]
    a_au: f64,          // Semi-major axis [AU] (= a_arcsec × D_pc)
    e: f64,             // Eccentricity
    i_deg: f64,         // Inclination [deg] (>90° = retrograde)
    omega_deg: f64,     // Ω — longitude of ascending node [deg]
    w_deg: f64,         // ω — argument of periapsis [deg]
    t_peri: f64,        // Periapsis epoch [decimal year]
    period: f64,        // Orbital period [yr]
    precesses: bool,    // Schwarzschild advance applied (GRAVITY fits only)
}

const NUM_STARS: usize = 8;

/// Orbital elements for the eight tracked S-stars.
///
/// The same numbers as js/sgra/stars-data.js, which reads them from the papers.
/// tests/sgra-orbits.mjs holds the COMMITTED WASM to js/sgra/orbits.js, so a
/// change here without a change there (or a stale binary) fails.
///
/// S62 was here on a 9.9-year orbit (Peissker et al. 2020). GRAVITY pointed at
/// the predicted place in 2019 and found S29 (arXiv:2011.03058): S62 itself
/// moves in a straight line. S21 took its slot.
/// mass_msun = 0 means "no published mass in our sources".
const CATALOG: [SStar; NUM_STARS] = [
    // GRAVITY 2024 (arXiv:2409.12261), carried to closest approach by js/sgra/orbits.js
    SStar {
        name: "S2", spectral: "B0-2.5V", mass_msun: 14.0,
        a_arcsec: 0.12502, a_au: 1034.653,
        e: 0.88444, i_deg: 134.6700, omega_deg: 228.2100, w_deg: 66.3808,
        t_peri: 2018.37971, period: 16.05203, precesses: true,
    },
    // Gillessen et al. 2017 (arXiv:1611.09144), Table 3
    SStar {
        name: "S1", spectral: "early type (B)", mass_msun: 0.0,
        a_arcsec: 0.595, a_au: 4924.160,
        e: 0.556, i_deg: 119.1400, omega_deg: 342.0400, w_deg: 122.3000,
        t_peri: 2001.80000, period: 166.00000, precesses: false,
    },
    // Gillessen et al. 2017 (arXiv:1611.09144), Table 3
    SStar {
        name: "S12", spectral: "early type (B)", mass_msun: 0.0,
        a_arcsec: 0.2987, a_au: 2472.011,
        e: 0.8883, i_deg: 33.5600, omega_deg: 230.1000, w_deg: 317.9000,
        t_peri: 1995.59000, period: 58.90000, precesses: false,
    },
    // Gillessen et al. 2017 (arXiv:1611.09144), Table 3
    SStar {
        name: "S14", spectral: "early type (B)", mass_msun: 0.0,
        a_arcsec: 0.2863, a_au: 2369.390,
        e: 0.9761, i_deg: 100.5900, omega_deg: 226.3800, w_deg: 334.5900,
        t_peri: 2000.12000, period: 55.30000, precesses: false,
    },
    // GRAVITY 2024 (arXiv:2409.12261), carried to closest approach by js/sgra/orbits.js
    SStar {
        name: "S29", spectral: "early type (B)", mass_msun: 0.0,
        a_arcsec: 0.39025, a_au: 3229.670,
        e: 0.9688, i_deg: 144.2400, omega_deg: 4.9259, w_deg: 203.7957,
        t_peri: 2021.41154, period: 88.52063, precesses: true,
    },
    // GRAVITY 2024 (arXiv:2409.12261), carried to closest approach by js/sgra/orbits.js
    SStar {
        name: "S38", spectral: "late type (K/M)", mass_msun: 0.0,
        a_arcsec: 0.14249, a_au: 1179.233,
        e: 0.81807, i_deg: 168.6900, omega_deg: 122.4300, w_deg: 40.2368,
        t_peri: 2022.68900, period: 19.53382, precesses: true,
    },
    // GRAVITY 2024 (arXiv:2409.12261), carried to closest approach by js/sgra/orbits.js
    SStar {
        name: "S55", spectral: "not published", mass_msun: 0.0,
        a_arcsec: 0.10424, a_au: 862.680,
        e: 0.7298, i_deg: 159.5900, omega_deg: 319.4300, w_deg: 327.7195,
        t_peri: 2009.47331, period: 12.22299, precesses: true,
    },
    // Gillessen et al. 2017 (arXiv:1611.09144), Table 3
    SStar {
        name: "S21", spectral: "late type (K/M)", mass_msun: 0.0,
        a_arcsec: 0.219, a_au: 1812.422,
        e: 0.764, i_deg: 58.8000, omega_deg: 259.6400, w_deg: 166.4000,
        t_peri: 2027.40000, period: 37.00000, precesses: false,
    },
];

// ═══════════════════════════════════════════════════════════════════
// Kepler Equation Solver
// ═══════════════════════════════════════════════════════════════════

/// Solve Kepler's equation  M = E − e sin E  for eccentric anomaly E.
///
/// Newton-Raphson with up to 30 iterations.  Convergence is quadratic;
/// even for e = 0.976 (S14) this converges in ≤ 8 iterations to
/// machine precision (1e-15 rad ≈ 3 × 10⁻¹⁰ arcsec).
fn solve_kepler(mean_anom: f64, ecc: f64) -> f64 {
    let m = ((mean_anom % TWOPI) + TWOPI) % TWOPI;

    // First-order starter: E₀ ≈ M + e sin M
    let mut ea = m + ecc * m.sin();

    for _ in 0..30 {
        let (se, ce) = ea.sin_cos();
        let f = ea - ecc * se - m;
        let fp = 1.0 - ecc * ce;
        let delta = f / fp;
        ea -= delta;
        if delta.abs() < 1e-15 {
            break;
        }
    }
    ea
}

// ═══════════════════════════════════════════════════════════════════
// Orbital Propagation
// ═══════════════════════════════════════════════════════════════════

/// Propagate an S-star to the given Julian Date.
///
/// Returns `[x, y, z, vx, vy, vz, r, v_radial_obs]`:
///
/// | Field          | Unit  | Description                                |
/// |----------------|-------|--------------------------------------------|
/// | x, y, z        | AU    | Position relative to Sgr A*                |
/// | vx, vy, vz     | km/s  | Velocity (kinematic only)                  |
/// | r              | AU    | Distance from Sgr A*                       |
/// | v_radial_obs   | km/s  | Observed RV (Doppler + grav. redshift)     |
fn propagate_to_jd(star: &SStar, jd: f64) -> [f64; 8] {
    let yr = 2000.0 + (jd - J2000) / DAYS_PER_YR;
    let dt = yr - star.t_peri;
    let n = TWOPI / star.period; // mean motion [rad/yr]
    let mean_anom = n * dt;

    // ── Solve Kepler's equation ──────────────────────────────
    let ea = solve_kepler(mean_anom, star.e);
    let ce = ea.cos();

    // True anomaly via half-angle formula (numerically stable)
    let nu = 2.0
        * ((1.0 + star.e).sqrt() * (ea * 0.5).sin())
            .atan2((1.0 - star.e).sqrt() * (ea * 0.5).cos());
    let (snu, cnu) = nu.sin_cos();

    // ── Schwarzschild precession ─────────────────────────────
    //   Δω/orbit = 6π GM / (c² a (1 − e²)), advancing with the TRUE anomaly
    // counted from the catalogued closest approach.
    let one_minus_e2 = 1.0 - star.e * star.e;
    let revs = (mean_anom / TWOPI).round();
    let nu_wrapped = snu.atan2(cnu);
    let turns = if star.precesses { revs + nu_wrapped / TWOPI } else { 0.0 };
    let w_eff = star.w_deg * DEG2RAD
        + 6.0 * PI * GM_C2_AU / (star.a_au * one_minus_e2) * turns;

    // Radius [AU]
    let r = star.a_au * (1.0 - star.e * ce);

    // ── Orbital-plane coordinates ────────────────────────────
    // X-axis → periapsis direction, Y-axis → 90° prograde
    let x_orb = r * cnu;
    let y_orb = r * snu;

    // Velocity in orbital plane [AU/yr]
    //   vX = −(na / √(1−e²)) sin ν
    //   vY =  (na / √(1−e²)) (e + cos ν)
    let v_coeff = n * star.a_au / one_minus_e2.sqrt();
    let vx_orb = -v_coeff * snu;
    let vy_orb = v_coeff * (star.e + cnu);

    // ── Thiele-Innes rotation (orbital plane → sky frame) ────
    // Uses effective ω (with accumulated GR precession)
    let (sw, cw) = w_eff.sin_cos();
    let (so, co) = (star.omega_deg * DEG2RAD).sin_cos();
    let (si, ci) = (star.i_deg * DEG2RAD).sin_cos();

    // Thiele-Innes constants:
    //   A = cos Ω cos ω − sin Ω sin ω cos i     (P, NORTH)
    //   B = sin Ω cos ω + cos Ω sin ω cos i     (P, EAST)
    //   C = sin ω sin i                          (P matrix row 3)
    //   F = −cos Ω sin ω − sin Ω cos ω cos i    (Q, NORTH)
    //   G = −sin Ω sin ω + cos Ω cos ω cos i    (Q, EAST)
    //   H = cos ω sin i                          (Q matrix row 3)
    let a_ti = co * cw - so * sw * ci;
    let b_ti = so * cw + co * sw * ci;
    let c_ti = sw * si;
    let f_ti = -co * sw - so * cw * ci;
    let g_ti = -so * sw + co * cw * ci;
    let h_ti = cw * si;

    // 3D position [AU]
    let x = b_ti * x_orb + g_ti * y_orb; // East
    let y = a_ti * x_orb + f_ti * y_orb; // North
    let z = c_ti * x_orb + h_ti * y_orb;

    // 3D velocity [km/s]
    let vx = (b_ti * vx_orb + g_ti * vy_orb) * AU_YR_KMS;
    let vy = (a_ti * vx_orb + f_ti * vy_orb) * AU_YR_KMS;
    let vz = (c_ti * vx_orb + h_ti * vy_orb) * AU_YR_KMS;

    // ── Gravitational redshift ───────────────────────────────
    // z_grav = GM / (c² r)  →  Δv = c × z_grav
    // For S2 at periapsis (r ≈ 118 AU): Δv ≈ 104 km/s
    let v_grav = C_KMS * GM_C2_AU / r;

    // Total observed radial velocity: kinematic + gravitational
    // (positive = receding / redshifted)
    let v_radial_obs = vz + v_grav;

    [x, y, z, vx, vy, vz, r, v_radial_obs]
}

// ═══════════════════════════════════════════════════════════════════
// WASM Exports
// ═══════════════════════════════════════════════════════════════════

/// Number of S-stars in the catalog.
#[wasm_bindgen]
pub fn get_star_count() -> u32 {
    NUM_STARS as u32
}

/// Name of the S-star at the given index (0 = S2, 1 = S1, ...).
#[wasm_bindgen]
pub fn get_star_name(star_id: u32) -> Result<String, JsValue> {
    CATALOG
        .get(star_id as usize)
        .map(|s| s.name.to_string())
        .ok_or_else(|| JsValue::from_str("Invalid star_id"))
}

/// Full orbital elements and derived quantities for the given star.
///
/// Returns a JS object with fields:
///   name, spectral_type, mass_msun, a_arcsec, a_au, eccentricity,
///   inclination_deg, omega_deg, w_deg, t_periapsis, period_yr,
///   periapsis_au, apoapsis_au, v_periapsis_kms,
///   precession_arcmin_per_orbit
#[wasm_bindgen]
pub fn get_orbital_elements(star_id: u32) -> Result<JsValue, JsValue> {
    let s = CATALOG
        .get(star_id as usize)
        .ok_or_else(|| JsValue::from_str("Invalid star_id"))?;

    let n = TWOPI / s.period;
    let one_minus_e2 = 1.0 - s.e * s.e;
    let v_peri = n * s.a_au * (1.0 + s.e) / one_minus_e2.sqrt() * AU_YR_KMS;
    let dw = 6.0 * PI * GM_C2_AU / (s.a_au * one_minus_e2);

    #[derive(Serialize)]
    struct Elements {
        name: String,
        spectral_type: String,
        mass_msun: f64,
        a_arcsec: f64,
        a_au: f64,
        eccentricity: f64,
        inclination_deg: f64,
        omega_deg: f64,
        w_deg: f64,
        t_periapsis: f64,
        period_yr: f64,
        periapsis_au: f64,
        apoapsis_au: f64,
        v_periapsis_kms: f64,
        precession_arcmin_per_orbit: f64,
    }

    let el = Elements {
        name: s.name.to_string(),
        spectral_type: s.spectral.to_string(),
        mass_msun: s.mass_msun,
        a_arcsec: s.a_arcsec,
        a_au: s.a_au,
        eccentricity: s.e,
        inclination_deg: s.i_deg,
        omega_deg: s.omega_deg,
        w_deg: s.w_deg,
        t_periapsis: s.t_peri,
        period_yr: s.period,
        periapsis_au: s.a_au * (1.0 - s.e),
        apoapsis_au: s.a_au * (1.0 + s.e),
        v_periapsis_kms: v_peri,
        precession_arcmin_per_orbit: dw.to_degrees() * 60.0,
    };

    serde_wasm_bindgen::to_value(&el).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Propagate a single S-star to a Julian Date.
///
/// Returns `[x, y, z, vx, vy, vz, r, v_radial_obs]` — see
/// [`propagate_to_jd`] for field descriptions.
#[wasm_bindgen]
pub fn propagate_sstar(star_id: u32, jd: f64) -> Result<Vec<f64>, JsValue> {
    let star = CATALOG
        .get(star_id as usize)
        .ok_or_else(|| JsValue::from_str("Invalid star_id"))?;
    Ok(propagate_to_jd(star, jd).to_vec())
}

/// Propagate ALL S-stars to a Julian Date in one call.
///
/// Returns flat array `[x₀,y₀,z₀,vx₀,vy₀,vz₀,r₀,vr₀, x₁,y₁,...]`
/// with 8 values per star × NUM_STARS stars = 8·NUM_STARS f64s total.
/// Efficient for animation loops (single WASM call per frame).
#[wasm_bindgen]
pub fn propagate_all(jd: f64) -> Vec<f64> {
    let mut out = Vec::with_capacity(NUM_STARS * 8);
    for star in &CATALOG {
        out.extend_from_slice(&propagate_to_jd(star, jd));
    }
    out
}

/// Generate an orbital path for one star over a Julian Date range.
///
/// Returns flat array of `[x,y,z,vx,vy,vz,r,vr]` × `n_points`.
/// Useful for drawing orbital ellipses or time-series charts.
#[wasm_bindgen]
pub fn propagate_orbit_path(
    star_id: u32,
    jd_start: f64,
    jd_end: f64,
    n_points: u32,
) -> Result<Vec<f64>, JsValue> {
    let star = CATALOG
        .get(star_id as usize)
        .ok_or_else(|| JsValue::from_str("Invalid star_id"))?;

    let n = n_points.max(2) as usize;
    let step = (jd_end - jd_start) / (n - 1) as f64;

    let mut out = Vec::with_capacity(n * 8);
    for i in 0..n {
        let jd = jd_start + step * i as f64;
        out.extend_from_slice(&propagate_to_jd(star, jd));
    }
    Ok(out)
}

/// Compute the next periapsis passage (Julian Date) after `after_jd`.
///
/// For S2, from 2026: returns JD of ~2034.4 (next close approach).
#[wasm_bindgen]
pub fn next_periapsis_jd(star_id: u32, after_jd: f64) -> Result<f64, JsValue> {
    let star = CATALOG
        .get(star_id as usize)
        .ok_or_else(|| JsValue::from_str("Invalid star_id"))?;

    let yr = 2000.0 + (after_jd - J2000) / DAYS_PER_YR;
    let dt = yr - star.t_peri;
    // Number of complete orbits, rounded up to get the *next* one
    let n_next = if dt <= 0.0 { 0.0 } else { (dt / star.period).ceil() };
    let next_yr = star.t_peri + n_next * star.period;
    Ok(J2000 + (next_yr - 2000.0) * DAYS_PER_YR)
}

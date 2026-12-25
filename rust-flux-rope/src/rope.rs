//! Tapered-torus rope geometry + internal field evaluation.
//! Spec: FLUX_ROPE_PHYSICS_SPEC.md §2–§4, §6. Everything here is pure
//! functions of (params, t, position) — no state, no allocation — so the
//! ensemble layer can hammer it and the GLSL heliosphere view can mirror it.

use crate::bessel::{j0, j1, J0_ZERO1};
use crate::kinematics::{b_axis_nt, sigma_apex_km, Dbm, SegDbm, AU_KM, RSUN_KM};

pub type V3 = [f64; 3];

#[inline]
pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
#[inline]
pub fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
#[inline]
fn norm(a: V3) -> f64 {
    dot(a, a).sqrt()
}
#[inline]
fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
#[inline]
fn add3(a: V3, b: V3, c: V3) -> V3 {
    [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]
}

/// Field profile inside the rope.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Profile {
    GoldHoyle,
    Lundquist,
}

/// Full rope parameterization (spec §3–§5). Angles in DEGREES here — the ABI
/// boundary convention; converted to radians once in `Frame::new`.
#[derive(Clone, Copy, Debug)]
pub struct RopeParams {
    pub lon_deg: f64,
    pub lat_deg: f64,
    pub tilt_deg: f64,
    /// Chirality H = ±1 (+1 right-handed).
    pub handedness: f64,
    /// Total field-line turns footpoint→footpoint (τ > 0; sign lives in H).
    pub twist_turns: f64,
    /// Axial field at 1 AU [nT].
    pub b_1au_nt: f64,
    /// Apex minor radius at 1 AU [AU].
    pub sigma_1au_au: f64,
    /// B falloff exponent (default 1.64).
    pub n_b: f64,
    /// Expansion exponent (default 1.14).
    pub n_sigma: f64,
    /// Launch apex distance [Rsun] (DONKI/Enlil inner-boundary convention 21.5).
    pub d0_rsun: f64,
    pub v0_kms: f64,
    pub gamma_per_km: f64,
    pub w_kms: f64,
    pub profile: Profile,
    // ── Sheath (spec §14, all optional — 0 δ disables) ──────────────────────
    /// Ambient Bz variability δ [nT] the shock compresses into the sheath's
    /// stochastic Bz (std = X·δ). 0 = no sheath model.
    pub sheath_delta_nt: f64,
    /// Sheath thickness as a fraction of the local rope minor radius.
    pub sheath_k: f64,
    /// Ambient (Parker) field magnitude at 1 AU [nT] — sets the compressed
    /// |B| envelope X·B_amb inside the sheath.
    pub b_amb_1au_nt: f64,
    // ── Front compression (spec §15, v1.2 — 0 disables) ─────────────────────
    /// Leading-edge compression factor c ∈ [0, 0.6]: the snowplowed FRONT of
    /// the cross-section is squeezed to σ·(1−c) with a flux-conservation
    /// field boost — the mechanism that puts the observed Bz minimum at the
    /// rope's leading edge.
    pub front_c: f64,
    // ── Mach-dependent standoff (spec §17, v1.4 — 0 = legacy k mode) ────────
    /// Farris–Russell standoff calibration η: shell thickness becomes
    /// η·FR(M)·√(σ_eff·d/2) — Mach-dependent, GROWING as the decelerating
    /// shock weakens — and `sheath_k` is ignored for this rope. 0 keeps the
    /// §14 fixed fractional thickness bit-identical. Literature anchor
    /// η ≈ 1.1 for a quiet-wind blunt body; wake-immersed followers fit
    /// higher (pileup the flank flow cannot evacuate).
    pub sheath_eta: f64,
    // ── Pancaking (spec §18, v1.5 — 1 = circular, bit-identical) ────────────
    /// Cross-section aspect A ≥ 1: elliptical section with semi-axes σ/√A
    /// (radial — thinned) and σ·√A (transverse — widened). Area-preserving,
    /// so it carries NO field boost (only the compressive §15/§16 lobes
    /// do). Literature 1 AU aspect ratios run ~2–6; capped at 6.
    pub pancake_a: f64,
    // ── Axis angular half-width (spec §23, v1.8 — 90 = the §3 circle) ───────
    /// Half-angle α [deg] the rope's two legs subtend at the Sun. The axis
    /// is r(θ) = d·cos(θ·90°/α) for |θ| ≤ α: legs leave the Sun RADIALLY at
    /// ±α and meet at the apex. α = 90° is the §3 circle through the Sun,
    /// evaluated by the original closed form (bit-identical).
    pub axis_half_deg: f64,
}

impl RopeParams {
    pub fn dbm(&self) -> Dbm {
        Dbm {
            d0_km: self.d0_rsun * RSUN_KM,
            v0_kms: self.v0_kms,
            w_kms: self.w_kms,
            gamma_per_km: self.gamma_per_km,
        }
    }
}

impl Default for RopeParams {
    fn default() -> Self {
        RopeParams {
            lon_deg: 0.0,
            lat_deg: 0.0,
            tilt_deg: 0.0,
            handedness: 1.0,
            twist_turns: 4.0,
            b_1au_nt: 20.0,
            sigma_1au_au: 0.115,
            n_b: 1.64,
            n_sigma: 1.14,
            d0_rsun: 21.5,
            v0_kms: 800.0,
            gamma_per_km: 0.2e-7,
            w_kms: 400.0,
            profile: Profile::GoldHoyle,
            sheath_delta_nt: 0.0, // off by default — every pre-sheath pin holds
            sheath_k: 0.8,
            b_amb_1au_nt: 5.0,
            front_c: 0.0,    // off by default — every pre-v1.2 pin holds
            sheath_eta: 0.0, // legacy k mode by default — every pre-v1.4 pin holds
            pancake_a: 1.0,  // circular by default — every pre-v1.5 pin holds
            axis_half_deg: 90.0, // the §3 circle by default — every pre-v1.8 pin holds
        }
    }
}

/// Orthonormal rope frame. Heliocentric base: ê_r=[1,0,0] (Sun→Earth),
/// ê_E=[0,1,0] (orbital-motion "east"), ê_N=[0,0,1] (north).
///
/// ê_p uses the LOCAL east/north at the launch direction (exact for any
/// lon/lat, reduces to the spec's ê_E/ê_N form at (0°,0°)).
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub e_dir: V3,
    pub e_p: V3,
    pub n_hat: V3,
}

impl Frame {
    pub fn new(lon_deg: f64, lat_deg: f64, tilt_deg: f64) -> Frame {
        let (phi, theta, gamma) = (
            lon_deg.to_radians(),
            lat_deg.to_radians(),
            tilt_deg.to_radians(),
        );
        let e_dir = [
            theta.cos() * phi.cos(),
            theta.cos() * phi.sin(),
            theta.sin(),
        ];
        // Local east/north at ê_dir (degenerate only for a polar launch,
        // which is not a physical CME direction; guard anyway).
        let mut e_east = cross([0.0, 0.0, 1.0], e_dir);
        let ee = norm(e_east);
        if ee < 1e-9 {
            e_east = [0.0, 1.0, 0.0];
        } else {
            e_east = scale(e_east, 1.0 / ee);
        }
        let e_north = cross(e_dir, e_east);
        let e_p = [
            gamma.cos() * e_east[0] + gamma.sin() * e_north[0],
            gamma.cos() * e_east[1] + gamma.sin() * e_north[1],
            gamma.cos() * e_east[2] + gamma.sin() * e_north[2],
        ];
        let n_hat = cross(e_dir, e_p);
        Frame { e_dir, e_p, n_hat }
    }
}

/// Field sample: heliocentric-frame B [nT] + inside flag.
#[derive(Clone, Copy, Debug, Default)]
pub struct FieldSample {
    pub b: V3,
    pub inside: bool,
}

/// Cross-section boundary distortion (spec §15 front lobe + §16 rear lobe
/// + §18 pancaking). `shape` scales the boundary and the reference mapping
/// (σ_eff = σ·shape, ŝ = s/shape); `boost` is the flux-conservation field
/// amplification — carried ONLY by the compressive odd lobes: §18
/// pancaking is area-preserving and boosts nothing.
#[derive(Clone, Copy)]
struct Distortion {
    shape: f64,
    boost: f64,
}

const NO_DISTORTION: Distortion = Distortion { shape: 1.0, boost: 1.0 };

/// f(θ) = 1 − c_front·(1+cosθ)/2 − c_rear·(1−cosθ)/2 (odd lobes — thinnest
/// at the snowplowed leading edge for the front lobe, at the
/// follower-squeezed rear for the rear lobe), composed with the even §18
/// flattening g(θ) = 1/√(A·cos²θ + sin²θ/A). Returns the identity when all
/// mechanisms are off, on-axis, or in the (unphysical) degenerate
/// geometries near the footpoints.
/// cos θ of point `p` in the rope's cross-section, θ measured from the
/// anti-Sunward direction ô projected into the cross-section plane (θ = 0
/// the rope's leading edge, θ = π its trailing edge). None in the
/// degenerate geometries (on-axis, near the footpoints).
/// A field point located against the rope axis (spec §3 / §23): axis
/// parameter ψ (0 at the Sun, π at the apex), distance s from the axis,
/// the nearest axis point and the unit tangent there.
#[derive(Clone, Copy, Debug)]
pub struct AxisPt {
    pub psi: f64,
    pub s: f64,
    pub n_pt: V3,
    pub t_hat: V3,
}

/// §23 axis: in-plane position and derivative of r(θ) = d·cos(kθ),
/// k = 90°/α, written in the §3 parameter ψ (θ = (π − ψ)/2k, r = d·sin(ψ/2)).
/// Returns (u, w, du/dψ, dw/dψ) in the (ê_dir, ê_p) plane.
#[inline]
fn petal_at(d: f64, k: f64, psi: f64) -> (f64, f64, f64, f64) {
    let (sh, ch) = (0.5 * psi).sin_cos();
    let th = (core::f64::consts::PI - psi) / (2.0 * k);
    let (st, ct) = th.sin_cos();
    let r = d * sh;
    let dr = 0.5 * d * ch;
    let dth = -1.0 / (2.0 * k);
    (r * ct, r * st, dr * ct - r * st * dth, dr * st + r * ct * dth)
}

/// k = 90°/α for a §23 axis; None for the §3 circle (α ≥ 90°).
#[inline]
pub fn axis_k(axis_half_deg: f64) -> Option<f64> {
    if axis_half_deg >= 90.0 || !(axis_half_deg > 0.0) {
        None
    } else {
        Some(90.0 / axis_half_deg.max(10.0))
    }
}

/// Axis length ÷ the §3 circle's (π·d): (2/π)·E(1 − 1/k²), E the complete
/// elliptic integral of the second kind (arithmetic–geometric mean). 1 for
/// the circle; the twist per unit length divides by it (turns conserved).
pub fn axis_length_factor(axis_half_deg: f64) -> f64 {
    let Some(k) = axis_k(axis_half_deg) else { return 1.0 };
    let m = 1.0 - 1.0 / (k * k);
    let (mut a, mut b, mut c) = (1.0_f64, (1.0 - m).sqrt(), m.sqrt());
    let mut sum = 0.5 * c * c;
    let mut pw = 0.5;
    for _ in 0..12 {
        if c.abs() < 1e-15 {
            break;
        }
        let an = 0.5 * (a + b);
        c = 0.5 * (a - b);
        b = (a * b).sqrt();
        a = an;
        pw *= 2.0;
        sum += pw * c * c;
    }
    let big_k = core::f64::consts::FRAC_PI_2 / a;
    big_k * (1.0 - sum) * 2.0 / core::f64::consts::PI
}

/// Nose radius of curvature of the axis: d/2 for the circle, d/(1 + k²)
/// for a §23 axis (the curvature of r = d·cos kθ at θ = 0).
#[inline]
pub fn axis_nose_radius(d: f64, axis_half_deg: f64) -> f64 {
    match axis_k(axis_half_deg) {
        None => 0.5 * d,
        Some(k) => d / (1.0 + k * k),
    }
}

/// The axis curve itself: position [km] and unit tangent at parameter ψ.
pub fn axis_curve(frame: &Frame, d: f64, axis_half_deg: f64, psi: f64) -> (V3, V3) {
    let (au, aw, du, dw) = match axis_k(axis_half_deg) {
        None => (0.5 * d * (1.0 - psi.cos()), 0.5 * d * psi.sin(), psi.sin(), psi.cos()),
        Some(k) => petal_at(d, k, psi),
    };
    let tn = (du * du + dw * dw).sqrt().max(1e-300);
    (
        add3(scale(frame.e_dir, au), scale(frame.e_p, aw), [0.0; 3]),
        add3(scale(frame.e_dir, du / tn), scale(frame.e_p, dw / tn), [0.0; 3]),
    )
}

/// Locate `p` against the axis of a rope whose apex is at distance `d`.
/// The §3 circle is the original closed form, expression for expression.
/// A §23 axis has no closed-form nearest point: two starts (the axis point
/// at p's polar angle, and the one at p's heliocentric distance on p's
/// side) are each refined by 5 safeguarded Newton steps on
/// (p − A)·A′ = 0 and the nearer result is kept. None on the circle's
/// centre line (geometrically outside any thin rope).
pub fn axis_point(frame: &Frame, d: f64, axis_half_deg: f64, p: V3) -> Option<AxisPt> {
    let u = dot(p, frame.e_dir);
    let w = dot(p, frame.e_p);
    let h = dot(p, frame.n_hat);
    let Some(k) = axis_k(axis_half_deg) else {
        let half_d = 0.5 * d;
        let qu = u - half_d;
        let rho_ip = (qu * qu + w * w).sqrt();
        if rho_ip < 1e-6 {
            return None;
        }
        // ψ=0 at the Sun, ψ=π at the apex.
        let mut psi = w.atan2(-qu);
        if psi < 0.0 {
            psi += core::f64::consts::TAU;
        }
        let s = ((rho_ip - half_d).powi(2) + h * h).sqrt();
        let t_hat = [
            psi.sin() * frame.e_dir[0] + psi.cos() * frame.e_p[0],
            psi.sin() * frame.e_dir[1] + psi.cos() * frame.e_p[1],
            psi.sin() * frame.e_dir[2] + psi.cos() * frame.e_p[2],
        ];
        // Nearest axis point N = C + (d/2)·q̂ lifted to the heliocentric frame.
        let q_hat_u = qu / rho_ip;
        let q_hat_w = w / rho_ip;
        let n_pt = add3(
            scale(frame.e_dir, half_d + half_d * q_hat_u),
            scale(frame.e_p, half_d * q_hat_w),
            [0.0, 0.0, 0.0],
        );
        return Some(AxisPt { psi, s, n_pt, t_hat });
    };
    let pi = core::f64::consts::PI;
    let alpha = pi / (2.0 * k);
    let r_ip = (u * u + w * w).sqrt();
    let th_p = w.atan2(u).clamp(-alpha, alpha);
    let psi_r = 2.0 * (r_ip / d).min(1.0).asin();
    let starts = [pi - 2.0 * k * th_p, if w >= 0.0 { psi_r } else { core::f64::consts::TAU - psi_r }];
    let mut best = (f64::INFINITY, 0.0, 0.0, 0.0, 0.0, 0.0);
    for psi0 in starts {
        let mut psi = psi0.clamp(0.0, core::f64::consts::TAU);
        for _ in 0..5 {
            let (au, aw, du, dw) = petal_at(d, k, psi);
            let g = -((u - au) * du + (w - aw) * dw);
            let gg = du * du + dw * dw;
            if gg < 1e-30 {
                break;
            }
            // Newton on (p − A)·A′ = 0; where the full second derivative is
            // not safely positive, the Gauss–Newton curvature |A′|² (always
            // a descent step) stands in.
            let (sh, ch) = (0.5 * psi).sin_cos();
            let (st, ct) = ((pi - psi) / (2.0 * k)).sin_cos();
            let dth = -1.0 / (2.0 * k);
            let (r, dr, ddr) = (d * sh, 0.5 * d * ch, -0.25 * d * sh);
            let ddu = (ddr - r * dth * dth) * ct - 2.0 * dr * dth * st;
            let ddw = (ddr - r * dth * dth) * st + 2.0 * dr * dth * ct;
            let h2 = gg - ((u - au) * ddu + (w - aw) * ddw);
            let den = if h2 > 0.25 * gg { h2 } else { gg };
            psi = (psi - g / den).clamp(0.0, core::f64::consts::TAU);
        }
        let (au, aw, du, dw) = petal_at(d, k, psi);
        let d2 = (u - au).powi(2) + (w - aw).powi(2);
        if d2 < best.0 {
            best = (d2, psi, au, aw, du, dw);
        }
    }
    let (d2, psi, au, aw, du, dw) = best;
    let tn = (du * du + dw * dw).sqrt();
    if !(tn > 0.0) {
        return None;
    }
    let s = (d2 + h * h).sqrt();
    let n_pt = add3(scale(frame.e_dir, au), scale(frame.e_p, aw), [0.0, 0.0, 0.0]);
    let t_hat = add3(scale(frame.e_dir, du / tn), scale(frame.e_p, dw / tn), [0.0, 0.0, 0.0]);
    Some(AxisPt { psi, s, n_pt, t_hat })
}

fn cross_section_cos(ax: &AxisPt, p: V3) -> Option<f64> {
    let s = ax.s;
    if s < 1e-6 {
        return None;
    }
    let t_hat = ax.t_hat;
    let n_pt = ax.n_pt;
    let n_norm = dot(n_pt, n_pt).sqrt();
    if n_norm < 1e-3 {
        return None;
    }
    let r_hat = scale([p[0] - n_pt[0], p[1] - n_pt[1], p[2] - n_pt[2]], 1.0 / s);
    let u_hat = scale(n_pt, 1.0 / n_norm);
    // Anti-Sunward direction projected into the cross-section plane (⊥ t̂).
    let ut = dot(u_hat, t_hat);
    let mut o = [u_hat[0] - ut * t_hat[0], u_hat[1] - ut * t_hat[1], u_hat[2] - ut * t_hat[2]];
    let on = dot(o, o).sqrt();
    if on < 1e-9 {
        return None;
    }
    o = scale(o, 1.0 / on);
    Some(dot(r_hat, o))
}

#[allow(clippy::too_many_arguments)]
fn boundary_distortion(
    front_c: f64,
    rear_c: f64,
    pancake_a: f64,
    ax: &AxisPt,
    p: V3,
) -> Distortion {
    if (front_c <= 0.0 && rear_c <= 0.0 && pancake_a <= 1.0) || ax.s < 1e-6 {
        return NO_DISTORTION;
    }
    let Some(cos_th) = cross_section_cos(ax, p) else {
        return NO_DISTORTION;
    };
    let f = 1.0 - front_c.clamp(0.0, 0.6) * (1.0 + cos_th) * 0.5
        - rear_c.clamp(0.0, 0.75) * (1.0 - cos_th) * 0.5;
    distortion_from(f, pancake_a, cos_th)
}

/// §18 flattening composed with an odd-lobe factor f.
fn distortion_from(f: f64, pancake_a: f64, cos_th: f64) -> Distortion {
    // §18 even flattening: 1/√(A·cos²θ + sin²θ/A) — thinned along ô (θ = 0
    // and θ = π), widened transverse (θ = ±π/2). Area-preserving.
    let g = if pancake_a > 1.0 {
        let a = pancake_a.min(6.0);
        let c2 = cos_th * cos_th;
        1.0 / (a * c2 + (1.0 - c2) / a).sqrt()
    } else {
        1.0
    };
    Distortion { shape: g * f, boost: 1.0 / f }
}

/// `boundary_distortion` with the combined §19.3 lobes: both amplitudes
/// already composed and capped by the caller at `cap`.
#[allow(clippy::too_many_arguments)]
fn boundary_distortion_capped(
    front_c: f64,
    rear_c: f64,
    cap: f64,
    pancake_a: f64,
    ax: &AxisPt,
    p: V3,
) -> Distortion {
    if ax.s < 1e-6 {
        return NO_DISTORTION;
    }
    let Some(cos_th) = cross_section_cos(ax, p) else {
        return NO_DISTORTION;
    };
    let f = 1.0 - front_c.clamp(0.0, cap) * (1.0 + cos_th) * 0.5
        - rear_c.clamp(0.0, cap) * (1.0 - cos_th) * 0.5;
    distortion_from(f.max(1e-3), pancake_a, cos_th)
}

/// Evaluate the rope field at heliocentric point `p` [km], `t_s` seconds
/// after launch. Returns B in the HELIOCENTRIC frame (§2); callers map to
/// GSE with `to_gse`. The v1 single-rope form: raw kinematics, no §16
/// rear compression.
pub fn field_at(params: &RopeParams, frame: &Frame, t_s: f64, p: V3) -> FieldSample {
    field_at_dyn(params, frame, t_s, p, &SegDbm::single(params.dbm()), 0.0)
}

/// §16-aware rope field: same physics as `field_at` but with EFFECTIVE
/// (segmented, §19/§20-aware) kinematics and a dynamic rear-compression
/// amplitude supplied by the train layer. `rear_c = 0` + the rope's own
/// single-segment DBM reproduces `field_at` bit-for-bit.
pub fn field_at_dyn(
    params: &RopeParams,
    frame: &Frame,
    t_s: f64,
    p: V3,
    dbm: &SegDbm,
    rear_c: f64,
) -> FieldSample {
    field_at_eroded(params, frame, t_s, p, dbm, rear_c, 0.0, 0.0, 0.0, 0.0)
}

/// §19.3: `field_at_dyn` with the rope's outer shell PEELED by interface
/// reconnection — `erode_front` / `erode_rear` are the peeled depths at the
/// leading / trailing pole as fractions of the boundary radius, on the
/// same odd-lobe shape as §15/§16: the boundary at angle θ moves in to
/// σ·(1 − e_f(1+cosθ)/2 − e_r(1−cosθ)/2). The field inside is UNCHANGED
/// (no boost — reconnected flux has LEFT the rope, unlike compressed flux);
/// the peeled shell is simply no longer this rope's. Both 0 is
/// `field_at_dyn` bit-for-bit.
#[allow(clippy::too_many_arguments)]
pub fn field_at_eroded(
    params: &RopeParams,
    frame: &Frame,
    t_s: f64,
    p: V3,
    dbm: &SegDbm,
    rear_c: f64,
    erode_front: f64,
    erode_rear: f64,
    press_front: f64,
    press_rear: f64,
) -> FieldSample {
    let d = dbm.apex_km(t_s);
    if d <= 0.0 {
        return FieldSample::default();
    }
    // Locate p against the axis (spec §3 circle, or the §23 axis).
    let Some(ax) = axis_point(frame, d, params.axis_half_deg, p) else {
        // On the torus center axis: geometrically outside any thin rope.
        return FieldSample::default();
    };
    let (psi, s) = (ax.psi, ax.s);

    let sigma_apex = sigma_apex_km(params.sigma_1au_au * AU_KM, d, params.n_sigma);
    let taper = (0.5 * psi).sin().powi(2);
    let sigma = sigma_apex * taper;
    if sigma <= 0.0 {
        return FieldSample::default();
    }
    // Boundary distortion (spec §15 front / §16 rear): compressed boundary
    // σ_eff = σ·f, field structure mapped to the reference profile via
    // ŝ = s/f with a flux-conservation boost 1/f. f = 1 when both are off —
    // bit-identical v1 path.
    // §19.3 contact squeeze composes with the §15 front / §16 rear lobes
    // multiplicatively (1 − c) = (1 − c_lobe)(1 − c_press); both 0 leaves
    // the call — and every pin — exactly as before.
    let dist = if press_front > 0.0 || press_rear > 0.0 {
        let fc = 1.0 - (1.0 - params.front_c.clamp(0.0, 0.6)) * (1.0 - press_front.clamp(0.0, PRESS_CAP));
        let rcc = 1.0 - (1.0 - rear_c.clamp(0.0, 0.75)) * (1.0 - press_rear.clamp(0.0, PRESS_CAP));
        boundary_distortion_capped(fc, rcc, 0.9375, params.pancake_a, &ax, p)
    } else {
        boundary_distortion(params.front_c, rear_c, params.pancake_a, &ax, p)
    };
    let sigma_eff = sigma * dist.shape;
    if s >= sigma_eff {
        return FieldSample::default();
    }
    let s_ref = s / dist.shape;
    let boost = dist.boost;
    if erode_front > 0.0 || erode_rear > 0.0 {
        if let Some(c) = cross_section_cos(&ax, p) {
            let cut = 1.0
                - erode_front.clamp(0.0, ERO_MAX) * (1.0 + c) * 0.5
                - erode_rear.clamp(0.0, ERO_MAX) * (1.0 - c) * 0.5;
            if s_ref >= sigma * cut {
                return FieldSample::default();
            }
        }
    }

    // Local field frame: tangent, radial, poloidal.
    let t_hat = ax.t_hat;
    let b_ax = b_axis_nt(params.b_1au_nt, d, params.n_b) * boost;

    let (b_axial, b_pol) = match params.profile {
        Profile::GoldHoyle => {
            // Twist per length T = 2τ/d [rad/km] — total turns conserved.
            // §23: on a narrower axis the same turns wind a SHORTER axis.
            let t_twist = match axis_k(params.axis_half_deg) {
                None => 2.0 * params.twist_turns / d,
                Some(_) => 2.0 * params.twist_turns / (d * axis_length_factor(params.axis_half_deg)),
            };
            let denom = 1.0 + t_twist * t_twist * s_ref * s_ref;
            (b_ax / denom, params.handedness * b_ax * t_twist * s_ref / denom)
        }
        Profile::Lundquist => {
            let alpha = J0_ZERO1 / sigma;
            (b_ax * j0(alpha * s_ref), params.handedness * b_ax * j1(alpha * s_ref))
        }
    };

    if s < 1e-6 {
        // On the rope axis: pure axial field (r̂ undefined).
        return FieldSample { b: scale(t_hat, b_axial), inside: true };
    }

    let n_pt = ax.n_pt;
    let r_vec = [p[0] - n_pt[0], p[1] - n_pt[1], p[2] - n_pt[2]];
    let r_hat = scale(r_vec, 1.0 / s);
    let phi_hat = cross(t_hat, r_hat);

    FieldSample {
        b: add3(scale(t_hat, b_axial), scale(phi_hat, b_pol), [0.0, 0.0, 0.0]),
        inside: true,
    }
}

/// Heliocentric → GSE at the observer (spec §2): X Earth→Sun, Y duskward,
/// Z north. Valid for observers near the reference (Earth) longitude.
#[inline]
pub fn to_gse(b: V3) -> V3 {
    [-b[0], -b[1], b[2]]
}

/// Is `p` inside this rope's SHEATH (spec §14)? The front-side shell
/// σ(ψ) ≤ s < σ(ψ)·(1 + k), present only while the apex is
/// super-magnetosonic (a shock exists) and only SUNWARD-OUTWARD of the
/// rope surface (|P| > |nearest axis point| — sheaths pile up ahead of the
/// obstacle, not in its wake). The v1 form: raw kinematics, fresh-wind
/// upstream, no §16 rear compression.
pub fn sheath_at(params: &RopeParams, frame: &Frame, t_s: f64, p: V3) -> bool {
    sheath_at_dyn(params, frame, t_s, p, &SegDbm::single(params.dbm()), params.w_kms, 0.0)
}

/// §16-aware sheath test: EFFECTIVE (segmented) kinematics and an explicit
/// upstream flow speed — a follower's shock exists only while it outruns
/// its leader's WAKE magnetosonically, not the fresh wind. The shell rides
/// the same distorted boundary as the field.
pub fn sheath_at_dyn(
    params: &RopeParams,
    frame: &Frame,
    t_s: f64,
    p: V3,
    dbm: &SegDbm,
    upstream_kms: f64,
    rear_c: f64,
) -> bool {
    if params.sheath_delta_nt <= 0.0 || (params.sheath_k <= 0.0 && params.sheath_eta <= 0.0) {
        return false;
    }
    let mach = crate::kinematics::shock_mach(dbm.speed_kms(t_s), upstream_kms);
    if mach <= 1.0 {
        return false;
    }
    let d = dbm.apex_km(t_s);
    if d <= 0.0 {
        return false;
    }
    let half_d = axis_nose_radius(d, params.axis_half_deg);
    let Some(ax) = axis_point(frame, d, params.axis_half_deg, p) else {
        return false;
    };
    let (psi, s) = (ax.psi, ax.s);
    let sigma_apex = sigma_apex_km(params.sigma_1au_au * AU_KM, d, params.n_sigma);
    let sigma = sigma_apex * (0.5 * psi).sin().powi(2);
    if sigma <= 0.0 {
        return false;
    }
    // The sheath shell rides the distorted boundary (spec §15/§16).
    let dist = boundary_distortion(params.front_c, rear_c, params.pancake_a, &ax, p);
    let sigma_eff = sigma * dist.shape;
    // Shell outer edge: §17 Farris–Russell standoff on the two-curvature
    // nose proxy √(σ_eff·d/2) when η > 0 — Mach-dependent, growing as the
    // decelerating shock weakens. The η = 0 branch keeps the §14 fixed
    // fraction in its EXACT legacy expression (bit-identical pins).
    let outer_km = if params.sheath_eta > 0.0 {
        sigma_eff
            + params.sheath_eta
                * crate::kinematics::standoff_ratio(mach)
                * (sigma_eff * half_d).sqrt()
    } else {
        sigma_eff * (1.0 + params.sheath_k)
    };
    if s < sigma_eff || s >= outer_km {
        return false;
    }
    // Front side: farther from the Sun than the local axis point.
    let n_pt = ax.n_pt;
    dot(p, p) > dot(n_pt, n_pt)
}

/// Count of ropes whose SHEATH contains `p` at train time `t_s`.
pub fn sheath_count_at_set(ropes: &[RopeEntry], t_s: f64, p: V3) -> u32 {
    ropes
        .iter()
        .filter(|r| t_s > r.t_launch_s && sheath_at(&r.params, &r.frame, t_s - r.t_launch_s, p))
        .count() as u32
}

/// One rope of a train: parameters + cached frame + launch time offset
/// [s] relative to the engine's t = 0 reference epoch (spec §10).
#[derive(Clone, Copy, Debug)]
pub struct RopeEntry {
    pub params: RopeParams,
    pub frame: Frame,
    pub t_launch_s: f64,
}

impl RopeEntry {
    pub fn new(params: RopeParams, t_launch_s: f64) -> RopeEntry {
        RopeEntry {
            frame: Frame::new(params.lon_deg, params.lat_deg, params.tilt_deg),
            params,
            t_launch_s,
        }
    }
}

// ── CME–CME interaction (spec §16) ───────────────────────────────────────────

/// Engine-level interaction configuration (spec §16, §19–§21), shared
/// across ensemble members (never sampled). Everything defaults OFF —
/// every earlier-generation pin is bit-identical with the defaults.
#[derive(Clone, Copy, Debug)]
pub struct TrainCfg {
    pub enabled: bool,
    /// Drag reduction inside a leader's wake: Γ_eff = Γ · this.
    pub wake_gamma_frac: f64,
    /// Scale ∈ [0, 1] on the R–H-derived rear-compression amplitude.
    pub comp_c: f64,
    /// Rear-compression gap ramp reach, in units of the leader's σ̂_apex.
    pub comp_reach: f64,
    /// §19 momentum exchange at follower→leader contact.
    pub momentum_enabled: bool,
    /// §19.2 restitution ε ∈ [0, 1]: 0 = perfectly inelastic (default),
    /// 1 = elastic. The one collision calibration knob.
    pub restitution: f64,
    /// §20 wake re-freeze cadence [h]; 0 = frozen-at-launch legacy.
    pub wake_refresh_h: f64,
    /// §21 pair wake attraction ∈ [0, 1]: fraction of the follower→leader
    /// angular separation rotated toward the leader (capped 20°). 0 = off.
    pub defl_pair: f64,
    /// §21 east–west drag drift amplitude [deg]: Δφ = this ·
    /// clamp((v₀−w)/w, −1, 1). 0 = off.
    pub defl_ew_deg: f64,
    /// §19.3 interface reconnection rate M (inflow / Alfvén speed) between
    /// ropes MERGED by an ε = 0 contact. 0 = off (bit-identical). Needs
    /// `momentum_enabled` with restitution 0 — only merged pairs share a
    /// lasting interface.
    pub recon_m: f64,
    /// §19.3 contact pressure between MERGED ropes: each merged pair is
    /// squeezed at its interface until the two boundaries just touch, the
    /// squeeze split so the compressed fields balance (|B| equal across the
    /// interface). false = merged ropes overlap and are summed (legacy).
    pub merge_contact: bool,
    /// §19.3 HOMOLOGOUS STRETCH of a merged body: at an ε = 0 contact the
    /// body does not fly on at ONE speed — every member keeps its distance
    /// as a fixed fraction λ_k = d_k/D of the body's mass-weighted centre D,
    /// so the body expands self-similarly (v_k = λ_k·v_D). Exact in the DBM:
    /// λ·D(t) is the DBM with (λ·v₀, λ·w, Γ/λ). Momentum is conserved at the
    /// impulse. false = co-moving members (legacy, bit-identical).
    pub merge_stretch: bool,
    /// §19.3.2 SHARED ENVELOPE: the flux an interface reconnects does not
    /// vanish — every unit of E·dt taken from the two ropes' facing shells
    /// becomes a field line that goes round BOTH. With this on it is kept as
    /// a sleeve around the merged pair's hull, carrying exactly the
    /// reconnected flux per unit length. false = it leaves (legacy,
    /// bit-identical).
    pub merge_envelope: bool,
    /// §19.3.3 ONE STRUCTURE: with the envelope on, ropes linked by
    /// reconnected interfaces into a body of THREE OR MORE share ONE sleeve
    /// round the whole chain instead of one per pair — the signed sum of the
    /// pairs' reconnected flux (opposite-sense sleeves cancel), wrapped round
    /// the chain of the members' free cross-sections, stored on the body's
    /// REAR-MOST member. A two-rope body is the pair sleeve exactly. false =
    /// one sleeve per merged pair (legacy, bit-identical).
    pub merge_body: bool,
}

impl Default for TrainCfg {
    fn default() -> Self {
        TrainCfg {
            enabled: false,
            wake_gamma_frac: 0.5,
            comp_c: 1.0,
            comp_reach: 1.5,
            momentum_enabled: false,
            restitution: 0.0,
            wake_refresh_h: 0.0,
            defl_pair: 0.0,
            defl_ew_deg: 0.0,
            recon_m: 0.0,
            merge_contact: false,
            merge_stretch: false,
            merge_envelope: false,
            merge_body: false,
        }
    }
}

/// Launch-direction alignment threshold for partner selection (spec §16).
pub const ALIGN_MIN_COS: f64 = 0.5;
/// §20: wake refreshes stop at this rope age — beyond ~1.3 AU the wake's
/// evolution no longer matters for the L1 crossing (and it bounds the
/// segment count).
pub const WAKE_REFRESH_MAX_AGE_S: f64 = 96.0 * 3600.0;
/// §19.1 contact-search horizon after both launches.
pub const CONTACT_HORIZON_S: f64 = 10.0 * 86_400.0;
/// §21 pair-attraction rotation cap [rad].
const DEFL_PAIR_CAP_RAD: f64 = 20.0 * core::f64::consts::PI / 180.0;

/// Per-rope effective dynamics under interaction (spec §16/§19/§20/§21):
/// segmented wake-modified kinematics, the leader index (−1 = none), the
/// EFFECTIVE frame (§21 deflection applied; the raw entry's frame
/// otherwise), and the §19 contact time (s after epoch; NaN = none).
/// With interaction disabled every rope keeps its raw single-segment DBM,
/// its raw frame, and no partners exist.
#[derive(Clone, Copy, Debug)]
pub struct RopeDyn {
    pub dbm: SegDbm,
    pub lead: i32,
    pub frame: Frame,
    pub contact_s: f64,
    /// §19.2: this follower's contact merged it with its leader (ε = 0 and
    /// closing) — the two fly on as one co-moving body.
    pub merged: bool,
    /// §19.3: magnetic shear [deg] across the interface with the leader at
    /// contact (NaN = no merged interface / reconnection off).
    pub shear_deg: f64,
    /// §19.3: how deep reconnection has peeled this rope, front and rear.
    pub ero: Erosion,
    /// §19.3: the contact squeeze on this rope's front and rear (fractions
    /// of the pole radius, flux-conserving like §15/§16).
    pub press: Erosion,
    /// §19.3: first time the contact squeeze on this follower's interface
    /// hit PRESS_CAP and the two still overlapped (NaN = never).
    pub press_capped_s: f64,
    /// §19.3 homologous stretch factor λ = d/D_body fixed at this rope's last
    /// merge (1 = not stretched). The body's base flow regime is (w/λ, Γ·λ).
    pub stretch: f64,
    /// §19.3 with stretch on: first time this follower's interface OPENED
    /// (gap between the merged boundaries; reconnection stops) — NaN = never.
    pub apart_s: f64,
    /// §19.3.2 the shared envelope of this FOLLOWER's merged interface:
    /// `front` = reconnected flux per unit length ψ [nT·km] at the apex,
    /// `rear` = the envelope's field B_env [nT]; the sleeve is δ = ψ/B_env
    /// thick. Empty (n = 0) without a merged, reconnecting interface.
    pub env: Erosion,
    /// §19.3.3 (merge_body): `front` = this follower's own pair ψ — the
    /// LINK that ties it into a body (> 0 = linked). Empty otherwise.
    pub link: Erosion,
    /// §19.3.3 (merge_body): the ONE sleeve of the body this rope is the
    /// REAR-MOST member of, while that body has ≥ 3 members: `front` = the
    /// signed net flux ψ_net [nT·km] in the body's FRONT member's poloidal
    /// sense, `rear` = its field B_env [nT]. Empty otherwise.
    pub body: Erosion,
}

/// §19.3 erosion tracks: the peeled depth of a rope's FRONT (eaten by the
/// leader it merged with) and REAR (eaten by the follower that merged with
/// it), as fractions of the local boundary radius, sampled every
/// `ERO_DT_S` from `t0_s` (s after epoch). Depths are monotone; before
/// `t0_s` and with reconnection off they are 0.
#[derive(Clone, Copy, Debug)]
pub struct Erosion {
    pub t0_s: f64,
    pub n: usize,
    pub front: [f32; ERO_N],
    pub rear: [f32; ERO_N],
}

/// Contact squeeze ceiling — the §16 rear_c ceiling (X ≤ 4).
pub const PRESS_CAP: f64 = 0.75;
/// Erosion track length and step: 20 days at 1 h.
pub const ERO_N: usize = 480;
pub const ERO_DT_S: f64 = 3600.0;
/// A rope peeled past this fraction of its radius is treated as consumed
/// at that side (the profile there is all guide field anyway).
pub const ERO_MAX: f64 = 0.9;
/// ICME proton density n = N1AU·(r/1 AU)^(−EXP) [cm⁻³] for the interface
/// Alfvén speed — the SAME recalled law the §22 stability layer uses
/// (`js/flux-rope-stability.js` DENSITY; a JS gate pins the two equal).
/// verified: false.
pub const RECON_N1AU_CM3: f64 = 8.0;
pub const RECON_N_EXP: f64 = 2.4;
/// Alfvén speed [km/s] for 1 nT and 1 cm⁻³ of protons.
pub const VA_PER_NT: f64 = 21.8122;

impl Erosion {
    pub const NONE: Erosion = Erosion { t0_s: 0.0, n: 0, front: [0.0; ERO_N], rear: [0.0; ERO_N] };

    /// (front, rear) peeled fractions at train time t — linear between
    /// samples, held after the last one.
    pub fn at(&self, t_s: f64) -> (f64, f64) {
        if self.n == 0 || t_s <= self.t0_s {
            return (0.0, 0.0);
        }
        let x = (t_s - self.t0_s) / ERO_DT_S;
        let i = x.floor() as usize;
        if i + 1 >= self.n {
            return (self.front[self.n - 1] as f64, self.rear[self.n - 1] as f64);
        }
        let f = x - i as f64;
        let lerp = |a: &[f32; ERO_N]| a[i] as f64 + (a[i + 1] as f64 - a[i] as f64) * f;
        (lerp(&self.front), lerp(&self.rear))
    }
}

#[inline]
fn sigma_hat_km(r: &RopeEntry, d_km: f64) -> f64 {
    sigma_apex_km(r.params.sigma_1au_au * AU_KM, d_km, r.params.n_sigma)
}

/// §19.1 contact time for follower j on leader i: first root of the
/// nose-to-tail gap over the CURRENT segment chains. Coarse 4-h scan for
/// the sign change, then 60-iteration bisection. None = no contact within
/// the horizon.
fn contact_time(ropes: &[RopeEntry], dyns: &[RopeDyn], i: usize, j: usize) -> Option<f64> {
    let gap = |t: f64| {
        let d_i = dyns[i].dbm.apex_km(t - ropes[i].t_launch_s);
        let d_j = dyns[j].dbm.apex_km(t - ropes[j].t_launch_s);
        (d_i - sigma_hat_km(&ropes[i], d_i)) - (d_j + sigma_hat_km(&ropes[j], d_j))
    };
    let t0 = ropes[i].t_launch_s.max(ropes[j].t_launch_s) + 60.0;
    if gap(t0) <= 0.0 {
        return Some(t0); // overlapping already at the later launch
    }
    let step = 4.0 * 3600.0;
    let mut t_prev = t0;
    let mut t = t0 + step;
    while t <= t0 + CONTACT_HORIZON_S {
        if gap(t) <= 0.0 {
            let (mut lo, mut hi) = (t_prev, t);
            for _ in 0..60 {
                let mid = 0.5 * (lo + hi);
                if gap(mid) > 0.0 {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            return Some(0.5 * (lo + hi));
        }
        t_prev = t;
        t += step;
    }
    None
}

/// Rotate `from` toward `to` by `frac` of their separation, capped (§21).
fn rotate_toward(from: V3, to: V3, frac: f64, cap_rad: f64) -> V3 {
    let c = dot(from, to).clamp(-1.0, 1.0);
    let ang = c.acos();
    if ang < 1e-9 {
        return from;
    }
    let step = (frac.clamp(0.0, 1.0) * ang).min(cap_rad);
    // Slerp in the from–to plane.
    let sin_ang = ang.sin();
    let a = ((ang - step).sin()) / sin_ang;
    let b = (step.sin()) / sin_ang;
    let v = [
        a * from[0] + b * to[0],
        a * from[1] + b * to[1],
        a * from[2] + b * to[2],
    ];
    let n = norm(v);
    scale(v, 1.0 / n.max(1e-12))
}

/// Resolve the train's interaction structure (spec §16 + v1.6 §19–§21) in
/// three passes, leader-first in launch order so chains (A←B←C) see their
/// leader's already-modified state:
///   0. partner selection on RAW directions + §21 effective frames;
///   1. wake kinematics — §16 frozen w_eff at launch, then §20 refresh
///      segments from the leader's LIVE chain, with overtake → fresh wind;
///   2. §19 contacts in time order — bisected gap roots, momentum-conserving
///      impulses, follower re-frozen at the leader's post-impulse speed.
/// Fills `out` (cleared) with one entry per rope, in rope order.
pub fn train_dyn(ropes: &[RopeEntry], cfg: &TrainCfg, out: &mut Vec<RopeDyn>) {
    out.clear();
    for r in ropes {
        out.push(RopeDyn {
            dbm: SegDbm::single(r.params.dbm()),
            lead: -1,
            frame: r.frame,
            contact_s: f64::NAN,
            merged: false,
            shear_deg: f64::NAN,
            ero: Erosion::NONE,
            press: Erosion::NONE,
            press_capped_s: f64::NAN,
            stretch: 1.0,
            apart_s: f64::NAN,
            env: Erosion::NONE,
            link: Erosion::NONE,
            body: Erosion::NONE,
        });
    }
    if !cfg.enabled || ropes.len() < 2 {
        return;
    }
    // Launch order, stable on ties by index (n ≤ MAX_ROPES → O(n²) is fine).
    let mut order: Vec<usize> = (0..ropes.len()).collect();
    order.sort_by(|&a, &b| {
        ropes[a]
            .t_launch_s
            .partial_cmp(&ropes[b].t_launch_s)
            .unwrap()
            .then(a.cmp(&b))
    });

    // Pass 0 — partners (raw directions; deflection is a small correction
    // and must not feed back into its own pairing) + §21 effective frames.
    for oi in 1..order.len() {
        let j = order[oi];
        let lead = order[..oi]
            .iter()
            .rev()
            .copied()
            .find(|&i| dot(ropes[i].frame.e_dir, ropes[j].frame.e_dir) > ALIGN_MIN_COS);
        if let Some(i) = lead {
            out[j].lead = i as i32;
        }
    }
    if cfg.defl_pair > 0.0 || cfg.defl_ew_deg != 0.0 {
        for k in 0..ropes.len() {
            let mut dir = ropes[k].frame.e_dir;
            if cfg.defl_pair > 0.0 && out[k].lead >= 0 {
                dir = rotate_toward(
                    dir,
                    ropes[out[k].lead as usize].frame.e_dir,
                    cfg.defl_pair,
                    DEFL_PAIR_CAP_RAD,
                );
            }
            let mut lon = dir[1].atan2(dir[0]).to_degrees();
            let lat = dir[2].clamp(-1.0, 1.0).asin().to_degrees();
            if cfg.defl_ew_deg != 0.0 {
                let p = &ropes[k].params;
                lon += cfg.defl_ew_deg * ((p.v0_kms - p.w_kms) / p.w_kms.max(1.0)).clamp(-1.0, 1.0);
            }
            out[k].frame = Frame::new(lon, lat, ropes[k].params.tilt_deg);
        }
    }

    // Pass 1 — wake kinematics (§16 freeze + §20 refreshes), leader-first.
    for oi in 1..order.len() {
        let j = order[oi];
        if out[j].lead < 0 {
            continue;
        }
        let i = out[j].lead as usize;
        let p_j = &ropes[j].params;
        let g_eff = p_j.gamma_per_km * cfg.wake_gamma_frac.max(0.0);
        let dt = (ropes[j].t_launch_s - ropes[i].t_launch_s).max(0.0);
        let w_eff = out[i].dbm.speed_kms(dt).max(p_j.w_kms);
        out[j].dbm = SegDbm::single(Dbm {
            w_kms: w_eff,
            gamma_per_km: g_eff,
            ..p_j.dbm()
        });
        if cfg.wake_refresh_h > 0.0 {
            let step = cfg.wake_refresh_h * 3600.0;
            let mut age = step;
            while age <= WAKE_REFRESH_MAX_AGE_S {
                let t_abs = ropes[j].t_launch_s + age;
                let age_i = t_abs - ropes[i].t_launch_s;
                let d_j = out[j].dbm.apex_km(age);
                let d_i = out[i].dbm.apex_km(age_i);
                if d_j + sigma_hat_km(&ropes[j], d_j) > d_i {
                    // Overtaken the leader's apex → fresh wind, raw drag.
                    out[j].dbm.push_regime(age, p_j.w_kms, p_j.gamma_per_km);
                    break;
                }
                let w_new = out[i].dbm.speed_kms(age_i).max(p_j.w_kms);
                out[j].dbm.push_regime(age, w_new, g_eff);
                age += step;
            }
        }
    }

    // Pass 2 — §19 contacts, earliest first (chains see post-impulse speeds).
    if cfg.momentum_enabled {
        loop {
            let mut best: Option<(f64, usize)> = None;
            for j in 0..ropes.len() {
                if out[j].lead < 0 || !out[j].contact_s.is_nan() {
                    continue;
                }
                let i = out[j].lead as usize;
                if let Some(tc) = contact_time(ropes, out, i, j) {
                    if best.map_or(true, |(bt, _)| tc < bt) {
                        best = Some((tc, j));
                    }
                }
            }
            let Some((tc, j)) = best else { break };
            let i = out[j].lead as usize;
            let age_i = tc - ropes[i].t_launch_s;
            let age_j = tc - ropes[j].t_launch_s;
            let v_i = out[i].dbm.speed_kms(age_i);
            let v_j = out[j].dbm.speed_kms(age_j);
            out[j].contact_s = tc;
            let u = v_j - v_i;
            if u <= 0.0 {
                continue; // expansion-driven touch, no closing momentum
            }
            let e = cfg.restitution.clamp(0.0, 1.0);
            // PILE-UPS (2026-12-13, spec §19.2 "many ropes"): with ε = 0 a
            // contacted pair is ONE co-moving body (identical v, w, Γ), so a
            // later contact on either member must move the WHOLE body. The
            // pairwise rule pushed only the struck rope: in a cascade the
            // third rope sped up the second, which then flew clean through
            // the first it was supposed to be merged with (measured on a
            // 5-rope cascade: 3 pass-throughs with momentum ON). Bodies are
            // the connected components of earlier ε = 0 contacts, found
            // here; with ε > 0 nothing merges and every body is one rope,
            // and for a 2-rope train both bodies are single ropes — the
            // pairwise formula exactly (the §19 pins are bit-identical).
            let body_i = merged_body(out, i, j, e);
            let body_j = merged_body(out, j, i, e);
            out[j].merged = e == 0.0;
            // §19.2: masses ∝ σ₁AU² (fixed exponent), restitution ε.
            let mass = |b: &[usize]| -> f64 {
                b.iter()
                    .map(|&k| ropes[k].params.sigma_1au_au * ropes[k].params.sigma_1au_au)
                    .sum()
            };
            let m_i = mass(&body_i);
            let m_j = mass(&body_j);
            let r = (m_j / m_i.max(1e-12)).max(1e-6);
            let v_i2 = v_i + (1.0 + e) * r / (1.0 + r) * u;
            let v_j2 = v_j - (1.0 + e) / (1.0 + r) * u;
            // Leader: keep its CURRENT flow regime, jump the speed.
            let (w_i_cur, g_i_cur) = out[i].dbm.regime_at(age_i);
            if e == 0.0 && cfg.merge_stretch {
                // §19.3 STRETCH: the union is one body expanding
                // homologously about its mass-weighted centre D. Each member
                // keeps λ_k = d_k/D; the centre carries the total momentum.
                // The body's base regime is the leader's with its own λ
                // removed (w/λ, Γ·λ), then re-applied per member.
                let mut body: Vec<usize> = body_i.clone();
                body.extend(body_j.iter().copied());
                let (mut msum, mut p, mut dm) = (0.0, 0.0, 0.0);
                let mut dk = Vec::with_capacity(body.len());
                for &k in &body {
                    let age_k = tc - ropes[k].t_launch_s;
                    let mk = ropes[k].params.sigma_1au_au * ropes[k].params.sigma_1au_au;
                    let d = out[k].dbm.apex_km(age_k);
                    msum += mk;
                    p += mk * out[k].dbm.speed_kms(age_k);
                    dm += mk * d;
                    dk.push(d);
                }
                let big_d = dm / msum.max(1e-30);
                let v_d = p / msum.max(1e-30);
                let lam_i = out[i].stretch;
                let (w_b, g_b) = (w_i_cur / lam_i, g_i_cur * lam_i);
                for (q, &k) in body.iter().enumerate() {
                    let lam = dk[q] / big_d;
                    let age_k = tc - ropes[k].t_launch_s;
                    out[k].dbm.truncate_after(age_k);
                    out[k].dbm.push_impulse(age_k, lam * v_d, lam * w_b, g_b / lam);
                    out[k].stretch = lam;
                }
                continue;
            }
            for &k in &body_i {
                let age_k = tc - ropes[k].t_launch_s;
                out[k].dbm.truncate_after(age_k);
                out[k].dbm.push_impulse(age_k, v_i2, w_i_cur, g_i_cur);
            }
            // Follower: the pair is now one system — it adopts the LEADER's
            // flow regime (merged-system approximation, spec §19.2). With
            // ε = 0 the identical (v, w, Γ) keep the two chains EXACTLY
            // co-moving, so the §16 rear squeeze relaxes (M_rel = 0)
            // instead of a stale frozen wake artificially re-closing them.
            for &k in &body_j {
                let age_k = tc - ropes[k].t_launch_s;
                out[k].dbm.truncate_after(age_k);
                out[k].dbm.push_impulse(age_k, v_j2, w_i_cur, g_i_cur);
            }
        }
    }
    // Pass 3 — §19.3 interface reconnection between MERGED ropes.
    if (cfg.recon_m > 0.0 || cfg.merge_contact || cfg.merge_stretch) && cfg.momentum_enabled && cfg.restitution <= 0.0 {
        merge_interfaces(ropes, cfg, out);
    }
}

/// The co-moving body rope `k` belongs to (spec §19.2 pile-ups): `k` plus
/// every rope joined to it by an earlier ε = 0 contact, NOT crossing the
/// link to `other` (the pair being resolved now). With ε > 0 nothing is
/// merged and the body is `[k]`.
fn merged_body(out: &[RopeDyn], k: usize, other: usize, e: f64) -> Vec<usize> {
    let mut body = vec![k];
    if e > 0.0 {
        return body;
    }
    let mut q = 0;
    while q < body.len() {
        let a = body[q];
        q += 1;
        for (b, d) in out.iter().enumerate() {
            if b == other || body.contains(&b) {
                continue;
            }
            // a and b are linked if one is the other's leader and that
            // follower's contact has been resolved.
            let linked = (d.lead == a as i32 && d.merged)
                || (out[a].lead == b as i32 && out[a].merged);
            if linked {
                body.push(b);
            }
        }
    }
    body
}

/// Boundary shape factor at the leading (cos θ = +1) or trailing (−1)
/// pole: the §15/§16 odd lobe times the §18 flattening — exactly
/// `boundary_distortion` evaluated on the apex line.
fn pole_shape(params: &RopeParams, rear_c: f64, cos_th: f64) -> f64 {
    let f = 1.0 - params.front_c.clamp(0.0, 0.6) * (1.0 + cos_th) * 0.5
        - rear_c.clamp(0.0, 0.75) * (1.0 - cos_th) * 0.5;
    let g = if params.pancake_a > 1.0 { 1.0 / params.pancake_a.min(6.0).sqrt() } else { 1.0 };
    g * f
}

/// Interface field of one rope: B [nT] at its pole, `depth` (peeled
/// fraction) inside the boundary along the apex line, evaluated with the
/// UNERODED field (the peeled shell is what the reconnection consumed;
/// what it meets next is the field that was underneath it).
fn pole_field(
    r: &RopeEntry,
    dy: &RopeDyn,
    rear_c: f64,
    t_s: f64,
    front: bool,
    depth: f64,
) -> Option<(V3, f64)> {
    let age = t_s - r.t_launch_s;
    if age <= 0.0 {
        return None;
    }
    let d = dy.dbm.apex_km(age);
    let sig = sigma_apex_km(r.params.sigma_1au_au * AU_KM, d, r.params.n_sigma);
    let c = if front { 1.0 } else { -1.0 };
    let shape = pole_shape(&r.params, rear_c, c);
    let s = sig * shape * (1.0 - depth.clamp(0.0, ERO_MAX)) * (1.0 - 1e-6);
    let p = scale(dy.frame.e_dir, d + c * s);
    let fs = field_at_dyn(&r.params, &dy.frame, age, p, &dy.dbm, rear_c);
    if !fs.inside {
        return None;
    }
    Some((fs.b, sig * shape))
}

/// §19.3 contact squeeze for one merged interface: remove the overlap `o`
/// [km] between pole radii `ai` (leader rear) and `aj` (follower front),
/// split so the COMPRESSED fields balance, b_i/(1−c_i) = b_j/(1−c_j) (low
/// β: magnetic pressure carries the interface), with a_i c_i + a_j c_j = o.
/// The weaker side gives way more. Each c is capped at PRESS_CAP; what the
/// caps cannot remove is returned as the leftover overlap [km].
pub fn contact_squeeze(o: f64, ai: f64, aj: f64, bi: f64, bj: f64) -> (f64, f64, f64) {
    if !(o > 0.0) || ai <= 0.0 || aj <= 0.0 {
        return (0.0, 0.0, 0.0);
    }
    let r = bj / bi.max(1e-12);
    let mut ci = (o - aj * (1.0 - r)) / (ai + aj * r);
    let mut cj;
    if ci <= 0.0 {
        ci = 0.0;
        cj = o / aj;
    } else {
        cj = 1.0 - r * (1.0 - ci);
        if cj < 0.0 {
            cj = 0.0;
            ci = o / ai;
        }
    }
    // Caps: a side at its cap passes the rest to the other, once.
    if ci > PRESS_CAP {
        ci = PRESS_CAP;
        cj = ((o - ai * ci) / aj).max(cj);
    }
    if cj > PRESS_CAP {
        cj = PRESS_CAP;
        ci = ((o - aj * cj) / ai).max(ci).min(PRESS_CAP);
    }
    let left = (o - ai * ci - aj * cj).max(0.0);
    (ci, cj, left)
}

/// §19.3 what happens at the interface of two MERGED ropes (spec FLUX_ROPE_
/// PHYSICS_SPEC.md §19.3). A merged pair co-moves, but both keep expanding,
/// so without this they flew INTO each other and were summed (measured: two
/// merged ropes overlapped by ~half a radius by 1 AU). For each follower j
/// merged into leader i, from the contact on, every ERO_DT_S:
///   1. CONTACT (cfg.merge_contact): the overlap of the two pole radii
///      (each already peeled) is removed by squeezing both sides —
///      `contact_squeeze`, flux-conserving like §15/§16, split by magnetic
///      pressure balance, capped at PRESS_CAP (the leftover is reported);
///   2. RECONNECTION (cfg.recon_m > 0): the fields that meet are the
///      leader's at its TRAILING pole and the follower's at its LEADING
///      pole, at their peeled depths, boosted by the squeeze; shear θ between
///      them; reconnecting component |B|·sin(θ/2) each; E = M·v_A·B̄ with
///      B̄ = 2b_i b_j/(b_i+b_j) and v_A from B̄ and the recalled ICME
///      density; each side peeled at E/b_k (the sheet consumes the SAME flux
///      per unit length from both). In reference coordinates the squeeze
///      cancels out of the depth rate except through E — compression drives
///      reconnection by strengthening the field it brings together.
/// The interface is taken on each rope's own apex line. Nothing here
/// changes the kinematics (mass, drag): disclosed.
fn merge_interfaces(ropes: &[RopeEntry], cfg: &TrainCfg, out: &mut [RopeDyn]) {
    let pairs: Vec<(usize, usize, f64)> = (0..ropes.len())
        .filter(|&j| out[j].merged && out[j].lead >= 0 && out[j].contact_s.is_finite())
        .map(|j| (out[j].lead as usize, j, out[j].contact_s))
        .collect();
    if pairs.is_empty() {
        return;
    }
    let t0 = pairs.iter().map(|p| p.2).fold(f64::INFINITY, f64::min);
    let m = cfg.recon_m.clamp(0.0, 1.0);
    let n_steps = ERO_N;
    let n = ropes.len();
    let (mut ef, mut er) = (vec![[0.0f32; ERO_N]; n], vec![[0.0f32; ERO_N]; n]);
    let (mut pf, mut pr) = (vec![[0.0f32; ERO_N]; n], vec![[0.0f32; ERO_N]; n]);
    let (mut env_psi, mut env_b) = (vec![[0.0f32; ERO_N]; n], vec![[0.0f32; ERO_N]; n]);
    for &(i, j, tc) in &pairs {
        let (mut ei, mut ej) = (0.0f64, 0.0f64);
        // §19.3.2 reconnected flux per unit length, in units of the
        // LEADER's own poloidal flux scale B_axis·σ — so it is carried by
        // the expansion the same way the ropes' own flux is.
        let mut psi_n = 0.0f64;
        let mut shear_at_contact = f64::NAN;
        let mut capped = f64::NAN;
        let mut apart = f64::NAN;
        for k in 0..n_steps {
            let t = t0 + k as f64 * ERO_DT_S;
            let (mut ci, mut cj) = (0.0f64, 0.0f64);
            if t > tc {
                let rc_i = rear_c_at(ropes, out, cfg, i, t);
                let rc_j = rear_c_at(ropes, out, cfg, j, t);
                let fi = pole_field(&ropes[i], &out[i], rc_i, t, false, ei);
                let fj = pole_field(&ropes[j], &out[j], rc_j, t, true, ej);
                if let (Some((bi, ai)), Some((bj, aj))) = (fi, fj) {
                    let (mi, mj) = (norm(bi), norm(bj));
                    let di = out[i].dbm.apex_km(t - ropes[i].t_launch_s);
                    let dj = out[j].dbm.apex_km(t - ropes[j].t_launch_s);
                    let (ai_p, aj_p) = (ai * (1.0 - ei), aj * (1.0 - ej));
                    let o = (dj + aj_p) - (di - ai_p);
                    // With stretch a merged body can pull its members APART
                    // (n_σ < 1, or peeling): an open interface does not
                    // reconnect. Without stretch the pair co-moves and only
                    // ever closes, so this gate is not applied (bit-identical).
                    let open = cfg.merge_stretch && o < -1e-6 * (ai_p + aj_p);
                    if open && apart.is_nan() {
                        apart = t;
                    }
                    if cfg.merge_contact {
                        let (a, b, left) = contact_squeeze(o, ai_p, aj_p, mi, mj);
                        ci = a;
                        cj = b;
                        if left > 1e-6 * (ai_p + aj_p) && capped.is_nan() {
                            capped = t;
                        }
                    }
                    if !open && m > 0.0 && mi > 0.0 && mj > 0.0 && ei < ERO_MAX && ej < ERO_MAX {
                        let cos = (dot(bi, bj) / (mi * mj)).clamp(-1.0, 1.0);
                        let th = cos.acos();
                        if shear_at_contact.is_nan() {
                            shear_at_contact = th.to_degrees();
                        }
                        let half = (0.5 * th).sin();
                        // Reconnecting components at the SQUEEZED boundary.
                        let (ri_b, rj_b) = (mi * half / (1.0 - ci), mj * half / (1.0 - cj));
                        if ri_b > 1e-9 && rj_b > 1e-9 {
                            let b_bar = 2.0 * ri_b * rj_b / (ri_b + rj_b);
                            let age_i = t - ropes[i].t_launch_s;
                            let x = out[i].dbm.apex_km(age_i) / AU_KM;
                            let n_cm3 = RECON_N1AU_CM3 * x.powf(-RECON_N_EXP);
                            let va = VA_PER_NT * b_bar / n_cm3.sqrt();
                            let e_field = m * va * b_bar; // km/s · nT
                            // Physical peel speed E/b_comp over the squeezed
                            // radius a(1−c): in reference depth that is
                            // E·dt/(b_rec·a) — the squeeze cancels.
                            ei = (ei + e_field / (mi * half) * ERO_DT_S / ai).min(ERO_MAX);
                            ej = (ej + e_field / (mj * half) * ERO_DT_S / aj).min(ERO_MAX);
                            if cfg.merge_envelope {
                                psi_n += e_field * ERO_DT_S / flux_scale(&ropes[i], di);
                            }
                        }
                    }
                }
                if cfg.merge_envelope && psi_n > 0.0 {
                    let di = out[i].dbm.apex_km(t - ropes[i].t_launch_s);
                    let psi = psi_n * flux_scale(&ropes[i], di);
                    // Pressure balance with what the sleeve wraps: the mean
                    // |B| at the two OUTER poles (leader front, follower rear).
                    let oi = pole_field(&ropes[i], &out[i], 0.0, t, true, 0.0);
                    let oj = pole_field(&ropes[j], &out[j], 0.0, t, false, 0.0);
                    let b_env = match (oi, oj) {
                        (Some((a, _)), Some((b, _))) => 0.5 * (norm(a) + norm(b)),
                        (Some((a, _)), None) | (None, Some((a, _))) => norm(a),
                        _ => 0.0,
                    };
                    if b_env > 0.0 {
                        env_psi[j][k] = psi as f32;
                        env_b[j][k] = b_env as f32;
                    }
                }
            }
            er[i][k] = er[i][k].max(ei as f32);
            ef[j][k] = ef[j][k].max(ej as f32);
            pr[i][k] = pr[i][k].max(ci as f32);
            pf[j][k] = pf[j][k].max(cj as f32);
        }
        out[j].shear_deg = shear_at_contact;
        out[j].press_capped_s = capped;
        out[j].apart_s = apart;
    }
    // §19.3.3 bodies of three or more: one sleeve for the whole chain.
    let (mut link, mut body_psi, mut body_b) = (vec![[0.0f32; ERO_N]; n], vec![[0.0f32; ERO_N]; n], vec![[0.0f32; ERO_N]; n]);
    if cfg.merge_envelope && cfg.merge_body {
        for &(_, j, _) in &pairs {
            link[j] = env_psi[j];
        }
        for k in 0..n_steps {
            let t = t0 + k as f64 * ERO_DT_S;
            let linked: Vec<(usize, usize)> =
                pairs.iter().filter(|p| env_psi[p.1][k] > 0.0).map(|p| (p.0, p.1)).collect();
            for comp in components(n, &linked) {
                if comp.len() < 3 {
                    continue; // a pair keeps its own sleeve, bit for bit
                }
                let d_of = |r: usize| out[r].dbm.apex_km(t - ropes[r].t_launch_s);
                let root = *comp.iter().max_by(|&&a, &&b| d_of(a).total_cmp(&d_of(b))).unwrap();
                let tail = *comp.iter().min_by(|&&a, &&b| d_of(a).total_cmp(&d_of(b))).unwrap();
                let h_root = ropes[root].params.handedness;
                let mut net = 0.0f64;
                for &(i, j) in &linked {
                    if comp.contains(&j) {
                        net += env_psi[j][k] as f64 * ropes[i].params.handedness * h_root;
                        env_psi[j][k] = 0.0; // absorbed into the body's sleeve
                    }
                }
                let of = pole_field(&ropes[root], &out[root], 0.0, t, true, 0.0);
                let or = pole_field(&ropes[tail], &out[tail], 0.0, t, false, 0.0);
                let b_env = match (of, or) {
                    (Some((a, _)), Some((b, _))) => 0.5 * (norm(a) + norm(b)),
                    (Some((a, _)), None) | (None, Some((a, _))) => norm(a),
                    _ => 0.0,
                };
                if b_env > 0.0 && net != 0.0 {
                    body_psi[tail][k] = net as f32;
                    body_b[tail][k] = b_env as f32;
                }
            }
        }
    }
    let nz = |a: &[f32; ERO_N]| a.iter().any(|&v| v != 0.0);
    for (k, d) in out.iter_mut().enumerate() {
        if nz(&link[k]) {
            d.link = Erosion { t0_s: t0, n: n_steps, front: link[k], rear: [0.0; ERO_N] };
        }
        if nz(&body_psi[k]) {
            d.body = Erosion { t0_s: t0, n: n_steps, front: body_psi[k], rear: body_b[k] };
        }
        if nz(&ef[k]) || nz(&er[k]) {
            d.ero = Erosion { t0_s: t0, n: n_steps, front: ef[k], rear: er[k] };
        }
        if nz(&pf[k]) || nz(&pr[k]) {
            d.press = Erosion { t0_s: t0, n: n_steps, front: pf[k], rear: pr[k] };
        }
        if nz(&env_psi[k]) {
            d.env = Erosion { t0_s: t0, n: n_steps, front: env_psi[k], rear: env_b[k] };
        }
    }
}

/// Poloidal (azimuthal) flux removed from rope k at one pole, as a fraction
/// of the flux that pole carried — the flux-per-length integral ∫B_φ ds
/// from the peeled boundary out to the original one (Lundquist: 1 − J0(αs);
/// Gold–Hoyle: ln(1 + T²s²)), at train time t.
pub fn eroded_flux_fraction(r: &RopeEntry, dy: &RopeDyn, t_s: f64, front: bool) -> f64 {
    let (ef, er) = dy.ero.at(t_s);
    let e = if front { ef } else { er };
    if e <= 0.0 {
        return 0.0;
    }
    let age = t_s - r.t_launch_s;
    if age <= 0.0 {
        return 0.0;
    }
    let keep = 1.0 - e.clamp(0.0, ERO_MAX);
    match r.params.profile {
        Profile::Lundquist => {
            let full = 1.0 - j0(J0_ZERO1);
            1.0 - (1.0 - j0(J0_ZERO1 * keep)) / full
        }
        Profile::GoldHoyle => {
            let d = dy.dbm.apex_km(age);
            let sig = sigma_apex_km(r.params.sigma_1au_au * AU_KM, d, r.params.n_sigma);
            let ts = 2.0 * r.params.twist_turns / d * sig;
            let full = (1.0 + ts * ts).ln();
            if full <= 0.0 {
                return 0.0;
            }
            1.0 - (1.0 + ts * ts * keep * keep).ln() / full
        }
    }
}

/// Rear-compression amplitude on rope k at train time t (spec §16): the
/// strongest follower-driven squeeze; 0 unless a follower is closing
/// super-magnetosonically within `comp_reach·σ̂` of the leader's tail line.
pub fn rear_c_at(
    ropes: &[RopeEntry],
    dyns: &[RopeDyn],
    cfg: &TrainCfg,
    k: usize,
    t_s: f64,
) -> f64 {
    if !cfg.enabled || cfg.comp_c <= 0.0 {
        return 0.0;
    }
    let age_k = t_s - ropes[k].t_launch_s;
    if age_k <= 0.0 {
        return 0.0;
    }
    let d_i = dyns[k].dbm.apex_km(age_k);
    let sig_i = sigma_apex_km(ropes[k].params.sigma_1au_au * AU_KM, d_i, ropes[k].params.n_sigma);
    if sig_i <= 0.0 {
        return 0.0;
    }
    let v_i = dyns[k].dbm.speed_kms(age_k);
    let mut c = 0.0f64;
    for (j, dj) in dyns.iter().enumerate() {
        if dj.lead != k as i32 {
            continue;
        }
        let age_j = t_s - ropes[j].t_launch_s;
        if age_j <= 0.0 {
            continue;
        }
        let d_j = dj.dbm.apex_km(age_j);
        let sig_j =
            sigma_apex_km(ropes[j].params.sigma_1au_au * AU_KM, d_j, ropes[j].params.n_sigma);
        let gap = (d_i - sig_i) - (d_j + sig_j);
        // PASS-THROUGH TAPER (2026-12-13, spec §16): once the gap closes the
        // squeeze saturates, but a gap that keeps falling means the follower
        // is moving THROUGH the leader, and when its apex reaches the
        // leader's apex it is no longer behind it at all. Without this the
        // clamp held q = 1 for a follower that had passed clean through and
        // was flying AHEAD — the leader's rear stayed squeezed at the cap
        // (rear_c 0.71, B ×1.55) for the rest of the run (measured on
        // cascades of 2–6 ropes). The pass itself is not modelled (no
        // merging); the squeeze now ends where its geometry does. The taper
        // is 1 until the follower's apex is within one leader σ̂ of the
        // leader's apex, so it is inert at every pinned hindcast.
        let pass = ((d_i - d_j) / sig_i).clamp(0.0, 1.0);
        let q = (1.0 - gap / (cfg.comp_reach.max(1e-6) * sig_i)).clamp(0.0, 1.0) * pass;
        if q <= 0.0 {
            continue;
        }
        let m_rel =
            ((dj.dbm.speed_kms(age_j) - v_i) / crate::kinematics::V_MS_KMS).max(0.0);
        let x = crate::kinematics::compression_ratio(m_rel);
        c = c.max((cfg.comp_c.clamp(0.0, 1.0) * (1.0 - 1.0 / x) * q).clamp(0.0, 0.75));
    }
    c
}

/// Upstream flow speed for rope k's sheath Mach (spec §16): a follower rams
/// its leader's LIVE wake flow (proxied by the leader's apex speed), never
/// slower than the rope's own ambient; a leader sees the fresh wind.
pub fn upstream_kms(ropes: &[RopeEntry], dyns: &[RopeDyn], k: usize, t_s: f64) -> f64 {
    let w = ropes[k].params.w_kms;
    if dyns[k].lead < 0 {
        return w;
    }
    let li = dyns[k].lead as usize;
    let age_l = t_s - ropes[li].t_launch_s;
    if age_l <= 0.0 {
        return w;
    }
    dyns[li].dbm.speed_kms(age_l).max(w)
}

/// The leader's poloidal-flux scale B_axis(d)·σ(d) [nT·km] — §19.3.2 carries
/// the reconnected flux per unit length with the same expansion law as the
/// ropes' own.
fn flux_scale(r: &RopeEntry, d: f64) -> f64 {
    b_axis_nt(r.params.b_1au_nt, d, r.params.n_b)
        * sigma_apex_km(r.params.sigma_1au_au * AU_KM, d, r.params.n_sigma)
}

/// §19.3.2 one circle of the body in the LEADER's frame: nearest axis point
/// N, tube radius r (σ·taper at this ψ), axis tangent t̂ and the taper.
/// The sleeve's outward surface direction at `off` (= p − q, q the nearest
/// point on the capsule's axis segment `seg` = from its rear circle b to its
/// front circle a, at fraction `tt`). On the CONICAL part (0 < tt < 1, rear
/// and front radii differing by `dr`) the hull's surface is tilted by
/// atan(dr/|seg|) from `off`, and the sleeve's field must lie along THAT
/// surface: before 2026-12-13 it lay along `off`'s perpendicular, so its
/// field lines left their own sleeve over the cone (found by tracing them in
/// the 3-D train view). At the clamped ends (spherical caps) it is `off`.
fn sleeve_normal(off: V3, dist: f64, seg: V3, tt: f64, dr: f64) -> V3 {
    let perp = scale(off, 1.0 / dist);
    let l = norm(seg);
    if !(tt > 0.0 && tt < 1.0) || l < 1e-9 || dr == 0.0 {
        return perp;
    }
    let n = [
        perp[0] - (dr / l) * seg[0] / l,
        perp[1] - (dr / l) * seg[1] / l,
        perp[2] - (dr / l) * seg[2] / l,
    ];
    let nn = norm(n);
    scale(n, 1.0 / nn)
}

fn body_circle(frame: &Frame, d: f64, sig: f64, p: V3) -> Option<(V3, f64, V3, f64)> {
    let half = 0.5 * d;
    let u = dot(p, frame.e_dir);
    let w = dot(p, frame.e_p);
    let qu = u - half;
    let rho = (qu * qu + w * w).sqrt();
    if rho < 1e-6 {
        return None;
    }
    let mut psi = w.atan2(-qu);
    if psi < 0.0 {
        psi += core::f64::consts::TAU;
    }
    let taper = (0.5 * psi).sin().powi(2);
    let n_pt = add3(scale(frame.e_dir, half + half * qu / rho), scale(frame.e_p, half * w / rho), [0.0; 3]);
    let t_hat = add3(scale(frame.e_dir, psi.sin()), scale(frame.e_p, psi.cos()), [0.0; 3]);
    Some((n_pt, sig * taper, t_hat, taper))
}

/// §19.3.2 the shared envelope of follower `j`'s merged interface at point p:
/// a sleeve of thickness δ = ψ/B_env (× the taper, like the ropes) around the
/// HULL of the two ropes' free cross-sections — a tapered capsule between the
/// two axes, both taken in the leader's frame — carrying B_env along the
/// hull, circulating in the leader's poloidal sense. Flux per unit length
/// across the sleeve = ψ·taper exactly. δ is capped at the larger tube radius.
pub fn envelope_field(ropes: &[RopeEntry], dyns: &[RopeDyn], j: usize, t_s: f64, p: V3) -> Option<V3> {
    let dj = &dyns[j];
    if dj.env.n == 0 || dj.lead < 0 {
        return None;
    }
    let (psi, b_env) = dj.env.at(t_s);
    if !(psi > 0.0 && b_env > 0.0) {
        return None;
    }
    let i = dj.lead as usize;
    let (age_i, age_j) = (t_s - ropes[i].t_launch_s, t_s - ropes[j].t_launch_s);
    if age_i <= 0.0 || age_j <= 0.0 {
        return None;
    }
    let frame = &dyns[i].frame;
    let (d_i, d_j) = (dyns[i].dbm.apex_km(age_i), dyns[j].dbm.apex_km(age_j));
    let s_i = sigma_apex_km(ropes[i].params.sigma_1au_au * AU_KM, d_i, ropes[i].params.n_sigma);
    let s_j = sigma_apex_km(ropes[j].params.sigma_1au_au * AU_KM, d_j, ropes[j].params.n_sigma);
    let (n_i, r_i, t_i, tap_i) = body_circle(frame, d_i, s_i, p)?;
    let (n_j, r_j, t_j, tap_j) = body_circle(frame, d_j, s_j, p)?;
    let seg = [n_i[0] - n_j[0], n_i[1] - n_j[1], n_i[2] - n_j[2]];
    let l2 = dot(seg, seg);
    let pj = [p[0] - n_j[0], p[1] - n_j[1], p[2] - n_j[2]];
    let tt = if l2 > 1e-12 { (dot(pj, seg) / l2).clamp(0.0, 1.0) } else { 0.5 };
    let q = add3(n_j, scale(seg, tt), [0.0; 3]);
    let r_in = r_j + tt * (r_i - r_j);
    let taper = tap_j + tt * (tap_i - tap_j);
    // Uncapped the sleeve carries B_env; capped it is thinner and stronger,
    // so its flux per unit length stays ψ either way.
    let d_flat = (psi / b_env).min(s_i.max(s_j));
    let b_sleeve = psi / d_flat;
    let delta = d_flat * taper;
    let off = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    let dist = norm(off);
    if !(delta > 0.0) || dist < r_in || dist >= r_in + delta || dist < 1e-6 {
        return None;
    }
    let tsum = add3(t_i, t_j, [0.0; 3]);
    let tn = norm(tsum);
    if tn < 1e-9 {
        return None;
    }
    let t_hat = scale(tsum, 1.0 / tn);
    let mut n_hat = sleeve_normal(off, dist, seg, tt, r_i - r_j);
    let nt = dot(n_hat, t_hat);
    n_hat = [n_hat[0] - nt * t_hat[0], n_hat[1] - nt * t_hat[1], n_hat[2] - nt * t_hat[2]];
    let nn = norm(n_hat);
    if nn < 1e-9 {
        return None;
    }
    n_hat = scale(n_hat, 1.0 / nn);
    Some(scale(cross(t_hat, n_hat), ropes[i].params.handedness * b_sleeve))
}

/// Connected components (size-ordered by first member) of n nodes over the
/// undirected edges `e`.
fn components(n: usize, e: &[(usize, usize)]) -> Vec<Vec<usize>> {
    let mut parent: Vec<usize> = (0..n).collect();
    fn find(p: &mut [usize], mut x: usize) -> usize {
        while p[x] != x {
            p[x] = p[p[x]];
            x = p[x];
        }
        x
    }
    for &(a, b) in e {
        let (ra, rb) = (find(&mut parent, a), find(&mut parent, b));
        if ra != rb {
            parent[ra.max(rb)] = ra.min(rb);
        }
    }
    let mut out: Vec<Vec<usize>> = Vec::new();
    let mut seen: Vec<Option<usize>> = vec![None; n];
    let touched: Vec<bool> = (0..n).map(|k| e.iter().any(|&(a, b)| a == k || b == k)).collect();
    for k in 0..n {
        if !touched[k] {
            continue;
        }
        let r = find(&mut parent, k);
        match seen[r] {
            Some(ix) => out[ix].push(k),
            None => {
                seen[r] = Some(out.len());
                out.push(vec![k]);
            }
        }
    }
    out
}

/// §19.3.3 the members of the body whose REAR-MOST member is `tail`, at train
/// time t: every rope linked to it through reconnected merged interfaces,
/// ordered FRONT first (largest apex distance). Empty when `tail` carries no
/// body sleeve at t.
pub fn body_members(ropes: &[RopeEntry], dyns: &[RopeDyn], tail: usize, t_s: f64) -> Vec<usize> {
    let Some(dt) = dyns.get(tail) else { return Vec::new() };
    if dt.body.n == 0 || dt.body.at(t_s).0 == 0.0 {
        return Vec::new();
    }
    let edges: Vec<(usize, usize)> = (0..dyns.len())
        .filter(|&j| dyns[j].merged && dyns[j].lead >= 0 && dyns[j].link.at(t_s).0 > 0.0)
        .map(|j| (dyns[j].lead as usize, j))
        .collect();
    let mut m = components(dyns.len(), &edges).into_iter().find(|c| c.contains(&tail)).unwrap_or_default();
    if m.len() < 2 || m.iter().any(|&k| t_s <= ropes[k].t_launch_s) {
        return Vec::new();
    }
    let d_of = |k: usize| dyns[k].dbm.apex_km(t_s - ropes[k].t_launch_s);
    m.sort_by(|&a, &b| d_of(b).total_cmp(&d_of(a)));
    m
}

/// §19.3.3 the ONE sleeve of a body of three or more merged ropes at p: the
/// pair sleeve generalised to a CHAIN — the members' free cross-sections
/// (all in the FRONT member's frame, as the pair takes the leader's) joined
/// front to rear by tapered capsules; the hull is their union and the
/// sleeve δ = |ψ_net|/B_env wraps it, circulating in the front member's
/// poloidal sense × sign(ψ_net). Flux per unit length across it = |ψ_net|·taper.
pub fn body_envelope_field(ropes: &[RopeEntry], dyns: &[RopeDyn], tail: usize, t_s: f64, p: V3) -> Option<V3> {
    let mem = body_members(ropes, dyns, tail, t_s);
    if mem.len() < 2 {
        return None;
    }
    let (psi, b_env) = dyns[tail].body.at(t_s);
    if !(psi != 0.0 && b_env > 0.0) {
        return None;
    }
    let root = mem[0];
    let frame = &dyns[root].frame;
    let mut circ = Vec::with_capacity(mem.len());
    let mut s_max = 0.0f64;
    for &k in &mem {
        let d = dyns[k].dbm.apex_km(t_s - ropes[k].t_launch_s);
        let s = sigma_apex_km(ropes[k].params.sigma_1au_au * AU_KM, d, ropes[k].params.n_sigma);
        s_max = s_max.max(s);
        circ.push(body_circle(frame, d, s, p)?);
    }
    let d_flat = (psi.abs() / b_env).min(s_max);
    let b_sleeve = psi.abs() / d_flat;
    // Nearest capsule (front → rear segments); inside any ⇒ inside the hull.
    let mut best: Option<(f64, f64, V3, V3, f64, V3)> = None; // (gap, delta, off, t_hat_sum, dist, sleeve normal)
    for w in circ.windows(2) {
        let ((n_a, r_a, t_a, tap_a), (n_b, r_b, t_b, tap_b)) = (w[0], w[1]);
        let seg = [n_a[0] - n_b[0], n_a[1] - n_b[1], n_a[2] - n_b[2]];
        let l2 = dot(seg, seg);
        let pb = [p[0] - n_b[0], p[1] - n_b[1], p[2] - n_b[2]];
        let tt = if l2 > 1e-12 { (dot(pb, seg) / l2).clamp(0.0, 1.0) } else { 0.5 };
        let q = add3(n_b, scale(seg, tt), [0.0; 3]);
        let r_in = r_b + tt * (r_a - r_b);
        let taper = tap_b + tt * (tap_a - tap_b);
        let off = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
        let dist = norm(off);
        if dist < r_in {
            return None;
        }
        let gap = dist - r_in;
        if best.map_or(true, |b| gap < b.0) && dist > 1e-6 {
            let nrm_s = sleeve_normal(off, dist, seg, tt, r_a - r_b);
            best = Some((gap, d_flat * taper, off, add3(t_a, t_b, [0.0; 3]), dist, nrm_s));
        }
    }
    let (gap, delta, _off, tsum, dist, n_s) = best?;
    if !(delta > 0.0) || gap >= delta || dist < 1e-6 {
        return None;
    }
    let tn = norm(tsum);
    if tn < 1e-9 {
        return None;
    }
    let t_hat = scale(tsum, 1.0 / tn);
    let mut n_hat = n_s;
    let nt = dot(n_hat, t_hat);
    n_hat = [n_hat[0] - nt * t_hat[0], n_hat[1] - nt * t_hat[1], n_hat[2] - nt * t_hat[2]];
    let nn = norm(n_hat);
    if nn < 1e-9 {
        return None;
    }
    n_hat = scale(n_hat, 1.0 / nn);
    Some(scale(cross(t_hat, n_hat), psi.signum() * ropes[root].params.handedness * b_sleeve))
}

/// §16-aware train field: superposition with wake kinematics + dynamic rear
/// compression, evaluated in each rope's EFFECTIVE (§21-deflected) frame.
/// With interaction disabled this is exactly `field_at_set`.
pub fn field_at_train(
    ropes: &[RopeEntry],
    dyns: &[RopeDyn],
    cfg: &TrainCfg,
    t_s: f64,
    p: V3,
) -> (V3, u32) {
    let (b, count, _) = field_at_train_env(ropes, dyns, cfg, t_s, p);
    (b, count)
}

/// `field_at_train` that also says whether the point is in a §19.3.2 shared
/// envelope. The envelope is not a rope: it adds field where NO rope is
/// (the ropes win) and does not add to the containment count.
pub fn field_at_train_env(
    ropes: &[RopeEntry],
    dyns: &[RopeDyn],
    cfg: &TrainCfg,
    t_s: f64,
    p: V3,
) -> (V3, u32, bool) {
    let mut b = [0.0, 0.0, 0.0];
    let mut count = 0u32;
    for (k, r) in ropes.iter().enumerate() {
        let dt = t_s - r.t_launch_s;
        if dt <= 0.0 {
            continue; // not launched yet — DBM is undefined for dt < 0
        }
        let rc = rear_c_at(ropes, dyns, cfg, k, t_s);
        let (ef, er) = dyns[k].ero.at(t_s);
        let (pf, pr) = dyns[k].press.at(t_s);
        let fs = field_at_eroded(&r.params, &dyns[k].frame, dt, p, &dyns[k].dbm, rc, ef, er, pf, pr);
        if fs.inside {
            count += 1;
            b[0] += fs.b[0];
            b[1] += fs.b[1];
            b[2] += fs.b[2];
        }
    }
    let mut env = false;
    if cfg.merge_envelope && count == 0 {
        for k in 0..ropes.len() {
            if let Some(be) = envelope_field(ropes, dyns, k, t_s, p) {
                env = true;
                b[0] += be[0];
                b[1] += be[1];
                b[2] += be[2];
            }
            if cfg.merge_body {
                if let Some(be) = body_envelope_field(ropes, dyns, k, t_s, p) {
                    env = true;
                    b[0] += be[0];
                    b[1] += be[1];
                    b[2] += be[2];
                }
            }
        }
    }
    (b, count, env)
}

/// §16-aware sheath containment count over the train.
pub fn sheath_count_at_train(
    ropes: &[RopeEntry],
    dyns: &[RopeDyn],
    cfg: &TrainCfg,
    t_s: f64,
    p: V3,
) -> u32 {
    ropes
        .iter()
        .enumerate()
        .filter(|(k, r)| {
            let dt = t_s - r.t_launch_s;
            dt > 0.0
                && sheath_at_dyn(
                    &r.params,
                    &dyns[*k].frame,
                    dt,
                    p,
                    &dyns[*k].dbm,
                    upstream_kms(ropes, dyns, *k, t_s),
                    rear_c_at(ropes, dyns, cfg, *k, t_s),
                )
        })
        .count() as u32
}

/// Evaluate a rope TRAIN at heliocentric point `p` [km], `t_s` seconds after
/// the reference epoch: field SUPERPOSITION over all launched ropes, plus
/// the containment count. count ≥ 2 marks exactly where the v1
/// no-interaction assumption breaks (spec §10) — report it, never hide it.
pub fn field_at_set(ropes: &[RopeEntry], t_s: f64, p: V3) -> (V3, u32) {
    let mut b = [0.0, 0.0, 0.0];
    let mut count = 0u32;
    for r in ropes {
        let dt = t_s - r.t_launch_s;
        if dt <= 0.0 {
            continue; // not launched yet — DBM is undefined for dt < 0
        }
        let fs = field_at(&r.params, &r.frame, dt, p);
        if fs.inside {
            count += 1;
            b[0] += fs.b[0];
            b[1] += fs.b[1];
            b[2] += fs.b[2];
        }
    }
    (b, count)
}

/// Observer heliocentric position from (r [AU], lon, lat [deg]).
pub fn observer_pos(r_au: f64, lon_deg: f64, lat_deg: f64) -> V3 {
    let (phi, theta) = (lon_deg.to_radians(), lat_deg.to_radians());
    scale(
        [
            theta.cos() * phi.cos(),
            theta.cos() * phi.sin(),
            theta.sin(),
        ],
        r_au * AU_KM,
    )
}

/// Synthesize the virtual-spacecraft series (spec §6, §10, §14, §16): n GSE
/// samples starting `t0_s` after the reference epoch at `dt_s` spacing,
/// over a rope TRAIN under the given interaction config. Writes
/// (bx, by, bz, count_code) per step into `out` (len ≥ 4·n), where
/// `count_code = rope_count + 100·sheath_count` — decode with % 100 (rope
/// containment) and / 100 (sheath containment).
/// The DETERMINISTIC series carries no sheath field (its Bz is zero-mean
/// stochastic and lives in the ensemble, spec §14) — only the flags.
/// Returns the number of steps with rope containment ≥ 1. A single
/// sheathless rope reproduces the v1 behavior exactly (code is 0/1).
pub fn synth_series(
    ropes: &[RopeEntry],
    cfg: &TrainCfg,
    t0_s: f64,
    dt_s: f64,
    n: usize,
    obs: V3,
    out: &mut [f32],
) -> usize {
    let mut dyns: Vec<RopeDyn> = Vec::with_capacity(ropes.len());
    train_dyn(ropes, cfg, &mut dyns);
    let mut hits = 0;
    for i in 0..n {
        let t = t0_s + dt_s * i as f64;
        let (b, count) = field_at_train(ropes, &dyns, cfg, t, obs);
        let sheath = sheath_count_at_train(ropes, &dyns, cfg, t, obs);
        let g = to_gse(b);
        out[4 * i] = g[0] as f32;
        out[4 * i + 1] = g[1] as f32;
        out[4 * i + 2] = g[2] as f32;
        out[4 * i + 3] = (count + 100 * sheath) as f32;
        if count > 0 {
            hits += 1;
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    fn earth() -> V3 {
        observer_pos(1.0, 0.0, 0.0)
    }

    /// Time at which the apex reaches the observer distance (bisection).
    fn arrival_time_s(p: &RopeParams, r_km: f64) -> f64 {
        let dbm = p.dbm();
        let (mut lo, mut hi) = (0.0, 10.0 * 86_400.0);
        for _ in 0..200 {
            let mid = 0.5 * (lo + hi);
            if dbm.apex_km(mid) < r_km {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    }

    #[test]
    fn frame_is_orthonormal_and_matches_conventions() {
        for (lon, lat, tilt) in [(0.0, 0.0, 0.0), (-12.0, 8.0, 55.0), (30.0, -20.0, -90.0)] {
            let f = Frame::new(lon, lat, tilt);
            assert!(dot(f.e_dir, f.e_p).abs() < 1e-12);
            assert!(dot(f.e_dir, f.n_hat).abs() < 1e-12);
            assert!((norm(f.e_p) - 1.0).abs() < 1e-12);
        }
        // Spec §3 conventions at Earth-directed launch:
        let f0 = Frame::new(0.0, 0.0, 0.0);
        assert!((f0.e_p[1] - 1.0).abs() < 1e-12, "tilt 0 → ê_p = ê_E");
        let f90 = Frame::new(0.0, 0.0, 90.0);
        assert!((f90.e_p[2] - 1.0).abs() < 1e-12, "tilt 90 → ê_p = ê_N");
    }

    #[test]
    fn apex_geometry() {
        // The rope apex must carry field exactly at distance d along ê_dir.
        let p = RopeParams::default();
        let f = Frame::new(0.0, 0.0, 0.0);
        let t = 40.0 * 3600.0;
        let d = p.dbm().apex_km(t);
        // Just inside the apex (the boundary itself is exclusive).
        let probe = [d * 0.999, 0.0, 0.0];
        assert!(field_at(&p, &f, t, probe).inside, "apex interior should be inside");
        // Well beyond the apex: outside.
        let probe_out = [d * 1.3, 0.0, 0.0];
        assert!(!field_at(&p, &f, t, probe_out).inside);
    }

    #[test]
    fn tilt_maps_axial_field_into_the_expected_gse_component() {
        // Head-on apex crossing. tilt 90° → apex tangent = −ê_N → axial field
        // gives NEGATIVE Bz_GSE (spec §3). tilt 0° → tangent −ê_E → +By_GSE.
        let mut p = RopeParams { tilt_deg: 90.0, ..Default::default() };
        let t = arrival_time_s(&p, AU_KM) + 3600.0;
        let f90 = Frame::new(0.0, 0.0, 90.0);
        let fs = field_at(&p, &f90, t, earth());
        assert!(fs.inside, "head-on rope must engulf Earth just after arrival");
        let g = to_gse(fs.b);
        assert!(g[2] < 0.0, "tilt +90 axial → Bz south, got {:?}", g);
        assert!(g[2].abs() > g[1].abs(), "Bz should dominate By at 90° tilt");

        p.tilt_deg = 0.0;
        let f0 = Frame::new(0.0, 0.0, 0.0);
        let g0 = to_gse(field_at(&p, &f0, t, earth()).b);
        assert!(g0[1] > 0.0, "tilt 0 axial → +By, got {:?}", g0);
        assert!(g0[1].abs() > g0[2].abs());
    }

    #[test]
    fn handedness_flips_the_poloidal_rotation_only() {
        let base = RopeParams { tilt_deg: 90.0, ..Default::default() };
        let flip = RopeParams { handedness: -1.0, ..base };
        let fr = Frame::new(0.0, 0.0, 90.0);
        // Off-apex-center probe so the poloidal component is nonzero: sit
        // slightly north of Earth inside the rope.
        let t = arrival_time_s(&base, AU_KM) + 3600.0;
        let probe = [AU_KM * 0.98, 0.0, AU_KM * 0.02];
        let b1 = field_at(&base, &fr, t, probe);
        let b2 = field_at(&flip, &fr, t, probe);
        assert!(b1.inside && b2.inside);
        // Axial parts equal; poloidal parts opposite → sum = 2×axial.
        let sum = [b1.b[0] + b2.b[0], b1.b[1] + b2.b[1], b1.b[2] + b2.b[2]];
        let t_hat_dir = scale(sum, 0.5);
        // The averaged field must be (numerically) the pure axial part: check
        // it is parallel to the difference-free direction by re-evaluating the
        // magnitudes: |b1| == |b2| under a pure poloidal sign flip.
        assert!((norm(b1.b) - norm(b2.b)).abs() < 1e-9);
        assert!(norm(t_hat_dir) > 0.0);
    }

    #[test]
    fn gold_hoyle_profile_shape() {
        // On-axis field = pure axial with magnitude B_axis(d); poloidal/axial
        // ratio = T·s off axis (uniform twist).
        let p = RopeParams { tilt_deg: 90.0, ..Default::default() };
        let f = Frame::new(0.0, 0.0, 90.0);
        let t = arrival_time_s(&p, AU_KM);
        let d = p.dbm().apex_km(t);
        let apex_axis_probe = [d - 1.0, 0.0, 0.0]; // 1 km inside the apex axis
        let fs = field_at(&p, &f, t, apex_axis_probe);
        assert!(fs.inside);
        let expected = b_axis_nt(p.b_1au_nt, d, p.n_b);
        assert!(
            (norm(fs.b) - expected).abs() / expected < 1e-3,
            "axis |B| {} vs B_axis {}",
            norm(fs.b),
            expected
        );
    }

    #[test]
    fn lundquist_vanishing_axial_at_boundary() {
        let p = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let f = Frame::new(0.0, 0.0, 90.0);
        let t = arrival_time_s(&p, AU_KM);
        let d = p.dbm().apex_km(t);
        let sigma = sigma_apex_km(p.sigma_1au_au * AU_KM, d, p.n_sigma);
        // Probe just inside the boundary at the apex, offset radially inward
        // along x from the apex axis point (d,0,0):
        let probe = [d - 0.999 * sigma, 0.0, 0.0];
        let fs = field_at(&p, &f, t, probe);
        assert!(fs.inside);
        // Near the J0 zero, the axial component ~0 → field ≈ purely poloidal.
        let axial = dot(fs.b, [0.0, 0.0, -1.0]); // apex tangent at tilt 90 = −ê_N
        assert!(axial.abs() < 0.05 * norm(fs.b), "axial {} of |B| {}", axial, norm(fs.b));
    }

    #[test]
    fn synth_series_head_on_has_rope_class_duration() {
        // St-Patrick-class rope: ~1 AU crossing at ~600 km/s with σ₁AU=0.115
        // AU should dwell 10–30 h — the Lepping statistical envelope.
        let p = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let n = 400;
        let dt = 1800.0;
        let mut out = vec![0.0f32; 4 * n];
        let hits = synth_series(&[RopeEntry::new(p, 0.0)], &TrainCfg::default(), 0.0, dt, n, earth(), &mut out);
        let dwell_h = hits as f64 * dt / 3600.0;
        assert!(
            (10.0..=30.0).contains(&dwell_h),
            "rope dwell {} h outside the statistical envelope",
            dwell_h
        );
        // Bz must go south hard for this configuration (tilt +90, H +1).
        let min_bz = (0..n).map(|i| out[4 * i + 2]).fold(f32::INFINITY, f32::min);
        assert!(min_bz < -5.0, "min Bz {}", min_bz);
    }

    #[test]
    fn far_flank_miss_produces_no_signal() {
        // 90° away in longitude: the rope never reaches the observer.
        let p = RopeParams { lon_deg: 90.0, ..Default::default() };
        let n = 400;
        let mut out = vec![0.0f32; 4 * n];
        let hits = synth_series(&[RopeEntry::new(p, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut out);
        assert_eq!(hits, 0);
    }

    #[test]
    fn train_sequential_ropes_arrive_in_launch_order() {
        // Two identical head-on ropes launched 30 h apart → two disjoint
        // crossing intervals in launch order, no overlap (they never share
        // the observer because the expansion keeps pace with separation).
        let p = RopeParams { v0_kms: 1400.0, tilt_deg: 90.0, sigma_1au_au: 0.06, ..Default::default() };
        let train = [RopeEntry::new(p, 0.0), RopeEntry::new(p, 30.0 * 3600.0)];
        let n = 600;
        let dt = 1800.0;
        let mut out = vec![0.0f32; 4 * n];
        synth_series(&train, &TrainCfg::default(), 0.0, dt, n, earth(), &mut out);
        let counts: Vec<u32> = (0..n).map(|i| out[4 * i + 3] as u32).collect();
        let first_a = counts.iter().position(|&c| c > 0).expect("rope 1 must arrive");
        let last = counts.iter().rposition(|&c| c > 0).unwrap();
        // Second crossing exists and there is a clean gap between them.
        let gap = (first_a..last).any(|i| counts[i] == 0);
        assert!(gap, "two 30 h-spaced ropes must produce disjoint crossings");
        // Arrival separation ≈ launch separation (same kinematics): 30 h ± 4 h.
        let mut edges = vec![];
        for i in 1..n {
            if counts[i] > 0 && counts[i - 1] == 0 {
                edges.push(i as f64 * dt / 3600.0);
            }
        }
        assert_eq!(edges.len(), 2, "exactly two onsets, got {:?}", edges);
        assert!((edges[1] - edges[0] - 30.0).abs() < 4.0, "onsets {:?}", edges);
    }

    #[test]
    fn train_superposition_sums_fields_and_counts_overlap() {
        // Two ropes launched close together: where both contain the point,
        // the field is the vector SUM and the count is 2 — the honest
        // no-interaction diagnostic (spec §10).
        let p = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let a = RopeEntry::new(p, 0.0);
        let b = RopeEntry::new(p, 4.0 * 3600.0);
        let t = 55.0 * 3600.0;
        // Find an overlap point near the trailing edge of rope 1.
        let mut probe = None;
        for k in 0..200 {
            let x = (0.5 + 0.5 * k as f64 / 200.0) * AU_KM;
            let pt = [x, 0.0, 0.0];
            let ia = field_at(&a.params, &a.frame, t, pt).inside;
            let ib = field_at(&b.params, &b.frame, t - b.t_launch_s, pt).inside;
            if ia && ib {
                probe = Some(pt);
                break;
            }
        }
        let pt = probe.expect("4 h-spaced identical ropes must overlap somewhere");
        let fa = field_at(&a.params, &a.frame, t, pt).b;
        let fb = field_at(&b.params, &b.frame, t - b.t_launch_s, pt).b;
        let (sum, count) = field_at_set(&[a, b], t, pt);
        assert_eq!(count, 2);
        for i in 0..3 {
            assert!((sum[i] - (fa[i] + fb[i])).abs() < 1e-9);
        }
    }

    #[test]
    fn sheath_flags_precede_the_rope_and_need_a_shock() {
        // Fast rope with sheath: the deterministic series must flag a sheath
        // interval (count code ≥ 100) BEFORE first rope containment, carry
        // zero deterministic Bz there, and a sub-magnetosonic rope must
        // produce no sheath at all.
        let fast = RopeParams {
            v0_kms: 1100.0,
            tilt_deg: 90.0,
            sheath_delta_nt: 3.0,
            ..Default::default()
        };
        let n = 400;
        let mut out = vec![0.0f32; 4 * n];
        synth_series(&[RopeEntry::new(fast, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut out);
        let codes: Vec<u32> = (0..n).map(|i| out[4 * i + 3] as u32).collect();
        let first_rope = codes.iter().position(|c| c % 100 > 0).expect("rope must arrive");
        let first_sheath = codes.iter().position(|c| c / 100 > 0).expect("sheath must exist");
        assert!(
            first_sheath < first_rope,
            "shock/sheath at step {} must precede rope at {}",
            first_sheath,
            first_rope
        );
        for i in first_sheath..first_rope {
            if codes[i] / 100 > 0 && codes[i] % 100 == 0 {
                assert_eq!(out[4 * i + 2], 0.0, "deterministic sheath Bz must be 0");
            }
        }
        // Slow rope (v0 = w + 50 < w + V_MS): no shock, no sheath, ever.
        let slow = RopeParams {
            v0_kms: 450.0,
            sheath_delta_nt: 3.0,
            ..Default::default()
        };
        let mut out2 = vec![0.0f32; 4 * n];
        synth_series(&[RopeEntry::new(slow, 0.0)], &TrainCfg::default(), 0.0, 3600.0, n, earth(), &mut out2);
        assert!(
            (0..n).all(|i| (out2[4 * i + 3] as u32) / 100 == 0),
            "sub-magnetosonic rope must have no sheath"
        );
    }

    #[test]
    fn front_compression_thins_the_front_and_boosts_its_field() {
        // At the apex, the FRONT boundary sits at d + σ(1−c) while the back
        // stays at d − σ; a point inside the compressed front carries a
        // flux-conservation-boosted field vs the same c = 0 rope.
        let base = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let comp = RopeParams { front_c: 0.4, ..base };
        let fr = Frame::new(0.0, 0.0, 90.0);
        let t = arrival_time_s(&base, AU_KM);
        let d = base.dbm().apex_km(t);
        let sigma = sigma_apex_km(base.sigma_1au_au * AU_KM, d, base.n_sigma);
        // s = 0.8σ on the FRONT: inside for c = 0, OUTSIDE for c = 0.4
        // (σ_eff = 0.6σ at the nose).
        let front_probe = [d + 0.8 * sigma, 0.0, 0.0];
        assert!(field_at(&base, &fr, t, front_probe).inside);
        assert!(!field_at(&comp, &fr, t, front_probe).inside);
        // The BACK boundary is untouched (θ = π → f = 1).
        let back_probe = [d - 0.9 * sigma, 0.0, 0.0];
        assert!(field_at(&base, &fr, t, back_probe).inside);
        assert!(field_at(&comp, &fr, t, back_probe).inside);
        // Inside the compressed front (s = 0.3σ < 0.6σ): |B| boosted.
        let mid_front = [d + 0.3 * sigma, 0.0, 0.0];
        let b0 = field_at(&base, &fr, t, mid_front);
        let bc = field_at(&comp, &fr, t, mid_front);
        assert!(b0.inside && bc.inside);
        let mag = |b: V3| dot(b, b).sqrt();
        assert!(
            mag(bc.b) > 1.2 * mag(b0.b),
            "front field must be compressed-boosted: {} vs {}",
            mag(bc.b),
            mag(b0.b)
        );
    }

    #[test]
    fn front_compression_moves_the_bz_minimum_toward_onset() {
        // THE v1.2 claim (spec §15): the crossing's Bz extremum shifts toward
        // the leading edge — measured as the min-index fraction of the dwell.
        let base = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let comp = RopeParams { front_c: 0.45, ..base };
        let n = 800;
        let dt = 900.0;
        let frac_of_dwell_at_min = |p: RopeParams| {
            let mut out = vec![0.0f32; 4 * n];
            synth_series(&[RopeEntry::new(p, 0.0)], &TrainCfg::default(), 0.0, dt, n, earth(), &mut out);
            let codes: Vec<u32> = (0..n).map(|i| out[4 * i + 3] as u32 % 100).collect();
            let first = codes.iter().position(|&c| c > 0).unwrap();
            let last = codes.iter().rposition(|&c| c > 0).unwrap();
            let mut i_min = first;
            for i in first..=last {
                if out[4 * i + 2] < out[4 * i_min + 2] {
                    i_min = i;
                }
            }
            (i_min - first) as f64 / (last - first).max(1) as f64
        };
        let f0 = frac_of_dwell_at_min(base);
        let fc = frac_of_dwell_at_min(comp);
        assert!(
            fc < f0 - 0.1,
            "min must move toward the leading edge: {:.2} vs {:.2} of dwell",
            fc,
            f0
        );
        assert!(fc < 0.35, "compressed rope min must sit in the front third: {:.2}", fc);
    }

    #[test]
    fn front_compression_zero_is_bit_identical() {
        let a = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let b = RopeParams { front_c: 0.0, ..a };
        let n = 300;
        let (mut oa, mut ob) = (vec![0.0f32; 4 * n], vec![0.0f32; 4 * n]);
        synth_series(&[RopeEntry::new(a, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut oa);
        synth_series(&[RopeEntry::new(b, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut ob);
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&oa), bits(&ob));
    }

    #[test]
    fn unlaunched_rope_is_silent() {
        // Before its launch offset a rope contributes nothing (DBM is
        // undefined for negative time — the guard must skip, not extrapolate).
        let p = RopeParams { tilt_deg: 90.0, ..Default::default() };
        let train = [RopeEntry::new(p, 48.0 * 3600.0)];
        let (b, count) = field_at_set(&train, 24.0 * 3600.0, earth());
        assert_eq!(count, 0);
        assert_eq!(b, [0.0, 0.0, 0.0]);
    }

    // ── CME–CME interaction (spec §16) ───────────────────────────────────────

    fn icfg() -> TrainCfg {
        TrainCfg { enabled: true, ..TrainCfg::default() }
    }

    /// Arrival time of an effective (segmented) Dbm at radius r (bisection).
    fn dbm_arrival_s(dbm: &SegDbm, r_km: f64) -> f64 {
        let (mut lo, mut hi) = (0.0, 20.0 * 86_400.0);
        for _ in 0..200 {
            let mid = 0.5 * (lo + hi);
            if dbm.apex_km(mid) < r_km {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    }

    #[test]
    fn interaction_disabled_train_matches_the_v1_superposition_bitwise() {
        // synth_series with the default (disabled) cfg must reproduce the
        // §10 field_at_set / sheath_count_at_set path bit-for-bit.
        let a = RopeParams {
            v0_kms: 1000.0,
            tilt_deg: 90.0,
            sheath_delta_nt: 2.0,
            ..Default::default()
        };
        let b = RopeParams { v0_kms: 1400.0, tilt_deg: 45.0, ..a };
        let train = [RopeEntry::new(a, 0.0), RopeEntry::new(b, 20.0 * 3600.0)];
        let n = 500;
        let dt = 1800.0;
        let mut out = vec![0.0f32; 4 * n];
        synth_series(&train, &TrainCfg::default(), 0.0, dt, n, earth(), &mut out);
        for i in 0..n {
            let t = dt * i as f64;
            let (bv, count) = field_at_set(&train, t, earth());
            let sheath = sheath_count_at_set(&train, t, earth());
            let g = to_gse(bv);
            assert_eq!(out[4 * i].to_bits(), (g[0] as f32).to_bits(), "step {}", i);
            assert_eq!(out[4 * i + 2].to_bits(), (g[2] as f32).to_bits(), "step {}", i);
            assert_eq!(out[4 * i + 3] as u32, count + 100 * sheath, "step {}", i);
        }
    }

    #[test]
    fn single_rope_with_interaction_enabled_is_bit_identical() {
        // No partner → no wake, no rear compression: cfg on must change
        // nothing for a lone rope.
        let p = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, sheath_delta_nt: 3.0, ..Default::default() };
        let n = 400;
        let (mut oa, mut ob) = (vec![0.0f32; 4 * n], vec![0.0f32; 4 * n]);
        synth_series(&[RopeEntry::new(p, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut oa);
        synth_series(&[RopeEntry::new(p, 0.0)], &icfg(), 0.0, 1800.0, n, earth(), &mut ob);
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&oa), bits(&ob));
    }

    // ── v1.6 (spec §19–§21): momentum exchange, evolving wake, deflection ────

    /// Slow leader / fast aligned follower — the canonical §19 collision.
    fn collision_train() -> [RopeEntry; 2] {
        let lead = RopeParams {
            v0_kms: 600.0, sigma_1au_au: 0.09, tilt_deg: 90.0, ..Default::default()
        };
        let foll = RopeParams {
            v0_kms: 1500.0, sigma_1au_au: 0.11, tilt_deg: 90.0, ..Default::default()
        };
        [RopeEntry::new(lead, 0.0), RopeEntry::new(foll, 12.0 * 3600.0)]
    }

    #[test]
    fn v16_knobs_off_are_bitwise_identical_to_v15() {
        // momentum_enabled=false must ignore ε; wake_refresh 0 and defl 0
        // are the legacy path — bit-for-bit.
        let train = collision_train();
        let n = 500;
        let base = {
            let mut o = vec![0.0f32; 4 * n];
            synth_series(&train, &icfg(), 0.0, 1800.0, n, earth(), &mut o);
            o
        };
        let cfg = TrainCfg {
            restitution: 0.7, // ignored while momentum_enabled=false
            momentum_enabled: false,
            wake_refresh_h: 0.0,
            defl_pair: 0.0,
            defl_ew_deg: 0.0,
            ..icfg()
        };
        let mut o = vec![0.0f32; 4 * n];
        synth_series(&train, &cfg, 0.0, 1800.0, n, earth(), &mut o);
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&base), bits(&o));
    }

    #[test]
    fn contact_impulse_conserves_momentum_and_respects_restitution() {
        let train = collision_train();
        let m_i = train[0].params.sigma_1au_au.powi(2);
        let m_j = train[1].params.sigma_1au_au.powi(2);

        // Pre-contact speeds from the momentum-OFF dynamics at the SAME tc.
        let mut off = Vec::new();
        train_dyn(&train, &icfg(), &mut off);

        for eps in [0.0, 0.5, 1.0] {
            let cfg = TrainCfg { momentum_enabled: true, restitution: eps, ..icfg() };
            let mut dyns = Vec::new();
            train_dyn(&train, &cfg, &mut dyns);
            let tc = dyns[1].contact_s;
            assert!(tc.is_finite(), "fast follower must contact its leader");
            // The contact sits ON the gap root of the pre-impulse chains.
            let gap = |t: f64| {
                let d_i = off[0].dbm.apex_km(t);
                let d_j = off[1].dbm.apex_km(t - train[1].t_launch_s);
                (d_i - sigma_hat_km(&train[0], d_i)) - (d_j + sigma_hat_km(&train[1], d_j))
            };
            assert!(gap(tc).abs() < 1.0, "gap at contact = {} km (ε {})", gap(tc), eps);
            let v_i0 = off[0].dbm.speed_kms(tc);
            let v_j0 = off[1].dbm.speed_kms(tc - train[1].t_launch_s);
            let v_i1 = dyns[0].dbm.speed_kms(tc + 1.0);
            let v_j1 = dyns[1].dbm.speed_kms(tc + 1.0 - train[1].t_launch_s);
            assert!(
                ((m_i * v_i0 + m_j * v_j0) - (m_i * v_i1 + m_j * v_j1)).abs() < 0.5,
                "momentum must be conserved (ε {}): {} vs {}",
                eps, m_i * v_i0 + m_j * v_j0, m_i * v_i1 + m_j * v_j1
            );
            let u0 = v_j0 - v_i0;
            let u1 = v_j1 - v_i1;
            assert!(
                (u1 + eps * u0).abs() < 1.0,
                "restitution: post-closing {} must be −ε·{} (ε {})",
                u1, u0, eps
            );
        }

        // Trajectory consequence: the pushed leader arrives EARLIER, the
        // decelerated follower LATER, than without momentum exchange.
        let cfg = TrainCfg { momentum_enabled: true, restitution: 0.0, ..icfg() };
        let mut on = Vec::new();
        train_dyn(&train, &cfg, &mut on);
        let t_lead_on = dbm_arrival_s(&on[0].dbm, AU_KM);
        let t_lead_off = dbm_arrival_s(&off[0].dbm, AU_KM);
        assert!(
            t_lead_on < t_lead_off - 1800.0,
            "pushed leader must arrive earlier: {:.1} vs {:.1} h",
            t_lead_on / 3600.0, t_lead_off / 3600.0
        );
        let arr_j = |d: &RopeDyn| {
            let (mut lo, mut hi) = (0.0, 20.0 * 86_400.0);
            for _ in 0..200 {
                let mid = 0.5 * (lo + hi);
                if d.dbm.apex_km(mid) < AU_KM { lo = mid; } else { hi = mid; }
            }
            0.5 * (lo + hi)
        };
        assert!(
            arr_j(&on[1]) > arr_j(&off[1]) + 1800.0,
            "decelerated follower must arrive later"
        );
    }

    #[test]
    fn rear_compression_relaxes_after_the_contact() {
        let train = collision_train();
        let cfg = TrainCfg { momentum_enabled: true, restitution: 0.0, ..icfg() };
        let mut dyns = Vec::new();
        train_dyn(&train, &cfg, &mut dyns);
        let tc = dyns[1].contact_s;
        assert!(tc.is_finite());
        let before = rear_c_at(&train, &dyns, &cfg, 0, tc - 3600.0);
        let after = rear_c_at(&train, &dyns, &cfg, 0, tc + 4.0 * 3600.0);
        assert!(before > 0.05, "closing follower must squeeze pre-contact: {}", before);
        assert!(
            after < 0.02,
            "co-moving (ε=0) pair must relax the squeeze: {} → {}",
            before, after
        );
    }

    #[test]
    fn wake_refresh_decays_entrainment_and_overtake_restores_fresh_wind() {
        let train = collision_train();
        // Frozen legacy vs 6-h refreshes: the decelerating leader's wake
        // weakens over time, so the refreshed follower is entrained LESS
        // and reaches 1 AU later than the frozen-wake approximation said.
        let mut frozen = Vec::new();
        train_dyn(&train, &icfg(), &mut frozen);
        let cfg = TrainCfg { wake_refresh_h: 6.0, ..icfg() };
        let mut fresh = Vec::new();
        train_dyn(&train, &cfg, &mut fresh);
        assert!(fresh[1].dbm.n > 1, "refreshes must add segments");
        // Monotone non-increasing wake ambient across refresh segments.
        for k in 1..fresh[1].dbm.n {
            let w_prev = fresh[1].dbm.segs[k - 1].1.w_kms;
            let w_k = fresh[1].dbm.segs[k].1.w_kms;
            // (until an overtake segment restores the raw ambient)
            if (w_k - train[1].params.w_kms).abs() < 1e-9 { break; }
            assert!(w_k <= w_prev + 1e-9, "wake must decay: seg {} {} → {}", k, w_prev, w_k);
        }
        let t_frozen = dbm_arrival_s(&frozen[1].dbm, AU_KM);
        let t_refresh = dbm_arrival_s(&fresh[1].dbm, AU_KM);
        assert!(
            t_refresh > t_frozen,
            "decaying wake must slow the follower vs the launch freeze: {:.1} vs {:.1} h",
            t_refresh / 3600.0, t_frozen / 3600.0
        );
        // A genuinely overtaking follower re-enters fresh wind: raw regime
        // at late age.
        let (w_late, g_late) = fresh[1].dbm.regime_at(WAKE_REFRESH_MAX_AGE_S * 2.0);
        if fresh[1].dbm.n > 2 && w_late == train[1].params.w_kms {
            assert_eq!(g_late, train[1].params.gamma_per_km, "overtake restores raw drag");
        }
        // wake_refresh 0 stays bitwise the frozen path.
        let n = 400;
        let (mut oa, mut ob) = (vec![0.0f32; 4 * n], vec![0.0f32; 4 * n]);
        synth_series(&train, &icfg(), 0.0, 1800.0, n, earth(), &mut oa);
        let zero = TrainCfg { wake_refresh_h: 0.0, ..icfg() };
        synth_series(&train, &zero, 0.0, 1800.0, n, earth(), &mut ob);
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&oa), bits(&ob));
    }

    #[test]
    fn deflection_rotates_the_follower_and_shifts_slow_ropes_east() {
        // Leader on the Sun–Earth line, follower 30° west: defl_pair 0.5
        // rotates the follower's EFFECTIVE direction 15° toward the leader
        // (cap 20° not hit); raw entries stay untouched.
        let lead = RopeParams { v0_kms: 900.0, ..Default::default() };
        let foll = RopeParams { lon_deg: 30.0, v0_kms: 1300.0, ..Default::default() };
        let train = [RopeEntry::new(lead, 0.0), RopeEntry::new(foll, 10.0 * 3600.0)];
        let cfg = TrainCfg { defl_pair: 0.5, ..icfg() };
        let mut dyns = Vec::new();
        train_dyn(&train, &cfg, &mut dyns);
        let lon_eff = dyns[1].frame.e_dir[1].atan2(dyns[1].frame.e_dir[0]).to_degrees();
        assert!(
            (lon_eff - 15.0).abs() < 0.5,
            "0.5 of 30° separation → ~15°, got {:.2}°",
            lon_eff
        );
        assert!(
            (train[1].frame.e_dir[1].atan2(train[1].frame.e_dir[0]).to_degrees() - 30.0).abs()
                < 1e-9,
            "raw entry frames must never move"
        );
        // Cap: a 60°-apart pair… would not partner (cos < 0.5); verify the
        // cap with a 35° separation and defl_pair 1.0 → 20° max rotation.
        let far = RopeParams { lon_deg: 35.0, v0_kms: 1300.0, ..Default::default() };
        let train2 = [RopeEntry::new(lead, 0.0), RopeEntry::new(far, 10.0 * 3600.0)];
        let cfg2 = TrainCfg { defl_pair: 1.0, ..icfg() };
        let mut d2 = Vec::new();
        train_dyn(&train2, &cfg2, &mut d2);
        let lon2 = d2[1].frame.e_dir[1].atan2(d2[1].frame.e_dir[0]).to_degrees();
        assert!((lon2 - 15.0).abs() < 0.5, "35° − 20° cap = 15°, got {:.2}°", lon2);

        // §21 east–west drift: slow rope (v0 < w) shifts EAST (negative).
        let slow = RopeParams { v0_kms: 300.0, w_kms: 400.0, ..Default::default() };
        let fast = RopeParams { lon_deg: 3.0, v0_kms: 1200.0, w_kms: 400.0, ..Default::default() };
        let t3 = [RopeEntry::new(slow, 0.0), RopeEntry::new(fast, 8.0 * 3600.0)];
        let cfg3 = TrainCfg { defl_ew_deg: 5.0, ..icfg() };
        let mut d3 = Vec::new();
        train_dyn(&t3, &cfg3, &mut d3);
        let lon_slow = d3[0].frame.e_dir[1].atan2(d3[0].frame.e_dir[0]).to_degrees();
        let lon_fast = d3[1].frame.e_dir[1].atan2(d3[1].frame.e_dir[0]).to_degrees();
        assert!((lon_slow - (-1.25)).abs() < 0.01, "slow → east: {:.3}°", lon_slow);
        assert!(lon_fast > 3.0, "fast → west of its raw lon: {:.3}°", lon_fast);

        // Both knobs 0 → effective frames ARE the raw frames (bitwise).
        let mut d0 = Vec::new();
        train_dyn(&train, &icfg(), &mut d0);
        assert_eq!(d0[1].frame.e_dir[0].to_bits(), train[1].frame.e_dir[0].to_bits());
        assert_eq!(d0[1].frame.e_dir[1].to_bits(), train[1].frame.e_dir[1].to_bits());
    }

    #[test]
    fn wake_kinematics_entrain_the_follower() {
        // Aligned follower: elevated frozen-at-launch ambient, reduced drag,
        // and an EARLIER 1 AU arrival than the fresh-wind DBM predicts.
        let lead = RopeParams { v0_kms: 1000.0, ..Default::default() };
        let foll = RopeParams { v0_kms: 1400.0, ..Default::default() };
        let train = [
            RopeEntry::new(lead, 0.0),
            RopeEntry::new(foll, 20.0 * 3600.0),
        ];
        let mut dyns = Vec::new();
        train_dyn(&train, &icfg(), &mut dyns);
        assert_eq!(dyns[0].lead, -1);
        assert_eq!(dyns[1].lead, 0);
        let w_expect = lead.dbm().speed_kms(20.0 * 3600.0);
        assert!(
            (dyns[1].dbm.w_kms() - w_expect).abs() < 1e-9 && w_expect > 600.0,
            "wake ambient {} must be the leader's launch-time speed {}",
            dyns[1].dbm.w_kms(),
            w_expect
        );
        assert!((dyns[1].dbm.gamma_per_km() - 0.5 * foll.gamma_per_km).abs() < 1e-20);
        assert!((dyns[0].dbm.w_kms() - lead.w_kms).abs() < 1e-12, "leader untouched");
        let t_wake = dbm_arrival_s(&dyns[1].dbm, AU_KM);
        let t_fresh = dbm_arrival_s(&SegDbm::single(foll.dbm()), AU_KM);
        assert!(
            t_wake < t_fresh - 3600.0,
            "wake must speed the follower up: {} vs {} h",
            t_wake / 3600.0,
            t_fresh / 3600.0
        );
    }

    #[test]
    fn misaligned_ropes_never_partner() {
        let lead = RopeParams { v0_kms: 1000.0, ..Default::default() };
        let flank = RopeParams { lon_deg: 90.0, v0_kms: 1400.0, ..Default::default() };
        let train = [
            RopeEntry::new(lead, 0.0),
            RopeEntry::new(flank, 20.0 * 3600.0),
        ];
        let mut dyns = Vec::new();
        train_dyn(&train, &icfg(), &mut dyns);
        assert_eq!(dyns[1].lead, -1, "90°-apart launches must not interact");
        assert!((dyns[1].dbm.w_kms() - flank.w_kms).abs() < 1e-12);
    }

    #[test]
    fn a_pile_up_moves_as_one_body() {
        // Three aligned ropes, each faster than the one ahead, momentum ON
        // with ε = 0. Rope 2 merges into rope 1, then rope 3 strikes the
        // merged pair: the impulse must move BOTH (one body), so no rope
        // ever flies through the one ahead of it. Before 2026-12-13 the
        // strike moved rope 2 alone and it passed rope 1.
        let base = RopeParams { tilt_deg: 90.0, sigma_1au_au: 0.10, ..Default::default() };
        let train = [
            RopeEntry::new(RopeParams { v0_kms: 600.0, ..base }, 0.0),
            RopeEntry::new(RopeParams { v0_kms: 1100.0, ..base }, 10.0 * 3600.0),
            RopeEntry::new(RopeParams { v0_kms: 1900.0, ..base }, 20.0 * 3600.0),
        ];
        let cfg = TrainCfg { momentum_enabled: true, restitution: 0.0, ..icfg() };
        let mut dyns = Vec::new();
        train_dyn(&train, &cfg, &mut dyns);
        assert!(dyns[1].merged && dyns[2].merged, "both followers merge");
        let (t1, t2) = (dyns[1].contact_s, dyns[2].contact_s);
        assert!(t1 < t2, "2 meets 1 before 3 meets the pair: {} {}", t1 / 3600.0, t2 / 3600.0);
        let speed = |k: usize, t: f64| dyns[k].dbm.speed_kms(t - train[k].t_launch_s);
        let apex = |k: usize, t: f64| dyns[k].dbm.apex_km(t - train[k].t_launch_s);
        // After the second strike all three co-move at one speed.
        let t = t2 + 3600.0;
        assert!((speed(0, t) - speed(1, t)).abs() < 1e-6 && (speed(1, t) - speed(2, t)).abs() < 1e-6,
            "one body: {} {} {}", speed(0, t), speed(1, t), speed(2, t));
        // Momentum is conserved through the strike (masses ∝ σ² equal here).
        let before = speed(0, t2 - 1.0) + speed(1, t2 - 1.0) + speed(2, t2 - 1.0);
        let after = speed(0, t2 + 1.0) + speed(1, t2 + 1.0) + speed(2, t2 + 1.0);
        assert!((before - after).abs() < 1.0, "momentum {} → {}", before, after);
        // Nobody passes the rope ahead, to 3 AU.
        for h in 0..400 {
            let t = 20.0 * 3600.0 + h as f64 * 1800.0;
            assert!(apex(1, t) < apex(0, t) && apex(2, t) < apex(1, t), "order kept at +{} h", t / 3600.0);
        }
        // With ε > 0 nothing merges: the body rule is inert.
        let cfg_e = TrainCfg { restitution: 0.5, ..cfg };
        let mut de = Vec::new();
        train_dyn(&train, &cfg_e, &mut de);
        assert!(!de[1].merged && !de[2].merged);
    }

    /// Two aligned ropes that merge (follower much faster), §19 ε = 0.
    fn merging_pair(lead: RopeParams, foll: RopeParams) -> [RopeEntry; 2] {
        [
            RopeEntry::new(RopeParams { v0_kms: 600.0, ..lead }, 0.0),
            RopeEntry::new(RopeParams { v0_kms: 1600.0, ..foll }, 12.0 * 3600.0),
        ]
    }
    fn rcfg(m: f64) -> TrainCfg {
        TrainCfg { momentum_enabled: true, restitution: 0.0, recon_m: m, ..icfg() }
    }

    #[test]
    fn reconnection_off_leaves_every_rope_uneroded_and_the_field_bitwise() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let mut off = Vec::new();
        train_dyn(&train, &rcfg(0.0), &mut off);
        assert!(off[1].merged);
        assert!(off.iter().all(|d| d.ero.n == 0 && d.shear_deg.is_nan()));
        // field_at_eroded with zero depths IS field_at_dyn, bit for bit.
        let t = off[1].contact_s + 6.0 * 3600.0;
        for k in 0..2 {
            let age = t - train[k].t_launch_s;
            let d = off[k].dbm.apex_km(age);
            let sig = sigma_apex_km(train[k].params.sigma_1au_au * AU_KM, d, train[k].params.n_sigma);
            for f in [-0.9, -0.5, 0.0, 0.3, 0.8] {
                let p = [d + f * sig, 0.13 * sig, -0.07 * sig];
                let a = field_at_dyn(&train[k].params, &off[k].frame, age, p, &off[k].dbm, 0.2);
                let b = field_at_eroded(&train[k].params, &off[k].frame, age, p, &off[k].dbm, 0.2, 0.0, 0.0, 0.0, 0.0);
                assert_eq!(a.inside, b.inside);
                for c in 0..3 {
                    assert_eq!(a.b[c].to_bits(), b.b[c].to_bits());
                }
            }
        }
        // Momentum off, or ε > 0: nothing is merged, so nothing reconnects.
        let mut d = Vec::new();
        train_dyn(&train, &TrainCfg { momentum_enabled: false, ..rcfg(0.1) }, &mut d);
        assert!(d.iter().all(|x| x.ero.n == 0));
        train_dyn(&train, &TrainCfg { restitution: 0.5, ..rcfg(0.1) }, &mut d);
        assert!(d.iter().all(|x| x.ero.n == 0));
    }

    #[test]
    fn the_shear_at_the_interface_decides_whether_merged_ropes_reconnect() {
        // Lundquist: at the boundary the field is PURELY poloidal. Two
        // ropes stacked on one apex line with the same axis and the same
        // handedness meet with OPPOSITE poloidal fields (parallel axial
        // currents — the coalescence geometry): shear 180°, they reconnect.
        // Opposite handedness: the poloidal fields are parallel — shear 0,
        // nothing reconnects. Turning the follower's axis over as well
        // brings the shear back to 180°.
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let run = |foll: RopeParams| {
            let train = merging_pair(base, foll);
            let mut d = Vec::new();
            train_dyn(&train, &rcfg(0.05), &mut d);
            assert!(d[1].merged);
            let t = d[1].contact_s + 5.0 * 86_400.0;
            (d[1].shear_deg, d[0].ero.at(t).1, d[1].ero.at(t).0)
        };
        let (sh_same, er_same, ef_same) = run(base);
        assert!(sh_same > 175.0, "same handedness, same axis: {}", sh_same);
        assert!(er_same > 0.02 && ef_same > 0.02, "it reconnects: {} {}", er_same, ef_same);
        let (sh_opp, er_opp, ef_opp) = run(RopeParams { handedness: -1.0, ..base });
        assert!(sh_opp < 5.0, "opposite handedness: {}", sh_opp);
        assert!(er_opp < 0.1 * er_same && ef_opp < 0.1 * ef_same, "barely: {} {}", er_opp, ef_opp);
        let (sh_flip, er_flip, _) = run(RopeParams { handedness: -1.0, tilt_deg: 270.0, ..base });
        assert!(sh_flip > 175.0, "flipped axis + opposite handedness: {}", sh_flip);
        assert!(er_flip > 0.02);
    }

    #[test]
    fn the_sheet_takes_the_same_flux_from_both_sides() {
        // E = M·v_A·B̄ consumes the same flux per unit length from each
        // side, so over one step depth·radius·b_rec is equal on both — the
        // WEAKER rope loses more depth. A 3× stronger follower makes the
        // asymmetry plain. Also: the rate is LINEAR in M.
        let lead = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let foll = RopeParams { b_1au_nt: 3.0 * lead.b_1au_nt, ..lead };
        let train = merging_pair(lead, foll);
        let mut d = Vec::new();
        train_dyn(&train, &rcfg(0.05), &mut d);
        let tc = d[1].contact_s;
        let ero = d[0].ero;
        let k = ((tc - ero.t0_s) / ERO_DT_S).floor() as usize + 1; // first step after contact
        let t = ero.t0_s + k as f64 * ERO_DT_S;
        let (bi, ri) = pole_field(&train[0], &d[0], 0.0, t, false, 0.0).unwrap();
        let (bj, rj) = pole_field(&train[1], &d[1], 0.0, t, true, 0.0).unwrap();
        let half = (0.5 * (dot(bi, bj) / (norm(bi) * norm(bj))).clamp(-1.0, 1.0).acos()).sin();
        let (de_i, de_j) = (d[0].ero.rear[k] as f64, d[1].ero.front[k] as f64);
        assert!(de_i > 0.0 && de_j > 0.0);
        let flux_i = de_i * ri * norm(bi) * half;
        let flux_j = de_j * rj * norm(bj) * half;
        assert!((flux_i / flux_j - 1.0).abs() < 1e-4, "equal flux: {} {}", flux_i, flux_j);
        assert!(de_i > 2.0 * de_j, "the weaker leader loses more depth: {} {}", de_i, de_j);
        let mut d2 = Vec::new();
        train_dyn(&train, &rcfg(0.10), &mut d2);
        let r = d2[0].ero.rear[k] as f64 / de_i;
        assert!((r - 2.0).abs() < 1e-4, "linear in M: {}", r);
    }

    #[test]
    fn a_peeled_rope_is_cut_at_its_new_boundary_with_no_boost() {
        let p = RopeParams { profile: Profile::Lundquist, ..Default::default() };
        let f = Frame::new(0.0, 0.0, 90.0);
        let dbm = SegDbm::single(p.dbm());
        let t = 2.0 * 86_400.0;
        let d = dbm.apex_km(t);
        let sig = sigma_apex_km(p.sigma_1au_au * AU_KM, d, p.n_sigma);
        let at = |x: f64, er: f64| field_at_eroded(&p, &f, t, [d + x * sig, 0.0, 0.0], &dbm, 0.0, 0.0, er, 0.0, 0.0);
        // Rear peeled by 0.3: the trailing pole ends at 0.7σ…
        assert!(!at(-0.75, 0.3).inside && at(-0.65, 0.3).inside);
        // …the field that remains is the uneroded field, bit for bit…
        let (a, b) = (at(-0.65, 0.3), at(-0.65, 0.0));
        for c in 0..3 {
            assert_eq!(a.b[c].to_bits(), b.b[c].to_bits());
        }
        // …and the leading pole is untouched.
        assert!(at(0.95, 0.3).inside);
    }

    #[test]
    fn the_eroded_flux_is_the_profile_integral() {
        // eroded_flux_fraction against a direct quadrature of B_φ(s).
        for profile in [Profile::Lundquist, Profile::GoldHoyle] {
            let p = RopeParams { profile, ..Default::default() };
            let mut dy = RopeDyn {
                dbm: SegDbm::single(p.dbm()),
                lead: -1,
                frame: Frame::new(0.0, 0.0, 0.0),
                contact_s: f64::NAN,
                merged: false,
                shear_deg: f64::NAN,
                ero: Erosion::NONE,
                press: Erosion::NONE,
                press_capped_s: f64::NAN,
                stretch: 1.0,
                apart_s: f64::NAN,
                env: Erosion::NONE,
            link: Erosion::NONE,
            body: Erosion::NONE,
            };
            dy.ero.n = 2;
            dy.ero.front = [0.35; ERO_N];
            let r = RopeEntry::new(p, 0.0);
            let t = 3.0 * 86_400.0;
            let got = eroded_flux_fraction(&r, &dy, t, true);
            let d = dy.dbm.apex_km(t);
            let sig = sigma_apex_km(p.sigma_1au_au * AU_KM, d, p.n_sigma);
            let bphi = |s: f64| match profile {
                Profile::Lundquist => j1(J0_ZERO1 * s / sig),
                Profile::GoldHoyle => {
                    let tw = 2.0 * p.twist_turns / d;
                    tw * s / (1.0 + tw * tw * s * s)
                }
            };
            let quad = |a: f64, b: f64| {
                let n = 4000;
                let h = (b - a) / n as f64;
                (0..n).map(|i| bphi(a + (i as f64 + 0.5) * h) * h).sum::<f64>()
            };
            let want = quad(0.65 * sig, sig) / quad(0.0, sig);
            assert!((got - want).abs() < 1e-5, "{:?}: {} vs {}", profile, got, want);
            assert_eq!(eroded_flux_fraction(&r, &dy, t, false), 0.0);
        }
    }

    #[test]
    fn the_contact_squeeze_removes_the_overlap_and_balances_the_fields() {
        // Uncapped: the geometry closes exactly and the compressed fields
        // are equal; the weaker side (here the leader, b 10 vs 20) gives
        // way more.
        let (ai, aj, bi, bj, o) = (1.0e7, 0.8e7, 10.0, 12.0, 2.0e6);
        let (ci, cj, left) = contact_squeeze(o, ai, aj, bi, bj);
        assert!((ai * ci + aj * cj + left - o).abs() < 1e-6 * o);
        assert!(left < 1e-9 * o);
        assert!((bi / (1.0 - ci) - bj / (1.0 - cj)).abs() < 1e-9, "{} {}", bi / (1.0 - ci), bj / (1.0 - cj));
        assert!(ci > cj);
        // When even the whole overlap cannot bring the weak side up to the
        // strong one, the weak side takes it all (a side never EXPANDS).
        let bj = 20.0;
        let (ci, cj, _) = contact_squeeze(1.0e5, ai, aj, bi, bj);
        assert!(ci > 0.0 && cj == 0.0 && (ai * ci - 1.0e5).abs() < 1e-3);
        // Too much overlap: both sides at the cap, the rest is reported.
        let (ci, cj, left) = contact_squeeze(2.0e7, ai, aj, bi, bj);
        assert_eq!((ci, cj), (PRESS_CAP, PRESS_CAP));
        assert!((left - (2.0e7 - PRESS_CAP * (ai + aj))).abs() < 1e-3);
        // No overlap, nothing.
        assert_eq!(contact_squeeze(-5.0, ai, aj, bi, bj), (0.0, 0.0, 0.0));
    }

    #[test]
    fn merged_ropes_touch_instead_of_flying_into_each_other() {
        // Two merged ropes co-move but keep expanding. Without the contact
        // squeeze they overlap (the kernel sums them — the negative
        // control); with it their boundaries meet along the apex line and
        // no point there is inside both.
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let along = |dyns: &[RopeDyn], cfg: &TrainCfg, t: f64| -> (u32, u32) {
            let d0 = dyns[0].dbm.apex_km(t);
            let d1 = dyns[1].dbm.apex_km(t - train[1].t_launch_s);
            let (mut both, mut inside) = (0u32, 0u32);
            for q in 0..400 {
                let x = d1 - 0.3 * AU_KM + (d0 - d1 + 0.6 * AU_KM) * q as f64 / 400.0;
                let (_, c) = field_at_train(&train, dyns, cfg, t, [x, 0.0, 0.0]);
                if c >= 2 { both += 1; }
                if c >= 1 { inside += 1; }
            }
            (both, inside)
        };
        let off = TrainCfg { momentum_enabled: true, restitution: 0.0, ..icfg() };
        let on = TrainCfg { merge_contact: true, ..off };
        let (mut d_off, mut d_on) = (Vec::new(), Vec::new());
        train_dyn(&train, &off, &mut d_off);
        train_dyn(&train, &on, &mut d_on);
        assert!(d_on[1].merged);
        // The pair co-moves while both keep expanding, so the overlap the
        // squeeze must take GROWS; past the cap (here ~41 h after contact)
        // what is left is reported, not hidden.
        let capped_h = (d_on[1].press_capped_s - d_on[1].contact_s) / 3600.0;
        assert!(capped_h > 30.0 && capped_h < 60.0, "cap reached at +{} h", capped_h);
        for h in [6.0, 24.0] {
            let t = d_on[1].contact_s + h * 3600.0;
            let (b_off, _) = along(&d_off, &off, t);
            let (b_on, in_on) = along(&d_on, &on, t);
            assert!(b_off > 5, "+{} h: without contact they overlap ({} samples)", h, b_off);
            assert!(b_on <= 1, "+{} h: with contact they touch ({} samples in both)", h, b_on);
            let (_, in_off) = along(&d_off, &off, t);
            assert!(in_on as f64 > 0.5 * in_off as f64, "and both are still there: {} vs {}", in_on, in_off);
            let (_, pr) = d_on[0].press.at(t);
            let (pf, _) = d_on[1].press.at(t);
            assert!(pr > 0.0 && pf >= 0.0);
        }
        let t = d_on[1].contact_s + 72.0 * 3600.0;
        let (b_off, _) = along(&d_off, &off, t);
        let (b_on, _) = along(&d_on, &on, t);
        assert!(b_on > 0 && b_on < b_off / 2, "past the cap a smaller overlap remains: {} vs {}", b_on, b_off);
        // Squeezed flux is CONSERVED (a boost), not removed: the leader's
        // trailing-pole field just inside the boundary is stronger pressed.
        let t = d_on[1].contact_s + 24.0 * 3600.0;
        let d0 = d_on[0].dbm.apex_km(t);
        let sig = sigma_apex_km(base.sigma_1au_au * AU_KM, d0, base.n_sigma);
        let (_, pr) = d_on[0].press.at(t);
        let near = |dy: &[RopeDyn], cfg: &TrainCfg, frac: f64| {
            let fs = field_at_eroded(&train[0].params, &dy[0].frame, t, [d0 - frac * sig, 0.0, 0.0],
                &dy[0].dbm, rear_c_at(&train, dy, cfg, 0, t), 0.0, 0.0, dy[0].press.at(t).0, dy[0].press.at(t).1);
            norm(fs.b)
        };
        let pressed = near(&d_on, &on, 0.98 * (1.0 - pr));
        let free = near(&d_off, &off, 0.98);
        assert!((pressed / free - 1.0 / (1.0 - pr)).abs() < 0.02 * pressed / free, "boost 1/(1−c): {} vs {}", pressed / free, 1.0 / (1.0 - pr));
    }

    #[test]
    fn a_stretched_body_expands_homologously_and_conserves_momentum() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let cfg = TrainCfg { merge_stretch: true, ..rcfg(0.0) };
        let mut d = Vec::new();
        train_dyn(&train, &cfg, &mut d);
        assert!(d[1].merged);
        let tc = d[1].contact_s;
        let pos = |k: usize, t: f64| d[k].dbm.apex_km(t - train[k].t_launch_s);
        let vel = |k: usize, t: f64| d[k].dbm.speed_kms(t - train[k].t_launch_s);
        // Every member is a FIXED fraction of the body's centre: d0/d1 held.
        let r0 = pos(0, tc + 1.0) / pos(1, tc + 1.0);
        for h in [1.0, 12.0, 48.0, 120.0, 240.0] {
            let t = tc + h * 3600.0;
            let r = pos(0, t) / pos(1, t);
            assert!((r / r0 - 1.0).abs() < 1e-9, "+{} h: ratio {} vs {}", h, r, r0);
            // … and the speeds are in the same ratio (v = λ·v_D).
            assert!((vel(0, t) / vel(1, t) / r0 - 1.0).abs() < 1e-9);
        }
        // λ's are d/D at the contact and the centre carries the momentum.
        let m = |k: usize| train[k].params.sigma_1au_au.powi(2);
        let p_before = m(0) * vel(0, tc - 1e-3) + m(1) * vel(1, tc - 1e-3);
        let p_after = m(0) * vel(0, tc + 1e-3) + m(1) * vel(1, tc + 1e-3);
        assert!((p_after / p_before - 1.0).abs() < 1e-6, "momentum {} → {}", p_before, p_after);
        // The expansion is paid for out of the collision: kinetic energy
        // still FALLS at the merge (no energy is created by the stretch).
        let ke = |dt: f64| m(0) * vel(0, tc + dt).powi(2) + m(1) * vel(1, tc + dt).powi(2);
        assert!(ke(1e-3) < ke(-1e-3), "KE {} → {}", ke(-1e-3), ke(1e-3));
        let dmean = (m(0) * pos(0, tc) + m(1) * pos(1, tc)) / (m(0) + m(1));
        assert!((d[0].stretch - pos(0, tc) / dmean).abs() < 1e-9);
        assert!(d[0].stretch > 1.0 && d[1].stretch < 1.0);
        // The leader ends up AHEAD of the co-moving answer, the follower behind.
        let mut co = Vec::new();
        train_dyn(&train, &rcfg(0.0), &mut co);
        let t = tc + 48.0 * 3600.0;
        assert!(pos(0, t) > co[0].dbm.apex_km(t) && pos(1, t) < co[1].dbm.apex_km(t - train[1].t_launch_s));
    }

    #[test]
    fn stretch_off_is_bit_identical_and_on_it_keeps_the_squeeze_off_its_cap() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let on = TrainCfg { merge_contact: true, ..rcfg(0.0) };
        let st = TrainCfg { merge_stretch: true, ..on };
        let (mut a, mut b, mut c) = (Vec::new(), Vec::new(), Vec::new());
        train_dyn(&train, &on, &mut a);
        train_dyn(&train, &TrainCfg { merge_stretch: false, ..on }, &mut c);
        for k in 0..2 {
            for h in [0.0, 30.0, 90.0, 200.0] {
                let age = h * 3600.0 + 12.0 * 3600.0;
                assert_eq!(a[k].dbm.apex_km(age).to_bits(), c[k].dbm.apex_km(age).to_bits());
            }
            assert_eq!(a[k].stretch, 1.0);
        }
        // The co-moving pair hits the squeeze cap (~41 h, the negative
        // control); the stretched body never does inside the 20-d track.
        train_dyn(&train, &st, &mut b);
        assert!(a[1].press_capped_s.is_finite());
        assert!(b[1].press_capped_s.is_nan(), "capped at {}", b[1].press_capped_s);
        // n_σ = 1.14 > 1: radii outgrow the stretch slowly — a small squeeze
        // is still needed, far below the co-moving one; the pair stays in
        // contact, so the interface keeps reconnecting.
        let t = b[1].contact_s + 48.0 * 3600.0;
        let (_, pa) = a[0].press.at(t);
        let (_, pb) = b[0].press.at(t);
        assert!(pb > 0.0 && pb < 0.5 * pa, "squeeze stretched {} vs co-moving {}", pb, pa);
        assert!(b[1].apart_s.is_nan());
        let mut r = Vec::new();
        train_dyn(&train, &TrainCfg { recon_m: 0.05, ..st }, &mut r);
        assert!(r[1].apart_s.is_nan() && r[0].ero.at(t).1 > 0.0);
    }

    #[test]
    fn a_body_whose_radii_grow_slower_than_it_stretches_comes_apart_and_stops_reconnecting() {
        // n_σ = 0.7: the radii lag the homologous stretch, so a gap opens and
        // the open interface no longer reconnects.
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, n_sigma: 0.7, ..Default::default() };
        let train = merging_pair(base, base);
        let st = TrainCfg { merge_stretch: true, ..rcfg(0.05) };
        let mut b = Vec::new();
        train_dyn(&train, &st, &mut b);
        assert!(b[1].merged);
        let ta = b[1].apart_s;
        assert!(ta.is_finite() && ta > b[1].contact_s, "apart at {}", ta);
        let e1 = b[0].ero.at(ta + 3600.0).1;
        let e2 = b[0].ero.at(ta + 5.0 * 86_400.0).1;
        assert!((e2 - e1).abs() < 1e-6, "no more reconnection once apart: {} → {}", e1, e2);
    }

    #[test]
    fn a_three_rope_body_stretches_as_one() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = [
            RopeEntry::new(RopeParams { v0_kms: 500.0, ..base }, 0.0),
            RopeEntry::new(RopeParams { v0_kms: 1200.0, ..base }, 10.0 * 3600.0),
            RopeEntry::new(RopeParams { v0_kms: 2200.0, ..base }, 20.0 * 3600.0),
        ];
        let cfg = TrainCfg { merge_stretch: true, ..rcfg(0.0) };
        let mut d = Vec::new();
        train_dyn(&train, &cfg, &mut d);
        assert!(d[1].merged && d[2].merged, "{:?}", (d[1].merged, d[2].merged));
        let tl = d[1].contact_s.max(d[2].contact_s) + 1.0;
        let pos = |k: usize, t: f64| d[k].dbm.apex_km(t - train[k].t_launch_s);
        let r01 = pos(0, tl) / pos(1, tl);
        let r12 = pos(1, tl) / pos(2, tl);
        assert!(r01 > 1.0 && r12 > 1.0, "order kept: {} {}", r01, r12);
        for h in [6.0, 48.0, 150.0] {
            let t = tl + h * 3600.0;
            assert!((pos(0, t) / pos(1, t) / r01 - 1.0).abs() < 1e-9);
            assert!((pos(1, t) / pos(2, t) / r12 - 1.0).abs() < 1e-9);
        }
    }

    #[test]
    fn pressing_merged_ropes_together_speeds_their_reconnection() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let (mut a, mut b) = (Vec::new(), Vec::new());
        train_dyn(&train, &rcfg(0.05), &mut a);
        train_dyn(&train, &TrainCfg { merge_contact: true, ..rcfg(0.05) }, &mut b);
        let t = a[1].contact_s + 3.0 * 86_400.0;
        let (free, pressed) = (a[0].ero.at(t).1, b[0].ero.at(t).1);
        assert!(pressed > 1.2 * free, "compression drives reconnection: {} vs {}", pressed, free);
    }

    #[test]
    fn rear_compression_ends_when_the_follower_passes_through() {
        // Frozen-wake §16 (no momentum): the collision train's follower
        // overtakes. While it closes from behind the leader's rear is
        // squeezed; once its apex is past the leader's apex it is AHEAD,
        // and the squeeze must be gone (before 2026-12-13 the gap clamp
        // held it at the cap for the rest of the run).
        let train = collision_train();
        let cfg = icfg();
        let mut dyns = Vec::new();
        train_dyn(&train, &cfg, &mut dyns);
        let (mut peak, mut t_pass) = (0.0f64, None);
        for k in 0..800 {
            let t = 12.0 * 3600.0 + k as f64 * 600.0;
            let di = dyns[0].dbm.apex_km(t);
            let dj = dyns[1].dbm.apex_km(t - 12.0 * 3600.0);
            let c = rear_c_at(&train, &dyns, &cfg, 0, t);
            if dj < di {
                peak = peak.max(c);
            } else if t_pass.is_none() {
                t_pass = Some(t);
            }
        }
        let tp = t_pass.expect("a 1500 km/s follower overtakes a 600 km/s leader");
        assert!(peak > 0.3, "closing follower must squeeze first: {}", peak);
        for h in [0.0, 2.0, 12.0, 48.0] {
            let c = rear_c_at(&train, &dyns, &cfg, 0, tp + h * 3600.0);
            assert_eq!(c, 0.0, "squeeze {} at +{} h after the pass", c, h);
        }
        // Continuity: within one leader σ̂ of the apex the taper is partial.
        let mut seen_partial = false;
        for k in 0..120 {
            let t = tp - k as f64 * 300.0;
            let c = rear_c_at(&train, &dyns, &cfg, 0, t);
            if c > 0.0 && c < 0.95 * peak { seen_partial = true; break; }
            if c >= 0.95 * peak { break; }
        }
        assert!(seen_partial, "the taper is a ramp, not a step");
    }

    #[test]
    fn rear_compression_ramps_with_approach_and_boosts_the_rear_field() {
        // Slow leader, fast follower 12 h behind: early on the follower is
        // far (rear_c = 0); as it closes, rear_c grows (≤ 0.75) and the
        // leader's REAR interior field is flux-conservation-boosted while
        // its FRONT stays bit-identical.
        let lead = RopeParams { v0_kms: 800.0, tilt_deg: 90.0, sigma_1au_au: 0.10, ..Default::default() };
        let foll = RopeParams { v0_kms: 1900.0, tilt_deg: 90.0, sigma_1au_au: 0.08, ..lead };
        let train = [
            RopeEntry::new(lead, 0.0),
            RopeEntry::new(foll, 12.0 * 3600.0),
        ];
        let cfg = icfg();
        let mut dyns = Vec::new();
        train_dyn(&train, &cfg, &mut dyns);
        // Just after the follower launches: no squeeze yet.
        assert_eq!(rear_c_at(&train, &dyns, &cfg, 0, 13.0 * 3600.0), 0.0);
        // Sweep for the squeeze window.
        let mut t_sq = None;
        for k in 0..400 {
            let t = 13.0 * 3600.0 + k as f64 * 900.0;
            let c = rear_c_at(&train, &dyns, &cfg, 0, t);
            assert!((0.0..=0.75).contains(&c), "rear_c {} out of range", c);
            if c > 0.2 {
                t_sq = Some(t);
                break;
            }
        }
        let t = t_sq.expect("a 1900 km/s follower must catch a 800 km/s leader");
        let d = dyns[0].dbm.apex_km(t);
        let sigma = sigma_apex_km(lead.sigma_1au_au * AU_KM, d, lead.n_sigma);
        let mag = |fs: FieldSample| dot(fs.b, fs.b).sqrt();
        // Rear interior point (Sunward of the apex axis).
        let rear_p = [d - 0.5 * sigma, 0.0, 0.0];
        let rc = rear_c_at(&train, &dyns, &cfg, 0, t);
        let plain = field_at(&lead, &train[0].frame, t, rear_p);
        let squeezed = field_at_dyn(&lead, &train[0].frame, t, rear_p, &dyns[0].dbm, rc);
        assert!(plain.inside && squeezed.inside);
        assert!(
            mag(squeezed) > 1.15 * mag(plain),
            "rear field must be boosted: {} vs {}",
            mag(squeezed),
            mag(plain)
        );
        // Front interior point: the rear lobe vanishes at θ = 0, so the
        // squeezed field matches the plain one to rounding.
        let front_p = [d + 0.5 * sigma, 0.0, 0.0];
        let pf = field_at(&lead, &train[0].frame, t, front_p);
        let sf = field_at_dyn(&lead, &train[0].frame, t, front_p, &dyns[0].dbm, rc);
        assert!(pf.inside && sf.inside);
        for i in 0..3 {
            assert!(
                (pf.b[i] - sf.b[i]).abs() <= 1e-9 * mag(pf).max(1.0),
                "front must be untouched: {:?} vs {:?}",
                pf.b,
                sf.b
            );
        }
    }

    #[test]
    fn wake_conditioned_sheath_follows_the_relative_mach() {
        // KILL: a follower that outruns the FRESH wind but not its leader's
        // wake must lose the sheath the §14 fresh-upstream test would grant.
        // (Ballistic leader so its live wake speed never sags below the
        // entrained follower's — the kill is then exact at every step.)
        let lead = RopeParams { v0_kms: 1500.0, gamma_per_km: 0.0, ..Default::default() };
        let slow_foll = RopeParams { v0_kms: 800.0, sheath_delta_nt: 3.0, ..Default::default() };
        let train = [
            RopeEntry::new(lead, 0.0),
            RopeEntry::new(slow_foll, 10.0 * 3600.0),
        ];
        let cfg = icfg();
        let mut dyns = Vec::new();
        train_dyn(&train, &cfg, &mut dyns);
        let n = 500;
        let dt = 1800.0;
        let mut fresh_sheath = 0u32;
        let mut wake_sheath = 0u32;
        for i in 0..n {
            let t = dt * i as f64;
            fresh_sheath += sheath_count_at_set(&train, t, earth());
            wake_sheath += sheath_count_at_train(&train, &dyns, &cfg, t, earth());
        }
        assert!(
            fresh_sheath > 0,
            "fresh-wind test would grant the 800 km/s follower a sheath"
        );
        assert_eq!(
            wake_sheath, 0,
            "a follower slower than its leader's wake drives no shock"
        );
        // GAIN: a follower that genuinely outruns the wake keeps its sheath.
        let fast_foll = RopeParams { v0_kms: 1900.0, sheath_delta_nt: 3.0, ..Default::default() };
        let train2 = [
            RopeEntry::new(RopeParams { v0_kms: 700.0, ..Default::default() }, 0.0),
            RopeEntry::new(fast_foll, 10.0 * 3600.0),
        ];
        let mut dyns2 = Vec::new();
        train_dyn(&train2, &cfg, &mut dyns2);
        let got: u32 = (0..n)
            .map(|i| sheath_count_at_train(&train2, &dyns2, &cfg, dt * i as f64, earth()))
            .sum();
        assert!(got > 0, "a wake-outrunning follower must keep its sheath");
    }

    // ── Mach-dependent standoff (spec §17) ───────────────────────────────────

    /// Shell outer edge along the nose line, in units of σ_apex (bisection).
    fn shell_edge_sigma(p: &RopeParams, f: &Frame, t: f64, dbm: &Dbm, upstream: f64) -> f64 {
        let d = dbm.apex_km(t);
        let sigma = sigma_apex_km(p.sigma_1au_au * AU_KM, d, p.n_sigma);
        let (mut lo, mut hi) = (1.0, 12.0);
        for _ in 0..60 {
            let mid = 0.5 * (lo + hi);
            if sheath_at_dyn(p, f, t, [d + mid * sigma, 0.0, 0.0], &SegDbm::single(*dbm), upstream, 0.0) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    }

    #[test]
    fn standoff_shell_thickens_as_the_decelerating_shock_weakens() {
        // η mode: FR(M) grows as M falls, so the σ-relative shell must WIDEN
        // through the transit — the fixed-k shell is constant by construction.
        let p = RopeParams {
            v0_kms: 1400.0,
            tilt_deg: 90.0,
            sheath_delta_nt: 3.0,
            sheath_eta: 1.1,
            sheath_k: 0.0,
            ..Default::default()
        };
        let f = Frame::new(0.0, 0.0, 90.0);
        let dbm = p.dbm();
        let t1 = 20.0 * 3600.0;
        let t2 = 45.0 * 3600.0;
        let d1 = dbm.apex_km(t1);
        let s1 = sigma_apex_km(p.sigma_1au_au * AU_KM, d1, p.n_sigma);
        assert!(
            sheath_at(&p, &f, t1, [d1 + 1.01 * s1, 0.0, 0.0]),
            "just outside the rope nose must be sheath"
        );
        let early = shell_edge_sigma(&p, &f, t1, &dbm, p.w_kms) - 1.0;
        let late = shell_edge_sigma(&p, &f, t2, &dbm, p.w_kms) - 1.0;
        assert!(
            late > early * 1.1,
            "shell must widen as M falls: early {:.2}σ, late {:.2}σ",
            early,
            late
        );
    }

    #[test]
    fn weaker_shock_stands_farther_off_until_it_dies() {
        // Same rope, same instant, faster upstream (lower M): the shell must
        // be THICKER — the detaching shock stands farther out — until M ≤ 1
        // kills the sheath entirely (the §16 wake-conditioned kill).
        let p = RopeParams {
            v0_kms: 1200.0,
            tilt_deg: 90.0,
            sheath_delta_nt: 3.0,
            sheath_eta: 1.1,
            ..Default::default()
        };
        let f = Frame::new(0.0, 0.0, 90.0);
        let t = 30.0 * 3600.0;
        let dbm = p.dbm();
        let v = dbm.speed_kms(t);
        let fresh = shell_edge_sigma(&p, &f, t, &dbm, p.w_kms);
        let wakey = shell_edge_sigma(&p, &f, t, &dbm, v - 150.0);
        assert!(
            wakey > fresh + 0.05,
            "weaker shock must stand farther off: {:.2}σ vs {:.2}σ",
            wakey,
            fresh
        );
        let d = dbm.apex_km(t);
        let sigma = sigma_apex_km(p.sigma_1au_au * AU_KM, d, p.n_sigma);
        assert!(
            !sheath_at_dyn(&p, &f, t, [d + 1.1 * sigma, 0.0, 0.0], &SegDbm::single(dbm), v - 50.0, 0.0),
            "sub-magnetosonic upstream must kill the sheath"
        );
    }

    #[test]
    fn eta_zero_keeps_the_legacy_fixed_fraction_shell() {
        // η = 0 must be the exact §14 geometry: outer edge at σ·(1+k).
        let p = RopeParams {
            v0_kms: 1100.0,
            tilt_deg: 90.0,
            sheath_delta_nt: 3.0,
            sheath_k: 0.8,
            ..Default::default()
        };
        let f = Frame::new(0.0, 0.0, 90.0);
        let t = 30.0 * 3600.0;
        let edge = shell_edge_sigma(&p, &f, t, &p.dbm(), p.w_kms);
        assert!((edge - 1.8).abs() < 0.01, "legacy shell edge {:.3}σ vs 1.8σ", edge);
    }

    // ── Pancaking (spec §18) ─────────────────────────────────────────────────

    #[test]
    fn pancake_one_is_bit_identical() {
        let a = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, front_c: 0.3, ..Default::default() };
        let b = RopeParams { pancake_a: 1.0, ..a };
        let n = 300;
        let (mut oa, mut ob) = (vec![0.0f32; 4 * n], vec![0.0f32; 4 * n]);
        synth_series(&[RopeEntry::new(a, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut oa);
        synth_series(&[RopeEntry::new(b, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut ob);
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&oa), bits(&ob));
    }

    #[test]
    fn pancaking_thins_the_radial_axis_and_widens_the_transverse() {
        // At the apex of a tilt-90 rope the radial direction is x̂ and the
        // transverse is ŷ: A = 2 pulls the boundary in to σ/√2 along x̂ and
        // pushes it out to σ·√2 along ŷ.
        let round = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let flat = RopeParams { pancake_a: 2.0, ..round };
        let fr = Frame::new(0.0, 0.0, 90.0);
        let t = arrival_time_s(&round, AU_KM);
        let d = round.dbm().apex_km(t);
        let sigma = sigma_apex_km(round.sigma_1au_au * AU_KM, d, round.n_sigma);
        // Radial probe at 0.8σ: inside the circle, OUTSIDE the ellipse
        // (0.8 > 1/√2 = 0.707).
        let radial = [d + 0.8 * sigma, 0.0, 0.0];
        assert!(field_at(&round, &fr, t, radial).inside);
        assert!(!field_at(&flat, &fr, t, radial).inside);
        // Transverse probe at 1.2σ: outside the circle, INSIDE the ellipse
        // (1.2 < √2 = 1.414).
        let transverse = [d, 1.2 * sigma, 0.0];
        assert!(!field_at(&round, &fr, t, transverse).inside);
        assert!(field_at(&flat, &fr, t, transverse).inside);
    }

    #[test]
    fn pancaking_is_flux_neutral_on_the_axis() {
        // Area-preserving deformation carries NO boost: the on-axis field
        // magnitude must match the circular rope's exactly.
        let round = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let flat = RopeParams { pancake_a: 3.0, ..round };
        let fr = Frame::new(0.0, 0.0, 90.0);
        let t = arrival_time_s(&round, AU_KM);
        let d = round.dbm().apex_km(t);
        let probe = [d - 1.0, 0.0, 0.0]; // 1 km inside the apex axis
        let br = field_at(&round, &fr, t, probe);
        let bf = field_at(&flat, &fr, t, probe);
        assert!(br.inside && bf.inside);
        let mag = |fs: &FieldSample| dot(fs.b, fs.b).sqrt();
        assert!(
            (mag(&br) - mag(&bf)).abs() < 1e-9 * mag(&br).max(1.0),
            "axis field must be boost-free: {} vs {}",
            mag(&br),
            mag(&bf)
        );
    }

    #[test]
    fn pancaking_widens_the_hit_footprint() {
        // The §18 claim one spacecraft CAN'T measure but geometry pins: a
        // flank observer beyond the circular footprint gets hit once the
        // section flattens (transverse half-width σ√A).
        let round = RopeParams { v0_kms: 1100.0, tilt_deg: 90.0, ..Default::default() };
        let flat = RopeParams { pancake_a: 2.5, ..round };
        let flank = observer_pos(1.0, 8.0, 0.0);
        let n = 400;
        let mut out = vec![0.0f32; 4 * n];
        let hits_round =
            synth_series(&[RopeEntry::new(round, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, flank, &mut out);
        let hits_flat =
            synth_series(&[RopeEntry::new(flat, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, flank, &mut out);
        assert_eq!(hits_round, 0, "8° flank must miss the circular rope");
        assert!(hits_flat > 0, "8° flank must catch the A=2.5 pancaked rope");
        // And the nose dwell shrinks with the thinned radial axis.
        let mut o2 = vec![0.0f32; 4 * n];
        let nose_round =
            synth_series(&[RopeEntry::new(round, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut o2);
        let nose_flat =
            synth_series(&[RopeEntry::new(flat, 0.0)], &TrainCfg::default(), 0.0, 1800.0, n, earth(), &mut o2);
        assert!(
            nose_flat < nose_round,
            "nose dwell must shrink: {} vs {} steps",
            nose_flat,
            nose_round
        );
    }

    #[test]
    fn twist_dilution_conserves_turns() {
        // Twist per length T = 2τ/d must fall as the rope lengthens: the
        // poloidal/axial ratio at fixed PHYSICAL offset from the apex axis
        // shrinks with distance.
        let p = RopeParams { tilt_deg: 90.0, ..Default::default() };
        let f = Frame::new(0.0, 0.0, 90.0);
        let ratio_at = |t: f64| {
            let d = p.dbm().apex_km(t);
            let s_off = 1.0e6; // 1e6 km off-axis, inside σ at both distances
            let probe = [d - 1.0 - 0.0, s_off, 0.0]; // offset along ê_E ⊥ axis...
            let fs = field_at(&p, &f, t, [probe[0], probe[1], probe[2]]);
            assert!(fs.inside);
            // Poloidal fraction proxy: component ⊥ apex tangent (−ê_N).
            let axial = dot(fs.b, [0.0, 0.0, -1.0]).abs();
            let total = norm(fs.b);
            (total * total - axial * axial).sqrt() / axial
        };
        let t1 = arrival_time_s(&p, 0.6 * AU_KM);
        let t2 = arrival_time_s(&p, 1.2 * AU_KM);
        assert!(ratio_at(t2) < ratio_at(t1), "twist per length must dilute");
    }

    // ── §19.3.2 the shared envelope ───────────────────────────────────────

    fn ecfg(m: f64) -> TrainCfg {
        TrainCfg { merge_envelope: true, merge_stretch: true, merge_contact: true, ..rcfg(m) }
    }

    /// ∫|B| ds over the envelope along the line p0 + s·dir, s ∈ [0, len].
    fn envelope_line_flux(train: &[RopeEntry], d: &[RopeDyn], cfg: &TrainCfg, t: f64, p0: V3, dir: V3, len: f64) -> (f64, usize) {
        let n = 40_000;
        let ds = len / n as f64;
        let (mut flux, mut hits) = (0.0, 0);
        for k in 0..n {
            let s = (k as f64 + 0.5) * ds;
            let p = add3(p0, scale(dir, s), [0.0; 3]);
            let (b, c, env) = field_at_train_env(train, d, cfg, t, p);
            if env {
                assert_eq!(c, 0, "the envelope never sits inside a rope");
                flux += norm(b) * ds;
                hits += 1;
            }
        }
        (flux, hits)
    }

    #[test]
    fn envelope_off_or_unreconnected_is_bit_identical() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let obs = observer_pos(1.0, 0.0, 0.0);
        let run = |cfg: &TrainCfg| {
            let mut out = vec![0.0f32; 4 * 600];
            synth_series(&train, cfg, 0.0, 600.0, 600, obs, &mut out);
            out
        };
        // Flag off: the merging path exactly as before.
        let off = TrainCfg { merge_envelope: false, ..ecfg(0.05) };
        let mut d = Vec::new();
        train_dyn(&train, &off, &mut d);
        assert!(d.iter().all(|x| x.env.n == 0));
        // Flag on, nothing reconnected: no envelope, the series bit for bit.
        let none = ecfg(0.0);
        train_dyn(&train, &none, &mut d);
        assert!(d.iter().all(|x| x.env.n == 0));
        let a = run(&TrainCfg { merge_envelope: false, ..none });
        let b = run(&none);
        assert!(a.iter().zip(&b).all(|(x, y)| x.to_bits() == y.to_bits()));
        // With reconnection the envelope only ADDS field where no rope is:
        // every step inside a rope is bit for bit the envelope-off value.
        let with = run(&ecfg(0.05));
        let without = run(&off);
        let mut changed = 0;
        for i in 0..600 {
            let code = with[4 * i + 3] as u32;
            assert_eq!(code, without[4 * i + 3] as u32, "the envelope is not a rope");
            if code % 100 >= 1 {
                for c in 0..3 {
                    assert_eq!(with[4 * i + c].to_bits(), without[4 * i + c].to_bits());
                }
            } else if (0..3).any(|c| with[4 * i + c] != without[4 * i + c]) {
                changed += 1;
            }
        }
        assert!(changed > 0, "the observer crosses the sleeve");
    }

    #[test]
    fn the_envelope_carries_exactly_the_reconnected_flux_round_both_ropes() {
        for profile in [Profile::Lundquist, Profile::GoldHoyle] {
            let base = RopeParams { profile, tilt_deg: 90.0, ..Default::default() };
            let train = merging_pair(base, base);
            let cfg = ecfg(0.05);
            let mut d = Vec::new();
            train_dyn(&train, &cfg, &mut d);
            assert!(d[1].merged && d[1].env.n > 0);
            let t = d[1].contact_s + 30.0 * 3600.0;
            let (psi, b_env) = d[1].env.at(t);
            assert!(psi > 0.0 && b_env > 0.0);
            let e = d[0].frame.e_dir;
            let di = d[0].dbm.apex_km(t - train[0].t_launch_s);
            let dj = d[1].dbm.apex_km(t - train[1].t_launch_s);
            let si = sigma_apex_km(train[0].params.sigma_1au_au * AU_KM, di, train[0].params.n_sigma);
            let sj = sigma_apex_km(train[1].params.sigma_1au_au * AU_KM, dj, train[1].params.n_sigma);
            let delta = psi / b_env;
            assert!(delta < si.max(sj), "uncapped here");
            // Across the sleeve outside the LEADER's front pole, and outside
            // the FOLLOWER's rear pole: flux per unit length = ψ, both sides.
            let (f_front, h1) = envelope_line_flux(&train, &d, &cfg, t, scale(e, di + 0.5 * si), e, si);
            let neg = scale(e, -1.0);
            let (f_rear, h2) = envelope_line_flux(&train, &d, &cfg, t, scale(e, dj - 0.5 * sj), neg, sj);
            assert!(h1 > 50 && h2 > 50, "sleeve resolved: {} {}", h1, h2);
            assert!((f_front / psi - 1.0).abs() < 2e-3, "{:?} front {} vs ψ {}", profile, f_front, psi);
            assert!((f_rear / psi - 1.0).abs() < 2e-3, "{:?} rear {} vs ψ {}", profile, f_rear, psi);
            // The SAME field line goes round both: the sleeve runs parallel to
            // each rope's own poloidal field at its OUTER pole (the facing
            // poles are antiparallel — that is why they reconnected).
            let eps = 1e-4;
            let inside_i = field_at_train(&train, &d, &cfg, t, scale(e, di + si * (1.0 - 1e-3))).0;
            let env_i = field_at_train_env(&train, &d, &cfg, t, scale(e, di + si + eps * delta));
            let inside_j = field_at_train(&train, &d, &cfg, t, scale(e, dj - sj * (1.0 - 1e-3))).0;
            let env_j = field_at_train_env(&train, &d, &cfg, t, scale(e, dj - sj - eps * delta));
            assert!(env_i.2 && env_j.2);
            // Poloidal parts (the axis at the apex is ê_p).
            let tp = d[0].frame.e_p;
            let pol = |b: V3| { let a = dot(b, tp); [b[0] - a * tp[0], b[1] - a * tp[1], b[2] - a * tp[2]] };
            let cosang = |a: V3, b: V3| dot(a, b) / (norm(a) * norm(b));
            assert!(cosang(pol(inside_i), env_i.0) > 0.999, "leader front: {}", cosang(pol(inside_i), env_i.0));
            assert!(cosang(pol(inside_j), env_j.0) > 0.999, "follower rear: {}", cosang(pol(inside_j), env_j.0));
            // The facing poles carry the opposite sense (control on the test).
            let face_i = field_at_train(&train, &d, &cfg, t, scale(e, di - si * 0.2)).0;
            assert!(cosang(pol(face_i), env_i.0) < 0.0);
            // |B| in the sleeve is the pressure-balance field.
            assert!((norm(env_i.0) / b_env - 1.0).abs() < 1e-9);
        }
    }

    #[test]
    fn the_envelope_grows_with_the_reconnected_flux_and_stops_with_it() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let train = merging_pair(base, base);
        let mut lo = Vec::new();
        let mut hi = Vec::new();
        train_dyn(&train, &ecfg(0.02), &mut lo);
        train_dyn(&train, &ecfg(0.08), &mut hi);
        let t = lo[1].contact_s + 24.0 * 3600.0;
        let (pl, _) = lo[1].env.at(t);
        let (ph, _) = hi[1].env.at(t);
        assert!(ph > 2.0 * pl, "faster reconnection, more envelope: {} vs {}", ph, pl);
        // ψ in units of the leader's flux scale never decreases (flux is
        // only ever added; the expansion carries it like the rope's own).
        let mut prev = 0.0;
        for h in 0..300 {
            let tt = lo[1].contact_s + h as f64 * 3600.0;
            let (psi, _) = lo[1].env.at(tt);
            let di = lo[0].dbm.apex_km(tt - train[0].t_launch_s);
            let x = psi / flux_scale(&train[0], di);
            assert!(x >= prev * (1.0 - 1e-5), "h {}: {} < {}", h, x, prev);
            prev = x;
        }
        // Once the interface opens nothing more reconnects, and the flux
        // already in the envelope is carried by the expansion exactly like
        // the leader's own poloidal flux: ψ ∝ B_axis·σ from then on.
        // The interface can stop reconnecting for a while (here it opens for
        // a few hours under the stretch): over such a window no flux is
        // added, and what the envelope holds is carried by the expansion
        // exactly like the leader's own poloidal flux, ψ ∝ B_axis·σ.
        let tr2 = merging_pair(base, base);
        let mut a = Vec::new();
        train_dyn(&tr2, &ecfg(1.0), &mut a);
        assert!(a[1].env.n > 0);
        let tc = a[1].contact_s;
        let quiet = (1..400)
            .map(|h| tc + h as f64 * 3600.0)
            .find(|&t1| {
                let e0 = a[0].ero.at(t1).1;
                e0 > 0.0 && (a[0].ero.at(t1 + 6.0 * 3600.0).1 - e0).abs() < 1e-7
            })
            .expect("a quiet stretch after some reconnection");
        let ratio = |tt: f64| a[1].env.at(tt).0 / flux_scale(&tr2[0], a[0].dbm.apex_km(tt - tr2[0].t_launch_s));
        let (r1, r2) = (ratio(quiet), ratio(quiet + 6.0 * 3600.0));
        assert!(r1 > 0.0 && (r2 / r1 - 1.0).abs() < 1e-5, "carried like the rope's flux: {} → {}", r1, r2);
        let (p1, p2) = (a[1].env.at(quiet).0, a[1].env.at(quiet + 6.0 * 3600.0).0);
        assert!(p2 < 0.99 * p1, "and it does fall as the body expands: {} → {}", p1, p2);
        // A single, unmerged rope has none.
        let mut one = Vec::new();
        train_dyn(&train[..1], &ecfg(0.08), &mut one);
        assert_eq!(one[0].env.n, 0);
    }
}

#[cfg(test)]
mod body_tests {
    use super::*;

    fn bcfg(body: bool) -> TrainCfg {
        TrainCfg {
            enabled: true,
            momentum_enabled: true,
            restitution: 0.0,
            recon_m: 0.05,
            merge_contact: true,
            merge_stretch: true,
            merge_envelope: true,
            merge_body: body,
            ..TrainCfg::default()
        }
    }

    /// Three CMEs that pile up into one body: each follower's axis turned
    /// over and its chirality flipped against the one ahead, so every
    /// interface reconnects (the merge-pair arrangement, twice).
    fn triple(h: [f64; 3]) -> Vec<RopeEntry> {
        let base = RopeParams { profile: Profile::Lundquist, ..Default::default() };
        vec![
            RopeEntry::new(RopeParams { v0_kms: 600.0, tilt_deg: 90.0, handedness: h[0], ..base }, 0.0),
            RopeEntry::new(RopeParams { v0_kms: 1300.0, tilt_deg: 270.0, handedness: h[1], ..base }, 10.0 * 3600.0),
            RopeEntry::new(RopeParams { v0_kms: 2000.0, tilt_deg: 90.0, handedness: h[2], ..base }, 18.0 * 3600.0),
        ]
    }

    fn series(train: &[RopeEntry], cfg: &TrainCfg) -> Vec<f32> {
        let mut out = vec![0.0f32; 4 * 600];
        synth_series(train, cfg, 0.0, 600.0, 600, observer_pos(1.0, 0.0, 0.0), &mut out);
        out
    }

    /// First train time (hourly) at which `tail` carries a 3-member body.
    fn body_time(train: &[RopeEntry], d: &[RopeDyn]) -> Option<(usize, f64)> {
        for h in 0..400 {
            let t = h as f64 * 3600.0 + 1800.0;
            for k in 0..d.len() {
                if body_members(train, d, k, t).len() >= 3 {
                    return Some((k, t + 12.0 * 3600.0));
                }
            }
        }
        None
    }

    /// ∫|B| ds over every sleeve point on the line p0 + s·dir — and the
    /// largest number of sleeves any one point sits in.
    fn line_flux(train: &[RopeEntry], d: &[RopeDyn], cfg: &TrainCfg, t: f64, p0: V3, dir: V3, len: f64) -> (f64, usize, usize) {
        let n = 40_000;
        let ds = len / n as f64;
        let (mut flux, mut hits, mut most) = (0.0, 0, 0);
        for k in 0..n {
            let s = (k as f64 + 0.5) * ds;
            let p = add3(p0, scale(dir, s), [0.0; 3]);
            let (b, c, env) = field_at_train_env(train, d, cfg, t, p);
            if env {
                assert_eq!(c, 0, "a sleeve never sits inside a rope");
                flux += norm(b) * ds;
                hits += 1;
            }
            let mut layers = 0;
            for j in 0..d.len() {
                layers += envelope_field(train, d, j, t, p).is_some() as usize;
                if cfg.merge_body {
                    layers += body_envelope_field(train, d, j, t, p).is_some() as usize;
                }
            }
            most = most.max(layers);
        }
        (flux, hits, most)
    }

    #[test]
    fn a_two_rope_body_is_the_pair_sleeve_bit_for_bit() {
        let base = RopeParams { profile: Profile::Lundquist, tilt_deg: 90.0, ..Default::default() };
        let pair = [
            RopeEntry::new(RopeParams { v0_kms: 600.0, ..base }, 0.0),
            RopeEntry::new(RopeParams { v0_kms: 1600.0, tilt_deg: 270.0, handedness: -1.0, ..base }, 12.0 * 3600.0),
        ];
        let mut d = Vec::new();
        train_dyn(&pair, &bcfg(true), &mut d);
        assert!(d[1].env.n > 0, "the pair reconnects");
        assert!(d.iter().all(|x| x.body.n == 0), "no body of three");
        let (a, b) = (series(&pair, &bcfg(false)), series(&pair, &bcfg(true)));
        assert!(a.iter().zip(&b).all(|(x, y)| x.to_bits() == y.to_bits()));
        // Off: the new tracks are never written.
        train_dyn(&triple([1.0, -1.0, 1.0]), &bcfg(false), &mut d);
        assert!(d.iter().all(|x| x.body.n == 0 && x.link.n == 0));
    }

    /// A sleeve's field lies ALONG its own surface, so a field line started in
    /// it stays in it and closes round the merged ropes — on the conical part
    /// of the hull too (rear and front radii differ). Before 2026-12-13 the
    /// field was perpendicular to the AXIS SEGMENT there, tilted off the cone
    /// by atan(Δr/L), and every traced sleeve line left its sleeve (0 of 10
    /// closed on merge-pair, measured in the 3-D train view).
    #[test]
    fn sleeve_field_lines_stay_in_the_sleeve_and_close() {
        let train = triple([1.0, -1.0, 1.0]);
        let mut db = Vec::new();
        train_dyn(&train, &bcfg(true), &mut db);
        let (_, t) = body_time(&train, &db).expect("a body forms");
        for body in [false, true] {
            let cfg = bcfg(body);
            let mut d = Vec::new();
            train_dyn(&train, &cfg, &mut d);
            let root = 0usize;
            let fr = d[root].frame;
            let dr = d[root].dbm.apex_km(t - train[root].t_launch_s);
            let sr = sigma_apex_km(train[root].params.sigma_1au_au * AU_KM, dr, train[root].params.n_sigma);
            let mut closed = 0;
            let mut tried = 0;
            // Seeds: off the apex cross-section along ±n̂ (the hull's sides,
            // which run along the cone), at three stations of the leader's axis.
            for (k, psi) in [0.8f64, 1.0, 1.2].iter().enumerate() {
                let psi = psi * core::f64::consts::PI;
                let h = 0.5 * dr;
                let a = add3(scale(fr.e_dir, h * (1.0 - psi.cos())), scale(fr.e_p, h * psi.sin()), [0.0; 3]);
                let sig = sr * (0.5 * psi).sin().powi(2);
                for sgn in [1.0f64, -1.0] {
                    let dir = scale(fr.n_hat, sgn);
                    let (mut lo, mut hi) = (None, None);
                    for q in 1..=800 {
                        let sq = 2.2 * sig * q as f64 / 800.0;
                        let (_, _, env) = field_at_train_env(&train, &d, &cfg, t, add3(a, scale(dir, sq), [0.0; 3]));
                        if env && lo.is_none() { lo = Some(sq); }
                        if !env && lo.is_some() { hi = Some(sq); break; }
                    }
                    let (Some(lo), Some(hi)) = (lo, hi) else { continue };
                    tried += 1;
                    let seed = add3(a, scale(dir, 0.5 * (lo + hi)), [0.0; 3]);
                    let step = 0.004 * sig;
                    let mut p = seed;
                    let mut ok = true;
                    let mut done = false;
                    for n in 0..20_000 {
                        let f = |x: V3| field_at_train_env(&train, &d, &cfg, t, x);
                        let (b0, _, e0) = f(p);
                        if !e0 { ok = false; break; }
                        let m0 = norm(b0);
                        let mid = add3(p, scale(b0, 0.5 * step / m0), [0.0; 3]);
                        let (b1, _, e1) = f(mid);
                        if !e1 { ok = false; break; }
                        p = add3(p, scale(b1, step / norm(b1)), [0.0; 3]);
                        let gap = norm([p[0] - seed[0], p[1] - seed[1], p[2] - seed[2]]);
                        if n > 50 && gap < 1.5 * step { done = true; break; }
                    }
                    let _ = k;
                    if ok && done { closed += 1; }
                }
            }
            assert!(tried >= 4, "sleeve seeds found ({tried}, body {body})");
            assert_eq!(closed, tried, "every sleeve line closes inside its sleeve (body {body}: {closed}/{tried})");
        }
    }

    #[test]
    fn three_merged_ropes_share_one_sleeve_carrying_the_net_flux() {
        let train = triple([1.0, -1.0, 1.0]);
        let (on, off) = (bcfg(true), bcfg(false));
        let (mut d, mut d0) = (Vec::new(), Vec::new());
        train_dyn(&train, &on, &mut d);
        train_dyn(&train, &off, &mut d0);
        assert!(d[1].merged && d[2].merged, "all three merge");
        let (tail, t) = body_time(&train, &d).expect("a three-rope body forms");
        let mem = body_members(&train, &d, tail, t);
        assert_eq!(mem.len(), 3);
        assert_eq!(*mem.last().unwrap(), tail, "stored on the rear-most member");
        // ψ_net is the signed sum of the pairs' own reconnected flux, each in
        // its leader's sense, read in the FRONT member's sense.
        let root = mem[0];
        let h0 = train[root].params.handedness;
        let mut net = 0.0;
        for &j in &mem {
            if d[j].lead >= 0 && mem.contains(&(d[j].lead as usize)) {
                net += d[j].link.at(t).0 * train[d[j].lead as usize].params.handedness * h0;
                assert_eq!(d[j].env.at(t).0, 0.0, "the pair sleeves are absorbed");
            }
        }
        let (psi, b_env) = d[tail].body.at(t);
        assert!((psi / net - 1.0).abs() < 1e-5, "ψ_net {} vs Σ {}", psi, net);
        assert!(b_env > 0.0);
        // Across the sleeve outside the FRONT member's front pole and outside
        // the REAR member's rear pole: the flux per unit length is |ψ_net|.
        let e = d[root].frame.e_dir;
        let dr = d[root].dbm.apex_km(t - train[root].t_launch_s);
        let sr = sigma_apex_km(train[root].params.sigma_1au_au * AU_KM, dr, train[root].params.n_sigma);
        let dt = d[tail].dbm.apex_km(t - train[tail].t_launch_s);
        let st = sigma_apex_km(train[tail].params.sigma_1au_au * AU_KM, dt, train[tail].params.n_sigma);
        let (ff, h1, m1) = line_flux(&train, &d, &on, t, scale(e, dr + 0.5 * sr), e, sr);
        let (fr, h2, m2) = line_flux(&train, &d, &on, t, scale(e, dt - 0.5 * st), scale(e, -1.0), st);
        assert!(h1 > 50 && h2 > 50, "sleeve resolved {} {}", h1, h2);
        assert!((ff / psi.abs() - 1.0).abs() < 3e-3, "front {} vs {}", ff, psi);
        assert!((fr / psi.abs() - 1.0).abs() < 3e-3, "rear {} vs {}", fr, psi);
        assert_eq!(m1.max(m2), 1, "one sleeve, never two on top of each other");
        // Control: one sleeve PER PAIR carries each pair's flux alone, and the
        // front pole sees only the front pair's.
        let (ff0, _, _) = line_flux(&train, &d0, &off, t, scale(e, dr + 0.5 * sr), e, sr);
        let front_pair = mem[1];
        let psi_front = d0[front_pair].env.at(t).0;
        assert!((ff0 / psi_front - 1.0).abs() < 3e-3, "pair mode front {} vs ψ_pair {}", ff0, psi_front);
        assert!((ff0 / psi.abs() - 1.0).abs() > 0.05, "the body carries a different flux than its front pair");
    }

    #[test]
    fn opposite_sense_pair_sleeves_cancel_in_the_body() {
        // Front pair sleeve circulates with rope 0's sense, rear pair's with
        // rope 1's: same handedness ⇒ they add, opposite ⇒ they cancel.
        let mut nets = Vec::new();
        for h in [[1.0, -1.0, 1.0], [1.0, 1.0, -1.0]] {
            let train = triple(h);
            let mut d = Vec::new();
            train_dyn(&train, &bcfg(true), &mut d);
            let Some((tail, t)) = body_time(&train, &d) else { continue };
            let mem = body_members(&train, &d, tail, t);
            let psis: Vec<f64> = mem[1..].iter().map(|&j| d[j].link.at(t).0).collect();
            let (psi, _) = d[tail].body.at(t);
            let same = train[mem[0]].params.handedness == train[mem[1]].params.handedness;
            let expect = if same { psis[0] + psis[1] } else { psis[0] - psis[1] };
            assert!((psi / expect - 1.0).abs() < 1e-5, "{:?}: {} vs {}", h, psi, expect);
            // Field sense at the front pole = sign(ψ_net) × the front rope's.
            let root = mem[0];
            let e = d[root].frame.e_dir;
            let dr = d[root].dbm.apex_km(t - train[root].t_launch_s);
            let sr = sigma_apex_km(train[root].params.sigma_1au_au * AU_KM, dr, train[root].params.n_sigma);
            let delta = (psi.abs() / d[tail].body.at(t).1).min(sr);
            let b = body_envelope_field(&train, &d, tail, t, scale(e, dr + sr + 0.5 * delta)).expect("in the sleeve");
            let tp = d[root].frame.e_p;
            // At the apex the axis tangent is −ê_p and the outward normal ê_dir.
            let pair_sense = cross(scale(tp, -1.0), e); // t̂ × n̂ at the front pole
            let s = dot(b, pair_sense).signum();
            assert_eq!(s, psi.signum() * train[root].params.handedness, "{:?}", h);
            nets.push((same, psi));
        }
        assert!(nets.iter().any(|x| x.0) && nets.iter().any(|x| !x.0), "both cases formed bodies: {:?}", nets);
    }

    // ── §23 axis half-angle ──────────────────────────────────────────────────

    fn narrow(alpha: f64) -> RopeParams {
        RopeParams { axis_half_deg: alpha, ..Default::default() }
    }

    #[test]
    fn axis_half_angle_legs_leave_the_sun_radially_at_alpha_and_meet_at_the_apex() {
        let f = Frame::new(0.0, 0.0, 0.0);
        let d = AU_KM;
        for alpha in [20.0_f64, 35.0, 60.0] {
            let (apex, t_apex) = axis_curve(&f, d, alpha, core::f64::consts::PI);
            assert!((apex[0] - d).abs() < 1e-6 * d && apex[1].abs() < 1e-6 * d, "apex at d·ê_dir");
            // Apex tangent −ê_p, as on the circle (§3).
            assert!((dot(t_apex, f.e_p) + 1.0).abs() < 1e-9);
            // Close to the Sun the axis lies along the ray at ±α and points along it.
            let (p0, t0) = axis_curve(&f, d, alpha, 1e-4);
            let ang = dot(p0, f.e_p).atan2(dot(p0, f.e_dir)).to_degrees();
            assert!((ang - alpha).abs() < 1e-2, "leg at +α: {ang} vs {alpha}");
            let radial = dot(t0, scale(p0, 1.0 / norm(p0)));
            assert!(radial > 0.999999, "the leg leaves radially: {radial}");
            let (p1, _) = axis_curve(&f, d, alpha, core::f64::consts::TAU - 1e-4);
            let ang1 = dot(p1, f.e_p).atan2(dot(p1, f.e_dir)).to_degrees();
            assert!((ang1 + alpha).abs() < 1e-2, "leg at −α");
        }
        // NEGATIVE CONTROL: the §3 circle's legs leave at 90°, perpendicular to ê_dir.
        let (p0, _) = axis_curve(&f, d, 90.0, 1e-4);
        let ang = dot(p0, f.e_p).atan2(dot(p0, f.e_dir)).to_degrees();
        assert!((ang - 90.0).abs() < 1e-2, "{ang}");
    }

    #[test]
    fn axis_half_angle_tends_to_the_circle() {
        // α → 90°: the iterated nearest point agrees with the closed form.
        let f = Frame::new(12.0, -7.0, 33.0);
        let d = 0.8 * AU_KM;
        let mut rng = 12345u64;
        let mut next = || {
            rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((rng >> 11) as f64) / ((1u64 << 53) as f64)
        };
        for _ in 0..400 {
            let psi = 0.4 + 5.4 * next();
            let (a, t) = axis_curve(&f, d, 90.0, psi);
            let off = 0.05 * d * (next() - 0.5);
            let side = cross(t, f.n_hat);
            let p = add3(a, scale(side, off), scale(f.n_hat, 0.03 * d * (next() - 0.5)));
            let c = axis_point(&f, d, 90.0, p).unwrap();
            let n = axis_point(&f, d, 89.9999, p).unwrap();
            assert!((c.s - n.s).abs() < 1e-5 * d, "s {} vs {}", c.s, n.s);
            assert!((c.psi - n.psi).abs() < 1e-4, "psi {} vs {}", c.psi, n.psi);
        }
    }

    #[test]
    fn axis_point_finds_the_nearest_axis_point() {
        // Against a brute-force scan of the curve, for points scattered
        // round the rope (both legs, the nose, between the legs).
        let f = Frame::new(0.0, 0.0, 20.0);
        let d = AU_KM;
        let mut rng = 987u64;
        let mut next = || {
            rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((rng >> 11) as f64) / ((1u64 << 53) as f64)
        };
        for alpha in [25.0_f64, 45.0, 70.0] {
            let mut worst = 0.0_f64;
            let mut unrefined = 0.0_f64;
            for _ in 0..300 {
                let psi = 0.5 + 5.28 * next();
                let (a, t) = axis_curve(&f, d, alpha, psi);
                let side = cross(t, f.n_hat);
                let p = add3(a, scale(side, 0.12 * d * (next() - 0.5)), scale(f.n_hat, 0.05 * d * (next() - 0.5)));
                let got = axis_point(&f, d, alpha, p).unwrap();
                let mut best = f64::INFINITY;
                for i in 0..=40000 {
                    let (q, _) = axis_curve(&f, d, alpha, core::f64::consts::TAU * i as f64 / 40000.0);
                    let dd = (p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2);
                    best = best.min(dd);
                }
                worst = worst.max((got.s - best.sqrt()).abs() / d);
                // NEGATIVE CONTROL: the axis point at p's own polar angle, unrefined.
                let k = 90.0 / alpha;
                let th = dot(p, f.e_p).atan2(dot(p, f.e_dir)).clamp(-(alpha.to_radians()), alpha.to_radians());
                let (q, _) = axis_curve(&f, d, alpha, core::f64::consts::PI - 2.0 * k * th);
                let s0 = ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt();
                unrefined = unrefined.max((s0 - best.sqrt()).abs() / d);
            }
            assert!(worst < 2e-5, "α {alpha}: nearest-point error {worst} of d");
            assert!(unrefined > 50.0 * worst.max(1e-7), "α {alpha}: the unrefined guess must be worse ({unrefined})");
        }
    }

    #[test]
    fn axis_length_factor_is_the_arc_length() {
        assert_eq!(axis_length_factor(90.0), 1.0);
        for alpha in [15.0_f64, 30.0, 45.0, 75.0, 89.0] {
            let f = Frame::new(0.0, 0.0, 0.0);
            let n = 200000;
            let mut len = 0.0;
            let mut prev = axis_curve(&f, 1.0, alpha, 0.0).0;
            for i in 1..=n {
                let q = axis_curve(&f, 1.0, alpha, core::f64::consts::TAU * i as f64 / n as f64).0;
                len += ((q[0] - prev[0]).powi(2) + (q[1] - prev[1]).powi(2) + (q[2] - prev[2]).powi(2)).sqrt();
                prev = q;
            }
            let want = len / core::f64::consts::PI;
            let got = axis_length_factor(alpha);
            assert!((got - want).abs() < 1e-6, "α {alpha}: {got} vs {want}");
            assert!(got < 1.0);
        }
    }

    #[test]
    fn a_narrow_rope_misses_the_far_flank_the_circle_reaches() {
        // An observer 55° from the launch direction at 1 AU. The circle's
        // axis r = d·cos θ sweeps over EVERY direction within 90°, so it is
        // crossed eventually; a 30° rope never comes near it.
        let obs = observer_pos(1.0, 55.0, 0.0);
        let hit = |alpha: f64| {
            let p = narrow(alpha);
            let f = Frame::new(p.lon_deg, p.lat_deg, p.tilt_deg);
            (0..600).any(|i| field_at(&p, &f, i as f64 * 1800.0, obs).inside)
        };
        assert!(!hit(30.0), "a 30° rope must miss an observer 55° off");
        assert!(hit(90.0), "NEGATIVE CONTROL: the circle reaches it");
        // And the nose is unchanged: head-on, both are crossed.
        let nose = observer_pos(1.0, 0.0, 0.0);
        for alpha in [30.0, 90.0] {
            let p = narrow(alpha);
            let f = Frame::new(0.0, 0.0, 0.0);
            assert!((0..600).any(|i| field_at(&p, &f, i as f64 * 1800.0, nose).inside));
        }
    }

    #[test]
    fn a_narrow_rope_has_the_circles_field_on_its_apex_axis_and_more_twist_per_length() {
        let t = 2.0 * 86400.0;
        let c = narrow(90.0);
        let n = narrow(30.0);
        let f = Frame::new(0.0, 0.0, 0.0);
        let d = c.dbm().apex_km(t);
        let apex = scale(f.e_dir, d);
        let (bc, bn) = (field_at(&c, &f, t, apex), field_at(&n, &f, t, apex));
        assert!(bc.inside && bn.inside);
        for i in 0..3 {
            assert!((bc.b[i] - bn.b[i]).abs() < 1e-9 * norm(bc.b).max(1.0), "apex axis field {:?} vs {:?}", bc.b, bn.b);
        }
        // Off axis at the apex: the SAME turns on a shorter axis ⇒ a larger
        // poloidal share (Gold–Hoyle B_φ/B_z = T·s, T ∝ 1/length).
        let off = add3(apex, scale(f.n_hat, 0.02 * AU_KM), [0.0; 3]);
        let (oc, on) = (field_at(&c, &f, t, off), field_at(&n, &f, t, off));
        let ratio = |b: V3| (dot(b, f.e_dir).powi(2) + dot(b, f.n_hat).powi(2)).sqrt() / dot(b, f.e_p).abs();
        let want = 1.0 / axis_length_factor(30.0);
        assert!((ratio(on.b) / ratio(oc.b) - want).abs() < 1e-6, "{} vs {want}", ratio(on.b) / ratio(oc.b));
    }
}

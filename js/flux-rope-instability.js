/**
 * flux-rope-instability.js — linear ideal-MHD instability growth of a
 * heliospheric magnetic flux rope, for ANY azimuthal mode m (PURE: no DOM,
 * no fetch, no ambient time, no imports).
 *
 * WHERE THIS COMES FROM
 *   Capellas Coderque, Balmaceda & Nieves-Chinchilla (Solar Physics, 2026,
 *   doi:10.1007/s11207-026-02778-z, "Plasma Instabilities in Heliospheric
 *   Magnetic Flux Ropes: The Effect of Internal Twist and Lorentz Forces")
 *   generalise the kink (m = 1) growth-rate analysis of Florido-Llinas,
 *   Nieves-Chinchilla & Linton (Sol. Phys. 295, 118, 2020; arXiv:2007.06345)
 *   — itself the method of Linton, Longcope & Fisher (ApJ 469, 954, 1996) —
 *   to instabilities of any order, on the circular-cylindrical (CC) model of
 *   Nieves-Chinchilla et al. (ApJ 823, 27, 2016). The 2026 paper was NOT
 *   readable from the build machine (its host is egress-blocked; no arXiv
 *   preprint exists): its findings are quoted from search results only and
 *   carry `verified: 'search'` in PAPER_FINDINGS below. The 2020 paper WAS
 *   read in full, and the equations here are checked against it (below).
 *
 * THE PROBLEM (the 2020 paper §3.1, generalised to mode m)
 *   A straight cylinder of radius R, field B = Bθ(r) θ̂ + Bz(r) ẑ, uniform
 *   density ρ, INCOMPRESSIBLE displacement ξ ∝ exp(i(mθ + kz)) e^{γt}, a FREE
 *   boundary (no wall) and field-free plasma of the same density outside —
 *   the heliospheric case. With λ = ρ γ² (= −ρω²; Heaviside units, μ0 = 1),
 *   F = k Bz + m Bθ / r, D = λ + F², M = m² + k² r², the radial displacement
 *   obeys the self-adjoint Euler–Lagrange equation (f ξ')' = g ξ with
 *
 *     f = r³ D / M
 *     g = r D [1 + (k²r² − m²)/M²] − k² r² (|B|²)'/M
 *         − 2 k² r [Bθ² (m² − k²r²) + 2 k m r Bθ Bz] / M²
 *         − 4 k² r Bθ² F² / (M D)
 *
 *   and the boundary (continuity of total pressure across r = R, the outside
 *   pressure perturbation ∝ K_m(|k| r)) is the dispersion function
 *
 *     𝔇(λ) = R D ξ'(R) + [λ + k²|B(R)|² + λ M K_m(κ)/(κ·(−K_m'(κ)))] ξ(R),
 *            κ = |k| R.
 *
 *   An unstable mode is a root λ > 0 of 𝔇; its growth rate is γ = √(λ/ρ).
 *   These were DERIVED here symbolically (sympy, from the linearised
 *   incompressible momentum equation; scripts are not shipped — the gate is
 *   below) and REDUCE EXACTLY to the 2020 paper's eqs. 10–11 at m = 1: f is
 *   theirs letter for letter, g equals theirs identically once their
 *   −(2Bϕ²/r)[… − 1 + 2(r²λ + k²r²By² − Bϕ²)/((1+k²r²)…)] group is expanded,
 *   and 𝔇 is their eq. 11 with (1+k²R²)K₁/(|k|RK₀+K₁) = M K₁/(κ(−K₁')).
 *   `tests/flux-rope-instability.mjs` checks the identity numerically.
 *
 * UNITS
 *   Everything is dimensionless on the rope's own scales: r̄ = r/R,
 *   B̃ = B/B₀ (B₀ = the axial field on the axis), k̃ = kR, λ̃ = λR²/B₀².
 *   The physical growth rate is γ = √λ̃ · v_A0 / R with v_A0 = B₀/√(μ0 ρ).
 *
 * WHAT THIS MEASURED (pinned in tests/flux-rope-instability.mjs; see
 * FLUX_ROPE_PHYSICS_SPEC.md §22)
 *   – Lundquist in a rigid wall goes unstable between α 3.165 and 3.19
 *     (Voslamber & Callebaut: 3.176); free boundary between 3.165 and 3.21
 *     (the 2020 paper: 3.2, extrapolated). The unstable k band is NARROW
 *     (Δk̃ ≈ 0.05) and sits beside the boundary resonance — a uniform
 *     0.25-step k grid steps straight over it (`kGrid`, the gate's control).
 *   – Gold–Hoyle: growth falls steeply but CONTINUOUSLY with twist
 *     (λ̃ 1.3e-2 at q 2, 1.6e-3 at q 1.2, 2e-5 at q 0.6) — the 2020 paper's
 *     q_crit = 1.2 (an exponential fitted to λ̃ ∈ 1e-10…1e-8, extrapolated)
 *     is not a zero of growth here. An infinite twisted cylinder is
 *     unstable at any twist (Kruskal–Shafranov, L → ∞), so the physical
 *     cut is the rope's LENGTH (`kAbsMin`), and growth is reported as a
 *     rate, never as a hard threshold.
 *   – Force-free ropes: the kink (m = 1) is the fastest mode. A
 *     non-force-free CC rope can have m = 2, 3 outgrow it — the 2026
 *     paper's finding, reproduced qualitatively.
 */

// ── Published anchors ────────────────────────────────────────────────────
// What each source says, and how far it was checked. `true` = read in the
// paper itself; 'search' = quoted in a search result, the paper not read.
export const PAPER_FINDINGS = Object.freeze([
    Object.freeze({
        id: 'fl2020-gh-qcrit', value: 1.2, verified: true,
        source: 'Florido-Llinas, Nieves-Chinchilla & Linton 2020, Table 2',
        claim: 'Gold–Hoyle rope kink-stable if q = TR < 1.2 (free boundary, extrapolated threshold)',
    }),
    Object.freeze({
        id: 'fl2020-lund-acrit', value: 3.2, verified: true,
        source: 'Florido-Llinas, Nieves-Chinchilla & Linton 2020, Table 2',
        claim: 'Lundquist rope kink-stable if α < 3.2 (free boundary, extrapolated threshold)',
    }),
    Object.freeze({
        id: 'vc1962-lund-wall', value: 3.176, verified: true,
        source: 'Voslamber & Callebaut 1962, as quoted by Florido-Llinas et al. 2020 §4',
        claim: 'Lundquist rope inside a perfectly conducting rigid wall is kink-unstable above α = 3.176',
    }),
    Object.freeze({
        id: 'cc2026-ff-kink', value: null, verified: 'search',
        source: 'Capellas Coderque, Balmaceda & Nieves-Chinchilla 2026 (Sol. Phys.)',
        claim: 'in force-free ropes the kink (m = 1) dominates; more twist ⇒ faster instabilities',
    }),
    Object.freeze({
        id: 'cc2026-lorentz', value: null, verified: 'search',
        source: 'Capellas Coderque, Balmaceda & Nieves-Chinchilla 2026 (Sol. Phys.)',
        claim: 'with Lorentz forces (ζ ≳ 1) elliptical (m = 2) and higher modes often grow faster than the kink; increasing ζ generally stabilises — the earlier instabilities were the twist, not the Lorentz force',
    }),
]);

// ── Equilibrium profiles (dimensionless: r̄ ∈ [0,1], B on axis = 1) ───────
// Each returns { name, at(r) → [Bθ, Bz, d|B|²/dr], forceFree }.

/** Gold–Hoyle (uniform twist T, q = T·R): the kernel's default profile. */
export function goldHoyle(q) {
    return {
        name: 'gold-hoyle', q, forceFree: true,
        at(r) {
            const u = 1 + q * q * r * r;
            const bt = q * r / u, bz = 1 / u;
            // |B|² = 1/u  ⇒  d/dr = −2 q² r / u²
            return [bt, bz, -2 * q * q * r / (u * u)];
        },
    };
}

/** Lundquist (linear force-free, ∇×B = αB with α in units of 1/R). */
export function lundquist(alpha) {
    return {
        name: 'lundquist', alpha, forceFree: true,
        at(r) {
            const x = alpha * r;
            const j0 = besselJ(0, x), j1 = besselJ(1, x);
            // |B|² = J0² + J1²; d/dr = 2α[J0·J0' + J1·J1'] with
            // J0' = −J1, J1' = J0 − J1/x  ⇒  = −2α J1²/x
            const d = x > 1e-12 ? -2 * alpha * j1 * j1 / x : 0;
            return [j1, j0, d];
        },
    };
}

/**
 * Circular-cylindrical model of Nieves-Chinchilla et al. (2016) with one
 * polynomial term each (the 2020 paper's eq. 3):
 *   Bz = 1 − r^{n+1}/τ,   Bθ = r^{m+1}/(τ C)
 * NOT force-free in general — the form the Lorentz-force studies use.
 */
export function circularCylindrical(nIdx, mIdx, tau, C) {
    return {
        name: `cc[${nIdx},${mIdx}]`, n: nIdx, m: mIdx, tau, C, forceFree: false,
        at(r) {
            const bz = 1 - Math.pow(r, nIdx + 1) / tau;
            const bt = Math.pow(r, mIdx + 1) / (tau * C);
            const dbz = -(nIdx + 1) * Math.pow(r, nIdx) / tau;
            const dbt = (mIdx + 1) * Math.pow(r, mIdx) / (tau * C);
            return [bt, bz, 2 * (bt * dbt + bz * dbz)];
        },
    };
}

// ── Special functions ────────────────────────────────────────────────────

/** J_n(x) by its power series — exact to ~1e-15 for |x| ≤ 8 (all we use). */
export function besselJ(n, x) {
    const h = x / 2;
    let term = 1;
    for (let i = 1; i <= n; i++) term *= h / i;
    let sum = term;
    const h2 = -h * h;
    for (let j = 1; j < 80; j++) {
        term *= h2 / (j * (j + n));
        sum += term;
        if (Math.abs(term) < 1e-17 * Math.abs(sum)) break;
    }
    return sum;
}

/**
 * K_ν(x) = ∫₀^∞ exp(−x cosh t) cosh(νt) dt by the trapezoid rule, which
 * converges exponentially for this analytic, rapidly decaying integrand
 * (step 0.02 is exact to double precision for x ≥ 1e-3, gated).
 */
export function besselK(nu, x) {
    if (!(x > 0)) return Infinity;
    const h = x < 0.05 ? 0.005 : 0.02;
    let sum = 0.5 * Math.exp(-x);
    for (let i = 1; i < 200000; i++) {
        const t = i * h;
        const ch = Math.cosh(t);
        const e = x * ch;
        if (e > 745) break;
        const v = Math.exp(-e) * Math.cosh(nu * t);
        sum += v;
        if (v < 1e-18 * sum && e > 40) break;
    }
    return sum * h;
}

/** The exterior factor M K_m(κ)/(κ(−K_m'(κ))), with K_m' = −(K_{m−1}+K_{m+1})/2. */
function exteriorFactor(mm, k, R = 1) {
    const kap = Math.abs(k) * R;
    const km = besselK(mm, kap);
    const kp = 0.5 * (besselK(mm - 1, kap) + besselK(mm + 1, kap)); // = −K_m'
    const M = mm * mm + k * k * R * R;
    return M * km / (kap * kp);
}

// ── The Euler–Lagrange coefficients ──────────────────────────────────────

/** f, g, F, D at radius r for mode m, wavenumber k, eigenvalue λ. */
export function coefficients(profile, mm, k, lam, r) {
    const [bt, bz, db2] = profile.at(r);
    const F = k * bz + mm * bt / r;
    const D = lam + F * F;
    const M = mm * mm + k * k * r * r;
    const f = r * r * r * D / M;
    const g = r * D * (1 + (k * k * r * r - mm * mm) / (M * M))
        - k * k * r * r * db2 / M
        - 2 * k * k * r * (bt * bt * (mm * mm - k * k * r * r) + 2 * k * mm * r * bt * bz) / (M * M)
        - 4 * k * k * r * bt * bt * F * F / (M * D);
    return { f, g, F, D, bt, bz };
}

/**
 * The 2020 paper's eqs. 10's f and g at m = 1, transcribed as printed
 * (their By ↔ our Bz, Bϕ ↔ Bθ). Kept ONLY so the gate can prove the general
 * form reduces to it — never used in a solve.
 */
export function coefficientsFL2020(profile, k, lam, r) {
    const [bphi, by, db2] = profile.at(r);
    const F = k * by + bphi / r;
    const D = lam + F * F;
    const kr2 = k * k * r * r, M = 1 + kr2;
    const f = r * r * r * D / M;
    // The PDF's text layer garbles the layout of g; this is the reading in
    // which every printed group appears once:
    //   g = k²r²/(1+k²r²)·[ r(λ+F²) − d|B|²/dr − (2Bϕ²/r)(2F²/(λ+F²) − 1) ]
    //       + 2k²r (r²λ + k²r²By² − Bϕ²)/(1+k²r²)²
    const g = (kr2 / M) * (r * D - db2 - (2 * bphi * bphi / r) * (2 * F * F / D - 1))
        + 2 * k * k * r * (r * r * lam + kr2 * by * by - bphi * bphi) / (M * M);
    return { f, g };
}

// ── Integration: (f ξ')' = g ξ, y = [ξ, P = f ξ'] ─────────────────────────

const R0 = 1e-3;

function startValues(profile, mm, k, lam) {
    // Regular solution ξ ~ r^{m−1}: ξ(0) = 1, ξ'(0) = 0 for m = 1.
    const { f } = coefficients(profile, mm, k, lam, R0);
    if (mm === 1) return [1, 0];
    return [Math.pow(R0, mm - 1), f * (mm - 1) * Math.pow(R0, mm - 2)];
}

function rhs(profile, mm, k, lam, r, y) {
    const { f, g } = coefficients(profile, mm, k, lam, r);
    return [y[1] / f, g * y[0]];
}

/**
 * Dormand–Prince 5(4) with error control, r from R0 to 1. Returns
 * { xi, P, f, D, bt, bz } at r = 1, or null if the step size collapsed.
 */
export function integrate(profile, mm, k, lam, { rtol = 1e-8, atol = 1e-14, record = null } = {}) {
    let r = R0, y = startValues(profile, mm, k, lam);
    let h = 1e-3;
    // `record` (optional, additive): an array that receives [r, ξ, P] at the
    // start and after every accepted step, rescaled with the solution so the
    // samples stay ONE function (eigenmode() below). Unused ⇒ unchanged.
    if (record) record.push([r, y[0], y[1]]);
    const a21 = 1 / 5, a31 = 3 / 40, a32 = 9 / 40,
        a41 = 44 / 45, a42 = -56 / 15, a43 = 32 / 9,
        a51 = 19372 / 6561, a52 = -25360 / 2187, a53 = 64448 / 6561, a54 = -212 / 729,
        a61 = 9017 / 3168, a62 = -355 / 33, a63 = 46732 / 5247, a64 = 49 / 176, a65 = -5103 / 18656,
        b1 = 35 / 384, b3 = 500 / 1113, b4 = 125 / 192, b5 = -2187 / 6784, b6 = 11 / 84,
        e1 = 71 / 57600, e3 = -71 / 16695, e4 = 71 / 1920, e5 = -17253 / 339200, e6 = 22 / 525, e7 = -1 / 40;
    const fn = (rr, yy) => rhs(profile, mm, k, lam, rr, yy);
    let k1 = fn(r, y);
    for (let it = 0; it < 200000 && r < 1; it++) {
        if (r + h > 1) h = 1 - r;
        const y2 = [y[0] + h * a21 * k1[0], y[1] + h * a21 * k1[1]];
        const k2 = fn(r + h / 5, y2);
        const y3 = [y[0] + h * (a31 * k1[0] + a32 * k2[0]), y[1] + h * (a31 * k1[1] + a32 * k2[1])];
        const k3 = fn(r + 3 * h / 10, y3);
        const y4 = [y[0] + h * (a41 * k1[0] + a42 * k2[0] + a43 * k3[0]), y[1] + h * (a41 * k1[1] + a42 * k2[1] + a43 * k3[1])];
        const k4 = fn(r + 4 * h / 5, y4);
        const y5 = [y[0] + h * (a51 * k1[0] + a52 * k2[0] + a53 * k3[0] + a54 * k4[0]),
            y[1] + h * (a51 * k1[1] + a52 * k2[1] + a53 * k3[1] + a54 * k4[1])];
        const k5 = fn(r + 8 * h / 9, y5);
        const y6 = [y[0] + h * (a61 * k1[0] + a62 * k2[0] + a63 * k3[0] + a64 * k4[0] + a65 * k5[0]),
            y[1] + h * (a61 * k1[1] + a62 * k2[1] + a63 * k3[1] + a64 * k4[1] + a65 * k5[1])];
        const k6 = fn(r + h, y6);
        const yn = [y[0] + h * (b1 * k1[0] + b3 * k3[0] + b4 * k4[0] + b5 * k5[0] + b6 * k6[0]),
            y[1] + h * (b1 * k1[1] + b3 * k3[1] + b4 * k4[1] + b5 * k5[1] + b6 * k6[1])];
        const k7 = fn(r + h, yn);
        let err = 0;
        for (let c = 0; c < 2; c++) {
            const ec = h * (e1 * k1[c] + e3 * k3[c] + e4 * k4[c] + e5 * k5[c] + e6 * k6[c] + e7 * k7[c]);
            const sc = atol + rtol * Math.max(Math.abs(y[c]), Math.abs(yn[c]));
            err = Math.max(err, Math.abs(ec) / sc);
        }
        if (!Number.isFinite(err)) { h *= 0.25; if (h < 1e-14) return null; continue; }
        if (err <= 1) {
            r += h; y = yn; k1 = k7;
            // Rescale: only ξ(R)'s RATIO to P(R) matters, so overflow is avoidable.
            const s = Math.max(Math.abs(y[0]), Math.abs(y[1]));
            if (s > 1e100) {
                y = [y[0] / s, y[1] / s]; k1 = [k1[0] / s, k1[1] / s];
                if (record) for (const e of record) { e[1] /= s; e[2] /= s; }
            }
            if (record) record.push([r, y[0], y[1]]);
        }
        h *= Math.min(5, Math.max(0.2, 0.9 * Math.pow(err || 1e-10, -0.2)));
        if (h < 1e-14) return null;
    }
    const c = coefficients(profile, mm, k, lam, 1);
    return { xi: y[0], P: y[1], ...c };
}

/**
 * The dispersion function 𝔇(λ) at r = R = 1, normalised by |ξ| + |Dξ'| so
 * it is bounded. `boundary: 'free'` (default, heliospheric) or 'wall'
 * (ξ(R) = 0, the tokamak / Voslamber–Callebaut case).
 */
export function dispersion(profile, mm, k, lam, { boundary = 'free' } = {}) {
    const s = integrate(profile, mm, k, lam);
    if (!s) return NaN;
    const dxi = s.P / s.f;            // ξ'(R)
    if (boundary === 'wall') return s.xi / (Math.abs(s.xi) + Math.abs(s.D * dxi) + 1e-300);
    const B2 = s.bt * s.bt + s.bz * s.bz;
    const val = s.D * dxi + (lam + k * k * B2 + lam * exteriorFactor(mm, k)) * s.xi;
    return val / (Math.abs(s.xi) + Math.abs(s.D * dxi) + 1e-300);
}

// ── Root finding ─────────────────────────────────────────────────────────

function brent(fn, a, b, fa, fb, tol = 1e-14) {
    let c = a, fc = fa, d = b - a, e = d;
    for (let i = 0; i < 200; i++) {
        if (fb * fc > 0) { c = a; fc = fa; d = e = b - a; }
        if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
        const tol1 = 2e-16 * Math.abs(b) + tol / 2, xm = (c - b) / 2;
        if (Math.abs(xm) <= tol1 || fb === 0) return b;
        if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
            let p, q, r;
            const s = fb / fa;
            if (a === c) { p = 2 * xm * s; q = 1 - s; } else {
                q = fa / fc; r = fb / fc;
                p = s * (2 * xm * q * (q - r) - (b - a) * (r - 1));
                q = (q - 1) * (r - 1) * (s - 1);
            }
            if (p > 0) q = -q; else p = -p;
            if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) { e = d; d = p / q; } else { d = xm; e = d; }
        } else { d = xm; e = d; }
        a = b; fa = fb;
        b += Math.abs(d) > tol1 ? d : (xm > 0 ? tol1 : -tol1);
        fb = fn(b);
    }
    return b;
}

/**
 * Largest unstable eigenvalue λ̃ > 0 at fixed (m, k), or 0 if none in
 * [lamMin, lamMax]. Scans log λ downward and takes the FIRST sign change of
 * a CONTINUOUS crossing (a change through a jump larger than `jumpMax`
 * — the normalised 𝔇 is bounded by ~1 — is treated as a pole and skipped).
 */
export function largestEigenvalue(profile, mm, k, {
    lamMax = 200, lamMin = 1e-8, nScan = 64, boundary = 'free',
} = {}) {
    const fn = (l) => dispersion(profile, mm, k, l, { boundary });
    const la = Math.log(lamMax), lb = Math.log(lamMin);
    let prevL = lamMax, prevV = fn(prevL);
    for (let i = 1; i <= nScan; i++) {
        const l = Math.exp(la + (lb - la) * i / nScan);
        const v = fn(l);
        if (Number.isFinite(v) && Number.isFinite(prevV) && v * prevV < 0) {
            const root = brent(fn, l, prevL, v, prevV, l * 1e-10);
            return root;
        }
        prevL = l; prevV = v;
    }
    return 0;
}

/**
 * The wavenumbers where the mode can be near-resonant, F(r) = 0 for some
 * r ∈ (0, R]: k = −m Bθ/(r Bz). Ideal instabilities of a twisted rope live
 * in a NARROW band beside this set — measured: a 0.25-wide k grid stepped
 * straight over the Lundquist band and put the wall threshold at 3.22
 * instead of Voslamber & Callebaut's 3.176 (the gate keeps that coarse grid
 * as its negative control). Returns [lo, hi] padded on both sides.
 */
export function resonantBand(profile, mm, { kCap = 40 } = {}) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i <= 400; i++) {
        const r = i / 400;
        const [bt, bz] = profile.at(r);
        if (Math.abs(bz) < 1e-9) { lo = -kCap; hi = kCap; break; }
        const kr = -mm * bt / (r * bz);
        lo = Math.min(lo, kr); hi = Math.max(hi, kr);
    }
    const pad = 0.4 * Math.max(Math.abs(lo), Math.abs(hi)) + 0.3;
    return [Math.max(-kCap, lo - pad), Math.min(kCap, hi + pad)];
}

/**
 * The k grid a mode is searched on: a DENSE cluster beside the boundary
 * resonance k_R = −m Bθ(R)/(R Bz(R)) — where every free-boundary band found
 * here sits (Lundquist α = 3.2: k 0.81–0.86 against k_R = 0.816; Gold–Hoyle
 * q = 1: −0.97…−0.77 against k_R = −1) — plus a coarse uniform sweep of
 * the resonant band for anything else. An internal mode narrower than the
 * coarse step can still be missed; the header says so.
 */
export function kGrid(profile, mm, { nCluster = 90, nCoarse = 48, kMin, kMax, kAbsMin = 0 } = {}) {
    if (kMin === undefined || kMax === undefined) {
        const [lo, hi] = resonantBand(profile, mm, { kCap: 12 });
        kMin = kMin ?? lo; kMax = kMax ?? hi;
    }
    const ks = [];
    for (let i = 0; i < nCoarse; i++) ks.push(kMin + (kMax - kMin) * (i + 0.5) / nCoarse);
    const [bt, bz] = profile.at(1);
    const kR = Math.abs(bz) > 1e-9 ? -mm * bt / bz : Infinity;
    // A boundary resonance past |k̃| = 12m is a rope whose edge field is
    // almost purely azimuthal (Lundquist at ασ = 2.405): its band is not
    // there, and an ODE at |k̃| ~ 1e5 is all stiffness — skip the cluster.
    if (Math.abs(kR) <= 12 * mm) {
        for (let i = 0; i < nCluster; i++) ks.push(kR * (0.45 + 0.75 * i / (nCluster - 1)));
    }
    return ks.filter((k) => Math.abs(k) > Math.max(1e-4, kAbsMin)).sort((x, y) => x - y);
}

/**
 * The fastest mode m over wavenumbers (kGrid, then golden section around
 * the best point). Returns { lam, k, growth: √λ̃ } (growth in v_A0/R).
 * `kAbsMin` excludes wavelengths that do not fit in a FINITE rope:
 * |k̃| ≥ 2πR/L. An infinite twisted cylinder always has an unstable long
 * wavelength (the Kruskal–Shafranov limit read for L → ∞), so without it
 * "is this rope kink-unstable" has the answer yes at any twist.
 */
export function fastestGrowth(profile, mm, {
    kMin, kMax, nCluster, nCoarse, kAbsMin = 0, boundary = 'free', lamMin = 1e-8,
} = {}) {
    const ks = kGrid(profile, mm, { kMin, kMax, nCluster, nCoarse, kAbsMin });
    const nK = ks.length;
    if (!nK) return { lam: 0, k: NaN, growth: 0 };
    const ev = (k) => (Math.abs(k) < Math.max(1e-4, kAbsMin) ? 0 : largestEigenvalue(profile, mm, k, { boundary, lamMin }));
    let best = { lam: 0, k: NaN }, bestI = -1;
    const lams = ks.map(ev);
    lams.forEach((l, i) => { if (l > best.lam) { best = { lam: l, k: ks[i] }; bestI = i; } });
    if (bestI < 0) return { lam: 0, k: NaN, growth: 0 };
    let a = ks[Math.max(0, bestI - 1)], b = ks[Math.min(nK - 1, bestI + 1)];
    const gr = (Math.sqrt(5) - 1) / 2;
    let c = b - gr * (b - a), d = a + gr * (b - a), fc = ev(c), fd = ev(d);
    for (let i = 0; i < 16; i++) {
        if (fc > fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = ev(c); } else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = ev(d); }
    }
    for (const [l, k] of [[fc, c], [fd, d]]) if (l > best.lam) best = { lam: l, k };
    return { lam: best.lam, k: best.k, growth: Math.sqrt(best.lam) };
}

/**
 * The radial eigenfunction ξ(r) of mode m at (k, λ) — what an unstable mode
 * LOOKS like. Integrates the same Euler–Lagrange ODE once, recording every
 * accepted step, and resamples it on `n` uniform radii with cubic Hermite
 * interpolation (ξ' = P/f from the ODE itself, so the interpolant carries
 * the solution's own slope). Normalised to max |ξ| = 1 with the sign that
 * makes ξ(R) ≥ 0.
 *
 * Meaning, to first order in the amplitude ε: the flux surface of radius r
 * is displaced radially by ε ξ(r) cos(mθ + kz) — so a cross-section is the
 * nested circles shifted (m = 1) or squeezed (m = 2) by ε ξ(r), and the
 * rope's boundary is r = R + ε ξ(R) cos(mθ + kz). The tangential part of the
 * displacement slides points ALONG each surface and does not change its
 * shape at first order, which is why ξ_r alone draws the deformed rope.
 *
 * Returns { r, xi, nodes, residual, twoSided, rMatch, joinSlope } — `nodes` the sign changes of ξ inside
 * (0, R) (the fastest mode is the nodeless one), `residual` the normalised
 * dispersion 𝔇 at λ (≈ 0 when λ is an eigenvalue — the caller's check).
 */
export function eigenmode(profile, mm, k, lam, { n = 49, boundary = 'free', twoSided = 'auto' } = {}) {
    const rec = [];
    // Tight tolerance: the samples are drawn, and Hermite between adaptive
    // steps is only as good as the step density (rtol 1e-8 left 2e-5).
    const end = integrate(profile, mm, k, lam, { record: rec, rtol: 1e-11, atol: 1e-16 });
    if (!end || rec.length < 2) return null;
    const residual = dispersion(profile, mm, k, lam, { boundary });
    // A sharply LOCALISED mode (m ≥ 2 at high twist, measured) makes 𝔇 a
    // near-step in λ: λ is pinned to ~1e-6 but the outward shot at that λ
    // still carries the solution that GROWS toward the edge, and the drawn
    // ξ(r) rises again at r → R (an artefact — the residual says so). Then
    // shoot from BOTH ends: outward from the axis to the mode's peak, inward
    // from the free-boundary condition at R, joined in value at the peak.
    const useTwo = boundary === 'free' && (twoSided === true || (twoSided === 'auto' && !(Math.abs(residual) < 1e-6)));
    let joinSlope = null, rMatch = null;
    if (useTwo) {
        const two = twoSidedShot(profile, mm, k, lam, rec);
        if (two) { rec.length = 0; rec.push(...two.rec); joinSlope = two.joinSlope; rMatch = two.rMatch; }
    }
    const rs = new Float64Array(n), xs = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
        const r = R0 + (1 - R0) * i / (n - 1);
        while (j < rec.length - 2 && rec[j + 1][0] < r) j++;
        const [r0, x0, p0] = rec[j], [r1, x1, p1] = rec[j + 1];
        const hh = r1 - r0, t = hh > 0 ? Math.min(1, Math.max(0, (r - r0) / hh)) : 0;
        const d0 = p0 / coefficients(profile, mm, k, lam, r0).f;
        const d1 = p1 / coefficients(profile, mm, k, lam, r1).f;
        const t2 = t * t, t3 = t2 * t;
        rs[i] = r;
        xs[i] = (2 * t3 - 3 * t2 + 1) * x0 + (t3 - 2 * t2 + t) * hh * d0
            + (-2 * t3 + 3 * t2) * x1 + (t3 - t2) * hh * d1;
    }
    let mx = 0;
    for (const v of xs) mx = Math.max(mx, Math.abs(v));
    const sgn = xs[n - 1] < 0 ? -1 : 1;
    for (let i = 0; i < n; i++) xs[i] = sgn * xs[i] / (mx || 1);
    let nodes = 0;
    for (let i = 1; i < n - 1; i++) if (xs[i] * xs[i + 1] < 0) nodes++;
    return { m: mm, k, lam, r: rs, xi: xs, nodes, residual, twoSided: useTwo && rMatch != null, rMatch, joinSlope };
}

/**
 * The inward half of a two-sided shot (eigenmode, above). `rec` is the
 * outward record [r, ξ, P]; the join is its FIRST local maximum of |ξ|
 * (the mode's peak, before any edge-growing contamination). Inward: fixed-
 * step RK4 from r = 1 with ξ(1) = 1 and P(1) = f ξ'(1) from the free
 * boundary, D ξ'(R) = −[λ + k²|B|² + λ M K_m/(κ(−K_m'))] ξ(R) — the
 * condition 𝔇 = 0 itself. Returns the joined record, or null.
 */
function twoSidedShot(profile, mm, k, lam, rec) {
    let j = 1;
    while (j < rec.length - 1 && Math.abs(rec[j + 1][1]) >= Math.abs(rec[j][1])) j++;
    if (j >= rec.length - 2) return null;                      // monotone: nothing to fix
    const rm = rec[j][0], xm = rec[j][1];
    const c1 = coefficients(profile, mm, k, lam, 1);
    const B2 = c1.bt * c1.bt + c1.bz * c1.bz;
    const dxi1 = -(lam + k * k * B2 + lam * exteriorFactor(mm, k)) / c1.D;
    let y = [1, c1.f * dxi1];
    const N = 6000, h = (1 - rm) / N;
    const fn = (rr, yy) => rhs(profile, mm, k, lam, rr, yy);
    const inward = [[1, y[0], y[1]]];
    let r = 1;
    for (let i = 0; i < N; i++) {
        const k1 = fn(r, y);
        const k2 = fn(r - h / 2, [y[0] - h / 2 * k1[0], y[1] - h / 2 * k1[1]]);
        const k3 = fn(r - h / 2, [y[0] - h / 2 * k2[0], y[1] - h / 2 * k2[1]]);
        const k4 = fn(r - h, [y[0] - h * k3[0], y[1] - h * k3[1]]);
        y = [y[0] - h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
            y[1] - h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])];
        r = 1 - (i + 1) * h;
        if (!Number.isFinite(y[0]) || !Number.isFinite(y[1])) return null;
        if (i % 20 === 19 || i === N - 1) inward.push([r, y[0], y[1]]);
    }
    const sc = xm / (y[0] || 1e-300);
    // How well the two halves meet in SLOPE (they meet in value by
    // construction): |ΔP| on the scale f ξ / r at the join.
    const fm = coefficients(profile, mm, k, lam, rm).f;
    const joinSlope = Math.abs(rec[j][2] - y[1] * sc) / (Math.abs(fm * xm / rm) + 1e-300);
    const out = rec.slice(0, j + 1);
    for (let i = inward.length - 2; i >= 0; i--) out.push([inward[i][0], inward[i][1] * sc, inward[i][2] * sc]);
    return { rec: out, rMatch: rm, joinSlope };
}

/** Growth of modes 1…mMax; `dominant` is the fastest. */
export function modeSpectrum(profile, { mMax = 3, boundary = 'free', ...opts } = {}) {
    const modes = [];
    for (let mm = 1; mm <= mMax; mm++) {
        modes.push({ m: mm, ...fastestGrowth(profile, mm, { boundary, ...opts }) });
    }
    const dominant = modes.reduce((a, b) => (b.lam > a.lam ? b : a));
    return { modes, dominant: dominant.lam > 0 ? dominant.m : null };
}

/**
 * Marginal parameter by bisection: the smallest p in [lo, hi] at which
 * `make(p)` has a mode-m root λ̃ ≥ lamFloor. `lamFloor` IS the definition of
 * "unstable" here (a growth time of 1/√lamFloor Alfvén times) and every
 * caller passes it explicitly — a threshold without one is meaningless,
 * because the growth rate falls continuously (see the header).
 */
export function marginal(make, mm, lo, hi, { lamFloor, boundary = 'free', kMin, kMax, nCluster, nCoarse, iters = 22 } = {}) {
    if (!(lamFloor > 0)) throw new Error('marginal: lamFloor is required');
    const unstable = (p) => fastestGrowth(make(p), mm, { boundary, kMin, kMax, nCluster, nCoarse, lamMin: lamFloor * 0.5 }).lam >= lamFloor;
    if (unstable(lo)) return lo;
    if (!unstable(hi)) return NaN;
    for (let i = 0; i < iters; i++) {
        const mid = 0.5 * (lo + hi);
        if (unstable(mid)) hi = mid; else lo = mid;
    }
    return 0.5 * (lo + hi);
}

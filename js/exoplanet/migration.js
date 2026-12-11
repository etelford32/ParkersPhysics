// js/exoplanet/migration.js — F3: where the planet formed, and how it drifted to where it is (PURE).
//
// A planet embedded in a gas disk exchanges angular momentum with it and
// drifts inward while the gas lasts (formation.js `DISK.gasMyr`, the SAME
// linear decline the history draws). Two regimes:
//
//   * TYPE I (a planet too small to open a gap): Tanaka, Takeuchi & Ward
//     2002's isothermal rate,
//         τ_I = (2.7 + 1.1β)⁻¹ · (M*/m) · (M*/(Σ a²)) · (h/a)² · Ω⁻¹,
//     on a minimum-mass disk Σ = Σ₁ (a/AU)^−β, β = 3/2, scaled with the
//     star's mass, h/a from a passive disk ∝ a^¼ L^⅛ M*^−½. Taken at face
//     value this drags Earth-mass bodies into their star in ~10⁵ yr — the
//     long-known "type I problem" — so the rate carries an efficiency
//     `C_TYPE_I` (assumed, as population-synthesis models do), disclosed.
//   * TYPE II (a planet that opens a gap — Crida et al. 2006's criterion): it
//     rides the disk's viscous inflow, τ_II = 1/(α (h/a)² Ω), α = `ALPHA`
//     (assumed), slowed once the planet outweighs the local disk.
//
// THE CATALOGUE IS NEVER MOVED: the kernel integrates the drift BACKWARD in
// time from today's orbit at the moment the gas is gone, so migration always
// ends where the catalogue says the planet is; what it decides is where the
// planet STARTED — inside or beyond the snow line (accretion.js), which is
// what sets the water it was built with. The planet's mass grows as
// formation.js assembles it, so a young embryo hardly drifts.
//
// Resonances: adjacent planets whose period ratio sits within `RES_TOL` of a
// first- or second-order commensurability are reported as a likely CAPTURE
// during convergent migration — an INTERPRETATION of today's orbits, never a
// computed capture, and the page says so.
//
// Not modelled: the disk's inner edge (close-in planets parked there), outward
// migration in non-isothermal disks, planet–planet scattering. Every number
// here is from memory and `verified: false`. Gate: `node tests/exoplanet-migration.mjs`.

import { G, M_EARTH_KG } from './model.js';
import { DISK } from './formation.js';

export const SIGMA_1AU = 1700;          // g cm⁻² at 1 AU around the Sun (minimum-mass solar nebula, Hayashi 1981)
export const BETA = 1.5;
export const H_OVER_A_1AU = 0.033;      // passive disk aspect ratio at 1 AU for the Sun
export const C_TYPE_I = 0.1;            // type I efficiency (assumed)
export const ALPHA = 1e-3;              // disk viscosity (assumed)
export const A_MAX_AU = 50;             // the disk's outer reach for a Sun-mass star, ∝ M* (assumed): a start beyond it is reported as capped
export const RES_TOL = 0.015;
const AU = 1.495978707e11, M_SUN = 1.98892e30, YR = 3.15576e7;
export const SOURCES = [
    { what: 'type I rate τ = (2.7 + 1.1β)⁻¹ (M*/m)(M*/Σa²)(h/a)² Ω⁻¹', ref: 'Tanaka, Takeuchi & Ward 2002, ApJ 565, 1257', verified: false },
    { what: 'minimum-mass nebula Σ = 1700 (a/AU)^−1.5 g cm⁻²', ref: 'Hayashi 1981', verified: 'search',
      evidence: 'search results 2026-12-11 quote Σ(r) = 1700 (r/1 AU)^−3/2 g cm⁻² as Hayashi 1981’s minimum-mass solar nebula (Weidenschilling 1977 was higher, ~4200), and note later models are much more massive' },
    { what: 'disk aspect ratio h/a = 0.033 (a/AU)^¼ for the Sun', ref: 'Hayashi 1981 (recalled)', verified: false },
    { what: 'type I efficiency 0.1, α = 10⁻³', verified: false },
    { what: 'gap opening (3/4)H/R_H + 50/(qRe) ≤ 1', ref: 'Crida, Morbidelli & Masset 2006, Icarus 181, 587', verified: 'search',
      evidence: 'search results 2026-12-11: Malik et al. 2015 write the Crida et al. 2006 criterion as 3/4 (H/R_H) + 50ν/(qΩR_p²) ≤ 1, which is 50/(q·Re); it neglects migration, and migrating planets can fail to open gaps even when it holds' },
    { what: 'type II slowed by the planet’s inertia, × (1 + m/4πΣa²)', ref: 'Syer & Clarke 1995', verified: false },
];

/** The disk at radius a (AU) around a star (M☉, L☉): surface density (kg m⁻²), h/a, Ω (s⁻¹). */
export function diskAt(aAU, starMassSun = 1, luminositySun = 1) {
    const sigma = SIGMA_1AU * 10 * starMassSun * aAU ** -BETA;          // g cm⁻² → kg m⁻²
    const hOverA = H_OVER_A_1AU * aAU ** 0.25 * luminositySun ** 0.125 / Math.sqrt(starMassSun);
    const omega = Math.sqrt(G * starMassSun * M_SUN / (aAU * AU) ** 3);
    return { sigma, hOverA, omega };
}

/**
 * Does a planet of m (M⊕) open a gap at a? Crida, Morbidelli & Masset 2006:
 * (3/4)·H/R_Hill + 50/(q·Re) ≤ 1, with Re = 1/(α (h/a)²) — the thermal
 * criterion alone (q > 3(h/a)³) opened gaps for TRAPPIST-1's Earth-mass
 * planets that viscosity fills back in.
 */
export function gapParameter(mEarth, aAU, starMassSun = 1, luminositySun = 1) {
    const q = mEarth * M_EARTH_KG / (starMassSun * M_SUN);
    const h = diskAt(aAU, starMassSun, luminositySun).hOverA;
    return 0.75 * h / Math.cbrt(q / 3) + 50 * ALPHA * h * h / q;
}
export function opensGap(mEarth, aAU, starMassSun = 1, luminositySun = 1) {
    return mEarth > 0 && gapParameter(mEarth, aAU, starMassSun, luminositySun) <= 1;
}

/**
 * Migration timescale (yr) with a gas fraction g: type I (with its efficiency,
 * τ ∝ 1/g through Σ) or type II (the viscous time, slowed by the planet's
 * inertia once it outweighs the local disk: × (1 + m/(4π g Σ a²)), Syer & Clarke 1995).
 */
export function migrationTimescaleYr(mEarth, aAU, starMassSun = 1, luminositySun = 1, gas = 1) {
    if (!(mEarth > 0) || !(gas > 0)) return Infinity;
    const d = diskAt(aAU, starMassSun, luminositySun);
    const Ms = starMassSun * M_SUN, m = mEarth * M_EARTH_KG, a = aAU * AU;
    if (opensGap(mEarth, aAU, starMassSun, luminositySun)) {
        const inertia = 1 + m / (4 * Math.PI * gas * d.sigma * a * a);
        return inertia / (ALPHA * d.hOverA ** 2 * d.omega) / YR;
    }
    const tau = (1 / (2.7 + 1.1 * BETA)) * (Ms / m) * (Ms / (gas * d.sigma * a * a)) * d.hOverA ** 2 / d.omega;
    return tau / C_TYPE_I / YR;
}

/** The gas still there at t (Myr): the history's own linear decline. */
export const gasFraction = tMyr => Math.max(0, 1 - tMyr / DISK.gasMyr);

/**
 * The drift: integrated BACKWARD from today's orbit (where it sits once the gas
 * is gone) to the start. massEarthAt(t) is the planet's mass then (M⊕).
 * Returns { aFormAU, capped, regime, aAt(tMyr), samples }.
 */
export function migrationHistory({ aNowAU, massEarthAt, starMassSun = 1, luminositySun = 1, t0Myr = 0.1, steps = 4000 }) {
    const tEnd = DISK.gasMyr;
    // ln a as a function of time; d ln a/dt = −gas(t)/τ(a, m(t)) going forward
    const rate = (t, la) => {
        const g = gasFraction(t);
        if (!(g > 0)) return 0;
        const tau = migrationTimescaleYr(massEarthAt(t), Math.exp(la), starMassSun, luminositySun, g) / 1e6;   // Myr
        return -1 / tau;
    };
    // backward RK4 in log time
    const ts = [], las = [];
    let la = Math.log(aNowAU), capped = false, gap = false;
    const u0 = Math.log(t0Myr), u1 = Math.log(tEnd), du = (u0 - u1) / steps;
    let u = u1;
    ts.push(tEnd); las.push(la);
    const f = (uu, l) => rate(Math.exp(uu), l) * Math.exp(uu);         // d la / du
    for (let i = 0; i < steps; i++) {
        const k1 = f(u, la), k2 = f(u + du / 2, la + du / 2 * k1), k3 = f(u + du / 2, la + du / 2 * k2), k4 = f(u + du, la + du * k3);
        la += du / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
        u += du;
        if (la > Math.log(A_MAX_AU * starMassSun)) { la = Math.log(A_MAX_AU * starMassSun); capped = true; }
        if (opensGap(massEarthAt(Math.exp(u)), Math.exp(la), starMassSun, luminositySun)) gap = true;
        ts.push(Math.exp(u)); las.push(la);
    }
    ts.reverse(); las.reverse();
    const aAt = tMyr => {
        if (tMyr >= tEnd) return aNowAU;
        if (tMyr <= ts[0]) return Math.exp(las[0]);
        let lo = 0, hi = ts.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= tMyr) lo = m; else hi = m; }
        const w = (tMyr - ts[lo]) / (ts[hi] - ts[lo]);
        return Math.exp(las[lo] + (las[hi] - las[lo]) * w);
    };
    const samples = [];
    for (let k = 0; k < ts.length; k += Math.max(1, Math.floor(ts.length / 60))) samples.push({ tMyr: ts[k], aAU: Math.exp(las[k]) });
    samples.push({ tMyr: tEnd, aAU: aNowAU });
    return { aFormAU: Math.exp(las[0]), capped, regime: gap ? 'II' : 'I', aAt, samples };
}

/** Adjacent period ratios near a commensurability (j+1:j, j+2:j). periods in days. */
export function resonances(periods, tol = RES_TOL) {
    const ps = [...periods].sort((a, b) => a.p - b.p);
    const out = [];
    for (let i = 0; i + 1 < ps.length; i++) {
        const r = ps[i + 1].p / ps[i].p;
        let best = null;
        for (let j = 1; j <= 6; j++) for (const k of [1, 2]) {
            const c = (j + k) / j;
            if (k === 2 && j % 2 === 0) continue;                         // 4:2 is 2:1
            const off = Math.abs(r / c - 1);
            if (off < tol && (!best || off < best.off)) best = { off, label: `${j + k}:${j}`, order: k };
        }
        if (best) out.push({ inner: ps[i].name, outer: ps[i + 1].name, ratio: r, ...best });
    }
    return out;
}

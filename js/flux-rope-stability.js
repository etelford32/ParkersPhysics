/**
 * flux-rope-stability.js — how fast a forecast rope's kink grows on its way
 * to 1 AU (PURE: no DOM, no fetch, no ambient time). The rope-level half of
 * the instability layer (FLUX_ROPE_PHYSICS_SPEC.md §22); the eigenvalue
 * solver it rests on is js/flux-rope-instability.js, read through the baked
 * table js/flux-rope-instability-table.js (scripts/bake-flux-rope-instability.mjs).
 *
 * WHAT IT COMPUTES, along the kernel's OWN laws (spec §4–§5, never a second
 * model of the rope):
 *   d(t)        apex distance, DBM closed form (spec §5)
 *   σ(d)        apex minor radius  σ₁AU (d/AU)^n_σ
 *   B(d)        axial field        B₁AU (d/AU)^−n_B
 *   q(d)        Gold–Hoyle twist angle per radius q = T σ = 2τσ/d — grows
 *               as d^(n_σ−1): a rope MORE prone to kink at 1 AU than at launch
 *   growth(q,τ) √λ̃ of the fastest m = 1 kink whose axial wavelength fits in
 *               the rope (|k̃| ≥ q/τ) — from the table
 *   γ(d)        = growth · v_A/σ,  v_A = B/√(μ0 m_p n)
 *   N(t)        = ∫ γ dt — e-foldings of the kink's amplitude since launch
 *
 * THE ASSUMPTIONS (every one disclosed wherever N is shown):
 *   – a STRAIGHT, uniformly twisted (Gold–Hoyle) cylinder with a free
 *     boundary in field-free plasma — the 2020/2026 papers' setting; the
 *     real rope is a curved, tapered croissant in the solar wind;
 *   – the rope's density n(d) = n₁AU (d/AU)^−n_n with n₁AU = 8 cm⁻³ and
 *     n_n = 2.4 — FROM MEMORY (magnetic clouds are under-dense at 1 AU;
 *     ICME density falls ~r^−2.3…−2.4), `DENSITY.verified: false`;
 *   – the growth rate is quasi-static (the rope expands slowly against its
 *     own Alfvén time — true near the Sun, marginal at 1 AU) and linear: N
 *     says how far the perturbation has grown, not what it looks like once
 *     it saturates;
 *   – Lundquist ropes are skipped on purpose: the kernel fixes ασ = 2.405,
 *     below the measured threshold 3.18 — always stable.
 */
import {
    GH_KINK_Q, GH_KINK_INV_TAU, GH_KINK_GROWTH, GH_KINK_K,
    GH_MODE2_GROWTH, GH_MODE2_K, GH_MODE3_GROWTH, GH_MODE3_K,
} from './flux-rope-instability-table.js';
import { goldHoyle, largestEigenvalue, eigenmode, kGrid } from './flux-rope-instability.js';
import { axisLengthFactor } from './flux-rope/axis.js';

export const AU_KM = 1.495978707e8;
export const RSUN_KM = 695700;

/** Rope plasma density law — recalled, unverified. */
export const DENSITY = Object.freeze({ n1AuCm3: 8, exponent: 2.4, verified: false });

/** Alfvén speed [km/s] for B [nT] and n [cm⁻³] (protons): 21.81 B/√n. */
export function alfvenKms(bNt, nCm3) {
    // B / √(μ0 n m_p): 1 nT, 1 cm⁻³ → 21.812 km/s
    return 21.8122 * bNt / Math.sqrt(nCm3);
}

/**
 * Kink growth √λ̃ (units v_A0/R) for Gold–Hoyle twist q and total turns τ,
 * bilinear in (q, 1/τ) on the baked grid. Below the first q node the growth
 * ramps linearly to 0 at q = 0.3 (λ̃ there is < 1e-6 — a growth time over a
 * thousand Alfvén times); above q = 4 it is HELD (disclosed, not
 * extrapolated); τ ≤ 1 turn cannot host the kink in a rope of its length.
 */
export function kinkGrowth(q, tau) {
    return tableAt(GH_KINK_GROWTH, q, tau, (row0, qq) => (qq <= 0.3 ? 0 : row0 * (qq - 0.3) / (GH_KINK_Q[0] - 0.3)));
}

/**
 * The fastest kink's axial wavenumber k̃ = kR at (q, τ), bilinear on the
 * baked GH_KINK_K (same grid, same holds as kinkGrowth). Below the first q
 * node it scales ∝ q — the band sits at k̃ ≈ −0.97 q there (the table's own
 * first column). 0 where nothing grows (τ ≤ 1). Its wavelength is 2πR/|k̃|.
 */
export function kinkK(q, tau) {
    return tableAt(GH_KINK_K, q, tau, (row0, qq) => row0 * qq / GH_KINK_Q[0]);
}

/** The azimuthal modes the layer follows: 1 kink, 2 elliptical, 3 triangular. */
export const MODES = Object.freeze([1, 2, 3]);
export const MODE_NAMES = Object.freeze({ 1: 'kink', 2: 'elliptical', 3: 'triangular' });
const GROWTH_BY_M = { 1: GH_KINK_GROWTH, 2: GH_MODE2_GROWTH, 3: GH_MODE3_GROWTH };
const K_BY_M = { 1: GH_KINK_K, 2: GH_MODE2_K, 3: GH_MODE3_K };

/**
 * Growth √λ̃ of azimuthal mode m (1, 2, 3) at (q, τ) — kinkGrowth for any m,
 * same grid, same holds, same finite-length cut. In a force-free Gold–Hoyle
 * rope m = 2 and 3 grow 2–6× slower than the kink (measured, spec §22).
 */
export function modeGrowth(m, q, tau) {
    if (m === 1) return kinkGrowth(q, tau);
    const G = GROWTH_BY_M[m];
    if (!G) return 0;
    return tableAt(G, q, tau, (row0, qq) => (qq <= 0.3 ? 0 : row0 * (qq - 0.3) / (GH_KINK_Q[0] - 0.3)));
}

/** Fastest wavenumber k̃ of mode m at (q, τ) — kinkK for any m. */
export function modeK(m, q, tau) {
    if (m === 1) return kinkK(q, tau);
    const G = K_BY_M[m];
    if (!G) return 0;
    return tableAt(G, q, tau, (row0, qq) => row0 * qq / GH_KINK_Q[0]);
}

function tableAt(G, q, tau, below) {
    if (!(q > 0) || !(tau > 0)) return 0;
    const it = Math.min(1, 1 / tau);
    const Q = GH_KINK_Q, T = GH_KINK_INV_TAU;
    // Row interpolation in 1/τ.
    let j = 0;
    while (j < T.length - 2 && it > T[j + 1]) j++;
    const wt = (it - T[j]) / (T[j + 1] - T[j]);
    const rowAt = (row) => {
        const qq = Math.min(q, Q[Q.length - 1]);
        if (qq < Q[0]) return below(row[0], qq);
        let i = 0;
        while (i < Q.length - 2 && qq > Q[i + 1]) i++;
        const w = (qq - Q[i]) / (Q[i + 1] - Q[i]);
        return row[i] * (1 - w) + row[i + 1] * w;
    };
    return rowAt(G[j]) * (1 - wt) + rowAt(G[j + 1]) * wt;
}

/** DBM apex distance [km] and speed [km/s] t seconds after launch (spec §5). */
export function dbmAt(rope, tS) {
    const d0 = (rope.d0Rsun ?? 21.5) * RSUN_KM;
    const w = rope.wKms ?? 400, G = rope.gammaPerKm ?? 0.2e-7;
    const dv0 = (rope.v0Kms ?? 800) - w;
    if (!(G > 0)) return { d: d0 + (rope.v0Kms ?? 800) * tS, v: rope.v0Kms ?? 800 };
    const sgn = Math.sign(dv0), a = G * Math.abs(dv0);
    return { d: d0 + w * tS + sgn * Math.log(1 + a * tS) / G, v: w + dv0 / (1 + a * tS) };
}

/** The rope's state at apex distance d [km]. */
export function ropeStateAt(rope, d, density = DENSITY) {
    const x = d / AU_KM;
    const sigma = (rope.sigma1AuAu ?? 0.115) * AU_KM * Math.pow(x, rope.nSigma ?? 1.14);
    const b = (rope.b1AuNt ?? 20) * Math.pow(x, -(rope.nB ?? 1.64));
    const tau = Math.abs(rope.twistTurns ?? 4);
    // §23: the same turns on a shorter axis (factor 1 for the circle).
    const q = 2 * tau * sigma / (d * axisLengthFactor(rope.axisHalfDeg));
    const n = density.n1AuCm3 * Math.pow(x, -density.exponent);
    const vA = alfvenKms(b, n);
    const tauA = sigma / vA;                    // Alfvén crossing time [s]
    const lundquist = rope.profile === 'lundquist';
    const growth = lundquist ? 0 : kinkGrowth(q, tau);
    const growth2 = lundquist ? 0 : modeGrowth(2, q, tau);
    const growth3 = lundquist ? 0 : modeGrowth(3, q, tau);
    return {
        d, sigma, b, n, q, tau, vA, tauA, growth, gamma: growth / tauA,
        growth2, gamma2: growth2 / tauA, growth3, gamma3: growth3 / tauA,
    };
}

/**
 * Walk the rope from launch to `untilAu` (default 1 AU) and integrate the
 * kink's e-foldings. Trapezoid on a time grid geometric in t (the growth
 * rate peaks at launch, where σ is small and v_A large), `steps` nodes.
 * Returns the track plus the summary the pages print.
 */
export function assessRope(rope, { untilAu = 1, steps = 400, density = DENSITY, maxDays = 12 } = {}) {
    const dEnd = untilAu * AU_KM;
    const t0 = 60, t1 = maxDays * 86400;
    const track = [];
    let N = 0, N2 = 0, N3 = 0, prev = null;
    for (let i = 0; i <= steps; i++) {
        const t = i === 0 ? 0 : t0 * Math.pow(t1 / t0, (i - 1) / (steps - 1));
        const { d, v } = dbmAt(rope, t);
        const st = { t, v, ...ropeStateAt(rope, d, density) };
        if (prev) {
            N += 0.5 * (st.gamma + prev.gamma) * (t - prev.t);
            N2 += 0.5 * (st.gamma2 + prev.gamma2) * (t - prev.t);
            N3 += 0.5 * (st.gamma3 + prev.gamma3) * (t - prev.t);
        }
        st.N = N; st.N2 = N2; st.N3 = N3;
        track.push(st);
        prev = st;
        if (d >= dEnd) break;
    }
    return summarizeTrack(track, dEnd, rope, density);
}

/** The summary every assessment prints, from a walked track. */
function summarizeTrack(track, dEnd, rope, density, extra = {}) {
    const last = track[track.length - 1];
    const first = track[0];
    // The verdict reads the FASTEST mode: in a force-free rope that is the
    // kink, except in a rope barely longer than one turn, where the length
    // cut removes the kink's long wavelength and m = 2 can win (measured: at
    // 1/τ = 0.9 for q ≥ 1.4 — σ/d ≳ 0.6, fatter than any CME).
    const dom = dominantMode(last);
    const nMax = Math.max(last.N ?? 0, last.N2 ?? 0, last.N3 ?? 0);
    const verdict = classify(nMax, rope, dom);
    return {
        track,
        reached: last.d >= dEnd,
        transitH: last.t / 3600,
        efolds: last.N,
        q0: first.q, q1: last.q,
        growthTimeH1Au: last.gamma > 0 ? 1 / last.gamma / 3600 : Infinity,
        tauA1AuH: last.tauA / 3600,
        verdict,
        density,
        // Every mode's e-folds at the end of the walk; `dominant` the fastest.
        modes: MODES.map((m) => ({ m, efolds: last[m === 1 ? 'N' : `N${m}`] ?? 0 })),
        dominant: dominantMode(last),
        ...extra,
    };
}

function dominantMode(st) {
    let best = 1, bv = st.N ?? 0;
    if ((st.N2 ?? 0) > bv) { best = 2; bv = st.N2; }
    if ((st.N3 ?? 0) > bv) { best = 3; bv = st.N3; }
    return bv > 0 ? best : null;
}

/**
 * Plain-words classes on the e-fold count. A seed perturbation of ~1 % of
 * the radius reaches order unity after ln(100) ≈ 4.6 e-folds — that is the
 * line between "the kink has had time to deform the rope" and not.
 */
export const EFOLD_NONLINEAR = Math.log(100);
export function classify(N, rope = {}, mode = 1) {
    if (rope.profile === 'lundquist') return { id: 'stable', text: 'stable — Lundquist ropes here sit below the kink threshold (ασ = 2.405 < 3.18)' };
    if (!(N > 0.5)) return { id: 'quiet', text: 'kink too slow to matter before arrival', mode };
    if (mode && mode !== 1) {
        const nm = `m = ${mode} (${MODE_NAMES[mode]})`;
        if (N < EFOLD_NONLINEAR) return { id: 'growing', text: `${nm} mode growing faster than the kink — linear, the rope should still be a coherent tube`, mode };
        return { id: 'nonlinear', text: `${nm} mode has had time to go nonlinear — the cross-section is deformed; the fitted radius and field are suspect`, mode };
    }
    if (N < EFOLD_NONLINEAR) return { id: 'growing', text: 'kink growing — linear, the rope should still be a coherent tube', mode: 1 };
    return { id: 'nonlinear', text: 'kink has had time to go nonlinear — twist converted to writhe; the fitted twist and orientation are suspect', mode: 1 };
}

/** Weighted quantile (weights ≥ 0; uniform when absent). */
function wQuantile(vals, ws, p) {
    const idx = vals.map((v, i) => i).filter((i) => Number.isFinite(vals[i]) && ws[i] > 0)
        .sort((a, b) => vals[a] - vals[b]);
    if (!idx.length) return NaN;
    const tot = idx.reduce((s, i) => s + ws[i], 0);
    let acc = 0;
    for (const i of idx) { acc += ws[i]; if (acc >= p * tot) return vals[i]; }
    return vals[idx[idx.length - 1]];
}

/**
 * The instability layer over a kernel ensemble: every member's own sampled
 * twist, field, radius and kinematics (the kernel's member record, stride
 * ≥ 9 — spec §22) walked through `assessRope`, per rope of the train,
 * weighted by the assimilation weights when given. `ropes` supplies what
 * the kernel does NOT sample (n_B, n_σ, d₀, w, profile).
 * Returns one entry per rope:
 *   { efoldsP50, efoldsP95, q1AuP50, fracNonlinear, fracGrowing, verdict }
 * or null when the member record predates §22 (stride < 9).
 */
export function ensembleStability(ens, ropes, { weights = null, steps = 140, density = DENSITY } = {}) {
    const raw = ensembleEfolds(ens, ropes, { steps, density });
    return raw ? summarizeStability(raw, ropes, weights) : null;
}

/**
 * The expensive half of ensembleStability: each member's e-folds and
 * 1 AU twist, per rope, UNWEIGHTED. A page whose particle filter re-weights
 * the same ensemble many times (flux-rope-live.html moves the now-line)
 * computes this ONCE per ensemble and re-runs only summarizeStability.
 * → { members, perRope: [{ N: Float64Array, q1: Float64Array }] } or null.
 */
export function ensembleEfolds(ens, ropes, { steps = 140, density = DENSITY } = {}) {
    if (!ens?.memberParams || !(ens.memberStride >= 9) || !ens.members) return null;
    const S = ens.memberStride, R = ens.ropesPerMember || 1, M = ens.members;
    const perRope = [];
    for (let r = 0; r < R; r++) {
        const base = ropes[r] ?? ropes[0] ?? {};
        const N = new Float64Array(M), q1 = new Float64Array(M);
        const N2 = new Float64Array(M), N3 = new Float64Array(M);
        for (let m = 0; m < M; m++) {
            const o = (m * R + r) * S, p = ens.memberParams;
            const rope = {
                ...base,
                v0Kms: p[o + 3], gammaPerKm: p[o + 4], sigma1AuAu: p[o + 5],
                twistTurns: p[o + 7], b1AuNt: p[o + 8],
            };
            const a = assessRope(rope, { steps, density });
            N[m] = a.efolds; q1[m] = a.q1;
            N2[m] = a.modes[1].efolds; N3[m] = a.modes[2].efolds;
        }
        perRope.push({ N, q1, N2, N3 });
    }
    return { members: M, perRope };
}

/** The cheap half: weight the members (null ⇒ equal) and classify. */
export function summarizeStability(raw, ropes, weights = null) {
    const M = raw.members;
    const w = weights && weights.length === M ? Array.from(weights) : new Array(M).fill(1);
    return raw.perRope.map(({ N, q1, N2, N3 }, r) => {
        const base = ropes[r] ?? ropes[0] ?? {};
        const Na = Array.from(N), qa = Array.from(q1);
        let tot = 0, nl = 0, gr = 0;
        for (let m = 0; m < M; m++) {
            tot += w[m];
            if (Na[m] >= EFOLD_NONLINEAR) nl += w[m]; else if (Na[m] > 0.5) gr += w[m];
        }
        const efoldsP50 = wQuantile(Na, w, 0.5);
        // Per mode (records from before the m = 2/3 tables carry none).
        const modes = [[1, N], [2, N2], [3, N3]].filter(([, a]) => a).map(([m, a]) => {
            const v = Array.from(a);
            let nlm = 0;
            for (let i = 0; i < M; i++) if (v[i] >= EFOLD_NONLINEAR) nlm += w[i];
            return { m, p50: wQuantile(v, w, 0.5), p95: wQuantile(v, w, 0.95), fracNonlinear: tot > 0 ? nlm / tot : 0 };
        });
        const domM = modes.reduce((a, b) => (b.p50 > a.p50 ? b : a), modes[0]);
        return {
            modes,
            dominant: domM && domM.p50 > 0 ? domM.m : null,
            efoldsP50,
            efoldsP95: wQuantile(Na, w, 0.95),
            q1AuP50: wQuantile(qa, w, 0.5),
            fracNonlinear: tot > 0 ? nl / tot : 0,
            fracGrowing: tot > 0 ? gr / tot : 0,
            verdict: domM ? classify(domM.p50, base, domM.m) : classify(efoldsP50, base),
        };
    });
}

// ── What the kink LOOKS like, and how far the rope is from it ─────────────

/**
 * The seed perturbation the e-fold count is measured against: 1 % of the
 * rope's radius — the SAME assumption that puts the nonlinear line at
 * ln(1/0.01) = 4.6 (EFOLD_NONLINEAR). One number, two uses.
 */
export const SEED_FRACTION = 0.01;

/**
 * Linear kink amplitude as a fraction of the rope radius after N e-folds:
 * SEED_FRACTION · e^N. Past EFOLD_NONLINEAR it reaches 1 and the linear
 * picture no longer applies — `linear: false` says so and the amplitude is
 * held at 1 (never extrapolated into a 'kink 40× the rope').
 */
export function kinkAmplitude(N) {
    const a = SEED_FRACTION * Math.exp(Math.max(0, N || 0));
    return { amplitude: Math.min(1, a), linear: a < 1 };
}

/**
 * The fastest kink's SHAPE for a Gold–Hoyle rope of twist q and τ turns:
 * k̃ from the baked table, then the eigenvalue at that k̃ solved for THIS q
 * (the table's growth is at grid nodes; the eigenvalue here is exact for
 * the rope's own q, so ξ(r) is a true eigenfunction — `residual` ≈ 0) and
 * the radial eigenfunction from js/flux-rope-instability.js `eigenmode`.
 * ~15 ms. null for a rope that hosts no kink (τ ≤ 1, Lundquist, q < 0.3).
 *   → { q, tau, k, lam, growth, wavelengthR: 2π/|k̃|, r, xi, nodes, residual }
 */
export function kinkShape(q, tau, { n = 49, profile = 'gold-hoyle' } = {}) {
    return modeShape(1, q, tau, { n, profile });
}

/**
 * kinkShape for any azimuthal mode m: the eigenvalue solved at the rope's
 * own q at the baked k̃ of that mode, then its eigenfunction. For m ≥ 2
 * ξ ~ r^(m−1) near the axis — the axis stays put and the cross-section is
 * squeezed (m = 2, an ellipse) or pinched in three (m = 3); unlike the
 * kink these modes live at the BOUNDARY (ξ(R) is their largest value).
 */
export function modeShape(m, q, tau, { n = 49, profile = 'gold-hoyle' } = {}) {
    if (profile === 'lundquist' || !MODES.includes(m)) return null;
    const k = modeK(m, q, tau);
    if (!(Math.abs(k) > 1e-6) || !(q > 0.3)) return null;
    const prof = goldHoyle(q);
    const lam = largestEigenvalue(prof, m, k, { lamMin: 1e-10 });
    if (!(lam > 0)) return null;
    const mode = eigenmode(prof, m, k, lam, { n });
    if (!mode) return null;
    return { q, tau, k, lam, growth: Math.sqrt(lam), wavelengthR: 2 * Math.PI / Math.abs(k), ...mode };
}

/**
 * The DISPERSION of mode m in a Gold–Hoyle rope of twist q: growth √λ̃ (per
 * Alfvén time R/v_A0) against the axial wavenumber k̃ = kR, every point an
 * eigenvalue solved here (not the baked table) on the solver's own k grid
 * (clustered beside the boundary resonance k̃_R = −m q, where the band
 * sits). A rope of τ turns holds only |k̃| ≥ q/τ — longer waves do not fit
 * (`kCut`); the fastest wave that FITS is `best`, which at the table's
 * nodes is the baked growth (gated). ~0.2–0.6 s per mode: the page runs it
 * a k at a time (`dispersionKs` + `dispersionPoint`).
 *   → { m, q, tau, kCut, kR, points: [{ k, growth, fits }], best: { k, growth } }
 */
export function dispersionKs(m, q, { nCluster = 40, nCoarse = 20 } = {}) {
    if (!(q > 0.3) || !MODES.includes(m)) return [];
    return kGrid(goldHoyle(q), m, { nCluster, nCoarse }).filter((k) => k < 0);
}
export function dispersionPoint(m, q, k) {
    return Math.sqrt(Math.max(0, largestEigenvalue(goldHoyle(q), m, k, { lamMin: 1e-10 })));
}
export function dispersionCurve(m, q, tau, opts = {}) {
    const ks = dispersionKs(m, q, opts);
    return refineBest(dispersionFrom(m, q, tau, ks, ks.map((k) => dispersionPoint(m, q, k))));
}
/**
 * Golden-section refinement of the fastest wave that fits, between its
 * grid neighbours (the same 16 steps the bake takes) — the grid alone
 * missed the m = 3 peak by up to 10 % (measured). The refined point joins
 * `points` so the drawn curve passes through it. ~32 eigenvalues.
 */
export function refineBest(curve) {
    const P = curve.points, i = P.findIndex((p) => p.k === curve.best.k);
    if (i < 0) return curve;
    const lo = Math.max(i - 1, 0), hi = Math.min(i + 1, P.length - 1);
    let a = P[lo].k, b = P[hi].k;
    if (curve.kCut > 0) b = Math.min(b, -curve.kCut);       // k < 0: |k| ≥ kCut ⇔ k ≤ −kCut
    const f = (k) => (Math.abs(k) >= curve.kCut ? dispersionPoint(curve.m, curve.q, k) : 0);
    const gr = (Math.sqrt(5) - 1) / 2;
    let c = b - gr * (b - a), d = a + gr * (b - a), fc = f(c), fd = f(d);
    for (let it = 0; it < 16; it++) {
        if (fc > fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = f(d); }
    }
    const [g, k] = fc > fd ? [fc, c] : [fd, d];
    if (!(g > curve.best.growth)) return curve;
    const points = [...P, { k, growth: g, fits: true }].sort((x, y) => x.k - y.k);
    return { ...curve, points, best: { k, growth: g } };
}
/** Assemble a dispersion curve from solved points (the page's chunked path). */
export function dispersionFrom(m, q, tau, ks, growth) {
    const kCut = tau > 0 ? q / tau : 0;
    const points = ks.map((k, i) => ({ k, growth: growth[i], fits: Math.abs(k) >= kCut }));
    let best = { k: NaN, growth: 0 };
    for (const p of points) if (p.fits && p.growth > best.growth) best = { k: p.k, growth: p.growth };
    return { m, q, tau, kCut, kR: -m * q, points, best };
}

/**
 * Where each mode LIVES across the rope: its eigenfunction at the rope's
 * own (q, τ) and three numbers read off it — the radius of its peak, the
 * edge's share of that peak ξ(R)/max|ξ| (how far the mode reaches the
 * boundary — a few per cent: every mode here is internal) and the axis
 * share ξ(0)/max|ξ| (1 for the kink, whose peak IS the axis; 0 for m ≥ 2).
 */
export function modeProfiles(q, tau, { n = 49 } = {}) {
    return MODES.map((m) => {
        const sh = modeShape(m, q, tau, { n });
        if (!sh) return { m, shape: null };
        let im = 0;
        sh.xi.forEach((v, i) => { if (Math.abs(v) > Math.abs(sh.xi[im])) im = i; });
        const peak = Math.abs(sh.xi[im]) || 1;
        return { m, shape: sh, rPeak: sh.r[im], edge: Math.abs(sh.xi[sh.xi.length - 1]) / peak, axis: Math.abs(sh.xi[0]) / peak };
    });
}

/** Linear interpolation of an assessRope track at time tS [s] after launch. */
export function trackAt(track, tS) {
    if (!track?.length) return null;
    if (!(tS > track[0].t)) return { ...track[0] };
    const last = track[track.length - 1];
    if (tS >= last.t) return { ...last, beyond: tS > last.t };
    let i = 1;
    while (track[i].t < tS) i++;
    const a = track[i - 1], b = track[i], w = (tS - a.t) / (b.t - a.t);
    const out = {};
    for (const key of ['t', 'd', 'v', 'sigma', 'b', 'n', 'q', 'vA', 'tauA', 'growth', 'gamma', 'N',
        'growth2', 'gamma2', 'N2', 'growth3', 'gamma3', 'N3', 'boost', 'tTrain']) {
        if (key in a) out[key] = a[key] * (1 - w) + b[key] * w;
    }
    out.tau = a.tau;
    return out;
}

/**
 * How far a rope is from a kink that matters before 1 AU.
 *   bFactor      e-folds are EXACTLY ∝ B (v_A ∝ B; q and the growth √λ̃ do
 *                not depend on B), so the field that reaches the line is
 *                B · EFOLD_NONLINEAR / N — closed form, gated as an identity.
 *   tauNeeded    the twist (turns) that reaches it with everything else
 *                held, by bisection on assessRope — null when even
 *                `tauMax` turns does not (q is held past 4: a lower bound).
 * Lundquist ropes return { stable: true } — they sit below the threshold.
 */
export function kinkMargin(rope, { tauMax = 40, steps = 140, density = DENSITY } = {}) {
    if (rope.profile === 'lundquist') return { stable: true };
    const base = assessRope(rope, { steps, density });
    // Every mode's e-folds are ∝ B, so the fastest mode sets the margin.
    const nOf = (a) => Math.max(...a.modes.map((x) => x.efolds));
    const N = nOf(base);
    const bFactor = N > 0 ? EFOLD_NONLINEAR / N : Infinity;
    const crosses = (tau) => nOf(assessRope({ ...rope, twistTurns: tau }, { steps, density })) >= EFOLD_NONLINEAR;
    let tauNeeded = null;
    const tau0 = Math.abs(rope.twistTurns ?? 4);
    if (N >= EFOLD_NONLINEAR) tauNeeded = tau0;
    else if (crosses(tauMax)) {
        let lo = tau0, hi = tauMax;
        for (let i = 0; i < 30; i++) { const mid = 0.5 * (lo + hi); if (crosses(mid)) hi = mid; else lo = mid; }
        tauNeeded = hi;
    }
    return {
        stable: false, efolds: N, mode: base.dominant, bFactor,
        b1AuNeededNt: (rope.b1AuNt ?? 20) * bFactor,
        tauNeeded, tauMax,
    };
}

// ── The rope INSIDE a train (spec §16) ────────────────────────────────────

/**
 * Read-only probes of rope i in a kernel train — the adaptor
 * assessTrainRope walks. Train time tS = seconds after the epoch (the
 * kernel's own convention; the rope's launch is `launchS`). Takes any
 * object with the js/flux-rope-kernel.js probe methods; imports nothing.
 */
export function trainProbe(kernel, i) {
    return {
        launchS: kernel.ropeLaunchS(i),
        apexKm: (tS) => kernel.apexKmAt(i, tS),
        sigmaKm: (tS) => kernel.sigmaApexKmAt(i, tS),
        rearC: (tS) => (kernel.rearCAt ? kernel.rearCAt(i, tS) : 0),
    };
}

/**
 * assessRope for a rope flying in a TRAIN: the apex distance and minor
 * radius come from the kernel's own per-rope probes — so a follower flies
 * through its leader's wake (spec §16: faster, less drag) and any v1.6
 * train physics the kernel has switched on is followed for free — and the
 * §16 squeeze on a leader's rear enters the kink through the kernel's
 * live rear_c.
 *
 * THE SQUEEZE (a stated approximation): §16 thins the leader's rear by
 * f(θ) = 1 − rear_c(1−cosθ)/2 and boosts its field by 1/f (flux
 * conservation). The linear modes here are for a CIRCULAR rope, so the
 * squeeze is taken as UNIFORM at its azimuthal mean f̄ = 1 − rear_c/2:
 * radius σf̄, field B/f̄, density n/f̄² (mass
 * per length conserved, like the flux), twist angle per radius q·f̄. v_A
 * is then unchanged and the Alfvén time falls by f̄. The real squeeze is
 * one-sided — a rope squeezed from behind is not a thinner circle.
 *
 * The STATIC §15 front lobe (front_c) is a fitted shape of the field
 * profile, not something the train does, and is left out exactly as
 * assessRope leaves it out — so the two differ only by the train.
 * Identity (gated): with interaction off the kernel's probes ARE the §5
 * closed form and this returns assessRope's numbers.
 * `track` entries carry tTrain (train time) and boost (1/f̄).
 */
export function assessTrainRope(rope, probe, { untilAu = 1, steps = 400, density = DENSITY, maxDays = 12 } = {}) {
    const dEnd = untilAu * AU_KM;
    const t0 = 60, t1 = maxDays * 86400;
    const tau = Math.abs(rope.twistTurns ?? 4);
    const lundquist = rope.profile === 'lundquist';
    const track = [];
    let N = 0, N2 = 0, N3 = 0, prev = null, maxBoost = 1;
    for (let i = 0; i <= steps; i++) {
        const t = i === 0 ? 0 : t0 * Math.pow(t1 / t0, (i - 1) / (steps - 1));
        const tTrain = probe.launchS + t;
        const d = probe.apexKm(tTrain);
        const x = d / AU_KM;
        const rc = Math.max(0, probe.rearC(tTrain) || 0);
        const fbar = Math.max(0.25, 1 - 0.5 * rc);
        const sigma = probe.sigmaKm(tTrain) * fbar;
        const b = (rope.b1AuNt ?? 20) * Math.pow(x, -(rope.nB ?? 1.64)) / fbar;
        const n = density.n1AuCm3 * Math.pow(x, -density.exponent) / (fbar * fbar);
        const q = 2 * tau * sigma / (d * axisLengthFactor(rope.axisHalfDeg));
        const vA = alfvenKms(b, n);
        const tauA = sigma / vA;
        const g1 = lundquist ? 0 : kinkGrowth(q, tau);
        const g2 = lundquist ? 0 : modeGrowth(2, q, tau);
        const g3 = lundquist ? 0 : modeGrowth(3, q, tau);
        const st = {
            t, tTrain, d, sigma, b, n, q, tau, vA, tauA, boost: 1 / fbar,
            growth: g1, gamma: g1 / tauA, growth2: g2, gamma2: g2 / tauA, growth3: g3, gamma3: g3 / tauA,
        };
        if (prev) {
            const dt = t - prev.t;
            N += 0.5 * (st.gamma + prev.gamma) * dt;
            N2 += 0.5 * (st.gamma2 + prev.gamma2) * dt;
            N3 += 0.5 * (st.gamma3 + prev.gamma3) * dt;
            st.v = (d - prev.d) / dt;
        } else st.v = NaN;
        st.N = N; st.N2 = N2; st.N3 = N3;
        maxBoost = Math.max(maxBoost, st.boost);
        track.push(st);
        prev = st;
        if (d >= dEnd) break;
    }
    if (track.length > 1) track[0].v = track[1].v;
    return summarizeTrack(track, dEnd, rope, density, { inTrain: true, maxBoost, launchS: probe.launchS });
}

/**
 * Every rope of a kernel train, alone AND in the train — what flying
 * together does to each rope's instability. `ropes[i]` must be the
 * parameters pushed to the kernel (what the probes do not carry: twist,
 * field law, profile). Returns [{ alone, train, dN }] with dN the change
 * in the FASTEST mode's e-folds (train − alone).
 */
export function assessTrain(kernel, ropes, opts = {}) {
    const fast = (a) => Math.max(...a.modes.map((x) => x.efolds));
    // Only the ropes the kernel actually flew (it ignores pushes past its
    // MAX_ROPES): probing index ≥ ropeCount() returns NaN trajectories.
    const flown = kernel.ropeCount ? Math.min(ropes.length, kernel.ropeCount()) : ropes.length;
    return ropes.slice(0, flown).map((rope, i) => {
        const alone = assessRope(rope, opts);
        const train = assessTrainRope(rope, trainProbe(kernel, i), opts);
        return { alone, train, dN: fast(train) - fast(alone) };
    });
}

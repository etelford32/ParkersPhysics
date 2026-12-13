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
import { GH_KINK_Q, GH_KINK_INV_TAU, GH_KINK_GROWTH, GH_KINK_K } from './flux-rope-instability-table.js';
import { goldHoyle, largestEigenvalue, eigenmode } from './flux-rope-instability.js';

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
    const q = 2 * tau * sigma / d;
    const n = density.n1AuCm3 * Math.pow(x, -density.exponent);
    const vA = alfvenKms(b, n);
    const tauA = sigma / vA;                    // Alfvén crossing time [s]
    const lundquist = rope.profile === 'lundquist';
    const growth = lundquist ? 0 : kinkGrowth(q, tau);
    return { d, sigma, b, n, q, tau, vA, tauA, growth, gamma: growth / tauA };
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
    let N = 0, prev = null;
    for (let i = 0; i <= steps; i++) {
        const t = i === 0 ? 0 : t0 * Math.pow(t1 / t0, (i - 1) / (steps - 1));
        const { d, v } = dbmAt(rope, t);
        const st = { t, v, ...ropeStateAt(rope, d, density) };
        if (prev) N += 0.5 * (st.gamma + prev.gamma) * (t - prev.t);
        st.N = N;
        track.push(st);
        prev = st;
        if (d >= dEnd) break;
    }
    const last = track[track.length - 1];
    const first = track[0];
    const verdict = classify(last.N, rope);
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
    };
}

/**
 * Plain-words classes on the e-fold count. A seed perturbation of ~1 % of
 * the radius reaches order unity after ln(100) ≈ 4.6 e-folds — that is the
 * line between "the kink has had time to deform the rope" and not.
 */
export const EFOLD_NONLINEAR = Math.log(100);
export function classify(N, rope = {}) {
    if (rope.profile === 'lundquist') return { id: 'stable', text: 'stable — Lundquist ropes here sit below the kink threshold (ασ = 2.405 < 3.18)' };
    if (!(N > 0.5)) return { id: 'quiet', text: 'kink too slow to matter before arrival' };
    if (N < EFOLD_NONLINEAR) return { id: 'growing', text: 'kink growing — linear, the rope should still be a coherent tube' };
    return { id: 'nonlinear', text: 'kink has had time to go nonlinear — twist converted to writhe; the fitted twist and orientation are suspect' };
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
        for (let m = 0; m < M; m++) {
            const o = (m * R + r) * S, p = ens.memberParams;
            const rope = {
                ...base,
                v0Kms: p[o + 3], gammaPerKm: p[o + 4], sigma1AuAu: p[o + 5],
                twistTurns: p[o + 7], b1AuNt: p[o + 8],
            };
            const a = assessRope(rope, { steps, density });
            N[m] = a.efolds; q1[m] = a.q1;
        }
        perRope.push({ N, q1 });
    }
    return { members: M, perRope };
}

/** The cheap half: weight the members (null ⇒ equal) and classify. */
export function summarizeStability(raw, ropes, weights = null) {
    const M = raw.members;
    const w = weights && weights.length === M ? Array.from(weights) : new Array(M).fill(1);
    return raw.perRope.map(({ N, q1 }, r) => {
        const base = ropes[r] ?? ropes[0] ?? {};
        const Na = Array.from(N), qa = Array.from(q1);
        let tot = 0, nl = 0, gr = 0;
        for (let m = 0; m < M; m++) {
            tot += w[m];
            if (Na[m] >= EFOLD_NONLINEAR) nl += w[m]; else if (Na[m] > 0.5) gr += w[m];
        }
        const efoldsP50 = wQuantile(Na, w, 0.5);
        return {
            efoldsP50,
            efoldsP95: wQuantile(Na, w, 0.95),
            q1AuP50: wQuantile(qa, w, 0.5),
            fracNonlinear: tot > 0 ? nl / tot : 0,
            fracGrowing: tot > 0 ? gr / tot : 0,
            verdict: classify(efoldsP50, base),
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
    if (profile === 'lundquist') return null;
    const k = kinkK(q, tau);
    if (!(Math.abs(k) > 1e-6) || !(q > 0.3)) return null;
    const prof = goldHoyle(q);
    const lam = largestEigenvalue(prof, 1, k, { lamMin: 1e-10 });
    if (!(lam > 0)) return null;
    const mode = eigenmode(prof, 1, k, lam, { n });
    if (!mode) return null;
    return { q, tau, k, lam, growth: Math.sqrt(lam), wavelengthR: 2 * Math.PI / Math.abs(k), ...mode };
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
    for (const key of ['t', 'd', 'v', 'sigma', 'b', 'n', 'q', 'vA', 'tauA', 'growth', 'gamma', 'N']) {
        out[key] = a[key] * (1 - w) + b[key] * w;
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
    const N = base.efolds;
    const bFactor = N > 0 ? EFOLD_NONLINEAR / N : Infinity;
    const crosses = (tau) => assessRope({ ...rope, twistTurns: tau }, { steps, density }).efolds >= EFOLD_NONLINEAR;
    let tauNeeded = null;
    const tau0 = Math.abs(rope.twistTurns ?? 4);
    if (N >= EFOLD_NONLINEAR) tauNeeded = tau0;
    else if (crosses(tauMax)) {
        let lo = tau0, hi = tauMax;
        for (let i = 0; i < 30; i++) { const mid = 0.5 * (lo + hi); if (crosses(mid)) hi = mid; else lo = mid; }
        tauNeeded = hi;
    }
    return {
        stable: false, efolds: N, bFactor,
        b1AuNeededNt: (rope.b1AuNt ?? 20) * bFactor,
        tauNeeded, tauMax,
    };
}

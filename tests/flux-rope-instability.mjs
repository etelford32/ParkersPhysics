// flux-rope-instability.mjs — gate for the spec §22 instability layer:
// the general-m linear growth solver (js/flux-rope-instability.js), the
// baked kink table (js/flux-rope-instability-table.js) and the rope /
// ensemble assessment (js/flux-rope-stability.js). Pure node, no network:
//
//   node tests/flux-rope-instability.mjs
//
// The solver is held to INDEPENDENT oracles, never to itself:
//   – Florido-Llinas, Nieves-Chinchilla & Linton 2020 eq. 10 (m = 1, read
//     from the arXiv text) — the general form must reduce to it exactly;
//   – Voslamber & Callebaut 1962: a Lundquist rope in a rigid wall goes
//     kink-unstable at α = 3.176 (quoted by the 2020 paper);
//   – the 2020 paper's free-boundary Lundquist α ≈ 3.2;
//   – Abramowitz & Stegun values of K₀, K₁, K₂ and the first zero of J₀.
// Each threshold check carries a NEGATIVE CONTROL: the coarse uniform k grid
// the first build used steps over the narrow unstable band.

import * as I from '../js/flux-rope-instability.js';
import { GH_KINK_Q, GH_KINK_INV_TAU, GH_KINK_GROWTH, GH_KINK_K, GH_MODE2_GROWTH, GH_MODE2_K, GH_MODE3_GROWTH } from '../js/flux-rope-instability-table.js';
import * as S from '../js/flux-rope-stability.js';
import * as P from '../js/flux-rope-presets.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadFluxRopeKernel } from '../js/flux-rope-kernel.js';
import { donkiToPreset } from '../js/flux-rope-live.js';

let failures = 0;
function check(label, ok, detail = '') {
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-300, Math.abs(b));

// ── 1. Special functions ─────────────────────────────────────────────────
{
    const K = [[0, 1, 0.4210244382407083], [1, 1, 0.6019072301972346], [2, 2, 0.2537597545660559],
        [1, 0.1, 9.853844780870606]];
    const worst = Math.max(...K.map(([n, x, v]) => rel(I.besselK(n, x), v)));
    check('besselK matches tabulated K_ν(x)', worst < 1e-9, `worst rel ${worst.toExponential(1)}`);
    // Recurrence K_{n+1} = K_{n−1} + (2n/x) K_n — independent of any table.
    let wr = 0;
    for (const x of [0.02, 0.7, 3, 9]) for (const n of [1, 2, 3]) {
        wr = Math.max(wr, rel(I.besselK(n + 1, x), I.besselK(n - 1, x) + (2 * n / x) * I.besselK(n, x)));
    }
    check('besselK obeys the three-term recurrence', wr < 1e-10, `worst rel ${wr.toExponential(1)}`);
    const j0z = I.besselJ(0, 2.404825557695773);
    check('besselJ: first zero of J₀ at 2.404826', Math.abs(j0z) < 1e-13, `J₀ = ${j0z.toExponential(1)}`);
    check('besselJ: J₁(1) = 0.4400505857', rel(I.besselJ(1, 1), 0.44005058574493355) < 1e-13);
}

// ── 2. The general-m equations reduce EXACTLY to the 2020 paper at m = 1 ──
{
    let worst = 0;
    const profiles = [I.goldHoyle(1.3), I.lundquist(3.4), I.circularCylindrical(1, 0, 1.5, 0.7),
        I.circularCylindrical(2, 1, 2.0, 1.1)];
    for (const p of profiles) {
        for (const [k, lam, r] of [[-0.8, 0.01, 0.3], [1.7, 0.2, 0.9], [-3.1, 1e-4, 0.55], [0.4, 2.5, 0.99]]) {
            const a = I.coefficients(p, 1, k, lam, r), b = I.coefficientsFL2020(p, k, lam, r);
            worst = Math.max(worst, rel(a.f, b.f), Math.abs(a.g - b.g) / (Math.abs(b.g) + Math.abs(b.f) + 1e-12));
        }
    }
    check('general-m (f, g) ≡ Florido-Llinas et al. 2020 eq. 10 at m = 1', worst < 1e-12,
        `worst ${worst.toExponential(1)} over 4 profiles × 4 points`);
    // Self-adjointness is built in: the ODE is (f ξ')' = g ξ. A mode-m
    // profile's f must scale as 1/(m²+k²r²) — checked at m = 2 against m = 1.
    const p = I.goldHoyle(1.0);
    const c1 = I.coefficients(p, 1, -0.5, 0.05, 0.6), c2 = I.coefficients(p, 2, -0.5, 0.05, 0.6);
    const F2 = -0.5 * c2.bz + 2 * c2.bt / 0.6;
    const expect = 0.6 ** 3 * (0.05 + F2 * F2) / (4 + 0.25 * 0.36);
    check('mode-m f = r³(λ + F²)/(m² + k²r²)', rel(c2.f, expect) < 1e-14 && c1.f > 0);
}

// ── 3. Thresholds against published values ───────────────────────────────
const FLOOR = 1e-9;
const unstable = (p, opts = {}) => I.fastestGrowth(p, 1, { lamMin: FLOOR * 0.5, ...opts }).lam >= FLOOR;
{
    const lo = unstable(I.lundquist(3.165), { boundary: 'wall' });
    const hi = unstable(I.lundquist(3.19), { boundary: 'wall' });
    check('Lundquist in a rigid wall: stable at α 3.165, unstable at 3.19 (Voslamber & Callebaut 3.176)',
        !lo && hi);
    const coarse = { kMin: -4, kMax: 4, nCoarse: 32, nCluster: 0 };
    const missed = unstable(I.lundquist(3.19), { boundary: 'wall', ...coarse });
    check('NEGATIVE CONTROL: a 0.25-step uniform k grid steps over the band', !missed,
        'it calls α = 3.19 stable');
    const freeLo = unstable(I.lundquist(3.165)), freeHi = unstable(I.lundquist(3.21));
    check('Lundquist free boundary: stable 3.165, unstable 3.21 (2020 paper: 3.2, extrapolated)',
        !freeLo && freeHi);
}
{
    // The kernel's Lundquist ropes sit at ασ = 2.405 — always stable.
    check('the kernel\'s Lundquist rope (ασ = 2.405) is kink-stable', !unstable(I.lundquist(2.405)));
}
{
    // Gold–Hoyle: MEASURED disagreement with the 2020 paper's q_crit = 1.2 —
    // a narrow band at k ≈ −(0.75…1)q is unstable well below it. Pinned so a
    // change that loses (or invents) the band fails here.
    const g12 = I.fastestGrowth(I.goldHoyle(1.2), 1);
    check('Gold–Hoyle q = 1.2: λ̃ = 1.6e-3 (the 2020 paper\'s threshold is not a zero of growth)',
        rel(g12.lam, 1.605e-3) < 0.03 && g12.k < -0.85 * 1.2 * 0.9 && g12.k > -1.2,
        `λ̃ ${g12.lam.toExponential(3)} at k̃ ${g12.k.toFixed(3)}`);
    const seq = [0.6, 1.0, 1.5, 2.0].map((q) => I.fastestGrowth(I.goldHoyle(q), 1).lam);
    check('Gold–Hoyle growth rises monotonically with twist', seq.every((v, i) => i === 0 || v > seq[i - 1]),
        seq.map((v) => v.toExponential(2)).join(' < '));
    // Finite length: only |k̃| ≥ q/τ fits in the rope; at τ = 1 turn the band
    // (|k̃| < q) is excluded — the Kruskal–Shafranov limit Φ = 2π, recovered.
    const oneTurn = I.fastestGrowth(I.goldHoyle(2.0), 1, { kAbsMin: 2.0 });
    check('one-turn rope cannot host the kink (Φ ≤ 2π)', oneTurn.lam === 0);
}

// ── 4. Which mode wins (the 2026 paper's finding, reproduced) ─────────────
{
    const ff = [I.goldHoyle(2.0), I.lundquist(3.6)].map((p) => I.modeSpectrum(p, { mMax: 3 }));
    check('force-free ropes: the kink (m = 1) is the fastest mode', ff.every((s) => s.dominant === 1),
        ff.map((s) => s.modes.map((m) => `${m.m}:${m.lam.toExponential(1)}`).join(' ')).join(' | '));
    const nff = I.modeSpectrum(I.circularCylindrical(1, 1, 2.0, 0.6), { mMax: 3 });
    const [l1, l2, l3] = nff.modes.map((m) => m.lam);
    check('non-force-free CC[1,1] (Lorentz forces): m = 2 and 3 outgrow the kink',
        l2 > 1.3 * l1 && l3 > l2 && nff.dominant !== 1,
        `λ̃ ${l1.toExponential(2)} / ${l2.toExponential(2)} / ${l3.toExponential(2)}`);
}

// ── 5. The baked table is the solver's ────────────────────────────────────
{
    const picks = [[0, 3], [3, 10], [4, 12]];
    let worst = 0;
    for (const [i, j] of picks) {
        const q = GH_KINK_Q[j], it = GH_KINK_INV_TAU[i];
        const g = I.fastestGrowth(I.goldHoyle(q), 1, { kAbsMin: it * q, lamMin: 1e-9 }).growth;
        worst = Math.max(worst, rel(Number(g.toPrecision(6)), GH_KINK_GROWTH[i][j]));
    }
    check('table rows re-derive from fastestGrowth (3 sampled cells)', worst < 1e-9,
        `worst ${worst.toExponential(1)} — full check: node scripts/bake-flux-rope-instability.mjs --check`);
    let nodes = 0;
    for (let i = 0; i < GH_KINK_INV_TAU.length; i++) {
        for (let j = 0; j < GH_KINK_Q.length; j++) {
            const tau = GH_KINK_INV_TAU[i] > 0 ? 1 / GH_KINK_INV_TAU[i] : 1e9;
            if (rel(S.kinkGrowth(GH_KINK_Q[j], tau), GH_KINK_GROWTH[i][j]) > 1e-12 && GH_KINK_GROWTH[i][j] > 0) nodes++;
        }
    }
    check('kinkGrowth interpolates exactly through every node', nodes === 0, `${nodes} off`);
    check('kinkGrowth holds above q = 4 and vanishes below 0.3',
        S.kinkGrowth(9, 5) === S.kinkGrowth(4, 5) && S.kinkGrowth(0.25, 5) === 0);
}

// ── 6. Rope assessment along the kernel's own laws ─────────────────────────
{
    const rope = { ...P.ST_PATRICK_FIT.rope };
    const a = S.assessRope(rope);
    check('twist angle q = 2τσ/d grows as d^(n_σ−1) in transit', a.q1 > a.q0
        && rel(a.q1 / a.q0, Math.pow(a.track.at(-1).d / a.track[0].d, 0.14)) < 1e-9,
        `q ${a.q0.toFixed(2)} → ${a.q1.toFixed(2)}`);
    const fine = S.assessRope(rope, { steps: 4000 });
    check('e-fold quadrature converged (400 vs 4000 nodes)', rel(a.efolds, fine.efolds) < 0.01,
        `${a.efolds.toFixed(4)} vs ${fine.efolds.toFixed(4)}`);
    // γ ∝ v_A ∝ n^−1/2 at every distance ⇒ N scales EXACTLY as √(n_ref/n).
    const dense = S.assessRope(rope, { density: { ...S.DENSITY, n1AuCm3: 4 * S.DENSITY.n1AuCm3 } });
    check('e-folds scale as n^−1/2 (density identity)', rel(dense.efolds, a.efolds / 2) < 1e-9);
    check('Lundquist ropes are classed stable', S.assessRope({ ...rope, profile: 'lundquist' }).efolds === 0);

    // THE MEASURED FINDING: no fitted preset's kink reaches the nonlinear
    // line (ln 100 = 4.6 e-folds) before 1 AU. Pinned — if a re-fit crosses
    // it, the kernel's "rope keeps its twist and orientation" assumption no
    // longer holds for that event, and this gate says so.
    const all = [];
    (function walk(o, path) {
        for (const [k, v] of Object.entries(o)) {
            if (!v || typeof v !== 'object') continue;
            if (v.twistTurns !== undefined && v.sigma1AuAu !== undefined) all.push([path + k, S.assessRope(v)]);
            else walk(v, path + k + '.');
        }
    })(P, '');
    const worst = all.reduce((m, x) => (x[1].efolds > m[1].efolds ? x : m));
    check(`every preset rope stays below ${S.EFOLD_NONLINEAR.toFixed(1)} e-folds before 1 AU`,
        all.length >= 10 && worst[1].efolds < S.EFOLD_NONLINEAR,
        `${all.length} ropes, most twisted ${worst[0]}: N ${worst[1].efolds.toFixed(2)}`);
    check('St. Patrick v1 fit (τ = 7, q₁AU 2.03): ~1.1 e-folds, growth time ~190 h at 1 AU',
        rel(a.efolds, 1.07) < 0.05 && a.growthTimeH1Au > 150 && a.growthTimeH1Au < 240,
        `N ${a.efolds.toFixed(2)}, ${a.growthTimeH1Au.toFixed(0)} h`);
    // What it TAKES (measured): twist alone is not enough — τ 15, σ 0.2 AU,
    // a slow rope still stops at ~3 e-folds with 30 nT; it needs a STRONG
    // field too (v_A ∝ B). q > 4 is held by the table, so these are lower
    // bounds.
    const twisted = S.assessRope({ ...rope, twistTurns: 15, sigma1AuAu: 0.2, v0Kms: 450, b1AuNt: 30 });
    const strong = S.assessRope({ ...rope, twistTurns: 15, sigma1AuAu: 0.2, v0Kms: 450, b1AuNt: 60 });
    check('τ 15 / σ 0.2 AU / slow: linear at 30 nT, nonlinear at 60 nT (N ∝ B)',
        twisted.verdict.id === 'growing' && strong.verdict.id === 'nonlinear'
        && rel(strong.efolds, 2 * twisted.efolds) < 1e-9,
        `N ${twisted.efolds.toFixed(2)} → ${strong.efolds.toFixed(2)}`);
}

// ── 7. Ensemble layer over a kernel-shaped member record ──────────────────
{
    const M = 4, S9 = 9, rope = P.ST_PATRICK_FIT.rope;
    const mp = new Float32Array(M * S9);
    const twists = [3, 5, 7, 15];
    twists.forEach((tw, m) => mp.set([0, 0, 0, 450, 0.3e-7, 0.2, 1, tw, 60], m * S9));
    const ens = { members: M, memberStride: S9, ropesPerMember: 1, memberParams: mp };
    const st = S.ensembleStability(ens, [rope]);
    check('ensembleStability: one entry per rope, fraction nonlinear counts members',
        st.length === 1 && st[0].fracNonlinear === 0.25, `nonlinear ${st[0].fracNonlinear}`);
    const wst = S.ensembleStability(ens, [rope], { weights: new Float32Array([0, 0, 0, 1]) });
    check('assimilation weights carry through', wst[0].fracNonlinear === 1 && wst[0].efoldsP50 > S.EFOLD_NONLINEAR);
    check('a pre-§22 member record (stride 7) yields null, never a guess',
        S.ensembleStability({ ...ens, memberStride: 7 }, [rope]) === null);
}

// ── 8. The live page's split (efolds once, re-weight cheaply) ─────────────
{
    const M = 6, S9 = 9, rope = P.ST_PATRICK_FIT.rope;
    const mp = new Float32Array(M * S9);
    [2, 4, 6, 9, 12, 15].forEach((tw, m) => mp.set([0, 0, 0, 500, 0.3e-7, 0.18, 1, tw, 45], m * S9));
    const ens = { members: M, memberStride: S9, ropesPerMember: 1, memberParams: mp };
    const w = new Float32Array([1, 0, 2, 0, 1, 3]);
    const a = S.ensembleStability(ens, [rope], { weights: w })[0];
    const b = S.summarizeStability(S.ensembleEfolds(ens, [rope]), [rope], w)[0];
    check('ensembleEfolds + summarizeStability ≡ ensembleStability (same weights)',
        Object.keys(a).every((k) => (k === 'verdict' ? a.verdict.id === b.verdict.id
            : k === 'modes' ? JSON.stringify(a.modes) === JSON.stringify(b.modes) : Object.is(a[k], b[k]))));
    check('ensembleEfolds refuses a stride-7 record', S.ensembleEfolds({ ...ens, memberStride: 7 }, [rope]) === null);
}

// ── 9. The REAL ledger: every forecast locked Aug–Sep 2026 ────────────────
// tests/fixtures/flux-rope-ledger-2026-09.json is production data (never
// hand-edit). Each lock froze the DONKI kinematics it ran on; re-seeding
// the live page's DONKI preset from them and running the REAL kernel
// ensemble puts the kink layer on exactly the population the daily loop
// scores. MEASURED 2026-12-11: no lock's ensemble came near the nonlinear
// line (most extreme member ≈ 2 e-folds, ≤ 1 % of members past 4.6), so a
// kink-based filter or relaxation would not have moved one scored
// forecast. If this ever fails the decision in spec §22 must be revisited
// — do not loosen it to pass.
{
    const fx = JSON.parse(await readFile(fileURLToPath(new URL('./fixtures/flux-rope-ledger-2026-09.json', import.meta.url))));
    const k = await loadFluxRopeKernel(await readFile(fileURLToPath(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url))));
    let worstP95 = 0, worstFrac = 0, n = 0;
    for (const lock of fx.locks) {
        const i = lock.inputs;
        const pre = donkiToPreset({ id: lock.event_id, timeIso: i.launch, speedKms: i.v0_kms,
            halfAngleDeg: i.half_deg, lonDeg: i.lon_deg, latDeg: i.lat_deg, earthDirected: true });
        const rope = { ...pre.rope, wKms: i.w_eff_kms, gammaPerKm: i.gamma_eff_per_km };
        k.setRopes([rope]);
        k.setSpreads({ ...pre.spreads, sigV0Kms: i.sig_v0_kms });
        const ens = k.ensembleRun(i.seed >>> 0, 200, 0, 3600, 120);
        const st = S.ensembleStability(ens, [rope])[0];
        worstP95 = Math.max(worstP95, st.efoldsP95);
        worstFrac = Math.max(worstFrac, st.fracNonlinear);
        n++;
    }
    check(`real ledger (${n} locks): every ensemble stays far below the nonlinear line`,
        n === 30 && worstP95 < 3 && worstFrac <= 0.02,
        `worst 95th-pct ${worstP95.toFixed(2)} e-folds · worst share past ${S.EFOLD_NONLINEAR.toFixed(1)}: ${(worstFrac * 100).toFixed(1)}%`);
}


// ── 10. The kink's SHAPE and MARGIN (what the visuals draw) ───────────────
// The eigenfunction is held to an INDEPENDENT fixed-step RK4 of the same
// Euler–Lagrange ODE (built here from the exported coefficients, not the
// solver's adaptive integrator), to its own boundary condition, and to the
// structure every kink has; the margin to the identity N ∝ B.
{
    const q = 1.37, k = -1.0, prof = I.goldHoyle(q);
    const lam = I.largestEigenvalue(prof, 1, k, { lamMin: 1e-10 });
    const mode = I.eigenmode(prof, 1, k, lam, { n: 49 });
    check('eigenmode at an eigenvalue satisfies the free boundary (𝔇 ≈ 0)', Math.abs(mode.residual) < 1e-8,
        `𝔇 ${mode.residual.toExponential(1)}`);
    const off = I.eigenmode(prof, 1, k, lam * 1.3, { n: 49 });
    check('NEGATIVE CONTROL: off the eigenvalue the boundary is violated', Math.abs(off.residual) > 1e-2,
        `𝔇 ${off.residual.toExponential(1)}`);
    check('the fastest m = 1 kink is nodeless and moves the axis (ξ(0) = max)',
        mode.nodes === 0 && Math.abs(mode.xi[0] - 1) < 1e-12);
    // Independent RK4, 24 000 fixed steps from the same regular start.
    const R0 = 1e-3, N = 48 * 500, h = (1 - R0) / N; // a multiple of the 48 intervals: samples land ON RK4 nodes
    const fdot = (r, y) => { const c = I.coefficients(prof, 1, k, lam, r); return [y[1] / c.f, c.g * y[0]]; };
    let y = [1, 0], r = R0;
    const ref = [[r, y[0]]];
    for (let i = 0; i < N; i++) {
        const k1 = fdot(r, y), k2 = fdot(r + h / 2, [y[0] + h / 2 * k1[0], y[1] + h / 2 * k1[1]]);
        const k3 = fdot(r + h / 2, [y[0] + h / 2 * k2[0], y[1] + h / 2 * k2[1]]);
        const k4 = fdot(r + h, [y[0] + h * k3[0], y[1] + h * k3[1]]);
        y = [y[0] + h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]), y[1] + h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])];
        r += h; ref.push([r, y[0]]);
    }
    const mx = Math.max(...ref.map((e) => Math.abs(e[1])));
    const sg = ref.at(-1)[1] < 0 ? -1 : 1;
    let worstXi = 0;
    for (let i = 0; i < mode.r.length; i++) {
        const j = Math.round((mode.r[i] - R0) / h);
        worstXi = Math.max(worstXi, Math.abs(mode.xi[i] - sg * ref[j][1] / mx));
    }
    check('eigenfunction matches an independent fixed-step RK4 of the ODE', worstXi < 1e-6,
        `max |Δξ| ${worstXi.toExponential(1)}`);
    // Recording is additive: the integrator's answer is bit-identical.
    const a1 = I.integrate(prof, 1, k, lam), a2 = I.integrate(prof, 1, k, lam, { record: [] });
    check('integrate(record) leaves the solution bit-identical', Object.is(a1.xi, a2.xi) && Object.is(a1.P, a2.P));
    // An m = 2 mode does not move the axis (ξ ~ r^{m−1} → 0).
    const cc = I.circularCylindrical(1, 1, 2.0, 0.6);
    const f2 = I.fastestGrowth(cc, 2);
    const m2 = I.eigenmode(cc, 2, f2.k, f2.lam);
    check('an m = 2 mode leaves the axis in place (ξ(0) → 0)', Math.abs(m2.xi[0]) < 0.01, `ξ(0) ${m2.xi[0].toExponential(1)}`);

    // The baked wavenumber table is the solver's, and kinkK interpolates it.
    let worstK = 0;
    for (const [i, j] of [[0, 3], [3, 10]]) {
        const qq = GH_KINK_Q[j], it = GH_KINK_INV_TAU[i];
        const f = I.fastestGrowth(I.goldHoyle(qq), 1, { kAbsMin: it * qq, lamMin: 1e-9 });
        worstK = Math.max(worstK, rel(Number(f.k.toPrecision(6)), GH_KINK_K[i][j]));
    }
    check('k̃ table re-derives from fastestGrowth (2 sampled cells)', worstK < 1e-9, `worst ${worstK.toExponential(1)}`);
    check('kinkK passes through a node; the finite-length cut |k̃| ≥ q/τ holds in every cell',
        S.kinkK(GH_KINK_Q[10], 1 / GH_KINK_INV_TAU[3]) === GH_KINK_K[3][10]
        && GH_KINK_INV_TAU.every((it, i) => GH_KINK_Q.every((qq, j) => GH_KINK_K[i][j] === 0 || Math.abs(GH_KINK_K[i][j]) >= it * qq - 1e-9)));
    const shape = S.kinkShape(1.5, 6);
    check('kinkShape: an exact eigenfunction at the rope\'s own q (not a grid node)',
        shape && Math.abs(shape.residual) < 1e-8 && shape.nodes === 0 && shape.wavelengthR > 2 * Math.PI / 2,
        shape ? `k̃ ${shape.k.toFixed(3)}, wavelength ${shape.wavelengthR.toFixed(2)} R` : 'null');
    check('kinkShape refuses Lundquist ropes and ropes of ≤ 1 turn',
        S.kinkShape(1.5, 6, { profile: 'lundquist' }) === null && S.kinkShape(1.5, 0.9) === null);

    // Amplitude: the seed and the nonlinear line are ONE assumption.
    check('kinkAmplitude reaches the rope radius exactly at EFOLD_NONLINEAR',
        Math.abs(S.SEED_FRACTION * Math.exp(S.EFOLD_NONLINEAR) - 1) < 1e-12
        && S.kinkAmplitude(S.EFOLD_NONLINEAR + 1).linear === false && S.kinkAmplitude(6).amplitude === 1);

    // Margin: N ∝ B exactly, so the field it names reaches the line exactly.
    const rope = { ...P.ST_PATRICK_FIT.rope };
    const mg = S.kinkMargin(rope);
    const atB = S.assessRope({ ...rope, b1AuNt: mg.b1AuNeededNt }, { steps: 140 }).efolds;
    check('kinkMargin: the named B₁AU reaches 4.6 e-folds exactly (N ∝ B)', rel(atB, S.EFOLD_NONLINEAR) < 1e-9,
        `B₁AU ${rope.b1AuNt} → ${mg.b1AuNeededNt.toFixed(1)} nT (×${mg.bFactor.toFixed(2)})`);
    const weak = { ...rope, b1AuNt: 60, sigma1AuAu: 0.2, twistTurns: 4, v0Kms: 400 };
    const mw = S.kinkMargin(weak);
    const atTau = mw.tauNeeded ? S.assessRope({ ...weak, twistTurns: mw.tauNeeded }, { steps: 140 }).efolds : NaN;
    check('kinkMargin: the named twist reaches the line (bisection)', mw.tauNeeded > 4 && Math.abs(atTau - S.EFOLD_NONLINEAR) < 1e-3,
        `τ ${weak.twistTurns} → ${mw.tauNeeded?.toFixed(2)} turns, N ${atTau.toFixed(4)}`);
    const tr = S.assessRope(rope).track;
    const mid = S.trackAt(tr, tr[200].t);
    check('trackAt reproduces a track node', rel(mid.N, tr[200].N) < 1e-12 && rel(mid.q, tr[200].q) < 1e-12);
}

// ── 11. The higher modes (m = 2, 3) and the rope inside a train ──────────
{
    // Tables re-derive from the solver; m = 2/3 rows do not depend on τ —
    // their fastest wavelength always fits (|k̃| > q/τ even at τ = 1).
    let worst = 0;
    for (const [i, j, mm, G] of [[0, 3, 2, GH_MODE2_GROWTH], [5, 12, 3, GH_MODE3_GROWTH]]) {
        const q = GH_KINK_Q[j], it = GH_KINK_INV_TAU[i];
        const g = I.fastestGrowth(I.goldHoyle(q), mm, { kAbsMin: it * q, lamMin: 1e-9 }).growth;
        worst = Math.max(worst, rel(Number(g.toPrecision(6)), G[i][j]));
    }
    check('m = 2, 3 tables re-derive from fastestGrowth (2 sampled cells)', worst < 1e-9, `worst ${worst.toExponential(1)}`);
    check('the length cut never binds m = 2, 3: every 1/τ row is the same, and |k̃| > q at every cell',
        [GH_MODE2_GROWTH, GH_MODE3_GROWTH].every((G) => G.every((row) => row.every((v, j) => v === G[0][j])))
        && GH_MODE2_K[0].every((k, j) => Math.abs(k) > GH_KINK_Q[j]));
    // Force-free: the kink is fastest at τ = 4 at every q; m = 2 wins only
    // where the kink's long wavelength is cut (1/τ = 0.9, q ≥ 1.4).
    const qs = [0.5, 1, 1.4, 2, 3, 4];
    const ratio4 = qs.map((q) => S.modeGrowth(1, q, 4) / S.modeGrowth(2, q, 4));
    const ratioShort = qs.map((q) => S.modeGrowth(1, q, 1 / 0.9) / S.modeGrowth(2, q, 1 / 0.9));
    check('force-free rope of 4 turns: the kink outgrows m = 2 at every twist (×1.3–3.2)',
        ratio4.every((r) => r > 1.25) && S.modeGrowth(2, 2, 4) > S.modeGrowth(3, 2, 4), ratio4.map((r) => r.toFixed(2)).join(' '));
    check('a rope just over one turn: m = 2 outgrows the cut kink at q ≥ 1.4, not below',
        ratioShort.slice(2).every((r) => r < 1) && ratioShort[0] > 1, ratioShort.map((r) => r.toFixed(2)).join(' '));
    check('modeGrowth(1) ≡ kinkGrowth and modeK(1) ≡ kinkK',
        Object.is(S.modeGrowth(1, 1.7, 5), S.kinkGrowth(1.7, 5)) && Object.is(S.modeK(1, 1.7, 5), S.kinkK(1.7, 5)));

    // Per-mode e-folds: the m = 1 entry IS the old number; the verdict reads
    // the fastest mode and names it.
    const sp = S.assessRope(P.ST_PATRICK_FIT.rope);
    check('assessRope.modes[0] is the kink e-fold count; m = 2, 3 are smaller; dominant = 1',
        Object.is(sp.modes[0].efolds, sp.efolds) && sp.modes[1].efolds < sp.efolds && sp.modes[2].efolds < sp.modes[1].efolds && sp.dominant === 1,
        sp.modes.map((m) => m.efolds.toFixed(3)).join(' · '));
    const fat = { ...P.ST_PATRICK_FIT.rope, twistTurns: 1.12, sigma1AuAu: 0.8, b1AuNt: 300 };
    const fa = S.assessRope(fat);
    check('a fat one-turn rope: m = 2 is fastest and the verdict names it', fa.dominant === 2 && fa.verdict.mode === 2
        && /m = 2/.test(fa.verdict.text), `${fa.modes.map((m) => m.efolds.toFixed(2)).join(' · ')} — ${fa.verdict.id}`);

    // The m ≥ 2 modes are INTERNAL: axis still, edge < 1 %, the peak moving
    // inward as the twist grows.
    const peaks = [];
    let edgeMax = 0, axisMax = 0;
    for (const q of [0.6, 1, 1.5, 2.5, 3.8]) {
        for (const mm of [2, 3]) {
            const sh = S.modeShape(mm, q, 4);
            let im = 0;
            sh.xi.forEach((v, i) => { if (Math.abs(v) > Math.abs(sh.xi[im])) im = i; });
            if (mm === 2) peaks.push(sh.r[im]);
            edgeMax = Math.max(edgeMax, Math.abs(sh.xi[sh.xi.length - 1]));
            axisMax = Math.max(axisMax, Math.abs(sh.xi[0]));
        }
    }
    check('m = 2, 3 modes are internal: axis ≤ 1 %, edge < 1 % of the peak, peak moving inward with twist',
        axisMax <= 0.011 && edgeMax < 0.01 && peaks.every((r, i) => i === 0 || r <= peaks[i - 1]) && peaks[0] > 0.4 && peaks[4] < 0.2,
        `edge ≤ ${edgeMax.toExponential(1)}, m = 2 peak r ${peaks.map((r) => r.toFixed(2)).join(' → ')}`);
    // Two-sided shot: a sharply localised mode, joined in value AND slope;
    // the one-sided shot (the negative control) grows again at the edge.
    const hq = S.modeShape(3, 3.2, 4);
    const one = I.eigenmode(I.goldHoyle(3.2), 3, hq.k, hq.lam, { twoSided: false });
    check('a localised mode (m = 3, q 3.2) is shot from both ends and the halves meet in slope',
        hq.twoSided && hq.joinSlope < 1e-6 && Math.abs(hq.xi[hq.xi.length - 1]) < 1e-3,
        `join slope ${hq.joinSlope.toExponential(1)}, edge ${hq.xi[hq.xi.length - 1].toExponential(1)}`);
    check('NEGATIVE CONTROL: shot from the axis alone it misses the boundary and grows at the edge',
        Math.abs(one.residual) > 1 && Math.abs(one.xi[one.xi.length - 1]) > 0.05,
        `𝔇 ${one.residual.toFixed(2)}, edge ${one.xi[one.xi.length - 1].toFixed(2)}`);
    const kinkOne = S.modeShape(1, 1.5, 6);
    check('a well-conditioned mode stays one-sided (the kink: twoSided false)', kinkOne.twoSided === false);

    // The rope inside a train (§16) — the kernel's own trajectories.
    const k = await loadFluxRopeKernel(await readFile(fileURLToPath(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url))));
    const G = P.GANNON_FIT;
    k.setRopes(G.interactionRopes);
    k.setInteraction({ enabled: false });
    const off = S.assessTrain(k, G.interactionRopes);
    const idErr = Math.max(...off.flatMap((x) => x.train.modes.map((m, j) => rel(m.efolds, x.alone.modes[j].efolds))));
    check('interaction off: the train walk IS assessRope (kernel probes = the §5 closed form)', idErr < 1e-12,
        `worst ${idErr.toExponential(1)}`);
    k.setInteraction({ enabled: true, ...G.interaction });
    const on = S.assessTrain(k, G.interactionRopes);
    check('Gannon, interaction on: the follower rides the wake — sooner, and fewer e-folds',
        on[1].train.transitH < on[1].alone.transitH - 5 && on[1].dN < -0.03 && on[1].train.maxBoost === 1,
        `${on[1].alone.transitH.toFixed(1)} → ${on[1].train.transitH.toFixed(1)} h, ΔN ${on[1].dN.toFixed(3)}`);
    check('Gannon, interaction on: the leader is squeezed (field ×1.3+) on an unchanged trajectory',
        on[0].train.maxBoost > 1.3 && rel(on[0].train.transitH, on[0].alone.transitH) < 1e-9 && Math.abs(on[0].dN) > 1e-4,
        `B ×${on[0].train.maxBoost.toFixed(2)}, ΔN ${on[0].dN.toFixed(4)}`);
    const noSq = S.assessTrainRope(G.interactionRopes[0], { ...S.trainProbe(k, 0), rearC: () => 0 });
    check('NEGATIVE CONTROL: the leader’s change is the squeeze — remove rear_c and it flies as if alone',
        rel(noSq.efolds, on[0].alone.efolds) < 1e-12);
    const fcRope = { ...G.interactionRopes[0], frontC: 0.6 };
    check('the static §15 front lobe is not a train effect: front_c leaves the walk unchanged',
        Object.is(S.assessTrainRope(fcRope, S.trainProbe(k, 0)).efolds, on[0].train.efolds));
}

// ── 12. The modes in detail: dispersion and where each mode lives ────────
// The "modes in detail" panel draws dispersionCurve and modeProfiles — every
// point an eigenvalue solved for the rope's own twist. At the baked table's
// nodes the fastest wave that FITS must be the table's growth (the e-folds
// integrate the table, the picture the solver). Measured: equal to 1e-3 at
// every node checked except right AT the length cut (q 1, 1/τ 0.9, m = 1),
// where the refined curve finds 6 % MORE than the bake's grid — the band is
// steep there and the bake stepped over it. Pinned as measured (the table
// under-reads there; never loosen the other nodes to hide it).
{
    const rows = [];
    for (const [qi, ti] of [[3, 2], [6, 2], [6, 4], [8, 2]]) {
        const q = GH_KINK_Q[qi], tau = 1 / GH_KINK_INV_TAU[ti];
        for (const m of [1, 2, 3]) {
            const c = S.dispersionCurve(m, q, tau);
            rows.push({ q, tau, m, curve: c.best.growth, table: S.modeGrowth(m, q, tau), cut: c.kCut, best: c.best.k });
        }
    }
    const off = rows.filter((r) => Math.abs(r.curve / r.table - 1) > 2e-3);
    const known = off.length === 1 && off[0].q === 1 && off[0].m === 1 && Math.abs(off[0].tau - 1 / 0.9) < 1e-9
        && off[0].curve / off[0].table > 1.04 && off[0].curve / off[0].table < 1.08;
    check('dispersion: each mode\'s fastest wave that fits IS the baked growth (12 nodes, ≤ 0.2 %)',
        off.length === 0 || known, rows.map((r) => `q${r.q} τ${r.tau.toFixed(2)} m${r.m} ${(r.curve / r.table).toFixed(4)}`).join(' '));
    check('…except right at the length cut, where the bake under-reads by ~6 % (pinned as measured)', known,
        off.map((r) => `${(r.curve / r.table).toFixed(3)}`).join());
    check('the fastest fitting wave never lies in the band longer than the rope', rows.every((r) => Math.abs(r.best) >= r.cut - 1e-12));
    // Each band sits below |k̃| = m·q (the boundary resonance): 0.84–0.96 of it at q 1, 0.6–0.95 at q 2.
    const c3 = [1, 2, 3].map((m) => S.dispersionCurve(m, 2, 4));
    check('each band sits below |k̃| = m·q (0.55–1 of it), ordered by m', c3.every((c) => -c.best.k < c.m * 2 && -c.best.k > 0.55 * c.m * 2)
        && c3[0].best.growth > c3[1].best.growth && c3[1].best.growth > c3[2].best.growth,
        c3.map((c) => `m${c.m} k ${c.best.k.toFixed(2)} g ${c.best.growth.toExponential(2)}`).join(', '));
    // Control: without the refinement the grid alone misses the m = 3 peak.
    const raw = S.dispersionFrom(3, 1, 1 / 0.5, S.dispersionKs(3, 1), S.dispersionKs(3, 1).map((k) => S.dispersionPoint(3, 1, k)));
    check('…control: the k grid alone (no refinement) misses the m = 3 peak by > 5 %',
        raw.best.growth < 0.95 * S.modeGrowth(3, 1, 2), `${(raw.best.growth / S.modeGrowth(3, 1, 2)).toFixed(3)}`);
    // Where each mode lives: the kink peaks on the axis, m = 2, 3 on an
    // inner surface, the edge moves only a few per cent of the peak.
    const P3 = S.modeProfiles(3, 4);
    check('profiles: kink on the axis, m = 2, 3 on an inner surface, every edge ≤ 7 % of the peak',
        P3[0].rPeak < 0.01 && P3[0].axis > 0.99 && P3.slice(1).every((p) => p.rPeak > 0.1 && p.rPeak < 0.6 && p.axis < 0.05)
            && P3.every((p) => p.edge < 0.07),
        P3.map((p) => `m${p.m} peak ${p.rPeak.toFixed(2)} edge ${(100 * p.edge).toFixed(1)} %`).join(', '));
}

console.log(failures ? `\n${failures} failure(s)` : '\nall flux-rope instability checks passed');
process.exit(failures ? 1 : 0);

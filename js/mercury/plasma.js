/**
 * mercury/plasma.js — the plasma between the solar wind and the ground.
 * PURE. Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The first version of this page sputtered the ground with ions arriving at
 * the solar wind's FLOW energy (½mv², a cold beam). That is not what reaches
 * the cusp. The wind first crosses the bow shock, where its flow energy is
 * turned into heat; the shocked sheath plasma then slows toward the nose and
 * heats further; and it is that hot, slow sheath plasma that streams down
 * the open cusp field lines. This kernel follows it.
 *
 * ── 1. THE BOW SHOCK (Rankine–Hugoniot, oblique MHD) ──────────────────────
 * In the shock frame with the upstream flow along the shock normal, the six
 * conservation laws (mass, normal and tangential momentum, the normal field,
 * the tangential electric field and energy) are solved EXACTLY: for a trial
 * compression r the tangential laws give the field and flow behind the shock
 * in closed form, the normal momentum gives the pressure, and r is the root
 * of the energy-flux mismatch. The FAST shock is the root with the largest
 * compression whose tangential field grows. Nothing is taken from a
 * remembered formula: the gate re-evaluates all six fluxes on both sides to
 * 1e-9, checks the entropy rises, and recovers the gas-dynamic jump
 * (γ+1)M²/((γ−1)M²+2) in the field-parallel limit.
 *
 * At the nose the shock normal points at the Sun, and Mercury's Parker
 * spiral is only ~20° from radial — so the subsolar bow shock is
 * QUASI-PARALLEL most of the time (θ_Bn < 45°), unlike Earth's (~45°). A
 * quasi-parallel shock is turbulent and reflects ions upstream (the
 * foreshock); the RH jump is its average, not its structure.
 *
 * ── 2. THE SHEATH SLOWS TO THE NOSE ───────────────────────────────────────
 * From behind the shock the plasma decelerates adiabatically to rest at the
 * stagnation point (Bernoulli: total enthalpy h + ½v² is conserved, h =
 * γp/((γ−1)ρ)). The pile-up of field against the magnetopause (the plasma
 * depletion layer) is NOT modelled.
 *
 * ── 3. WHO GETS THE HEAT ──────────────────────────────────────────────────
 * Shocks heat ions far more than electrons. The RH pressure is shared with
 * T_i/T_e = `ION_HEATING.TiOverTe` behind the shock, and alphas take
 * `alphaTempRatio` × the proton temperature (roughly mass-proportional
 * heating). Both from memory, `verified` false.
 *
 * ── 4. THE IONS THAT COME DOWN ────────────────────────────────────────────
 * Sheath ions entering a cusp are modelled as an isotropic Maxwellian at the
 * stagnation ion temperature, so the flux hitting the ground has the
 * flux-weighted energy spectrum j(E) ∝ E·e^{−E/kT} (mean 2kT). The
 * sputtering yield is averaged over it (`spectrumYield`). Because the yield
 * rises steeply above threshold, the hot tail does much of the work.
 *
 * ── 5. MOST OF THEM NEVER ARRIVE: THE LOSS CONE ───────────────────────────
 * The field strengthens ~3–6× from the magnetopause to the ground in a cusp.
 * An ion's magnetic moment is conserved, so only those within the loss cone
 * sin²α < B_top/B_ground reach the surface; the rest mirror and go back
 * out. For an isotropic population that is a FLUX fraction of exactly
 * B_top/B_ground (gated by quadrature and by the Boris pusher in
 * trajectories.js). The page prints it beside the entry efficiency η it
 * informs.
 */

import { M_P_KG, MU0, K_B } from './solar-wind.js';
import { yieldFor, TARGET, AMU_KG, EV_J } from './sputtering.js';
import { traceFromSurface } from './magnetosphere.js';

export const GAMMA = 5 / 3;
export const ION_HEATING = Object.freeze({
    TiOverTe: 6, alphaTempRatio: 4,
    verified: false,
    source: 'Magnetosheath ion/electron temperature ratio ~5–10 and roughly mass-proportional ion heating at collisionless shocks — from memory',
});

/** Upstream state (SI) from a windAt() result. Electrons are taken at the proton temperature. */
export function upstreamState(w) {
    const a = w.alphaFraction;
    const n = w.n * 1e6;
    return {
        rho: n * M_P_KG * (1 + 4 * a),
        u: w.v * 1e3,
        p: n * K_B * w.tK * ((1 + a) + (1 + 2 * a)),
        B: w.B * 1e-9,
        nP: n, alphaFraction: a, tK: w.tK,
    };
}

/** The six fluxes across a planar discontinuity (shock frame, x = normal). */
export function fluxes({ rho, u, v, p, Bx, By }, gamma = GAMMA) {
    return [
        rho * u,
        rho * u * u + p + By * By / (2 * MU0),
        rho * u * v - Bx * By / MU0,
        Bx,
        u * By - v * Bx,
        rho * u * 0.5 * (u * u + v * v) + gamma / (gamma - 1) * p * u + (u * By * By - v * Bx * By) / MU0,
    ];
}

function downstreamFor(r, up, Bx, By1, gamma) {
    const { rho, u, p } = up;
    const u2 = u / r, rho2 = rho * r;
    const vAx2 = Bx * Bx / (MU0 * rho);
    const denom = u * u2 - vAx2;
    const By2 = Math.abs(By1) < 1e-30 ? 0 : By1 * (u * u - vAx2) / denom;
    const v2 = Bx * (By2 - By1) / (MU0 * rho * u);
    const p2 = p + rho * u * u * (1 - 1 / r) + (By1 * By1 - By2 * By2) / (2 * MU0);
    return { rho: rho2, u: u2, v: v2, p: p2, Bx, By: By2 };
}

/**
 * Oblique MHD Rankine–Hugoniot jump for a fast shock.
 * @param up   upstreamState(...)
 * @param thetaBnDeg  angle between the upstream field and the shock normal
 */
export function shockJump(up, thetaBnDeg, gamma = GAMMA) {
    const th = thetaBnDeg * Math.PI / 180;
    const Bx = up.B * Math.cos(th), By1 = up.B * Math.sin(th);
    const s1 = { rho: up.rho, u: up.u, v: 0, p: up.p, Bx, By: By1 };
    const F1 = fluxes(s1, gamma);
    const res = (r) => fluxes(downstreamFor(r, up, Bx, By1, gamma), gamma)[5] - F1[5];
    const rMax = (gamma + 1) / (gamma - 1);
    const N = 4000;
    const roots = [];
    let a = 1 + 1e-7, fa = res(a);
    for (let k = 1; k <= N; k++) {
        const b = 1 + 1e-7 + (rMax - 1 - 2e-7) * k / N, fb = res(b);
        if (isFinite(fa) && isFinite(fb) && (fa <= 0) !== (fb <= 0)) {
            let lo = a, hi = b, flo = fa;
            for (let it = 0; it < 200; it++) {
                const mid = 0.5 * (lo + hi), fm = res(mid);
                if ((fm <= 0) === (flo <= 0)) { lo = mid; flo = fm; } else hi = mid;
                if (hi - lo < 1e-15 * hi) break;
            }
            roots.push(0.5 * (lo + hi));
        }
        a = b; fa = fb;
    }
    // Fast shock: compressive, tangential field grows (or stays 0), pressure positive, entropy rises.
    const entropy = (s) => s.p / Math.pow(s.rho, gamma);
    const ok = roots.map(r => ({ r, s: downstreamFor(r, up, Bx, By1, gamma) }))
        .filter(({ s }) => s.p > 0 && Math.abs(s.By) >= Math.abs(By1) * (1 - 1e-9) && entropy(s) > entropy(s1));
    if (!ok.length) return { shock: false, thetaBnDeg, reason: 'no compressive fast-shock solution (the flow is sub-fast)' };
    const { r, s } = ok[ok.length - 1];
    const F2 = fluxes(s, gamma);
    const resid = F1.map((f, k) => Math.abs(f - F2[k]) / Math.max(Math.abs(f), Math.abs(F2[k]), 1e-30));
    return { shock: true, thetaBnDeg, regime: thetaBnDeg < 45 ? 'quasi-parallel' : 'quasi-perpendicular',
        r, up: s1, down: s, residual: Math.max(...resid.filter((_, k) => k !== 3 || Bx !== 0)),
        Bratio: Math.hypot(Bx, s.By) / up.B, entropyRatio: entropy(s) / entropy(s1) };
}

/** Gas-dynamic (field-free) compression for sonic Mach M. */
export function gasDynamicCompression(M, gamma = GAMMA) {
    return (gamma + 1) * M * M / ((gamma - 1) * M * M + 2);
}

/** Adiabatic slowing to rest (Bernoulli). Returns the stagnation state. */
export function stagnation(s, gamma = GAMMA) {
    const h = gamma / (gamma - 1) * s.p / s.rho;
    const h0 = h + 0.5 * (s.u * s.u + s.v * s.v);
    const ratio = h0 / h;
    return { rho: s.rho * Math.pow(ratio, 1 / (gamma - 1)), p: s.p * Math.pow(ratio, gamma / (gamma - 1)), Tratio: ratio, h0 };
}

/** Split a plasma pressure into ion and electron temperatures (K). */
export function splitTemperatures(p, rho, alphaFraction, TiOverTe = ION_HEATING.TiOverTe) {
    const nP = rho / (M_P_KG * (1 + 4 * alphaFraction));
    const Te = p / (K_B * nP * ((1 + alphaFraction) * TiOverTe + (1 + 2 * alphaFraction)));
    return { nP, Ti: TiOverTe * Te, Te };
}

/** Mean of fn(E) over a flux-weighted Maxwellian j(E) ∝ E e^{−E/kT} (E, kT in the same units). */
export function fluxMaxwellAverage(fn, kT, { n = 400, lo = 1e-3, hi = 40 } = {}) {
    // Integrate in x = E/kT on a log grid: ∫ f(x kT) x e^{−x} dx, weight normalised to 1 = Γ(2).
    let num = 0, den = 0;
    const a = Math.log(lo), b = Math.log(hi), h = (b - a) / n;
    for (let k = 0; k <= n; k++) {
        const x = Math.exp(a + k * h), w = (k === 0 || k === n ? 0.5 : 1) * x * x * Math.exp(-x);
        num += w * fn(x * kT); den += w;
    }
    return num / den;
}

/** Sputter yield averaged over the flux-weighted Maxwellian at kT (keV). */
export function spectrumYield(ion, kTkeV, mode = 'reference') {
    return fluxMaxwellAverage((E) => yieldFor(ion, E, mode), kTkeV);
}

/**
 * The plasma chain at the nose for a wind at Mercury: upstream → behind the
 * shock → stagnation → cusp ions. θ_Bn from the wind's field direction
 * against the Sun–planet line (the shock normal at the nose).
 */
export function noseChain(w) {
    const up = upstreamState(w);
    const thetaBn = Math.atan2(Math.hypot(w.Bphi, w.Bz), Math.abs(w.Br)) * 180 / Math.PI;
    const jump = shockJump(up, thetaBn);
    const a = w.alphaFraction;
    const upT = { Ti: w.tK, Te: w.tK };
    if (!jump.shock) return { up, upT, thetaBn, jump, sheath: null, stag: null };
    const d = jump.down;
    const sheathT = splitTemperatures(d.p, d.rho, a);
    const st = stagnation(d);
    const stagT = splitTemperatures(st.p, st.rho, a);
    const kTiKeV = K_B * stagT.Ti / EV_J / 1000;
    return {
        up, upT, thetaBn, jump,
        sheath: { nCm3: sheathT.nP / 1e6, vKms: Math.hypot(d.u, d.v) / 1e3, Ti: sheathT.Ti, Te: sheathT.Te,
            BnT: Math.hypot(d.Bx, d.By) * 1e9, beta: d.p / ((d.Bx * d.Bx + d.By * d.By) / (2 * MU0)) },
        stag: { nCm3: stagT.nP / 1e6, Ti: stagT.Ti, Te: stagT.Te, pNPa: st.p * 1e9 },
        cusp: { kTpKeV: kTiKeV, kTaKeV: kTiKeV * ION_HEATING.alphaTempRatio,
            meanEnergyKeV: { H: 2 * kTiKeV, He: 2 * kTiKeV * ION_HEATING.alphaTempRatio } },
    };
}

/**
 * Sputtering per incident proton with the cusp ions' energy spectrum, the
 * spectrum counterpart of sputtering.js `sputterPerProton`.
 */
export function sputterPerProtonSpectrum(kTpKeV, kTaKeV, alphaFraction = 0.04, mode = 'reference') {
    const YH = spectrumYield('H', kTpKeV, mode), YHe = spectrumYield('He', kTaKeV, mode);
    const total = YH + alphaFraction * YHe;
    return {
        EHkeV: 2 * kTpKeV, EHekeV: 2 * kTaKeV, YH, YHe,
        totalPerProton: total, naPerProton: total * TARGET.x.Na,
        alphaShare: total > 0 ? alphaFraction * YHe / total : 0,
        spectrum: true,
    };
}

/** Flux-weighted fraction of an isotropic pitch-angle population inside the loss cone. */
export function lossConeFluxFraction(Btop, Bground) {
    return Math.max(0, Math.min(1, Btop / Bground));
}

/**
 * Loss cone along the traced field line from a ground point u (unit vector,
 * MSO) to where it leaves through the magnetopause. Null on closed lines.
 */
export function lossConeAt(model, u) {
    const tr = traceFromSurface(model, u);
    if (!tr.cross) return null;
    const b = (p) => { const v = model.field(p); return Math.hypot(v[0], v[1], v[2]); };
    const Bg = b([u[0] * 1.0005, u[1] * 1.0005, u[2] * 1.0005]), Bt = b(tr.cross);
    return { kind: tr.kind, Bground: Bg, Btop: Bt, mirrorRatio: Bg / Bt,
        alphaDeg: Math.asin(Math.sqrt(Math.min(1, Bt / Bg))) * 180 / Math.PI, fluxFraction: lossConeFluxFraction(Bt, Bg) };
}

/** Speed (km/s) of an ion of mass `amu` and kinetic energy E (eV). */
export function speedKms(amu, EeV) { return Math.sqrt(2 * EeV * EV_J / (amu * AMU_KG)) / 1e3; }

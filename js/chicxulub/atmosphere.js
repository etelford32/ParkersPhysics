/**
 * THE ATMOSPHERE: what the impact did to the air, and the dust it left in it
 * (2026-12-15, plan §M). PURE — no DOM, no three.js, no ambient time.
 *
 * Four pieces, each written as physics with its assumptions named:
 *
 *   1. THE PASSAGE (`entryPassage`). The body crosses the air in about seven
 *      seconds. Drag on a sphere of constant mass through an exponential
 *      atmosphere integrates in closed form: dv/ds = −(3 C_D / 4ρD) ρ_air v,
 *      so ln(v/v₀) = −3 C_D Σ / (4 ρ D) with Σ = (p₀/g)/sin θ the air
 *      column along the slant path. Gated against a numerical integration of
 *      the same equation. The air it shoves aside receives ½ C_D v² per kg
 *      (an identity in the small-loss limit, gated): the swept column is
 *      heated by about the body's own kinetic energy per kg — a hot, thin
 *      tunnel the size of the body from space to the ground.
 *
 *   2. THE AIR ABOVE THE HORIZON (`tangentCap`). The most air a single impact
 *      can throw off is the air above the plane tangent to the ground at the
 *      impact point (Vickery & Melosh; confirmed in search results). For an
 *      exponential atmosphere on a sphere it is EXACTLY
 *      m = 2π (p₀/g) H (R + 2H) — derived here, gated against a numerical
 *      volume integral. Throwing it to escape speed costs ½ m v_esc², which
 *      is compared with the impact's energy. The hydrocode result that at
 *      most ~7 % of the vapour-plus-air escaped a K–Pg-size impact is quoted,
 *      never derived.
 *
 *   3. ROCK TO SPACE (`ejectaAboveSpeed`). The share of the excavated rock
 *      launched faster than a given speed, from scene-model.js's OWN
 *      Housen–Holsapple launch law (EJECTA — imported, never copied): gated
 *      against a count of `ejectaFragments`.
 *
 *   4. THE DUST (`dustModel`). The fine silicate dust Senel et al. 2023 found
 *      decisive (0.8–8 µm), with the plume mass from the same group's EGU 2024
 *      abstract (2 × 10¹⁸ g, `verified: 'search'` — an abstract, not the
 *      paper). Each size falls by STOKES SETTLING with the CUNNINGHAM SLIP
 *      correction through an exponential stratosphere (the thin high air
 *      lets small grains fall faster than Stokes alone — gated with slip off
 *      as the negative control); extinction is geometric, κ = 3Q/(4ρ r) with
 *      Q = 2. The light on the ground follows the same law the soot box uses
 *      (impact-model.js `MEAN_COS_ZENITH`, `DARK_THRESHOLD`).
 *      The duration of darkness and the dust's lifetime that come out are
 *      CHECKS against Senel's ~2 years of darkness and ~15-year lifetime,
 *      never fits. Settling alone is a LOWER bound on how long dust stays:
 *      it ignores eddy mixing, solar heating that lofts dark grains, and
 *      coagulation (which would shorten it again). The size distribution's
 *      shape (equal mass per log size) and the injection layer are SKETCH.
 *
 * And for the stage, two sketches (`PLUME`, `WAKE`): the vapour plume vents
 * up the hot tunnel the body made (the Vickery–Melosh picture), and the
 * tunnel itself glows and widens for a while. Their speeds are invented and
 * say so.
 */
import { G0, R_EARTH, A_EARTH, V_ESC, MEAN_COS_ZENITH, DARK_THRESHOLD } from './impact-model.js';
import { EJECTA } from './scene-model.js';
import { VOLATILES } from './observations.js';

const RAD = Math.PI / 180;

/** The air: sea-level pressure, density; the scale height is DERIVED so ρ₀H = p₀/g exactly. */
export const AIR = Object.freeze({
    p0: 101325, rho0: 1.225, scaleHeightM: 101325 / (G0 * 1.225),
    lambda0M: 0.0665e-6,           // mean free path at sea level
    viscosity: 1.5e-5,             // Pa s, held at its stratospheric (~220 K) value
    verified: false,
    note: "Today's air. The Cretaceous atmosphere's pressure is not known to be very different; the viscosity is held at one temperature.",
});
export const COLUMN_KG_M2 = AIR.p0 / G0;   // 10 329 kg m⁻²

export const ENTRY = Object.freeze({ dragCoeff: 1, verified: false });

/**
 * The passage through the air. Inputs SI (m, kg m⁻³, m/s, degrees).
 * Returns the slant column, the speed lost, the energy left in the air, the
 * air swept, its specific energy, and the time from 100 km to the ground.
 */
export function entryPassage({ diameterM, density, speed, angleDeg, dragCoeff = ENTRY.dragCoeff, slant = true }) {
    const sinT = Math.sin(angleDeg * RAD);
    const sigma = COLUMN_KG_M2 / (slant ? sinT : 1);
    const k = 3 * dragCoeff / (4 * density * diameterM);
    const vRatio = Math.exp(-k * sigma);
    const massKg = Math.PI / 6 * density * diameterM ** 3, ke = 0.5 * massKg * speed * speed;
    const energyToAirJ = ke * (1 - vRatio * vRatio);
    const sweptKg = Math.PI / 4 * diameterM * diameterM * sigma;
    return {
        columnKgM2: sigma, speedRatio: vRatio, speedLostMs: speed * (1 - vRatio),
        energyToAirJ, energyShare: 1 - vRatio * vRatio,
        sweptAirKg: sweptKg, sweptToBody: sweptKg / massKg,
        specificEnergyJkg: energyToAirJ / sweptKg,          // → ½ C_D v² as the loss → 0
        crossingS: 100e3 / (speed * sinT),
    };
}
/** The same equation by RK4 along the slant path (for the gate). */
export function entryPassageNumeric({ diameterM, density, speed, angleDeg, dragCoeff = ENTRY.dragCoeff, topM = 300e3, steps = 6000 }) {
    const sinT = Math.sin(angleDeg * RAD), H = AIR.scaleHeightM, k = 3 * dragCoeff / (4 * density * diameterM);
    const L = topM / sinT, ds = L / steps;
    const f = (s, v) => -k * AIR.rho0 * Math.exp(-(topM - s * sinT) / H) * v;
    let v = speed;
    for (let i = 0; i < steps; i++) {
        const s = i * ds;
        const a = f(s, v), b = f(s + ds / 2, v + ds / 2 * a), c = f(s + ds / 2, v + ds / 2 * b), d = f(s + ds, v + ds * c);
        v += ds / 6 * (a + 2 * b + 2 * c + d);
    }
    return { speedRatio: v / speed };
}

/** The air above the plane tangent at the impact point (exact for an exponential atmosphere on a sphere). */
export function tangentCap({ radiusM = R_EARTH, scaleHeightM = AIR.scaleHeightM } = {}) {
    const H = scaleHeightM, R = radiusM, rho0 = COLUMN_KG_M2 / H;
    const capKg = 2 * Math.PI * rho0 * H * H * (R + 2 * H);
    const totalKg = 4 * Math.PI * rho0 * H * (R * R + 2 * R * H + 2 * H * H);
    return { capKg, totalKg, share: capKg / totalKg, escapeEnergyJ: 0.5 * capKg * V_ESC * V_ESC };
}
/** The same mass by quadrature over shells (r, ψ), for the gate. */
export function tangentCapNumeric({ radiusM = R_EARTH, scaleHeightM = AIR.scaleHeightM, n = 4000, psiN = 400 } = {}) {
    const H = scaleHeightM, R = radiusM, rho0 = COLUMN_KG_M2 / H, top = 40 * H, dr = top / n;
    let m = 0;
    for (let i = 0; i < n; i++) {
        const r = R + (i + 0.5) * dr, psiMax = Math.acos(R / r), dpsi = psiMax / psiN;
        let ang = 0;
        for (let j = 0; j < psiN; j++) ang += Math.sin((j + 0.5) * dpsi) * dpsi;
        m += rho0 * Math.exp(-(r - R) / H) * 2 * Math.PI * r * r * ang * dr;
    }
    return { capKg: m };
}
/** Quoted, not derived: Vickery & Melosh's numbers (confirmed in search results of their NASA reports). */
export const BLOWOFF = Object.freeze({
    minSpeedKms: 25, escapedShareMax: 0.07, verified: 'search',
    evidence: 'Vickery & Melosh (NASA NTRS 19890012032 / 19920001653): an analytic minimum of ~25 km/s for blow-off on Earth; their hydrocode run of a K/T-size impact let at most ~7 % of the vaporised bolide plus atmospheric mass escape.',
});

/** Share of the excavated rock launched faster than vMs, from the scene's own launch law. */
export function ejectaAboveSpeed(transientRadiusKm, vMs) {
    const vRef = EJECTA.c2 * Math.sqrt(G0 * transientRadiusKm * 1000);
    const u0 = EJECTA.minLaunchRadiusFraction ** 3;
    const u = Math.min(1, Math.max(u0, (vMs / vRef) ** (-3 * EJECTA.mu)));
    return (u - u0) / (1 - u0);
}
/** Launch speed at 45° that reaches a height (vacuum, flat), and escape speed. */
export function speedToReach(heightM, launchDeg = EJECTA.launchDeg) {
    return Math.sqrt(2 * G0 * heightM) / Math.sin(launchDeg * RAD);
}
export const SPACE_M = 100e3;

// ── the dust ────────────────────────────────────────────────────────────────
export const DUST = Object.freeze({
    massKg: VOLATILES.fineDustTg.value * 1e9,     // Tg → kg
    diameterUm: Object.freeze([0.8, 8]),
    density: 2600, extinctionQ: 2,
    layerKm: Object.freeze([20, 60]),             // SKETCH: start heights spread evenly here
    removedBelowKm: 15,                           // SKETCH: below the tropopause rain washes it out in days
    bins: 24,
    verified: false,
    note: 'The mass is the upper limit of Toon et al. 2016 (the lower limit is zero); the size range is from search results (Senel et al. 2023); the density, Q, the even spread in log size and the injection layer are assumptions.',
});

export function airDensity(zM) { return AIR.rho0 * Math.exp(-zM / AIR.scaleHeightM); }
/** Cunningham slip correction (Davies' coefficients). slip:false is the negative control. */
export function slipCorrection(rM, zM, { slip = true, lambda0M = AIR.lambda0M } = {}) {
    if (!slip || !(lambda0M > 0)) return 1;
    const kn = lambda0M * AIR.rho0 / airDensity(zM) / rM;
    return 1 + kn * (1.257 + 0.4 * Math.exp(-1.1 / kn));
}
/** Settling speed (m/s) of a grain of radius r at height z. */
export function settlingSpeed(rM, zM, opts = {}) {
    const rhoP = opts.density ?? DUST.density;
    return 2 / 9 * (rhoP - airDensity(zM)) * G0 * rM * rM / AIR.viscosity * slipCorrection(rM, zM, opts);
}
/** Seconds to fall from zTop to zBottom (Simpson on 1/v). */
export function fallTime(rM, zTopM, zBottomM, opts = {}) {
    const n = 400, h = (zTopM - zBottomM) / n;
    let s = 0;
    for (let i = 0; i <= n; i++) s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) / settlingSpeed(rM, zBottomM + i * h, opts);
    return s * h / 3;
}
/** The same fall by RK4 in time (for the gate). */
export function fallTimeNumeric(rM, zTopM, zBottomM, opts = {}) {
    let z = zTopM, t = 0;
    const dt = fallTime(rM, zTopM, zBottomM, opts) / 20000;
    const f = (zz) => -settlingSpeed(rM, zz, opts);
    while (z > zBottomM) {
        const a = f(z), b = f(z + dt / 2 * a), c = f(z + dt / 2 * b), d = f(z + dt * c), dz = dt / 6 * (a + 2 * b + 2 * c + d);
        if (z + dz <= zBottomM) { t += dt * (z - zBottomM) / -dz; break; }
        z += dz; t += dt;
    }
    return t;
}
/** Geometric extinction per kg of grains of radius r (m² kg⁻¹). */
export function extinctionPerKg(rM, { Q = DUST.extinctionQ, density = DUST.density } = {}) { return 3 * Q / (4 * density * rM); }

/**
 * The dust in the sky over time. Each size bin starts spread evenly through
 * `layerKm`; a grain leaves when it reaches `removedBelowKm`. Returns per-bin
 * fall-time tables and functions of time (seconds).
 */
export function dustModel({ massKg = DUST.massKg, bins = DUST.bins, slip = true, layerKm = DUST.layerKm, removedBelowKm = DUST.removedBelowKm, heights = 48 } = {}) {
    const [d0, d1] = DUST.diameterUm, zB = removedBelowKm * 1000;
    const out = [];
    for (let i = 0; i < bins; i++) {
        const d = d0 * (d1 / d0) ** ((i + 0.5) / bins), r = d / 2 * 1e-6;
        // fall time from each start height in the layer (cumulative from the bottom)
        const z = [], T = [];
        for (let k = 0; k <= heights; k++) { const zz = (layerKm[0] + (layerKm[1] - layerKm[0]) * k / heights) * 1000; z.push(zz); T.push(fallTime(r, zz, zB, { slip })); }
        out.push({ diameterUm: d, radiusM: r, massKg: massKg / bins, kappa: extinctionPerKg(r), z, T });
    }
    const remaining = (b, t) => {             // share of the bin still aloft at time t
        if (!(t > 0)) return 1;
        const n = b.T.length - 1;
        if (t >= b.T[n]) return 0;
        if (t <= b.T[0]) return 1;
        let k = 0; while (b.T[k + 1] < t) k++;
        const f = (t - b.T[k]) / (b.T[k + 1] - b.T[k]);
        return 1 - (k + f) / n;
    };
    const tauAt = (t) => out.reduce((s, b) => s + b.massKg * b.kappa * remaining(b, t), 0) / A_EARTH;
    const lightAt = (t) => Math.exp(-tauAt(t) / MEAN_COS_ZENITH);
    // first time the light rises above the darkness threshold, and the e-folding of the optical depth
    const tau0 = tauAt(0), lastS = Math.max(...out.map((b) => b.T[b.T.length - 1]));
    const solve = (fn) => { let lo = 0, hi = lastS; if (!fn(hi)) return null; for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (fn(m)) hi = m; else lo = m; } return hi; };
    const darkEndS = solve((t) => lightAt(t) >= DARK_THRESHOLD);
    const efoldS = solve((t) => tauAt(t) <= tau0 / Math.E);
    const halfMassS = solve((t) => out.reduce((s, b) => s + b.massKg * remaining(b, t), 0) <= massKg / 2);
    return { bins: out, remaining, tauAt, lightAt, tau0, darkEndS, efoldS, halfMassS, clearS: lastS,
        meanKappa: out.reduce((s, b) => s + b.kappa, 0) / bins };
}

// ── stage sketches ──────────────────────────────────────────────────────────
/**
 * The vapour plume vents up the tunnel the body cut (low density, already
 * hot), as in Vickery & Melosh's picture. Its speed, spread and fade are
 * SKETCH: chosen to read, not derived.
 */
export const PLUME = Object.freeze({ speedKms: 10, spread: 0.32, fadeS: 150, verified: false });
export const WAKE = Object.freeze({ expandKms: 0.8, coolS: 40, verified: false });

/** The plume at t (s after contact): how far up the tunnel its head is (km), its radius there, and opacity. */
export function plumeState(tl, t) {
    if (!(t > 0)) return { visible: false, headKm: 0, radiusKm: 0, opacity: 0 };
    const along = PLUME.speedKms * t - 0.5 * (G0 / 1000) * Math.sin(tl.angleDeg * RAD) * t * t;
    const headKm = Math.max(0, along);
    return { visible: headKm > 0.5, headKm, radiusKm: tl.diameterKm / 2 + PLUME.spread * headKm, opacity: Math.exp(-t / PLUME.fadeS) };
}
/** The hot tunnel after contact: radius (km) and glow (0–1). Before contact the stage's moving wake draws it. */
export function tunnelState(tl, t) {
    if (!(t > 0)) return { visible: false, radiusKm: tl.diameterKm / 2, glow: 0 };
    const glow = Math.exp(-t / WAKE.coolS);
    return { visible: glow > 0.02, radiusKm: tl.diameterKm / 2 + WAKE.expandKms * t, glow };
}

/**
 * The dust veil on the planet: it spreads with the debris front (the dust
 * rides out with the ejecta) and its opacity is a DISPLAY stretch of the
 * dust's own optical depth — 1 − e^(−τ/τ_show), capped — never black.
 */
export const VEIL_SHOW = Object.freeze({ tauShow: 4, maxAlpha: 0.6 });
export function veilState(dm, t, frontKm) {
    const tau = dm.tauAt(t);
    const capRad = Math.min(Math.PI, frontKm / (R_EARTH / 1000));
    return { tau, light: Math.exp(-tau / MEAN_COS_ZENITH), capRad, alpha: t > 0 ? VEIL_SHOW.maxAlpha * (1 - Math.exp(-tau / VEIL_SHOW.tauShow)) : 0 };
}

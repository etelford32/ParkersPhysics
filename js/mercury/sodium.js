/**
 * mercury/sodium.js — what happens to a sodium atom once it leaves the
 * ground. PURE and SEEDED: no DOM, no three.js, no ambient time.
 * Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ── RADIATION PRESSURE: the Swings effect ────────────────────────────────
 * A sodium atom scatters sunlight in its D lines (589.0 / 589.6 nm), and
 * every scattered photon pushes it AWAY from the Sun by h/(mλ). The rate of
 * scattering (the g-factor) is fixed by atomic physics and the sunlight at
 * the line:
 *     g = (πe²/m_e c)·f·F_λ(r)·λ³/(h c²)·R(Δλ)        [cgs]
 * where f is the oscillator strength (D2 0.641, D1 0.320), F_λ the solar
 * continuum near 589 nm, and R the RESIDUAL INTENSITY of the solar spectrum
 * at the wavelength the moving atom sees. The Sun's own D lines are deep
 * Fraunhofer absorption lines (≈5 % of the continuum at their cores), so an
 * atom at rest relative to the Sun sees almost no light to scatter — but
 * Mercury moves toward or away from the Sun at up to ±10 km/s, Doppler
 * shifting it 0.2 Å out of the core onto the bright wings. So the push on
 * Mercury's sodium is NOT a function of distance alone: it is weakest at
 * perihelion and aphelion (v_r = 0) and strongest in between — the famous
 * Swings effect, and the reason Mercury's sodium tail waxes and wanes twice
 * an orbit. The atomic constants are exact; F_λ and the line profile
 * (`D_LINE_PROFILE`) are recalled from the solar atlas and `verified` false.
 * The gate checks the structure: a(v_r = 0) is the core minimum, a is even
 * in v_r, the continuum limit is the closed form.
 *
 * ── THE MONTE CARLO ──────────────────────────────────────────────────────
 * Atoms are launched from the ground in Mercury's Sun-fixed frame (x → Sun)
 * and flown under Mercury's gravity plus that radiation acceleration (off in
 * the planet's shadow cylinder), with velocity-Verlet steps. Two sources, two
 * populations, each drawn with its OWN weight (atoms per drawn particle,
 * printed by the page) so the rare sputtered atoms stay visible:
 *   • SPUTTERED — from the cusp cells of the precipitation map, in
 *     proportion to each cell's sodium sputter flux, with the exact
 *     Thompson energy sample (sputtering.js) and a cosine launch;
 *   • DESORBED (PSD) — from the day side ∝ cos z, flux-weighted Maxwellian at
 *     1200 K (the moon kernel's suprathermal Na source temperature).
 * On landing, a day-side atom is re-emitted thermally at the local ground
 * temperature (the heat-flow field of thermal.js when the page supplies one
 * through `tempAt`, else orbit.js's equilibrium) — it has forgotten where it
 * came from; a
 * night-side atom STICKS and is counted as adsorbed. Photoionisation
 * removes atoms in sunlight at the moon kernel's quiet-Sun lifetime scaled
 * by r² (the ONE copy of that number). An atom beyond `escapeRM` is counted
 * as escaped into the tail. The planet's rotation and orbital motion are
 * ignored over an atom's flight (hours against an 88-day year) — disclosed.
 */

import { SPECIES as MOON_SPECIES } from '../moon-exosphere-model.js';
import { mulberry32 } from '../moon-exosphere-hops.js';
import { GM_MERCURY_KM3S2, R_MERCURY_KM, surfaceTemperatureK } from './orbit.js';
import { THOMPSON, thompsonSample, AMU_KG, EV_J, SOURCES } from './sputtering.js';

export { mulberry32 };

export const NA_AMU = 22.98977;
export const NA_KG = NA_AMU * AMU_KG;
const H_PLANCK = 6.62607015e-34, C_LIGHT = 2.99792458e8, K_B = 1.380649e-23;

export const D_LINES = Object.freeze([
    Object.freeze({ name: 'D2', lambdaNm: 588.9950, f: 0.641 }),
    Object.freeze({ name: 'D1', lambdaNm: 589.5924, f: 0.320 }),
]);
/**
 * Solar residual intensity around the Na D cores, |Δλ| in Å → I/I_cont.
 * Read from memory of the solar flux atlas (Kurucz/Kitt Peak class):
 * `verified` false. Linear interpolation, 1 beyond the last point.
 */
export const D_LINE_PROFILE = Object.freeze({
    points: Object.freeze([
        [0.00, 0.045], [0.05, 0.07], [0.10, 0.15], [0.15, 0.26], [0.20, 0.38],
        [0.30, 0.56], [0.50, 0.77], [0.80, 0.89], [1.20, 0.95], [2.00, 0.98], [4.00, 1.00],
    ]),
    continuumWm2nm: 1.83,
    verified: false,
    source: 'Solar D-line residual intensity and the 589 nm continuum (~1.8 W m⁻² nm⁻¹ at 1 AU) — recalled from the solar atlas',
});

/** Na photoionisation lifetime at 1 AU — the moon kernel's (the ONE copy). */
export const NA_PHOTOION_LIFETIME_1AU_HR = MOON_SPECIES.find(s => s.key === 'na').photoionLifetimeHr;

export function residualIntensity(dLambdaA) {
    const x = Math.abs(dLambdaA);
    const P = D_LINE_PROFILE.points;
    if (x >= P[P.length - 1][0]) return 1;
    for (let i = 1; i < P.length; i++) {
        if (x <= P[i][0]) {
            const t = (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
            return P[i - 1][1] + t * (P[i][1] - P[i - 1][1]);
        }
    }
    return 1;
}

/** Photons scattered per atom per second in one line at r (AU), continuum level. */
export function gFactorContinuum(line, rAU) {
    const lam = line.lambdaNm * 1e-7;                          // cm
    const Flam = D_LINE_PROFILE.continuumWm2nm * 1e10 / (rAU * rAU);   // erg s⁻¹ cm⁻² cm⁻¹
    const hcgs = 6.62607015e-27, ccgs = 2.99792458e10;
    return 2.6540e-2 * line.f * Flam * lam * lam * lam / (hcgs * ccgs * ccgs);
}

/**
 * Radiation acceleration on Na (m/s², pointing away from the Sun) at
 * distance r (AU) and heliocentric radial velocity vr (km/s).
 */
export function radiationAccel(rAU, vrKms, { profile = true } = {}) {
    let a = 0;
    const parts = [];
    for (const line of D_LINES) {
        const dLambdaA = line.lambdaNm * 10 * vrKms / (C_LIGHT / 1e3);
        const R = profile ? residualIntensity(dLambdaA) : 1;
        const g = gFactorContinuum(line, rAU) * R;
        const ai = g * H_PLANCK / (NA_KG * line.lambdaNm * 1e-9);
        parts.push({ line: line.name, g, R, dLambdaA, accel: ai });
        a += ai;
    }
    return { accel: a, parts };
}

/** Photoionisation lifetime at r (hours). */
export function photoionLifetimeHr(rAU) { return NA_PHOTOION_LIFETIME_1AU_HR * rAU * rAU; }

// ── Monte Carlo ──────────────────────────────────────────────────────────────
export const FATE = Object.freeze({ FLYING: 0, DEAD: 1 });

/**
 * @param o.count        particles per population (2 populations)
 * @param o.seed
 * @param o.rAU, o.vrKms orbit state (sets radiation push + lifetime)
 * @param o.sputterCells [{u:[x,y,z], rate}] — Na sputter rate per cell (atoms/s)
 * @param o.ionEnergyEv  H⁺ energy (sets the Thompson cutoff)
 * @param o.psdRate      total PSD Na rate (atoms/s)
 */
export function createSodiumSim({
    count = 1500, seed = 7, rAU = 0.387, vrKms = 0, sputterCells = [], psdRate = 0,
    ionEnergyEv = 1000, escapeRM = 30, radiation = true, U = THOMPSON.UNaEv, tempAt = null,
    onIonize = null,
} = {}) {
    const rand = mulberry32(seed);
    const R = R_MERCURY_KM, GM = GM_MERCURY_KM3S2;
    const n = count * 2;
    const pos = new Float64Array(n * 3);        // km
    const vel = new Float64Array(n * 3);        // km/s
    const src = new Uint8Array(n);              // 0 sputter, 1 psd
    const alive = new Uint8Array(n);
    const hops = new Uint16Array(n);
    const view = new Float32Array(n * 3);       // R_M, for the renderer
    let aRad = radiation ? radiationAccel(rAU, vrKms).accel / 1e3 : 0;   // km/s²
    let ionRate = 1 / (photoionLifetimeHr(rAU) * 3600);
    let simTime = 0;
    const totals = [0, 1].map(() => ({ launched: 0, escaped: 0, ionized: 0, stuck: 0, landed: 0 }));

    // Cumulative weights for picking a sputter cell
    let cum = [], cumTotal = 0;
    const setSources = (cells, psd) => {
        cum = []; cumTotal = 0;
        for (const c of cells) { if (c.rate > 0) { cumTotal += c.rate; cum.push([cumTotal, c.u]); } }
        psdRate = psd;
    };
    setSources(sputterCells, psdRate);
    const pickCell = () => {
        const t = rand() * cumTotal;
        let lo = 0, hi = cum.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid][0] < t) lo = mid + 1; else hi = mid; }
        return cum[lo][1];
    };
    // Day-side point ∝ cos z: sample about +x with the Lambert (cosine) law.
    const pickDayPoint = () => {
        const u1 = rand(), u2 = rand();
        const ct = Math.sqrt(u1), st = Math.sqrt(1 - u1), ph = 2 * Math.PI * u2;
        return [ct, st * Math.cos(ph), st * Math.sin(ph)];
    };
    const cosineDir = (nrm) => {
        const u1 = rand(), u2 = rand();
        const ct = Math.sqrt(u1), st = Math.sqrt(1 - u1), ph = 2 * Math.PI * u2;
        const a = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        let t1 = [nrm[1] * a[2] - nrm[2] * a[1], nrm[2] * a[0] - nrm[0] * a[2], nrm[0] * a[1] - nrm[1] * a[0]];
        const l = Math.hypot(...t1); t1 = t1.map(v => v / l);
        const t2 = [nrm[1] * t1[2] - nrm[2] * t1[1], nrm[2] * t1[0] - nrm[0] * t1[2], nrm[0] * t1[1] - nrm[1] * t1[0]];
        return [0, 1, 2].map(k => ct * nrm[k] + st * (Math.cos(ph) * t1[k] + Math.sin(ph) * t2[k]));
    };
    const thermalSpeed = (tK) => {
        // flux-weighted Maxwellian: E/kT ~ Gamma(2) = −ln(u1 u2)
        const E = -Math.log(Math.max(rand(), 1e-12) * Math.max(rand(), 1e-12)) * K_B * tK;
        return Math.sqrt(2 * E / NA_KG) / 1e3;
    };
    const eMax = () => {
        // Maximum energy a proton can hand a sodium atom: γ·E (head-on)
        const g = 4 * 1.008 * NA_AMU / ((1.008 + NA_AMU) ** 2);
        return g * ionEnergyEv;
    };
    const sputterSpeed = () => {
        const uMax = (eMax() / (eMax() + U)) ** 2;
        const E = thompsonSample(rand() * uMax, U);
        return Math.sqrt(2 * E * EV_J / NA_KG) / 1e3;
    };
    const launch = (i, kind) => {
        let u, speed;
        if (kind === 0) { if (!cum.length) { alive[i] = 0; return; } u = pickCell(); speed = sputterSpeed(); }
        else { if (!(psdRate > 0)) { alive[i] = 0; return; } u = pickDayPoint(); speed = thermalSpeed(SOURCES.psdTempK); }
        const d = cosineDir(u);
        for (let k = 0; k < 3; k++) { pos[i * 3 + k] = u[k] * R * 1.0001; vel[i * 3 + k] = d[k] * speed; }
        src[i] = kind; alive[i] = 1; hops[i] = 0;
        totals[kind].launched++;
    };
    // Stagger the initial population over a flight time so it starts in a steady-ish state.
    for (let i = 0; i < n; i++) launch(i, i < count ? 0 : 1);

    const accel = (x, y, z, out) => {
        const r2 = x * x + y * y + z * z, r = Math.sqrt(r2), f = -GM / (r2 * r);
        out[0] = f * x; out[1] = f * y; out[2] = f * z;
        const inShadow = x < 0 && (y * y + z * z) < R * R;
        if (!inShadow) out[0] -= aRad;
        return inShadow;
    };
    const a0 = [0, 0, 0], a1 = [0, 0, 0];

    function step(dt) {
        simTime += dt;
        const pIon = 1 - Math.exp(-ionRate * dt);
        for (let i = 0; i < n; i++) {
            if (!alive[i]) { launch(i, i < count ? 0 : 1); continue; }
            const j = i * 3;
            let x = pos[j], y = pos[j + 1], z = pos[j + 2];
            const shadow = accel(x, y, z, a0);
            if (!shadow && rand() < pIon) {
                totals[src[i]].ionized++;
                // Additive hook (fx.js pick-up ions): where and how fast the atom was. No rand() is
                // drawn here, so the Monte Carlo is bit-identical with or without a listener.
                if (onIonize) onIonize([x, y, z], [vel[j], vel[j + 1], vel[j + 2]], src[i]);
                launch(i, src[i]); continue;
            }
            let vx = vel[j] + 0.5 * dt * a0[0], vy = vel[j + 1] + 0.5 * dt * a0[1], vz = vel[j + 2] + 0.5 * dt * a0[2];
            x += dt * vx; y += dt * vy; z += dt * vz;
            accel(x, y, z, a1);
            vx += 0.5 * dt * a1[0]; vy += 0.5 * dt * a1[1]; vz += 0.5 * dt * a1[2];
            const r = Math.hypot(x, y, z);
            if (r < R) {
                const u = [x / r, y / r, z / r];
                const cosZ = u[0];
                if (cosZ <= 0) { totals[src[i]].stuck++; launch(i, src[i]); continue; }
                // Thermal re-emission at the local ground temperature
                totals[src[i]].landed++;
                hops[i]++;
                const d = cosineDir(u), sp = thermalSpeed(tempAt ? tempAt(u) : surfaceTemperatureK(cosZ, rAU));
                x = u[0] * R * 1.0001; y = u[1] * R * 1.0001; z = u[2] * R * 1.0001;
                vx = d[0] * sp; vy = d[1] * sp; vz = d[2] * sp;
            } else if (r > escapeRM * R) {
                totals[src[i]].escaped++; launch(i, src[i]); continue;
            }
            pos[j] = x; pos[j + 1] = y; pos[j + 2] = z;
            vel[j] = vx; vel[j + 1] = vy; vel[j + 2] = vz;
        }
    }

    return {
        n, count, pos, vel, src, alive, hops,
        advance(simSeconds, dt = 20) {
            let left = simSeconds;
            while (left > 1e-9) { const h = Math.min(dt, left); step(h); left -= h; }
        },
        setOrbit(r, vr) {
            rAU = r; vrKms = vr;
            aRad = radiation ? radiationAccel(r, vr).accel / 1e3 : 0;
            ionRate = 1 / (photoionLifetimeHr(r) * 3600);
        },
        setSources,
        setIonEnergy(e) { ionEnergyEv = e; },
        /** fn(posKm[3], velKms[3], population) called at each photoionisation, or null. */
        setIonizeListener(fn) { onIonize = fn; },
        /** Ground temperature for re-emission: fn(u) → K, or null for instantaneous equilibrium. */
        setGroundTemperature(fn) { tempAt = fn; },
        /** Positions in planetary radii for drawing. */
        viewPositions() {
            for (let k = 0; k < n * 3; k++) view[k] = pos[k] / R;
            return view;
        },
        stats() {
            const out = totals.map((t, k) => {
                const ended = t.escaped + t.ionized + t.stuck;
                return { ...t, ended, escapeShare: ended ? t.escaped / ended : 0,
                    ionShare: ended ? t.ionized / ended : 0, stuckShare: ended ? t.stuck / ended : 0, kind: k };
            });
            let tail = [0, 0];
            for (let i = 0; i < n; i++) if (alive[i] && pos[i * 3] < -3 * R) tail[src[i]]++;
            return { simTime, sputtered: out[0], desorbed: out[1], tailCount: tail, accelMs2: aRad * 1e3 };
        },
        get simTime() { return simTime; },
        /** Atoms represented by one drawn particle of each population, at steady state. */
        weights() {
            // Steady state: drawn particles N = rate × mean residence time → w = rate·τ̄/N.
            const mean = (k) => {
                const t = totals[k];
                return t.launched > count ? simTime / ((t.launched - count) / count) : null;
            };
            const res0 = mean(0), res1 = mean(1);
            return {
                sputter: res0 != null ? cumTotal * res0 / count : null,
                psd: res1 != null ? psdRate * res1 / count : null,
                residenceS: [res0, res1],
            };
        },
    };
}

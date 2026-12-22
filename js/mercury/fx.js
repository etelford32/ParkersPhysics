/**
 * mercury/fx.js — what the 3D view animates and how bright it glows, computed
 * HERE so stage.js stays a renderer. PURE: no DOM, no three.js, seeded.
 * ═══════════════════════════════════════════════════════════════════════════
 * Five things, each split into what is PHYSICS (gated in
 * tests/mercury-kernels.mjs) and what is DISPLAY (disclosed on the page):
 *
 * 1. THE 589 nm GLOW (`naPhotonRate`, `naGlow`). A sodium atom is seen
 *    because it resonantly scatters sunlight in the D lines, at the same
 *    photon rate g that pushes it (sodium.js `radiationAccel` — one copy).
 *    Each atom's rate uses ITS OWN heliocentric radial velocity (Mercury's
 *    v_r minus the atom's sunward speed — x points at the Sun), so the
 *    Swings effect acts per atom, and an atom inside Mercury's shadow
 *    cylinder scatters nothing: the tail carries the planet's shadow. The
 *    level is DISPLAY: the rate over the continuum rate at Mercury's mean
 *    distance (`NA_GLOW_REF`), through a stated compression.
 *
 * 2. THE SOLAR WIND'S FLOW (`windVelocity`). Upstream the wind moves at
 *    speed 1 (display units) along −x. Across the bow shock its speed drops
 *    by the shock kernel's OWN compression ratio r (plasma.js `shockJump`,
 *    passed in — never retyped), and the flow is turned so it never crosses
 *    the magnetopause (its inward normal part is removed as it nears the
 *    boundary — gated). How it slows toward the nose and re-accelerates down
 *    the flanks is a DISPLAY sketch: the sheath flow is not modelled.
 *
 * 3. CUSP IONS (`createCuspRain`). Each ion rides a TRACED cusp field line
 *    with the magnetic field the model has along it. Its pitch angle at the
 *    top is drawn from a flux-weighted isotropic population (sin²α uniform),
 *    its first invariant is conserved (sin²α ∝ B), so it MIRRORS where
 *    B = B_top/sin²α₀ or LANDS if that is past the ground — the landing
 *    share is exactly B_top/B_ground, the loss-cone rule (gated). It
 *    gyrates at its TRUE gyroradius m·v⊥/(qB) (tens of km). DISPLAY: the
 *    pace along the line and the gyration rate.
 *
 * 4. SPUTTER SPLASHES (`createSplashes`). Where an ion lands, sodium leaves
 *    at Thompson-distributed speeds cut off at the most a proton can hand a
 *    sodium atom (the same law and cut-off as the Monte Carlo), cosine
 *    directions, flying under Mercury's gravity and (sunlit) the D-line push.
 *    Energy is conserved (gated). DISPLAY: how many atoms a splash draws and
 *    the time compression `SPLASH.timeScale`.
 *
 * 5. PATH BEADS (`pathAt`, `pathTrail`). A bright head travelling along each
 *    single-particle path computed by trajectories.js, at the path's OWN
 *    time stamps: it slows where the particle slows. Each kind loops on its
 *    own display clock; the compression is printed.
 *
 * Fourth pass (2026-12-15):
 *
 * 6. PICK-UP IONS, LIVE (`createPickupIons`). Every Na⁺ drawn was BORN where
 *    the sodium Monte Carlo photoionised an atom (sodium.js `onIonize`), with
 *    that atom's velocity, and is then flown by trajectories.js's OWN Boris
 *    step in the SAME fields as the section-7 paths (`makeIonFields`), with
 *    gravity, on the SAME step rule as `pushIon` — so an ion's step sequence
 *    does not depend on the frame rate, and a live ion IS `pushIon`'s ion
 *    (gated bit for bit). It ends by returning to the surface (a Na⁺ impact,
 *    whose energy is counted) or leaving the box. DISPLAY: the ions run on
 *    their own clock (`PICKUP.timeScale` × real time — NOT the Monte Carlo's,
 *    which runs ~1000× faster), and when more atoms ionise in a frame than
 *    there are free slots the newborn are chosen by RESERVOIR sampling, so
 *    every ionisation in the frame had the same chance (filling in atom
 *    order would favour the sputtered population — it is stored first).
 *
 * 7. THE THERMAL-INFRARED CAMERA (`irTone`). What a 10 µm camera would see:
 *    the Planck radiance of the model ground temperature at that wavelength
 *    (emissivity 1 — ASSUMED), relative to 700 K, on a log stretch over
 *    `IR_CAMERA.decades` (DISPLAY). It is exponential in 1/T, so the dayside
 *    is ~10⁵ brighter than the night and the morning terminator — where the
 *    ground warms from ~100 K — is a steep wall of light.
 */

import { radiationAccel, NA_KG } from './sodium.js';
import { thompsonSample, THOMPSON, EV_J, AMU_KG } from './sputtering.js';
import { R_MERCURY_KM, GM_MERCURY_KM3S2 } from './orbit.js';
import { magnetopauseR } from './magnetosphere.js';
import { ORBIT_MEAN, discInsolation } from './thermal.js';
import { borisStep } from './trajectories.js';

const Q_E = 1.602176634e-19;
const R = R_MERCURY_KM;
export const SUN_RADIUS_KM = 695700;
export const AU_KM_FX = 149597870.7;

// ── Sunlight ─────────────────────────────────────────────────────────────────
/**
 * The Sun as seen from Mercury at r (AU): its true angular radius, and the
 * sunlight relative to Mercury's MEAN distance (the display's reference, so
 * the page brightens at perihelion by (a/r)² and dims at aphelion).
 */
export function sunLook(rAU) {
    const angRadiusRad = Math.asin(SUN_RADIUS_KM / (rAU * AU_KM_FX));
    return { angRadiusRad, angRadiusDeg: angRadiusRad * 180 / Math.PI, illum: (ORBIT_MEAN.a / rAU) ** 2 };
}

// ── 1. The 589 nm glow ───────────────────────────────────────────────────────
/** Photons scattered per atom per second (D1 + D2) at r, heliocentric radial velocity vr (km/s). */
export function naPhotonRate(rAU, vrKms) {
    return radiationAccel(rAU, vrKms).parts.reduce((s, p) => s + p.g, 0);
}
/** The display reference: the continuum rate (no Fraunhofer dip) at Mercury's mean distance. */
export const NA_GLOW_REF = radiationAccel(ORBIT_MEAN.a, 0, { profile: false }).parts.reduce((s, p) => s + p.g, 0);
/** Display compression of the glow (DISCLOSED: the rate itself spans ~×10 over the orbit and the dip). */
export const NA_GLOW_DISPLAY = Object.freeze({ stretch: 0.6, floor: 0 });

/** Is a point (km, MSO) inside Mercury's shadow cylinder? The same test as the Monte Carlo. */
export const inShadowKm = (x, y, z) => x < 0 && (y * y + z * z) < R * R;

/**
 * Per-atom photon rate for the Monte Carlo's atoms.
 * @param pos km (Float64Array n·3), vel km/s, alive Uint8Array
 * @param out Float32Array n — photons/s/atom, 0 for dead atoms or atoms in shadow
 * Caches g(v_r) on a 0.25 km/s table: the profile is smooth on that scale.
 */
export function naGlow(pos, vel, alive, n, rAU, vrMercKms, out = null) {
    if (!out || out.length !== n) out = new Float32Array(n);
    const cache = new Map();
    for (let i = 0; i < n; i++) {
        const j = i * 3;
        if (!alive[i] || inShadowKm(pos[j], pos[j + 1], pos[j + 2])) { out[i] = 0; continue; }
        const vr = vrMercKms - vel[j];
        const key = Math.round(vr * 4);
        let g = cache.get(key);
        if (g === undefined) { g = naPhotonRate(rAU, key / 4); cache.set(key, g); }
        out[i] = g;
    }
    return out;
}
/** Display brightness 0…~1.5 from a photon rate. */
export function glowTone(rate) {
    return rate > 0 ? Math.pow(rate / NA_GLOW_REF, NA_GLOW_DISPLAY.stretch) : 0;
}

// ── 2. The solar wind's flow ─────────────────────────────────────────────────
/**
 * @param p  [x, y, z] in R_M, MSO
 * @param g  { Rss, alpha, offset, bs: bowShockGeometry(Rbs), compression r }
 * @returns { v: [vx,vy,vz] display units (upstream speed 1), region 'wind'|'sheath'|'inside', w }
 */
export function windVelocity(p, g) {
    const x = p[0], y = p[1], z = p[2] - g.offset;
    const rho = Math.hypot(y, z);
    const dx = x - g.bs.focusX;
    const thB = Math.atan2(rho, dx);
    if (Math.hypot(dx, rho) >= g.bs.r(thB)) return { v: [-1, 0, 0], region: 'wind', w: 0 };
    const th = Math.atan2(rho, x), d = Math.hypot(x, rho);
    const rMP = magnetopauseR(th, g.Rss, g.alpha);
    if (d < rMP) return { v: [0, 0, 0], region: 'inside', w: 1 };
    // Distance along this ray from the origin to the bow shock (bisection).
    let lo = d, hi = d * 4 + 10;
    const inside = (s) => { const X = s * Math.cos(th) - g.bs.focusX, P = s * Math.sin(th); return Math.hypot(X, P) < g.bs.r(Math.atan2(P, X)); };
    for (let k = 0; k < 30; k++) { const m = 0.5 * (lo + hi); if (inside(m)) lo = m; else hi = m; }
    const w = Math.min(1, Math.max(0, 1 - (d - rMP) / Math.max(1e-3, lo - rMP)));
    // Outward normal of the surface r(θ) in the (x, ρ) plane.
    const h = 1e-3;
    const dr = (magnetopauseR(th + h, g.Rss, g.alpha) - magnetopauseR(Math.max(0, th - h), g.Rss, g.alpha)) / (th > h ? 2 * h : h + Math.min(h, th));
    let nx = Math.cos(th) + (dr / rMP) * Math.sin(th), nr = Math.sin(th) - (dr / rMP) * Math.cos(th);
    const nl = Math.hypot(nx, nr); nx /= nl; nr /= nl;
    let vx = -1, vr = 0;
    const vn = vx * nx + vr * nr;
    if (vn < 0) { vx -= w * vn * nx; vr -= w * vn * nr; }
    const l = Math.hypot(vx, vr) || 1;
    // Speed: the kernel's jump 1/r at the shock; slowed toward the nose and re-accelerated down the flanks (display).
    const r = Math.max(1, g.compression || 1);
    const relax = Math.min(1, Math.max(0, (g.Rss - x) / 8));
    const sp = (1 / r + (1 - 1 / r) * relax) * (1 - 0.8 * w * Math.max(0, Math.cos(th)) * (1 - relax));
    vx = vx / l * sp; vr = vr / l * sp;
    const uy = rho > 1e-9 ? y / rho : 0, uz = rho > 1e-9 ? z / rho : 0;
    return { v: [vx, vr * uy, vr * uz], region: 'sheath', w };
}

// ── 3. Cusp ions ─────────────────────────────────────────────────────────────
/** Deterministic PRNG (one copy of the page's choice). */
export function mulberry(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Proton gyroradius (R_M) for energy E (keV), pitch sin²α, field B (nT). True scale. */
export function gyroRadiusRM(EkeV, sin2a, BnT, amu = 1.008) {
    const m = amu * AMU_KG;
    const v = Math.sqrt(2 * EkeV * 1e3 * EV_J / m);
    return m * v * Math.sqrt(Math.max(0, sin2a)) / (Q_E * BnT * 1e-9) / 1e3 / R;
}

/** Display pace of the cusp ions (DISCLOSED). */
export const RAIN_DISPLAY = Object.freeze({ paceRMs: 0.55, gyroHzAtTop: 1.4, minCos: 0.06 });

/**
 * @param o.lines  [{ pts: Float32Array (x,y,z,…) R_M, ground first; B: Float32Array nT per point; hemi 'N'|'S' }]
 * @param o.count  ions drawn
 * @param o.kTkeV  temperature of the flux-weighted Maxwellian the energies are drawn from
 */
export function createCuspRain({ lines = [], count = 360, seed = 5, kTkeV = 0.3 } = {}) {
    const rand = mulberry(seed);
    const L = lines.filter(l => l.pts.length >= 12 && l.B && l.B.length === l.pts.length / 3).map(l => {
        const n = l.pts.length / 3;
        const S = new Float64Array(n);
        for (let k = 1; k < n; k++) {
            S[k] = S[k - 1] + Math.hypot(l.pts[k * 3] - l.pts[k * 3 - 3], l.pts[k * 3 + 1] - l.pts[k * 3 - 2], l.pts[k * 3 + 2] - l.pts[k * 3 - 1]);
        }
        // Frame per point for the gyration offset.
        const e1 = new Float64Array(n * 3), e2 = new Float64Array(n * 3);
        for (let k = 0; k < n; k++) {
            const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
            let t = [l.pts[b * 3] - l.pts[a * 3], l.pts[b * 3 + 1] - l.pts[a * 3 + 1], l.pts[b * 3 + 2] - l.pts[a * 3 + 2]];
            const tl = Math.hypot(...t) || 1; t = t.map(c => c / tl);
            const ref = Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
            let u = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
            const ul = Math.hypot(...u) || 1; u = u.map(c => c / ul);
            const w = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
            e1.set(u, k * 3); e2.set(w, k * 3);
        }
        return { pts: l.pts, B: l.B, S, n, total: S[n - 1], Btop: l.B[n - 1], Bground: l.B[0], hemi: l.hemi, e1, e2 };
    });
    const ion = Array.from({ length: L.length ? count : 0 }, () => ({}));
    const stats = { landed: 0, mirrored: 0, byHemi: { N: { landed: 0, mirrored: 0 }, S: { landed: 0, mirrored: 0 } } };
    const at = (line, s) => {
        let lo = 0, hi = line.n - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (line.S[m] <= s) lo = m; else hi = m; }
        const f = line.S[hi] > line.S[lo] ? (s - line.S[lo]) / (line.S[hi] - line.S[lo]) : 0;
        return { k: lo, f, B: line.B[lo] + f * (line.B[hi] - line.B[lo]) };
    };
    const spawn = (o, anywhere) => {
        o.line = Math.floor(rand() * L.length);
        const line = L[o.line];
        o.sin2a0 = rand();                               // flux-weighted isotropic: sin²α uniform
        o.E = -kTkeV * Math.log(Math.max(1e-12, rand()) * Math.max(1e-12, rand()));   // flux-weighted Maxwellian
        o.phase = rand() * 2 * Math.PI;
        o.dir = -1;
        o.s = anywhere ? rand() * line.total : line.total;
        // Mirror point (arc length) if any, found once.
        const Bm = line.Btop / Math.max(1e-9, o.sin2a0);
        o.mirrorS = -1;
        if (Bm < line.Bground) {
            for (let k = line.n - 1; k > 0; k--) {
                if (line.B[k - 1] >= Bm && line.B[k] < Bm) {
                    const f = (Bm - line.B[k]) / (line.B[k - 1] - line.B[k]);
                    o.mirrorS = line.S[k] + f * (line.S[k - 1] - line.S[k]); break;
                }
            }
            if (o.mirrorS < 0) o.mirrorS = 0;
            if (anywhere && o.s < o.mirrorS) o.s = o.mirrorS + rand() * (line.total - o.mirrorS);
        }
    };
    for (const o of ion) spawn(o, true);
    const out = new Float32Array(ion.length * 3);
    const speedRel = new Float32Array(ion.length);       // |v∥| / v, for brightness

    /** Advance by dt display seconds. Returns landings [{u:[x,y,z] unit, EkeV, hemi}]. */
    function step(dt) {
        const landings = [];
        for (let i = 0; i < ion.length; i++) {
            const o = ion[i], line = L[o.line];
            const here = at(line, o.s);
            const cos = Math.sqrt(Math.max(0, 1 - o.sin2a0 * here.B / line.Btop));
            const pace = RAIN_DISPLAY.paceRMs * Math.sqrt(Math.max(0.05, o.E / Math.max(1e-6, kTkeV)) / 2);
            o.s += o.dir * pace * Math.max(cos, RAIN_DISPLAY.minCos) * dt;
            o.phase += 2 * Math.PI * RAIN_DISPLAY.gyroHzAtTop * (here.B / line.Btop) * dt;
            if (o.dir < 0 && o.mirrorS >= 0 && o.s <= o.mirrorS) { o.s = o.mirrorS; o.dir = 1; }
            if (o.s <= 0) {
                const p = [line.pts[0], line.pts[1], line.pts[2]], r = Math.hypot(...p);
                landings.push({ u: p.map(c => c / r), EkeV: o.E, hemi: line.hemi });
                stats.landed++; if (stats.byHemi[line.hemi]) stats.byHemi[line.hemi].landed++;
                spawn(o, false); continue;
            }
            if (o.dir > 0 && o.s >= line.total) {
                stats.mirrored++; if (stats.byHemi[line.hemi]) stats.byHemi[line.hemi].mirrored++;
                spawn(o, false); continue;
            }
            const q = at(line, o.s), k = q.k, k2 = Math.min(line.n - 1, k + 1);
            const lerp = (A, c) => A[k * 3 + c] + q.f * (A[k2 * 3 + c] - A[k * 3 + c]);
            const sin2 = Math.min(1, o.sin2a0 * q.B / line.Btop);
            const rg = gyroRadiusRM(o.E, sin2, q.B);
            const c = Math.cos(o.phase), s = Math.sin(o.phase);
            for (let a = 0; a < 3; a++) out[i * 3 + a] = lerp(line.pts, a) + rg * (c * lerp(line.e1, a) + s * lerp(line.e2, a));
            speedRel[i] = Math.sqrt(Math.max(0, 1 - sin2));
        }
        return landings;
    }
    return { step, positions: out, speedRel, stats, lines: L, get count() { return ion.length; },
        /** The loss-cone share each line predicts: B_top / B_ground. */
        predictedLanding: (i) => L[i].Btop / L[i].Bground };
}

// ── 4. Sputter splashes ──────────────────────────────────────────────────────
/** DISCLOSED: simulated seconds per display second, atoms drawn per landing, a flash's life. */
export const SPLASH = Object.freeze({ timeScale: 300, atomsPerLanding: 3, flashLife: 0.5, maxAtoms: 900, fadeRM: 2.5 });
/** The most energy a proton of E (eV) can hand a sodium atom: head-on, γ·E. */
export const maxTransferEv = (EeV, amu = 1.008) => 4 * amu * 22.98977 / ((amu + 22.98977) ** 2) * EeV;

export function createSplashes({ seed = 9, U = THOMPSON.UNaEv, aRadMs2 = 0 } = {}) {
    const rand = mulberry(seed);
    const atoms = [];          // {p:[km], v:[km/s], age}
    const flashes = [];        // {u, age, E}
    let aRad = aRadMs2 / 1e3;
    const cosineDir = (nrm) => {
        const u1 = rand(), u2 = rand();
        const ct = Math.sqrt(u1), st = Math.sqrt(1 - u1), ph = 2 * Math.PI * u2;
        const a = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        let t1 = [nrm[1] * a[2] - nrm[2] * a[1], nrm[2] * a[0] - nrm[0] * a[2], nrm[0] * a[1] - nrm[1] * a[0]];
        const l = Math.hypot(...t1); t1 = t1.map(c => c / l);
        const t2 = [nrm[1] * t1[2] - nrm[2] * t1[1], nrm[2] * t1[0] - nrm[0] * t1[2], nrm[0] * t1[1] - nrm[1] * t1[0]];
        return [0, 1, 2].map(k => ct * nrm[k] + st * (Math.cos(ph) * t1[k] + Math.sin(ph) * t2[k]));
    };
    const accel = (p, o) => {
        const r2 = p[0] * p[0] + p[1] * p[1] + p[2] * p[2], r = Math.sqrt(r2), f = -GM_MERCURY_KM3S2 / (r2 * r);
        o[0] = f * p[0]; o[1] = f * p[1]; o[2] = f * p[2];
        if (!inShadowKm(p[0], p[1], p[2])) o[0] -= aRad;
    };
    function emit(u, EkeV, n = SPLASH.atomsPerLanding) {
        flashes.push({ u, age: 0, E: EkeV });
        const eMax = maxTransferEv(EkeV * 1e3);
        const uMax = (eMax / (eMax + U)) ** 2;
        for (let k = 0; k < n && atoms.length < SPLASH.maxAtoms; k++) {
            const E = thompsonSample(rand() * uMax, U);
            const sp = Math.sqrt(2 * E * EV_J / NA_KG) / 1e3;
            const d = cosineDir(u);
            atoms.push({ p: u.map(c => c * R * 1.0002), v: d.map(c => c * sp), age: 0, E });
        }
    }
    const a0 = [0, 0, 0], a1 = [0, 0, 0];
    /** Advance by dt DISPLAY seconds (each atom sub-stepped so it moves ≤ 2% of its radius per step, ≤ 20 s). */
    function step(dt) {
        const T = dt * SPLASH.timeScale;
        for (let i = atoms.length - 1; i >= 0; i--) {
            const A = atoms[i];
            const hMax = Math.min(20, 0.02 * Math.hypot(...A.p) / Math.max(1e-3, Math.hypot(...A.v)));
            const nSub = Math.max(1, Math.ceil(T / hMax)), h = T / nSub;
            let gone = false;
            for (let s = 0; s < nSub; s++) {
                accel(A.p, a0);
                for (let c = 0; c < 3; c++) { A.v[c] += 0.5 * h * a0[c]; A.p[c] += h * A.v[c]; }
                accel(A.p, a1);
                for (let c = 0; c < 3; c++) A.v[c] += 0.5 * h * a1[c];
                const r = Math.hypot(...A.p) / R;
                if (r < 1 || r > SPLASH.fadeRM) { gone = true; break; }
            }
            A.age += dt;
            if (gone) atoms.splice(i, 1);
        }
        for (let i = flashes.length - 1; i >= 0; i--) { flashes[i].age += dt; if (flashes[i].age > SPLASH.flashLife) flashes.splice(i, 1); }
    }
    return { emit, step, atoms, flashes, setRadiation(a) { aRad = a / 1e3; },
        energy: (A) => 0.5 * (A.v[0] ** 2 + A.v[1] ** 2 + A.v[2] ** 2) - GM_MERCURY_KM3S2 / Math.hypot(...A.p) + aRad * A.p[0] };
}

// ── 5. Path beads ────────────────────────────────────────────────────────────
/** Display loop length per kind, seconds (DISCLOSED with the compression it implies). */
export const BEAD_LOOP_S = Object.freeze({ na: 9, naIon: 9, proton: 6 });

/** Position on a path ({pts, ts}) at simulated time t (s), interpolated on the path's own time stamps. */
export function pathAt(path, t) {
    const { pts, ts } = path;
    if (!ts || ts.length !== pts.length) return pts[Math.min(pts.length - 1, Math.max(0, Math.round(t)))];
    if (t <= ts[0]) return pts[0];
    if (t >= ts[ts.length - 1]) return pts[pts.length - 1];
    let lo = 0, hi = ts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
    const f = ts[hi] > ts[lo] ? (t - ts[lo]) / (ts[hi] - ts[lo]) : 0;
    return [0, 1, 2].map(c => pts[lo][c] + f * (pts[hi][c] - pts[lo][c]));
}
/** n points trailing back over `spanS` simulated seconds (oldest first). */
export function pathTrail(path, t, n = 12, spanS = 0) {
    const out = [];
    for (let k = n - 1; k >= 0; k--) out.push(pathAt(path, Math.max(path.ts ? path.ts[0] : 0, t - spanS * k / Math.max(1, n - 1))));
    return out;
}

// ── Streaks ──────────────────────────────────────────────────────────────────
/**
 * The tail of each atom's streak: where it was `tauS` simulated seconds ago
 * on a straight line (DISPLAY — a motion blur whose LENGTH is the atom's true
 * speed × tauS, so fast escaping atoms draw long and hopping atoms short).
 * pos km, vel km/s → MSO R_M (Float32Array n·3).
 */
export const STREAK_TAU_S = 120;
/** Longest streak drawn (R_M) — a fast escaping atom would otherwise draw across the scene. */
export const STREAK_MAX_RM = 0.3;
export function streakTails(pos, vel, n, tauS = STREAK_TAU_S, out = null, maxRM = STREAK_MAX_RM) {
    if (!out || out.length !== n * 3) out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        const j = i * 3;
        const len = Math.hypot(vel[j], vel[j + 1], vel[j + 2]) * tauS / R;
        const k = len > maxRM ? maxRM / len : 1;
        for (let c = 0; c < 3; c++) out[j + c] = (pos[j + c] - vel[j + c] * tauS * k) / R;
    }
    return out;
}

// ── Surface photometry ───────────────────────────────────────────────────────
/**
 * Mercury's geometric albedo (V). Recalled (Mallama et al. 2002 ~0.14),
 * `verified: false`. The globe's LEVEL; the crater pattern only modulates it.
 */
export const MERCURY_PHOTOMETRY = Object.freeze({ geometricAlbedo: 0.142, verified: false,
    source: 'Geometric albedo ~0.142 (Mallama, Wang & Howard 2002, recalled — not checked)' });
/**
 * The globe's display compression (DISCLOSED). The shared AIRLESS_DISPLAY is
 * tuned for the orrery's few-pixel bodies across decades of brightness; a
 * resolved Mercury in full sunlight blows out under it. Same law, this page's
 * own gain and stretch — nothing RELATIVE changes.
 */
export const MERCURY_DISPLAY = Object.freeze({ gain: 2.1, stretch: 0.55 });

// ── 6. Pick-up ions, live ───────────────────────────────────────────────────
/**
 * DISCLOSED: simulated seconds per display second for the ions, the most
 * drawn at once, the box they leave by (R_M), the step as a fraction of the
 * local gyroperiod (pushIon's own default), trail samples drawn behind each.
 */
export const PICKUP = Object.freeze({ timeScale: 6, max: 240, boxRM: 9, stepFrac: 0.02, trail: 10, trailEveryS: 0.06, flashLife: 0.6 });

/**
 * @param o.fields  trajectories.js makeIonFields(...) — the section-7 fields
 * @returns { offer(posKm, velKms), commit(), step(dtWall), ions, impacts, stats, setFields(f) }
 */
export function createPickupIons({ fields, max = PICKUP.max, timeScale = PICKUP.timeScale, boxRM = PICKUP.boxRM,
    stepFrac = PICKUP.stepFrac, amu = 22.98977, charge = 1, gravity = true, seed = 21 } = {}) {
    const rand = mulberry(seed);
    const qm = charge * Q_E / (amu * AMU_KG);
    const ions = [];              // {x:[km], v:[km/s], t, target, trail:[[R_M]], trailT}
    const impacts = [];           // {u, age, EeV}
    const stats = { born: 0, offered: 0, returned: 0, escaped: 0, returnEeVSum: 0, insideBorn: 0 };
    let res = [], seen = 0, f = fields;
    /** Offer a newborn ion. Kept by reservoir sampling over the frame's offers. */
    function offer(posKm, velKms) {
        stats.offered++;
        const room = max - ions.length;
        if (room <= 0) return;
        seen++;
        const item = [[posKm[0], posKm[1], posKm[2]], [velKms[0], velKms[1], velKms[2]]];
        if (res.length < room) res.push(item);
        else { const k = Math.floor(rand() * seen); if (k < room) res[k] = item; }
    }
    function spawn(posKm, velKms) {
        const p = [posKm[0] / R, posKm[1] / R, posKm[2] / R];
        const ion = { x: posKm.slice(), v: velKms.slice(), t: 0, target: 0, steps: 0, trail: [p], trailT: 0, birth: p };
        ions.push(ion); stats.born++;
        if (f && f(p).inside) stats.insideBorn++;
        return ion;
    }
    /** Turn this frame's reservoir into ions. */
    function commit() { for (const [p, v] of res) spawn(p, v); res = []; seen = 0; }
    const g = [0, 0, 0];
    /** One step, exactly pushIon's. Returns 'impact' | 'escaped' | null. */
    function stepOne(ion) {
        const x = ion.x, p = [x[0] / R, x[1] / R, x[2] / R];
        const F = f(p);
        const Bm = Math.hypot(F.B[0], F.B[1], F.B[2]);
        const omega = qm * Bm;
        const dt = Math.min(1, omega > 0 ? stepFrac * 2 * Math.PI / omega : 1);
        if (gravity) { const r = Math.hypot(x[0], x[1], x[2]), c = -GM_MERCURY_KM3S2 / (r * r * r); g[0] = c * x[0]; g[1] = c * x[1]; g[2] = c * x[2]; }
        borisStep(x, ion.v, F.E, F.B, qm, dt, gravity ? g : null);
        ion.t += dt; ion.steps++;
        const r = Math.hypot(x[0], x[1], x[2]) / R;
        if (r < 1) return 'impact';
        if (r > boxRM) return 'escaped';
        return null;
    }
    /** Advance every ion by dtWall display seconds (its own steps, whole, until its clock passes the target). */
    function step(dtWall, maxStepsPerIon = 400) {
        for (let i = ions.length - 1; i >= 0; i--) {
            const ion = ions[i];
            ion.target += dtWall * timeScale;
            let fate = null, k = 0;
            while (ion.t < ion.target && k < maxStepsPerIon) { fate = stepOne(ion); k++; if (fate) break; }
            if (k >= maxStepsPerIon && ion.t < ion.target) ion.target = ion.t;   // never bank a debt the step cap could not pay
            const p = [ion.x[0] / R, ion.x[1] / R, ion.x[2] / R];
            ion.trailT += dtWall;
            // Trail = past samples; the drawn line ends at the ion's current position (ion.x).
            if (ion.trailT >= PICKUP.trailEveryS) { ion.trail.push(p); ion.trailT = 0; if (ion.trail.length > PICKUP.trail) ion.trail.shift(); }
            if (fate === 'impact') {
                const sp = Math.hypot(ion.v[0], ion.v[1], ion.v[2]) * 1e3;
                const EeV = 0.5 * amu * AMU_KG * sp * sp / EV_J;
                const r = Math.hypot(...p);
                impacts.push({ u: p.map(c => c / r), age: 0, EeV });
                stats.returned++; stats.returnEeVSum += EeV;
                ions.splice(i, 1);
            } else if (fate === 'escaped') { stats.escaped++; ions.splice(i, 1); }
        }
        for (let i = impacts.length - 1; i >= 0; i--) { impacts[i].age += dtWall; if (impacts[i].age > PICKUP.flashLife) impacts.splice(i, 1); }
    }
    return { offer, commit, spawn, step, stepOne, ions, impacts, stats,
        setFields(nf) { f = nf; },
        /** Of the ions that have ended, the share that came back to the ground and their mean impact energy. */
        summary() {
            const ended = stats.returned + stats.escaped;
            return { ended, returnShare: ended ? stats.returned / ended : null,
                meanReturnEeV: stats.returned ? stats.returnEeVSum / stats.returned : null,
                live: ions.length, born: stats.born, offered: stats.offered,
                keptShare: stats.offered ? stats.born / stats.offered : null };
        } };
}

// ── 7. The thermal-infrared camera ──────────────────────────────────────────
/**
 * DISCLOSED: wavelength, reference temperature, the log stretch's depth,
 * and emissivity (ASSUMED 1 — regolith is ~0.9–0.95 in the thermal IR, a
 * constant factor that the relative stretch cancels).
 */
export const IR_CAMERA = Object.freeze({ lambdaUm: 10, refK: 700, decades: 4, emissivity: 1, emissivityAssumed: true });
const HC_K_UM = 14387.77;          // hc/k in µm·K
/** Planck spectral radiance at λ relative to the reference temperature (dimensionless). */
export function irRelRadiance(TK, lambdaUm = IR_CAMERA.lambdaUm, refK = IR_CAMERA.refK) {
    if (!(TK > 0)) return 0;
    const x = HC_K_UM / (lambdaUm * TK), x0 = HC_K_UM / (lambdaUm * refK);
    return Math.expm1(x0) / Math.expm1(x);
}
/** 0…1 display tone: log₁₀ of the relative radiance over `decades`, 1 at the reference. */
export function irTone(TK) {
    const L = irRelRadiance(TK);
    if (!(L > 0)) return 0;
    return Math.max(0, Math.min(1, 1 + Math.log10(L) / IR_CAMERA.decades));
}
/** RGBA bytes (tone in R) for the globe from a cell temperature array (any layout). */
export function irTexture(tempK, out = null) {
    const n = tempK.length;
    if (!out || out.length !== n * 4) out = new Uint8Array(n * 4);
    for (let c = 0; c < n; c++) { out[c * 4] = Math.round(255 * irTone(tempK[c])); out[c * 4 + 3] = 255; }
    return out;
}

// ── Fifth pass (2026-12-15) ─────────────────────────────────────────────────
//
// 8. THE IMPACT MEMORY (`createImpactMap`). Where ions are striking the ground
//    NOW: every drawn landing (cusp rain, returning Na⁺) deposits its energy in
//    the cell it hit, on the globe's own Sun-fixed lon/lat layout, and the
//    memory fades by an EXACT exponential. Drawn as energy per unit AREA —
//    cell areas are the true spherical areas (counts per cell would pile up at
//    the poles, where cells are small: the gate's negative control). DISPLAY:
//    the fade time `IMPACTS.tauS` and the log stretch. Real impacts give off
//    X-rays and secondary electrons, not a visible glow — this is a map.
//    Each landing is spread over a Gaussian of FIXED ANGULAR width
//    (`IMPACTS.kernelDeg`, display) whose weights are normalised so it adds
//    exactly its energy: deposited into one cell, a landing near the pole —
//    where cells are slivers — drew as a spike a hundred times brighter.
//
// 9. THE SHOCK'S OBLIQUITY (`shockThetaBnDeg`, `foreshockShare`). θ_Bn — the
//    angle between the IMF and the bow shock's local normal — decides what the
//    shock looks like: quasi-perpendicular (> 45°) is a thin ramp,
//    quasi-parallel (< 45°) lets ions stream back upstream and is turbulent
//    (the foreshock). At Mercury the Parker spiral is only ~20° from radial,
//    so the NOSE is quasi-parallel (the same θ_Bn plasma.js `noseChain`
//    uses — gated), and the foreshock leans to the DAWN flank (−y), as at
//    Earth, in either sector (gated). The shock surface is coloured by θ_Bn per fragment
//    (`THETA_BN_GLSL`, the same constants); the ripple drawn on the
//    quasi-parallel part is DISPLAY. Flipping the IMF changes nothing (|n·b̂|).
//
// 10. FIELD-LINE TONE (`fieldLineTone`). Open lines are drawn brighter where
//    the field is stronger (log |B| along the TRACED line, the model's own),
//    with pulses running DOWN toward the ground — the way plasma precipitates
//    along them. The pace is DISPLAY.
//
// 11. THE TOUR (`tourSchedule`, `tourAt`). One-shot flights through the
//    named views with holds between them; continuous by construction (gated).
//    The page may START it; any drag or zoom ends it.

export const IMPACTS = Object.freeze({ nLon: 144, nLat: 72, tauS: 5, decades: 3, kernelDeg: 2.5 });

/** Equirectangular cell of a unit MSO direction: lon = atan2(y, x) (0 at noon), the globe's layout. */
export function impactCell(u, nLon = IMPACTS.nLon, nLat = IMPACTS.nLat) {
    const r = Math.hypot(u[0], u[1], u[2]) || 1;
    const lat = Math.asin(Math.max(-1, Math.min(1, u[2] / r)));
    const lon = Math.atan2(u[1], u[0]);
    const i = Math.min(nLon - 1, Math.floor((lon + Math.PI) / (2 * Math.PI) * nLon));
    const j = Math.min(nLat - 1, Math.floor((lat + Math.PI / 2) / Math.PI * nLat));
    return j * nLon + i;
}

/** Areas of the cells on the unit sphere (sum 4π): 2π/nLon · (sin lat₂ − sin lat₁). */
export function impactCellAreas(nLon = IMPACTS.nLon, nLat = IMPACTS.nLat) {
    const a = new Float64Array(nLon * nLat);
    for (let j = 0; j < nLat; j++) {
        const s1 = Math.sin(-Math.PI / 2 + j * Math.PI / nLat), s2 = Math.sin(-Math.PI / 2 + (j + 1) * Math.PI / nLat);
        for (let i = 0; i < nLon; i++) a[j * nLon + i] = 2 * Math.PI / nLon * (s2 - s1);
    }
    return a;
}

export function createImpactMap({ nLon = IMPACTS.nLon, nLat = IMPACTS.nLat, tauS = IMPACTS.tauS, kernelDeg = IMPACTS.kernelDeg } = {}) {
    const E = new Float64Array(nLon * nLat);
    const area = impactCellAreas(nLon, nLat);
    // Cell centres as unit vectors (the dot product is the angular distance).
    const cx = new Float64Array(nLon * nLat), cy = new Float64Array(nLon * nLat), cz = new Float64Array(nLon * nLat);
    for (let j = 0; j < nLat; j++) for (let i = 0; i < nLon; i++) {
        const lat = -Math.PI / 2 + (j + 0.5) * Math.PI / nLat, lon = -Math.PI + (i + 0.5) * 2 * Math.PI / nLon, c = j * nLon + i;
        cx[c] = Math.cos(lat) * Math.cos(lon); cy[c] = Math.cos(lat) * Math.sin(lon); cz[c] = Math.sin(lat);
    }
    const sig = kernelDeg * Math.PI / 180, reach = 3 * sig, cosReach = Math.cos(reach);
    const wBuf = new Float64Array(nLon * nLat), idx = new Int32Array(nLon * nLat);
    let total = 0, count = 0;
    return {
        nLon, nLat, tauS, kernelDeg, E, area,
        deposit(u, energy = 1) {
            if (!(energy > 0)) return;
            const r = Math.hypot(u[0], u[1], u[2]) || 1, ux = u[0] / r, uy = u[1] / r, uz = u[2] / r;
            if (!(sig > 0)) { E[impactCell(u, nLon, nLat)] += energy; total += energy; count++; return; }
            const lat = Math.asin(Math.max(-1, Math.min(1, uz)));
            const j0 = Math.max(0, Math.floor((lat - reach + Math.PI / 2) / Math.PI * nLat));
            const j1 = Math.min(nLat - 1, Math.floor((lat + reach + Math.PI / 2) / Math.PI * nLat));
            let m = 0, wsum = 0;
            for (let j = j0; j <= j1; j++) for (let i = 0; i < nLon; i++) {
                const c = j * nLon + i, d = cx[c] * ux + cy[c] * uy + cz[c] * uz;
                if (d < cosReach) continue;
                const a = Math.acos(Math.min(1, d)), w = Math.exp(-0.5 * (a / sig) ** 2) * area[c];
                wBuf[m] = w; idx[m++] = c; wsum += w;
            }
            if (!(wsum > 0)) { E[impactCell(u, nLon, nLat)] += energy; }
            else for (let k = 0; k < m; k++) E[idx[k]] += energy * wBuf[k] / wsum;
            total += energy; count++;
        },
        /** Exact exponential fade over dt (any frame rate gives the same memory). */
        decay(dt) {
            if (!(dt > 0)) return;
            const f = Math.exp(-dt / tauS);
            for (let c = 0; c < E.length; c++) E[c] *= f;
            total *= f;
        },
        get total() { return total; }, get count() { return count; },
        density(c) { return E[c] / area[c]; },
        /** RGBA bytes (tone in R and A), log stretch over `decades` below the brightest cell. */
        texture(out = null, decades = IMPACTS.decades) {
            const n = E.length;
            if (!out || out.length !== n * 4) out = new Uint8Array(n * 4);
            let peak = 0;
            for (let c = 0; c < n; c++) { const d = E[c] / area[c]; if (d > peak) peak = d; }
            let lit = 0;
            for (let c = 0; c < n; c++) {
                const d = E[c] / area[c];
                const t = peak > 0 && d > 0 ? Math.max(0, 1 + Math.log10(d / peak) / decades) : 0;
                const b = Math.round(255 * t);
                out[c * 4] = b; out[c * 4 + 1] = b; out[c * 4 + 2] = b; out[c * 4 + 3] = b;
                if (b > 0) lit++;
            }
            return { rgba: out, lit, peak };
        },
    };
}

/** θ_Bn in degrees from a shock normal and a field vector (any lengths, either sign). */
export function shockThetaBnDeg(n, b) {
    const nn = Math.hypot(n[0], n[1], n[2]), bb = Math.hypot(b[0], b[1], b[2]);
    if (!(nn > 0) || !(bb > 0)) return NaN;
    const c = Math.abs(n[0] * b[0] + n[1] * b[1] + n[2] * b[2]) / (nn * bb);
    return Math.acos(Math.min(1, c)) * 180 / Math.PI;
}
/** Quasi-parallel below 45°; the drawn ripple fades in across `width` (display). */
export const FORESHOCK = Object.freeze({ thetaDeg: 45, widthDeg: 10 });
export function foreshockWeight(thetaDeg) {
    const lo = FORESHOCK.thetaDeg - FORESHOCK.widthDeg / 2, hi = FORESHOCK.thetaDeg + FORESHOCK.widthDeg / 2;
    const t = Math.max(0, Math.min(1, (hi - thetaDeg) / (hi - lo)));
    return t * t * (3 - 2 * t);
}
/** GLSL twin of shockThetaBnDeg + foreshockWeight (the constants interpolated — never retyped). */
export const THETA_BN_GLSL = /* glsl */`
    float shockThetaBnDeg(vec3 n, vec3 b) {
        float c = abs(dot(n, b)) / max(length(n) * length(b), 1e-20);
        return degrees(acos(min(1.0, c)));
    }
    float foreshockWeight(float thetaDeg) {
        return smoothstep(${(FORESHOCK.thetaDeg + FORESHOCK.widthDeg / 2).toFixed(4)}, ${(FORESHOCK.thetaDeg - FORESHOCK.widthDeg / 2).toFixed(4)}, thetaDeg);
    }
`;

/**
 * The bow shock's outward normal at polar angle θ (about the conic's focus) and azimuth φ about x,
 * in MSO, from the conic r(θ) = p/(1+ε cos θ). Exact: n ∝ (dρ/dθ, −dx/dθ) rotated about x.
 */
export function bowShockNormal(geom, th, ph) {
    const r = geom.r(th), dr = geom.p * geom.eps * Math.sin(th) / (1 + geom.eps * Math.cos(th)) ** 2;
    const dx = dr * Math.cos(th) - r * Math.sin(th), drho = dr * Math.sin(th) + r * Math.cos(th);
    // (x, ρ) tangent (dx, dρ); outward normal (dρ, −dx) — away from the focus.
    let nx = drho, nr = -dx;
    if (nx * Math.cos(th) + nr * Math.sin(th) < 0) { nx = -nx; nr = -nr; }
    return [nx, nr * Math.cos(ph), nr * Math.sin(ph)];
}

/**
 * The quasi-parallel share of the dayside shock (x > 0), area-weighted, and θ_Bn at the nose.
 * @param geom  magnetosphere.js bowShockGeometry   @param imf {Bx,By,Bz} MSO
 */
export function foreshockShare(geom, imf, { nTh = 90, nPh = 72 } = {}) {
    const b = [imf.Bx, imf.By, imf.Bz];
    let qpar = 0, all = 0;
    for (let i = 0; i < nTh; i++) {
        const th = (i + 0.5) / nTh * Math.PI * 0.75;
        const r = geom.r(th), x = geom.focusX + r * Math.cos(th);
        if (x <= 0) continue;
        const rho = r * Math.sin(th);
        const dr = geom.p * geom.eps * Math.sin(th) / (1 + geom.eps * Math.cos(th)) ** 2;
        const ds = Math.hypot(dr, r) * (Math.PI * 0.75 / nTh);
        for (let j = 0; j < nPh; j++) {
            const ph = (j + 0.5) / nPh * 2 * Math.PI;
            const dA = ds * rho * 2 * Math.PI / nPh;
            all += dA;
            if (shockThetaBnDeg(bowShockNormal(geom, th, ph), b) < FORESHOCK.thetaDeg) qpar += dA;
        }
    }
    return { share: all > 0 ? qpar / all : 0, noseThetaDeg: shockThetaBnDeg([1, 0, 0], b) };
}

/** Field-line tone 0…1 from |B| (nT): log between `lo` and `hi` (display). */
export const FIELD_TONE = Object.freeze({ lo: 5, hi: 400, pulseRMs: 0.9, spacingRM: 0.8 });
export function fieldLineTone(BnT) {
    if (!(BnT > 0)) return 0;
    return Math.max(0, Math.min(1, Math.log(BnT / FIELD_TONE.lo) / Math.log(FIELD_TONE.hi / FIELD_TONE.lo)));
}
/** Arc length along a polyline (flat x,y,z), cumulative, from its first point. */
export function arcLengths(pts) {
    const n = pts.length / 3, s = new Float32Array(n);
    for (let k = 1; k < n; k++) {
        const j = k * 3;
        s[k] = s[k - 1] + Math.hypot(pts[j] - pts[j - 3], pts[j + 1] - pts[j - 2], pts[j + 2] - pts[j - 1]);
    }
    return s;
}

/** The tour: names, seconds of flight, seconds held. */
export const TOUR = Object.freeze({ views: ['overview', 'dayside', 'north', 'dawn', 'limb', 'tail', 'overview'], flyS: 3.2, holdS: 2.4 });
/** Segments [{from, to, t0, t1, hold}] over `views` (objects {pos, target}). */
export function tourSchedule(views, { flyS = TOUR.flyS, holdS = TOUR.holdS } = {}) {
    const seg = []; let t = 0;
    for (let k = 0; k + 1 < views.length; k++) {
        seg.push({ from: views[k], to: views[k + 1], t0: t, t1: t + flyS, hold: false }); t += flyS;
        if (k + 2 < views.length) { seg.push({ from: views[k + 1], to: views[k + 1], t0: t, t1: t + holdS, hold: true }); t += holdS; }
    }
    return { seg, duration: t };
}
const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const lerp3 = (a, b, e) => [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Rotate unit a toward unit b by the fraction e of the angle between them (over the top when opposite). */
function slerpDir(a, b, e) {
    const c = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    let k = cross3(a, b), kl = Math.hypot(...k);
    if (kl < 1e-6) {                                   // parallel or opposite: turn about an axis ⟂ a, through +y
        if (c > 0) return a.slice();
        k = cross3(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]); kl = Math.hypot(...k);
    }
    k = k.map(v => v / kl);
    const ang = Math.acos(c) * e, ca = Math.cos(ang), sa = Math.sin(ang), kxa = cross3(k, a);
    const kd = k[0] * a[0] + k[1] * a[1] + k[2] * a[2];
    return a.map((v, i) => v * ca + kxa[i] * sa + k[i] * kd * (1 - ca));
}
/** Pose at time t: { pos, target, done, index }. The offset from the target turns on a great circle (slerp) and its length moves in log. */
export function tourAt(sched, t) {
    const { seg, duration } = sched;
    if (!seg.length) return null;
    if (t >= duration) { const s = seg[seg.length - 1]; return { pos: s.to.pos.slice(), target: s.to.target.slice(), done: true, index: seg.length - 1 }; }
    let k = 0; while (k + 1 < seg.length && t >= seg[k].t1) k++;
    const s = seg[k], e = ease(Math.max(0, Math.min(1, (t - s.t0) / (s.t1 - s.t0))));
    const target = lerp3(s.from.target, s.to.target, e);
    // Offsets from each target, radius interpolated in LOG (a straight chord cuts through the planet).
    const oa = s.from.pos.map((v, i) => v - s.from.target[i]), ob = s.to.pos.map((v, i) => v - s.to.target[i]);
    const ra = Math.hypot(...oa), rb = Math.hypot(...ob);
    const dir = slerpDir(oa.map(v => v / ra), ob.map(v => v / rb), e);
    const r = Math.exp(Math.log(ra) + (Math.log(rb) - Math.log(ra)) * e);
    return { pos: dir.map((v, i) => target[i] + v * r), target, done: false, index: k };
}

// ═════════════════════════════════════════════════════════════════════════════
// 12. CLOSE TO THE GROUND (sixth pass). What the low-altitude views need:
//   · the terminator lit by the Sun's FINITE disc — thermal.js `discInsolation`
//     (one copy, already gated against quadrature) written once more in GLSL
//     for the globe; the gate transliterates the GLSL back and runs it;
//   · where the view's centre meets the ground (lat, hour angle, the Sun's
//     elevation there, local solar time) — exact geometry on the sphere;
//   · a flight that goes AROUND the planet (the camera's direction from the
//     centre slerped, its distance in log) so two close views never join
//     through the rock;
//   · a ground clearance, and the screen-size caps that keep a marker a marker
//     up close (display).
// ═════════════════════════════════════════════════════════════════════════════

/** GLSL twin of thermal.js discInsolation(e, a): the effective sin(elevation) of a disc of angular radius a. */
export const DISC_INSOLATION_GLSL = /* glsl */`
float discInsolation(float e, float a) {
    if (e >= a) return sin(e);
    if (e <= -a) return 0.0;
    float h = e / a;
    float s = sqrt(max(0.0, 1.0 - h * h));
    return a * (h * (acos(-h) + h * s) + (2.0 / 3.0) * s * s * s) / 3.14159265358979;
}
`;
export { discInsolation };

/** The lowest the camera may go above the ground, R_M (≈ 25 km — display). */
export const CLEARANCE_RM = 0.01;
/** Push a point outside the clearance sphere, radially (MSO or scene: it is a sphere). */
export function clearGround(p, minR = 1 + CLEARANCE_RM) {
    const r = Math.hypot(p[0], p[1], p[2]);
    if (r >= minR || r === 0) return p.slice();
    return p.map(v => v * minR / r);
}

/**
 * Where a ray from the camera meets the ground. MSO frame (x → Sun, y → dusk, z → north),
 * R_M units. Returns null if the ray misses. lat, hour angle h (deg, + toward dusk, 0 at
 * noon), the Sun's centre elevation there (deg), local solar time (h, 12 at noon) and the
 * camera's altitude above the ground directly beneath it (km).
 */
export function groundUnderView(cam, dir) {
    const dl = Math.hypot(dir[0], dir[1], dir[2]);
    const d = dir.map(v => v / dl);
    const b = cam[0] * d[0] + cam[1] * d[1] + cam[2] * d[2];
    const c = cam[0] * cam[0] + cam[1] * cam[1] + cam[2] * cam[2] - 1;
    const disc = b * b - c;
    const altKm = (Math.sqrt(c + 1) - 1) * R_MERCURY_KM;
    if (disc < 0) return { hit: null, altKm };
    const t = -b - Math.sqrt(disc);
    if (t < 0) return { hit: null, altKm };
    const p = cam.map((v, i) => v + d[i] * t);
    const latDeg = Math.asin(Math.max(-1, Math.min(1, p[2]))) * 180 / Math.PI;
    const hDeg = Math.atan2(p[1], p[0]) * 180 / Math.PI;
    const sunElevDeg = Math.asin(Math.max(-1, Math.min(1, p[0]))) * 180 / Math.PI;
    const lst = (((12 + hDeg / 15) % 24) + 24) % 24;
    return { hit: { p, latDeg, hDeg, sunElevDeg, lst, rangeKm: t * R_MERCURY_KM }, altKm };
}

/** Effective sunlight on level ground at Sun elevation eDeg, for a disc of radius aDeg (fraction of the overhead Sun). */
export function groundSunlight(eDeg, aDeg) {
    return discInsolation(eDeg * Math.PI / 180, aDeg * Math.PI / 180);
}

/**
 * A one-shot flight between two views that goes AROUND the planet: the camera's direction
 * from the centre turns on a great circle, its distance from the centre moves in log (so it
 * never drops below the nearer end's), the look-at point moves straight. e ∈ [0, 1], eased by
 * the caller.
 */
export function orbitFlightAt(from, to, e) {
    const ra = Math.hypot(...from.pos), rb = Math.hypot(...to.pos);
    const dir = slerpDir(from.pos.map(v => v / ra), to.pos.map(v => v / rb), e);
    const r = Math.exp(Math.log(ra) + (Math.log(rb) - Math.log(ra)) * e);
    return { pos: dir.map(v => v * r), target: lerp3(from.target, to.target, e) };
}

/**
 * Screen-size caps for the glow sprites (DISPLAY). A sodium atom is a marker: past
 * `atomPx` it stops growing. The haze is a kernel density estimate: past `hazePx` its
 * kernel cannot be drawn,  so its light fades as (cap/size)² (what is left on screen
 * is the part of the kernel the cap holds) — clamped, it drew as discrete blobs.
 */
/** The 10 µm camera's isotherms (K) — contours of the model ground temperature (display of a modelled field). */
export const IR_ISOTHERMS = Object.freeze([200, 300, 400, 500, 600, 700]);
export const CLOSE_UP = Object.freeze({ atomPx: 14, markerPx: 22, hazePx: 72, irMarkerGain: 0.35 });
export function spriteCap(px, capPx, fade) {
    if (px <= capPx) return { px, k: 1 };
    return { px: capPx, k: fade ? (capPx / px) ** 2 : 1 };
}

/**
 * mercury/trajectories.js — single particles, followed one at a time.
 * PURE and deterministic. Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The Monte Carlo in sodium.js counts what happens to MANY atoms. This
 * kernel draws what happens to ONE, for three kinds of particle whose paths
 * change in different ways as Mercury goes round the Sun and the wind
 * changes:
 *
 * ── A NEUTRAL SODIUM ATOM (gravity + sunlight) ───────────────────────────
 * Velocity Verlet under Mercury's gravity and the D-line radiation push
 * (sodium.js `radiationAccel`, off in the planet's shadow cylinder) — the
 * SAME forces the Monte Carlo uses. A uniform push is a potential (a·x), so
 * in sunlight E = ½v² − GM/r + a·x is conserved exactly by the true orbit
 * (the gate measures the integrator's drift). At perihelion and aphelion the
 * push nearly vanishes and an atom falls back like a ball; between them it
 * is a third of gravity and the same atom is blown into the tail.
 *
 * ── A SODIUM ION (the Lorentz force) ─────────────────────────────────────
 * Once photoionised, Na⁺ feels E + v×B. Its gyroradius in the solar wind is
 * ~1–3 R_M — Mercury is SMALL against its own ions, which is why its
 * pick-up ions are a kinetic problem, not a fluid one. Boris pusher
 * (time-centred, energy-exact in a pure magnetic field — gated), with the
 * step a fixed fraction of the local gyroperiod. The fields:
 *   outside the magnetopause: B = the IMF, E = −v_sw × B (the convection
 *     field of the wind; the sheath's slowing and pile-up are NOT included);
 *   inside: B = the model field (magnetosphere.js), E = −v_sw × (k·B_IMF),
 *     the penetrating part of the same convection — the field model's k,
 *     not a new parameter — with its component ALONG B removed (ideal MHD:
 *     E·B = 0; a parallel kilovolt drop along every cusp line is not
 *     physics, and it moved the mirror points).
 * E points north or south depending on the IMF sector (E_z = v·B_y), so
 * pick-up ions are swept to one hemisphere: the sector button moves them.
 *
 * ── A PROTON IN A CUSP (magnetic mirror) ─────────────────────────────────
 * Launched at the magnetopause end of a traced cusp field line, with a
 * pitch angle to the field pointing down the line, and pushed with the same
 * Boris step. It either reaches the ground or mirrors where B = B_top /
 * sin²α₀ and goes back out. The gate checks the mirror point against that
 * adiabatic law in a pure dipole, and the critical pitch angle against the
 * loss cone plasma.js prints. Mercury's field is weak enough that the
 * adiabatic law is only a LIMIT: a 50 eV proton on a 2 R_M line overshoots
 * the predicted mirror field by ~15 % (5 eV: 4 %, 0.5 eV: 1 % — measured;
 * halving the step does not move it, so it is the finite gyroradius, not
 * the integrator). In the strong cusp field 1 keV protons stay within 1 %.
 */

import { GM_MERCURY_KM3S2, R_MERCURY_KM } from './orbit.js';
import { outsideMagnetopause } from './magnetosphere.js';
import { AMU_KG, EV_J } from './sputtering.js';

const Q_E = 1.602176634e-19;

// ── Neutral ──────────────────────────────────────────────────────────────────
/**
 * @param o.u        launch point (unit vector, MSO)
 * @param o.dir      launch direction (unit vector, MSO); default the local vertical
 * @param o.speedKms launch speed
 * @param o.aRadMs2  radiation acceleration (m/s², directed −x)
 * @returns {pts (R_M), fate 'landed'|'escaped'|'time', tS, maxAltKm, drift}
 */
export function flyNeutral({ u, dir = null, speedKms, aRadMs2 = 0, dtS = 10, maxS = 3 * 86400, escapeRM = 12,
    shadow = true, every = 6 } = {}) {
    const R = R_MERCURY_KM, GM = GM_MERCURY_KM3S2;
    const a = aRadMs2 / 1e3;
    const d = dir || u;
    let x = u[0] * R * 1.0001, y = u[1] * R * 1.0001, z = u[2] * R * 1.0001;
    let vx = d[0] * speedKms, vy = d[1] * speedKms, vz = d[2] * speedKms;
    const acc = (px, py, pz, o) => {
        const r2 = px * px + py * py + pz * pz, r = Math.sqrt(r2), f = -GM / (r2 * r);
        o[0] = f * px; o[1] = f * py; o[2] = f * pz;
        const dark = shadow && px < 0 && (py * py + pz * pz) < R * R;
        if (!dark) o[0] -= a;
        return dark;
    };
    const energy = () => 0.5 * (vx * vx + vy * vy + vz * vz) - GM / Math.hypot(x, y, z) + a * x;
    const a0 = [0, 0, 0], a1 = [0, 0, 0];
    const E0 = energy();
    let drift = 0, everDark = false, maxR = 1;
    const pts = [[x / R, y / R, z / R]], ts = [0];
    let t = 0, fate = 'time', k = 0;
    acc(x, y, z, a0);
    while (t < maxS) {
        vx += 0.5 * dtS * a0[0]; vy += 0.5 * dtS * a0[1]; vz += 0.5 * dtS * a0[2];
        x += dtS * vx; y += dtS * vy; z += dtS * vz;
        const dark = acc(x, y, z, a1);
        vx += 0.5 * dtS * a1[0]; vy += 0.5 * dtS * a1[1]; vz += 0.5 * dtS * a1[2];
        a0[0] = a1[0]; a0[1] = a1[1]; a0[2] = a1[2];
        t += dtS; k++;
        everDark ||= dark;
        const r = Math.hypot(x, y, z);
        maxR = Math.max(maxR, r / R);
        if (!everDark) drift = Math.max(drift, Math.abs(energy() - E0) / Math.abs(E0));
        if (k % every === 0) { pts.push([x / R, y / R, z / R]); ts.push(t); }
        if (r < R) { fate = 'landed'; break; }
        if (r > escapeRM * R) { fate = 'escaped'; break; }
    }
    pts.push([x / R, y / R, z / R]); ts.push(t);
    return { pts, ts, fate, tS: t, maxAltKm: (maxR - 1) * R, drift, everDark };
}

// ── Charged particles ────────────────────────────────────────────────────────
/**
 * One Boris step. x (km), v (km/s), E (V/m), B (T), qm (C/kg), dt (s).
 * Gravity g (km/s², optional) is added with the electric kick.
 */
export function borisStep(x, v, E, B, qm, dt, g = null) {
    const h = 0.5 * dt;
    // electric half-kick (E in V/m → m/s² → km/s²)
    let vx = v[0] + h * (qm * E[0] / 1e3 + (g ? g[0] : 0));
    let vy = v[1] + h * (qm * E[1] / 1e3 + (g ? g[1] : 0));
    let vz = v[2] + h * (qm * E[2] / 1e3 + (g ? g[2] : 0));
    const tx = qm * B[0] * h, ty = qm * B[1] * h, tz = qm * B[2] * h;
    const t2 = tx * tx + ty * ty + tz * tz, sf = 2 / (1 + t2);
    const px = vx + (vy * tz - vz * ty), py = vy + (vz * tx - vx * tz), pz = vz + (vx * ty - vy * tx);
    vx += sf * (py * tz - pz * ty); vy += sf * (pz * tx - px * tz); vz += sf * (px * ty - py * tx);
    vx += h * (qm * E[0] / 1e3 + (g ? g[0] : 0));
    vy += h * (qm * E[1] / 1e3 + (g ? g[1] : 0));
    vz += h * (qm * E[2] / 1e3 + (g ? g[2] : 0));
    v[0] = vx; v[1] = vy; v[2] = vz;
    x[0] += dt * vx; x[1] += dt * vy; x[2] += dt * vz;
}

/**
 * The fields a charged particle feels at p (R_M, MSO).
 * @param model   magnetosphere.js buildModel(...)
 * @param imf     {Bx, By, Bz} nT (MSO)
 * @param vKms    solar-wind speed
 * @returns {E: V/m, B: T, inside}
 */
export function makeIonFields(model, imf, vKms, { sheath = true } = {}) {
    const kPen = model.kPen;
    const V = vKms * 1e3;
    return (p) => {
        const inside = !outsideMagnetopause(p, model);
        let B, Bc;
        if (inside) { B = model.field(p); Bc = [kPen * imf.Bx, kPen * imf.By, kPen * imf.Bz]; }
        else { B = [imf.Bx, imf.By, imf.Bz]; Bc = B; }
        // E = −v_sw × B_c with v_sw = −V x̂ ⇒ E = V (0, −B_z, B_y)
        const E = [0, -V * Bc[2] * 1e-9, V * Bc[1] * 1e-9];
        if (inside) {
            // Ideal MHD: no electric field along B. The uniform convection field has a
            // component along the dipole's lines; left in, it is a kilovolt potential drop
            // along every cusp line (measured: it moved the cusp mirror points by 0.2 R_M).
            const b2 = B[0] * B[0] + B[1] * B[1] + B[2] * B[2];
            if (b2 > 0) { const eb = (E[0] * B[0] + E[1] * B[1] + E[2] * B[2]) / b2; E[0] -= eb * B[0]; E[1] -= eb * B[1]; E[2] -= eb * B[2]; }
        }
        return { E, B: [B[0] * 1e-9, B[1] * 1e-9, B[2] * 1e-9], inside };
    };
}

/**
 * Follow a charged particle.
 * @param o.start   [x,y,z] R_M
 * @param o.v0      [vx,vy,vz] km/s
 * @param o.fields  makeIonFields(...)
 * @param o.amu, o.charge (in e)
 * @param o.stepFrac  dt as a fraction of the local gyroperiod
 * @returns {pts (R_M), fate 'impact'|'escaped'|'time', tS, impactEeV, mirrorRM}
 */
export function pushIon({ start, v0, fields, amu = 22.98977, charge = 1, stepFrac = 0.02, maxS = 600, boxRM = 8,
    gravity = true, every = 4, minRM = 1, maxSteps = 400000 } = {}) {
    const R = R_MERCURY_KM, GM = GM_MERCURY_KM3S2;
    const qm = charge * Q_E / (amu * AMU_KG);
    const x = [start[0] * R, start[1] * R, start[2] * R], v = [v0[0], v0[1], v0[2]];
    const pts = [[start[0], start[1], start[2]]], ts = [0];
    let t = 0, fate = 'time', k = 0, minR = Infinity;
    const g = [0, 0, 0];
    while (t < maxS && k < maxSteps) {
        const p = [x[0] / R, x[1] / R, x[2] / R];
        const f = fields(p);
        const Bm = Math.hypot(f.B[0], f.B[1], f.B[2]);
        const omega = qm * Bm;
        const dt = Math.min(1, omega > 0 ? stepFrac * 2 * Math.PI / omega : 1);
        if (gravity) { const r = Math.hypot(x[0], x[1], x[2]), c = -GM / (r * r * r); g[0] = c * x[0]; g[1] = c * x[1]; g[2] = c * x[2]; }
        borisStep(x, v, f.E, f.B, qm, dt, gravity ? g : null);
        t += dt; k++;
        const r = Math.hypot(x[0], x[1], x[2]) / R;
        minR = Math.min(minR, r);
        if (k % every === 0) { pts.push([x[0] / R, x[1] / R, x[2] / R]); ts.push(t); }
        if (r < minRM) { fate = 'impact'; break; }
        if (r > boxRM) { fate = 'escaped'; break; }
    }
    pts.push([x[0] / R, x[1] / R, x[2] / R]); ts.push(t);
    const speed = Math.hypot(v[0], v[1], v[2]) * 1e3;
    return { pts, ts, fate, tS: t, steps: k, impactEeV: fate === 'impact' ? 0.5 * amu * AMU_KG * speed * speed / EV_J : null,
        energyEeV: 0.5 * amu * AMU_KG * speed * speed / EV_J, minRM: minR };
}

/** Rotate a unit vector b into an orthonormal frame (b, e1, e2). */
function frameAbout(b) {
    const a = Math.abs(b[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let e1 = [b[1] * a[2] - b[2] * a[1], b[2] * a[0] - b[0] * a[2], b[0] * a[1] - b[1] * a[0]];
    const l = Math.hypot(...e1); e1 = e1.map(c => c / l);
    const e2 = [b[1] * e1[2] - b[2] * e1[1], b[2] * e1[0] - b[0] * e1[2], b[0] * e1[1] - b[1] * e1[0]];
    return [e1, e2];
}

/**
 * A proton (or alpha) launched DOWN a field line from point `top` (R_M)
 * with pitch angle α₀ to the downward field direction.
 * @param o.down  unit vector along B pointing toward the planet at `top`
 */
export function cuspIon({ top, down, EkeV, pitchDeg, phaseDeg = 0, fields, amu = 1.008, charge = 1, maxS = 120,
    stepFrac = 0.02, every = 6 } = {}) {
    const sp = Math.sqrt(2 * EkeV * 1e3 * EV_J / (amu * AMU_KG)) / 1e3;
    const a = pitchDeg * Math.PI / 180, ph = phaseDeg * Math.PI / 180;
    const [e1, e2] = frameAbout(down);
    const v0 = [0, 1, 2].map(k => sp * (Math.cos(a) * down[k] + Math.sin(a) * (Math.cos(ph) * e1[k] + Math.sin(ph) * e2[k])));
    const startR = Math.hypot(...top);
    const r = pushIon({ start: top, v0, fields, amu, charge, maxS, stepFrac, every, gravity: false,
        boxRM: startR + 0.05 });
    let minB = Infinity;
    return { ...r, reached: r.fate === 'impact', speedKms: sp, minB };
}

/** Bisect the critical pitch angle (deg) below which a cusp ion reaches the ground. */
export function criticalPitch(args, { lo = 0.5, hi = 89, iters = 14 } = {}) {
    // Gyrophase-average over 4 phases: the boundary is sharp for an adiabatic particle.
    const reaches = (p) => [0, 90, 180, 270].filter(ph => cuspIon({ ...args, pitchDeg: p, phaseDeg: ph }).reached).length >= 2;
    if (!reaches(lo)) return null;
    if (reaches(hi)) return hi;
    for (let i = 0; i < iters; i++) { const m = 0.5 * (lo + hi); if (reaches(m)) lo = m; else hi = m; }
    return 0.5 * (lo + hi);
}

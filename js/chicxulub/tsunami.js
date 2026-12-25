/**
 * tsunami.js — PURE. The Chicxulub tsunami as a computed wave.
 *
 * What is computed here and what is not:
 *
 *   NOT computed: how the wave is MADE. The first ten minutes — the ejecta
 *   curtain shoving the sea outward, the cavity collapsing — need a shock
 *   physics code. Range et al. 2022 ran one and handed its state at 10 min to
 *   ocean models; we take the same hand-off from what they published: a ring
 *   1.5 km high, about 50 km wide, 220 km out, ten minutes after impact
 *   (`SOURCE`, every number 'search' — read in search results, not in the
 *   paper). Before that the stage draws a SKETCH between their two published
 *   points (`earlyWave`).
 *
 *   COMPUTED: everything after. `createSWE` integrates the nonlinear
 *   shallow-water equations along one line of sight from the crater,
 *
 *       ∂(w h)/∂t + ∂(w q)/∂s = 0
 *       ∂(w q)/∂t + ∂(w (q²/h + g h²/2))/∂s = g h²/2 · ∂w/∂s − g h w ∂z/∂s − friction
 *
 *   with w(s) the width of the ray tube: 1 (a channel — the test geometry),
 *   s (a flat ring) or R sin(s/R) (a ring on the sphere, which narrows again
 *   toward the antipode). So the spreading loss, shoaling over a rising floor
 *   (Green's law), the steepening of a wave a kilometre high into a bore and
 *   the energy the bore destroys all come out of the equations; none is typed.
 *
 *   The scheme is a second-order finite volume one: limited (minmod)
 *   reconstruction of surface, depth and speed, the hydrostatic
 *   reconstruction of Audusse et al. (2004) at each face so a sea at rest
 *   over any floor stays exactly at rest, HLL fluxes, Heun time stepping,
 *   wetting and drying, Manning friction taken implicitly. The gate holds it
 *   to closed forms: a lake at rest, conservation of water, Ritter's and
 *   Stoker's dam breaks, the long-wave speed, r^-1/2 spreading, Green's law.
 *
 * What the equations leave out, said on the page: DISPERSION (a 50 km wave in
 * 4 km of water is long but not infinitely long: over an ocean its short
 * parts fall behind, which these equations cannot do), the Earth's rotation,
 * and everything sideways — one line of sight knows nothing of refraction,
 * diffraction round a continent or reflection off a coast.
 *
 * Units: metres, seconds; z is the sea floor's height (negative below the
 * still sea at 0).
 */

export const G = 9.80665;
export const RHO_SEA = 1025;
export const R_EARTH_M = 6371e3;

/** The hand-off from the published shock-physics run (Range et al. 2022). */
export const SOURCE = Object.freeze({
    verified: 'search',
    heightM: 1500,           // crest height at hand-off
    radiusKm: 220,           // where the crest is
    timeS: 600,              // ten minutes after impact
    widthKm: 50,             // 'about 50 km wide' (NOAA PMEL's account of the paper) — read here as the full width at half height
    source: 'Range et al. 2022 AGU Advances 3, e2021AV000627; the 50 km width from NOAA PMEL\'s summary of it',
    note: 'How "50 km wide" was measured is not stated in what was read; full width at half height is our reading. The gate prints how the far wave changes if it is half or twice that.',
});
/** The earlier published point, and the sketch that joins the two. */
export const EARLY = Object.freeze({ verified: false, heightM: 4500, timeS: 150, riseS: 40 });
/** Solver constants. Manning's n for a natural sea bed is from memory. */
export const SWE = Object.freeze({ verified: false, manningN: 0.025, dryM: 0.05, cfl: 0.4 });
/** Energy of the 2004 Indian Ocean tsunami (J), from memory — only used to print a ratio beside the published one. */
export const TSUNAMI_2004_J = Object.freeze({ verified: false, value: 4.2e15, source: 'Lay et al. 2005 (recalled)' });

// the monotonised-central limiter (van Leer 1977): second order at smooth crests, where minmod flattens them
const minmod = (a, b) => {
    if (a * b <= 0) return 0;
    const c = 0.5 * (a + b), a2 = 2 * a, b2 = 2 * b;
    const m = Math.abs(a2) < Math.abs(b2) ? a2 : b2;
    return Math.abs(c) < Math.abs(m) ? c : m;
};

/**
 * A shallow-water solver along one ray tube.
 *   s0, ds, n   the cells: centres at s0 + (i + ½) ds
 *   bed         Float64Array(n): floor height z (m; negative below the still sea)
 *   geometry    'planar' | 'radial' | 'sphere'
 *   inner/outer 'wall' | 'open'; inner may also be 'forced': a wave is sent in through the inner edge
 *               (`sim.incident = (t) => η`, metres above the still sea there) while whatever comes back leaves —
 *               the ghost state is built from the two Riemann invariants, u + 2c of the incident simple wave and
 *               u − 2c of the water inside (run-up.js; the first cell must be under water).
 */
export function createSWE({ s0 = 0, ds, n, bed, geometry = 'planar', manning = 0, inner = 'wall', outer = 'open', dry = SWE.dryM, cfl = SWE.cfl }) {
    const z = Float64Array.from(bed);
    const h = new Float64Array(n), q = new Float64Array(n);
    const wOf = geometry === 'radial' ? (s) => s : geometry === 'sphere' ? (s) => R_EARTH_M * Math.sin(s / R_EARTH_M) : () => 1;
    const wf = new Float64Array(n + 1), wc = new Float64Array(n), dw = new Float64Array(n);
    for (let j = 0; j <= n; j++) wf[j] = Math.max(0, wOf(s0 + j * ds));
    for (let i = 0; i < n; i++) { wc[i] = 0.5 * (wf[i] + wf[i + 1]); dw[i] = wf[i + 1] - wf[i]; }
    // work arrays: edge states of every cell (m = left edge, p = right edge), with one ghost cell each side
    const N = n + 2;
    const hm = new Float64Array(N), hp = new Float64Array(N), um = new Float64Array(N), up = new Float64Array(N), zm = new Float64Array(N), zp = new Float64Array(N);
    const Fh = new Float64Array(n + 1), FL = new Float64Array(n + 1), FR = new Float64Array(n + 1);
    const dh = new Float64Array(n), dq = new Float64Array(n), h1 = new Float64Array(n), q1 = new Float64Array(n);
    let time = 0, steps = 0, incident = null;
    const d0 = Math.max(0, -z[0]), c0 = Math.sqrt(G * d0);

    function rhs(H, Q) {
        let smax = 0;
        const U = (i) => (H[i] > dry ? Q[i] / H[i] : 0);
        for (let i = 0; i < n; i++) {
            const hi = H[i], ui = U(i), ei = hi + z[i];
            let se = 0, sh = 0, su = 0;
            if (i > 0 && i < n - 1 && hi > dry && H[i - 1] > dry && H[i + 1] > dry) {
                se = minmod(ei - H[i - 1] - z[i - 1], H[i + 1] + z[i + 1] - ei);
                sh = minmod(hi - H[i - 1], H[i + 1] - hi);
                su = minmod(ui - U(i - 1), U(i + 1) - ui);
            }
            const k = i + 1;
            hm[k] = Math.max(0, hi - 0.5 * sh); hp[k] = Math.max(0, hi + 0.5 * sh);
            um[k] = ui - 0.5 * su; up[k] = ui + 0.5 * su;
            zm[k] = ei - 0.5 * se - hm[k]; zp[k] = ei + 0.5 * se - hp[k];
            const c = Math.abs(ui) + Math.sqrt(G * hi);
            if (hi > dry && c > smax) smax = c;
        }
        // ghosts
        hm[0] = hp[0] = hm[1]; zm[0] = zp[0] = zm[1]; um[0] = up[0] = inner === 'wall' ? -um[1] : um[1];
        if (inner === 'forced' && d0 > 0) {
            const eIn = incident ? Math.max(-0.95 * d0, incident(time)) : 0, cIn = Math.sqrt(G * (d0 + eIn));
            const rPlus = 2 * (cIn - c0) + 2 * cIn, rMinus = um[1] - 2 * Math.sqrt(G * hm[1]);
            const cg = Math.max(0, 0.25 * (rPlus - rMinus));
            hm[0] = hp[0] = cg * cg / G; um[0] = up[0] = 0.5 * (rPlus + rMinus);
        }
        hm[N - 1] = hp[N - 1] = hp[n]; zm[N - 1] = zp[N - 1] = zp[n]; um[N - 1] = up[N - 1] = outer === 'wall' ? -up[n] : up[n];
        for (let j = 0; j <= n; j++) {            // face j lies between padded cells j and j + 1
            const zf = Math.max(zp[j], zm[j + 1]);
            const hL = Math.max(0, hp[j] + zp[j] - zf), hR = Math.max(0, hm[j + 1] + zm[j + 1] - zf);
            const uL = hL > dry ? up[j] : 0, uR = hR > dry ? um[j + 1] : 0;
            let fh = 0, fm = 0;
            if (hL > 0 || hR > 0) {
                const cL = Math.sqrt(G * hL), cR = Math.sqrt(G * hR);
                let sL, sR;
                if (hL <= 0) { sL = uR - 2 * cR; sR = uR + cR; } else if (hR <= 0) { sL = uL - cL; sR = uL + 2 * cL; } else { sL = Math.min(uL - cL, uR - cR); sR = Math.max(uL + cL, uR + cR); }
                const qL = hL * uL, qR = hR * uR, mL = qL * uL + 0.5 * G * hL * hL, mR = qR * uR + 0.5 * G * hR * hR;
                if (sL >= 0) { fh = qL; fm = mL; } else if (sR <= 0) { fh = qR; fm = mR; } else {
                    const inv = 1 / (sR - sL);
                    fh = (sR * qL - sL * qR + sL * sR * (hR - hL)) * inv;
                    fm = (sR * mL - sL * mR + sL * sR * (qR - qL)) * inv;
                }
            }
            Fh[j] = fh;
            FL[j] = fm + 0.5 * G * (hp[j] * hp[j] - hL * hL);          // as felt by the cell on the left
            FR[j] = fm + 0.5 * G * (hm[j + 1] * hm[j + 1] - hR * hR);  // as felt by the cell on the right
        }
        for (let i = 0; i < n; i++) {
            const k = i + 1, inv = 1 / (wc[i] * ds);
            dh[i] = -(wf[i + 1] * Fh[i + 1] - wf[i] * Fh[i]) * inv;
            dq[i] = -(wf[i + 1] * FL[i + 1] - wf[i] * FR[i]) * inv
                + G * 0.5 * (hm[k] + hp[k]) * (zm[k] - zp[k]) / ds
                + G * dw[i] * (hp[k] * hp[k] + hm[k] * hm[k]) * 0.25 * inv;
        }
        return smax;
    }
    function step(dtMax = Infinity) {
        const smax = rhs(h, q);
        const dt = Math.min(dtMax, smax > 0 ? cfl * ds / smax : dtMax);
        if (!(dt > 0) || !Number.isFinite(dt)) return 0;
        for (let i = 0; i < n; i++) { h1[i] = Math.max(0, h[i] + dt * dh[i]); q1[i] = h1[i] > dry ? q[i] + dt * dq[i] : 0; }
        rhs(h1, q1);
        for (let i = 0; i < n; i++) {
            const hn = Math.max(0, 0.5 * (h[i] + h1[i] + dt * dh[i]));
            let qn = hn > dry ? 0.5 * (q[i] + q1[i] + dt * dq[i]) : 0;
            if (manning > 0 && hn > dry) qn /= 1 + dt * G * manning * manning * Math.abs(qn / hn) / Math.pow(hn, 4 / 3);
            h[i] = hn; q[i] = qn;
        }
        time += dt; steps++;
        return dt;
    }
    const twoPi = geometry === 'planar' ? 1 : 2 * Math.PI;
    return {
        n, ds, s0, z, h, q, wc, wf, geometry,
        get time() { return time; }, set time(t) { time = t; }, get steps() { return steps; },
        get incident() { return incident; }, set incident(f) { incident = f; },
        s: (i) => s0 + (i + 0.5) * ds,
        step,
        /** March to time t (never past it). */
        runTo(t, each = null) { let guard = 0; while (time < t - 1e-9 && guard++ < 5e7) { if (!step(t - time)) break; if (each) each(); } },
        /** Volume of water (m³; per metre of width when planar). */
        volume() { let v = 0; for (let i = 0; i < n; i++) v += h[i] * wc[i]; return v * ds * twoPi; },
        /** Wave energy (J; per metre when planar): ½ρg η² over the still-wet floor, ρg(h·(z + h/2)) over floor above the sea, plus ½ρhu². */
        energy() {
            let e = 0;
            for (let i = 0; i < n; i++) {
                const hi = h[i], zi = z[i];
                const pe = zi < 0 ? 0.5 * G * (hi + zi) * (hi + zi) : G * hi * (zi + 0.5 * hi);
                const ke = hi > dry ? 0.5 * q[i] * q[i] / hi : 0;
                e += (pe + ke) * wc[i];
            }
            return e * RHO_SEA * ds * twoPi;
        },
    };
}

/** A sea at rest over the floor: h = max(0, −z). */
export function stillSea(sim) { for (let i = 0; i < sim.n; i++) { sim.h[i] = Math.max(0, -sim.z[i]); sim.q[i] = 0; } return sim; }

/** The hand-off ring's surface height (m) at distance s (m): a Gaussian of full width `widthKm` at half height. */
export function ringShape(sM, { heightM = SOURCE.heightM, radiusKm = SOURCE.radiusKm, widthKm = SOURCE.widthKm } = {}) {
    const x = (sM / 1000 - radiusKm) / widthKm;
    return heightM * Math.exp(-4 * Math.LN2 * x * x);
}
/**
 * Lay the hand-off ring on a still sea as an OUTWARD-going wave: over each depth d the water speed is that of a
 * simple wave, u = 2(√(g(d + η)) − √(g d)) — the exact relation for a wave of any height running one way over a
 * level floor, so nothing is sent back toward the crater by the way it is started.
 */
export function addRing(sim, src = {}) {
    for (let i = 0; i < sim.n; i++) {
        const d = sim.h[i]; if (!(d > 0)) continue;
        const e = ringShape(sim.s(i), src);
        if (e < 1e-6) continue;
        const u = 2 * (Math.sqrt(G * (d + e)) - Math.sqrt(G * d));
        sim.h[i] = d + e; sim.q[i] += (d + e) * u;
    }
    return sim;
}

/**
 * THE FIRST TEN MINUTES — A SKETCH between two published points (4.5 km at 2.5 min, 1.5 km at 10 min and 220 km):
 * the crest moves out at a steady speed to the hand-off, its height rises over `riseS`, peaks at the early point and
 * falls as a power of time through the hand-off. Returns null outside 0 < t < hand-off.
 */
export function earlyWave(t) {
    if (!(t > 0) || t >= SOURCE.timeS) return null;
    const p = Math.log(SOURCE.heightM / EARLY.heightM) / Math.log(SOURCE.timeS / EARLY.timeS);
    const up = Math.min(1, t / EARLY.timeS), rise = up * up * (3 - 2 * up);
    const heightM = t <= EARLY.timeS ? EARLY.heightM * rise : EARLY.heightM * Math.pow(t / EARLY.timeS, p);
    return { km: SOURCE.radiusKm * t / SOURCE.timeS, heightM, widthKm: SOURCE.widthKm, exponent: p };
}

/**
 * Run the wave out along one line: returns snapshots and the record of the highest water at every distance.
 *   depthAt(sM) → still-water depth (m, > 0 sea; ≤ 0 land of that height)
 *   from/to (m), ds (m), until (s after impact), every (s between snapshots)
 */
export function runLine({ depthAt, fromM = 100e3, toM = 700e3, dsM = 2000, untilS = 3 * 3600, everyS = 30, geometry = 'radial', manning = SWE.manningN, source = {}, outer = 'open', keep = true }) {
    const n = Math.round((toM - fromM) / dsM);
    const bed = new Float64Array(n);
    for (let i = 0; i < n; i++) bed[i] = -depthAt(fromM + (i + 0.5) * dsM);
    const sim = stillSea(createSWE({ s0: fromM, ds: dsM, n, bed, geometry, manning, inner: 'open', outer }));
    const volume0 = sim.volume();
    addRing(sim, source);
    sim.time = SOURCE.timeS;
    const e0 = sim.energy();
    const maxEta = new Float32Array(n), arriveS = new Float32Array(n).fill(NaN), maxSpeed = new Float32Array(n);
    const frames = [], times = [], crest = [];
    const note = () => {
        let cm = -Infinity, ci = 0;
        for (let i = 0; i < n; i++) {
            const dryLand = sim.z[i] >= 0, e = dryLand ? (sim.h[i] > SWE.dryM ? sim.h[i] : 0) : sim.h[i] + sim.z[i];
            if (e > maxEta[i]) maxEta[i] = e;
            const u = sim.h[i] > SWE.dryM ? Math.abs(sim.q[i] / sim.h[i]) : 0;
            if (u > maxSpeed[i]) maxSpeed[i] = u;
            if (Number.isNaN(arriveS[i]) && e > Math.max(1, 0.02 * (maxEta[i] || 0)) && e > 1) arriveS[i] = sim.time;
            if (e > cm) { cm = e; ci = i; }
        }
        return { km: sim.s(ci) / 1000, heightM: cm };
    };
    const snap = () => {
        const c = note(); crest.push(c); times.push(sim.time);
        if (keep) { const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = sim.z[i] >= 0 ? (sim.h[i] > SWE.dryM ? sim.h[i] : 0) : sim.h[i] + sim.z[i]; frames.push(f); }
    };
    snap();
    for (let t = SOURCE.timeS + everyS; t <= untilS + 1e-9; t += everyS) { sim.runTo(t, note); snap(); }
    return { sim, n, fromM, dsM, times, frames, crest, maxEta, arriveS, maxSpeed, volume0, energy0J: e0, energyJ: sim.energy() };
}

/** Linear interpolation of a run's surface at (time, distance): metres above the still sea; 0 outside the run. */
export function sampleLine(run, tS, sM) {
    const { times, frames, fromM, dsM, n } = run;
    if (!frames.length || tS < times[0] || tS > times[times.length - 1]) return 0;
    const dt = times[1] - times[0], ft = Math.min(frames.length - 1.000001, (tS - times[0]) / dt), k = Math.floor(ft), a = ft - k;
    const fx = (sM - fromM) / dsM - 0.5;
    if (fx < 0 || fx > n - 1) return 0;
    const i = Math.min(n - 2, Math.floor(fx)), b = fx - i;
    const f0 = frames[k], f1 = frames[k + 1];
    return (1 - a) * ((1 - b) * f0[i] + b * f0[i + 1]) + a * ((1 - b) * f1[i] + b * f1[i + 1]);
}

// ── the planet: a 2-D run over the oceans of 66 Ma ──────────────────────────
export const DEG_M = Math.PI * R_EARTH_M / 180;
const RAD = Math.PI / 180;
/**
 * How the local sea (the stage's own, scene-model.js) is joined to the planet's (the PaleoDEM, 1° nodes): the local
 * model alone inside `localDeg`, the PaleoDEM alone beyond `farDeg`, a smooth mix between. Water shallower than
 * `coastM` is land to the wave. All three are choices (`verified: false`).
 */
export const JOIN = Object.freeze({ verified: false, localDeg: 2.5, farDeg: 5, coastM: 10 });
/** Still-water depth (m) at `dDeg` from the crater: the local model's, the PaleoDEM's, or their mix. */
export function joinedDepth(dDeg, localM, farM) {
    const u = Math.max(0, Math.min(1, (dDeg - JOIN.localDeg) / (JOIN.farDeg - JOIN.localDeg))), w = u * u * (3 - 2 * u);
    return w >= 1 ? farM : (1 - w) * localM + w * farM;
}
/**
 * WHEN THE 2-D RUN TAKES OVER. For the first `handS` seconds the wave is a kilometre high in a sea a few kilometres
 * deep: it must be allowed to steepen and break, which the 1-D solver above does (one line per bearing). By then it
 * is a few hundred metres high and ~150 km long — long enough for the planet's grid to carry — and has not yet met
 * a coast in most directions.
 */
export const HANDOFF = Object.freeze({ verified: false, handS: 1800, lines: 120, fromM: 100e3, toM: 900e3, dsM: 2000 });

/**
 * The 2-D solver: shallow water on a latitude–longitude grid of the sphere (cells i east, j north; η at centres,
 * u on east faces, v on north faces — an Arakawa C grid), stepped forward–backward:
 *     ∂η/∂t = −∇·(D u)          D = the water's whole depth at the face, taken from the side the flow comes from
 *     ∂u/∂t = −g ∇η − friction   (Manning, implicit)
 * So the wave's speed follows the water's real depth, it bends over the sea floor, goes round land and bounces off
 * coasts (walls: no flooding of land). LEFT OUT, and said on the page: the u·∇u terms (so no breaking — the first
 * half hour, where that matters most, is the 1-D solver's), dispersion, and the Earth's rotation.
 *   depth  Float32Array(nx·ny): still-water depth (m); ≤ 0 or shallower than JOIN.coastM = land
 */
/** Bed friction is only worked out in water shallower than this: deeper, it takes < 10⁻⁵ of the flow per step. */
export const FRICTION_BELOW_M = 1000;
export function createOcean({ nx, ny, latS, stepDeg, depth, manning = SWE.manningN }) {
    const n = nx * ny, H = new Float32Array(n), wet = new Uint8Array(n);
    for (let c = 0; c < n; c++) if (depth[c] >= JOIN.coastM) { H[c] = depth[c]; wet[c] = 1; }
    const eta = new Float32Array(n), u = new Float32Array(n), v = new Float32Array(n), dEta = new Float32Array(n);
    const dl = stepDeg * RAD, dy = R_EARTH_M * dl;
    const cosC = new Float64Array(ny), cosN = new Float64Array(ny);
    let cmin = 1, hmax = 0;
    for (let j = 0; j < ny; j++) { cosC[j] = Math.cos((latS + (j + 0.5) * stepDeg) * RAD); cosN[j] = Math.cos((latS + (j + 1) * stepDeg) * RAD); cmin = Math.min(cmin, cosC[j]); }
    for (let c = 0; c < n; c++) hmax = Math.max(hmax, H[c]);
    // the forward–backward step is stable while c·dt·√(1/dx² + 1/dy²) < 1; 0.75 of that, with 15 % of head-room on the depth for the wave itself
    const dtMax = 0.75 / (Math.sqrt(G * Math.max(1, hmax) * 1.15) * Math.sqrt(1 / (dy * cmin * dy * cmin) + 1 / (dy * dy)));
    const maxEta = new Float32Array(n), arrive = new Float32Array(n).fill(Infinity), maxSpeed = new Float32Array(n);
    let time = 0, steps = 0, clamped = 0;
    const gn2 = G * manning * manning;
    function step(dt) {
        // continuity
        for (let j = 0; j < ny; j++) {
            const row = j * nx, ax = dt / (dy * cosC[j]), cs = j > 0 ? cosN[j - 1] : 0, cn = cosN[j];
            for (let i = 0; i < nx; i++) {
                const c = row + i; if (!wet[c]) continue;
                const w = row + (i ? i - 1 : nx - 1), e = row + (i < nx - 1 ? i + 1 : 0);
                const ue = u[c], uw = u[w];
                const fe = ue > 0 ? ue * (H[c] + eta[c]) : ue < 0 ? ue * (H[e] + eta[e]) : 0;
                const fw = uw > 0 ? uw * (H[w] + eta[w]) : uw < 0 ? uw * (H[c] + eta[c]) : 0;
                let fn = 0, fs = 0;
                if (j < ny - 1) { const vn = v[c]; fn = vn > 0 ? vn * (H[c] + eta[c]) : vn < 0 ? vn * (H[c + nx] + eta[c + nx]) : 0; }
                if (j > 0) { const vs = v[c - nx]; fs = vs > 0 ? vs * (H[c - nx] + eta[c - nx]) : vs < 0 ? vs * (H[c] + eta[c]) : 0; }
                dEta[c] = -(ax * (fe - fw) + ax * (fn * cn - fs * cs));
            }
        }
        for (let c = 0; c < n; c++) {
            if (!wet[c]) continue;
            let e = eta[c] + dEta[c];
            if (e < -H[c]) { e = -H[c]; clamped++; }
            eta[c] = e;
        }
        // momentum, with the new surface
        for (let j = 0; j < ny; j++) {
            const row = j * nx, gx = G * dt / (dy * cosC[j]), gy = G * dt / dy;
            for (let i = 0; i < nx; i++) {
                const c = row + i; if (!wet[c]) { u[c] = 0; v[c] = 0; continue; }
                const e = row + (i < nx - 1 ? i + 1 : 0);
                if (wet[e]) {
                    const D = Math.max(1, 0.5 * (H[c] + eta[c] + H[e] + eta[e]));
                    const un = u[c] - gx * (eta[e] - eta[c]);
                    u[c] = gn2 > 0 && D < FRICTION_BELOW_M ? un / (1 + dt * gn2 * Math.abs(un) / (D * Math.cbrt(D))) : un;
                } else u[c] = 0;
                if (j < ny - 1 && wet[c + nx]) {
                    const D = Math.max(1, 0.5 * (H[c] + eta[c] + H[c + nx] + eta[c + nx]));
                    const vn = v[c] - gy * (eta[c + nx] - eta[c]);
                    v[c] = gn2 > 0 && D < FRICTION_BELOW_M ? vn / (1 + dt * gn2 * Math.abs(vn) / (D * Math.cbrt(D))) : vn;
                } else v[c] = 0;
            }
        }
        time += dt; steps++;
    }
    /** Fold the present state into the records (highest water, first rise above 1 m, fastest flow). */
    function note() {
        for (let c = 0; c < n; c++) {
            if (!wet[c]) continue;
            const e = eta[c];
            if (e > maxEta[c]) maxEta[c] = e;
            if (e > 1 && time < arrive[c]) arrive[c] = time;
            const sp = Math.max(Math.abs(u[c]), Math.abs(v[c]));
            if (sp > maxSpeed[c]) maxSpeed[c] = sp;
        }
    }
    let tracking = false;
    return {
        nx, ny, latS, stepDeg, H, wet, eta, u, v, maxEta, arrive, maxSpeed, dtMax,
        get time() { return time; }, set time(t) { time = t; }, get steps() { return steps; }, get clamped() { return clamped; },
        /** Start the records from the state as it is now (call once the starting wave is laid down). */
        begin() { maxEta.fill(0); tracking = true; note(); },
        /** March to time t. */
        runTo(t, each = null) {
            while (time < t - 1e-6) { step(Math.min(dtMax, t - time)); if (tracking && steps % 2 === 0) note(); if (each) each(); }
            if (tracking) note();
        },
        /** Volume of water above the still sea (m³) and wave energy (J). */
        volume() { let s = 0; for (let j = 0; j < ny; j++) { let r = 0; for (let i = 0; i < nx; i++) { const c = j * nx + i; if (wet[c]) r += eta[c]; } s += r * cosC[j]; } return s * dy * dy; },
        energy() {
            let s = 0;
            for (let j = 0; j < ny; j++) { let r = 0; for (let i = 0; i < nx; i++) { const c = j * nx + i; if (!wet[c]) continue; r += 0.5 * G * eta[c] * eta[c] + 0.5 * (H[c] + eta[c]) * (u[c] * u[c] + v[c] * v[c]); } s += r * cosC[j]; }
            return s * RHO_SEA * dy * dy;
        },
        cellLat: (j) => latS + (j + 0.5) * stepDeg,
    };
}

// ── reading the baked run (data/chicxulub/tsunami-66.json) ──────────────────
const b64 = (s) => { const bin = atob(s), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
/** Heights are stored as one byte on a log scale: 0 = none, else 0.1 m × 10^((b − 1)/40). */
export const HEIGHT_CODE = Object.freeze({ floorM: 0.1, perDecade: 40 });
export const codeHeight = (m) => (m > HEIGHT_CODE.floorM ? Math.max(1, Math.min(255, 1 + Math.round(HEIGHT_CODE.perDecade * Math.log10(m / HEIGHT_CODE.floorM)))) : 0);
export const heightOf = (b) => (b ? HEIGHT_CODE.floorM * Math.pow(10, (b - 1) / HEIGHT_CODE.perDecade) : 0);
/**
 * The baked file → the run on its output grid (cells (i, j): i east from lon0, j north from latS):
 *   depthM Float32Array (0 = land) · maxM (highest water, m) · arriveS (first rise above 1 m; Infinity = never) · speedMs
 */
export function decodeRun(json) {
    const g = json.grid, n = g.nx * g.ny;
    const d = b64(g.depth), m = b64(g.max), a = b64(g.arrive), sp = b64(g.speed);
    const depthM = new Float32Array(n), maxM = new Float32Array(n), arriveS = new Float32Array(n), speedMs = new Float32Array(n);
    for (let c = 0; c < n; c++) {
        depthM[c] = d[c] * g.depthStepM; maxM[c] = heightOf(m[c]);
        const mins = a[2 * c] | (a[2 * c + 1] << 8); arriveS[c] = mins === 65535 ? Infinity : mins * 60;
        speedMs[c] = heightOf(sp[c]);
    }
    return { meta: json.meta, summary: json.summary, decay: json.decay, runup: decodeRunUp(json.runup), nx: g.nx, ny: g.ny, latS: g.latS, lon0: g.lon0, stepDeg: g.stepDeg, depthM, maxM, arriveS, speedMs };
}
/** The baked run-up lines (run-up.js; the bake's `runup`) as objects, or null if the file has none. */
export function decodeRunUp(r) {
    if (!r || !Array.isArray(r.sites)) return null;
    const sites = r.sites.map((s) => ({ direct: s[0] === 0, d0: s[1], b0: s[2], d1: s[3], b1: s[4], km: s[5], incidentM: s[6], runupM: s[7], inlandKm: s[8], depthShoreM: s[9], speedShoreMs: s[10], arriveS: s[11] === null ? null : s[11] * 60, clipped: s[12] === 1 }));
    return { sites, bands: r.bands, settings: r.settings };
}
/** The cell of the output grid under (lat, lon), or −1 outside it. */
export function cellAt(run, lat, lon) {
    const j = Math.floor((lat - run.latS) / run.stepDeg); if (j < 0 || j >= run.ny) return -1;
    const i = Math.floor((((lon - run.lon0) % 360) + 360) % 360 / run.stepDeg) % run.nx;
    return j * run.nx + i;
}
/** (lat, lon) of the point `dDeg` along bearing `bDeg` from (lat0, lon0). */
export function destination(lat0, lon0, dDeg, bDeg) {
    const p1 = lat0 * RAD, dr = dDeg * RAD, br = bDeg * RAD;
    const lat = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(br));
    const lon = lon0 * RAD + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(lat));
    return [lat / RAD, ((lon / RAD + 540) % 360) - 180];
}
/** DISPLAY: how strongly a recorded wave height is drawn, 0 at `loM` → 1 at `hiM` on a log scale (owned here so the map and the globe agree). */
export const WAVE_SHOW = Object.freeze({ loM: 1, hiM: 1000 });
/** The colours it is drawn in, low → high (one hue family, light = high; chosen to stand off the dark sea). */
export const WAVE_RAMP = Object.freeze(['#2f7fb8', '#8fe0ea', '#fff3b0']);
export function waveShow(m) { return m > 0 ? Math.max(0, Math.min(1, Math.log(m / WAVE_SHOW.loM) / Math.log(WAVE_SHOW.hiM / WAVE_SHOW.loM))) : 0; }

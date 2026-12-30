// tests/earth-sky.mjs — the sky and the haze from inside the atmosphere
// (js/earth-sky.js, EarthView plan 4.1). Every check is against an
// independent oracle (quadrature, the surface model's own column, a fine
// march) or an identity; the orbit rule the module replaces inside the
// atmosphere is the NEGATIVE CONTROL of the low-view check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    EARTH_SKY, BETA_R, BETA_A, TAU_COLUMN, erfcx, chapmanUp, columnToInfinity, segmentColumn,
    raySphere, raySphereFar, tauSegment, sunTransmittance, marchSegment, skyRadiance, groundHaze, insideWeight, EARTH_SKY_GLSL, ozoneDensity, ozoneFraction,
} from '../js/earth-sky.js';
import { SURFACE_LIGHT, airMass, beamRel, pathRadiance } from '../js/earth-surface-light.js';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} (tol ${tol})`);
const R = EARTH_SKY.R, D = Math.PI / 180;
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

// ── 1. erfcx and the Chapman function against quadrature ───────────────────
function erfcxRef(x) {
    let s = 0; const N = 200000, T = 12 / (1 + x) + 6, dt = T / N;
    for (let i = 0; i < N; i++) { const t = (i + 0.5) * dt; s += Math.exp(-t * t - 2 * x * t) * dt; }
    return 2 / Math.sqrt(Math.PI) * s;
}
let worstE = 0;
for (let x = 0; x <= 40; x += x < 2 ? 0.05 : 1) worstE = Math.max(worstE, Math.abs(erfcx(x) / erfcxRef(x) - 1));
ok(worstE < 0.0031, `erfcx within 0.31 % of quadrature (worst ${worstE})`);

// ∫ exp(−(r(s)−R)/H) ds to infinity by quadrature, in km.
function columnRef(r, mu, H) {
    const smax = mu >= 0 ? 60 * H / Math.max(mu, 0.02) + 60 * H : 2 * r * Math.abs(mu) + 120 * Math.sqrt(2 * r * H);
    const N = 200000, ds = smax / N; let s = 0;
    for (let i = 0; i < N; i++) {
        const t = (i + 0.5) * ds;
        const rr = Math.sqrt(r * r + t * t + 2 * r * mu * t);
        s += Math.exp(-(rr - R) / H) * ds;
    }
    return s;
}
let worstC = 0;
for (const H of [EARTH_SKY.HR, EARTH_SKY.HA]) for (const h of [0, 2.5, 12]) for (const mu of [1, 0.7, 0.3, 0.1, 0.03, 0, -0.01, -0.03]) {
    const r = R + h;
    if (mu < 0 && r * Math.sqrt(1 - mu * mu) < R + 0.05) continue;   // passes through the ground
    worstC = Math.max(worstC, Math.abs(columnToInfinity(r, mu, H) / columnRef(r, mu, H) - 1));
}
ok(worstC < 0.006, `Chapman column (above and below the horizon; below it is a difference of two) within 0.6 % of quadrature (worst ${worstC})`);
console.log(`MEASURE chapman_worst_pct ${(100 * worstC).toFixed(3)}`);

// ── 2. ONE MODEL: the vertical column is the surface model's ───────────────
const ground = [0, R, 0], zenith = [0, 1, 0];
const vertical = tauSegment(ground, [0, R + 400, 0]);
for (let c = 0; c < 3; c++) {
    const want = SURFACE_LIGHT.tauR[c] + SURFACE_LIGHT.tauA + SURFACE_LIGHT.tauO3[c];
    near(TAU_COLUMN[c], want, 1e-12, `TAU_COLUMN[${c}] is the surface model's τ_ext`);
    near(vertical[c] / want, 1, 0.004, `vertical column ch${c} integrates to the surface model's τ_ext`);
}
near(BETA_R[2] * EARTH_SKY.HR, SURFACE_LIGHT.tauR[2], 1e-12, 'β_R is derived from the surface model');
near(BETA_A * EARTH_SKY.HA, SURFACE_LIGHT.tauA, 1e-12, 'β_A is derived from the surface model');
const s0 = sunTransmittance(ground, zenith);
for (let c = 0; c < 3; c++) near(s0[c], 1, 0.004, `zenith Sun at the ground is the unit beam ch${c}`);
// Low Sun: the surface model's Kasten–Young beam vs the Chapman beam (different air-mass laws, both published).
for (const e of [30, 10, 5]) {
    const L = [0, Math.sin(e * D), Math.cos(e * D)];
    const a = sunTransmittance(ground, L), b = beamRel(Math.sin(e * D));
    // Kasten–Young is one air-mass law for all species; here each species has
    // its own Chapman air mass (aerosol 1.2 km, ozone a 25 km shell), so the
    // two part slowly toward the horizon (measured at 5°: 4 % red, 5 % blue).
    for (let c = 0; c < 3; c++) near(a[c] / b[c], 1, e >= 10 ? 0.012 : 0.06, `beam at ${e}° matches the surface model ch${c}`);
    if (e === 5) console.log(`MEASURE beam5deg_ratio ${a.map((x, c) => (x / b[c]).toFixed(3)).join(',')}`);
}
// Earth's shadow: a point 2.5 km up keeps a Sun 1° below ITS horizon but not 3°.
const up = [0, R + 2.5, 0];
const dip = Math.acos(R / (R + 2.5)) / D;   // 1.6°
ok(sunTransmittance(up, [0, Math.sin(-(dip - 0.6) * D), Math.cos((dip - 0.6) * D)])[0] > 0, 'Sun just above the elevated horizon is seen');
ok(sunTransmittance(up, [0, Math.sin(-(dip + 0.6) * D), Math.cos((dip + 0.6) * D)])[0] === 0, 'Sun below the elevated horizon is not');

// ── 3. segments, closed form vs quadrature (incl. a chord that dips) ───────
function segRef(p0, p1, H) {
    const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], L = len(d), N = 100000;
    let s = 0;
    for (let i = 0; i < N; i++) { const p = add(p0, d, (i + 0.5) / N); s += Math.exp(-(len(p) - R) / H); }
    return s * L / N;
}
const onSurf = (km, h, az = 0) => { const a = km / R; return [(R + h) * Math.sin(a) * Math.sin(az), (R + h) * Math.cos(a), (R + h) * Math.sin(a) * Math.cos(az)]; };
let worstS = 0;
for (const H of [EARTH_SKY.HR, EARTH_SKY.HA]) for (const [a, b] of [
    [[0, R + 2.5, 0], onSurf(5, 0)], [[0, R + 2.5, 0], onSurf(60, 0.3)], [[0, R + 0.3, 0], onSurf(20, 2)],
    [[0, R + 2, 0], onSurf(300, 2)],  // dips: 300 km chord sags ~1.8 km below both 2 km ends
    [[0, R + 8, 0], onSurf(1, 0)],
]) { const e = Math.abs(segmentColumn(a, b, H) / segRef(a, b, H) - 1); worstS = Math.max(worstS, e); if (e > 0.004) console.log(`  segment H ${H} ${len(a).toFixed(1)}→${len(b).toFixed(1)} err ${(100 * e).toFixed(2)} %`); }
// The dipping chord is a sum of three Chapman terms, so its error stacks.
ok(worstS < 0.008, `segment columns within 0.8 % of quadrature, dipping chord included (worst ${worstS})`);
console.log(`MEASURE segment_worst_pct ${(100 * worstS).toFixed(3)}`);

// ── 4. the march converges ─────────────────────────────────────────────────
const cam = [0, R + 2.5, 0];
const sun = (e, az) => [Math.cos(e * D) * Math.sin(az * D), Math.sin(e * D), Math.cos(e * D) * Math.cos(az * D)];
let worstM = 0;
for (const [se, saz] of [[60, 0], [20, 30], [5, 0], [0.5, 180]]) for (const [ve, vaz] of [[90, 0], [30, 90], [5, 0], [1, 180], [-1, 0]]) {
    const L = sun(se, saz), d = sun(ve, vaz);
    const a = skyRadiance(cam, d, L), b = skyRadiance(cam, d, L, 3000);
    for (let c = 0; c < 3; c++) if (b.S[c] > 2e-3) worstM = Math.max(worstM, Math.abs(a.S[c] / b.S[c] - 1));
}
ok(worstM < 0.05, `24-step sky within 5 % of a 3000-step march (worst ${worstM})`);
console.log(`MEASURE sky_march_worst_pct ${(100 * worstM).toFixed(2)}`);
let worstG = 0;
for (const km of [2, 8, 30, 90]) {
    const L = sun(25, 200), P = onSurf(km, 0.5, 0.3);
    const a = groundHaze(cam, P, L), b = groundHaze(cam, P, L, 2000);
    for (let c = 0; c < 3; c++) if (b.S[c] > 1e-3) worstG = Math.max(worstG, Math.abs(a.S[c] / b.S[c] - 1));
}
ok(worstG < 0.06, `8-step ground haze within 6 % of a 2000-step march (worst ${worstG})`);

// ── 5. the rules the page relies on ────────────────────────────────────────
const Lmid = sun(35, 200);
const nadir = groundHaze(cam, [0, R, 0], Lmid);
for (let c = 0; c < 3; c++) {
    ok(nadir.T[c] === 1 && nadir.S[c] === 0, `straight down the imagery is untouched ch${c}`);
}
// Haze grows monotonically with distance.
let prev = 0;
for (const km of [1, 5, 20, 60, 150]) {
    const g = groundHaze(cam, onSurf(km, 0), Lmid);
    ok(g.S[2] > prev && g.T[2] < 1, `blue haze grows with distance (${km} km)`);
    prev = g.S[2];
}
// A distant ridge fades into exactly the sky at its horizon (the seam rule):
// the haze over ground 400 km out (opaque) equals the sky marched along the same ray.
{
    const P = onSurf(400, 0, 0);
    const g = groundHaze(cam, P, Lmid);
    const d0 = [P[0] - cam[0], P[1] - cam[1], P[2] - cam[2]], dd = len(d0), d = d0.map((x) => x / dd);
    const s = marchSegment(cam, d, dd, Lmid, EARTH_SKY.groundSteps);
    for (let c = 0; c < 3; c++) {
        ok(g.T[c] < 1e-3, `400 km of air is opaque ch${c}`);
        near(g.S[c] / s.S[c], 1, 0.01, `far haze is the sky along the same ray ch${c}`);
    }
}
// NEGATIVE CONTROL: the orbit rule at a ridge 5 km away seen from 500 m above it (the
// view cosine at the ground is grazing) hazes it like a limb path.
{
    const P = onSurf(5, 2.0), L = sun(5, 0);   // a 2 km plateau, the camera 500 m above it
    const d0 = [cam[0] - P[0], cam[1] - P[1], cam[2] - P[2]], muV = (P[0] * d0[0] + P[1] * d0[1] + P[2] * d0[2]) / (len(P) * len(d0));
    const orbitT = beamRel(muV), inside = groundHaze(cam, P, L);
    console.log(`MEASURE ridge5km_orbitT_blue ${orbitT[2].toFixed(3)} insideT_blue ${inside.T[2].toFixed(3)} airmass ${airMass(muV).toFixed(1)}`);
    ok(orbitT[2] < 0.25 && inside.T[2] > 0.8, 'the orbit rule buries a 5 km ridge; the inside rule keeps it');
}
// From above the atmosphere the inside rule tends to the orbit rule (the blend band joins two answers that agree).
{
    const hi = [0, R + 101, 0];
    for (const km of [300, 600, 800]) {   // view cosine ≥ 0.06 at the ground; nearer the limb the two laws part (the 60–100 km blend joins them)
        const P = onSurf(km, 0), L = sun(40, 0);
        const d0 = [hi[0] - P[0], hi[1] - P[1], hi[2] - P[2]], muV = (P[0] * d0[0] + P[1] * d0[1] + P[2] * d0[2]) / (len(P) * len(d0));
        const g = groundHaze(hi, P, L), orbitT = beamRel(muV);
        // Agree to the two air-mass laws' difference (Kasten–Young vs per-species Chapman).
        near(g.T[1] / orbitT[1], 1, 0.05, `above the atmosphere the view transmittance is the orbit rule's (${km} km)`);
        console.log(`MEASURE orbit_join_${km}km_ratio ${(g.T[1] / orbitT[1]).toFixed(3)} muV ${muV.toFixed(3)}`);
    }
}
near(insideWeight(30), 1, 0, 'whole below 60 km');
near(insideWeight(100), 0, 0, 'none at 100 km');

// ── 5b. from space, through the air along the limb and out again ─────────────
{
    const c = [0, 0, 3 * EARTH_SKY.R], L = [-1, 0, 0];
    const ray = (h) => { const s = (EARTH_SKY.R + h) / c[2]; return [-s, 0, -Math.sqrt(1 - s * s)]; };   // passes h km above the ground
    let worst = 0;
    for (const h of [2, 5, 10, 20, 40, 70]) {
        const got = skyRadiance(c, ray(h), L, EARTH_SKY.skySteps).S, fine = skyRadiance(c, ray(h), L, 4000).S;
        for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(got[k] / fine[k] - 1));
    }
    ok(worst < 0.10, `limb radiance within 10 % of a 4000-step march (${(100 * worst).toFixed(1)} %)`);
    // CONTROL: the grids that crowd one END of the ray. Which end was "lower" was
    // decided by rounding, so one pixel got the first and its neighbour the second.
    const d = ray(5), rTop = EARTH_SKY.R + EARTH_SKY.top, tIn = raySphere(c, d, rTop);
    const p = c.map((v, k) => v + d[k] * tIn), b = c[2] * d[2], t = -b + Math.sqrt(b * b - c[2] * c[2] + rTop * rTop) - tIn;
    const near = marchSegment(p.map((v) => v * (1 - 1e-9)), d, t, L, EARTH_SKY.skySteps).S;
    const far = marchSegment(p.map((v) => v * (1 + 1e-9)), d, t, L, EARTH_SKY.skySteps).S;
    const jump = Math.max(...near.map((v, k) => Math.abs(v / far[k] - 1)));
    ok(jump > 0.025, `control: 1e-9 of rounding moved the old grid by ${(100 * jump).toFixed(0)} %`);

    // NO LINE IN THE BLUE BAND: seen through a software renderer's 12 samples, neighbouring
    // heights must agree. The ozone layer has no hard face for a sample to fall on either side of.
    const wiggle = (dens) => {
        const g = (h) => {                                   // green, with ozone of the given profile put in by hand
            const q = ray(h), a = raySphere(c, q, rTop), e = c[2] * q[2], end = -e + Math.sqrt(e * e - c[2] * c[2] + rTop * rTop) - a, n12 = 12;
            let tau = 0, S = 0, t0 = 0;
            for (let k = 0; k < n12; k++) {
                const m = 2 * (k + 1) / n12 - 1, t1 = 0.5 * end * (1 + m * Math.abs(m)), tm = 0.5 * (t0 + t1), dt = t1 - t0;
                const x = c.map((v, i) => v + q[i] * (a + tm)), hh = len(x) - EARTH_SKY.R, bR = BETA_R[1] * Math.exp(-hh / EARTH_SKY.HR), ext = bR + SURFACE_LIGHT.tauO3[1] * dens(hh);
                S += bR * Math.exp(-(tau + 0.5 * ext * dt)) * dt; tau += ext * dt; t0 = t1;
            }
            return S;
        };
        let w = 0;
        for (let h = 8; h < 45; h += 0.5) w = Math.max(w, Math.abs(g(h + 0.5) - 2 * g(h) + g(h - 0.5)) / g(h));
        return w;
    };
    const smooth = wiggle(ozoneDensity), slab = wiggle((h) => (h > 15 && h < 40 ? 1 / 25 : 0));
    console.log(`MEASURE limb_kink_pct now ${(100 * smooth).toFixed(2)} slab ${(100 * slab).toFixed(2)}`);
    ok(slab > 4 * smooth, `the limb has no kink where the ozone starts (${smooth} against the old slab's ${slab})`);
    let column = 0; for (let h = 0.05; h < 60; h += 0.1) column += 0.1 * ozoneDensity(h);
    ok(Math.abs(column - 1) < 1e-3, 'the layer holds the whole ozone column');
    ok(Math.abs(ozoneFraction(27) - 0.5) < 1e-9, 'half of it above its peak');
    ok(/tIn > 0\.0 && tG <= 0\.0/.test(EARTH_SKY_GLSL), 'the GLSL takes the same grid');
}

// ── 5c. a ray brought to the top of the air still has all of the air ahead of it, in 32-bit numbers ──
{
    const f = Math.fround, fdot = (a, b) => f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2])), R = EARTH_SKY.R, top = f(R + EARTH_SKY.top);
    // the two rules as a graphics card would work them out
    const next = (p, d) => { const b = fdot(p, d), c = f(fdot(p, p) - f(top * top)), q = f(f(b * b) - c); if (q < 0) return -1; const s = f(Math.sqrt(q)); if (c < 0) return f(-b + s); const t = f(-b - s); return t >= 0 ? t : -1; };
    const far = (p, d) => { const b = fdot(p, d), q = f(f(b * b) - f(fdot(p, p) - f(top * top))); return q < 0 ? -1 : f(-b + f(Math.sqrt(q))); };
    let n = 0, lost = 0, lostNow = 0, worst = 0;
    for (let k = 0; k < 4000; k++) {
        const el = -(6 + 4 * k / 4000) * Math.PI / 180, az = k * 0.7, cam = [0, 0, f(R + 150)], d = [f(Math.cos(el) * Math.cos(az)), f(Math.cos(el) * Math.sin(az)), f(Math.sin(el))];      // from 150 km up, at the horizon
        const tIn = raySphere(cam, d, top); if (tIn < 0) continue;
        const start = cam.map((c, i) => f(c + f(d[i] * f(tIn)))), want = raySphereFar(cam, d, R + EARTH_SKY.top) - tIn; if (want < 50) continue;
        n++; if (next(start, d) < 0.5 * want) lost++; const got = far(start, d); if (got < 0.5 * want) lostNow++; worst = Math.max(worst, Math.abs(got - want) / want);
    }
    ok(n > 2000 && lostNow === 0 && worst < 0.01, `from above the air every ray crosses all of it (${n} rays, worst ${(100 * worst).toFixed(2)} % short)`);
    ok(lost > 0.2 * n, `negative control: asking for the next crossing lost the sky in ${Math.round(100 * lost / n)} % of them (dotted lines along the horizon)`);
}

// ── 6. the GLSL is a transliteration of the JS (constants + every function) ──
const src = EARTH_SKY_GLSL;
for (const fn of ['esErfcx', 'esChapmanUp', 'esColumnInf', 'esSegColumn', 'esTauSegment', 'esSunTrans', 'esMarch', 'esRaySphereFar', 'esSky', 'esGroundHaze'])
    ok(new RegExp(`\\b${fn}\\(`).test(src), `GLSL defines ${fn}`);
ok(!/`/.test(src), 'no backtick inside the GLSL');
ok(src.includes(`const float ES_HR     = ${EARTH_SKY.HR.toFixed(8)}`), 'GLSL scale height is the kernel\'s');
const skin = fs.readFileSync(new URL('../js/earth-skin.js', import.meta.url), 'utf8');
ok(/#ifdef EARTH_SKY_INSIDE[\s\S]*EARTH_SKY_GLSL/.test(skin), 'EARTH_FRAG interpolates the kernel GLSL (no second copy)');
ok(!/float esMarch\(/.test(skin), 'no retyped march in EARTH_FRAG');
const pass = fs.readFileSync(new URL('../js/earth-sky-pass.js', import.meta.url), 'utf8');
ok(/esSky\(/.test(pass) && !/float esMarch\(/.test(pass), 'the sky pass draws the kernel\'s esSky');

console.log(`earth-sky: ${n} checks passed`);

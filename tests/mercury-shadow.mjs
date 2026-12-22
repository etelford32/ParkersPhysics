// tests/mercury-shadow.mjs — the cast-shadow kernel (js/mercury/shadow.js; plan M3).
// Closed forms on synthetic grids, an identity for the early exit, the GLSL transliterated back,
// and the real DEM: a basin's shadow lies inside its SUNWARD wall (marching away from the Sun is
// the negative control).
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as SH from '../js/mercury/shadow.js';
import * as S from '../js/mercury/surface.js';
import * as TH from '../js/mercury/thermal.js';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.error('FAIL', msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);
const DEG = Math.PI / 180, R = SH.R_M;

const grid = (nx, ny, f = () => 0) => {
    const z = new Int16Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        z[j * nx + i] = f(90 - (j + 0.5) * 180 / ny, -180 + (i + 0.5) * 360 / nx);
    }
    return { nx, ny, z };
};

// ── 1. A smooth sphere has the tangent plane for its horizon: exactly 0 ──────
{
    const g = grid(720, 360);
    for (const [la, lo, az] of [[0.25, 10, 90], [45, -30, 0], [-60, 120, 213], [80, 5, 270]]) {
        ok(SH.horizonToward(g, la, lo, az) === 0, `smooth sphere horizon = 0 at ${la},${lo} az ${az}`);
    }
    // Every sample after the first lies BELOW the horizontal by θ/2 (the inscribed angle): the
    // march with the slope term removed (a floor above it) reports the first sample, −Δθ/2.
    const dT = SH.marchStep(g);
    const el1 = Math.atan2(R * Math.cos(dT) - R, R * Math.sin(dT));
    near(el1, -dT / 2, 1e-12, 'inscribed angle: the first sample of a smooth sphere is −Δθ/2');
}

// ── 2. A wall: its horizon and its shadow on the sphere, against closed form ──
// A north–south wall Hc high on the equator. Flat-ground geometry is the negative control: it
// would see a wall 128 km away standing 1.3° high, where the sphere's curvature hides it.
{
    const nx = 5760, ny = 2880, dλ = 360 / nx;                // 0.0625° cells, 2.7 km
    const Hc = 3000, wallLo = 20, wallHi = 21;
    const g = grid(nx, ny, (la, lo) => (Math.abs(la) < 6 && lo > wallLo && lo < wallHi ? Hc : 0));
    const el = (th) => Math.atan2((R + Hc) * Math.cos(th) - R, (R + Hc) * Math.sin(th));
    const la0 = 90 - (ny / 2 - 0.5) * 180 / ny;              // the node row just north of the equator
    const nodeLon = (lo) => -180 + (Math.round((lo + 180) / dλ - 0.5) + 0.5) * dλ;
    {
        const lo = nodeLon(wallLo - 1);
        const H = SH.horizonToward(g, la0, lo, 90);
        const firstFull = (wallLo + dλ / 2 - lo) * DEG, ramp = firstFull - dλ * DEG;
        ok(H <= el(ramp) + 1e-9 && H >= el(firstFull) - 1e-9, `wall 1° away: horizon between the closed forms at the ramp and the plateau (${(H / DEG).toFixed(4)}° in [${(el(firstFull) / DEG).toFixed(4)}, ${(el(ramp) / DEG).toFixed(4)}])`);
    }
    {
        const lo = nodeLon(wallLo - 3), th = (wallLo - lo) * DEG;
        const H = SH.horizonToward(g, la0, lo, 90), flat = Math.atan(Hc / (R * th));
        ok(H === 0 && el(th) < 0, `wall 3° (128 km) away is below the horizon on the sphere (${(el(th) / DEG).toFixed(2)}°): horizon 0`);
        ok(flat > 1 * DEG, `control: flat ground would see it ${(flat / DEG).toFixed(2)}° high`);
    }
    // Shadow west of the wall with the Sun e0 high at the wall: a node θ west sees the wall top at
    // el(θ) and the Sun at e0 − θ. (Below e0 ≈ 4.9° a 3 km wall's shadow reaches the terminator.)
    const a = 0.0127;
    for (const e0Deg of [6, 10, 20]) {
        const lonSS = wallLo + 90 - e0Deg;
        let lo = 1e-7, hi = Math.sqrt(2 * Hc / R);
        for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (el(m) > e0Deg * DEG - m) lo = m; else hi = m; }
        const Lsphere = lo / DEG;
        let edge = null;
        for (let x = nodeLon(wallLo - dλ); x > wallLo - 3; x -= dλ) {
            const sun = SH.sunAt(la0, x, lonSS);
            if (SH.terrainShadow(sun.e, SH.horizonToward(g, la0, x, sun.az / DEG), a) >= 0.5) { edge = x; break; }
        }
        near(wallLo + dλ / 2 - edge, Lsphere, 1.5 * dλ, `shadow length at a ${e0Deg}° Sun, degrees of arc (${(Lsphere * 42.57).toFixed(1)} km)`);
    }
}

// ── 3. terrainShadow, and its GLSL twin run as JS ───────────────────────────
{
    const a = 0.012;
    ok(SH.terrainShadow(0.5, -0.2, a) === 1 && SH.terrainShadow(0.003, 0, a) === 1, 'a horizon at or below the sphere\'s shades nothing');
    ok(SH.terrainShadow(0.01, 0.03, a) === 0, 'a horizon above the whole disc: full shadow');
    near(SH.terrainShadow(0.3, 0.3, a), 0.5, 1e-12, 'the disc centre on the crest: half the disc');
    const body = SH.SHADOW_GLSL
        .replace(/float (\w+)\(float (\w+), float (\w+)\) \{/g, 'function $1($2, $3) {')
        .replace(/float (\w+)\(float (\w+), float (\w+), float (\w+)\) \{/g, 'function $1($2, $3, $4) {')
        .replace(/float (\w+) =/g, 'let $1 =')
        .replace(/\bacos\(/g, 'Math.acos(').replace(/\bsqrt\(/g, 'Math.sqrt(').replace(/\bmax\(/g, 'Math.max(');
    const glsl = new Function(`const clamp = (x, a, b) => Math.min(b, Math.max(a, x)); ${body}; return terrainShadow;`)();
    let worst = 0;
    for (let e = -0.03; e <= 0.05; e += 0.0013) for (let H = -0.02; H <= 0.05; H += 0.0017) for (const aa of [0.0105, 0.0151]) {
        worst = Math.max(worst, Math.abs(glsl(e, H, aa) - SH.terrainShadow(e, H, aa)));
    }
    ok(worst < 1e-7, `GLSL terrainShadow matches the kernel (worst ${worst})`);
}

// ── 4. Staleness ───────────────────────────────────────────────────────────
ok(SH.shadowGridStale(null, 3), 'no grid yet → stale');
ok(!SH.shadowGridStale(10, 10.2) && SH.shadowGridStale(10, 10.3), 'stale past half the margin');
ok(!SH.shadowGridStale(359.9, 0.1), 'the margin wraps through 0°');

// ── The real DEM ───────────────────────────────────────────────────────────
const DIR = new URL('../data/mercury/', import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL('surface.json', DIR)));
const g = S.decodeDem(meta.dem, zlib.gunzipSync(fs.readFileSync(new URL(meta.dem.file, DIR))));

// ── 5. The early exits skip only what cannot matter ─────────────────────────
{
    const lonSS = 123.4, lim = (SH.FLOOR.aMaxDeg + SH.FLOOR.marginDeg) * DEG;
    const fast = SH.shadowHorizonGrid(g, lonSS).H, slow = SH.shadowHorizonGrid(g, lonSS, { useNear: false }).H;
    let diff = 0, n = 0, floorBreaches = 0, checked = 0;
    for (let k = 0; k < fast.length; k++) { if (fast[k] !== slow[k]) diff++; n++; }
    ok(diff === 0, `the local bound changes no node (${diff} of ${n} differ)`);
    // Where the grid stores the floor, the FULL horizon (no floor at all) is not above it.
    const rng = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    for (let t = 0; t < 4000; t++) {
        const j = Math.floor(rng() * g.ny), i = Math.floor(rng() * g.nx), k = j * g.nx + i;
        const la = 90 - (j + 0.5) * 180 / g.ny, lo = -180 + (i + 0.5) * 360 / g.nx;
        const { e, az } = SH.sunAt(la, lo, lonSS);
        if (e < -lim || Math.cos(e) < 1e-6) continue;
        checked++;
        const full = SH.horizonToward(g, la, lo, az / DEG);
        if (Math.abs(fast[k] - (e - lim)) < 1e-6 ? full > fast[k] + 1e-6 : Math.abs(full - fast[k]) > 1e-6) floorBreaches++;
    }
    ok(checked > 1500 && floorBreaches === 0, `grid = the full march or a floor the full march stays under (${floorBreaches} breaches in ${checked})`);
}

// ── 6. A real basin is shadowed on its sunward side ────────────────────────
// Rachmaninoff (centre from memory, 27.6° N 57.6° E, ~145 km radius) at a low morning Sun: the
// east wall's shadow falls on the floor just inside it. Marching AWAY from the Sun is the control.
{
    const c = { la: 27.6, lo: 57.6, r: 145 };
    const a = 0.0127;
    for (const eDeg of [3, 5]) {
        // Sun east of the basin: on Mercury's 27.6° parallel, e = asin(cos φ cos Δλ)
        const dλ = Math.acos(Math.sin(eDeg * DEG) / Math.cos(c.la * DEG)) / DEG;
        const lonSS = c.lo + dλ;
        const { H } = SH.shadowHorizonGrid(g, lonSS);
        let eastSh = 0, westSh = 0, eastRev = 0, westRev = 0, nE = 0, nW = 0;
        for (let la = c.la - 2.2; la <= c.la + 2.2; la += 0.125) for (let lo = c.lo - 2.6; lo <= c.lo + 2.6; lo += 0.125) {
            const x = (lo - c.lo) * Math.cos(c.la * DEG) * 42.57, y = (la - c.la) * 42.57;   // km (42.57 km/deg)
            if (Math.hypot(x, y) > 0.7 * c.r) continue;
            const j = Math.round((90 - la) * g.ny / 180 - 0.5), i = Math.round((lo + 180) * g.nx / 360 - 0.5);
            const lat = 90 - (j + 0.5) * 180 / g.ny, lon = -180 + (i + 0.5) * 360 / g.nx;
            const sun = SH.sunAt(lat, lon, lonSS);
            const sh = SH.terrainShadow(sun.e, H[j * g.nx + i], a) < 0.5;
            const rev = SH.terrainShadow(sun.e, SH.horizonToward(g, lat, lon, sun.az / DEG + 180), a) < 0.5;
            if (x > 0) { nE++; eastSh += sh; eastRev += rev; } else { nW++; westSh += sh; westRev += rev; }
        }
        ok(eastSh / nE > 0.02 && eastSh / nE > 2 * (westSh / nW), `Sun ${eDeg}° in the east: shadow on the EAST floor (${eastSh}/${nE} east vs ${westSh}/${nW} west)`);
        ok(westRev / nW > eastRev / nE, `control, marching away from the Sun puts it on the west (${westRev}/${nW} vs ${eastRev}/${nE})`);
    }
}

// ── 7. A solar day at one place ─────────────────────────────────────────────
{
    const smooth = grid(720, 360);
    const d = SH.siteSunDay(smooth, 0.25, 90.125);
    const rises = TH.sunrisesAt(90.125).filter(e => e.kind === 'rise').length;
    ok(d.events.level.filter(e => e.kind === 'rise').length === rises, `smooth sphere at 90° E: ${rises} sunrises, as thermal.sunrisesAt`);
    ok(d.litDays.terrain === d.litDays.level, 'a smooth sphere takes no sunlight away');
    near(d.litDays.level, d.dayDays / 2, 0.6, 'the equator is lit half the solar day');
    // A ridge east of the site delays sunrise; at the terrain sunrise the Sun stands on the ridge line.
    const ridge = grid(720, 360, (la, lo) => (Math.abs(la) < 10 && lo > 0.4 && lo < 1.6 ? 2500 : 0));
    const r = SH.siteSunDay(ridge, 0.25, 0.125);
    const rise = (ev) => ev.find(e => e.kind === 'rise').days;
    ok(rise(r.events.terrain) > rise(r.events.level) + 0.5, `the ridge delays sunrise (${rise(r.events.level).toFixed(2)} → ${rise(r.events.terrain).toFixed(2)} d)`);
    const s = Math.floor(rise(r.events.terrain) / r.dayDays * r.steps);
    ok(r.eDeg[s] <= r.hDeg[s] + 1e-9 && r.eDeg[s + 1] > r.hDeg[s + 1] - 1e-9, 'terrain sunrise is where the Sun crosses the ridge line');
    ok(r.litDays.terrain < r.litDays.level && r.meanFlux.terrain < r.meanFlux.level, 'and costs sunlight');
    // The moment in use: both halves of the solar day come back.
    const t = TH.sunTable(400);
    for (const s2 of [17, 190, 211, 377]) near(SH.solarDayNow(t[s2].M, t[s2].lonSS), s2 / 400 * TH.SOLAR_DAY_DAYS, 1e-6, `solarDayNow at sample ${s2}`);
}

// ── 8. The close-up window (plan M2): finer heights cast their own shadows ─────────────────
{
    const flat = grid(720, 360);
    const W = 128, P = 64;
    // Row W/2 is centred ON the equator, so a march west along it lands on pixel centres.
    const N0 = (W / 2 + 0.5) / P;
    const mk = (f) => ({ west: 10, east: 12, north: N0, south: N0 - 2, ppd: P, w: W, h: W,
        z: Float32Array.from({ length: W * W }, (_, k) => f(k % W, Math.floor(k / W))) });
    // (a) A smooth window on a smooth sphere: the horizon is the sphere's own, exactly 0 (or the floor above it).
    const smooth = SH.windowHorizonGrid(mk(() => 0), flat, 11 - 70);
    let worst = 0;
    for (let b = 0; b < W; b += 9) for (let a = 0; a < W; a += 9) {
        const sun = SH.sunAt(N0 - (b + 0.5) / P, 10 + (a + 0.5) / P, 11 - 70);
        const floor = sun.e - (SH.FLOOR.aMaxDeg + SH.FLOOR.marginDeg) * DEG;
        worst = Math.max(worst, Math.abs(smooth.H[b * W + a] - Math.max(floor, 0)));
    }
    ok(worst < 1e-7, `smooth window: horizon = the sphere's, to float32 (worst ${worst})`);
    // (b) A ridge ONE window pixel wide (665 m) and 800 m high, north–south, the Sun low in the west on
    // the equator: every sample of the march lands on a pixel centre, so the horizon east of the
    // ridge is the crest's exact elevation angle.
    const ir = 40, Hw = 800;
    const win = mk((i) => (i === ir ? Hw : 0));
    const lonSS = 11 - 87;                          // the Sun 3° up at 11° E, in the west
    const r = SH.windowHorizonGrid(win, flat, lonSS);
    const jEq = W / 2;                              // the row whose centre is nearest the equator
    let worstRidge = 0, shadowed = 0;
    for (let d = 1; d <= 30; d++) {
        const a = ir + d, lat = N0 - (jEq + 0.5) / P, lon = 10 + (a + 0.5) / P;
        const th = d * DEG / P;                         // west along the equator: d window pixels of arc
        // (the first sample also counts the bilinear ground's slope toward it — M3's rule — which
        // for a crest one pixel away is a little steeper than the curved sightline)
        const exact = Math.atan2((R + Hw) * Math.cos(th) - R, (R + Hw) * Math.sin(th));
        const want = d === 1 ? Math.max(exact, Math.atan2(Hw, R * th)) : exact;
        const got = r.H[jEq * W + a];
        if (d <= 10) worstRidge = Math.max(worstRidge, Math.abs(got - want));
        const sun = SH.sunAt(lat, lon, lonSS);
        if (SH.terrainShadow(sun.e, got, 0.012) < 0.5) shadowed++;
    }
    ok(Math.abs(N0 - (jEq + 0.5) / P) < 1e-12 && worstRidge < 1e-6, `a one-pixel ridge's horizon is its crest's exact elevation (worst ${worstRidge.toExponential(2)} rad)`);
    // Its shadow at a 3° Sun reaches Hw / tan 3° ≈ 15 km (~23 window pixels), less the curvature.
    ok(shadowed >= 18 && shadowed <= 25, `the ridge shades ${shadowed} pixels east of it (closed form ≈ 23)`);
    // Negative control: the 5.3 km map cannot see a 665 m ridge.
    ok(SH.horizonToward(flat, 0, 10 + (ir + 5.5) / P, 270) === 0, 'control: the global map sees no ridge there');
    // horizonTowardWindow is the same march for one point.
    const one = SH.horizonTowardWindow(win, flat, 0, 10 + (ir + 5.5) / P, SH.sunAt(0, 10 + (ir + 5.5) / P, lonSS).az / DEG);
    ok(Math.abs(one - r.H[jEq * W + ir + 5]) < 1e-7, `horizonTowardWindow = the grid at that node, to float32 (${Math.abs(one - r.H[jEq * W + ir + 5])})`);
}

console.log(`mercury-shadow: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

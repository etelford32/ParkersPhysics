/**
 * tests/cloud-shadow.mjs — where a cloud's shadow falls (js/cloud-shadow.js, plan 4.3)
 *
 *   1. The ray to altitude h: |n·R + sun·s(h)| = R + h EXACTLY (the
 *      cancellation-free form), equal to the textbook form, ds/dh its derivative.
 *   2. The crossing point lies toward the Sun's azimuth and at the exact
 *      spherical-triangle angle; for a thin layer R·θ → h·cot(e).
 *   3. NEGATIVE CONTROL: the legacy shade's sample point (a fixed 7.5 km
 *      deck, sin e clamped at 0.20) — the shadow of a 1.8 km deck lands 4×
 *      too far at noon and stops moving below 11.5°, where the true one
 *      keeps growing as cot(e).
 *   4. The GLSL twin transliterated back to JS agrees with the JS.
 *   5. The window: the horizon is inside it at full weight from every camera
 *      height and latitude; past GLOBAL_DEG it is the globe; a small drift
 *      does not move it.
 *   6. One field: the map's pass and the march both interpolate
 *      CLOUD_FIELD_GLSL; the march's densityAt only converts to densityGeo;
 *      EARTH_FRAG's feather is the kernel's constant.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../js/cloud-shadow.js';
import { R_EARTH_KM, VOLUME_TOP_KM, VOLUME_BASE_KM } from '../js/atmo-scale.js';

let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };
const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const r = Math.hypot(...a); return a.map((v) => v / r); };
const angle = (a, b) => Math.atan2(Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]), dot(a, b));
// The Sun at elevation e and azimuth az (from north, clockwise) over ground point n.
function sunAt(n, eDeg, azDeg) {
    const east = norm([n[2], 0, -n[0]]);
    const north = [n[1] * east[2] - n[2] * east[1], n[2] * east[0] - n[0] * east[2], n[0] * east[1] - n[1] * east[0]];
    const e = eDeg * DEG, a = azDeg * DEG;
    return norm([0, 1, 2].map((i) => n[i] * Math.sin(e) + Math.cos(e) * (north[i] * Math.cos(a) + east[i] * Math.sin(a))));
}
// Tangent (unit) from n toward m.
const tangentTo = (n, m) => norm(m.map((v, i) => v - n[i] * dot(n, m)));

// ── 1. The ray ───────────────────────────────────────────────────────────────
let worstR = 0;
for (let i = 0; i < 2000; i++) {
    const mu = 0.01 + 0.99 * ((i * 0.618034) % 1), h = 0.01 + 20 * ((i * 0.414214) % 1);
    const s = C.pathToAltitudeKm(mu, h);
    const z = Math.sqrt(1 - mu * mu);
    const r = Math.hypot(R_EARTH_KM + s * mu, s * z);
    worstR = Math.max(worstR, Math.abs(r - (R_EARTH_KM + h)) / (R_EARTH_KM + h));
    const textbook = -R_EARTH_KM * mu + Math.sqrt(R_EARTH_KM ** 2 * mu * mu + 2 * R_EARTH_KM * h + h * h);
    assert.ok(Math.abs(s - textbook) < 1e-9 * Math.max(1, s), 'cancellation-free form = textbook form');
    const dh = 1e-4;
    const fd = (C.pathToAltitudeKm(mu, h + dh) - C.pathToAltitudeKm(mu, h - dh)) / (2 * dh);
    assert.ok(Math.abs(fd - C.pathPerAltitude(mu, h)) < 1e-6 * fd, 'ds/dh is the derivative');
}
ok(worstR < 1e-14, `|n R + sun s| = R + h (worst ${worstR.toExponential(1)})`);
ok(Math.abs(C.pathToAltitudeKm(1, 3) - 3) < 1e-12 && Math.abs(C.pathPerAltitude(1, 3) - 1) < 1e-12, 'overhead Sun: s = h, ds/dh = 1');

// ── 2. Where the crossing lands ──────────────────────────────────────────────
for (const [lat, lon] of [[39.7, -105], [-33.9, 18.4], [64, 150], [0.3, 179.9]]) {
    const n = C.latLonToNormal(lat, lon);
    for (const e of [3, 10, 30, 60]) for (const az of [0, 90, 213, 300]) {
        const sun = sunAt(n, e, az);
        for (const h of [0.5, 2, 9]) {
            const p = C.sunRayPoint(n, sun, h);
            const t1 = tangentTo(n, p.n), t2 = tangentTo(n, sun);
            assert.ok(dot(t1, t2) > 1 - 1e-12, 'the shadow lies on the Sun azimuth');
            const th = angle(n, p.n), zen = Math.acos(dot(n, sun));
            assert.ok(Math.abs((R_EARTH_KM + h) * Math.sin(th) - p.s * Math.sin(zen)) < 1e-9, 'exact triangle');
        }
        const p = C.sunRayPoint(n, sun, 0.001);
        const flat = 0.001 / Math.tan(e * DEG);
        assert.ok(Math.abs(R_EARTH_KM * angle(n, p.n) / flat - 1) < 2e-4, 'thin layer: R·θ → h·cot(e)');
    }
}
checks++;
ok(C.sunRayPoint(C.latLonToNormal(10, 10), sunAt(C.latLonToNormal(10, 10), -5, 90), 2) === null, 'Sun down: no ray');
// A deck at 1.8 km with the Sun at 10°: ~10 km toward the Sun (the plan's figure).
{
    const n = C.latLonToNormal(40, -100), sun = sunAt(n, 10, 270);
    const d = R_EARTH_KM * angle(n, C.sunRayPoint(n, sun, 1.8).n);
    ok(d > 9.9 && d < 10.4, `1.8 km at 10°: ${d.toFixed(2)} km`);
}

// ── 3. Negative control: the legacy fixed-height offset ─────────────────────
{
    const n = C.latLonToNormal(40, -100);
    const off = (e, h) => R_EARTH_KM * angle(n, C.sunRayPoint(n, sunAt(n, e, 270), h).n);
    const leg = (e) => R_EARTH_KM * angle(n, C.legacySamplePoint(n, sunAt(n, e, 270)));
    ok(leg(60) / off(60, 1.8) > 3.5, `noon-ish: legacy puts a 1.8 km deck's shadow ${(leg(60) / off(60, 1.8)).toFixed(1)}× too far`);
    ok(Math.abs(leg(5) - leg(11.5)) / leg(5) < 0.02, `legacy offset stops growing below 11.5° (${leg(5).toFixed(1)} vs ${leg(11.5).toFixed(1)} km)`);
    ok(off(5, 1.8) / off(11.5, 1.8) > 2.2, `the true one keeps growing as cot e (${(off(5, 1.8) / off(11.5, 1.8)).toFixed(2)}×)`);
}

// ── 4. The GLSL twin ─────────────────────────────────────────────────────────
{
    const js = C.CS_RAY_GLSL
        .replace(/const float (\w+) = ([\d.]+);/g, 'const $1 = $2;')
        .replace(/\bfloat\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, name, args) => `function ${name}(${args.replace(/\bfloat\s+/g, '')}) {`)
        .replace(/\bfloat\s+/g, 'let ')
        .replace(/\bsqrt\(/g, 'Math.sqrt(');
    const G = new Function(`${js}; return { csPathToAlt, csPathPerAlt };`)();
    for (let i = 0; i < 500; i++) {
        const mu = 0.02 + 0.98 * ((i * 0.618034) % 1), h = VOLUME_BASE_KM + (VOLUME_TOP_KM - VOLUME_BASE_KM) * ((i * 0.414214) % 1);
        assert.equal(G.csPathToAlt(mu, h), C.pathToAltitudeKm(mu, h));
        assert.equal(G.csPathPerAlt(mu, h), C.pathPerAltitude(mu, h));
    }
    ok(true, 'GLSL twin = JS (500 rays, bit for bit in float64)');
}

// ── 5. The window ────────────────────────────────────────────────────────────
for (const altKm of [0.3, 2, 25, 150, 600, 2000]) for (const lat of [0, 37, 61, -78]) {
    const lon = -105.3;
    const box = C.shadowBox({ lat, lon, altKm });
    const hor = Math.acos(R_EARTH_KM / (R_EARTH_KM + altKm)) / DEG;
    if (box.global) { ok(hor * C.CLOUD_SHADOW.margin >= C.CLOUD_SHADOW.globalDeg, 'global only past GLOBAL_DEG'); continue; }
    const n = C.latLonToNormal(lat, lon);
    let worst = 1;
    for (let az = 0; az < 360; az += 15) {
        // The ground point at the horizon distance along azimuth az.
        const t = sunAt(n, 0, az), a = hor * DEG;
        const q = norm(n.map((v, i) => v * Math.cos(a) + t[i] * Math.sin(a)));
        const ll = C.normalToLatLon(q);
        worst = Math.min(worst, C.boxWeight(box, ll.lat, ll.lon));
    }
    ok(worst === 1, `alt ${altKm} km lat ${lat}: the horizon is at full weight (worst ${worst.toFixed(3)})`);
    ok(C.boxWeight(box, lat, lon) === 1, 'the camera point is inside');
    // From a snapped centre, a drift under half a snap step leaves the window put.
    if (box.latMin > -90 && box.latMin + box.latSpan < 90) {
        const step = box.latSpan / C.CLOUD_SHADOW.snap, lat0 = Math.round(lat / step) * step;
        const b0 = C.shadowBox({ lat: lat0, lon, altKm });
        const moved = [-0.4, -0.2, 0.2, 0.4].filter((f) => C.shadowBox({ lat: lat0 + f * step, lon, altKm }).latMin !== b0.latMin);
        ok(moved.length === 0, 'a small drift does not move the window');
    }
}
ok(C.shadowBox({ lat: 10, lon: 10, altKm: 20000 }).global, 'from far out the window is the globe');

// ── 6. One field ────────────────────────────────────────────────────────────
{
    const VOL = readFileSync(new URL('../js/cloud-volume.js', import.meta.url), 'utf8');
    const MAP = readFileSync(new URL('../js/cloud-shadow-map.js', import.meta.url), 'utf8');
    const SKIN = readFileSync(new URL('../js/earth-skin.js', import.meta.url), 'utf8');
    ok(/export const VOLUME_FRAG[\s\S]{0,80}\$\{CLOUD_FIELD_GLSL\}/.test(VOL), 'the march interpolates CLOUD_FIELD_GLSL');
    ok(MAP.includes('${CLOUD_FIELD_GLSL}') && /densityGeo\(nObj, h, col, true\)/.test(MAP) && MAP.includes('sigmaPerKm()'),
        'the shadow pass reads the same field, densityGeo + sigmaPerKm');
    ok(!/float\s+(densityGeo|columnAt|fbm3)\s*\(/.test(MAP), 'the shadow pass defines no density of its own');
    ok(/return densityGeo\(rotateY\(pWorld \/ r, -u_earth_rot\), altKm, col, cheap\);/.test(VOL), 'densityAt only converts to densityGeo');
    ok(SKIN.includes('smoothstep(0.0, ${CLOUD_SHADOW.feather.toFixed(2)}') && SKIN.includes('if (u_cs_bounds.z >= 359.9) e.x = 1.0;') && SKIN.includes('u_cs_bounds.y <= -89.99 ? 1.0 : uvP.y'),
        "EARTH_FRAG's window feather is the kernel's (boxWeight)");
    ok(/#ifdef EARTH_TERRAIN_DEM\s*\n\s*return mix\(1\.0, Tm, w\);/.test(SKIN), 'the terrain patch compiles without the legacy shade (no extra samplers)');
}

console.log(`cloud-shadow: ${checks} checks passed`);

// tests/mercury-surface.mjs — MESSENGER's Mercury (MERCURY_MESSENGER_PLAN.md M0 + M1).
// The baked files are REAL (scripts/build-mercury-surface.py, md5-pinned sources) — never hand-edit.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import * as S from '../js/mercury/surface.js';

let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const DIR = new URL('../data/mercury/', import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL('surface.json', DIR)));
const gz = fs.readFileSync(new URL(meta.dem.file, DIR));
const g = S.decodeDem(meta.dem, zlib.gunzipSync(gz));

// ── 1. The files are the bake's ─────────────────────────────────────────────────────────
ok(crypto.createHash('sha256').update(gz).digest('hex') === meta.dem.file_sha256, 'DEM file sha256');
const raw = Buffer.from(new Int16Array(g.z).buffer);
ok(crypto.createHash('sha256').update(raw).digest('hex') === meta.dem.raw_sha256, 'decoded DEM = the bake\'s grid, cell for cell');
ok(crypto.createHash('sha256').update(fs.readFileSync(new URL(meta.albedo.file, DIR))).digest('hex') === meta.albedo.file_sha256, 'albedo file sha256');
ok(g.nx === 2880 && g.ny === 1440, 'grid 2880×1440');
ok(/^[0-9a-f]{32}$/.test(meta.sources.dem.md5) && /^[0-9a-f]{32}$/.test(meta.sources.albedo.md5), 'source md5s recorded');

// ── 2. M0: the frame — the same DEM read a second, independent way (bake-time) ─────────
const cog = meta.cog_check;
ok(cog.best_lag_cols === 0, `the cloud-optimised copy lines up at lag 0 (got ${cog.best_lag_cols})`);
ok(cog.r_at_lag0 > 0.999, `r ${cog.r_at_lag0} at lag 0`);
ok(cog.r_half_turn < 0.6, `negative control: half a turn off, r falls to ${cog.r_half_turn}`);
ok(Math.abs(cog.metres_per_cog_dn - 1) < 0.01, 'the two files agree in scale (1 m per COG DN)');

// ── 3. M0: named features where the gazetteer puts them (centres FROM MEMORY, verified: false) ─
const gc = (la1, lo1, la2, lo2) => {
    const r = Math.PI / 180, c = Math.sin(la1 * r) * Math.sin(la2 * r) + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.cos((lo2 - lo1) * r);
    return Math.acos(Math.min(1, Math.max(-1, c))) * S.R_SURFACE_KM;
};
let kMin = 0;
for (let k = 1; k < g.z.length; k++) if (g.z[k] < g.z[kMin]) kMin = k;
const minLat = 90 - (Math.floor(kMin / g.nx) + 0.5) * 180 / g.ny, minLon = -180 + (kMin % g.nx + 0.5) * 360 / g.nx;
const dRach = gc(minLat, minLon, 27.6, 57.6);
ok(dRach < 60, `the lowest point on Mercury is in Rachmaninoff (${dRach.toFixed(1)} km from its centre)`);
ok(gc(minLat, minLon + 180, 27.6, 57.6) > 5000, 'negative control: half a turn puts it on the far side');
ok(gc(-minLat, minLon, 27.6, 57.6) > 2000, 'negative control: rows upside down put it in the other hemisphere');
for (const b of meta.features.basins.filter(x => x.name !== 'Caloris'))
    ok(b.mean_inside_m < b.mean_ring_m - 400, `${b.name} is a basin: ${b.mean_inside_m} m inside vs ${b.mean_ring_m} m around`);
// Caloris's floor stands ABOVE its surroundings (later uplift) — recorded as measured, not tuned.
const cal = meta.features.basins.find(x => x.name === 'Caloris');
ok(cal.mean_inside_m > cal.mean_ring_m, `Caloris floor ${cal.mean_inside_m} m stands above its ring ${cal.mean_ring_m} m`);

// ── 4. The sampler ─────────────────────────────────────────────────────────────────────
const cell = (j, i) => g.z[j * g.nx + i];
for (const [j, i] of [[0, 0], [700, 1439], [1439, 2879], [333, 2001]]) {
    const lat = 90 - (j + 0.5) * 180 / g.ny, lon = -180 + (i + 0.5) * 360 / g.nx;
    ok(Math.abs(S.elevationAt(g, lat, lon) - cell(j, i)) < 1e-9, `exact at cell centre ${j},${i}`);
    ok(Math.abs(S.elevationAt(g, lat, lon + 360) - cell(j, i)) < 1e-9, 'longitude wraps');
}
{   // across the date line: the midpoint between the last and first column is their mean
    const j = 600, lat = 90 - (j + 0.5) * 180 / g.ny;
    ok(Math.abs(S.elevationAt(g, lat, 180) - (cell(j, 0) + cell(j, g.nx - 1)) / 2) < 1e-9, 'bilinear across 180°');
}

// ── 5. Slope on planted planes (closed form) ───────────────────────────────────────────
{
    const nx = 720, ny = 360, R = S.R_SURFACE_KM * 1e3, plane = { nx, ny, z: new Float64Array(nx * ny) };
    const a = 0.02;                                         // rises 2 % to the NORTH
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const lat = 90 - (j + 0.5) * 180 / ny; plane.z[j * nx + i] = a * R * lat * Math.PI / 180;
    }
    const s1 = S.slopeAt(plane, 30, 40);
    ok(Math.abs(s1.slopeDeg - Math.atan(a) * 180 / Math.PI) < 1e-9, `north ramp ${s1.slopeDeg.toFixed(4)}°`);
    ok(Math.abs(s1.aspectDeg - 180) < 1e-9, 'rising north ⇒ the slope faces SOUTH');
    // East ramp at 60° N: the east step is shortened by cos φ (without it, half the slope).
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const lat = 90 - (j + 0.5) * 180 / ny, lon = -180 + (i + 0.5) * 360 / nx;
        plane.z[j * nx + i] = a * R * Math.cos(lat * Math.PI / 180) * lon * Math.PI / 180;
    }
    const s2 = S.slopeAt(plane, 60.25, 10);
    ok(Math.abs(s2.gE - a) < 1e-4, `east ramp at 60° N: gE ${s2.gE.toFixed(6)} (without cos φ it would read ${(a / 2).toFixed(3)})`);
    ok(s2.aspectDeg > 225 && s2.aspectDeg < 315, 'rising east ⇒ the slope faces WEST');
}

// ── 6. The shader reads the same cells (source text + a JS mirror of it) ────────────────
const G = S.SURFACE_GLSL;
ok(G.includes('vec2((lon + 3.14159265) / 6.28318531, 0.5 - lat / 3.14159265)'), 'GLSL uv: column 0 at 180° W, row 0 at the north');
ok(G.includes('(2.0 * dLon * R * cphi)') && G.includes('(2.0 * dLat * R)'), 'GLSL slope: two steps, east shortened by cos φ');
{   // texture2D with LINEAR filtering, texel centres at (k + 0.5)/size, u repeats, v clamps:
    const tex = (u, v) => {
        let fi = u * g.nx - 0.5; fi -= g.nx * Math.floor(fi / g.nx);
        const fj = Math.min(Math.max(v * g.ny - 0.5, 0), g.ny - 1);
        const j0 = Math.min(Math.floor(fj), g.ny - 2), i0 = Math.floor(fi), i1 = (i0 + 1) % g.nx, du = fi - i0, dv = fj - j0;
        return ((cell(j0, i0) * (1 - du) + cell(j0, i1) * du) * (1 - dv) + (cell(j0 + 1, i0) * (1 - du) + cell(j0 + 1, i1) * du) * dv) / 1000;
    };
    const h = (lat, lon) => tex((lon + Math.PI) / (2 * Math.PI), 0.5 - lat / Math.PI);
    let worst = 0;
    for (let k = 0; k < 200; k++) {
        const lat = (Math.sin(k * 1.7) * 80) * Math.PI / 180, lon = ((k * 37.3) % 360 - 180) * Math.PI / 180;
        const dLat = Math.PI / g.ny, dLon = 2 * Math.PI / g.nx, c = Math.max(Math.cos(lat), 0.02), R = S.R_SURFACE_KM;
        const gE = (h(lat, lon + dLon) - h(lat, lon - dLon)) / (2 * dLon * R * c);
        const gN = (h(Math.min(lat + dLat, Math.PI / 2), lon) - h(Math.max(lat - dLat, -Math.PI / 2), lon)) / (2 * dLat * R);
        const js = S.slopeAt(g, lat * 180 / Math.PI, lon * 180 / Math.PI);
        worst = Math.max(worst, Math.abs(gE - js.gE), Math.abs(gN - js.gN));
        ok(Math.abs(h(lat, lon) * 1000 - S.elevationAt(g, lat * 180 / Math.PI, lon * 180 / Math.PI)) < 1e-6, 'GLSL height = elevationAt');
    }
    ok(worst < 1e-9, `GLSL slope = slopeAt (worst ${worst.toExponential(1)})`);
}

// ── 7. No interpolated south (the plan's first claim, MEASURED wrong) ──────────────────
{
    const rough = (lo, hi) => { let s = 0, m = 0;
        for (let j = 1; j < g.ny - 1; j++) { const lat = 90 - (j + 0.5) * 180 / g.ny; if (lat < lo || lat >= hi) continue;
            for (let i = 0; i < g.nx; i++) { const w = g.nx, k = j * w + i;
                const hp = g.z[k] - (g.z[k - w] + g.z[k + w] + g.z[j * w + (i + 1) % w] + g.z[j * w + (i - 1 + w) % w]) / 4; s += hp * hp; m++; } }
        return Math.sqrt(s / m); };
    const south = rough(-85, -55), north = rough(55, 85);
    ok(south > 0.8 * north, `south of 55° S is as rough as the north (${south.toFixed(1)} vs ${north.toFixed(1)} m)`);
}

// ── 8. Brightness: the LOI mosaic carries no topographic shading worth removing ────────
const sh = meta.shading;
ok(Math.abs(sh.r_highpass_vs_east_slope) < 0.1 && Math.abs(sh.r_highpass_vs_north_slope) < 0.1,
    `LOI brightness vs slope r = ${sh.r_highpass_vs_east_slope}, ${sh.r_highpass_vs_north_slope}`);
ok(meta.albedo.median_dn > 20 && meta.albedo.median_dn < 230, 'albedo median in range');
ok(S.relativeAlbedo(meta.albedo.median_dn, meta.albedo.median_dn) === 1, 'the median is relative albedo 1: the mean level is unchanged');

// ── 9. Drawn exaggeration (display) and the GPU heights ────────────────────────────────
ok(S.exaggerationAt(10) === 5 && S.exaggerationAt(1.05) === 1, '×5 far, true scale near');
let prev = 0;
for (let d = 1.0; d < 3; d += 0.01) { const e = S.exaggerationAt(d); ok(e >= prev - 1e-12, 'monotonic'); prev = e; }
{
    const hf = S.heightHalfFloats({ nx: 2, ny: 1, z: [-5362, 4424] });
    const half = (h) => { const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return s * 2 ** (e - 15) * (1 + m / 1024); };
    ok(Math.abs(half(hf[0]) + 5.362) < 0.003 && Math.abs(half(hf[1]) - 4.424) < 0.003, 'half-float km within 3 m');
}
console.log(`mercury-surface: ${n} checks passed`);

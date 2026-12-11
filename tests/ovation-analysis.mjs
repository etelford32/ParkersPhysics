// tests/ovation-analysis.mjs — gate for js/ovation-analysis.js.
//
// Identities and planted cases first (each with a negative control that must
// FAIL the same check), then NOAA's REAL quiet-day file
// (tests/fixtures/aurora/ovation-latest-2026-12-09.json.gz, byte-exact).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GRID_W, GRID_H, gridRow, encodeBand, decodeBand, probabilityTexture } from '../js/ovation-grid.js';
import {
    R_EARTH_KM, probabilityAt, cellAreaKm2, areaAbove, expectedArea, peakOf,
    equatorwardEdge, isolines, ovalSummary, nodeAt,
} from '../js/ovation-analysis.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };

function grid(probAt) {
    const u8 = new Uint8Array(GRID_W * GRID_H);
    for (let lat = -90; lat <= 90; lat++) for (let lon = 0; lon < 360; lon++)
        u8[gridRow(lat) * GRID_W + lon] = Math.max(0, Math.min(100, Math.round(probAt(lat, lon))));
    return u8;
}

ok('cell areas tile the sphere exactly (half cells at the poles)', () => {
    let a = 0;
    for (let lat = -90; lat <= 90; lat++) a += cellAreaKm2(lat) * 360;
    const sphere = 4 * Math.PI * R_EARTH_KM ** 2;
    assert.ok(Math.abs(a / sphere - 1) < 1e-12, `${a} vs ${sphere}`);
    assert.ok(Math.abs(areaAbove(grid(() => 1), 1) / sphere - 1) < 1e-12);
    assert.ok(Math.abs(areaAbove(grid(() => 1), 1, 'N') + areaAbove(grid(() => 1), 1, 'S')
        + 360 * cellAreaKm2(0) - sphere) / sphere < 1e-12, 'N + S + equator row = sphere');
});

ok('a planted polar cap (|lat| ≥ 60) has the analytic cap area; equal-area-per-cell does not', () => {
    const u8 = grid((lat) => (lat >= 60 ? 50 : 0));
    const capEdge = 59.5 * Math.PI / 180;              // node 60's cell starts at 59.5°
    const analytic = 2 * Math.PI * R_EARTH_KM ** 2 * (1 - Math.sin(capEdge));
    const a = areaAbove(u8, 10, 'N');
    assert.ok(Math.abs(a / analytic - 1) < 1e-12, `${a} vs ${analytic}`);
    // Negative control: every 1° cell at its equatorial size overstates the cap ~3×.
    const naive = 31 * 360 * cellAreaKm2(0);
    assert.ok(naive / analytic > 2, 'the cos-free count must be badly wrong');
    // Expected area = p × area for a uniform cap.
    assert.ok(Math.abs(expectedArea(u8, 'N') / (0.5 * analytic) - 1) < 1e-12);
    assert.equal(areaAbove(u8, 10, 'S'), 0);
});

ok('probabilityAt is probabilityTexture\'s own rule: identical at every texel centre', () => {
    const u8 = grid((lat, lon) => (((lat * 7 + lon * 13) % 97) + 97) % 97);
    const tex = probabilityTexture(u8);
    for (let r = 0; r < 180; r += 7) for (let c = 0; c < 360; c += 11) {
        const lat = 90 - (r + 0.5), lon = -180 + (c + 0.5);
        assert.equal(Math.round(probabilityAt(u8, lat, lon) * 2.55), tex[r * 360 + c], `r${r} c${c}`);
    }
    // Nodes are exact; west longitudes wrap.
    assert.equal(probabilityAt(u8, 70, -100), nodeAt(u8, 70, 260));
    assert.equal(probabilityAt(null, 0, 0), null);
});

ok('isolines: every endpoint sits ON the level (bilinear) and rings close across the seam', () => {
    // A ring oval centred on the pole, peak 60 % at 67°, so the 10/30/50 lines are circles.
    const u8 = grid((lat) => 60 * Math.exp(-(((lat - 67) / 4) ** 2)));
    for (const level of [10, 30, 50]) {
        const segs = isolines(u8, level);
        assert.ok(segs.length >= 2 * 360, `level ${level}: ${segs.length} segments`);
        const deg = new Map();
        const key = ([la, lo]) => `${la.toFixed(6)},${(((lo % 360) + 360) % 360).toFixed(6)}`;
        for (const s of segs) for (const pt of s) {
            assert.ok(Math.abs(probabilityAt(u8, pt[0], pt[1]) - level) < 1e-9, `${level} at ${pt}`);
            deg.set(key(pt), (deg.get(key(pt)) || 0) + 1);
        }
        for (const [k, d] of deg) assert.equal(d, 2, `open end at ${k} (level ${level})`);
    }
    // Negative control: snapping endpoints to nodes (no interpolation) leaves them off the level.
    const snapped = isolines(u8, 30).map((s) => s.map(([la, lo]) => [Math.round(la), Math.round(lo)]));
    const off = snapped.flat().filter((pt) => Math.abs(probabilityAt(u8, pt[0], pt[1]) - 30) > 1).length;
    assert.ok(off > snapped.length / 2, 'node-snapped contours must miss the level');
});

ok('equatorward edge: a planted oval reports its interpolated crossing; the furthest longitude wins', () => {
    // Edge at 60° everywhere except a bulge to 52° at lon 120.
    const u8 = grid((lat, lon) => {
        const edge = lon === 120 ? 52 : 60;
        return lat >= edge && lat <= 75 ? 40 : lat === edge - 1 ? 0 : 0;
    });
    const e = equatorwardEdge(u8, 10, 'N');
    assert.equal(e.covered, 360);
    // Crossing between node 59 (0 %) and 60 (40 %) at level 10 → 59.25.
    assert.ok(Math.abs(e.perLon[0] - 59.25) < 1e-12, `${e.perLon[0]}`);
    assert.ok(Math.abs(e.lat - 51.25) < 1e-12 && e.lon === 120, `${e.lat} ${e.lon}`);
    assert.ok(Math.abs(e.median - 59.25) < 1e-12);
    const s = equatorwardEdge(u8, 10, 'S');
    assert.equal(s.covered, 0); assert.equal(s.lat, null);
    // Negative control: the POLEWARD-most crossing is the wrong side of the oval.
    let poleward = -Infinity;
    for (let lat = 89; lat >= 30; lat--) if (u8[gridRow(lat) * GRID_W] >= 10) { poleward = lat; break; }
    assert.ok(poleward - e.perLon[0] > 10);
});

ok('southern hemisphere mirrors the north (signs, peak, areas)', () => {
    const u8 = grid((lat) => (Math.abs(lat) >= 62 && Math.abs(lat) <= 72 ? (lat > 0 ? 35 : 25) : 0));
    const sum = ovalSummary(u8);
    assert.equal(sum.N.peak.p, 35); assert.equal(sum.S.peak.p, 25);
    // Crossing between node 61 (0 %) and 62: t = 10 / p, so the edges differ by hemisphere's own p.
    assert.ok(Math.abs(sum.N.edge10.lat - (61 + 10 / 35)) < 1e-12, `${sum.N.edge10.lat}`);
    assert.ok(Math.abs(sum.S.edge10.lat + (61 + 10 / 25)) < 1e-12, `${sum.S.edge10.lat}`);
    assert.ok(Math.abs(sum.N.area10 - sum.S.area10) / sum.N.area10 < 1e-12);
    assert.equal(sum.S.area30, 0);
    assert.ok(sum.N.area30 > 0);
});

// ── REAL DATA ───────────────────────────────────────────────────────────────
const real = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/aurora/ovation-latest-2026-12-09.json.gz', import.meta.url))).toString('utf8'));
const u8 = decodeBand(encodeBand(real.coordinates));

ok('REAL quiet day: edge, areas and peak are measured from NOAA\'s own nodes', () => {
    const s = ovalSummary(u8);
    // Brute force over the raw coordinates (not the packed grid) for the peak and area.
    let peakN = 0, areaN = 0;
    for (const [lon, lat, p] of real.coordinates) {
        if (lat > 0 && p > peakN) peakN = p;
        if (lat > 0 && p >= 10) areaN += cellAreaKm2(lat);
    }
    assert.equal(s.N.peak.p, peakN);
    assert.ok(Math.abs(s.N.area10 / areaN - 1) < 1e-12);
    // The 10 % edge on a quiet day sits in the 55–68° N band (the oval's quiet position).
    assert.ok(s.N.edge10.median > 55 && s.N.edge10.median < 68, `median ${s.N.edge10.median}`);
    assert.ok(s.N.edge10.lat <= s.N.edge10.median);
    assert.ok(s.N.expected > 0 && s.N.expected < s.N.area10 * 1.0001 + areaAbove(u8, 1, 'N'));
    console.log(`    real N: peak ${s.N.peak.p}% at ${s.N.peak.lat}°, 10% edge median ${s.N.edge10.median.toFixed(1)}° `
        + `(lowest ${s.N.edge10.lat.toFixed(1)}° at ${s.N.edge10.lon}°E), area≥10% ${(s.N.area10 / 1e6).toFixed(2)} M km², `
        + `expected ${(s.N.expected / 1e6).toFixed(2)} M km²`);
    const segs = isolines(u8, 10);
    assert.ok(segs.length > 300, `${segs.length} 10 % segments`);
    for (const sg of segs) for (const pt of sg) assert.ok(Math.abs(probabilityAt(u8, pt[0], pt[1]) - 10) < 1e-9);
});

console.log(`ovation-analysis: ${n} checks passed`);

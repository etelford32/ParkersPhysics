/**
 * Node gate for js/earth-relief.js + assets/earth/relief16-5m.* — EarthView's 16-bit global relief.
 *
 *   · the file is what its meta says (bytes, sha256, size, encoding) and its source pin IS the
 *     sea-floor bake's pin (one SRTM15+ file, one pin)
 *   · it agrees with an INDEPENDENT bake of the same source: data/seafloor/world.bin.gz (0.25°,
 *     10 m steps, built by scripts/build-seafloor-srtm15.py) — our 5′ cells averaged 3×3 match its
 *     cells wherever it is all land; the same grid read SOUTH-FIRST is the control and misses
 *   · known places read what they are (Everest's cell, the Tibetan plateau, the Greenland summit,
 *     open ocean exactly 0, nothing negative)
 *   · WHY IT EXISTS, measured: quantised to the old map's 25.14 m level the same terrain is a
 *     staircase (most neighbouring steps exactly zero over the Sahara); at 1 m it is not
 *   · the texels are in the old map's units (metres / TOPO_M_PER_UNIT) and the shader rescales its
 *     per-texel slope back to the old texel, with the old map as the default (source checks)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { decodeRelief, reliefTexels, reliefTexel, reliefAt, TOPO_M_PER_UNIT, TOPO_TEXEL_8BIT, RELIEF16 } from '../js/earth-relief.js';
import { decodeWorld, worldElevationAt } from '../js/seafloor/bathy.js';

const ROOT = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT));
let pass = 0;
const ok = (msg) => { pass++; console.log('  ✓', msg); };

// ── 1. the file is what its meta says ─────────────────────────────────────────
const meta = JSON.parse(read(RELIEF16.meta));
const blob = read(RELIEF16.bin);
assert.equal(blob.length, meta.bytes, 'byte count');
assert.equal(createHash('sha256').update(blob).digest('hex'), meta.sha256, 'sha256');
assert.equal(meta.nx, 4320); assert.equal(meta.ny, 2160); assert.equal(meta.step_deg, 1 / 12);
assert.equal(meta.encoding, 'q-delta-rows-shuffled'); assert.equal(meta.quant_m, 1);
const bake = String(read('scripts/build-seafloor-srtm15.py'));
assert.ok(bake.includes(meta.source.sha256) && bake.includes(String(meta.source.bytes)),
    'the relief is baked from the SAME pinned SRTM15+ file as the sea floor');
ok(`relief16-5m: ${meta.nx}×${meta.ny}, ${(blob.length / 1e6).toFixed(2)} MB, sha + size as stated, source pin = the sea-floor bake's`);

const g = decodeRelief(meta, gunzipSync(blob));
let neg = 0, max = -1;
for (const v of g.z) { if (v < 0) neg++; if (v > max) max = v; }
assert.equal(neg, 0, 'nothing below sea level (it is counted as 0)');
assert.equal(max, meta.stats.max_m, 'max as stated');
ok(`no negative cell; highest 5′ cell ${max} m`);

// ── 2. agreement with an independent bake of the same source ─────────────────
const wmeta = JSON.parse(read('data/seafloor/index.json')).world;
const w = decodeWorld(wmeta, gunzipSync(read('data/seafloor/world.bin.gz')));
function compare(grid, flipRows) {
    const diffs = [];
    for (let j = 0; j < w.ny; j++) for (let i = 0; i < w.nx; i++) {
        const wz = w.z[j * w.nx + i];
        if (wz < 300) continue;                       // all-land 0.25° cells (clamping changes nothing there)
        let s = 0;
        for (let dj = 0; dj < 3; dj++) for (let di = 0; di < 3; di++) {
            let r = 3 * j + dj; if (flipRows) r = grid.ny - 1 - r;
            s += grid.z[r * grid.nx + 3 * i + di];
        }
        diffs.push(Math.abs(s / 9 - wz));
    }
    diffs.sort((a, b) => a - b);
    return { n: diffs.length, med: diffs[diffs.length >> 1], p99: diffs[Math.floor(diffs.length * 0.99)], max: diffs[diffs.length - 1] };
}
const same = compare(g, false), ctrl = compare(g, true);
// world's 10 m quantum rounds by ≤ 5 m, ours by ≤ 0.5 m; a cell rimmed by a below-sea-level lake
// (the Dead Sea, the Caspian shore) carries more — the clamp — which is why the bound is the p99.
assert.ok(same.med <= 3 && same.p99 <= 5.6, `matches world.bin (median ${same.med}, p99 ${same.p99})`);
assert.ok(ctrl.med > 200, `control (south-first rows) must miss: median ${ctrl.med}`);
ok(`3×3 means match the sea-floor bake on ${same.n} all-land 0.25° cells: median ${same.med.toFixed(2)} m, p99 ${same.p99.toFixed(2)} m, max ${same.max.toFixed(1)} m (rows south-first: median ${ctrl.med.toFixed(0)} m)`);

// ── 3. known places ───────────────────────────────────────────────────────────
const at = (lat, lon) => reliefAt(g, lat, lon);
assert.ok(at(27.99, 86.93) > 6000, `Everest's cell ${at(27.99, 86.93)}`);
assert.ok(at(33, 88) > 4500 && at(33, 88) < 5600, `Tibetan plateau ${at(33, 88)}`);
assert.ok(at(72.58, -38.46) > 2900 && at(72.58, -38.46) < 3400, `Greenland summit ${at(72.58, -38.46)}`);
assert.equal(at(0, -150), 0, 'open Pacific is 0');
assert.equal(at(0.5, 179.99), at(0.5, -180.01), 'longitude wraps at the antimeridian');
ok(`Everest cell ${at(27.99, 86.93).toFixed(0)} m, Tibet ${at(33, 88).toFixed(0)} m, Greenland summit ${at(72.58, -38.46).toFixed(0)} m, mid-Pacific 0`);

// ── 4. why: the 8-bit staircase vs 16 bits, on the same terrain ──────────────
function zeroSteps(quant) {
    let zero = 0, n = 0;
    for (let lat = 18; lat < 28; lat += 1 / 12) for (let lon = 0; lon < 15; lon += 1 / 12) {
        const j = Math.floor((90 - lat) * 12), i = Math.floor((lon + 180) * 12);
        const q = (v) => Math.round(v / quant);
        const a = q(g.z[j * g.nx + i]), b = q(g.z[j * g.nx + i + 1]);
        if (a === b) zero++; n++;
    }
    return zero / n;
}
const z16 = zeroSteps(1), z8 = zeroSteps(TOPO_M_PER_UNIT / 255);
assert.ok(z8 > 0.4 && z16 < 0.15, `staircase: 8-bit ${z8}, 16-bit ${z16}`);
ok(`Sahara neighbour steps that are exactly flat: ${(100 * z16).toFixed(0)} % at 1 m vs ${(100 * z8).toFixed(0)} % at the old 25.14 m level (control)`);

// ── 5. units + shader ─────────────────────────────────────────────────────────
const tx = reliefTexels(g);
const k = Math.floor(g.z.length / 2) + 1234;
assert.equal(tx[k], Math.fround(Math.max(0, g.z[k]) / TOPO_M_PER_UNIT));
assert.deepEqual(reliefTexel(g), [1 / 4320, 1 / 2160]);
assert.deepEqual([...TOPO_TEXEL_8BIT], [1 / 2048, 1 / 1024]);
const skin = String(read('js/earth-skin.js'));
assert.ok(/uniform vec2\s+u_topo_texel;/.test(skin), 'u_topo_texel declared');
assert.equal((skin.match(/u_topo_texel\.x > 0\.0 \? u_topo_texel : vec2\(1\.0 \/ 2048\.0, 1\.0 \/ 1024\.0\)/g) || []).length, 2,
    'both derivative paths fall back to the 8-bit texel');
assert.ok(/\* \(0\.125 \/ RS\) \* tk\.x/.test(skin) && /\* \(0\.125 \/ RS\) \* tk\.y/.test(skin), 'Sobel rescaled to the old step');
assert.ok(/u_topo_texel:\s+\{ value: new THREE\.Vector2\(0, 0\) \}/.test(skin), 'factory default = the old map');
const page = String(read('earth.html'));
assert.ok(/THREE\.HalfFloatType/.test(page) && /earthU\.u_topo_texel\.value\.set/.test(page), 'earth.html uploads half floats and sets the texel');
assert.ok(/get\('relief16'\) !== '0'/.test(page), '?relief16=0 A/B');
ok('texels in u_topology units; shader falls back to the 8-bit texel and rescales to the old step; ?relief16=0 A/B');

console.log(`earth-relief: ${pass} checks passed`);

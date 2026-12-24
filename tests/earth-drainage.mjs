/**
 * Node gate for js/earth-drainage.js — the Mars flow code run on EarthView's 3D terrain patch.
 *
 *   · it IS the Mars kernel (terrain-wfc.js flowAccumulation imported, no second copy)
 *   · CONVERGENCE: a tilted plane draws nothing (D8's parallel columns are not channels) — the
 *     control is the same plane at convergence 0.5, which DOES draw its columns
 *   · a V-valley draws ONE trunk, on its axis, flowing downhill; Strahler order grows where two
 *     equal tributaries meet
 *   · a closed pit is filled and spills; the sea ends a channel (no channel cell at or below 0 m)
 *   · a hole in the elevation stops the model (it would invent a course)
 *   · REAL DATA (tests/fixtures/earth-drainage/grand-canyon.json, AWS Terrain Tiles, baked by
 *     scripts/build-drainage-fixture.py): channel cells sit in valley floors — below the mean of
 *     their 7×7 neighbourhood — far more often than the same number of random cells do (control),
 *     and the highest-order channel runs at the bottom of the canyon
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { drainageNetwork, CONVERGENCE, riverWidthM, segmentStroke, riverMetresPerPx, MIN_STROKE_PX } from '../js/earth-drainage.js';
import { mulberry32 } from '../js/terrain-wfc.js';

let pass = 0;
const ok = (msg) => { pass++; console.log('  ✓', msg); };
const segs = 64, nv = segs + 1;
const box = { latMin: 40, latMax: 40.5, lonMin: -105, lonSpan: 0.5, segs };
// h(x, y) with x east 0..1, y NORTH 0..1 (patch vertex order: row i = 0 south)
const field = (fn) => {
    const h = new Float32Array(nv * nv);
    for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) h[i * nv + j] = fn(j / segs, i / segs);
    return { h, w: new Float32Array(nv * nv).fill(1) };
};

// ── 1. it is the Mars kernel ─────────────────────────────────────────────────
const src = String(readFileSync(new URL('../js/earth-drainage.js', import.meta.url)));
assert.ok(/import \{ flowAccumulation \} from '\.\/terrain-wfc\.js'/.test(src), 'imports the Mars flow kernel');
assert.ok(!/heapPush|priority-flood implementation|NB8\s*=/.test(src), 'no second copy of the flood / D8');
ok('drainage is terrain-wfc.js flowAccumulation (imported, not copied)');

// ── 2. a plane draws nothing; the control (convergence 0.5) draws its D8 columns ─
{
    const { h, w } = field((x, y) => 2000 + 800 * y);         // rises to the north
    const r = drainageNetwork(h, w, box);
    assert.equal(r.state, 'ok');
    assert.equal(r.channelCells, 0, `plane: ${r.channelCells} channel cells`);
    const ctrl = drainageNetwork(h, w, box, { convergence: 0.5 });
    assert.ok(ctrl.channelCells > 100, `control must draw the parallel columns: ${ctrl.channelCells}`);
    ok(`tilted plane: 0 channel cells at convergence ${CONVERGENCE} (control at 0.5: ${ctrl.channelCells})`);
}

// ── 3. a V-valley: one trunk on the axis, flowing downhill (south) ───────────
{
    const { h, w } = field((x, y) => 1500 + 600 * y + 1500 * Math.abs(x - 0.5));
    const r = drainageNetwork(h, w, box);
    const us = r.segments.map((s) => s.a[0]);
    assert.ok(r.segments.length > 20, `trunk drawn: ${r.segments.length}`);
    assert.ok(us.every((u) => Math.abs(u - 0.5) <= 1.01 / segs), 'every channel cell is on the axis');
    assert.ok(r.segments.every((s) => s.b[1] < s.a[1]), 'flow runs south, downhill');
    const areas = r.segments.slice().sort((a, b) => b.a[1] - a.a[1]).map((s) => s.areaInsideKm2);
    assert.ok(areas.every((v, k) => k === 0 || v >= areas[k - 1]), 'upstream area grows downstream');
    ok(`V-valley: ${r.segments.length} segments, all on the axis, flowing downhill, area growing to ${areas.at(-1).toFixed(0)} km²`);
}

// ── 4. Strahler: two equal valleys joining make order 2 ─────────────────────
{
    // a Y: two valleys in the north half (at x = 0.3 and 0.7) joining a trunk at x = 0.5 in the south
    const { h, w } = field((x, y) => {
        const axis = y > 0.5 ? (x < 0.5 ? 0.3 : 0.7) : 0.5;   // nearest valley floor at this latitude
        return 1000 + 800 * y + 1200 * Math.abs(x - axis);
    });
    const r = drainageNetwork(h, w, box, { convergence: 0.25 });
    const maxOrder = Math.max(...r.segments.map((s) => s.order));
    assert.ok(maxOrder >= 2, `orders: ${maxOrder}`);
    ok(`two tributaries join into order ${maxOrder}`);
}

// ── 5. a pit fills and spills; the sea ends a channel ────────────────────────
{
    const { h, w } = field((x, y) => {
        const d = Math.hypot(x - 0.5, y - 0.6);
        return 1000 + 600 * y + 2000 * Math.abs(x - 0.5) - 400 * Math.max(0, 0.15 - d) / 0.15;   // a closed hollow on the axis
    });
    const r = drainageNetwork(h, w, box);
    assert.ok(r.segments.some((s) => s.a[1] < 0.3 && Math.abs(s.a[0] - 0.5) < 0.05), 'flow passes the hollow and continues south');
    const sea = field((x, y) => (y < 0.3 ? -50 : 1500 * (y - 0.3) + 1500 * Math.abs(x - 0.5)));
    const rs = drainageNetwork(sea.h, sea.w, box);
    assert.ok(rs.segments.length > 10, 'a coastal valley has a channel');
    assert.ok(rs.segments.every((s) => s.a[1] > 0.3 - 1e-9), 'no channel cell in the sea');
    assert.ok(rs.segments.some((s) => s.b[1] <= 0.3 + 1e-9), 'the channel reaches the coast (its mouth)');
    ok('a closed hollow is filled and spills; the channel ends at the coast');
}

// ── 6. a hole stops the model ────────────────────────────────────────────────
{
    const { h, w } = field((x, y) => 1500 + 600 * y + 1500 * Math.abs(x - 0.5));
    w[nv * 10 + 10] = 0;
    assert.equal(drainageNetwork(h, w, box).state, 'holes');
    ok('a hole in the elevation returns state "holes" and draws nothing');
}

// ── 7. real data: the Grand Canyon ───────────────────────────────────────────
{
    const f = JSON.parse(readFileSync(new URL('./fixtures/earth-drainage/grand-canyon.json', import.meta.url)));
    const h = Float32Array.from(f.heights), w = new Float32Array(h.length).fill(1);
    const N = f.box.segs + 1;
    const t0 = performance.now();
    const r = drainageNetwork(h, w, f.box);
    const ms = performance.now() - t0;
    const cellOf = (uv) => Math.round(uv[1] * f.box.segs) * N + Math.round(uv[0] * f.box.segs);
    const valley = (cells) => {
        let below = 0, n = 0;
        for (const k of cells) {
            const i = Math.floor(k / N), j = k % N;
            if (i < 3 || j < 3 || i > N - 4 || j > N - 4) continue;
            let s = 0;
            for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) s += h[(i + a) * N + j + b];
            n++; if (h[k] < s / 49) below++;
        }
        return below / n;
    };
    const chan = [...new Set(r.segments.map((s) => cellOf(s.a)))];
    const rnd = mulberry32(7), random = Array.from({ length: chan.length }, () => Math.floor(rnd() * N * N));
    const vChan = valley(chan), vRand = valley(random);
    assert.ok(vChan > 0.9 && vRand < 0.65, `valley share ${vChan} vs random ${vRand}`);
    const top = Math.max(...r.segments.map((s) => s.order));
    const trunk = r.segments.filter((s) => s.order === top).map((s) => h[cellOf(s.a)]).sort((a, b) => a - b);
    const all = Array.from(h).sort((a, b) => a - b);
    const p10 = all[Math.floor(all.length * 0.1)];
    assert.ok(trunk[trunk.length >> 1] < p10, `trunk median ${trunk[trunk.length >> 1]} vs p10 ${p10}`);
    assert.ok(ms < 300, `cost ${ms} ms`);
    ok(`Grand Canyon (real tiles, ${r.resolutionKm.toFixed(2)} km cells): ${(100 * vChan).toFixed(1)} % of channel cells lie in valley floors (random cells ${(100 * vRand).toFixed(0)} %); the order-${top} trunk's median height ${trunk[trunk.length >> 1]} m is below the window's 10th percentile (${p10} m); ${ms.toFixed(0)} ms`);
}

// ── 8. a river is drawn at its modelled width in GROUND metres ───────────────
// (EARTHVIEW_TERRAIN_ZOOM_PLAN.md B5). The law it replaced, (size/512)·(1 + 0.8·log₂(A/A_min))
// texture px, did not know how much ground a pixel covers: on an outer ring with 8 km cells a
// trunk drew tens of km wide. It is kept here as the negative control.
{
    const oldWidthPx = (seg, minA, size) => Math.max(1, size / 512) * (1 + 0.8 * Math.log2(Math.max(1, seg.areaInsideKm2 / minA)));
    assert.ok(Math.abs(riverWidthM(1e3) - 19) < 1, `1 000 km² → ${riverWidthM(1e3)} m`);
    assert.ok(riverWidthM(3e6) > 900 && riverWidthM(3e6) < 1200);
    assert.ok(riverWidthM(400) > riverWidthM(100));
    // A coarse ring: 257 nodes of 8 km on a 512-px texture → 4 km per texture pixel.
    const coarse = { resolutionKm: 8, cells: 257 };
    const mpp = riverMetresPerPx(coarse, 512);
    assert.equal(mpp, 4000);
    const trunk = { areaInsideKm2: 16370 * 16 };     // a trunk 16× the screen threshold
    const st = segmentStroke(trunk, mpp);
    const drawnM = st.width * st.alpha * mpp;         // ground the stroke's light covers
    assert.ok(drawnM < 2 * riverWidthM(trunk.areaInsideKm2), `drawn ${drawnM} m vs true ${riverWidthM(trunk.areaInsideKm2)} m`);
    const oldM = oldWidthPx(trunk, 16370, 512) * mpp;
    assert.ok(oldM > 10_000, `control: old law drew ${oldM} m`);
    assert.ok(!(oldM < 2 * riverWidthM(trunk.areaInsideKm2)), 'negative control must fail the width test');
    // Sub-texel rivers fade rather than vanish or fatten.
    assert.equal(st.width, MIN_STROKE_PX);
    assert.ok(st.alpha > 0 && st.alpha < 1);
    // A fine ring (30 m texels): a big river is drawn wide and opaque.
    const fine = segmentStroke({ areaInsideKm2: 2e5 }, 30);
    assert.equal(fine.alpha, 1);
    assert.ok(Math.abs(fine.width * 30 - riverWidthM(2e5)) < 1e-6);
    ok(`river drawn at its true width: a ${trunk.areaInsideKm2} km² trunk covers ${drawnM.toFixed(0)} m on a 4 km/px ring (old law ${(oldM / 1000).toFixed(0)} km)`);
}

console.log(`earth-drainage: ${pass} checks passed`);

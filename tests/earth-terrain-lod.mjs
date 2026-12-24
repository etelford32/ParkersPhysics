/**
 * tests/earth-terrain-lod.mjs — the nested rings of EarthView's 3D terrain (js/earth-terrain-lod.js).
 *
 * Every claim of the kernel header, each with a control that must fail:
 *   1. the plan: finest cell a power of two of 1″, ≥ PX_PER_CELL pixels, never finer than 1″;
 *      each ring twice the last, on one lattice, one inside the other (holes valid); reach.
 *   2. panning re-snaps by WHOLE cells: every vertex of a moved ring is a vertex of the lattice.
 *   3. the seam is closed: a child edge morphed to `sampleParent` lies on the parent's TRIANGLES
 *      (their real diagonal), every edge vertex has morph 1 whatever the viewer does; nearest-
 *      neighbour sampling (the control) leaves a crack.
 *   4. water crosses rings: `parentInflow` + drainage `inflow` make a river entering the inner ring
 *      a channel at its edge (absent without the inflow); inflow conserves area; no inflow is
 *      bit-identical to the kernel's accumulation.
 *   5. shadow crosses rings: `externalShadow` marks the inner ring's ground shaded by a wall
 *      OUTSIDE it, and NOT what the inner ring's own ridge shades (it is removed as an occluder);
 *      shadowGrid with occluders = its own ground is bit-identical to the plain call.
 */
import {
    sampleLevel,
    ARCSEC, ARCSEC_M, SEGS, PX_PER_CELL, MAX_LEVELS, MORPH_BAND, LAG_CELLS,
    planClipmap, holeFor, sampleParent, inheritMask, morphAlpha, viewerUv, lonFactor,
    LEAD, LEAD_LAG_CELLS, leadHeading, leadFraction,
    finestCellArcsec, pixelMetres, parentInflow, horizonDeg,
} from '../js/earth-terrain-lod.js';
import { drainageNetwork } from '../js/earth-drainage.js';
import { externalShadow, lightAttributes, patchGrid, sunAltAz } from '../js/earth-terrain-light.js';
import { shadowGrid } from '../js/climalytix/sun-terrain.js';
import { runTerrainJob } from '../js/earth-terrain-worker.js';
import { latLonToLocal, gridIndex, TERRAIN_VERT } from '../js/earth-terrain-patch.js';

let failed = 0, passed = 0;
function check(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.log(`  ✗ ${msg}`); }
}
const isPow2 = (x) => x > 0 && Math.abs(Math.log2(x) - Math.round(Math.log2(x))) < 1e-12;

// ── 1. The plan ──────────────────────────────────────────────────────────────
console.log('1. the plan');
{
    const floorKm = 25.48;
    const P = planClipmap({ lat: 46.55, lon: 8.0, altKm: floorKm, fovDeg: 40, heightPx: 900 });
    const L = P.levels;
    const c0M = P.c0Arcsec * ARCSEC_M;
    console.log(`     floor: c0 ${P.c0Arcsec}″ (${c0M.toFixed(0)} m), ${L.length} rings, reach ${P.reachDeg.toFixed(2)}°, ` +
        `outermost half-span ${(L.at(-1).segs / 2 * L.at(-1).cellLat).toFixed(2)}°, lon factor ${P.lonFactor}`);
    check(isPow2(P.c0Arcsec) && P.c0Arcsec >= 1, 'finest cell is a power of two of one arc-second, never below 1″');
    check(c0M >= PX_PER_CELL * P.pixelM && c0M < 2 * PX_PER_CELL * P.pixelM + 1e-9 || P.c0Arcsec === 1,
        `finest cell spans ≥ ${PX_PER_CELL} px and is the smallest such power of two`);
    let lattice = true, nested = true;
    for (const l of L) if (l.I % 2 || l.J % 2) lattice = false;
    for (let k = 1; k < L.length; k++) {
        if (Math.abs(L[k].cellLat - 2 * L[k - 1].cellLat) > 1e-15) nested = false;
        if (!holeFor(L[k], L[k - 1])) nested = false;
    }
    check(lattice, 'every ring origin is an EVEN lattice index (every other vertex is the parent\'s)');
    check(nested && L.length > 1, `each ring is twice the last and sits inside it with a valid hole (${L.length - 1} holes)`);
    const last = L.at(-1);
    check(last.segs / 2 * last.cellLat >= P.reachDeg - 1e-12 || L.length === MAX_LEVELS,
        'the rings reach the horizon (or stop at MAX_LEVELS)');
    check(Math.abs(P.reachDeg - horizonDeg(floorKm)) < 1e-12, `reach = the horizon from the floor (${P.reachDeg.toFixed(2)}°)`);
    const v = viewerUv(L[0], 46.55, 8.0);
    check(Math.abs(v[0] - 0.5) <= 1 / L[0].segs + 1e-12 && Math.abs(v[1] - 0.5) <= 1 / L[0].segs + 1e-12,
        'the finest ring is centred on the point under the camera (within one cell)');

    // Higher up: coarser and fewer rings; the source floor binds low enough.
    const hi = planClipmap({ lat: 46.55, lon: 8.0, altKm: 800, fovDeg: 40, heightPx: 900 });
    check(hi.c0Arcsec > P.c0Arcsec, `from 800 km the finest cell is coarser (${hi.c0Arcsec}″ vs ${P.c0Arcsec}″)`);
    const low = planClipmap({ lat: 46.55, lon: 8.0, altKm: 1, fovDeg: 40, heightPx: 900 });
    check(low.c0Arcsec === 1, 'nothing finer than GLO-30\'s 1″ is ever drawn');
    const pole = planClipmap({ lat: 84.4, lon: 0, altKm: 25, fovDeg: 40, heightPx: 900 });
    check(pole.levels.every((l) => l.latMax <= 84.5 && l.latMin >= -84.5), 'no ring crosses ±84.5° (the tiles end at 85°)');
    check(Math.abs(pixelMetres(25.48, 40, 900) - 25480 * 2 * Math.tan(20 * Math.PI / 180) / 900) < 1e-9, 'pixel size under the camera');

    // Longitude factor: powers of two, cells within √2 of square, hysteresis.
    let sq = true;
    for (let lat = 0; lat <= 82; lat += 0.5) {
        const f = lonFactor(lat), ratio = f * Math.cos(lat * Math.PI / 180);
        if (!isPow2(f) || ratio < 1 / Math.SQRT2 - 1e-9 || ratio > Math.SQRT2 + 1e-9) sq = false;
    }
    check(sq, 'longitude cell = latitude cell × a power of two; cells within √2 of square to 82°');
    const fA = lonFactor(44.5), fB = lonFactor(45.5, fA), fC = lonFactor(45.5);
    check(fA === 1 && fC === 2 && fB === 1, `hysteresis: a camera crossing the 45° threshold keeps its factor (${fA}, ${fB} vs a fresh ${fC})`);
    check(finestCellArcsec(100, 4) === 4 && finestCellArcsec(100) === 4 && finestCellArcsec(124, 4) === 4 && finestCellArcsec(124) === 8,
        'finest-cell hysteresis keeps the current cell just past its threshold');
}

// ── 2. Panning re-snaps by whole cells ───────────────────────────────────────
console.log('2. panning');
{
    // lagCells 0 = re-centre on every snap (the rule this test was written for); the default lag
    // is section 2b's.
    const A = planClipmap({ lat: 46.55, lon: 8.0, altKm: 30, heightPx: 900, lagCells: 0 });
    const B = planClipmap({ lat: 46.5523, lon: 8.0071, altKm: 30, heightPx: 900, prev: A, lagCells: 0 });
    let whole = true, moved = 0;
    for (let k = 0; k < A.levels.length; k++) {
        const a = A.levels[k], b = B.levels[k];
        if (a.cellLat !== b.cellLat || a.cellLon !== b.cellLon) whole = false;
        if (!Number.isInteger(b.I - a.I) || !Number.isInteger(b.J - a.J)) whole = false;
        if (a.key !== b.key) moved++;
        // Every vertex of the moved ring is a lattice point of the same lattice.
        const di = (b.latMin - a.latMin) / a.cellLat, dj = (b.lonMin - a.lonMin) / a.cellLon;
        if (Math.abs(di - Math.round(di)) > 1e-6 || Math.abs(dj - Math.round(dj)) > 1e-6) whole = false;
    }
    check(whole, 'a pan moves rings by whole cells on an unchanged lattice');
    check(moved >= 1 && moved < A.levels.length, `only the rings the pan crossed a snap of move (${moved} of ${A.levels.length})`);
}

// ── 2b. Re-snap hysteresis: a ring lags the camera by up to LAG_CELLS of its cells ──
console.log('2b. re-snap hysteresis');
{
    // Fly 20 km east-north-east at 300 m above the ground, one plan every 10 m.
    const fly = (lagCells) => {
        let prev = null, snaps = 0, nested = true, inside = true, worstOff = 0, horizonShort = false;
        for (let s = 0; s <= 2000; s++) {
            const lat = 46.50 + s * 10 * 0.3 / 111195, lon = 8.00 + s * 10 * 0.95 / (111195 * Math.cos(46.5 * Math.PI / 180));
            const P = planClipmap({ lat, lon, altKm: 0.3, heightPx: 900, prev, lagCells });
            if (prev) for (let k = 0; k < P.levels.length; k++) if (prev.levels[k]?.key !== P.levels[k].key) snaps++;
            for (let k = 0; k + 1 < P.levels.length; k++) if (!holeFor(P.levels[k + 1], P.levels[k])) nested = false;
            const f = P.levels[0], ui = lat / f.cellLat - f.I, uj = lon / f.cellLon - f.J;
            if (ui < f.segs / 4 || ui > 3 * f.segs / 4 || uj < f.segs / 4 || uj > 3 * f.segs / 4) inside = false;
            worstOff = Math.max(worstOff, Math.abs(ui - f.segs / 2), Math.abs(uj - f.segs / 2));
            const o = P.levels[P.levels.length - 1];
            const toEdge = Math.min(lat - o.latMin, o.latMax - lat);
            if (toEdge < P.reachDeg - 1e-9) horizonShort = true;
            prev = P;
        }
        return { snaps, nested, inside, worstOff, horizonShort };
    };
    const on = fly(LAG_CELLS), off = fly(0);
    console.log(`    MEASURE terrain_resnaps_20km_lag ${on.snaps}`);
    console.log(`    MEASURE terrain_resnaps_20km_nolag ${off.snaps}`);
    check(off.snaps >= 8 * on.snaps, `ring re-centres over 20 km at the ground: ${on.snaps} with the lag vs ${off.snaps} without (negative control)`);
    check(!on.horizonShort, 'the outermost ring still reaches the horizon from wherever it lags');
    check(on.nested, 'every child stays nested in its parent along the whole flight');
    check(on.inside && on.worstOff <= LAG_CELLS + 1, `the camera stays in the finest ring's middle half (worst ${on.worstOff.toFixed(1)} cells off centre, lag ${LAG_CELLS})`);
}

// ── 2c. The rings lead a low view (plan 3.3) ─────────────────────────────────
// At 300 m looking at the horizon, camera-centred rings put every cell beyond the finest ring at
// 10–20 px on screen. Leading by LEAD × half a span along the heading makes a cell at a given
// distance ahead finer by up to 1 + LEAD. Measured as the geometric mean, over 2–60 km ahead and
// every heading in the 40° view, of a cell's height on screen. CONTROL: lead 0.
console.log('2c. the rings lead a low view');
{
    const lat = 46.5, lon = 8, fov = 40, H = 900, f = H / (2 * Math.tan(fov * Math.PI / 360));
    const pxAhead = (P, hdg) => {
        let s = 0, n = 0;
        for (let a = -20; a <= 20; a += 5) for (let q = 0; q <= 60; q++) {
            const d = 2 * Math.pow(30, q / 60), hr = (hdg + a) * Math.PI / 180;
            const la = lat + d * Math.cos(hr) / 111.195, lo = lon + d * Math.sin(hr) / (111.195 * Math.cos(lat * Math.PI / 180));
            const L = P.levels.find((l) => la > l.latMin && la < l.latMax && lo > l.lonMin && lo < l.lonMin + l.lonSpan);
            if (!L) return Infinity;
            s += Math.log(L.cellLat * 111195 / (d * 1000) * f); n++;
        }
        return Math.exp(s / n);
    };
    let gainMin = Infinity, gainLog = 0, nH = 0, allNest = true, backOk = true, sameAtZero = true;
    for (let hdg = 0; hdg < 360; hdg += 15) {
        const base = { lat, lon, altKm: 0.3, fovDeg: fov, heightPx: H, headingDeg: hdg, pitchDownDeg: 5 };
        const led = planClipmap(base), off = planClipmap({ ...base, lead: 0 });
        const g = pxAhead(off, hdg) / pxAhead(led, hdg);
        gainMin = Math.min(gainMin, g); gainLog += Math.log(g); nH++;
        if (!led.levels.slice(0, -1).every((c, k) => holeFor(led.levels[k + 1], c))) allNest = false;
        // the horizon BEHIND the camera is still inside the outermost ring
        const hb = (hdg + 180) * Math.PI / 180, out = led.levels[led.levels.length - 1];
        const lb = lat + led.reachDeg * Math.cos(hb), ob = lon + led.reachDeg * Math.sin(hb) / Math.cos(lat * Math.PI / 180);
        if (!(lb > out.latMin && lb < out.latMax && ob > out.lonMin && ob < out.lonMin + out.lonSpan)) backOk = false;
        const centred = planClipmap({ lat, lon, altKm: 0.3, fovDeg: fov, heightPx: H });
        if (JSON.stringify(off.levels) !== JSON.stringify(centred.levels)) sameAtZero = false;
    }
    console.log(`MEASURE terrain_lead_gain_min ${gainMin.toFixed(2)}`);
    console.log(`MEASURE terrain_lead_gain_mean ${Math.exp(gainLog / nH).toFixed(2)}`);
    check(gainMin > 1.15, `a cell ahead is finer on screen at every heading (worst ×${gainMin.toFixed(2)}, mean ×${Math.exp(gainLog / nH).toFixed(2)} over lead 0)`);
    check(allNest, 'every ring still nests in its parent at every heading');
    check(backOk, 'the horizon behind the camera is still inside the outermost ring');
    check(sameAtZero, 'lead 0 is the camera-centred plan exactly (the control)');
    check(planClipmap({ lat, lon, altKm: 0.3, headingDeg: 0, pitchDownDeg: 60 }).lead === 0, 'a view looking down does not lead');
    // Hysteresis: heading quantised to 45° and held within 35°; lead on below 35°, off above 45°.
    check(leadHeading(20) === 0 && leadHeading(30, 0) === 0 && leadHeading(40, 0) === 45 && leadHeading(-10) === 0,
        'the heading is quantised to 45° and held within 35° of the last');
    check(leadFraction(40, 0) === 0 && leadFraction(40, LEAD) === LEAD && leadFraction(50, LEAD) === 0, 'the lead switches on below 35° and off above 45°');
    // A low flight that turns: nested throughout, the lag at LEAD_LAG_CELLS, a re-centre per big turn.
    let prev = null, nested = true, rebuilds = 0, flown = 0;
    for (let step = 0; step <= 600; step++) {
        const hdg = step < 300 ? 10 : 100;       // one 90° turn half way
        const la = lat + step * 0.0003 * Math.cos(hdg * Math.PI / 180), lo = lon + step * 0.0004 * Math.sin(hdg * Math.PI / 180);
        const P = planClipmap({ lat: la, lon: lo, altKm: 0.3, headingDeg: hdg + 8 * Math.sin(step / 7), pitchDownDeg: 4, prev });
        if (prev && P.levels[0].key !== prev.levels[0].key) rebuilds++;
        if (!P.levels.slice(0, -1).every((c, k) => holeFor(P.levels[k + 1], c))) nested = false;
        prev = P; flown++;
    }
    check(nested, `every ring nests along a ${flown}-plan low flight with a turn (finest ring re-centred ${rebuilds}×)`);
    check(rebuilds < 40, `wobbling the heading ±8° does not re-centre the rings (${rebuilds} re-centres)`);
}

// ── 3. The seam is closed ────────────────────────────────────────────────────
console.log('3. the seam');
{
    const P = planClipmap({ lat: 46.55, lon: 8.0, altKm: 30, heightPx: 900 });
    const child = P.levels[0], parent = P.levels[1], S = parent.segs, nv = S + 1;
    const field = (i, j) => 1500 + 700 * Math.sin(i * 0.37) * Math.cos(j * 0.23) + 37 * ((i * 7 + j * 13) % 5);
    const ph = new Float32Array(nv * nv);
    for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) ph[i * nv + j] = field(i, j);
    const { v } = sampleParent(ph, parent, child);
    // The parent's triangles: quad (a,b,c,d) split along b–c (gridIndex: a,c,b / b,c,d).
    const triSurface = (fi, fj) => {
        const i0 = Math.min(S - 1, Math.floor(fi)), j0 = Math.min(S - 1, Math.floor(fj)), ti = fi - i0, tj = fj - j0;
        const A = field(i0, j0), B = field(i0, j0 + 1), C = field(i0 + 1, j0), D = field(i0 + 1, j0 + 1);
        return ti + tj <= 1 ? A + (B - A) * tj + (C - A) * ti : D + (C - D) * (1 - tj) + (B - D) * (1 - ti);
    };
    const cv = child.segs + 1;
    let worst = 0, worstNearest = 0, shared = 0, sharedOk = true;
    for (let i = 0; i < cv; i++) for (let j = 0; j < cv; j++) {
        if (!(i === 0 || j === 0 || i === child.segs || j === child.segs)) continue;
        const fi = (child.I + i) / 2 - parent.I, fj = (child.J + j) / 2 - parent.J;
        const truth = triSurface(fi, fj);
        worst = Math.max(worst, Math.abs(v[i * cv + j] - truth));
        worstNearest = Math.max(worstNearest, Math.abs(field(Math.round(fi), Math.round(fj)) - truth));
        if (Number.isInteger(fi) && Number.isInteger(fj)) { shared++; if (v[i * cv + j] !== Math.fround(field(fi, fj))) sharedOk = false; }
    }
    check(sharedOk && shared === 2 * child.segs, `exact at the ${shared} edge vertices the two rings share`);
    check(worst < 1e-3, `child edge lies on the parent's triangles (worst ${worst.toExponential(1)} m)`);
    check(worstNearest > 50, `control: nearest-parent-vertex sampling leaves a ${worstNearest.toFixed(0)} m crack`);
    // Morph = 1 on every edge vertex wherever the viewer is.
    let edgeOne = true, interiorZero = true, monotone = true;
    for (const view of [[0.5, 0.5], [0.47, 0.53], [0.52, 0.49]]) {
        for (let k = 0; k <= child.segs; k++) {
            const u = k / child.segs;
            for (const uv of [[u, 0], [u, 1], [0, u], [1, u]]) if (morphAlpha(uv, view) !== 1) edgeOne = false;
        }
        if (morphAlpha(view, view) !== 0) interiorZero = false;
        let prev = -1;
        for (let k = 0; k <= child.segs / 2; k++) {
            const a = morphAlpha([view[0] + k / child.segs, view[1]], view);
            if (a < prev - 1e-12) monotone = false; prev = a;
        }
    }
    check(edgeOne, 'every edge vertex is fully morphed to the parent whatever the viewer does');
    check(interiorZero && monotone, `the ring is its own surface at the viewer and blends outward over ${MORPH_BAND} cells`);
    // The shader's morph IS morphAlpha: the GLSL lines, transliterated, against the JS on a sweep.
    const glslLines = [
        'float edge  = min(min(aPatchUv.x, aPatchUv.y), min(1.0 - aPatchUv.x, 1.0 - aPatchUv.y)) < 1e-6 ? 1.0 : 0.0;',
        'float dCell = max(abs(aPatchUv.x - 0.5), abs(aPatchUv.y - 0.5)) * u_morph_cfg.x;',
        'float alpha = u_morph.z * max(edge, clamp((dCell - (0.5 * u_morph_cfg.x - 2.0 - u_morph_cfg.y)) / u_morph_cfg.y, 0.0, 1.0));',
        'metres = mix(metres, mix(baseM, max(0.0, aDemC.x), aDemC.y), alpha);',
    ];
    check(glslLines.every((l) => TERRAIN_VERT.includes(l)), 'TERRAIN_VERT carries the morph lines this gate transliterates');
    const glslAlpha = (uv, view, segs, band) => {
        const edge = Math.min(Math.min(uv[0], uv[1]), Math.min(1 - uv[0], 1 - uv[1])) < 1e-6 ? 1 : 0;
        const dCell = Math.max(Math.abs(uv[0] - 0.5), Math.abs(uv[1] - 0.5)) * segs;
        return 1 * Math.max(edge, Math.min(1, Math.max(0, (dCell - (0.5 * segs - 2 - band)) / band)));
    };
    let agree = true;
    for (let t = 0; t < 2000; t++) {
        const uv = [((t * 37) % 257) / 256, ((t * 91) % 257) / 256], view = [0.5 + ((t % 7) - 3) / 256, 0.5 + ((t % 5) - 2) / 256];
        if (Math.abs(glslAlpha(uv, view, SEGS, MORPH_BAND) - morphAlpha(uv, view, SEGS, MORPH_BAND)) > 1e-12) agree = false;
    }
    check(agree, 'the GLSL morph and morphAlpha agree on 2000 vertices');
    // The index: the parent's hole is exactly the child's footprint, in whole quads.
    const hole = holeFor(parent, child);
    const full = gridIndex(S, null), ring = gridIndex(S, hole);
    check(full.length - ring.length === 6 * hole.size * hole.size, `the parent's hole removes exactly the ${hole.size}² quads under the child`);
    const cut = new Set();
    for (let t = 0; t < ring.length; t += 6) {
        const q = ring[t];                                  // each quad is (a,c,b, b,c,d): a is its corner
        if (ring[t + 1] >= nv * nv) continue;               // a skirt quad
        const i = Math.floor(q / nv), j = q % nv;
        if (i >= hole.i0 && i < hole.i0 + hole.size && j >= hole.j0 && j < hole.j0 + hole.size) cut.add(q);
    }
    check(cut.size === 0, 'no parent triangle is left under the child');
    // Lat/lon: every other child vertex IS a parent vertex.
    const ll = (l, i, j) => [l.latMin + (l.latMax - l.latMin) * i / l.segs, l.lonMin + l.lonSpan * j / l.segs];
    const [la, lo] = ll(child, 0, 0), [pla, plo] = ll(parent, hole.i0, hole.j0);
    check(Math.abs(la - pla) < 1e-12 && Math.abs(lo - plo) < 1e-12, 'the child\'s corner is the parent\'s hole corner, to 1e-12°');
    const m = inheritMask(Float32Array.from(ph, (x) => (x > 1500 ? 1 : 0)), parent, child);
    check(m.every((x) => x === 0 || x === 1), 'an inherited mask stays 0/1');
}

// ── 3b. The seam stays closed in Fly mode (plan 3.5) ─────────────────────────
// Fly mode is a camera 300 m up that keeps moving, so the rings are LAGGED (section 2b) and the
// longitude factor switches during a flight. With its hysteresis (2^±0.65) the factor goes
// 1 → 2 at 50.4°, 2 → 4 at 71.4° and 4 → 8 at 80.8°, so each flight starts from a plan made at a
// lower latitude (the factor it carries) and flies 0.2° north across the switch. Every adjacent ring pair of every
// plan along such flights must still nest, and its child edge must still lie on the parent's
// triangles.
console.log('3b. the seam in Fly mode (lagged rings, longitude-factor switches)');
{
    const field = (lat, lon) => 1500 + 700 * Math.sin(lat * 97) * Math.cos(lon * 61) + 40 * Math.sin(lat * 900 + lon * 700);
    const triAt = (parent, fi, fj) => {
        const S = parent.segs;
        const i0 = Math.min(S - 1, Math.floor(fi)), j0 = Math.min(S - 1, Math.floor(fj)), ti = fi - i0, tj = fj - j0;
        const h = (i, j) => field((parent.I + i) * parent.cellLat, (parent.J + j) * parent.cellLon);
        const A = h(i0, j0), B = h(i0, j0 + 1), C = h(i0 + 1, j0), D = h(i0 + 1, j0 + 1);
        return ti + tj <= 1 ? A + (B - A) * tj + (C - A) * ti : D + (C - D) * (1 - tj) + (B - D) * (1 - ti);
    };
    let pairs = 0, unnested = 0, worst = 0, plans = 0;
    const factors = new Set();
    let switches = 0;
    for (const [seedLat, lat0] of [[null, 0.2], [44.9, 50.30], [69.0, 71.30], [79.5, 80.70]]) {
        let prev = seedLat == null ? null : planClipmap({ lat: seedLat, lon: 7.3, altKm: 0.3, heightPx: 900 });
        // ~22 km north (and a little east) at 300 m, a plan every ~28 m.
        for (let step = 0; step <= 800; step++) {
            const lat = lat0 + step * 0.00025, lon = 7.3 + step * 0.0002;
            const was = prev?.lonFactor;
            const P = planClipmap({ lat, lon, altKm: 0.3, heightPx: 900, prev });
            if (was != null && was !== P.lonFactor) switches++;
            prev = P; plans++; factors.add(P.lonFactor);
            // check every ~1 km and on the step where the factor switched (the arithmetic is heavy)
            if (step % 40 && !(was != null && was !== P.lonFactor)) continue;
            for (let k = 0; k + 1 < P.levels.length; k++) {
                const child = P.levels[k], parent = P.levels[k + 1];
                pairs++;
                if (!holeFor(parent, child)) { unnested++; continue; }
                const nv = parent.segs + 1, ph = new Float32Array(nv * nv);
                for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++)
                    ph[i * nv + j] = field((parent.I + i) * parent.cellLat, (parent.J + j) * parent.cellLon);
                const { v } = sampleParent(ph, parent, child);
                const cv = child.segs + 1;
                for (let i = 0; i < cv; i++) for (let j = 0; j < cv; j++) {
                    if (!(i === 0 || j === 0 || i === child.segs || j === child.segs)) continue;
                    const fi = (child.I + i) / 2 - parent.I, fj = (child.J + j) / 2 - parent.J;
                    worst = Math.max(worst, Math.abs(v[i * cv + j] - triAt(parent, fi, fj)));
                }
            }
        }
    }
    console.log(`MEASURE terrain_fly_seam_worst_m ${worst.toExponential(2)}`);
    check(switches === 3 && factors.size === 4, `the flights cross all three longitude-factor switches (${switches}; factors ${[...factors].sort().join(', ')})`);
    check(unnested === 0, `every ring nests in its parent along ${plans} Fly-mode plans (${pairs} pairs checked)`);
    check(worst < 2e-3, `and every child edge lies on its parent's triangles (worst ${worst.toExponential(1)} m)`);
}

// ── 4. Water crosses the rings ───────────────────────────────────────────────
console.log('4. water across rings');
{
    const P = planClipmap({ lat: 30.0, lon: 10.0, altKm: 30, heightPx: 900 });
    const child = P.levels[0], parent = P.levels[1];
    const latAxis = (child.latMin + child.latMax) / 2 + child.cellLat * 0.3;
    // A V-valley along the axis, falling EAST: water from the parent's western half runs into the child.
    const elev = (lat, lon) => 2000 + 4e4 * Math.abs(lat - latAxis) - 1500 * (lon - parent.lonMin) / parent.lonSpan;
    const grid = (l) => {
        const nv = l.segs + 1, h = new Float32Array(nv * nv), w = new Float32Array(nv * nv).fill(1);
        for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) {
            h[i * nv + j] = elev(l.latMin + (l.latMax - l.latMin) * i / l.segs, l.lonMin + l.lonSpan * j / l.segs);
        }
        return { h, w, box: { latMin: l.latMin, latMax: l.latMax, lonMin: l.lonMin, lonSpan: l.lonSpan, segs: l.segs } };
    };
    const gp = grid(parent), gc = grid(child);
    const dp = drainageNetwork(gp.h, gp.w, gp.box);
    const alone = drainageNetwork(gc.h, gc.w, gc.box);
    const inflow = parentInflow(dp, parent, child, alone.cellKm2);
    const fed = drainageNetwork(gc.h, gc.w, gc.box, { inflow });
    const entry = (r) => r.segments.filter((s) => s.a[0] === 0).length;
    console.log(`     parent channel cells ${dp.channelCells}; child alone ${alone.channelCells}, with inflow ${fed.channelCells}; entering segments ${entry(alone)} → ${entry(fed)}`);
    check(entry(fed) >= 1, 'with the parent\'s inflow the river is a channel where it ENTERS the inner ring');
    check(entry(alone) === 0, 'control: on its own the inner ring has no channel at its edge (the river would vanish)');
    // Conservation: what the parent hands over equals what crosses, in km².
    const hole = holeFor(parent, child), pv = parent.segs + 1;
    let crossKm2 = 0;
    for (let c = 0; c < pv * pv; c++) {
        const d = dp.downstream[c]; if (d < 0) continue;
        const ic = parent.segs - Math.floor(c / pv), jc = c % pv, id = parent.segs - Math.floor(d / pv), jd = d % pv;
        const inside = (i, j) => i >= hole.i0 && i <= hole.i0 + hole.size && j >= hole.j0 && j <= hole.j0 + hole.size;
        if (!inside(ic, jc) && inside(id, jd)) crossKm2 += dp.acc[c] * dp.cellKm2;
    }
    const handedKm2 = inflow.reduce((s, x) => s + x, 0) * alone.cellKm2;
    check(crossKm2 > 0 && Math.abs(handedKm2 - crossKm2) / crossKm2 < 1e-5, `inflow conserves area (${handedKm2.toFixed(1)} vs ${crossKm2.toFixed(1)} km²)`);
    let same = alone.acc.length === dp.acc.length || true;
    const raw = drainageNetwork(gc.h, gc.w, gc.box, { inflow: null });
    for (let c = 0; c < raw.acc.length; c++) if (raw.acc[c] !== alone.acc[c]) same = false;
    check(same && raw.segments.length === alone.segments.length, 'no inflow ⇒ the kernel\'s own accumulation, bit for bit');
    // The worker's one-job pass chains the same inflow (parent first, then child).
    const batch = runTerrainJob({ kind: 'drainRings', rings: [{ ...gp, plan: parent }, { ...gc, plan: child }] }).result.rings;
    let sameBatch = batch[1].segments.length === fed.segments.length && batch[1].channelCells === fed.channelCells;
    for (let c = 0; c < fed.acc.length; c++) if (batch[1].acc[c] !== fed.acc[c]) sameBatch = false;
    check(sameBatch, 'the worker\'s all-rings drainage job hands on exactly the same inflow');
    const outer = fed.segments.reduce((m, s) => Math.max(m, s.areaInsideKm2), 0);
    check(outer >= crossKm2, 'the inner ring\'s river carries at least the area handed in');
}

// ── 5. Shadow crosses the rings ──────────────────────────────────────────────
console.log('5. shadow across rings');
{
    const P = planClipmap({ lat: 30.0, lon: 10.0, altKm: 30, heightPx: 900 });
    const child = P.levels[0], parent = P.levels[1], S = parent.segs, nv = S + 1;
    const hole = holeFor(parent, child);
    const box = { latMin: parent.latMin, latMax: parent.latMax, lonMin: parent.lonMin, lonSpan: parent.lonSpan, segs: S };
    // Sun low in the WEST at the centre.
    const latC = (box.latMin + box.latMax) / 2, lonC = box.lonMin + box.lonSpan / 2;
    const up = latLonToLocal(latC, lonC);
    const sub = (a, b) => a.map((x, k) => x - b[k]), nrm = (a) => { const m = Math.hypot(...a); return a.map((x) => x / m); };
    const east = nrm(sub(latLonToLocal(latC, lonC + 1e-4), up)), north = nrm(sub(latLonToLocal(latC + 1e-4, lonC), up));
    const alt = 8 * Math.PI / 180, az = 270 * Math.PI / 180;
    const sun = [0, 1, 2].map((k) => Math.cos(alt) * (Math.sin(az) * east[k] + Math.cos(az) * north[k]) + Math.sin(alt) * up[k]);
    check(Math.abs(sunAltAz(sun, latC, lonC).altitudeDeg - 8) < 1e-3, 'test Sun 8° up in the west');
    const h = new Float32Array(nv * nv), w = new Float32Array(nv * nv).fill(1);
    const wallJ = hole.j0 - 4, ridgeJ = hole.j0 + hole.size - 6;
    for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) {
        h[i * nv + j] = 500 + (j === wallJ || j === wallJ - 1 ? 600 : 0) + (j === ridgeJ && i >= hole.i0 + 10 && i <= hole.i0 + hole.size - 10 ? 3000 : 0);
    }
    const ext = externalShadow(h, w, box, sun, hole);
    const own = lightAttributes(h, w, box, sun).shadow;
    const rowMid = hole.i0 + hole.size / 2;
    const at = (arr, j) => arr[rowMid * nv + j];
    check(at(ext, hole.j0 + 1) === 1, 'the wall OUTSIDE the inner ring shades the inner ring\'s western edge');
    check(at(ext, hole.j0 + hole.size + 2) === 0 && at(own, hole.j0 + hole.size + 2) === 1,
        'the inner ring\'s OWN ridge is not an outside occluder (the plain pass shades behind it; this one does not)');
    const g = patchGrid(h, w, box), sa = sunAltAz(sun, latC, lonC);
    const plain = shadowGrid(g, sa), same = shadowGrid(g, sa, { occluders: g.values });
    let ident = plain.mask.length === same.mask.length;
    for (let q = 0; q < plain.mask.length; q++) if (plain.mask[q] !== same.mask[q]) ident = false;
    check(ident, 'shadowGrid with its own ground as occluders is bit-identical to the plain call (Climalytix unchanged)');
    const lb = runTerrainJob({ kind: 'lightRings', sun, rings: [{ h, w, box, hole }] }).result.rings[0];
    check(lb.ext.every((x, q) => x === ext[q]) && lb.shadow.every((x, q) => x === own[q]), 'the worker\'s all-rings light job returns the same shadow and outside shadow');
    const inherited = inheritMask(ext, parent, child);
    check(inherited[(child.segs / 2) * (child.segs + 1) + 2] === 1, 'the child inherits the outside shadow at its own vertices');
}

// ── The camera's floor reads the ground the mesh DRAWS (plan 1.1, sampleLevel) ────────────────
{
    const P = planClipmap({ lat: 46.5, lon: 8.0, altKm: 2, fovDeg: 40, heightPx: 900 });
    const l = P.levels[0], nv = l.segs + 1;
    const h = new Float32Array(nv * nv), w = new Float32Array(nv * nv).fill(1);
    // A plane h = 100 + 7·i + 3·j is reproduced EXACTLY by bilinear interpolation.
    for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) h[i * nv + j] = 100 + 7 * i + 3 * j;
    const at = (fi, fj) => sampleLevel(h, w, l, l.latMin + fi * l.cellLat, l.lonMin + fj * l.cellLon);
    check(Math.abs(at(10, 20) - (100 + 70 + 60)) < 1e-3, 'on a vertex it is that vertex');
    check(Math.abs(at(10.25, 20.5) - (100 + 7 * 10.25 + 3 * 20.5)) < 1e-3, 'between vertices it is bilinear (exact on a plane)');
    check(Math.abs(sampleLevel(h, w, l, l.latMin + 5 * l.cellLat, l.lonMin + 6 * l.cellLon + 360) - (100 + 35 + 18)) < 1e-3,
        'a longitude one turn away reads the same point');
    check(at(-1, 5) === null && at(5, l.segs + 1) === null, 'outside the ring there is no height (null, never 0)');
    w[10 * nv + 21] = 0;
    check(at(10.5, 20.5) === null && at(30, 30) != null, 'a cell touching an unknown vertex has no height');
    // the horizon follows the height above SEA LEVEL, the finest cell the height above the ground
    const a = planClipmap({ lat: 46.5, lon: 8.0, altKm: 0.3, fovDeg: 40, heightPx: 900 });
    const b = planClipmap({ lat: 46.5, lon: 8.0, altKm: 0.3, fovDeg: 40, heightPx: 900, reachAltKm: 3.3 });
    check(a.c0Arcsec === b.c0Arcsec && b.reachDeg > 3 * a.reachDeg && b.levels.length > a.levels.length,
        'a camera 300 m above a 3 km plateau keeps the finest cell of 300 m and the horizon of 3.3 km');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

/**
 * paleo-globe.js — PURE: the planet of 66 million years ago, as the stage draws it.
 *
 * ONE MAP. The land and sea floor are Scotese & Wright's (2018) PaleoDEM at the
 * K–Pg boundary (data/chicxulub/paleodem-66.json.gz, 1° nodes, CC BY 4.0) — the
 * SAME grid the tsunami was run over (scripts/build-chicxulub-tsunami.mjs).
 * Until 2026-12 the globe carried another plate model's continental crust, and
 * the wave was drawn crossing it. A finer (0.2°) grid by the same authors exists
 * and was MEASURED OUT: it differs from this one by 193 m rms and along nearly
 * every coast, so the wave would run over its land again.
 *
 * THE FRAME. The stage's axes at the crater are x east, y up, z south, its
 * bearings those of the page's own plate model at 66 Ma; the map has its own
 * (PALEOMAP). The two are lined up AT THE CRATER, position and compass
 * (`frameOf`), as the tsunami's are. Elsewhere they differ: this model puts the
 * Deccan 407 km from where the page's puts it, which on this map is open sea.
 * So a place drawn ON THE GLOBE stands where the map's own plate model puts it
 * (`placesOn`); distances and arrival times on the page stay with the other.
 *
 * NEAR THE CRATER the map says low land where the rocks say shallow sea; the
 * stage's own sea floor holds there and gives way to the map over
 * tsunami.js JOIN (2.5°–5°), exactly as in the wave run.
 *
 * WHAT IS DRAWN BUT NOT KNOWN (`DISPLAY`, `verified: false`): every colour, the
 * raggedness of the coast below the 111 km grid, the relief's shading (heights
 * ×`reliefX`), how the flooded ground fades after the run's last hour.
 */
import { joinedDepth, waveShow, WAVE_RAMP, DEG_M } from './tsunami.js';
import { azimuthal, toVec } from './paleo-map.js';
import { runupShow } from './scene-model.js';
import { createModel } from '../paleo/rotations.js';
import { FROST_GLSL } from './after.js';

const RAD = Math.PI / 180;

/** Today's place and its plate in the PALEOMAP model. `kind` 'site' = one of the page's own places; 'land' = a name on the map. */
export const PLACES = Object.freeze([
    { key: 'tanis', kind: 'site', label: 'Tanis', latDeg: 46, lonDeg: -103.4, plate: 101 },
    { key: 'deccan', kind: 'site', label: 'Deccan Traps', latDeg: 17.92, lonDeg: 73.66, plate: 501 },
    { key: 'north-america', kind: 'land', label: 'North America', latDeg: 50, lonDeg: -96, plate: 101 },
    { key: 'south-america', kind: 'land', label: 'South America', latDeg: -10, lonDeg: -55, plate: 201 },
    { key: 'africa', kind: 'land', label: 'Africa', latDeg: 8, lonDeg: 20, plate: 701 },
    { key: 'europe', kind: 'land', label: 'Europe', latDeg: 57, lonDeg: 32, plate: 301 },
    { key: 'asia', kind: 'land', label: 'Asia', latDeg: 60, lonDeg: 100, plate: 401 },
    { key: 'india', kind: 'land', label: 'India', latDeg: 24, lonDeg: 79, plate: 501 },
    { key: 'australia', kind: 'land', label: 'Australia', latDeg: -26, lonDeg: 134, plate: 801 },
    { key: 'antarctica', kind: 'land', label: 'Antarctica', latDeg: -80, lonDeg: 60, plate: 802 },
]);

/**
 * How the planet is coloured (linear RGB) and shaded. Display, all of it: the map gives height and nothing else.
 * `sea`: [depth m, r, g, b]; `land`: [height m, r, g, b] in the wet belts, `dry` the same in the dry ones.
 */
export const DISPLAY = Object.freeze({
    snow: '#e8eef6', ice: '#c4d6e6', dead: '#62543f',      // the years after: frozen land, frozen sea, and plants that have died (drawn colours)
    verified: false,
    sea: [[0, 0.130, 0.470, 0.450], [150, 0.070, 0.320, 0.360], [1000, 0.024, 0.150, 0.270], [3000, 0.013, 0.085, 0.185], [6000, 0.008, 0.050, 0.120]],
    land: [[0, 0.115, 0.165, 0.062], [400, 0.110, 0.150, 0.058], [1200, 0.190, 0.165, 0.095], [3000, 0.300, 0.270, 0.225]],
    dry: [[0, 0.290, 0.235, 0.130], [400, 0.285, 0.220, 0.120], [1200, 0.280, 0.205, 0.125], [3000, 0.320, 0.285, 0.235]],
    dryBelt: { latDeg: 25, halfDeg: 13 },        // the subtropics, either side
    reliefX: 18, seaReliefX: 5,                  // the relief's slope in the light, × true
    coastKm: 24, coastLoM: 12, coastHiM: 140,    // the coast's raggedness: noise as high as the ground rises in coastKm, held between two heights
    nearLagS: 350,         // how far ahead of the fine runs' wall the one-degree run's first rise is, close to the crater (measured, tests/chicxulub-wave.mjs)
    frontHours: 0.22, frontInk: 0.8,             // the wave's front: how long the sea stays bright behind it, and how bright
    waveInk: [0.05, 0.19],                       // the sea it has crossed: tinted by the highest water there, low → high
    floodHoldH: 5, floodFadeH: 24, farHoldH: 40, // flooded ground: shown until the run's last hour, then fading
});

/** Stage axes at the crater → the map's axes (ECEF: x at 0° E, z at the pole): 9 numbers, row by row. `turnDeg` = a stage bearing minus the map's. */
export function frameOf(crater, turnDeg) {
    const la = crater.latDeg * RAD, lo = crater.lonDeg * RAD, b = -turnDeg * RAD;     // the stage's north bears −turn on the map
    const U = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)], E = [-Math.sin(lo), Math.cos(lo), 0];
    const N = [U[1] * E[2] - U[2] * E[1], U[2] * E[0] - U[0] * E[2], U[0] * E[1] - U[1] * E[0]];
    const c = Math.cos(b), s = Math.sin(b), m = new Float64Array(9);
    for (let k = 0; k < 3; k++) { m[3 * k] = c * E[k] - s * N[k]; m[3 * k + 1] = U[k]; m[3 * k + 2] = -(c * N[k] + s * E[k]); }
    return { m, crater, turnDeg };
}
/** The frame from the map's own file: where its plate model puts the crater, and how far the block has turned since; `stageShiftDeg` = the same turn in the page's model. */
export function frameFor(dem, today, stageShiftDeg, ageMa = 66) {
    const model = createModel(dem.rotations), at = (la) => model.reconstruct(la, today.lonDeg, dem.meta.craterPlate, ageMa), c = at(today.latDeg), n = at(today.latDeg + 1);
    return frameOf({ latDeg: c.lat, lonDeg: c.lon }, stageShiftDeg - azimuthal(n.lat, n.lon, c.lat, c.lon)[1]);
}
/** (distance°, stage bearing°) → [lat, lon] on the map. */
export function toMap(frame, dDeg, bDeg) {
    const [e, n, u] = toVec(dDeg, bDeg), m = frame.m, x = e, y = u, z = -n;
    const X = m[0] * x + m[1] * y + m[2] * z, Y = m[3] * x + m[4] * y + m[5] * z, Z = m[6] * x + m[7] * y + m[8] * z;
    return [Math.asin(Math.max(-1, Math.min(1, Z))) / RAD, Math.atan2(Y, X) / RAD];
}
/** [lat, lon] on the map → (distance°, stage bearing°). */
export function fromMap(frame, lat, lon) {
    const [d, b] = azimuthal(lat, lon, frame.crater.latDeg, frame.crater.lonDeg);
    return [d, ((b + frame.turnDeg) % 360 + 360) % 360];
}

/** The map's height (m) between its nodes, bilinear — the rule the wave run read it by. */
export function heightAt(dem, lat, lon) {
    const G = dem.meta.grid, y = Math.max(0, Math.min(G.nLat - 1, (G.lat0 - lat) / G.stepDeg)), x = (((lon - G.lon0) % 360) + 360) % 360 / G.stepDeg;
    const i0 = Math.min(G.nLat - 2, Math.floor(y)), j0 = Math.min(G.nLon - 2, Math.floor(x)), fy = y - i0, fx = x - j0, z = dem.z, W = G.nLon;
    return (1 - fy) * ((1 - fx) * z[i0 * W + j0] + fx * z[i0 * W + j0 + 1]) + fy * ((1 - fx) * z[(i0 + 1) * W + j0] + fx * z[(i0 + 1) * W + j0 + 1]);
}

/** A grid (row by row, periodic along a row) read `per` times finer: a cubic B-spline (`smooth`), or Catmull–Rom, which keeps every node's own value. */
export function refine(z, W, H, per, smooth = true) {
    const w = [], nx = W * per, ny = (H - 1) * per + 1;
    for (let k = 0; k <= per; k++) { const t = k / per, t2 = t * t, t3 = t2 * t; w.push(smooth ? [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6]
        : [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2]); }
    const row = new Float32Array(H * nx), v = new Float32Array(nx * ny);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const a = z[j * W + (i + W - 1) % W], b = z[j * W + i], c = z[j * W + (i + 1) % W], d = z[j * W + (i + 2) % W];
        for (let k = 0; k < per; k++) row[j * nx + i * per + k] = w[k][0] * a + w[k][1] * b + w[k][2] * c + w[k][3] * d;
    }
    for (let j = 0; j < ny; j++) {
        const j0 = Math.min(H - 2, Math.floor(j / per)), q = w[j - j0 * per], r = [Math.max(0, j0 - 1), j0, j0 + 1, Math.min(H - 1, j0 + 2)].map((x) => x * nx);
        for (let i = 0; i < nx; i++) v[j * nx + i] = q[0] * row[r[0] + i] + q[1] * row[r[1] + i] + q[2] * row[r[2] + i] + q[3] * row[r[3] + i];
    }
    return { nx, ny, v };
}

/**
 * The field the globe is drawn from, `per` nodes to the map's one: height (m) and its slope east and north (m/m).
 * a cubic B-spline over the map's nodes, so the shading has no 1° facets and a diagonal trench one node wide does not
 * break into a chain of round lakes (`smooth: false` is Catmull–Rom, which passes through every node and does); the
 * stage's own sea floor joined in near the crater. `localDepthM(dDeg, stageBearingDeg)` = the stage's depth there.
 * Rows run north → south from the pole; columns east from the map's first longitude, without the repeated last one.
 */
export function buildField(dem, frame, { per = 4, localDepthM = null, smooth = true } = {}) {
    const G = dem.meta.grid, W0 = G.nLon - 1, z = new Float32Array(W0 * G.nLat);
    for (let j = 0; j < G.nLat; j++) for (let i = 0; i < W0; i++) z[j * W0 + i] = dem.z[j * G.nLon + i];
    const { nx, ny, v: h } = refine(z, W0, G.nLat, per, smooth), step = G.stepDeg / per;
    if (localDepthM) for (let j = 0; j < ny; j++) {
        const lat = G.lat0 - j * step; if (Math.abs(lat - frame.crater.latDeg) > 5.01) continue;
        for (let i = 0; i < nx; i++) {
            const [d, b] = fromMap(frame, lat, G.lon0 + i * step); if (d >= 5) continue;
            h[j * nx + i] = -joinedDepth(d, localDepthM(d, b), -h[j * nx + i]);
        }
    }
    const gE = new Float32Array(nx * ny), gN = new Float32Array(nx * ny), my = 2 * step * DEG_M;
    for (let j = 0; j < ny; j++) {
        const lat = G.lat0 - j * step, mx = my * Math.max(0.05, Math.cos(lat * RAD)), up = Math.max(0, j - 1) * nx, dn = Math.min(ny - 1, j + 1) * nx, own = j * nx;
        for (let i = 0; i < nx; i++) { gE[own + i] = (h[own + (i + 1) % nx] - h[own + (i + nx - 1) % nx]) / mx; gN[own + i] = (h[up + i] - h[dn + i]) / my; }
    }
    return { nx, ny, stepDeg: step, lat0: G.lat0, lon0: G.lon0, h, gE, gN };
}
/** The field's own height (m) at a point, bilinear (what the shader's texture read gives). */
export function fieldHeight(f, lat, lon) {
    const y = Math.max(0, Math.min(f.ny - 1, (f.lat0 - lat) / f.stepDeg)), x = (((lon - f.lon0) % 360) + 360) % 360 / f.stepDeg;
    const j = Math.min(f.ny - 2, Math.floor(y)), i = Math.floor(x) % f.nx, i1 = (i + 1) % f.nx, v = y - j, u = x - Math.floor(x);
    return (1 - v) * ((1 - u) * f.h[j * f.nx + i] + u * f.h[j * f.nx + i1]) + v * ((1 - u) * f.h[(j + 1) * f.nx + i] + u * f.h[(j + 1) * f.nx + i1]);
}

/** The named places where the map's own plate model puts them: [{ key, kind, label, dDeg, bDeg, latDeg, lonDeg, heightM }]. */
export function placesOn(dem, frame, ageMa = 66) {
    const model = createModel(dem.rotations);
    return PLACES.map((p) => {
        const r = model.reconstruct(p.latDeg, p.lonDeg, p.plate, ageMa); if (!r) return null;
        const [dDeg, bDeg] = fromMap(frame, r.lat, r.lon);
        return { key: p.key, kind: p.kind, label: p.label, dDeg, bDeg, latDeg: r.lat, lonDeg: r.lon, heightM: heightAt(dem, r.lat, r.lon) };
    }).filter(Boolean);
}

/** 0–1: how much a latitude belongs to the dry belts (display). */
export function dryness(latDeg) { const b = DISPLAY.dryBelt, x = Math.max(0, 1 - Math.abs(Math.abs(latDeg) - b.latDeg) / b.halfDeg); return x * x * (3 - 2 * x); }
function ramp(stops, x) {
    let c = stops[0].slice(1);
    for (let i = 1; i < stops.length; i++) { const f = Math.max(0, Math.min(1, (x - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]))); c = c.map((v, k) => v + (stops[i][k + 1] - v) * f); }
    return c;
}
/** The planet's colour (linear RGB) at a height and latitude, before light and air. */
export function planetRgb(heightM, latDeg) {
    if (heightM <= 0) return ramp(DISPLAY.sea, -heightM);
    const a = ramp(DISPLAY.land, heightM), b = ramp(DISPLAY.dry, heightM), d = dryness(latDeg);
    return a.map((v, k) => v + (b[k] - v) * d);
}

/**
 * The run's arrival times and heights ready to be read BETWEEN its 1° cells: a cell of land has neither, and a
 * smooth read beside a coast would mix 'never' into the sea's own time. So each land cell takes the mean of its sea
 * neighbours, `passes` cells deep; where the wave is drawn is decided by the map's own coast, never by these. Then both
 * are read `per` times finer, so a front is a curve and not the grid's corners.
 * → { nx, ny, latS, lon0, stepDeg, hours: Float32Array (NEVER_H = not reached), show: Float32Array (0–1) }, cells as the run's
 */
export const NEVER_H = 999;
export function waveField(run, { passes = 5, per = 4 } = {}) {
    const { nx, ny } = run, n = nx * ny, hours = new Float32Array(n).fill(NEVER_H), show = new Float32Array(n);
    let have = new Uint8Array(n);
    for (let c = 0; c < n; c++) if (run.depthM[c] > 0) { have[c] = 1; if (run.arriveS[c] < Infinity) { hours[c] = run.arriveS[c] / 3600; show[c] = waveShow(run.maxM[c]); } }
    for (let p = 0; p < passes; p++) {
        const next = have.slice();
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
            const c = j * nx + i; if (have[c]) continue;
            let k = 0, h = 0, s = 0;
            for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const jj = j + a; if (jj < 0 || jj >= ny) continue; const q = jj * nx + (i + b + nx) % nx; if (have[q] && hours[q] < NEVER_H) { k++; h += hours[q]; s += show[q]; } }
            if (k) { hours[c] = h / k; show[c] = s / k; next[c] = 1; }
        }
        have = next;
    }
    if (per === 1) return { nx, ny, latS: run.latS, lon0: run.lon0, stepDeg: run.stepDeg, hours, show };
    const h = refine(hours, nx, ny, per), s = refine(show, nx, ny, per), step = run.stepDeg / per, off = (run.stepDeg - step) / 2;
    return { nx: h.nx, ny: h.ny, latS: run.latS + off, lon0: run.lon0 + off, stepDeg: step, hours: h.v, show: s.v };
}
/** How the sea is painted `ageH` hours after the wave reached it: [opacity, whiteness] (display; nothing before it arrives). */
export function waveInk(ageH, show) {
    if (ageH <= 0) return [0, 0];
    const f = Math.exp(-ageH / DISPLAY.frontHours), a = DISPLAY.waveInk[0] + (DISPLAY.waveInk[1] - DISPLAY.waveInk[0]) * show;
    return [a + (DISPLAY.frontInk - a) * f, 0.55 * f];
}

/**
 * The flooded ground near the crater, by bearing: the run-up lines that came straight from the source, 3° apart,
 * read between neighbours whose shores stand within `joinDeg` of each other (a jump there is a headland or a strait,
 * and is left as one). → Float32Array of [shore°, far end°, arrival h, strength] × n bearings (far end 0 = none).
 */
export function floodByBearing(sites, turnDeg, { n = 720, joinDeg = 1.5, lineDeg = 3 } = {}) {
    const L = (sites ?? []).filter((s) => s.direct && s.arriveS !== null && s.inlandKm > 0).map((s) => ({ b: ((s.b0 + turnDeg) % 360 + 360) % 360, v: [s.d0, s.d1, s.arriveS / 3600, runupShow(s.runupM)] })).sort((a, b) => a.b - b.b);
    const out = new Float32Array(4 * n); if (!L.length) return out;
    for (let k = 0; k < n; k++) {
        const b = (k + 0.5) * 360 / n; let i1 = L.findIndex((l) => l.b >= b); if (i1 < 0) i1 = 0;
        const A = L[(i1 + L.length - 1) % L.length], B = L[i1], gA = ((b - A.b) % 360 + 360) % 360, gB = ((B.b - b) % 360 + 360) % 360;
        const near = gA < gB ? A : B, close = Math.min(gA, gB) <= lineDeg / 2 + 1e-9;
        const v = gA + gB <= lineDeg + 0.01 && Math.abs(A.v[0] - B.v[0]) <= joinDeg ? A.v.map((x, q) => x + (B.v[q] - x) * gA / (gA + gB)) : close ? near.v : [0, 0, 0, 0];
        out.set(v, 4 * k);
    }
    return out;
}
/** 0–1: how strongly flooded ground is drawn at `h` hours, for a run that ended at `holdH` (the draining is not modelled: a plain fade). */
export function floodInk(h, holdH = DISPLAY.floodHoldH) { return h <= holdH ? 1 : Math.max(0, 1 - (h - holdH) / DISPLAY.floodFadeH); }

/** Is a place at unit direction `n` (from the Earth's centre) on the side of the planet a camera at `cam` (same origin, km) can see? */
export function inSight(n, cam, radiusKm) { return n[0] * cam[0] + n[1] * cam[1] + n[2] * cam[2] > radiusKm; }
/** Which labels to print: boxes [{ x, y, w, h, rank }] (px, centred), best rank first; one that would overlap a printed one is left out. */
export function declutter(boxes, padPx = 3) {
    const order = boxes.map((b, i) => i).sort((a, b) => boxes[a].rank - boxes[b].rank || a - b), kept = [], out = new Array(boxes.length).fill(false);
    for (const i of order) {
        const a = boxes[i];
        if (kept.some((b) => Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * padPx && Math.abs(a.y - b.y) * 2 < a.h + b.h + 2 * padPx)) continue;
        kept.push(a); out[i] = true;
    }
    return out;
}

const F = (x) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };
const V = (c) => `vec3(${c.map(F).join(', ')})`;
const glRamp = (name, stops) => `vec3 ${name}(float x) { vec3 c = ${V(stops[0].slice(1))};${stops.slice(1).map((s, i) => ` c = mix(c, ${V(s.slice(1))}, clamp((x - ${F(stops[i][0])}) / ${F(s[0] - stops[i][0])}, 0.0, 1.0));`).join('')} return c; }`;
const lin = (hex) => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return +(v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).toFixed(5); });

/**
 * The same planet for the GPU. `pgLook(P, …)` takes a point's direction from the Earth's centre (stage axes) and gives
 * the colour, whether it is sea, and the relief's normal. Needs stage-air.js NOISE_GLSL (chxFbm). The numbers are
 * DISPLAY's and the frame's; the gate reads them back out of this text.
 */
export const PLANET_GLSL = /* glsl */`
#ifndef PG_OCT
#define PG_OCT 5      // octaves of the coast's raggedness; a software renderer gets fewer
#endif
uniform sampler2D uPgMap; uniform sampler2D uPgWave; uniform sampler2D uPgFlood; uniform mat3 uPgFrame;
uniform float uPgReady; uniform float uPgOn; uniform float uPgWaveOn; uniform float uPgHours; uniform float uPgFloodInk; uniform vec2 uPgNear;
uniform vec4 uPgMapGrid; uniform vec4 uPgWaveGrid;
uniform sampler2D uPgZone; uniform vec2 uPgYears;      // the years after (after.js): temperatures by latitude; x: whether there is frost to draw, y: how much of the green has died
${FROST_GLSL}
${glRamp('pgSea', DISPLAY.sea)}
${glRamp('pgWet', DISPLAY.land)}
${glRamp('pgDry', DISPLAY.dry)}
float pgDryness(float lat) { float x = max(0.0, 1.0 - abs(abs(lat) - ${F(DISPLAY.dryBelt.latDeg)}) / ${F(DISPLAY.dryBelt.halfDeg)}); return x * x * (3.0 - 2.0 * x); }
vec2 pgLatLon(vec3 n) { vec3 q = uPgFrame * n; return vec2(asin(clamp(q.z, -1.0, 1.0)), atan(q.y, q.x)) * 57.29577951; }
// a read at a texel's centre is that node: rows from the north pole (map) or the first row's southern edge (wave)
vec4 pgMapAt(vec2 ll) { return textureLod(uPgMap, vec2(((ll.y - uPgMapGrid.y) / uPgMapGrid.z + 0.5) / uPgMapGrid.w, ((uPgMapGrid.x - ll.x) / uPgMapGrid.z + 0.5) / (180.0 / uPgMapGrid.z + 1.0)), 0.0); }
// the sea the computed wave has crossed: x = opacity, y = whiteness, z = how high it stood there (0–1)
vec3 pgWaveAt(vec2 ll, float lagH) {
    float v = (ll.x - uPgWaveGrid.x) / uPgWaveGrid.z / uPgWaveGrid.w; if (v < 0.0 || v > 1.0) return vec3(0.0);
    vec4 t = textureLod(uPgWave, vec2(fract((ll.y - uPgWaveGrid.y) / 360.0), v), 0.0);
    float age = uPgHours - t.r - lagH; if (age <= 0.0) return vec3(0.0, 0.0, t.g);
    float f = exp(-age / ${F(DISPLAY.frontHours)}), a = mix(${F(DISPLAY.waveInk[0])}, ${F(DISPLAY.waveInk[1])}, t.g);
    return vec3(mix(a, ${F(DISPLAY.frontInk)}, f), 0.55 * f, t.g);
}
// the planet's run has cells of a degree: its first rise runs one or two of them ahead of the wall the fine runs round the crater have
// (measured where they meet, 350–500 km out: 250–450 s early). Taken off near the crater, dying out by 1500 km.
float pgLag(vec3 n) { return ${F(DISPLAY.nearLagS / 3600)} * (1.0 - smoothstep(500.0, 1500.0, acos(clamp(n.y, -1.0, 1.0)) * 6371.0)); }
// close to the crater the wave is not paint but the sea itself (stage-wave.js): the paint starts where that scene ends (x: km out; y: how much of this holds)
float pgOutside(vec3 n) { return mix(1.0, smoothstep(uPgNear.x - 45.0, uPgNear.x, acos(clamp(n.y, -1.0, 1.0)) * 6371.0), uPgNear.y); }
vec3 pgWaveRgb(float s) { return s < 0.5 ? mix(${V(lin(WAVE_RAMP[0]))}, ${V(lin(WAVE_RAMP[1]))}, s * 2.0) : mix(${V(lin(WAVE_RAMP[1]))}, ${V(lin(WAVE_RAMP[2]))}, s * 2.0 - 1.0); }
// on the globe the ramp stops at its middle, a pale sea-colour: its far end is a yellow made for the flat map's dark ground
vec3 pgWavePaint(vec3 w) { return mix(pgWaveRgb(min(w.z, 0.5)), vec3(1.0), w.y); }
float pgLocalH = 0.0; float pgLocalW = 0.0;      // a finer piece of the planet may say what the ground is doing below the grid (stage-climb.js: the shore the reader stood on)
struct PgLook { vec3 rgb; float sea; vec3 normal; float wave; };
PgLook pgLook(vec3 n) {
    PgLook o; vec2 ll = pgLatLon(n); vec4 t = pgMapAt(ll);
    // the coast's raggedness below the grid (invented): noise as high as the ground rises over a couple of dozen km
    float amp = clamp(length(t.gb) * ${F(DISPLAY.coastKm * 1000)}, ${F(DISPLAY.coastLoM)}, ${F(DISPLAY.coastHiM)});
    float h = t.r * 1000.0 + amp * 2.6 * (chxFbm(n * 190.0, PG_OCT) - 0.5);
    h = mix(h, pgLocalH, pgLocalW);
    o.sea = h > 0.0 ? 0.0 : 1.0;
    vec3 land = mix(pgWet(h), pgDry(h), pgDryness(ll.x)) * (0.82 + 0.36 * chxFbm(n * 60.0 + 5.0, PG_OCT - 2));
    o.rgb = o.sea > 0.5 ? pgSea(-h) : land;
    if (uPgYears.y > 0.0 && o.sea < 0.5) { float g0 = max(0.0, o.rgb.g - 0.62 * max(o.rgb.r, o.rgb.b)); o.rgb = mix(o.rgb, ${V(lin(DISPLAY.dead))} * (0.75 + 0.5 * chxFbm(n * 34.0 + 9.0, PG_OCT - 2)), uPgYears.y * clamp(g0 * 14.0 + 0.55, 0.0, 1.0)); }
    if (uPgYears.x > 0.5) {
        // frozen ground is drawn white, thinly and broken where it is only just frozen (drawn; how frozen is the kernel's)
        float fr = afFrost(textureLod(uPgZone, vec2(0.5, (ll.x + 90.0) / 180.0), 0.0), max(0.0, h) / 1000.0, 1.0 - o.sea), rag = chxFbm(n * 74.0 + 21.0, PG_OCT - 2);
        fr = smoothstep(0.0, 1.0, clamp(fr * 1.7 - 0.7 * rag, 0.0, 1.0)); vec3 white = o.sea > 0.5 ? ${V(lin(DISPLAY.ice))} : ${V(lin(DISPLAY.snow))};
        o.rgb = mix(o.rgb, white * (0.86 + 0.28 * rag), fr * (o.sea > 0.5 ? 0.82 : 0.93));
    }
    // the relief leans the light: true slopes × the display's factor
    vec3 q = uPgFrame * n, e = vec3(-q.y, q.x, 0.0); e /= max(length(e), 1e-4); vec3 no = cross(q, e);
    float x = o.sea > 0.5 ? ${F(DISPLAY.seaReliefX)} : ${F(DISPLAY.reliefX)};
    vec3 g = (e * t.g + no * t.b) * x; float gl = length(g); g *= min(1.0, 0.9 / max(gl, 1e-4));
    o.normal = normalize(n - g * uPgFrame);               // (a row vector times the frame turns it back into the stage's axes)
    o.wave = 0.0;
    if (uPgOn < 0.5) { o.rgb = ${V([0.0116, 0.0685, 0.1559])}; o.normal = n; }        // the continents switched off: plain ocean
    if (uPgWaveOn > 0.0) {
        if (o.sea > 0.5) { vec3 w = pgWaveAt(ll, pgLag(n)); w.x *= pgOutside(n); o.rgb = mix(o.rgb, pgWavePaint(w), w.x * uPgWaveOn); o.wave = w.x * uPgWaveOn; }
        else if (uPgFloodInk > 0.0 && uPgOn > 0.5) {
            // ground the wave went over: between the old shore and where the run-up line of this bearing stopped
            float d = acos(clamp(n.y, -1.0, 1.0)) * 57.29577951, b = atan(n.x, 1e-7 - n.z) / 6.28318531;      // (never atan(0, 0), which a GPU may answer with anything)
            vec4 f = textureLod(uPgFlood, vec2(fract(b), 0.5), 0.0);
            float wet = f.g > 0.0 && d > f.r - 1.5 ? smoothstep(0.0, 0.35, f.g - d) * smoothstep(0.0, 0.35, uPgHours - f.b) : 0.0;
            o.rgb = mix(o.rgb, ${V([0.045, 0.150, 0.165])}, (0.55 + 0.35 * f.a) * wet * uPgFloodInk * uPgWaveOn);
        }
    }
    return o;
}`;

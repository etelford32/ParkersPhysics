/**
 * polar.js — Mercury's poles: where the Sun never reaches, and how much of the solar day it does (PURE).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * MERCURY_MESSENGER_PLAN.md M5. The poles are where a lander finds permanent cold and, in the
 * radar-bright craters, water ice — and where the equirectangular grid the rest of the page uses
 * degenerates (its columns meet). So the poles get their OWN grid:
 *
 *   POLAR STEREOGRAPHIC caps, true scale at the pole (the projection USGS's polar mosaics use),
 *   one per pole, heights resampled from the SAME USGS DEM v2 the globe uses (its 64 px/° COG,
 *   665 m) by `scripts/build-mercury-polar.mjs`. On a sphere the projection is algebraic:
 *       north: x = 2R·y/(1+z),  y = −2R·x/(1+z)      south: x = 2R·y/(1−z),  y = 2R·x/(1−z)
 *   for the body-frame unit vector (x → 0° E, y → 90° E, z → north) — GDAL's polar stereographic
 *   with central meridian 0° and scale 1 at the pole. Its local scale factor is 2/(1 + |sin φ|).
 *
 * The SHADOW GEOMETRY is shadow.js's march (`marchWith`), run over this grid instead of the
 * equirectangular one — one horizon law for the whole page. For each node the Sun is walked
 * through every hour angle (1°): the horizon toward where the Sun then stands is marched with a
 * floor of e − a_max and a ceiling of e + a_max (a_max the largest solar radius seen from
 * Mercury plus the Sun's 2′ of declination), which decides the visible share of the disc exactly
 * while letting most marches stop within a step or two. The solar day (176 d, the 3:2 lock)
 * then says how long the Sun spends at each hour angle at that longitude.
 *
 *   PERMANENT SHADOW  no part of the disc is ever above the terrain, with the Sun raised by its
 *                     full declination — a CONSERVATIVE test: a cell is called permanently dark
 *                     only if it stays dark under the most favourable Sun.
 *   SUNLIT FRACTION   the share of the solar day, weighted by how much of the disc is visible,
 *                     that the cell is in sunlight (level ground; the cell's own slope is not in it).
 *
 * LIMITS (each said where the result is shown): the DEM's 665 m posting — a permanently dark crater
 * smaller than ~2 km is missed, and the floors of small dark craters are exactly the cold traps
 * that matter for ice; the south polar DEM is poorer than the north (MESSENGER's orbit was
 * eccentric with periapsis in the north); terrain beyond the cap's edge does not cast shadow in;
 * one Sun direction per instant, no scattered light, no thermal model (M4's column is a separate
 * step). Published permanent-shadow maps (MLA-based) are the gate this map still owes.
 *
 * Node gate: tests/mercury-polar.mjs.
 */

import { R_SURFACE_KM } from './surface.js';
import { marchWith, enu, sunAt } from './shadow.js';
import { sunAtMeanAnomaly, discVisibleFraction } from './thermal.js';

const DEG = Math.PI / 180;
export const R_M = R_SURFACE_KM * 1000;

/** Grid and sweep choices. Display / budget choices, not physics. */
export const POLAR = Object.freeze({
    capDeg: 72,            // the height grid reaches 18° from the pole (marches start ≤ 10°)
    mapDeg: 80,            // the computed map: within 10° of the pole
    heightCellM: 500,      // height grid posting (the DEM's own 665 m, a little oversampled)
    mapCellM: 1000,        // map posting (permanent shadow, sunlit fraction, imagery)
    hStepDeg: 1,           // hour-angle step of the sweep
    daySteps: 720,         // samples of the solar day, uniform in time
    aMaxDeg: 0.9,          // the largest solar radius seen from Mercury (0.87° at perihelion), rounded up
    declMaxDeg: 0.034,     // Mercury's obliquity, 2.04′ — the Sun's declination never exceeds it
    block: 32,             // nodes per block of the local height bound
    mosaicRadiusM: 2440000,   // the USGS polar mosaics' own projection sphere (read from their GeoKeys)
});

// ── The projection ───────────────────────────────────────────────────────────

/** Stereographic metres (x, y) of a body-frame unit vector, for pole +1 (north) or −1 (south). */
export function stereoOfDir(pole, x, y, z, R = R_M) {
    const d = pole > 0 ? 1 + z : 1 - z;
    const k = 2 * R / d;
    return pole > 0 ? [k * y, -k * x] : [k * y, k * x];
}

/** Stereographic metres of (lat, lon) in degrees. */
export function stereoForward(pole, latDeg, lonDeg, R = R_M) {
    const φ = latDeg * DEG, λ = lonDeg * DEG;
    return stereoOfDir(pole, Math.cos(φ) * Math.cos(λ), Math.cos(φ) * Math.sin(λ), Math.sin(φ), R);
}

/** (lat, lon) in degrees of stereographic metres. */
export function stereoInverse(pole, xs, ys, R = R_M) {
    const rho = Math.hypot(xs, ys), c = 2 * Math.atan(rho / (2 * R));      // angle from the pole
    const lat = pole * (90 - c / DEG);
    const lon = rho === 0 ? 0 : Math.atan2(xs, pole > 0 ? -ys : ys) / DEG;
    return { lat, lon };
}

/** Local scale factor (map metres per ground metre) at latitude φ. */
export const stereoScale = (latDeg) => 2 / (1 + Math.abs(Math.sin(latDeg * DEG)));

// ── A polar grid ─────────────────────────────────────────────────────────────

/**
 * A square grid of n × n NODES centred on the pole, `cell` metres apart; node (i, j) stands at
 * x = (i − (n−1)/2)·cell, y = ((n−1)/2 − j)·cell (rows north-up in the map, i.e. row 0 at +y).
 */
export function gridGeometry(pole, capDeg, cell, R = R_M) {
    const rhoMax = 2 * R * Math.tan((90 - Math.abs(capDeg)) * DEG / 2);
    const half = Math.ceil(rhoMax / cell);
    return { pole, cell, n: 2 * half + 1, half, R, capDeg };
}

/** Node coordinates (m) and their lat/lon. */
export function nodeXY(G, i, j) { return [(i - G.half) * G.cell, (G.half - j) * G.cell]; }

/** Bilinear height (m) at stereographic (xs, ys); outside the grid, null. */
export function heightAtXY(G, xs, ys) {
    const fi = xs / G.cell + G.half, fj = G.half - ys / G.cell;
    if (!(fi >= 0 && fj >= 0 && fi <= G.n - 1 && fj <= G.n - 1)) return null;
    const i0 = Math.min(Math.floor(fi), G.n - 2), j0 = Math.min(Math.floor(fj), G.n - 2), u = fi - i0, v = fj - j0;
    const Z = G.z, n = G.n, a = j0 * n + i0, b = a + n;
    return (Z[a] * (1 - u) + Z[a + 1] * u) * (1 - v) + (Z[b] * (1 - u) + Z[b + 1] * u) * v;
}

/** Below anything: a sample off the cap never raises a horizon (counted in `G.offGrid`). */
const OFF_GRID = -1e9;

/** The march's sampler: height at a body-frame unit vector. */
export function polarHeightAtDir(G, x, y, z) {
    const d = G.pole > 0 ? 1 + z : 1 - z;
    const k = 2 * G.R / d;
    const xs = k * y, ys = G.pole > 0 ? -k * x : k * x;
    const fi = xs / G.cell + G.half, fj = G.half - ys / G.cell;
    if (!(fi >= 0 && fj >= 0 && fi <= G.n - 1 && fj <= G.n - 1)) { G.offGrid++; return OFF_GRID; }
    const i0 = Math.min(fi | 0, G.n - 2), j0 = Math.min(fj | 0, G.n - 2), u = fi - i0, v = fj - j0;
    const Z = G.z, n = G.n, a = j0 * n + i0, b = a + n;
    return (Z[a] * (1 - u) + Z[a + 1] * u) * (1 - v) + (Z[b] * (1 - u) + Z[b + 1] * u) * v;
}

/**
 * The local bound: the highest node within ±2 blocks of each block, and the arc within which it
 * is guaranteed — 2 blocks of map distance, turned into ground arc through the cap's LARGEST
 * scale factor (so the guarantee never overreaches).
 */
export function blockBounds(G) {
    if (G._bounds) return G._bounds;
    const B = POLAR.block, nb = Math.ceil(G.n / B);
    const bm = new Float64Array(nb * nb).fill(-Infinity);
    let zMax = -Infinity;
    for (let j = 0; j < G.n; j++) for (let i = 0; i < G.n; i++) {
        const z = G.z[j * G.n + i], k = ((j / B) | 0) * nb + ((i / B) | 0);
        if (z > bm[k]) bm[k] = z;
        if (z > zMax) zMax = z;
    }
    const nm = new Float64Array(nb * nb);
    for (let by = 0; by < nb; by++) for (let bx = 0; bx < nb; bx++) {
        let m = -Infinity;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const yy = by + dy, xx = bx + dx;
            if (yy >= 0 && yy < nb && xx >= 0 && xx < nb) m = Math.max(m, bm[yy * nb + xx]);
        }
        nm[by * nb + bx] = m;
    }
    const kMax = stereoScale(G.capDeg);
    const theta = 2 * B * G.cell / (G.R * kMax);
    const b = { B, nb, nm, zMax, theta };
    Object.defineProperty(G, '_bounds', { value: b, enumerable: false });
    return b;
}

/** Height (m) at (lat, lon). */
export function polarElevationAt(G, latDeg, lonDeg) {
    const [x, y] = stereoForward(G.pole, latDeg, lonDeg, G.R);
    return heightAtXY(G, x, y);
}

/**
 * The terrain's elevation angle (rad) from the ground at (lat, lon) toward azimuth az (deg),
 * clamped to [floor, ceil] (see shadow.js marchWith).
 */
export function polarHorizon(G, latDeg, lonDeg, azDeg, { floor = -Math.PI / 2, ceil = Infinity, stats = null } = {}) {
    const { P, E, N } = enu(latDeg, lonDeg), a = azDeg * DEG, ca = Math.cos(a), sa = Math.sin(a);
    const T = [ca * N[0] + sa * E[0], ca * N[1] + sa * E[1], ca * N[2] + sa * E[2]];
    const bnd = blockBounds(G);
    const [xs, ys] = stereoOfDir(G.pole, P[0], P[1], P[2], G.R);
    const h0 = heightAtXY(G, xs, ys);
    const bi = Math.floor((xs / G.cell + G.half) / bnd.B), bj = Math.floor((G.half - ys / G.cell) / bnd.B);
    const near = bnd.nm[Math.min(bnd.nb - 1, Math.max(0, bj)) * bnd.nb + Math.min(bnd.nb - 1, Math.max(0, bi))];
    return marchWith(polarHeightAtDir, G, P, T, h0, {
        floor, ceil, dTheta: G.cell / G.R / stereoScale(G.capDeg) * 0.999,
        zMax: bnd.zMax, RnearMax: R_M + near, nearTheta: bnd.theta, stats,
    });
}

// ── The solar day ────────────────────────────────────────────────────────────

/**
 * The solar day sampled uniformly in TIME (shadow.js siteSunDay's samples): subsolar longitude
 * and solar angular radius at each of `steps` instants from a perihelion with λ☉ = 0° E.
 */
export function solarDayTable(steps = POLAR.daySteps) {
    const lonSS = new Float64Array(steps), a = new Float64Array(steps);
    for (let s = 0; s < steps; s++) {
        const M2 = 4 * Math.PI * s / steps;
        const row = sunAtMeanAnomaly(M2 % (2 * Math.PI));
        lonSS[s] = (((row.nuDeg - 1.5 * M2 / DEG) % 360) + 360) % 360;
        a[s] = row.angRadius;
    }
    return { steps, lonSS, a };
}

/**
 * One node's Sun. For every hour angle h (step POLAR.hStepDeg) the Sun's elevation e(h) and
 * azimuth come from shadow.js sunAt; the terrain toward that azimuth is marched once, clamped to
 * [e − m, e + m] with m = a_max + the declination margin (exact for the visibility below). Then:
 *   sunlit   Σ over the day's samples of discVisibleFraction(e − H, a) / steps (H interpolated in h)
 *   psr      every sample dark with the Sun raised by its full declination
 * Returns also `maxVisible` (the largest visible share under the raised Sun).
 */
export function nodeSun(G, latDeg, lonDeg, day, { hStepDeg = POLAR.hStepDeg, stats = null, earlyPsr = false } = {}) {
    const nh = Math.round(360 / hStepDeg);
    const H = new Float64Array(nh), E = new Float64Array(nh);
    const m = (POLAR.aMaxDeg + POLAR.declMaxDeg) * DEG, dec = POLAR.declMaxDeg * DEG;
    // Highest Sun first: if the only question is "is it ever lit", the first visible h answers it.
    const order = [];
    for (let k = 0; k < nh; k++) order.push(k);
    const ePre = order.map((k) => sunAt(latDeg, lonDeg, lonDeg + k * hStepDeg));
    order.sort((p, q) => ePre[q].e - ePre[p].e);
    let lit = false;
    for (const k of order) {
        const { e, az } = ePre[k];
        E[k] = e;
        H[k] = polarHorizon(G, latDeg, lonDeg, az / DEG, { floor: e - m, ceil: e + m, stats });
        if (!lit && discVisibleFraction(e + dec - H[k], POLAR.aMaxDeg * DEG) > 0) {
            lit = true;
            if (earlyPsr) return { psr: false, sunlit: NaN, maxVisible: NaN };
        }
    }
    let sum = 0, maxV = 0;
    for (let s = 0; s < day.steps; s++) {
        let f = ((day.lonSS[s] - lonDeg) / hStepDeg) % nh; if (f < 0) f += nh;
        const k0 = Math.floor(f) % nh, k1 = (k0 + 1) % nh, t = f - Math.floor(f);
        const Hs = H[k0] * (1 - t) + H[k1] * t;
        const e = sunAt(latDeg, lonDeg, day.lonSS[s]).e;
        sum += discVisibleFraction(e - Hs, day.a[s]);
        const vr = discVisibleFraction(e + dec - Hs, day.a[s]);
        if (vr > maxV) maxV = vr;
    }
    return { psr: !lit && maxV === 0, sunlit: sum / day.steps, maxVisible: maxV };
}

// ── The baked map ────────────────────────────────────────────────────────────

/**
 * The shipped map of one pole (decodePolar): n × n cells `cell` m apart, rows north-up in the map;
 * layers `elev` (Int16, m; −32768 off the map), `sunlit` (Uint8: 0 ⇔ permanent shadow, else
 * 1..255 ≈ sunlit fraction × 255, never rounded down to 0), `image` (Uint8, the 250 m polar
 * MDIS basemap box-meaned to the cell; 0 = no image) and `flags` (bit 0: the DEM is a planar
 * interpolation around the cell — no measured relief, so no shadow claim).
 */
export const SUNLIT_SCALE = 255;
export function encodeSunlit(psr, frac) {
    if (psr) return 0;
    return Math.max(1, Math.min(255, Math.round(frac * SUNLIT_SCALE)));
}
export function decodeSunlit(v) { return v === 0 ? { psr: true, frac: 0 } : { psr: false, frac: v / SUNLIT_SCALE }; }

/** Decode a shipped pole: header JSON (meta) + raw bytes (elev Int16 LE, sunlit, image, flags). */
export function decodePolar(meta, u8) {
    const n = meta.n, nn = n * n;
    if (u8.length !== nn * 5) throw new Error(`polar ${meta.pole}: ${u8.length} bytes, expected ${nn * 5}`);
    const elev = new Int16Array(nn), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (let k = 0; k < nn; k++) elev[k] = dv.getInt16(2 * k, true);
    return {
        pole: meta.pole === 'north' ? 1 : -1, n, cell: meta.cellM, half: (n - 1) / 2, R: meta.radiusM, mapDeg: meta.mapDeg,
        elev, sunlit: u8.subarray(2 * nn, 3 * nn), image: u8.subarray(3 * nn, 4 * nn), flags: u8.subarray(4 * nn, 5 * nn),
    };
}
export const ELEV_NONE = -32768;

/** The map cell under (lat, lon), or null outside. */
export function mapCellAt(Mp, latDeg, lonDeg) {
    if (Mp.pole * latDeg < Mp.mapDeg) return null;
    const [x, y] = stereoForward(Mp.pole, latDeg, lonDeg, Mp.R);
    const i = Math.round(x / Mp.cell + Mp.half), j = Math.round(Mp.half - y / Mp.cell);
    if (i < 0 || j < 0 || i >= Mp.n || j >= Mp.n) return null;
    const k = j * Mp.n + i;
    if (Mp.elev[k] === ELEV_NONE) return null;
    return { i, j, k, elevM: Mp.elev[k], ...decodeSunlit(Mp.sunlit[k]), image: Mp.image[k], interpolated: (Mp.flags[k] & 1) === 1 };
}

/** The cell under map pixel (i, j) with its lat/lon. */
export function mapCellIJ(Mp, i, j) {
    if (i < 0 || j < 0 || i >= Mp.n || j >= Mp.n) return null;
    const k = j * Mp.n + i;
    if (Mp.elev[k] === ELEV_NONE) return null;
    const { lat, lon } = stereoInverse(Mp.pole, (i - Mp.half) * Mp.cell, (Mp.half - j) * Mp.cell, Mp.R);
    return { i, j, k, lat, lon, elevM: Mp.elev[k], ...decodeSunlit(Mp.sunlit[k]), image: Mp.image[k], interpolated: (Mp.flags[k] & 1) === 1 };
}

/**
 * Areas (km²): the ground area of each map cell is cell² / k² (k the stereographic scale factor at
 * the cell). Returns, poleward of each latitude in `bands`: the mapped area, the permanently dark
 * area on MEASURED relief (`psrKm2`) and separately where the DEM is interpolated (`psrInterpKm2`,
 * not claimed), the interpolated area, and the area-weighted mean sunlit fraction.
 */
export function polarStats(Mp, bands = [80, 85, 88]) {
    const out = bands.map((b) => ({ latDeg: b, areaKm2: 0, psrKm2: 0, sunlitMean: 0, interpKm2: 0, psrInterpKm2: 0 }));
    const c2 = (Mp.cell / 1000) ** 2;
    for (let j = 0; j < Mp.n; j++) for (let i = 0; i < Mp.n; i++) {
        const k = j * Mp.n + i;
        if (Mp.elev[k] === ELEV_NONE) continue;
        const { lat } = stereoInverse(Mp.pole, (i - Mp.half) * Mp.cell, (Mp.half - j) * Mp.cell, Mp.R);
        const A = c2 / stereoScale(lat) ** 2;
        const { psr, frac } = decodeSunlit(Mp.sunlit[k]);
        for (const b of out) {
            if (Math.abs(lat) < b.latDeg) continue;
            b.areaKm2 += A; b.sunlitMean += A * frac;
            const interp = Mp.flags && (Mp.flags[k] & 1);
            if (interp) b.interpKm2 += A;
            if (psr) { if (interp) b.psrInterpKm2 += A; else b.psrKm2 += A; }
        }
    }
    for (const b of out) { b.sunlitMean /= b.areaKm2 || 1; b.psrPct = 100 * b.psrKm2 / (b.areaKm2 || 1); }
    return out;
}

/**
 * Our permanent shadow at PUBLISHED traps (circles of equal area: [lat, lon°E, radius km, …]).
 * A trap's circle is not its outline, so our shadow is summed within `scale`·r + `padKm` of the
 * centre (measured relief only) and compared with the circle's AREA. Two controls ride along: the
 * same circles MIRRORED (lon → −lon) and TURNED 180° about the pole — shadow that is really at the
 * traps falls there, shadow spread evenly does not. Traps off the map (< mapDeg) are skipped and
 * counted. Returns per latitude band { n, publishedKm2, oursKm2, mirroredKm2, turnedKm2, recall }.
 */
export function trapScore(Mp, traps, { bands = [[80, 84], [84, 90]], scale = 1.5, padKm = 2 } = {}) {
    const R = Mp.R / 1000, c2 = (Mp.cell / 1000) ** 2, pts = [];
    for (let j = 0; j < Mp.n; j++) for (let i = 0; i < Mp.n; i++) {
        const k = j * Mp.n + i;
        if (Mp.elev[k] === ELEV_NONE || Mp.sunlit[k] !== 0 || (Mp.flags && (Mp.flags[k] & 1))) continue;
        const { lat, lon } = stereoInverse(Mp.pole, (i - Mp.half) * Mp.cell, (Mp.half - j) * Mp.cell, Mp.R);
        pts.push([Math.sin(lat * DEG), Math.cos(lat * DEG), lon * DEG, c2 / stereoScale(lat) ** 2]);
    }
    const near = (la, lo, rk) => {
        const s0 = Math.sin(la * DEG), k0 = Math.cos(la * DEG), cmin = Math.cos(rk / R);
        let a = 0;
        for (const [s, c, l, A] of pts) if (s0 * s + k0 * c * Math.cos(l - lo * DEG) >= cmin) a += A;
        return a;
    };
    const out = bands.map(([lo, hi]) => ({ latFrom: lo, latTo: hi, n: 0, publishedKm2: 0, oursKm2: 0, mirroredKm2: 0, turnedKm2: 0 }));
    let skipped = 0;
    for (const [la, lo, r] of traps) {
        const b = out.find((o) => Math.abs(la) >= o.latFrom && Math.abs(la) < o.latTo);
        if (!b || Math.abs(la) < Mp.mapDeg) { skipped++; continue; }
        const rk = scale * r + padKm;
        b.n++; b.publishedKm2 += Math.PI * r * r;
        b.oursKm2 += near(la, lo, rk); b.mirroredKm2 += near(la, -lo, rk); b.turnedKm2 += near(la, lo + 180, rk);
    }
    for (const b of out) b.recall = b.publishedKm2 ? b.oursKm2 / b.publishedKm2 : null;
    return { bands: out, skipped };
}

/** The exact ground area (km²) of the spherical cap poleward of latitude φ — the stats' check. */
export const capAreaKm2 = (latDeg) => 2 * Math.PI * (R_M / 1000) ** 2 * (1 - Math.sin(Math.abs(latDeg) * DEG));

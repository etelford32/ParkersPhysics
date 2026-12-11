/**
 * ovation-grid.js — PURE: the COMPLETE OVATION grid, packed and read
 * ═══════════════════════════════════════════════════════════════════════════
 * `node tests/ovation-grid.mjs` pins it. The route (api/noaa/aurora-grid.js)
 * encodes, the browser (earth.html's aurora layer) decodes — ONE copy of the
 * format, in js/ because the browser imports it (api/ is not served).
 *
 * ── WHY IT EXISTS ──────────────────────────────────────────────────────────
 * The route's `cells` list keeps every SECOND longitude, drops p < 4 % and
 * keeps only the 700 BRIGHTEST cells. On a quiet night that is the whole oval;
 * in practice the band holds thousands of qualifying cells and the cap drops
 * the DIM ones first — which are the oval's EQUATORWARD EDGE, exactly what a
 * viewer reads as "how far south can it be seen". MEASURED on NOAA's live grid
 * (2026-12-09 15:14 UT, a quiet Kp ~2 day, peak 24 %): 4593 qualifying cells,
 * 3893 dropped; the northern oval's ≥ 4 % edge is at 60° N but the capped
 * list stops at 67° N, and 111 of 180 northern longitudes have NO cell left.
 * A map drawn from `cells` shows a fragment of the oval. `band` carries every
 * 1° cell of the planet with no floor and no cap: 360 × 181 bytes, base64
 * (~87 KB of text that gzips to ~3 KB — it is mostly zeros; the |lat| ≥ 40°
 * half-measure gzipped to 2.7 KB, so a floor would buy nothing and would cut
 * a great storm, whose oval can reach equatorward of 40° geographic).
 *
 * ── THE DISPLAY RULE (disclosed on the page) ───────────────────────────────
 * OVATION is a PROBABILITY of visible aurora, not a brightness. It is drawn as
 * √(p / P_FULL) clamped to 1 — the hero's rule (P_FULL below is the one copy;
 * js/hero-aurora.js re-exports it) — so a quiet ~10 % night-side oval reads and a
 * storm (≥ 30 %) saturates. EarthView draws it LINEAR (`OVATION_GAMMA_EARTH`) so a
 * quiet oval reads quiet. `OVATION_DISPLAY_GLSL*` is GENERATED from it, never
 * retyped; the gate transliterates it back and runs it against the JS.
 */
/** Probability (%) drawn at full strength — THE one copy (js/hero-aurora.js
 *  re-exports it; kept here so the edge route need not load the dipole code). */
export const P_FULL = 30;

/** The packed grid: every 1° cell of the planet, as NOAA publishes it. */
export const GRID_W = 360;
export const GRID_H = 181;               // lat −90 … +90
/** Packed row index for an integer latitude (south first), or −1 outside ±90. */
export function gridRow(lat) { return lat >= -90 && lat <= 90 ? lat + 90 : -1; }
/** Latitude of a packed row. */
export function rowLat(r) { return r - 90; }

const b64enc = (u8) => {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
};
const b64dec = (str) => {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(str, 'base64'));
    const s = atob(str), u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
};

/**
 * NOAA's raw `coordinates` ([lonEast, lat, prob %]) → the packed grid.
 * Probabilities are whole percent (NOAA publishes integers), clamped 0..100.
 * @returns {{ encoding: 'u8-b64', w: number, h: number, min_lat: number, data: string, nonzero: number }}
 */
export function encodeBand(coordinates) {
    const u8 = new Uint8Array(GRID_W * GRID_H);
    let nonzero = 0;
    for (const row of coordinates || []) {
        if (!Array.isArray(row) || row.length < 3) continue;
        const lon = ((Math.round(+row[0]) % 360) + 360) % 360;
        const lat = Math.round(+row[1]);
        const p = +row[2];
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(p)) continue;
        const r = gridRow(lat);
        if (r < 0) continue;
        const v = Math.max(0, Math.min(100, Math.round(p)));
        const i = r * GRID_W + lon;
        if (v > u8[i]) { if (!u8[i]) nonzero++; u8[i] = v; }
    }
    return { encoding: 'u8-b64', w: GRID_W, h: GRID_H, lat0: -90, data: b64enc(u8), nonzero };
}

/** The packed grid back to bytes; null if it is not this format. */
export function decodeBand(band) {
    if (!band || band.encoding !== 'u8-b64' || band.w !== GRID_W || band.h !== GRID_H
        || band.lat0 !== -90 || typeof band.data !== 'string') return null;
    let u8;
    try { u8 = b64dec(band.data); } catch { return null; }
    return u8.length === GRID_W * GRID_H ? u8 : null;
}

/**
 * The grid as a global equirectangular texture: w × h bytes of PROBABILITY
 * (byte = round(p × 2.55)), row 0 = NORTH, column 0 = lon −180 — the layout
 * js/geo/coords.glsl.js normalToUV reads (v = 0.5 − lat/π, u = (lon + π)/2π)
 * with a non-flipped DataTexture. Texel centres are sampled bilinearly from
 * the 1° grid.
 */
export function probabilityTexture(u8, w = 360, h = 180) {
    const out = new Uint8Array(w * h);
    const at = (lat, lon) => {
        const r = gridRow(Math.max(-90, Math.min(90, lat)));
        return u8[r * GRID_W + (((lon % 360) + 360) % 360)];
    };
    for (let r = 0; r < h; r++) {
        const lat = 90 - (r + 0.5) * (180 / h);
        const la0 = Math.floor(lat), fy = lat - la0;
        for (let c = 0; c < w; c++) {
            const lonE = (((-180 + (c + 0.5) * (360 / w)) % 360) + 360) % 360;
            const lo0 = Math.floor(lonE), fx = lonE - lo0;
            const p = (at(la0, lo0) * (1 - fx) + at(la0, lo0 + 1) * fx) * (1 - fy)
                    + (at(la0 + 1, lo0) * (1 - fx) + at(la0 + 1, lo0 + 1) * fx) * fy;
            out[r * w + c] = Math.round(Math.min(100, p) * 2.55);
        }
    }
    return out;
}

/**
 * EarthView's display exponent: LINEAR in probability (2026-12-11, owner
 * request). On a quiet day OVATION's night-side oval sits at 5–15 %, which the
 * hero's √ draws at 0.41–0.71 of full — a broad, bright green band over a Kp 0.7
 * sky. Linear draws it at 0.17–0.50 while every storm cell (≥ P_FULL) still
 * saturates exactly as before. The HERO keeps √ (a small Earth on a dark stage
 * needs the lift); EarthView is the analysis globe, so its brightness reads the
 * probability directly. Disclosed in the layer row.
 */
export const OVATION_GAMMA_EARTH = 1;

/** Display weight of a probability (%): (p / P_FULL)^gamma, clamped to [0, 1].
 *  gamma 0.5 (the default) is the hero's √ rule. */
export function ovationDisplay(pPct, gamma = 0.5) {
    const x = Math.max(0, Math.min(1, pPct / P_FULL));
    return gamma === 0.5 ? Math.sqrt(x) : gamma === 1 ? x : Math.pow(x, gamma);
}

/**
 * GLSL of `ovationDisplay` on the TEXTURE value (0..1 = 0..100 %), generated
 * from P_FULL and the exponent so the shader cannot drift from the legend.
 * `name` lets one shader carry more than one rule.
 */
export function ovationDisplayGlsl(gamma = 0.5, name = 'ovationDisplay') {
    const x = `clamp(pPct / ${P_FULL.toFixed(1)}, 0.0, 1.0)`;
    const expr = gamma === 0.5 ? `sqrt(${x})` : gamma === 1 ? x
        : `pow(${x}, ${Number(gamma).toFixed(4)})`;
    return /* glsl */`
float ${name}(float tex01) {
    float pPct = tex01 * 100.0;
    return ${expr};
}
`;
}

/** The hero's √ rule (byte-identical to the pre-gamma constant). */
export const OVATION_DISPLAY_GLSL = ovationDisplayGlsl(0.5);

/** EarthView's rule — the ONE GLSL copy earth-skin.js interpolates. */
export const OVATION_DISPLAY_GLSL_EARTH = ovationDisplayGlsl(OVATION_GAMMA_EARTH);

/** How many cells the route's legacy cap dropped (the disclosure). */
export function capReport(coordinates, { minLat = 40, minProb = 4, stride = 2, cap = 700 } = {}) {
    let qualifying = 0;
    for (const row of coordinates || []) {
        if (!Array.isArray(row) || row.length < 3) continue;
        const lon = Math.round(+row[0]), lat = +row[1], p = +row[2];
        if (!Number.isFinite(lat) || !Number.isFinite(p) || Math.abs(lat) < minLat || p < minProb) continue;
        if (lon % stride !== 0) continue;
        qualifying++;
    }
    return { qualifying, kept: Math.min(cap, qualifying), dropped: Math.max(0, qualifying - cap) };
}

/**
 * The COMPLETE grid as a cell list — what AurOracle's globe and city lookups
 * read instead of the route's capped `cells` (2026-12-10). No latitude floor
 * and no cap: a storm's dim equatorward edge is exactly what the cap dropped
 * first. `lonStride` thins the DRAWN points only (2 matches the spacing the
 * globe's point size was tuned on); city probabilities read stride 1.
 * @param {object} band     the route's `band` (see encodeBand)
 * @param {{minProb?: number, lonStride?: number}} [opts]
 * @returns {Array<[number, number, number]>|null}  [lonEast, lat, prob %], or
 *          null when the band is missing or malformed (caller falls back)
 */
export function cellsFromBand(band, { minProb = 4, lonStride = 1 } = {}) {
    const u8 = decodeBand(band);
    if (!u8) return null;
    const out = [];
    for (let r = 0; r < GRID_H; r++) {
        const lat = rowLat(r);
        for (let lon = 0; lon < GRID_W; lon += lonStride) {
            const p = u8[r * GRID_W + lon];
            if (p >= minProb) out.push([lon, lat, p]);
        }
    }
    return out;
}

/**
 * The complete grid as a dense Float32 field in the hero's layout (row =
 * lat + 90, col = lonEast — identical to the band's), or null.
 */
export function bandField(band) {
    const u8 = decodeBand(band);
    return u8 ? Float32Array.from(u8) : null;
}

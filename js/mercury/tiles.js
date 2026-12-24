/**
 * js/mercury/tiles.js — MESSENGER close-ups: the tile pyramid, the route's tile assembly, the
 * transfer encoding, and the regional window the page draws under the camera (PURE).
 *
 * MERCURY_MESSENGER_PLAN.md M2. The globe's baked baseline is 8 px/° heights and ~10.7 px/°
 * brightness (5.3 / 4 km). Under the camera the page fetches the SAME two products finer, from
 * /api/mercury/tile, which reads USGS's cloud-optimised files (js/mercury/cog.js):
 *   - heights: the USGS global DEM v2 COG, int16 metres, served as the file's OWN 512² tiles at
 *     16 / 32 / 64 px/° (the full-resolution level and two overviews, no resampling);
 *   - brightness: the MDIS LOI mosaic at 256 px/° (166 m), served as the file's own 256² tiles,
 *     or box means of 2×2 / 4×4 / 8×8 of them (128 / 64 / 32 px/°) with the file's zeros (no
 *     image) left out of every mean.
 * The LOI is used here for the same reason as in M1: it was imaged with the Sun high, so it is
 * mostly BRIGHTNESS — the page's own DEM lighting is not laid over a second set of shadows (the
 * BDR mosaic, sharper-looking, carries its own Sun's shading).
 *
 * The tiled LOI is the same mosaic as the uncompressed one the baseline was baked from, to
 * within one DN (r = 1.00000 on a real tile, measured 2026-12-21); the DEM COG holds the
 * uncompressed file's heights rounded to whole metres (|difference| ≤ 0.5 m, exact). Both are
 * gated in tests/mercury-tiles.mjs.
 *
 * Every tile is geographic: column 0 starts at 180° W, row 0 at 90° N, pixel (i, j) of a level
 * of p px/° is CENTRED at lon −180 + (i + ½)/p, lat 90 − (j + ½)/p — the same convention as
 * surface.js's baseline grids.
 */

export const R_KM = 2439.4;
export const KM_PER_DEG = Math.PI * R_KM / 180;            // 42.575 km

const BUCKET = 'https://asc-pds-services.s3.us-west-2.amazonaws.com/';
export const LAYERS = Object.freeze({
    dem: Object.freeze({
        key: 'wms_basemaps3/Mercury/Messenger/Mercury_Messenger_USGS_DEM_Global_665m_v2_32bit_clon0_cog_noOffset.tif',
        tilePx: 512, ppd: Object.freeze([16, 32, 64]), kind: 'int16', nodata: -32768,
        product: 'USGS MESSENGER global DEM v2 (Becker et al. 2016), COG, whole metres',
    }),
    image: Object.freeze({
        key: 'mosaic/Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_256ppd.tif',
        tilePx: 256, ppd: Object.freeze([32, 64, 128, 256]), kind: 'uint8', nodata: 0, sourcePpd: 256,
        product: 'MESS-H-MDIS-5-RDR-LOI-V1.0 (low-incidence mosaic), tiled',
    }),
});
export const layerUrl = (layer) => BUCKET + LAYERS[layer].key;

/** Tiles across / down at a level (the last column / row may be partly padding). */
export function grid(layer, ppd) {
    const L = LAYERS[layer];
    return { nx: Math.ceil(360 * ppd / L.tilePx), ny: Math.ceil(180 * ppd / L.tilePx), tilePx: L.tilePx,
        width: 360 * ppd, height: 180 * ppd };
}

/** Validate a tile request. Returns { layer, ppd, x, y } or { error }. */
export function parseTileQuery(q) {
    const layer = q.layer;
    if (!LAYERS[layer]) return { error: 'layer must be dem or image' };
    const ppd = Number(q.ppd), x = Number(q.x), y = Number(q.y);
    if (!LAYERS[layer].ppd.includes(ppd)) return { error: `ppd must be one of ${LAYERS[layer].ppd.join(', ')}` };
    const g = grid(layer, ppd);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= g.nx || y >= g.ny) return { error: 'tile out of range' };
    return { layer, ppd, x, y };
}
export const tilePath = ({ layer, ppd, x, y }) => `/api/mercury/tile?layer=${layer}&ppd=${ppd}&x=${x}&y=${y}`;

/**
 * Assemble one output tile from a source (a cog.js CogReader, or anything with the same
 * `open()` / `tiles(li, ks)`). Resolves to an Int16Array (dem) or Uint8Array (image) of
 * tilePx². Heights: the file's own tile at the level whose width is 360·ppd. Brightness at
 * ppd < 256: the mean of the f×f source pixels under each output pixel, the file's zeros
 * (no image) left out; all zero ⇒ 0.
 */
export async function renderTile(src, layer, ppd, x, y) {
    const L = LAYERS[layer], tiff = await src.open();
    if (layer === 'dem') {
        const li = tiff.levels.findIndex((lv) => lv.width === 360 * ppd);
        if (li < 0) throw new Error(`no ${360 * ppd}-wide level`);
        const lv = tiff.levels[li];
        if (lv.tileW !== L.tilePx || lv.tileH !== L.tilePx || lv.kind !== 'int16') throw new Error('DEM tile layout moved');
        const k = y * lv.tilesAcross + x;
        const t = (await src.tiles(li, [k])).get(k);
        return t ? Int16Array.from(t) : new Int16Array(L.tilePx * L.tilePx).fill(L.nodata);
    }
    const lv = tiff.levels[0];
    if (lv.width !== 360 * L.sourcePpd || lv.tileW !== L.tilePx || lv.kind !== 'uint8') throw new Error('image tile layout moved');
    const f = L.sourcePpd / ppd, S = L.tilePx;
    const ks = [];
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) ks.push((y * f + b) * lv.tilesAcross + (x * f + a));
    const got = await src.tiles(0, ks);
    if (f === 1) { const t = got.get(ks[0]); return t ? Uint8Array.from(t) : new Uint8Array(S * S); }
    const out = new Uint8Array(S * S), sub = S / f;           // output pixels per source tile, per axis
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) {
        const t = got.get((y * f + b) * lv.tilesAcross + (x * f + a));
        if (!t) continue;
        for (let j = 0; j < sub; j++) for (let i = 0; i < sub; i++) {
            let s = 0, n = 0;
            for (let v = 0; v < f; v++) {
                const row = (j * f + v) * S + i * f;
                for (let u = 0; u < f; u++) { const d = t[row + u]; if (d) { s += d; n++; } }
            }
            out[(b * sub + j) * S + a * sub + i] = n ? Math.round(s / n) : 0;
        }
    }
    return out;
}

/**
 * The body the route sends (before gzip). Heights: int16 differenced along each row, then
 * byte-shuffled (all low bytes, then all high bytes) — the plain int16s barely compress (the
 * COG's own LZW tiles are 87 % of raw); this is the sea-floor world grid's trick. Brightness: raw.
 */
export function encodeTileBody(layer, arr) {
    if (layer === 'image') return arr instanceof Uint8Array ? arr : Uint8Array.from(arr);
    const S = LAYERS.dem.tilePx, n = S * S, out = new Uint8Array(2 * n);
    for (let j = 0; j < S; j++) {
        let prev = 0;
        for (let i = 0; i < S; i++) {
            const v = arr[j * S + i], d = (v - prev) & 0xffff; prev = v;
            out[j * S + i] = d & 0xff; out[n + j * S + i] = d >> 8;
        }
    }
    return out;
}
export function decodeTileBody(layer, bytes) {
    const S = LAYERS[layer].tilePx, n = S * S;
    if (layer === 'image') {
        if (bytes.length !== n) throw new Error(`image tile ${bytes.length} bytes, expected ${n}`);
        return bytes;
    }
    if (bytes.length !== 2 * n) throw new Error(`DEM tile ${bytes.length} bytes, expected ${2 * n}`);
    const out = new Int16Array(n);
    for (let j = 0; j < S; j++) {
        let prev = 0;
        for (let i = 0; i < S; i++) {
            const d = bytes[j * S + i] | (bytes[n + j * S + i] << 8);
            prev = (prev + d) << 16 >> 16;
            out[j * S + i] = prev;
        }
    }
    return out;
}

// ── The close-up window ──────────────────────────────────────────────────────────────────
/**
 * DISPLAY / budget choices for the regional window (not physics):
 *  - drawn only below `maxAltKm` and between ±`maxLatDeg` (the poles are plan M5);
 *  - half-size `windowPerAlt` × altitude + `minHalfKm`, capped at `maxHalfKm`;
 *  - at most `maxTilesPerAxis` brightness tiles across or down (≤ 2048 px textures);
 *  - the finest brightness level not finer than `oversample` × what the screen resolves at
 *    the view centre; heights at the same level, capped at 64 px/° (the DEM's own posting);
 *  - the outer `feather` of the window blends into the baseline (no seam).
 */
export const CLOSEUP = Object.freeze({
    maxAltKm: 3000, maxLatDeg: 78, windowPerAlt: 1.0, minHalfKm: 30, maxHalfKm: 1000,
    maxTilesPerAxis: 8, oversample: 2, feather: 0.12, cosFloor: 0.2,
});

/**
 * Plan the window around the view centre (lat, lon in degrees, east-positive). `kmPerPx` is
 * what one screen pixel spans on the ground there. Returns null where no close-up is drawn.
 */
export function planWindow({ latDeg, lonDeg, altKm, kmPerPx }, C = CLOSEUP) {
    if (!(altKm < C.maxAltKm) || !(Math.abs(latDeg) <= C.maxLatDeg)) return null;
    const halfKm = Math.min(C.maxHalfKm, C.windowPerAlt * Math.max(0, altKm) + C.minHalfKm);
    const dLat = halfKm / KM_PER_DEG;
    let dLon = dLat / Math.max(Math.cos(latDeg * Math.PI / 180), C.cosFloor);
    const need = KM_PER_DEG / Math.max(kmPerPx || 1e-3, 1e-3);
    const ladder = LAYERS.image.ppd;
    let q = ladder[0];
    for (const p of ladder) {
        const span = LAYERS.image.tilePx / p;
        const across = Math.ceil(2 * dLon / span) + 1, down = Math.ceil(2 * dLat / span) + 1;
        if (p <= C.oversample * need && across <= C.maxTilesPerAxis && down <= C.maxTilesPerAxis) q = p;
    }
    const s = LAYERS.image.tilePx / q;
    // At the coarsest level a wide window at high latitude is narrowed to the tile budget.
    dLon = Math.min(dLon, (C.maxTilesPerAxis - 1) * s / 2);
    const dLatC = Math.min(dLat, (C.maxTilesPerAxis - 1) * s / 2);
    const x0 = Math.floor((lonDeg - dLon + 180) / s), x1 = Math.ceil((lonDeg + dLon + 180) / s) - 1;
    const yN = 180 / s;
    const y0 = Math.max(0, Math.floor((90 - (latDeg + dLatC)) / s)), y1 = Math.min(yN - 1, Math.ceil((90 - (latDeg - dLatC)) / s) - 1);
    const p = Math.min(64, q);
    return {
        imagePpd: q, demPpd: p, x0, x1, y0, y1,
        west: -180 + x0 * s, east: -180 + (x1 + 1) * s, north: 90 - y0 * s, south: 90 - (y1 + 1) * s,
        imgW: (x1 - x0 + 1) * LAYERS.image.tilePx, imgH: (y1 - y0 + 1) * LAYERS.image.tilePx,
        demW: Math.round((x1 - x0 + 1) * s * p), demH: Math.round((y1 - y0 + 1) * s * p),
        centre: { latDeg, lonDeg }, halfKm,
    };
}

const wrapX = (x, n) => ((x % n) + n) % n;

/** The tiles a window needs: [{ layer, ppd, x, y }], brightness first row by row, then heights. */
export function windowTiles(w) {
    const out = [];
    const gi = grid('image', w.imagePpd);
    for (let y = w.y0; y <= w.y1; y++) for (let x = w.x0; x <= w.x1; x++) out.push({ layer: 'image', ppd: w.imagePpd, x: wrapX(x, gi.nx), y });
    const p = w.demPpd, gd = grid('dem', p), S = LAYERS.dem.tilePx;
    const c0 = Math.round((w.west + 180) * p), r0 = Math.round((90 - w.north) * p);
    const cols = new Set();
    for (let i = 0; i < w.demW; i++) cols.add(Math.floor(wrapX(c0 + i, gd.width) / S));
    for (let ty = Math.floor(r0 / S); ty <= Math.floor((r0 + w.demH - 1) / S); ty++)
        for (const tx of cols) out.push({ layer: 'dem', ppd: p, x: tx, y: ty });
    return out;
}

/** Does a newly planned window need a reload of the one drawn? (hysteresis: stay while the centre is inside the middle half and the level is unchanged). */
export function needsReplan(cur, next) {
    if (!next) return !!cur;
    if (!cur) return true;
    if (cur.imagePpd !== next.imagePpd) return true;
    const { latDeg, lonDeg } = next.centre;
    const w = cur.east - cur.west, h = cur.north - cur.south;
    let d = lonDeg - cur.west; d -= 360 * Math.floor(d / 360);
    const u = d / w, v = (cur.north - latDeg) / h;
    return !(u > 0.25 && u < 0.75 && v > 0.25 && v < 0.75);
}

/**
 * Assemble the window's grids from decoded tiles (`get(layer, ppd, x, y)` → typed array or
 * null). Heights: Float32 METRES, demW × demH, a missing tile or a no-data pixel filled from
 * `fallbackM(lat, lon)` (the baseline) and counted. Brightness: Uint8 imgW × imgH, missing = 0
 * (the shader then keeps the baseline's brightness there).
 */
export function assembleWindow(w, get, fallbackM) {
    const S = LAYERS.dem.tilePx, p = w.demPpd, gd = grid('dem', p);
    const dem = new Float32Array(w.demW * w.demH);
    const c0 = Math.round((w.west + 180) * p), r0 = Math.round((90 - w.north) * p);
    let filled = 0;
    const memo = new Map();
    const tileOf = (tx, ty) => {
        const k = tx * 4096 + ty;
        if (!memo.has(k)) memo.set(k, get('dem', p, tx, ty) || null);
        return memo.get(k);
    };
    for (let j = 0; j < w.demH; j++) {
        const r = r0 + j, ty = Math.floor(r / S), oy = r - ty * S;
        for (let i = 0; i < w.demW; i++) {
            const c = wrapX(c0 + i, gd.width), tx = Math.floor(c / S);
            const t = tileOf(tx, ty);
            const v = t ? t[oy * S + (c - tx * S)] : LAYERS.dem.nodata;
            if (v === LAYERS.dem.nodata) {
                filled++;
                dem[j * w.demW + i] = fallbackM(w.north - (j + 0.5) / p, w.west + (i + 0.5) / p);
            } else dem[j * w.demW + i] = v;
        }
    }
    const T = LAYERS.image.tilePx, gi = grid('image', w.imagePpd);
    const img = new Uint8Array(w.imgW * w.imgH);
    let missing = 0;
    for (let ty = w.y0; ty <= w.y1; ty++) for (let tx = w.x0; tx <= w.x1; tx++) {
        const t = get('image', w.imagePpd, wrapX(tx, gi.nx), ty);
        if (!t) { missing++; continue; }
        const ox = (tx - w.x0) * T, oy = (ty - w.y0) * T;
        for (let j = 0; j < T; j++) img.set(t.subarray(j * T, (j + 1) * T), (oy + j) * w.imgW + ox);
    }
    return { dem, img, demFilled: filled, imageTilesMissing: missing };
}

/** Window texture coordinates of a point (the shader's insUv, same arithmetic). */
export function windowUv(w, latDeg, lonDeg) {
    let d = lonDeg - w.west; d -= 360 * Math.floor(d / 360);
    return [d / (w.east - w.west), (w.north - latDeg) / (w.north - w.south)];
}
/** The blend weight at a window point (the shader's insWeight): 1 in the core, 0 at the edge and outside. */
export function windowWeight(uv, feather = CLOSEUP.feather) {
    const m = Math.min(uv[0], 1 - uv[0], uv[1], 1 - uv[1]);
    if (m <= 0) return 0;
    if (m >= feather) return 1;
    const t = m / feather;
    return t * t * (3 - 2 * t);
}

/** Bilinear height (m) of the assembled window at a point, null outside it — the same texel centres the GPU uses. */
export function windowElevationAt(w, dem, latDeg, lonDeg) {
    const [u, v] = windowUv(w, latDeg, lonDeg);
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
    const x = u * w.demW - 0.5, y = v * w.demH - 0.5;
    const i0 = Math.max(0, Math.min(w.demW - 1, Math.floor(x))), j0 = Math.max(0, Math.min(w.demH - 1, Math.floor(y)));
    const i1 = Math.min(w.demW - 1, i0 + 1), j1 = Math.min(w.demH - 1, j0 + 1);
    const fx = Math.max(0, Math.min(1, x - i0)), fy = Math.max(0, Math.min(1, y - j0));
    const z = (i, j) => dem[j * w.demW + i];
    return (z(i0, j0) * (1 - fx) + z(i1, j0) * fx) * (1 - fy) + (z(i0, j1) * (1 - fx) + z(i1, j1) * fx) * fy;
}

/** Slope (deg) and aspect (deg from N, the way the slope FACES) over ±1 window pixel — surface.js slopeAt's rule at the window's posting. */
export function windowSlopeAt(w, dem, latDeg, lonDeg) {
    const p = w.demPpd, d = 1 / p, cphi = Math.max(Math.cos(latDeg * Math.PI / 180), 0.02);
    const z = (la, lo) => windowElevationAt(w, dem, la, lo);
    const e = z(latDeg, lonDeg + d), wv = z(latDeg, lonDeg - d), n = z(latDeg + d, lonDeg), s = z(latDeg - d, lonDeg);
    if ([e, wv, n, s].some((v) => v == null)) return null;
    const stepKm = d * KM_PER_DEG;
    const gE = (e - wv) / (2 * stepKm * cphi * 1000), gN = (n - s) / (2 * stepKm * 1000);
    return { slopeDeg: Math.atan(Math.hypot(gE, gN)) * 180 / Math.PI, aspectDeg: ((Math.atan2(-gE, -gN) * 180 / Math.PI) + 360) % 360,
        baselineKm: 2 * stepKm };
}

// ── The shader side ──────────────────────────────────────────────────────────────────────
/**
 * The window in the globe's shaders (stage.js). Body-frame lat/lon in radians. The window
 * rectangle is (west, north, width, height) in radians; heights in km. The arithmetic is
 * windowUv / windowWeight above (gated by transliteration in tests/mercury-tiles.mjs).
 */
export const INSET_GLSL = /* glsl */`
    uniform sampler2D u_insDem;   // heights, km (tiles.js window)
    uniform sampler2D u_insImg;   // LOI brightness, DN/255 (0 = no image)
    uniform vec4 u_insRect;       // west, north, width, height (rad)
    uniform vec2 u_insDemSize;
    uniform float u_insOn;
    vec2 insUv(float lat, float lon) {
        float d = lon - u_insRect.x;
        d -= 6.28318531 * floor(d / 6.28318531);
        return vec2(d / u_insRect.z, (u_insRect.y - lat) / u_insRect.w);
    }
    float insWeight(vec2 uv) {
        float m = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
        return u_insOn * smoothstep(0.0, ${CLOSEUP.feather.toFixed(4)}, m) * step(0.0, m);
    }
    float insHeightKm(vec2 uv) { return texture2D(u_insDem, uv).r; }
    // Slope normal in the BODY frame from the window's heights, one window pixel either side.
    vec3 insNormal(vec2 uv, vec3 Nb, float lat, float lon, float R) {
        vec2 du = vec2(1.0 / u_insDemSize.x, 0.0), dv = vec2(0.0, 1.0 / u_insDemSize.y);
        float dLon = u_insRect.z / u_insDemSize.x, dLat = u_insRect.w / u_insDemSize.y;
        float cphi = max(cos(lat), 0.02);
        float gE = (insHeightKm(uv + du) - insHeightKm(uv - du)) / (2.0 * dLon * R * cphi);
        float gN = (insHeightKm(uv - dv) - insHeightKm(uv + dv)) / (2.0 * dLat * R);
        vec3 E = vec3(-sin(lon), cos(lon), 0.0);
        vec3 Nn = vec3(-sin(lat) * cos(lon), -sin(lat) * sin(lon), cos(lat));
        return normalize(Nb - gE * E - gN * Nn);
    }
`;

/** The window's posting in metres (for the readout). */
export const postingM = (ppd) => KM_PER_DEG * 1000 / ppd;

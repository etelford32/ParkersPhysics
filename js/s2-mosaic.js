/**
 * s2-mosaic.js — our own 10 m cloud-free Sentinel-2 mosaic, one map tile at a time
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE (no fetch, no DOM, no node:zlib). The route (api/imagery/s2.js) does the
 * I/O; `node tests/s2-mosaic.mjs` runs everything else.
 *
 * THE SOURCE (measured 2026-12-21 on sentinel-cogs.s3.us-west-2.amazonaws.com,
 * the public Sentinel-2 L2A cloud-optimised GeoTIFFs, Copernicus data):
 *   · one folder per scene, `sentinel-s2-l2a-cogs/{zone}/{band}/{sq}/{YYYY}/{M}/
 *     S2X_{zone}{band}{sq}_{YYYYMMDD}_{seq}_L2A/`, listable with S3's
 *     `list-type=2&prefix=…&delimiter=/` (month NOT zero-padded);
 *   · TCI.tif: the 8-bit true-colour product, 10 m, 3 samples, DEFLATE +
 *     PREDICTOR 2 (horizontal differencing), 1024² tiles, nodata 0, UTM
 *     (EPSG:326zz / 327zz), tie point = the tile's NW corner (PixelIsArea);
 *   · SCL.tif: the scene classification, 20 m, 1 sample, same compression;
 *   · a scene's OWN cloud figures are unreliable for our purpose
 *     (`tileinfo_metadata.json` read 0.0 % cloud for a scene whose STAC said
 *     98.4 %), and a whole-scene figure says nothing about the 4 km we draw —
 *     so scenes are RANKED BY THEIR OWN SCL PIXELS INSIDE THE OUTPUT TILE.
 *
 * THE MOSAIC: for an output tile on the GIBS EPSG:4326 grid (512 px, 288/2^z°,
 * z 12 ≈ 15 m/px, z 13 ≈ 7.6 m/px), every pixel centre is projected into the
 * UTM zone of its own MGRS 100 km square (`mgrsSquare`, Karney/Krüger series —
 * gated against ESA's own corner coordinates), the scenes of that square in the
 * PERIOD's window are ranked by clear SCL pixels, the clearest `S2_MAX_LOOKS`
 * are sampled (bilinear RGB, nearest SCL; a pixel whose SCL is not ground, or
 * whose stencil touches nodata, is not a look), and each pixel keeps the LOWER
 * MEDIAN BY LUMINANCE of its looks as one whole sample (hls-composite's rule,
 * imported — never a channel-wise median, which invents colours). Fewer than
 * `S2_MIN_LOOKS` looks ⇒ transparent, and the client draws the 30 m tier
 * there. Nothing is filled in.
 *
 * WHAT IT IS NOT: a de-hazed, colour-balanced reflectance product. TCI is
 * ESA's display stretch of L2A surface reflectance; looks from different days
 * differ in sun angle and season, and the square boundaries of an output tile
 * may show a seam where two squares chose different days. Disclosed.
 */

import { medianComposite } from './hls-composite.js';

export const S2_HOST = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com';
export const S2_PREFIX = 'sentinel-s2-l2a-cogs';
export const S2_ZOOMS = [12, 13];          // the GIBS 4326 grid levels this tier serves
export const S2_TILE_PX = 512;
export const S2_WINDOW_DAYS = 75;          // a period's mosaic draws from the 75 days before it
export const S2_MAX_LOOKS = 5;
export const S2_MIN_LOOKS = 2;             // SCL masks clouds; 2 looks still outvote one it missed
export const S2_MIN_SCENE_CLEAR = 0.02;    // a scene with < 2 % clear ground here is not read
export const S2_VERSION = 'v1';
export const S2_TIE_SLOP_M = 100;         // a tile's real corner vs the square's (measured 0–40 m)
// SCL: 2 dark/topographic shadow, 4 vegetation, 5 bare, 6 water, 7 unclassified, 11 snow.
// Not ground: 0 nodata, 1 saturated, 3 cloud shadow, 8/9 cloud, 10 cirrus.
export const SCL_GROUND = new Uint8Array(256);
for (const c of [2, 4, 5, 6, 7, 11]) SCL_GROUND[c] = 1;
export const S2_ATTRIBUTION = 'Contains modified Copernicus Sentinel data, processed by ESA (Sentinel-2 L2A via the AWS open data registry)';

// ── UTM (WGS84), Karney 2011 / Krüger series to n⁴ (sub-mm inside a zone) ──
const A_WGS = 6378137, F_WGS = 1 / 298.257223563, K0 = 0.9996;
const N_ = F_WGS / (2 - F_WGS);
const A_ = A_WGS / (1 + N_) * (1 + N_ ** 2 / 4 + N_ ** 4 / 64);
const ALPHA = [
    N_ / 2 - 2 * N_ ** 2 / 3 + 5 * N_ ** 3 / 16 + 41 * N_ ** 4 / 180,
    13 * N_ ** 2 / 48 - 3 * N_ ** 3 / 5 + 557 * N_ ** 4 / 1440,
    61 * N_ ** 3 / 240 - 103 * N_ ** 4 / 140,
    49561 * N_ ** 4 / 161280,
];
const E2N = 2 * Math.sqrt(N_) / (1 + N_);
const D2R = Math.PI / 180;

/** The UTM zone of a point, with the Norway (32V) and Svalbard (31–37X) exceptions. */
export function utmZone(lat, lon) {
    const L = ((lon + 180) % 360 + 360) % 360 - 180;
    let z = Math.floor((L + 180) / 6) + 1;
    if (z > 60) z = 60;
    if (lat >= 56 && lat < 64 && L >= 3 && L < 12) z = 32;
    if (lat >= 72 && lat <= 84) {
        if (L >= 0 && L < 9) z = 31;
        else if (L >= 9 && L < 21) z = 33;
        else if (L >= 21 && L < 33) z = 35;
        else if (L >= 33 && L < 42) z = 37;
    }
    return z;
}

/** Geodetic (deg) → UTM {E, N} in `zone` (N carries the 10 000 km false northing south of the equator, as `south` says). */
export function utmForward(lat, lon, zone, south = lat < 0) {
    const phi = lat * D2R;
    let dl = lon - (zone * 6 - 183);
    dl = ((dl + 180) % 360 + 360) % 360 - 180;
    const lam = dl * D2R;
    const s = Math.sin(phi);
    const t = Math.sinh(Math.atanh(s) - E2N * Math.atanh(E2N * s));
    const xi = Math.atan2(t, Math.cos(lam));
    const eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
    let x = eta, y = xi;
    for (let j = 1; j <= 4; j++) {
        const a = ALPHA[j - 1];
        x += a * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
        y += a * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    }
    return { E: 500000 + K0 * A_ * x, N: (south ? 10000000 : 0) + K0 * A_ * y };
}

const BANDS = 'CDEFGHJKLMNPQRSTUVWXX';
const COLS = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'];
const ROWS = 'ABCDEFGHJKLMNPQRSTUV';

/** The MGRS latitude band letter (C…X, X extended to 84°). */
export function latBand(lat) {
    return BANDS[Math.max(0, Math.min(20, Math.floor((lat + 80) / 8)))];
}

/**
 * The MGRS 100 km square holding a point. Its Sentinel-2 tile is the square
 * plus a ~9.8 km overlap east and south, but the tile's pixel (0, 0) corner is
 * NOT a fixed offset from the square: on four real tiles it sat 0, 20 or 40 m
 * outside it (13SDD −40/+40, 31UDQ −40/+20, 32VNM −20/+20, 56HLH 0/+40 — the
 * gate). So `x0`/`y0` here are the square's NOMINAL corner and every reader
 * takes the real one from the file's own tie point (`checkS2Cog`, which also
 * refuses a file whose tie point is more than `S2_TIE_SLOP_M` from it).
 * `band` is the point's own band; a square that straddles a band line may be
 * published under the other — the route tries `bandsFor` in order.
 */
export function mgrsSquare(lat, lon, zoneOverride = null) {
    const zone = zoneOverride ?? utmZone(lat, lon), south = lat < 0;
    const { E, N } = utmForward(lat, lon, zone, south);
    const ce = Math.floor(E / 1e5), cn = Math.floor(N / 1e5);
    const colL = COLS[(zone - 1) % 3][ce - 1];
    const rowL = ROWS[(cn + (zone % 2 === 0 ? 5 : 0)) % 20];
    const band = latBand(lat);
    return {
        zone, south, band, sq: colL + rowL, id: `${zone}${band}${colL}${rowL}`,
        x0: ce * 1e5, y0: (cn + 1) * 1e5, E, N,
        epsg: (south ? 32700 : 32600) + zone,
    };
}

/**
 * The zone a square's pixels fall back to when ESA publishes no tile for the
 * square at all — near a zone's edge the same ground is filed under the
 * NEIGHBOURING zone's grid (measured 2026-12-21: Venice, 12.2–12.4° E, is in
 * zone 33, but 33TTL does not exist; 32TQR covers it). West of the central
 * meridian (E < 500 km) that is the zone to the west, else the one to the east.
 */
export function neighbourZone(zone, E) {
    const z = E < 5e5 ? zone - 1 : zone + 1;
    return ((z - 1 + 60) % 60) + 1;
}

/** The band letters to try for a square: the point's own, then its neighbours. */
export function bandsFor(lat) {
    const out = [];
    for (const l of [lat, lat - 1, lat + 1]) {
        if (l < -80 || l > 84) continue;
        const b = latBand(l);
        if (!out.includes(b)) out.push(b);
    }
    return out;
}

/** `S2B_13SDD_20261206_0_L2A` → { sat, tile, date: 'YYYY-MM-DD', ms, seq } or null. */
export function parseSceneName(name) {
    const m = /^(S2[A-D])_(\d{1,2}[C-X][A-Z]{2})_(\d{4})(\d{2})(\d{2})_(\d+)_L2A$/.exec(name);
    if (!m) return null;
    const date = `${m[3]}-${m[4]}-${m[5]}`;
    return { name, sat: m[1], tile: m[2], date, ms: Date.parse(date + 'T00:00:00Z'), seq: Number(m[6]) };
}

/** The listing prefix of a square's scenes for one month. */
export function monthPrefix(zone, band, sq, y, m) {
    return `${S2_PREFIX}/${zone}/${band}/${sq}/${y}/${m}/`;
}

/** The S3 list URL for a prefix (common prefixes = scene folders). */
export function listUrl(prefix, token = null) {
    return `${S2_HOST}/?list-type=2&delimiter=%2F&prefix=${encodeURIComponent(prefix)}` +
        (token ? `&continuation-token=${encodeURIComponent(token)}` : '');
}

/** Scene folder names (and the continuation token) out of an S3 ListObjectsV2 body. */
export function parseListing(xml) {
    const names = [];
    const re = /<CommonPrefixes>\s*<Prefix>([^<]+)<\/Prefix>/g;
    let m;
    while ((m = re.exec(xml))) {
        const parts = m[1].replace(/\/$/, '').split('/');
        names.push(parts[parts.length - 1]);
    }
    const tok = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
    return { names, next: tok ? tok[1].replace(/&amp;/g, '&') : null };
}

export function sceneUrl(scene, file) {
    const m = /^(\d{1,2})([C-X])([A-Z]{2})$/.exec(scene.tile);
    const [y, mo] = scene.date.split('-').map(Number);
    return `${S2_HOST}/${S2_PREFIX}/${Number(m[1])}/${m[2]}/${m[3]}/${y}/${mo}/${scene.name}/${file}`;
}

// ── periods: a mosaic is IMMUTABLE per period, so it can be cached for good ──

const DAY = 86400000;

/** The newest period start (the 1st or 16th, UTC) at least a day before `nowMs`. */
export function periodFor(nowMs) {
    const d = new Date(nowMs - DAY);
    const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
    const start = day >= 16 ? Date.UTC(y, m, 16) : Date.UTC(y, m, 1);
    return new Date(start).toISOString().slice(0, 10);
}

/** A valid period key (YYYY-MM-01 or YYYY-MM-16) → its window [startMs, endMs). */
export function periodWindow(key) {
    const m = /^(\d{4})-(\d{2})-(01|16)$/.exec(key || '');
    if (!m) return null;
    const end = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (!Number.isFinite(end)) return null;
    return { startMs: end - S2_WINDOW_DAYS * DAY, endMs: end };
}

/** The [year, month] pairs a window touches, newest first. */
export function windowMonths(w) {
    const out = [];
    const d = new Date(w.endMs - 1);
    let y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    const s = new Date(w.startMs);
    const sy = s.getUTCFullYear(), sm = s.getUTCMonth() + 1;
    while (y > sy || (y === sy && m >= sm)) {
        out.push([y, m]);
        if (--m === 0) { m = 12; y--; }
    }
    return out;
}

/**
 * The scenes of a window: those dated inside it, one per (satellite, date) —
 * the highest sequence number (a re-processing) — newest first.
 */
export function scenesInWindow(names, w) {
    const best = new Map();
    for (const n of names) {
        const s = parseSceneName(n);
        if (!s || !(s.ms >= w.startMs && s.ms < w.endMs)) continue;
        const k = s.sat + s.date + s.tile;
        const o = best.get(k);
        if (!o || s.seq > o.seq) best.set(k, s);
    }
    return [...best.values()].sort((a, b) => b.ms - a.ms || (a.sat < b.sat ? -1 : 1));
}

// ── the output tile and its source pixels ──

/** Bounds of GIBS-4326 tile (z, row, col): lon0 = west, lat0 = north. */
export function tileBounds(z, row, col) {
    const span = 288 / 2 ** z;
    return { lon0: -180 + col * span, lat0: 90 - row * span, span, px: span / S2_TILE_PX };
}

/** Is (z, row, col) a tile this tier serves? */
export function validTile(z, row, col) {
    if (!S2_ZOOMS.includes(z) || !Number.isInteger(row) || !Number.isInteger(col)) return false;
    const span = 288 / 2 ** z;
    return row >= 0 && col >= 0 && row < Math.ceil(180 / span) && col < Math.round(360 / span);
}

/**
 * Assign every output pixel to the MGRS square holding its centre and project
 * it into that square's UTM zone (`E`, `N` in metres). Returns one entry per
 * square with the pixel indices it owns; `sourceBox` turns them into a
 * file's pixel coordinates once its tie point is known.
 */
/**
 * Re-group a square's pixels into `zone`'s 100 km squares (the fallback when
 * the first square has no data). May split one group into several.
 */
export function regroupInZone(group, bounds, zone) {
    const P = S2_TILE_PX, groups = new Map();
    for (let k = 0; k < group.idx.length; k++) {
        const p = group.idx[k], j = Math.floor(p / P), i = p - j * P;
        const lat = bounds.lat0 - (j + 0.5) * bounds.px, lon = bounds.lon0 + (i + 0.5) * bounds.px;
        const south = lat < 0;
        const { E, N } = utmForward(lat, lon, zone, south);
        const ce = Math.floor(E / 1e5), cn = Math.floor(N / 1e5);
        if (ce < 1 || ce > 8) continue;                      // beyond the zone's lettered columns
        const key = `${zone}:${south ? 'S' : 'N'}:${ce}:${cn}`;
        let g = groups.get(key);
        if (!g) {
            g = { key, square: mgrsSquare(lat, lon, zone), bands: group.bands, idx: [], E: [], N: [], fallback: true,
                minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
            groups.set(key, g);
        }
        g.idx.push(p); g.E.push(E); g.N.push(N);
        if (E < g.minE) g.minE = E; if (E > g.maxE) g.maxE = E;
        if (N < g.minN) g.minN = N; if (N > g.maxN) g.maxN = N;
    }
    return [...groups.values()].map((g) => ({ ...g, idx: Int32Array.from(g.idx), E: Float64Array.from(g.E), N: Float64Array.from(g.N) }));
}

export function planTile(z, row, col) {
    const b = tileBounds(z, row, col);
    const P = S2_TILE_PX, groups = new Map();
    for (let j = 0; j < P; j++) {
        const lat = b.lat0 - (j + 0.5) * b.px;
        if (lat <= -80 || lat >= 84) continue;               // outside the MGRS/UTM range
        for (let i = 0; i < P; i++) {
            const lon = b.lon0 + (i + 0.5) * b.px;
            const zone = utmZone(lat, lon), south = lat < 0;
            const { E, N } = utmForward(lat, lon, zone, south);
            const ce = Math.floor(E / 1e5), cn = Math.floor(N / 1e5);
            const key = `${zone}:${south ? 'S' : 'N'}:${ce}:${cn}`;
            let g = groups.get(key);
            if (!g) {
                const sq = mgrsSquare(lat, lon);
                g = { key, square: sq, bands: bandsFor(lat), idx: [], E: [], N: [],
                    minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
                groups.set(key, g);
            }
            g.idx.push(j * P + i); g.E.push(E); g.N.push(N);
            if (E < g.minE) g.minE = E; if (E > g.maxE) g.maxE = E;
            if (N < g.minN) g.minN = N; if (N > g.maxN) g.maxN = N;
        }
    }
    const out = [];
    for (const g of groups.values()) {
        out.push({ ...g, idx: Int32Array.from(g.idx), E: Float64Array.from(g.E), N: Float64Array.from(g.N) });
    }
    return { bounds: b, squares: out };
}

/** A square's pixels in a file's pixel coordinates (pixel k spans [k, k+1)), plus a 2-px margin box. */
export function sourceBox(group, geo, res) {
    return {
        minX: (group.minE - geo.x0) / res - 2, maxX: (group.maxE - geo.x0) / res + 2,
        minY: (geo.y0 - group.maxN) / res - 2, maxY: (geo.y0 - group.minN) / res + 2,
    };
}

/** The tile indices of a level a source-pixel box needs (box in that level's pixels). */
export function tilesForBox(lv, minX, minY, maxX, maxY) {
    const tx0 = Math.max(0, Math.floor(minX / lv.tileW)), tx1 = Math.min(lv.tilesAcross - 1, Math.floor(maxX / lv.tileW));
    const ty0 = Math.max(0, Math.floor(minY / lv.tileH)), ty1 = Math.min(lv.tilesDown - 1, Math.floor(maxY / lv.tileH));
    const out = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push({ tx, ty, i: ty * lv.tilesAcross + tx });
    return out;
}

/** Undo TIFF predictor 2 (horizontal differencing) on an 8-bit chunky tile, in place. */
export function unpredictBytes(raw, tileW, tileH, spp) {
    const row = tileW * spp;
    for (let r = 0; r < tileH; r++) {
        const o = r * row;
        for (let k = spp; k < row; k++) raw[o + k] = (raw[o + k] + raw[o + k - spp]) & 255;
    }
    return raw;
}

/**
 * Check that a parsed COG is the Sentinel-2 product this reader understands
 * and that its tie point is where `mgrsSquare` put the tile — throws otherwise.
 */
export function checkS2Cog(levels, square, { spp, res }) {
    const lv = levels[0];
    if (lv.bits !== 8 || lv.spp !== spp || lv.predictor !== 2 && lv.predictor !== 1) {
        throw new Error(`unexpected layout bits ${lv.bits} spp ${lv.spp} predictor ${lv.predictor}`);
    }
    const scale = lv.tags[33550], tie = lv.tags[33922];
    if (!scale || !tie || Math.abs(scale[0] - res) > 1e-6 || Math.abs(scale[1] - res) > 1e-6) throw new Error('unexpected pixel size');
    if (tie[0] !== 0 || tie[1] !== 0) throw new Error('tie point is not pixel (0,0)');
    if (Math.abs(tie[3] - square.x0) > S2_TIE_SLOP_M || Math.abs(tie[4] - square.y0) > S2_TIE_SLOP_M) {
        throw new Error(`tie point ${tie[3]},${tie[4]} is not near the square's corner ${square.x0},${square.y0}`);
    }
    const keys = lv.tags[34735];
    if (keys) for (let k = 4; k + 3 < keys.length; k += 4) {
        if (keys[k] === 3072 && keys[k + 3] !== square.epsg) throw new Error(`EPSG ${keys[k + 3]} is not ${square.epsg}`);
        if (keys[k] === 1025 && keys[k + 3] !== 1) throw new Error('expected PixelIsArea');
    }
    return { lv, geo: { x0: tie[3], y0: tie[4], res } };
}

/** Random access to decoded tiles of one level: `get(i)` → Uint8Array (tileW·tileH·spp) or null. */
function makeSampler(lv, get) {
    const W = lv.tileW, H = lv.tileH, S = lv.spp;
    return (x, y, c) => {
        if (x < 0 || y < 0 || x >= lv.width || y >= lv.height) return 0;
        const tx = Math.floor(x / W), ty = Math.floor(y / H);
        const t = get(ty * lv.tilesAcross + tx);
        if (!t) return 0;
        return t[((y - ty * H) * W + (x - tx * W)) * S + c];
    };
}

/** How many of a square's pixels a scene's SCL calls ground (nearest pixel). */
export function clearFraction(group, scl, getScl) {
    const at = makeSampler(scl.lv, getScl), g = scl.geo;
    let n = 0;
    for (let k = 0; k < group.idx.length; k++) {
        const x = Math.floor((group.E[k] - g.x0) / g.res), y = Math.floor((g.y0 - group.N[k]) / g.res);
        if (SCL_GROUND[at(x, y, 0)]) n++;
    }
    return group.idx.length ? n / group.idx.length : 0;
}

/**
 * One scene's look over one square, written into `rgba` (the output tile's
 * size; pixels outside the square are left untouched — alpha 0). Bilinear RGB
 * between TCI pixel centres; a pixel is a look only if its SCL is ground and
 * none of its four RGB neighbours is nodata (0,0,0).
 */
/** A source coordinate held to [0, n − 1] when it is within half a pixel outside. */
function clampEdge(f, n) {
    if (f < 0 && f >= -0.5) return 0;
    if (f > n - 1 && f <= n - 0.5) return n - 1;
    return f;
}

export function sampleLook(group, tci, getTci, scl, getScl, rgba) {
    const rgb = makeSampler(tci.lv, getTci), cls = makeSampler(scl.lv, getScl);
    const t = tci.geo, s = scl.geo;
    let n = 0;
    for (let k = 0; k < group.idx.length; k++) {
        const E = group.E[k], N = group.N[k];
        if (!SCL_GROUND[cls(Math.floor((E - s.x0) / s.res), Math.floor((s.y0 - N) / s.res), 0)]) continue;
        // Within HALF a pixel of the file's edge there is no pixel centre beyond it to
        // interpolate toward, so the edge row/column is held (≤ 5 m). Refusing those
        // pixels left a 1-px hairline where a square's neighbour is in another UTM
        // zone (measured on Venice's 33TUL / 32TQR join, 2026-12-21).
        const fx = clampEdge((E - t.x0) / t.res - 0.5, tci.lv.width), fy = clampEdge((t.y0 - N) / t.res - 0.5, tci.lv.height);
        const x0 = Math.min(Math.floor(fx), tci.lv.width - 2), y0 = Math.min(Math.floor(fy), tci.lv.height - 2);
        const ax = fx - x0, ay = fy - y0;
        let ok = true;
        const v = [0, 0, 0];
        for (let c = 0; c < 3 && ok; c++) {
            const a = rgb(x0, y0, c), bb = rgb(x0 + 1, y0, c), cc = rgb(x0, y0 + 1, c), d = rgb(x0 + 1, y0 + 1, c);
            v[c] = (a * (1 - ax) + bb * ax) * (1 - ay) + (cc * (1 - ax) + d * ax) * ay;
        }
        // nodata is (0,0,0) at every neighbour position
        for (const [xx, yy] of [[x0, y0], [x0 + 1, y0], [x0, y0 + 1], [x0 + 1, y0 + 1]]) {
            if (rgb(xx, yy, 0) === 0 && rgb(xx, yy, 1) === 0 && rgb(xx, yy, 2) === 0) { ok = false; break; }
        }
        if (!ok) continue;
        const p = group.idx[k] * 4;
        rgba[p] = Math.round(v[0]); rgba[p + 1] = Math.round(v[1]); rgba[p + 2] = Math.round(v[2]); rgba[p + 3] = 255;
        n++;
    }
    return n;
}

/**
 * Rank a square's scenes by clear fraction (newer first on ties) and keep the
 * clearest `maxLooks` that clear `minClear`.
 */
export function pickScenes(ranked, { maxLooks = S2_MAX_LOOKS, minClear = S2_MIN_SCENE_CLEAR } = {}) {
    return ranked.filter(r => r.clear >= minClear)
        .sort((a, b) => b.clear - a.clear || b.scene.ms - a.scene.ms)
        .slice(0, maxLooks);
}

/** The composite: hls-composite's lower-median-by-luminance rule over the looks. */
export function compositeLooks(stack, minLooks = S2_MIN_LOOKS) {
    if (!stack.length) {
        return { data: new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4), coverage: 0, meanLooks: 0 };
    }
    return medianComposite(stack, { minLooks });
}

/** The R2 key of a finished tile. */
export function r2Key(period, z, row, col) {
    return `imagery/s2/${S2_VERSION}/${period}/${z}/${row}/${col}.png`;
}

// ── the build: I/O injected, so the route, the gate and a live run share it ──

export const S2_MAX_CANDIDATES = 40;       // scenes ranked per square (newest first)
export const S2_HEADER_BYTES = 65536;      // TCI's IFDs end near 4 KB, SCL's near 3.6 KB (measured)

async function pool(items, n, fn) {
    const out = new Array(items.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
    }));
    return out;
}

/**
 * Read the part of one scene file a square needs: the header (cached by URL
 * in `io.cache`), the tie-point checks, then only the compressed tiles under
 * the square's box, inflated and un-differenced. 404 ⇒ null.
 */
export async function readSceneFile(scene, file, group, { spp, res }, io) {
    const url = sceneUrl(scene, file);
    const cache = io.cache || (io.cache = new Map());
    let head = cache.get(url);
    if (!head) {
        const { parseTiffIfds } = io;
        let bytes = await io.fetchRange(url, 0, S2_HEADER_BYTES - 1);
        if (!bytes) return null;
        let levels;
        try { levels = parseTiffIfds(bytes); }
        catch (e) {
            if (!/too short/.test(e.message)) throw e;
            bytes = await io.fetchRange(url, 0, 8 * S2_HEADER_BYTES - 1);
            levels = parseTiffIfds(bytes);
        }
        head = checkS2Cog(levels, group.square, { spp, res });
        cache.set(url, head);
    }
    const { lv, geo } = head;
    const box = sourceBox(group, geo, res);
    const tiles = new Map();
    await pool(tilesForBox(lv, box.minX, box.minY, box.maxX, box.maxY), 4, async (t) => {
        const off = lv.offsets[t.i], len = lv.counts[t.i];
        if (!len) return;                                    // a sparse (all-nodata) tile
        const raw = await io.fetchRange(url, off, off + len - 1);
        if (!raw) return;
        const inf = await io.inflate(raw);
        if (inf.length < lv.tileW * lv.tileH * lv.spp) throw new Error('short tile');
        tiles.set(t.i, lv.predictor === 2 ? unpredictBytes(inf, lv.tileW, lv.tileH, lv.spp) : inf);
    });
    return { lv, geo, get: (i) => tiles.get(i) || null };
}

/** All scene names of a square in a window (every month the window touches, every page). */
export async function listSquare(square, band, w, io) {
    const names = [];
    for (const [y, m] of windowMonths(w)) {
        let token = null;
        do {
            const xml = await io.fetchText(listUrl(monthPrefix(square.zone, band, square.sq, y, m), token));
            const L = parseListing(xml);
            names.push(...L.names);
            token = L.next;
        } while (token);
    }
    return names;
}

/**
 * Build one output tile. `io` = { fetchText(url), fetchRange(url, a, b) →
 * Uint8Array|null, inflate(bytes) → Uint8Array, parseTiffIfds, cache? }.
 * Returns { rgba, coverage, meanLooks, looks: [{ date, sat, tile, clear }],
 * squares: [{ id, candidates, picked, error? }] }. A scene that fails to read
 * is skipped and counted; a listing failure throws (the route answers 502).
 */
export async function buildS2Tile({ z, row, col, period }, io) {
    const w = periodWindow(period);
    if (!w) throw new Error('bad period');
    const plan = planTile(z, row, col);
    const stack = [], looks = [], squares = [];
    const queue = plan.squares.slice();
    while (queue.length) {
        const g = queue.shift();
        let names = [], band = null;
        for (const b of g.bands) {
            names = await listSquare(g.square, b, w, io);
            if (names.length) { band = b; break; }
        }
        // No tile published for this square at all: its ground is filed under the
        // neighbouring zone's grid (once — a fallback square never falls back again).
        if (!band && !g.fallback) {
            const alt = regroupInZone(g, plan.bounds, neighbourZone(g.square.zone, g.square.E));
            if (alt.length) {
                squares.push({ id: g.square.id, pixels: g.idx.length, candidates: 0, picked: 0, failed: 0, movedTo: alt.map((a) => a.square.id) });
                queue.push(...alt);
                continue;
            }
        }
        if (band && band !== g.square.band) g.square = { ...g.square, band, id: `${g.square.zone}${band}${g.square.sq}` };
        const scenes = scenesInWindow(names, w).slice(0, S2_MAX_CANDIDATES);
        let failed = 0;
        const ranked = await pool(scenes, 8, async (scene) => {
            try {
                const scl = await readSceneFile(scene, 'SCL.tif', g, { spp: 1, res: 20 }, io);
                return scl ? { scene, scl, clear: clearFraction(g, scl, scl.get) } : { scene, clear: 0 };
            } catch { failed++; return { scene, clear: 0 }; }
        });
        const picked = pickScenes(ranked);
        const got = await pool(picked, 3, async (r) => {
            try {
                const tci = await readSceneFile(r.scene, 'TCI.tif', g, { spp: 3, res: 10 }, io);
                if (!tci) return null;
                const a = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
                return sampleLook(g, tci, tci.get, r.scl, r.scl.get, a) ? { a, r } : null;
            } catch { failed++; return null; }
        });
        for (const x of got) {
            if (!x) continue;
            stack.push(x.a);
            looks.push({ date: x.r.scene.date, sat: x.r.scene.sat, tile: x.r.scene.tile, clear: Math.round(x.r.clear * 1000) / 1000 });
        }
        squares.push({ id: g.square.id, pixels: g.idx.length, candidates: scenes.length, picked: got.filter(Boolean).length, failed });
    }
    const comp = compositeLooks(stack);
    return { rgba: comp.data, coverage: comp.coverage, meanLooks: comp.meanLooks, looks, squares, window: w };
}

/** Text for EarthView's LOD readout: what the 10 m window is made of so far. */
export function describeS2(run) {
    if (!run) return '';
    const of = `${run.served}/${run.tiles} tiles`;
    if (run.pending && !run.served) return `Sentinel-2 10 m mosaic: building ${of}…`;
    const d = run.dates || [];
    const span = d.length ? ` · ${d[0]} – ${d[d.length - 1]}` : '';
    const cov = run.coverage < 0.995 ? ` · ${Math.round(100 * run.coverage)} % of the view, 30 m elsewhere` : '';
    return `our Sentinel-2 10 m mosaic${span} · ${run.pending ? 'building ' : ''}${of}${cov} · contains modified Copernicus Sentinel data`;
}

// tests/mercury-tiles.mjs — MESSENGER close-ups (js/mercury/cog.js + tiles.js; plan M2).
// The LZW reader on REAL bytes from both USGS files (tests/fixtures/mercury, written by
// scripts/build-mercury-tile-fixtures.py) against a SECOND read of the same pixels from the
// uncompressed files; the pyramid, the window and its GLSL twin on closed forms; the route's
// failure modes. Negative controls: a one-row shift, LSB-first codes.
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as COG from '../js/mercury/cog.js';
import * as T from '../js/mercury/tiles.js';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.error('FAIL', msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);

const META = JSON.parse(fs.readFileSync(new URL('./fixtures/mercury/tiles.json', import.meta.url)));
const BLOB = new Uint8Array(fs.readFileSync(new URL('./fixtures/mercury/tiles.bin', import.meta.url)));
const piece = (label) => { const p = META.pieces.find((q) => q.label === label); return { ...p, bytes: BLOB.subarray(p.pos, p.pos + p.length) }; };
const ref = (name) => { const r = META.references[name]; return new Uint8Array(zlib.gunzipSync(BLOB.subarray(r.pos, r.pos + r.gz_length))); };

// A sparse copy of one remote file: serves a range only if one stored piece holds all of it.
const sparse = (key) => {
    const ps = META.pieces.filter((p) => p.key === key).map((p) => piece(p.label));
    const asked = [];
    const fetchRange = async (s, e) => {
        asked.push([s, e]);
        const p = ps.find((q) => s >= q.at && e < q.at + q.length);
        if (!p) throw new Error(`fixture has no bytes ${s}-${e}`);
        return p.bytes.slice(s - p.at, e - p.at + 1);
    };
    return { fetchRange, asked };
};

// ── 1. The LOI tile: reader + LZW, against the uncompressed file read by byte ranges ─────────
{
    const key = META.pieces.find((p) => p.label === 'loi-tile').key;
    const s = sparse(key);
    const rd = new COG.CogReader({ fetchRange: s.fetchRange });
    const tiff = await rd.open();
    ok(tiff.levels.length === 1 && tiff.levels[0].width === 92160 && tiff.levels[0].tileW === 256 && tiff.levels[0].kind === 'uint8',
        'LOI: one 92160-wide level of 256² uint8 tiles');
    ok(tiff.frame.ppd === 256 && tiff.frame.west === -180 && tiff.frame.north === 90, 'LOI georeference: 256 px/° from 180° W, 90° N');
    const k = META.loi_tile_index;
    const [o, n] = await rd.entry(0, k);
    ok(o === piece('loi-tile').at && n === piece('loi-tile').length, 'LOI tile table entry read from its 4 KB block');
    const got = (await rd.tiles(0, [k])).get(k);
    const r = ref('loi');
    let maxd = 0, same = 0;
    for (let i = 0; i < r.length; i++) { const d = Math.abs(got[i] - r[i]); maxd = Math.max(maxd, d); if (!d) same++; }
    ok(maxd <= 1, `LOI tiled = uncompressed to within 1 DN (max ${maxd})`);
    ok(same / r.length > 0.99, `LOI: ${(100 * same / r.length).toFixed(2)} % of pixels identical`);
    // Negative control: the same comparison one row off fails.
    let shifted = 0;
    for (let j = 1; j < 256; j++) for (let i = 0; i < 256; i++) shifted = Math.max(shifted, Math.abs(got[j * 256 + i] - r[(j - 1) * 256 + i]));
    ok(shifted > 20, `control: one row off, the two reads differ by ${shifted} DN`);
    // A second read of the same tile comes from the cache (no request).
    const before = rd.stats.requests;
    await rd.tiles(0, [k]);
    ok(rd.stats.requests === before, 'decoded tiles are cached');
    ok(s.asked.every(([a, b]) => b - a < 70000), 'no request reads a whole tile table (the 518 KB of them)');
}

// ── 2. The DEM COG: header, georeference, and a tile prefix against the uncompressed DEM ──────
{
    const h = piece('dem-header').bytes;
    const t = COG.parseTiff(h);
    ok(JSON.stringify(t.levels.map((l) => l.width)) === '[23040,11520,5760,2880,1440,720,360]', 'DEM COG: full resolution and six overviews');
    ok(t.levels.every((l) => l.tileW === 512 && l.kind === 'int16' && l.compression === 5), 'DEM COG: 512² int16 LZW tiles');
    ok(t.nodata === -32768, 'DEM COG no-data');
    const f = COG.geoFrame(t);
    ok(f.projected && Math.abs(f.west + 180) < 1e-9 && Math.abs(f.north - 90) < 1e-9 && Math.abs(f.ppd - 64) < 1e-9,
        `DEM COG: metres on the 2,439.4 km sphere = 64 px/° from 180° W (${f.ppd})`);
    const pre = piece('dem-tile-prefix').bytes, R = META.references.dem;
    const dec = COG.lzwDecode(pre, 512 * 512 * 2);
    ok(dec.decoded >= R.rows * 1024, `a 48 KB prefix decodes ${dec.decoded} bytes (≥ ${R.rows} rows)`);
    const dv = new DataView(dec.bytes.buffer), unc = new Int16Array(ref('dem').buffer.slice(0));
    let worst = 0;
    for (let i = 0; i < R.rows * 512; i++) worst = Math.max(worst, Math.abs(dv.getInt16(2 * i, true) - unc[i] * 0.5));
    ok(worst <= 0.5, `DEM COG = uncompressed (0.5 m per DN) rounded to whole metres: worst ${worst} m`);
    let shifted = 0;
    for (let i = 512; i < R.rows * 512; i++) shifted = Math.max(shifted, Math.abs(dv.getInt16(2 * i, true) - unc[i - 512] * 0.5));
    ok(shifted > 5, `control: one row off, ${shifted} m`);
    // Negative control: reading the codes LSB-first (the GIF convention) does not give the tile.
    const lsb = (src, outLen) => {
        const out = [];
        let bit = 0, n = 9, next = 258, prev = null; const tab = []; for (let i = 0; i < 256; i++) tab.push([i]);
        while (bit + n <= src.length * 8 && out.length < outLen) {
            let code = 0; for (let k = 0; k < n; k++) code |= ((src[(bit + k) >> 3] >> ((bit + k) & 7)) & 1) << k;
            bit += n;
            if (code === 256) { tab.length = 256; tab.push([], []); next = 258; n = 9; prev = null; continue; }
            if (code === 257 || code > next) break;
            const s = code < next ? tab[code] : prev.concat(prev[0]);
            if (!s) break;
            out.push(...s); if (prev) { tab[next++] = prev.concat(s[0]); }
            prev = s; n = next + 1 >= 2048 ? 12 : next + 1 >= 1024 ? 11 : next + 1 >= 512 ? 10 : 9;
        }
        return out;
    };
    const bad = lsb(pre.subarray(0, 4096), 1024);
    ok(bad.length < 1024 || bad.some((v, i) => v !== dec.bytes[i]), 'control: LSB-first codes do not decode the tile');
}

// ── 3. LZW round trips: an encoder written here, the decoder in cog.js ───────────────────────
{
    const encode = (data) => {
        const out = []; let acc = 0, accBits = 0;
        const emit = (code, nb) => { acc = (acc * (1 << nb)) + code; accBits += nb; while (accBits >= 8) { const sh = accBits - 8; out.push(Math.floor(acc / 2 ** sh) & 0xff); acc %= 2 ** sh; accBits -= 8; } };
        const width = (n) => n >= 2048 ? 12 : n >= 1024 ? 11 : n >= 512 ? 10 : 9;
        let dict = new Map(), next = 258, nb = 9;
        emit(256, 9);
        let cur = -1;
        for (const c of data) {
            if (cur < 0) { cur = c; continue; }
            const key = cur * 256 + c;
            if (dict.has(key)) { cur = dict.get(key); continue; }
            emit(cur, nb); dict.set(key, next++); nb = width(next);
            if (next >= 4094) { emit(256, nb); dict = new Map(); next = 258; nb = 9; }
            cur = c;
        }
        if (cur >= 0) emit(cur, nb);
        emit(257, width(next + 1));
        if (accBits) out.push(Math.floor(acc * 2 ** (8 - accBits)) & 0xff);
        return new Uint8Array(out);
    };
    let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const cases = {
        'random bytes (table fills, clears)': Uint8Array.from({ length: 60000 }, () => Math.floor(rnd() * 256)),
        'one repeated byte (KwKwK)': new Uint8Array(30000).fill(42),
        'smooth ramp': Uint8Array.from({ length: 50000 }, (_, i) => Math.floor(128 + 100 * Math.sin(i / 300))),
    };
    for (const [name, d] of Object.entries(cases)) {
        const r = COG.lzwDecode(encode(d), d.length);
        ok(r.decoded === d.length && r.bytes.every((v, i) => v === d[i]), `LZW round trip: ${name}`);
    }
}

// ── 4. Coalescing ─────────────────────────────────────────────────────────────────────────
{
    const g = COG.coalesce([{ start: 100, end: 199 }, { start: 208, end: 307 }, { start: 30000, end: 30100 }], 16);
    ok(g.length === 2 && g[0].start === 100 && g[0].end === 307 && g[0].parts.length === 2, 'tiles 8 bytes apart share a request (the DEM COG\'s leaders)');
    const h = COG.coalesce([{ start: 0, end: 10 }, { start: 11, end: 5000 }], 16, 100);
    ok(h.length === 2, 'a merged request never passes the size cap');
}

// ── 5. The route's assembly on an in-memory source ───────────────────────────────────────────
// A fake file: heights z = 10·i − 3·j at three levels, brightness a known pattern with zeros.
const fakeSource = () => {
    const lv = (width, tileW, kind) => ({ width, height: width / 2, tileW, tileH: tileW, kind,
        tilesAcross: Math.ceil(width / tileW), tilesDown: Math.ceil(width / 2 / tileW) });
    const dem = { levels: [lv(23040, 512, 'int16'), lv(11520, 512, 'int16'), lv(5760, 512, 'int16')] };
    const img = { levels: [lv(92160, 256, 'uint8')] };
    const asked = [];
    const mk = (tiff, li, k) => {
        const L = tiff.levels[li], tx = k % L.tilesAcross, ty = Math.floor(k / L.tilesAcross);
        if (L.kind === 'int16') return Int16Array.from({ length: L.tileW * L.tileH }, (_, p) => {
            const i = tx * L.tileW + (p % L.tileW), j = ty * L.tileH + Math.floor(p / L.tileW);
            return ((10 * i - 3 * j + li * 1000) % 30000);
        });
        return Uint8Array.from({ length: 65536 }, (_, p) => {
            const i = tx * 256 + (p % 256), j = ty * 256 + Math.floor(p / 256);
            return (i * 7 + j * 3) % 11 === 0 ? 0 : 1 + ((i * 13 + j * 5) % 250);
        });
    };
    const src = (tiff) => ({ open: async () => tiff, tiles: async (li, ks) => { asked.push(ks.length); return new Map(ks.map((k) => [k, mk(tiff, li, k)])); } });
    return { dem: src(dem), img: src(img), asked, mk, demTiff: dem, imgTiff: img };
};
{
    const F = fakeSource();
    const a = await T.renderTile(F.dem, 'dem', 32, 5, 3);
    const want = F.mk(F.demTiff, 1, 3 * 23 + 5);
    ok(a.every((v, i) => v === want[i]), 'DEM at 32 px/°: the file\'s own overview tile (level 1, k = y·23 + x)');
    for (const f of [2, 4, 8]) {
        const ppd = 256 / f, x = 3, y = 5;
        const t = await T.renderTile(F.img, 'image', ppd, x, y);
        let worst = 0, zeroOk = true;
        for (const [jj, ii] of [[0, 0], [17, 200], [255, 255], [128, 3], [40, 77]]) {
            let s = 0, n = 0;
            for (let v = 0; v < f; v++) for (let u = 0; u < f; u++) {
                const I = (x * 256 + ii) * f + u, J = (y * 256 + jj) * f + v;
                const d = (I * 7 + J * 3) % 11 === 0 ? 0 : 1 + ((I * 13 + J * 5) % 250);
                if (d) { s += d; n++; }
            }
            const e = n ? Math.round(s / n) : 0;
            worst = Math.max(worst, Math.abs(t[jj * 256 + ii] - e));
            if (!n && t[jj * 256 + ii] !== 0) zeroOk = false;
        }
        ok(worst === 0 && zeroOk, `brightness at ${ppd} px/°: the mean of the ${f}×${f} source pixels, zeros left out`);
    }
    ok(F.asked.includes(64), 'the coarsest brightness level asks for its 8 × 8 source tiles in one call');
}

// ── 6. The transfer encoding ────────────────────────────────────────────────────────────────
{
    const d = Int16Array.from({ length: 512 * 512 }, (_, i) => (i % 7 === 0 ? -32768 : i % 5 === 0 ? 32767 : ((i * 37) % 9000) - 4500));
    const back = T.decodeTileBody('dem', T.encodeTileBody('dem', d));
    ok(back.every((v, i) => v === d[i]), 'DEM body round-trips, extremes and wrapping differences included');
    const smooth = Int16Array.from({ length: 512 * 512 }, (_, i) => Math.round(1000 * Math.sin(i / 2000) + (i % 512)));
    const raw = zlib.gzipSync(Buffer.from(smooth.buffer)).length, enc = zlib.gzipSync(T.encodeTileBody('dem', smooth)).length;
    ok(enc < 0.6 * raw, `differenced + shuffled heights compress (${enc} vs ${raw} bytes)`);
}

// ── 7. The window: planning, tiles, assembly, sampling ───────────────────────────────────────
{
    ok(T.planWindow({ latDeg: 0, lonDeg: 0, altKm: 3500, kmPerPx: 2 }) === null, 'no window above the close-up altitude');
    ok(T.planWindow({ latDeg: 82, lonDeg: 0, altKm: 100, kmPerPx: 0.1 }) === null, 'no window nearer the poles than 78° (plan M5)');
    let prevQ = Infinity;
    for (const alt of [5, 25, 100, 300, 1000, 2900]) {
        const w = T.planWindow({ latDeg: 27.6, lonDeg: 57.6, altKm: alt, kmPerPx: alt * 0.9 / 1280 });
        const s = 256 / w.imagePpd;
        ok(w.x1 - w.x0 + 1 <= T.CLOSEUP.maxTilesPerAxis && w.y1 - w.y0 + 1 <= T.CLOSEUP.maxTilesPerAxis, `${alt} km: within the tile budget`);
        ok(w.west <= 57.6 && w.east >= 57.6 && w.south <= 27.6 && w.north >= 27.6, `${alt} km: the window holds the view centre`);
        ok(Math.abs((w.west + 180) / s - Math.round((w.west + 180) / s)) < 1e-9, `${alt} km: the window is snapped to its tiles`);
        ok(w.imagePpd <= prevQ && w.demPpd <= 64 && w.demPpd <= w.imagePpd, `${alt} km: finer as the camera comes down; heights ≤ 64 px/°`);
        prevQ = w.imagePpd;
    }
    // Every height pixel of a window lies in a tile windowTiles asked for — across 180°.
    const w = T.planWindow({ latDeg: 10, lonDeg: 179.5, altKm: 400, kmPerPx: 0.4 });
    const list = T.windowTiles(w), have = new Set(list.filter((t) => t.layer === 'dem').map((t) => `${t.x},${t.y}`));
    const p = w.demPpd, W = 360 * p;
    let missing = 0;
    for (let j = 0; j < w.demH; j += 7) for (let i = 0; i < w.demW; i += 7) {
        const c = (((Math.round((w.west + 180) * p) + i) % W) + W) % W, r = Math.round((90 - w.north) * p) + j;
        if (!have.has(`${Math.floor(c / 512)},${Math.floor(r / 512)}`)) missing++;
    }
    ok(w.east > 180 && missing === 0, `a window across 180° (to ${w.east}°) asks for every height tile it needs`);
    ok(list.filter((t) => t.layer === 'image').every((t) => t.x >= 0 && t.x < T.grid('image', w.imagePpd).nx), 'brightness tile columns wrap at 180°');
    // Assembly on tiles where the height is a known linear function of position; one tile missing.
    const f = (la, lo) => 700 * la + 300 * lo;      // metres: a plane steep enough that whole-metre rounding is small
    const W2 = T.planWindow({ latDeg: -20, lonDeg: -40, altKm: 60, kmPerPx: 0.05 });
    const S = 512, P = W2.demPpd, gone = T.windowTiles(W2).find((t) => t.layer === 'dem');
    const get = (layer, ppd, x, y) => {
        if (layer === 'image') return Uint8Array.from({ length: 65536 }, () => (x + y) % 200 + 20);
        if (x === gone.x && y === gone.y && W2.demW > S) return null;
        return Int16Array.from({ length: S * S }, (_, q) => {
            const i = x * S + (q % S), j = y * S + Math.floor(q / S);
            return Math.round(f(90 - (j + 0.5) / P, -180 + (i + 0.5) / P));
        });
    };
    const A = T.assembleWindow(W2, get, (la, lo) => f(la, lo));
    let worstZ = 0;
    for (const [la, lo] of [[-20, -40], [-19.37, -40.81], [-20.6, -39.4]]) {
        const z = T.windowElevationAt(W2, A.dem, la, lo);
        worstZ = Math.max(worstZ, Math.abs(z - f(la, lo)));
    }
    ok(worstZ < 0.6, `window heights bilinear at the texel centres (worst ${worstZ.toFixed(3)} m, rounding 0.5)`);
    ok(T.windowElevationAt(W2, A.dem, -20, W2.east + 1) === null, 'outside the window: no height');
    const sl = T.windowSlopeAt(W2, A.dem, -20, -40);
    const gE = 300 / (T.KM_PER_DEG * 1000 * Math.cos(20 * Math.PI / 180)), gN = 700 / (T.KM_PER_DEG * 1000);
    // Heights are whole metres: up to 1 m over the 2-pixel baseline (2 × 665 m) = 0.043° of slope.
    const tolDeg = Math.atan(1 / sl.baselineKm / 1000) * 180 / Math.PI;
    near(sl.slopeDeg, Math.atan(Math.hypot(gE, gN)) * 180 / Math.PI, tolDeg, 'window slope of a plane, to the rounding');
    near(sl.aspectDeg, (Math.atan2(-gE, -gN) * 180 / Math.PI + 360) % 360, tolDeg / sl.slopeDeg * 180 / Math.PI, 'window aspect: the way the plane faces, to the rounding');
    ok(A.img[0] === (W2.x0 + W2.y0) % 200 + 20, 'brightness tile placed at its corner');
}

// ── 8. The shader's window arithmetic, transliterated back ───────────────────────────────────
{
    const src = T.INSET_GLSL;
    const fnUv = src.slice(src.indexOf('vec2 insUv'), src.indexOf('float insWeight'));
    const fnW = src.slice(src.indexOf('float insWeight'), src.indexOf('float insHeightKm'));
    const js = (fnUv + fnW)
        .replace('vec2 insUv(float lat, float lon) {', 'function insUv(lat, lon) {')
        .replace('float insWeight(vec2 uv) {', 'function insWeight(uv) {')
        .replace(/float (\w+) =/g, 'let $1 =')
        .replace(/return vec2\(([^;]*)\);/, 'return [$1];')
        .replace(/uv\.x/g, 'uv[0]').replace(/uv\.y/g, 'uv[1]')
        .replace(/u_insRect\.x/g, 'R[0]').replace(/u_insRect\.y/g, 'R[1]').replace(/u_insRect\.z/g, 'R[2]').replace(/u_insRect\.w/g, 'R[3]')
        .replace(/\bfloor\(/g, 'Math.floor(').replace(/\bmin\(/g, 'Math.min(');
    const glsl = new Function('R', 'u_insOn', `const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        const step = (e, x) => x < e ? 0 : 1; ${js}; return { insUv, insWeight };`);
    const w = T.planWindow({ latDeg: 5, lonDeg: 178, altKm: 200, kmPerPx: 0.2 });
    const D = Math.PI / 180, g = glsl([w.west * D, w.north * D, (w.east - w.west) * D, (w.north - w.south) * D], 1);
    let worstUv = 0, worstW = 0;
    for (let la = w.south - 1; la <= w.north + 1; la += 0.37) for (let lo = w.west - 1; lo <= w.east + 1; lo += 0.41) {
        const lon = ((lo + 540) % 360) - 180;                     // the shader sees lon in (−180, 180]
        const a = g.insUv(la * D, lon * D), b = T.windowUv(w, la, lon);
        worstUv = Math.max(worstUv, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
        worstW = Math.max(worstW, Math.abs(g.insWeight(a) - T.windowWeight(b)));
    }
    // The shader writes 2π to 9 digits (1e-9 rad): ~1e-8 of a window, a millimetre on the ground.
    ok(worstUv < 1e-6 && worstW < 1e-5, `GLSL insUv / insWeight match the kernel across 180° (uv ${worstUv}, weight ${worstW})`);
}

// ── 9. Hysteresis ───────────────────────────────────────────────────────────────────────────
{
    const a = T.planWindow({ latDeg: 0, lonDeg: 0, altKm: 100, kmPerPx: 0.07 });
    const b = T.planWindow({ latDeg: 0.4, lonDeg: 0.3, altKm: 100, kmPerPx: 0.07 });
    const c = T.planWindow({ latDeg: 0, lonDeg: 3.5, altKm: 100, kmPerPx: 0.07 });
    const d = T.planWindow({ latDeg: 0, lonDeg: 0, altKm: 900, kmPerPx: 0.6 });
    ok(!T.needsReplan(a, b), 'a small move keeps the window');
    ok(T.needsReplan(a, c) && T.needsReplan(a, d) && T.needsReplan(a, null) && T.needsReplan(null, a), 'leaving the middle half, a new level, or none: replan');
}

// ── 10. The route: bad input, upstream down (nothing cached), the probe says so ─────────────
{
    ok(T.parseTileQuery({ layer: 'dem', ppd: '64', x: '44', y: '22' }).x === 44, 'last DEM tile at 64 px/° accepted');
    ok(T.parseTileQuery({ layer: 'dem', ppd: '64', x: '45', y: '0' }).error, 'a column past the grid refused');
    ok(T.parseTileQuery({ layer: 'image', ppd: '16', x: '0', y: '0' }).error && T.parseTileQuery({ layer: 'x', ppd: '64', x: '0', y: '0' }).error,
        'unknown layer or level refused');
    ok(T.parseTileQuery({ layer: 'image', ppd: '256', x: '1.5', y: '0' }).error, 'a fractional tile refused');
    const real = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('bucket down'); };
    try {
        const { default: route } = await import('../api/mercury/tile.js');
        const r = await route(new Request('http://x/api/mercury/tile?layer=dem&ppd=64&x=1&y=1'));
        ok(r.status === 502 && r.headers.get('cache-control') === 'no-store', 'upstream down: 502, never cached');
        const p = await route(new Request('http://x/api/mercury/tile'));
        const body = await p.json();
        ok(p.status === 200 && body.freshness === 'stale' && body.reasons.includes('dem_unreadable'), 'the probe answers 200 stale and names the file');
        const bad = await route(new Request('http://x/api/mercury/tile?layer=dem&ppd=63&x=1&y=1'));
        ok(bad.status === 400, 'a bad level is a 400');
    } finally { globalThis.fetch = real; }
}

console.log(`mercury-tiles: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

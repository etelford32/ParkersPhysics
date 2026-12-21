#!/usr/bin/env node
/**
 * Bake the 30 m → 10 m tone curve EarthView applies to its HLS tier
 * (EARTHVIEW_TERRAIN_ZOOM_PLAN.md 2.2, "match UP"; kernel: js/tier-match.js
 * fitToneCurve).
 *
 *   node scripts/build-tier-looks.mjs --measure   (network) re-measure the block
 *        pairs from REAL tiles: at each place the 30 m HLS composite of one
 *        GIBS level-11 tile (built exactly as the page builds it) against the
 *        four level-12 tiles of our own Sentinel-2 mosaic over it (built with
 *        the route's own buildS2Tile), averaged over 8-px blocks (~240 m);
 *        writes data/imagery/tier-looks-pairs.json.gz
 *   node scripts/build-tier-looks.mjs --from <pairs.json>   import a saved measurement
 *   node scripts/build-tier-looks.mjs            fit the curve from the stored
 *        pairs and write js/tier-looks-data.js
 *   node scripts/build-tier-looks.mjs --check    exit 1 if the module is stale
 *
 * Every number the module carries is measured here: the curve itself and, per
 * place, the median block ΔE with no toning, through a curve fitted WITHOUT
 * that place (leave-one-out — the honest figure for a place the curve has
 * never seen) and through that place's own best line (in-sample, the bound a
 * per-window fit could reach if 10 m tiles were there to fit against).
 * The stored pairs are REAL data: never hand-edit them.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitToneCurve, blockMedianDeltaE, lutMap, fitTierMatch, pairBlocks, poolPairs } from '../js/tier-match.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAIRS = path.join(ROOT, 'data/imagery/tier-looks-pairs.json.gz');
const OUT = path.join(ROOT, 'js/tier-looks-data.js');

export const PLACES = [
    ['denver', 39.748, -104.997], ['grand-canyon', 36.06, -112.11], ['manhattan', 40.765, -73.98],
    ['giza', 29.979, 31.134], ['palm-jumeirah', 25.112, 55.139], ['venice', 45.438, 12.333],
    ['cape-town', -33.94, 18.42], ['uluru', -25.345, 131.036], ['iowa', 41.9, -93.6],
    ['paris', 48.86, 2.35], ['tokyo', 35.68, 139.76], ['sahara', 23.4, 10.0], ['amazon', -3.1, -60.0],
];
const BLOCK_PX = 8;

const u8b64 = (a) => Buffer.from(Uint8Array.from(a, v => Math.max(0, Math.min(255, Math.round(v))))).toString('base64');
const b64u8 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

function writePairs(places, measuredAt) {
    const doc = { what: 'HLS 30 m composite vs our Sentinel-2 10 m mosaic, block means (8-bit sRGB)',
        blockPx: BLOCK_PX, measuredAt, places };
    fs.mkdirSync(path.dirname(PAIRS), { recursive: true });
    fs.writeFileSync(PAIRS, zlib.gzipSync(JSON.stringify(doc), { level: 9 }));
    console.log(`wrote ${path.relative(ROOT, PAIRS)} (${places.length} places)`);
}

async function measure() {
    const { parseTiffIfds } = await import('../js/glo30.js');
    const { buildS2Tile, periodFor } = await import('../js/s2-mosaic.js');
    const H = await import('../js/hls-composite.js');
    const { decodePng } = await import('./lib/sdo-synth.mjs');
    const retry = async (fn) => { try { return await fn(); } catch { await new Promise(r => setTimeout(r, 400)); return fn(); } };
    const io = { parseTiffIfds, inflate: (b) => zlib.inflateSync(b),
        fetchText: (u) => retry(async () => { const r = await fetch(u); if (!r.ok) throw new Error('list ' + r.status); return r.text(); }),
        fetchRange: (u, a, b) => retry(async () => {
            const r = await fetch(u, { headers: { Range: `bytes=${a}-${b}` } });
            if (r.status === 404 || r.status === 403) return null;
            if (r.status !== 206 && r.status !== 200) throw new Error('HTTP ' + r.status);
            return new Uint8Array(await r.arrayBuffer());
        }) };
    const places = [];
    for (const [id, lat, lon] of PLACES) {
        const z = 11, span = 288 / 2 ** z, row = Math.floor((90 - lat) / span), col = Math.floor((lon + 180) / span);
        const stack = [];
        for (const L of H.candidateLooks(Date.now())) {
            if (stack.length >= H.HLS_MAX_LOOKS) break;
            const r = await fetch(H.hlsTileUrl(L.layerId, L.date, z, row, col)).catch(() => null);
            if (!r || !r.ok) continue;
            let d; try { d = decodePng(Buffer.from(await r.arrayBuffer())).rgba; } catch { continue; }
            if (H.validFraction(d) >= H.HLS_MIN_LOOK_COVER) stack.push(d);
        }
        if (stack.length < H.HLS_MIN_LOOKS) { console.log(id, 'skipped: only', stack.length, 'clear 30 m looks'); continue; }
        const hls = { data: H.medianComposite(stack).data, w: 512, h: 512,
            bounds: { latMin: 90 - (row + 1) * span, latSpan: span, lonMin: col * span - 180, lonSpan: span } };
        const parts = [];
        for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) {
            const s2 = span / 2, r2 = 2 * row + dr, c2 = 2 * col + dc;
            let t; try { t = await buildS2Tile({ z: 12, row: r2, col: c2, period: periodFor(Date.now()) }, io); } catch (e) { console.log(id, '10 m tile failed:', e.message); continue; }
            if (!t.rgba) continue;
            parts.push(pairBlocks({ data: t.rgba, w: 512, h: 512,
                bounds: { latMin: 90 - (r2 + 1) * s2, latSpan: s2, lonMin: c2 * s2 - 180, lonSpan: s2 } }, hls, BLOCK_PX));
        }
        const p = poolPairs(parts);
        console.log(id, p.n, 'blocks');
        places.push({ id, lat, lon, n: p.n, hls: u8b64(p.c), s2: u8b64(p.f) });
    }
    writePairs(places, new Date().toISOString().slice(0, 10));
}

function importFrom(file) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const places = PLACES.filter(([id]) => raw[id]).map(([id, lat, lon]) => {
        const r = raw[id];
        return { id, lat, lon, n: r.n, hls: u8b64(r.hls), s2: u8b64(r.s2) };
    });
    writePairs(places, '2026-12-21');
}

function readPairs() {
    const doc = JSON.parse(zlib.gunzipSync(fs.readFileSync(PAIRS)).toString('utf8'));
    doc.places = doc.places.map(p => ({ ...p, f: b64u8(p.hls), c: b64u8(p.s2) }));   // moved = HLS, reference = 10 m
    return doc;
}

export function build() {
    const doc = readPairs();
    const all = fitToneCurve(doc.places);
    if (!all.ok) throw new Error('curve refused: ' + all.reason);
    const places = doc.places.map(p => {
        const loo = fitToneCurve(doc.places.filter(q => q !== p));
        const line = fitTierMatch(p, { estimator: 'moments', robust: true });
        const g = line.fitted?.gain || line.gain, o = line.fitted?.offset || line.offset;
        return { id: p.id, n: p.n,
            none: +blockMedianDeltaE(p).toFixed(1),
            curve: +blockMedianDeltaE(p, lutMap(loo.lut)).toFixed(1),
            ownLine: +blockMedianDeltaE(p, (ch, v) => g[ch] * v + o[ch]).toFixed(1) };
    });
    const med = (k) => { const a = places.map(p => p[k]).sort((x, y) => x - y); return a[a.length >> 1]; };
    const summary = { places: places.length, blocks: all.n, medianNone: med('none'), medianCurve: med('curve'), medianOwnLine: med('ownLine'),
        worse: places.filter(p => p.curve > p.none).map(p => p.id) };
    const arr = (L) => `[${Array.from(L).join(',')}]`;
    return `// GENERATED by scripts/build-tier-looks.mjs from data/imagery/tier-looks-pairs.json.gz — do not edit.
// The tone curve that brings the 30 m HLS composite to our 10 m mosaic's look
// (js/tier-match.js fitToneCurve; EARTHVIEW_TERRAIN_ZOOM_PLAN.md 2.2).
export const TIER_LOOK_MEASURED_AT = ${JSON.stringify(doc.measuredAt)};
export const HLS_TO_S2_LUT = [
  ${arr(all.lut[0])},
  ${arr(all.lut[1])},
  ${arr(all.lut[2])},
];
/** Median block ΔE per place: none / curve fitted WITHOUT the place / the place's own line (in-sample). */
export const TIER_LOOK_SCORES = ${JSON.stringify(places)};
export const TIER_LOOK_SUMMARY = ${JSON.stringify(summary)};
`;
}

const args = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]}`) {
    if (args.includes('--measure')) await measure();
    else if (args[0] === '--from') importFrom(args[1]);
    const text = build();
    if (args.includes('--check')) {
        const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
        if (have !== text) { console.error('js/tier-looks-data.js is stale: run node scripts/build-tier-looks.mjs'); process.exit(1); }
        console.log('tier-looks: up to date');
    } else {
        fs.writeFileSync(OUT, text);
        console.log(`wrote ${path.relative(ROOT, OUT)}`);
        console.log(text.split('\n').filter(l => l.startsWith('export const TIER_LOOK_S')).join('\n'));
    }
}

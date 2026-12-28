#!/usr/bin/env node
/**
 * earthview-survey.mjs — ten fixed views of EarthView beside the satellite
 * photograph, with the numbers EARTHVIEW_VISUALS_PLAN.md judges the look by.
 *
 *   npm run dev                                       (in another terminal)
 *   node scripts/earthview-survey.mjs                 survey now; stores every picture it used
 *   node scripts/earthview-survey.mjs --again <dir>   the same survey from the stored pictures, and compare
 *
 *   --base <url>   default http://localhost:3000 (https://parkersphysics.com works too)
 *   --gpu          a visible browser on this computer's graphics card: frame times become real
 *   --only 3d|flat one of the two cloud paths        --views a,b   some of the views
 *   --name <text>  folder name (default: the time)
 *   --query <text> added to the page's address, e.g. cloudtone=legacy for the look before 2026-12-28
 *
 * Writes validation-output/earthview-survey/<name>/: index.html (look here),
 * numbers.json, the frames, and inputs/ (the stored pictures, for --again).
 *
 * The page's clock is set to the survey's own moment, so a repeat asks for the
 * same pictures. Frame times on a software renderer say nothing about a real
 * computer, and the report says which one it was.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { decodePng, encodePng } from '../tests/helpers/cloud-source.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), opt = (n, d = null) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const base = opt('base', 'http://localhost:3000'), gpu = args.includes('--gpu'), again = opt('again');
const SCREEN = { width: 1280, height: 800 };
let W = SCREEN.width, H = SCREEN.height;               // the canvas's own size, read off the first frame

// ── What is looked at ───────────────────────────────────────────────────────
/** pitch −90 = straight down. `photo` false: a slanted view, where no map picture can stand beside it. */
export const VIEWS = [
    { id: 'opening',  title: 'How the page opens' },
    { id: 'americas', title: 'The Americas',             lat: -15, lon: -80,  km: 16000 },
    { id: 'africa',   title: 'Africa and Europe',        lat: 15,  lon: 15,   km: 16000 },
    { id: 'asia',     title: 'Asia and Australia',       lat: 5,   lon: 125,  km: 16000 },
    { id: 'pacific',  title: 'Low cloud off Peru',       lat: -19, lon: -85,  km: 2500 },
    { id: 'atlantic', title: 'North Atlantic fronts',    lat: 38,  lon: -45,  km: 2500 },
    { id: 'sahara',   title: 'The Sahara',               lat: 23,  lon: 10,   km: 2500 },
    { id: 'southern', title: 'Southern Ocean',           lat: -52, lon: -80,  km: 2500 },
    { id: 'horizon',  title: 'The horizon from 400 km',  lat: -20, lon: -95,  km: 400, heading: 90, pitch: -14, fov: 45 },
    { id: 'close',    title: 'Close, over the sea',      lat: -20, lon: -86,  km: 120, heading: 0,  pitch: -25, fov: 45 },
];
/** Cloud cover compared with NASA's own mask (degrees). */
export const BOXES = {
    'Pacific off Peru': { s: -30, n: -8, w: -92, e: -78 }, 'North Atlantic': { s: 25, n: 45, w: -60, e: -30 },
    'South Atlantic': { s: -30, n: -5, w: -35, e: -10 }, 'Namibia, Angola coast': { s: -28, n: -8, w: -5, e: 12 },
    Sahara: { s: 18, n: 28, w: -8, e: 30 }, Mediterranean: { s: 32, n: 42, w: 5, e: 30 },
    'Southern Africa': { s: -33, n: -20, w: 15, e: 32 }, 'Indian Ocean': { s: -40, n: -15, w: 55, e: 95 },
};
const views = VIEWS.filter((v) => !opt('views') || opt('views').split(',').includes(v.id));
// Without a graphics card the page would drop its 3-D clouds after a few slow frames; pinned, they stay. On a
// real card nothing is pinned: whether they hold is part of the result (each frame records which clouds it shows).
const paths = { '3d': gpu ? '?volumetric=1' : '?volumetric=1&cloud_quality=1&cloud_steps=24', flat: '?volumetric=0' };
if (opt('query')) for (const k of Object.keys(paths)) paths[k] += `&${opt('query')}`;
if (opt('only')) for (const k of Object.keys(paths)) if (k !== opt('only')) delete paths[k];

// ── The moment, and the stored pictures ─────────────────────────────────────
const before = again ? JSON.parse(readFileSync(join(again, 'numbers.json'), 'utf8')) : null;
const TEN = 600_000;
const at = before ? Date.parse(before.at) : Math.floor(Date.now() / TEN) * TEN + 60_000;      // a minute past: a slow survey stays inside the ten
const stamp = new Date(at).toISOString().slice(0, 16).replace(':', '');
const dir = join(ROOT, 'validation-output', 'earthview-survey', opt('name', again ? `${stamp}-again` : stamp));
const store = again ? join(again, 'inputs') : join(dir, 'inputs');
mkdirSync(store, { recursive: true }); mkdirSync(dir, { recursive: true });

const inflight = new Map();
/** A picture or feed, from the store or (first time) the network. `null` body = it was not there. */
function stored(url) {
    const f = join(store, createHash('sha256').update(url).digest('hex').slice(0, 24));
    if (!inflight.has(f)) inflight.set(f, (async () => {
        if (existsSync(`${f}.json`)) { const m = JSON.parse(readFileSync(`${f}.json`, 'utf8')); return { ...m, body: m.status === 200 ? readFileSync(f) : Buffer.alloc(0) }; }
        if (again) return { status: 404, type: 'text/plain', body: Buffer.alloc(0) };
        let r = { status: 504, type: 'text/plain', body: Buffer.alloc(0) };
        try {
            const q = await fetch(url, { signal: AbortSignal.timeout(60_000) });
            r = { status: q.status, type: q.headers.get('content-type') ?? '', body: Buffer.from(await q.arrayBuffer()) };
        } catch { /* recorded as missing */ }
        if (r.status === 200) writeFileSync(f, r.body);
        writeFileSync(`${f}.json`, JSON.stringify({ url, status: r.status, type: r.type }));
        return r;
    })());
    return inflight.get(f);
}

// ── The photograph beside it ────────────────────────────────────────────────
const gibs = (layer, time, w, h) => `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&CRS=EPSG:4326&FORMAT=image/png&TRANSPARENT=TRUE&STYLES=&LAYERS=${layer}&TIME=${time}&BBOX=-90,-180,90,180&WIDTH=${w}&HEIGHT=${h}`;
const opaque = (im) => { let n = 0; for (let o = 3; o < im.data.length; o += 4 * 61) n += im.data[o] > 128; return n / (im.data.length / (4 * 61)); };
async function picture(layer, times, w = 4096) {
    for (const time of times) {
        const r = await stored(gibs(layer, time, w, w / 2));
        if (r.status !== 200 || !/png/.test(r.type)) continue;
        const im = decodePng(r.body);
        if (opaque(im) > 0.05) return { ...im, layer, time };
    }
    return null;
}
const tens = Array.from({ length: 30 }, (_, i) => new Date(Math.floor(at / TEN) * TEN - (2 + i) * TEN).toISOString().slice(0, 19) + 'Z');
const days = [0, 1, 2].map((b) => new Date(at - b * 86_400_000).toISOString().slice(0, 10));
const over = (photo, lat, lon) => {
    const x = Math.floor(((lon + 540) % 360) / 360 * photo.width), y = Math.min(photo.height - 1, Math.floor((90 - lat) / 180 * photo.height)), o = (y * photo.width + x) * 4;
    return photo.data[o + 3] > 128 ? photo.data.subarray(o, o + 3) : null;
};
/** What a camera `km` over (lat, lon) would see of a flat map picture: north up, same lens and size as the page. */
function photoFrom(view, sources) {
    const D = Math.PI / 180, d = 1 + view.km / 6371, f = (H / 2) / Math.tan(((view.fov ?? 40) / 2) * D);
    const la = view.lat * D, lo = view.lon * D, n = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    const e = [-Math.sin(lo), Math.cos(lo), 0], u = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]];
    const px = new Uint8Array(W * H * 4), used = new Map();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const X = (x + 0.5 - W / 2) / f, Y = -(y + 0.5 - H / 2) / f, r = [0, 1, 2].map((i) => -n[i] + X * e[i] + Y * u[i]), L = Math.hypot(...r);
        const b = (d * (r[0] * n[0] + r[1] * n[1] + r[2] * n[2])) / L, q = b * b - (d * d - 1), o = (y * W + x) * 4;
        px[o + 3] = 255;
        if (q <= 0) continue;
        const t = -b - Math.sqrt(q), p = [0, 1, 2].map((i) => d * n[i] + (t * r[i]) / L);
        const lat = Math.asin(Math.max(-1, Math.min(1, p[2]))) / D, lon = Math.atan2(p[1], p[0]) / D;
        for (const s of sources) { const c = over(s, lat, lon); if (c) { px.set(c, o); used.set(s, (used.get(s) ?? 0) + 1); break; } }
    }
    return { width: W, height: H, data: px, from: [...used].sort((a, b) => b[1] - a[1]).map(([s]) => `${s.layer} ${s.time}`) };
}
/** Bright, colourless pixels in the middle of a frame: how much, and how much of that is near white. */
function tones(im) {
    let n = 0, cloud = 0, white = 0;
    for (let y = Math.round(im.height * 0.2); y < im.height * 0.8; y++) for (let x = Math.round(im.width * 0.3); x < im.width * 0.7; x++) {
        const o = (y * im.width + x) * 4, m = Math.min(im.data[o], im.data[o + 1], im.data[o + 2]);
        n++; if (m > 150) { cloud++; if (m > 215) white++; }
    }
    return { cloud: cloud / n, nearWhite: cloud ? white / cloud : 0 };
}

/** How well a frame's light and dark follow the photograph's over the same ground (correlation, 15-pixel blocks: a cloud moves a little between the two). */
function follows(im, ph) {
    const B = 15, xs = [], ys = [], lum = (p, o) => 0.3 * p[o] + 0.59 * p[o + 1] + 0.11 * p[o + 2];
    for (let y = Math.round(im.height * 0.2); y + B < im.height * 0.8; y += B) for (let x = Math.round(im.width * 0.3); x + B < im.width * 0.7; x += B) {
        let a = 0, b = 0, black = 0;
        for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const o = ((y + j) * im.width + x + i) * 4, q = lum(ph.data, o); if (q < 2) black++; a += lum(im.data, o); b += q; }
        if (black < 25) { xs.push(a / B ** 2); ys.push(b / B ** 2); }
    }
    const m = (v) => v.reduce((s, x) => s + x, 0) / v.length, mx = m(xs), my = m(ys);
    let sxy = 0, sxx = 0, syy = 0;
    xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
    return { r: sxy / Math.sqrt(sxx * syy), level: mx, photoLevel: my };
}

// The page's base maps come from a public code host; the repository carries the same NASA pictures.
const MAPS = { 'earth-blue-marble.jpg': 'day-2k.webp', 'earth-night.jpg': 'lights-2k.webp', 'earth-water.png': 'water-2k.webp', 'earth-topology.png': 'relief-2k.webp' };

// ── The page ────────────────────────────────────────────────────────────────
async function shoot(kind, query) {
    const browser = await chromium.launch(gpu ? { headless: false, args: ['--ignore-gpu-blocklist', '--disable-frame-rate-limit'] } : {});
    const page = await browser.newPage({ viewport: SCREEN });
    await page.addInitScript((t0) => {                                        // the page's clock starts at the survey's moment
        const Real = Date, shift = t0 - Real.now();
        globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } };
        try { localStorage.setItem('pp_consent_v1', JSON.stringify({ v: 1, ts: Real.now(), analytics: false })); } catch { /* private mode */ }
    }, at);
    const keep = (u) => /wvs\.earthdata|gibs\.earthdata|three-globe@|\/api\/(imagery\/gmgsi|weather\/grid)/.test(u);
    await page.route((u) => keep(u.href), async (r) => {
        const url = r.request().url(), map = MAPS[url.match(/three-globe@[^/]+\/example\/img\/([^?]+)/)?.[1]];
        const s = map ? { status: 200, type: 'image/webp', body: readFileSync(join(ROOT, 'assets/earth', map)) } : await stored(url);
        await r.fulfill({ status: s.status, contentType: s.type || 'application/octet-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: s.body }).catch(() => {});
    });
    await page.route((u) => !keep(u.href) && !u.href.startsWith(base), (r) => r.abort());
    await page.goto(`${base}/earth.html${query}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await page.waitForFunction(() => window.__evCloudMosaic?.() && window.__evCameraMode, null, { timeout: 180_000, polling: 500 });
    const out = { renderer: await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'), x = g?.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'unknown'; }),
        sources: await page.evaluate(() => (window.__cloudDiag?.regions ?? []).map((r) => `${r.name} ${r.time}`)),
        cover: await page.evaluate((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, window.__evCloudMosaic(v)])), BOXES), views: {} };
    await page.addStyleTag({ content: 'body *{visibility:hidden!important} #c{visibility:visible!important}' });
    for (const v of views) {
        if (v.km) await page.evaluate((v) => { window.__evCameraMode.set('free', { lat: v.lat, lon: v.lon, altM: v.km * 1000, heading: v.heading ?? 0, pitch: v.pitch ?? -90 }); window.__evCameraMode.setLens(v.fov ?? 40); }, v);
        const ms = await page.evaluate(async (n) => {
            const t = []; let last = performance.now(); const t0 = last;
            for (let i = 0; i < n && (i < 7 || last - t0 < 4000); i++) { await new Promise((r) => requestAnimationFrame(r)); const now = performance.now(); t.push(now - last); last = now; }
            return t.slice(2).sort((a, b) => a - b);
        }, gpu ? 240 : 7);
        const png = await page.locator('#c').screenshot({ timeout: 120_000 });
        writeFileSync(join(dir, `${v.id}-${kind}.png`), png);
        const im = decodePng(png); W = im.width; H = im.height;
        out.views[v.id] = { ...tones(im), clouds: await page.evaluate(() => (window.__evCloudMode?.() === 'volumetric' ? '3-D' : 'flat')), frameMs: ms[ms.length >> 1], slowFrameMs: ms[Math.floor(ms.length * 0.95)] };
        console.log(`  ${kind} ${v.id}: cloud ${(100 * out.views[v.id].cloud).toFixed(0)} %, ${out.views[v.id].clouds} clouds, ${ms[ms.length >> 1].toFixed(1)} ms a frame`);
    }
    out.motion = await page.evaluate(() => window.__evCloudMotion?.()?.tracked ?? 0);
    await browser.close();
    return out;
}

const t0 = Date.now();
console.log(`EarthView at ${new Date(at).toISOString().slice(0, 16)} UTC → ${dir}`);
const photosReady = (async () => (await Promise.all([picture('GOES-East_ABI_GeoColor', tens), picture('GOES-West_ABI_GeoColor', tens), picture('VIIRS_NOAA20_CorrectedReflectance_TrueColor', days), picture('VIIRS_NOAA20_CorrectedReflectance_TrueColor', days.slice(1))])).filter(Boolean))();
const maskReady = Promise.all([0, 1].map((b) => picture('VIIRS_NOAA20_Clear_Sky_Confidence_Day', [days[b]], 2048)));
const shots = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([k, q]) => [k, await shoot(k, q)])));

const photos = await photosReady, numbers = { at: new Date(at).toISOString(), gpu, motionVectors: Object.values(shots)[0].motion, renderer: Object.values(shots)[0].renderer, sources: Object.values(shots)[0].sources, views: {}, cover: {} };
for (const v of views) {
    const row = numbers.views[v.id] = { title: v.title };
    if (v.km && v.pitch === undefined && photos.length) {
        const p = photoFrom(v, photos);
        writeFileSync(join(dir, `${v.id}-photo.png`), encodePng(W, H, (x, y) => p.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)));
        row.photo = { ...tones(p), from: p.from };
        for (const k of Object.keys(shots)) shots[k].views[v.id].tone = follows(decodePng(readFileSync(join(dir, `${v.id}-${k}.png`))), p);
    }
    for (const k of Object.keys(shots)) row[k] = shots[k].views[v.id];
}
const masks = (await maskReady).filter(Boolean);
for (const [name, b] of Object.entries(BOXES)) {
    let n = 0, c = 0, day = null;
    for (const m of masks) {                                                  // the newest day that covers the whole box
        n = c = 0; let holes = 0; day = m.time;
        for (let y = Math.floor((90 - b.n) / 180 * m.height); y < (90 - b.s) / 180 * m.height; y++) for (let x = Math.floor((b.w + 180) / 360 * m.width); x < (b.e + 180) / 360 * m.width; x++) {
            const o = (y * m.width + x) * 4; if (m.data[o + 3] < 128) { holes++; continue; } n++; c += m.data[o + 1] > 150;
        }
        if (n && holes / (n + holes) < 0.02) break;
        n = 0;
    }
    numbers.cover[name] = { earthview: Object.values(shots)[0].cover[name], nasa: n ? c / n : null, nasaDay: n ? day : null };
}
writeFileSync(join(dir, 'numbers.json'), JSON.stringify(numbers, null, 1));

// ── The report ──────────────────────────────────────────────────────────────
const pc = (x) => (x == null ? '—' : `${(100 * x).toFixed(0)} %`), kinds = Object.keys(shots), soft = /swiftshader|llvmpipe|software/i.test(numbers.renderer);
const cell = (v, k) => { const d = numbers.views[v.id][k]; return d ? `<td><img src="${v.id}-${k}.png" loading="lazy"><p>cloud ${pc(d.cloud)}, near white ${pc(d.nearWhite)}${d.tone ? `, follows the photograph ${d.tone.r.toFixed(2)}` : ''}${k === '3d' && d.clouds !== '3-D' ? ', <b>the page had switched to flat clouds</b>' : ''}${d.frameMs ? `, ${d.frameMs.toFixed(1)} ms a frame (slowest 5 %: ${d.slowFrameMs.toFixed(1)})` : ''}${d.from ? `<br>${d.from.join('; ')}` : ''}</p></td>` : '<td></td>'; };
writeFileSync(join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>EarthView survey ${stamp}</title>
<style>body{font:15px/1.45 system-ui;margin:24px;background:#0b0e14;color:#dde3ee}img{width:100%;display:block}table{border-collapse:collapse;width:100%}td,th{padding:6px;vertical-align:top;text-align:left}p{margin:4px 0;color:#9fb0c8;font-size:13px}.n td,.n th{border-bottom:1px solid #243}.n{width:auto}</style>
<h1>EarthView beside the satellite, ${numbers.at.slice(0, 16).replace('T', ' ')} UTC</h1>
<p>Drawn by: ${numbers.renderer}${soft ? '. This is a software renderer: the frame times say nothing about a real computer.' : ''}</p><p>Cloud pictures used: ${numbers.sources.join('; ')}</p><p>Cloud motion measured at ${numbers.motionVectors} places.</p>
<h2>Cloud cover</h2><p>NASA's own cloud mask is seen once a day at about 13:30 local time, so it is hours away in some places.</p>
<table class="n"><tr><th>Where<th>EarthView<th>NASA mask<th>Mask from</tr>${Object.entries(numbers.cover).map(([k, c]) => `<tr><td>${k}<td>${pc(c.earthview)}<td>${pc(c.nasa)}<td>${c.nasaDay ?? '—'}</tr>`).join('')}</table>
<h2>Views</h2><table><tr><th>Photograph</th>${kinds.map((k) => `<th>EarthView, ${k === '3d' ? '3-D clouds' : 'flat clouds (phones)'}</th>`).join('')}</tr>
${views.map((v) => `<tr><td colspan="${1 + kinds.length}"><h3>${v.title}</h3></td></tr><tr>${cell(v, 'photo')}${kinds.map((k) => cell(v, k)).join('')}</tr>`).join('\n')}</table>`);
console.log(`cloud cover, EarthView / NASA: ${Object.entries(numbers.cover).map(([k, c]) => `${k} ${pc(c.earthview)} / ${pc(c.nasa)}`).join('; ')}`);
console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s — open ${join(dir, 'index.html')}`);

if (before) {
    const bad = [];
    for (const [k, c] of Object.entries(numbers.cover)) for (const f of ['earthview', 'nasa']) if (c[f] !== before.cover[k]?.[f]) bad.push(`${k} ${f}: ${before.cover[k]?.[f]} → ${c[f]}`);
    for (const v of views) for (const k of ['photo', ...kinds]) for (const f of ['cloud', 'nearWhite']) {
        const a = before.views[v.id]?.[k]?.[f], b = numbers.views[v.id][k]?.[f];
        if (a != null && b != null && Math.abs(a - b) > (k === 'photo' ? 0 : 0.03)) bad.push(`${v.id} ${k} ${f}: ${a.toFixed(3)} → ${b.toFixed(3)}`);
    }
    if (bad.length) { console.error(`NOT the same as before:\n  ${bad.join('\n  ')}`); process.exit(1); }
    console.log('the same numbers as before (cover exactly, picture tones within 3 points)');
}

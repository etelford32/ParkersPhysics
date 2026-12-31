#!/usr/bin/env node
/**
 * capture-sgra-hole.mjs — films the first screen of sagittarius.html: the simulated black hole as it would
 * look (left) and cut open (right), frame by frame, whatever the speed of the computer.
 *
 *   node dev-server.mjs &
 *   node scripts/capture-sgra-hole.mjs [--from A --to B] [--every 60 --stills DIR]
 *
 * Writes assets/sgra/hole.mp4 (or a part, hole.NNNN.mp4; join parts with ffmpeg's concat demuxer, -c copy)
 * and hole.jpg. The gas, the light and the curves are the page's own; this file only turns the camera.
 */
import { chromium } from 'playwright'; import { spawn } from 'node:child_process'; import { mkdirSync, writeFileSync } from 'node:fs';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; }, base = arg('base', 'http://localhost:3000'), dir = arg('stills', arg('out', 'assets/sgra')), every = +arg('every', 0), FPS = 24, SEC = 26, N = SEC * FPS, POSTER = 11 * FPS, from = +arg('from', 0), to = Math.min(N, +arg('to', N));
mkdirSync(dir, { recursive: true }); const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }); page.on('pageerror', (e) => { throw e; });
await page.goto(`${base}/sagittarius.html`); await page.waitForFunction(() => window.__hole?.run()?.get(0) && window.__hole.seen.ready(), null, { timeout: 120_000 });
await page.evaluate(([SEC]) => {
    const g = window.__hole, a = document.getElementById('bh-seen'), b = document.getElementById('bh-cut'); g.H.playing = false; for (const [e, l, w] of [[a, 0, 720], [b, 721, 559]]) { document.body.append(e); e.style.cssText = `position:fixed;left:${l}px;top:0;width:${w}px;height:720px;z-index:99999;margin:0;background:#05060c`; e.querySelector('figcaption').hidden = true; } g.seen.fine = 0.8; const out = document.createElement('canvas'); out.width = 1920; out.height = 1080; g.out = out;
    const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * x * (x * (6 * x - 15) + 10); }, r = g.run(), T = (r.frames - 1) * r.every;
    // the whole run once: cut from the side while the field piles up, from above once it breaks out
    g.plan = (s) => { const top = s > 7; return { t: T * Math.min(1, s / (SEC - 0.5)), top, inc: 74 - 44 * ease((s - 2.5) / 7) + 42 * ease((s - 17) / 7), az: -70 * ease(s / SEC), span: 25 - 5 * ease((s - 2.5) / 6) + 8 * ease((s - 10) / 8), cut: top ? 34 + 16 * ease((s - 11) / 10) : 34 - 10 * ease((s - 1) / 6), guides: (s > 1 && s < 6.2) || (s > 8 && s < 13) }; };
    g.shot = async (k, FPS, dry) => { const s = k / FPS, p = g.plan(s), q = g.plan(Math.max(0, s - 1 / FPS)), { t, ...o } = p; await g.film(t, Math.max(0, t - q.t), { ...o, dry }); if (dry) return ''; const c = out.getContext('2d'); c.fillStyle = '#05060c'; c.fillRect(0, 0, 1920, 1080); for (const [id, x, w] of [['bh-seen-gl', 0, 1080], ['bh-seen-over', 0, 1080], ['bh-cut-gl', 1082, 838], ['bh-cut-over', 1082, 838]]) c.drawImage(document.getElementById(id), x, 0, w, 1080);
        const text = (t, x, y, f, col, al = 'left') => { c.font = f; c.textAlign = al; c.fillStyle = col; c.shadowColor = 'rgba(0,0,0,.9)'; c.shadowBlur = 9; c.fillText(t, x, y); c.shadowBlur = 0; }, F = '"Segoe UI", system-ui, sans-serif'; text('Sagittarius A*, simulated', 40, 62, `600 34px ${F}`, '#fff'); text('What it would look like', 40, 98, `400 24px ${F}`, '#cfd6ea'); text(o.top ? 'The same moment, cut open, from above' : 'The same moment, cut open, from the side', 1112, 62, `400 24px ${F}`, '#cfd6ea');
        text(g.now(), 40, 1044, `400 24px ${F}`, '#fff'); text('parkersphysics.com', 1880, 1044, `400 20px ${F}`, 'rgba(207,214,234,.75)', 'right'); const b = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.96)), u = new Uint8Array(await b.arrayBuffer()); let str = ''; for (let i = 0; i < u.length; i += 32768) str += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(str); };
}, [SEC]);
const shot = async (k, dry = false) => Buffer.from(await page.evaluate((a) => window.__hole.shot(...a), [k, FPS, dry]), 'base64'), t0 = Date.now();
if (every) { for (let k = from; k < to; k += every) writeFileSync(`${dir}/hole-${String(k).padStart(4, '0')}.jpg`, await shot(k)); console.log(`stills in ${((Date.now() - t0) / 1000).toFixed(0)} s`); }
else { for (let k = Math.max(0, from - 12); k < from; k++) await shot(k, true); // so the specks have their tails when a part begins
    const file = `${dir}/hole${from || to < N ? `.${String(from).padStart(4, '0')}` : ''}.mp4`, ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', `${FPS}`, '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] }), done = new Promise((ok, no) => ff.on('close', (c) => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
    for (let k = from; k < to; k++) { if (!ff.stdin.write(await shot(k))) await new Promise((r) => ff.stdin.once('drain', r)); if (k % 60 === 0) console.log(`${k}/${to} ${((Date.now() - t0) / 1000).toFixed(0)} s`); } ff.stdin.end(); await done; if (from <= POSTER && POSTER < to) writeFileSync(`${dir}/hole.jpg`, await shot(POSTER)); console.log(`${file} done in ${((Date.now() - t0) / 1000).toFixed(0)} s`); }
await browser.close();

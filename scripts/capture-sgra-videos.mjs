#!/usr/bin/env node
/**
 * capture-sgra-videos.mjs — films sagittarius.html, frame by frame.
 *
 *   node dev-server.mjs &
 *   node scripts/capture-sgra-videos.mjs [--only together,around,earth,stars] [--gpu]
 *        [--every 12 --stills DIR]   stills only, every 12th frame, to look at first
 *        [--from A --to B]           part of a film (frames A … B−1): four parts at once are
 *                                    twice as fast; join them with ffmpeg's concat demuxer, -c copy
 *
 * The page draws every frame itself, with its own clock set to that frame's
 * moment, so a slow computer makes the same film as a fast one. The camera moves
 * below are the only thing this file decides. Writes assets/sgra/<name>.mp4 and a
 * poster. Captions are part of the picture because a film travels without its page.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { FILMS } from '../js/sgra/films.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] == null ? true : process.argv[i + 1]; };
const base = arg('base', 'http://localhost:3000'), only = String(arg('only', Object.keys(FILMS).join())).split(','), every = +arg('every', 0), dir = arg('out', 'assets/sgra'), stills = arg('stills', null);
mkdirSync(stills || dir, { recursive: true });
const browser = await chromium.launch({ args: arg('gpu', false) ? ['--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

for (const name of only) {
    const film = FILMS[name], N = Math.round(film.seconds * film.fps), from = +arg('from', 0), to = Math.min(N, +arg('to', N)), t0 = Date.now();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }); page.on('pageerror', (e) => { throw e; });
    await page.goto(`${base}/sagittarius.html?view=ring`); await page.waitForFunction(() => window.__sgra?.S.stage === 'fine' && window.__sgra.S.expose, null, { timeout: 120_000 });
    await page.evaluate(async () => {
        const g = window.__sgra, box = document.getElementById('sg-stage'); g.S.hold = true; document.body.append(box); box.style.cssText = 'position:fixed;inset:0;width:1280px;height:720px;z-index:99999;background:#05060c'; document.getElementById('sg-chip').hidden = document.getElementById('sg-trace').hidden = document.getElementById('sg-hint').hidden = true;
        g.stage.resize(); g.stage.fine = 1; g.S.best = false; g.S.gasBest = true; g.S.clock = { ...g.S.clock, paused: false, live: false, rate: 60 }; g.film = await import('/js/sgra/films.js'); const out = document.createElement('canvas'); out.width = 1920; out.height = 1080; g.out = out;
    });
    const shot = (k, type) => page.evaluate(async ([name, k, type]) => { const g = window.__sgra; await g.gasReady(g.film.FILMS[name].scene(k).ms); g.film.drawFrame(g, name, k, g.out, [document.getElementById('sg-gl'), document.getElementById('sg-over')]); const b = await new Promise((r) => g.out.toBlob(r, type, 0.97)); let s = ''; const u = new Uint8Array(await b.arrayBuffer()); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }, [name, k, type]);
    if (every) { for (let k = from; k < to; k += every) writeFileSync(`${stills || dir}/${name}-${String(k).padStart(4, '0')}.jpg`, Buffer.from(await shot(k, 'image/jpeg'), 'base64')); console.log(`${name}: ${Math.ceil((to - from) / every)} stills in ${((Date.now() - t0) / 1000).toFixed(0)} s`); await page.close(); continue; }
    const part = from || to < N ? `.${String(from).padStart(4, '0')}` : '', file = `${dir}/${name}${part}.mp4`;
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', `${film.fps}`, '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', `${film.crf || 19}`, '-pix_fmt', 'yuv420p', '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] }), done = new Promise((ok, no) => ff.on('close', (c) => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
    for (let k = from; k < to; k++) { if (!ff.stdin.write(Buffer.from(await shot(k, 'image/jpeg'), 'base64'))) await new Promise((r) => ff.stdin.once('drain', r)); if (k % 60 === 0) console.log(`${name} ${k}/${N}  ${((Date.now() - t0) / 1000).toFixed(0)} s`); }
    ff.stdin.end(); await done; if (from <= film.poster && film.poster < to) writeFileSync(`${dir}/${name}.jpg`, Buffer.from(await shot(film.poster, 'image/jpeg'), 'base64')); // scale to 1280 for the page
    console.log(`${file} done in ${((Date.now() - t0) / 1000).toFixed(0)} s`); await page.close();
}
await browser.close();

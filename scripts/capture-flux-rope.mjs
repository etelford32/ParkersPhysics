#!/usr/bin/env node
/**
 * scripts/capture-flux-rope.mjs — reference frames of flux-rope-live.html
 * for judging its visuals (FLUX_ROPE_AAA_PLAN.md §5). Feeds are MOCKED (six
 * active regions, two CMEs in flight) so the frames are comparable from one
 * run to the next; they are not a picture of today's Sun.
 *
 *   node dev-server.mjs &                       # PORT=8000
 *   node scripts/capture-flux-rope.mjs --out <dir> [--base http://localhost:8000]
 *        [--hours 30,70,110] [--shot train|nose|earth|top|sun] [--hq] [--query '?glscale=1'] [--sun] [--slow]
 *
 * --hq boots at the page's own setting and THEN switches the raymarch to full
 * resolution and the GPU step floor (view.setQuality) — what a GPU draws,
 * at seconds per frame on a software renderer.
 *
 * --query '?glscale=1' forces full resolution and the GPU step size on a
 * software renderer (seconds per frame: add --slow). Run with the proxy
 * variables unset. Prints ms/frame per hour and the WebGL renderer.
 */
import { chromium } from '@playwright/test';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] == null ? true : process.argv[i + 1]); };
const OUT = arg('out', null);
if (!OUT || OUT === true) { console.error('usage: capture-flux-rope.mjs --out <dir> [--base url] [--hours 30,70] [--query ?glscale=1] [--sun] [--slow]'); process.exit(2); }
const BASE = arg('base', 'http://localhost:8000');
const hs = String(arg('hours', '30,70,110')).split(',').map(Number);
const qs = arg('query', '') === true ? '' : arg('query', '');
const SHOT = arg('shot', null);
const SUN = arg('sun', false) === true, HQ = arg('hq', false) === true, SLOW = arg('slow', false) === true || HQ;
const tag = 'frame';
(await import('node:fs')).mkdirSync(OUT, { recursive: true });
const now = Date.now(); const day = new Date(now).toISOString().slice(0, 10);
const row = (region, lat, lon, m, x, area = 400) => ({ region, observed_date: day,
  location: `${lat >= 0 ? 'N' : 'S'}${String(Math.abs(lat)).padStart(2, '0')}${lon >= 0 ? 'W' : 'E'}${String(Math.abs(lon)).padStart(2, '0')}`,
  latitude_deg: lat, stonyhurst_lon_deg: lon, area, spot_class: 'Ekc', mag_class: 'Beta-Gamma-Delta', c_flare_probability: 90, m_flare_probability: m, x_flare_probability: x });
const regions = { data: { regions: [row(4901, -12, -25, 70, 25, 800), row(4902, 18, 5, 55, 15, 500), row(4903, 24, 48, 20, 2, 200), row(4904, -20, -62, 35, 5, 300), row(4905, 9, 71, 10, 1, 120), row(4906, -28, 20, 5, 1, 60)] } };
const cmes = [
  { time: new Date(now - 30 * 3600e3).toISOString(), cme_id: 'LIVE-A', most_accurate: true, speed_km_s: 780, latitude_deg: -6, longitude_deg: 8, half_angle_deg: 34, earth_directed: true, note: '' },
  { time: new Date(now - 14 * 3600e3).toISOString(), cme_id: 'LIVE-B', most_accurate: true, speed_km_s: 1250, latitude_deg: 4, longitude_deg: -12, half_angle_deg: 40, earth_directed: true, note: '' } ];
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.setDefaultTimeout(HQ ? 300000 : 30000);
page.on('pageerror', (e) => console.log('PAGEERR', String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|ERR_/.test(m.text())) console.log('CONSOLE', m.text().slice(0, 600)); });
await page.addInitScript(() => { try { localStorage.setItem('pp_consent_v1', JSON.stringify({ strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 })); } catch (e) {} });
await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
await page.route('**/api/noaa/**', (r) => r.abort());
await page.route('**/api/cme/**', (r) => r.abort());
await page.route('**/api/noaa/regions**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(regions) }));
await page.route('**/api/donki/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { cmes } }) }));
await page.goto(`${BASE}/flux-rope-live.html` + qs, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => /LIVE/.test(document.getElementById('frl-mode')?.textContent || ''), null, { timeout: 90000 });
await page.waitForTimeout(4000);
if (HQ) await page.evaluate(() => window.__frlSim.view().setQuality({ scale: 1, stepPx: 1.25 }));
console.log('renderer:', await page.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c?.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; }));
for (const h of hs) {
  await page.evaluate((hh) => { const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click();
    const t = document.getElementById('frl-time'); t.value = hh; t.dispatchEvent(new Event('input')); }, h);
  if (SHOT && SHOT !== true) await page.evaluate((id) => window.__frlSim.takeShot(id), SHOT);
  await page.waitForTimeout(SLOW ? 14000 : 3500);
  const ms = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { if (++n < 4) requestAnimationFrame(f); else res((performance.now() - t0) / 3); }; requestAnimationFrame(f); }));
  console.log(`+${h}h ms/frame`, ms.toFixed(0));
  const box = await page.evaluate(() => { const r = document.querySelector('.frl-stage').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await page.screenshot({ path: `${OUT}/${tag}-${h}h${SHOT && SHOT !== true ? '-' + SHOT : ''}.png`, clip: box, timeout: 300000 });
}
if (SUN) { await page.click('#frl-cam-sun'); await page.waitForTimeout(SLOW ? 14000 : 5000); const box = await page.evaluate(() => { const r = document.querySelector('.frl-stage').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); await page.screenshot({ path: `${OUT}/${tag}-sun.png`, clip: box, timeout: 300000 }); }
await b.close();

// Renders stills of soot-globe.html with headless Chromium (software GL is fine; slow).
// node cesm-kpg/render/shoot.mjs <out-dir> [base] [shot ...]   shot = view:hours[:exag]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const [out = 'cesm-kpg/results/render', base = 'http://localhost:8765', ...shots] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const list = shots.length ? shots : ['hero:0', 'limb:0'];
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
p.on('console', m => { if (m.type() === 'error') console.log('page:', m.text()); });
p.on('pageerror', e => console.log('pageerror:', e.message));
for (const s of list) {
  const [view, h, exag = '30', color = '', extra = ''] = s.split(':');
  await p.goto(`${base}/cesm-kpg/render/soot-globe.html?view=${view}&t=${h}&exag=${exag}&dpr=1&color=${color}&${extra}`);
  await p.waitForFunction(() => window.__soot?.ready, null, { timeout: 120000 });
  await p.waitForTimeout(500);
  const tag = extra.replace(/[^a-z0-9]+/gi, '-');
  const f = `${out}/soot-${view}-${String(h).padStart(3, '0')}h${color ? '-' + color : ''}${tag ? '-' + tag : ''}.png`;
  await p.screenshot({ path: f, timeout: 900000 }); console.log(f);
}
await b.close();

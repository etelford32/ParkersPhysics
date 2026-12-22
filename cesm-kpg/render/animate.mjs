// Renders an animation of soot-globe.html: one page load, the clock stepped by __soot.setTime,
// the camera held where the first frame put it (follow=0), frames encoded with ffmpeg.
// node cesm-kpg/render/animate.mjs <out.mp4> <view> <h0> <h1> <stepH> [base] [exag] [extra-query, e.g. color=height]
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [out, view = 'hero', h0 = '0', h1 = '120', step = '1', base = 'http://localhost:8765', exag = '30', extra = ''] = process.argv.slice(2);
const dir = out.replace(/\.mp4$/, '') + '-frames'; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
p.on('pageerror', e => console.log('pageerror:', e.message));
await p.goto(`${base}/cesm-kpg/render/soot-globe.html?view=${view}&t=${h0}&exag=${exag}&dpr=1&follow=0&${extra}`);
await p.waitForFunction(() => window.__soot?.ready, null, { timeout: 120000 });
let n = 0;
for (let h = Number(h0); h <= Number(h1) + 1e-9; h += Number(step)) {
  await p.evaluate(x => window.__soot.setTime(x), h);
  await p.screenshot({ timeout: 900000, path: `${dir}/f${String(n++).padStart(4, '0')}.png` });
  if (n % 10 === 0) console.log('frame', n, 'h', h);
}
await b.close();
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '12', '-i', `${dir}/f%04d.png`,
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out]);
console.log(out, n, 'frames');

#!/usr/bin/env node
/**
 * real-browser-nav.mjs — drive the nav hover scenarios in a REAL browser
 * (Safari, Google Chrome, Microsoft Edge, Firefox) over W3C WebDriver.
 *
 *   node scripts/real-browser-nav.mjs --browser safari|chrome|edge|firefox
 *        [--base http://localhost:3000] [--page /simulations.html]
 *        [--headless] [--width 1600 --height 1000] [--out dir] [--seed 1]
 *
 * WHY NOT PLAYWRIGHT: Playwright's WebKit is not Safari and its Chromium/
 * Firefox are patched builds driven over their own protocols. The nav's
 * flicker lived in exactly the layer those differ on — the order and timing
 * of pointer/compat-mouse events and :hover — so the claim "it works in
 * Safari" needs Safari. This runner speaks plain WebDriver (the protocol
 * every vendor ships a driver for: safaridriver, chromedriver, msedgedriver,
 * geckodriver) with Node's own fetch — no dependency to install.
 *
 * It runs the SAME scenarios as tests/nav-flicker.spec.js
 * (tests/helpers/nav-scenarios.mjs), including the NEGATIVE CONTROL that
 * must be reported as a flicker. Writes `<out>/<browser>.json` (the verdict,
 * the environment, and the full frame records) and a screenshot, and exits
 * non-zero on any failure.
 *
 * The driver binary is found from $CHROMEWEBDRIVER / $EDGEWEBDRIVER /
 * $GECKOWEBDRIVER (GitHub's Windows/macOS images set them), then PATH, or
 * --driver <path>. safaridriver needs `sudo safaridriver --enable` once.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';
import { runNavScenarios } from '../tests/helpers/nav-scenarios.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
    return acc;
}, []));
const BROWSER = args.browser || 'chrome';
const BASE = args.base || 'http://localhost:3000';
const PAGE = args.page || '/simulations.html';
const W = Number(args.width || 1600), H = Number(args.height || 1000);
const OUT = args.out || 'real-browser-results';
const HEADLESS = !!args.headless;

const exe = (n) => (process.platform === 'win32' ? `${n}.exe` : n);
function driverPath() {
    if (args.driver) return args.driver;
    const dirEnv = { chrome: 'CHROMEWEBDRIVER', edge: 'EDGEWEBDRIVER', firefox: 'GECKOWEBDRIVER' }[BROWSER];
    const name = { chrome: 'chromedriver', edge: 'msedgedriver', firefox: 'geckodriver', safari: 'safaridriver' }[BROWSER];
    if (!name) throw new Error(`unknown --browser ${BROWSER}`);
    if (BROWSER === 'safari') return '/usr/bin/safaridriver';
    const dir = dirEnv && process.env[dirEnv];
    if (dir) {
        for (const p of [join(dir, exe(name)), join(dir, name)]) if (existsSync(p)) return p;
    }
    return exe(name);
}

function freePort() {
    return new Promise((res, rej) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
        s.on('error', rej);
    });
}

function capabilities() {
    if (BROWSER === 'chrome') return { browserName: 'chrome', 'goog:chromeOptions': {
        args: [`--window-size=${W},${H}`, '--no-first-run', '--no-default-browser-check',
            ...(HEADLESS ? ['--headless=new'] : []), ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
        ...(args.binary ? { binary: args.binary } : {}) } };
    if (BROWSER === 'edge') return { browserName: 'MicrosoftEdge', 'ms:edgeOptions': {
        args: [`--window-size=${W},${H}`, '--no-first-run', ...(HEADLESS ? ['--headless=new'] : [])] } };
    if (BROWSER === 'firefox') return { browserName: 'firefox', 'moz:firefoxOptions': {
        args: HEADLESS ? ['-headless', `-width=${W}`, `-height=${H}`] : [],
        ...(args.binary ? { binary: args.binary } : {}) } };
    if (BROWSER === 'safari') return { browserName: 'safari' };
    throw new Error(`unknown browser ${BROWSER}`);
}

async function main() {
    mkdirSync(OUT, { recursive: true });
    const port = await freePort();
    const dpath = driverPath();
    const dargs = BROWSER === 'safari' ? ['-p', String(port)] : BROWSER === 'firefox' ? ['--port', String(port)] : [`--port=${port}`];
    console.log(`driver: ${dpath} ${dargs.join(' ')}`);
    const driver = spawn(dpath, dargs, { stdio: ['ignore', 'pipe', 'pipe'] });
    let dlog = '';
    driver.stdout.on('data', (b) => { dlog += b; });
    driver.stderr.on('data', (b) => { dlog += b; });
    const D = `http://127.0.0.1:${port}`;

    async function wd(method, path, body) {
        const r = await fetch(D + path, { method, headers: { 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || (j.value && j.value.error)) {
            throw new Error(`${method} ${path} → ${r.status} ${j.value?.error || ''}: ${String(j.value?.message || '').split('\n')[0]}`);
        }
        return j.value;
    }
    for (let i = 0; ; i++) {
        try { await wd('GET', '/status'); break; } catch (e) {
            if (i > 60) throw new Error(`driver did not start: ${e.message}\n${dlog}`);
            await new Promise(r => setTimeout(r, 250));
        }
    }

    let sid = null;
    const verdict = { browser: BROWSER, base: BASE, page: PAGE, startedAt: new Date().toISOString() };
    try {
        const sess = await wd('POST', '/session', { capabilities: { alwaysMatch: capabilities() } });
        sid = sess.sessionId;
        verdict.capabilities = { browserName: sess.capabilities.browserName, browserVersion: sess.capabilities.browserVersion,
            platformName: sess.capabilities.platformName };
        console.log(`session: ${JSON.stringify(verdict.capabilities)}`);
        const S = `/session/${sid}`;
        if (!HEADLESS || BROWSER === 'safari') {
            try { await wd('POST', `${S}/window/rect`, { x: 0, y: 0, width: W, height: H }); } catch (e) { console.log(`window/rect: ${e.message}`); }
        }
        await wd('POST', `${S}/url`, { url: BASE + PAGE });
        // Wait for the nav, then for load-time auth re-renders to land.
        for (let i = 0; i < 120; i++) {
            const ok = await wd('POST', `${S}/execute/sync`, { script: `return !!document.querySelector('body > nav .nav-drop')`, args: [] });
            if (ok) break;
            await new Promise(r => setTimeout(r, 250));
        }
        await new Promise(r => setTimeout(r, 2000));

        let cur = { x: 0, y: 0 };
        const actions = (list) => wd('POST', `${S}/actions`, { actions: [{ type: 'pointer', id: 'mouse',
            parameters: { pointerType: 'mouse' }, actions: list }] });
        const adapter = {
            exec: (expr) => wd('POST', `${S}/execute/sync`, { script: `return (${expr});`, args: [] }),
            async move(path) {
                // One pointerMove per waypoint with its own duration; batched
                // in chunks so a slow driver round trip cannot become a pause.
                for (let i = 0; i < path.length; i += 40) {
                    const chunk = path.slice(i, i + 40).map(p => ({ type: 'pointerMove', origin: 'viewport',
                        x: Math.max(0, Math.round(p.x)), y: Math.max(0, Math.round(p.y)), duration: p.dt }));
                    await actions(chunk);
                }
                if (path.length) cur = path[path.length - 1];
            },
            click: () => actions([{ type: 'pointerDown', button: 0 }, { type: 'pause', duration: 60 }, { type: 'pointerUp', button: 0 }]),
            wait: (ms) => new Promise(r => setTimeout(r, ms)),
        };
        const t0 = Date.now();
        const out = await runNavScenarios(adapter, { seed: Number(args.seed || 1), keepRecords: true, log: (s) => console.log(s) });
        console.log(`viewport ${out.env.viewport.join('x')}`);
        verdict.ok = out.ok;
        verdict.env = out.env;
        verdict.results = out.results;
        verdict.seconds = Math.round((Date.now() - t0) / 1000);
        verdict.ua = (await adapter.exec('navigator.userAgent'));
        try {
            const png = await wd('GET', `${S}/screenshot`);
            writeFileSync(join(OUT, `${BROWSER}.png`), Buffer.from(png, 'base64'));
        } catch (e) { console.log(`screenshot: ${e.message}`); }
    } catch (e) {
        verdict.ok = false;
        verdict.error = e.message;
        console.error(`ERROR: ${e.message}`);
    } finally {
        if (sid) await wd('DELETE', `/session/${sid}`).catch(() => {});
        driver.kill();
    }
    writeFileSync(join(OUT, `${BROWSER}.json`), JSON.stringify(verdict, null, 1));
    const summary = (verdict.results || []).map(r => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`).join('\n');
    console.log(`\n${BROWSER} ${verdict.capabilities?.browserVersion || ''} — ${verdict.ok ? 'OK' : 'FAILED'}\n${summary}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
        const md = `### ${BROWSER} ${verdict.capabilities?.browserVersion || ''} on ${verdict.capabilities?.platformName || process.platform} — ${verdict.ok ? '✅' : '❌'}\n\n` +
            (verdict.error ? `Error: \`${verdict.error}\`\n\n` : '') +
            (verdict.env ? `Viewport ${verdict.env.viewport.join('×')}, ${verdict.seconds}s\n\n` : '') +
            (verdict.results || []).map(r => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.problems.length && !r.expectFail ? `: ${r.problems.join('; ')}` : ''}`).join('\n') + '\n';
        writeFileSync(process.env.GITHUB_STEP_SUMMARY, md, { flag: 'a' });
    }
    process.exit(verdict.ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });

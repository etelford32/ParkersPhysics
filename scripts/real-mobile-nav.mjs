#!/usr/bin/env node
/**
 * real-mobile-nav.mjs — the nav's touch scenarios on REAL mobile browsers:
 * Safari on an iOS Simulator and Chrome on an Android emulator.
 *
 *   node scripts/real-mobile-nav.mjs --platform ios [--device iPhone|iPad]
 *   node scripts/real-mobile-nav.mjs --platform android
 *        [--base http://localhost:3000] [--page /simulations.html] [--out dir]
 *
 * WHY. tests/nav-touch.spec.js runs the touch scenarios in Playwright's
 * emulated phones (desktop engines with a touch flag). Two real bugs it found
 * were platform behaviour — WebKit sending no click for a tap on a
 * non-clickable element, touch adjustment snapping a finger to a link — and
 * that layer is exactly what an emulator approximates. So the SAME scenarios
 * (tests/helpers/nav-touch-scenarios.mjs, controls included) run here on:
 *
 *   iOS     — MOBILE Safari (the real iOS WebKit) on the Xcode simulator,
 *             driven by Apple's own safaridriver over W3C WebDriver; taps and
 *             swipes are W3C `pointerType: 'touch'` actions, i.e. delivered as
 *             touches by the browser's automation, not page-made events.
 *   Android — the real Chrome APK on an emulator (google_apis image, so adb
 *             can root it for Chrome's command-line file), driven by
 *             Playwright's Android support over adb; taps are CDP touch events
 *             and swipes CDP touch scroll gestures — the same input path
 *             chromedriver uses on a device.
 *
 * The dev server runs on the host. The iOS simulator shares the host's
 * network, so localhost works; for Android `adb reverse` maps the device's
 * localhost:PORT to the host's.
 *
 * Writes <out>/<platform>-<device>.json (verdict + env + frame records) and a
 * screenshot, appends a summary to $GITHUB_STEP_SUMMARY, exits non-zero on
 * any failure. Nothing here is a dependency of the site.
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';
import { runNavTouchScenarios } from '../tests/helpers/nav-touch-scenarios.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
    return acc;
}, []));
const PLATFORM = args.platform || 'ios';
const DEVICE = args.device || (PLATFORM === 'ios' ? 'iPhone' : 'phone');
const BASE = args.base || 'http://localhost:3000';
const PAGE = args.page || '/simulations.html';
const OUT = args.out || 'real-mobile-results';
const NAME = `${PLATFORM}-${String(DEVICE).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function freePort() {
    return new Promise((res, rej) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
        s.on('error', rej);
    });
}

// ── iOS: mobile Safari on the simulator, over safaridriver ───────────────
async function runIos(verdict) {
    let driver = null, dlog = '', exited = null, port = 0;
    let D = '';
    async function wd(method, path, body) {
        // 60 s per call: a hung safaridriver otherwise waits out Node's 5 min
        // header timeout and reports only "fetch failed".
        let r;
        try {
            r = await fetch(D + path, { method, headers: { 'content-type': 'application/json' },
                body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(path === '/session' ? 300_000 : 60_000) });
        } catch (e) { throw new Error(`${method} ${path} → ${e.name === 'TimeoutError' ? 'no answer from safaridriver in 60 s' : (e.cause?.code || e.message)}`); }
        const j = await r.json().catch(() => ({}));
        if (!r.ok || (j.value && j.value.error)) {
            throw new Error(`${method} ${path} → ${r.status} ${j.value?.error || ''}: ${String(j.value?.message || '').split('\n')[0]}`);
        }
        return j.value;
    }
    // (Re)start safaridriver. It can take a while to listen while a simulator
    // is booting, and may bind the IPv6 loopback only — try both for 60 s.
    const startDriver = async () => {
        if (driver && !exited) { driver.kill(); await sleep(3000); }
        port = await freePort();
        exited = null;
        const proc = driver = spawn('/usr/bin/safaridriver', ['-p', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
        proc.stdout.on('data', (b) => { dlog += b; });
        proc.stderr.on('data', (b) => { dlog += b; });
        proc.on('exit', (code, sig) => { if (driver === proc) exited = `exit ${code ?? sig}`; });
        for (let i = 0; ; i++) {
            D = `http://${i % 2 ? '[::1]' : '127.0.0.1'}:${port}`;
            try { await wd('GET', '/status'); break; } catch (e) {
                if (exited || i > 240) throw new Error(`safaridriver did not start (${exited || 'no answer in 60 s'}): ${e.cause?.code || e.message}\n${dlog}`);
                await sleep(250);
            }
        }
        console.log(`safaridriver on ${D}`);
    };
    await startDriver();
    let sid = null;
    try {
        // safaridriver picks (and boots, if needed) a simulator of this type.
        const caps = { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true,
            'safari:deviceType': DEVICE, ...(args.deviceName ? { 'safari:deviceName': args.deviceName } : {}) };
        let sess = null;
        for (let i = 0; i < 3 && !sess; i++) {
            // The first session on a cold simulator can time out while it boots.
            try { sess = await wd('POST', '/session', { capabilities: { alwaysMatch: caps } }); }
            catch (e) {
                console.log(`session attempt ${i + 1}: ${e.message}`);
                if (i === 2) throw e;
                // A request whose reply was lost can still have paired Safari
                // ("already paired with another WebDriver session", measured
                // on the iPad): a fresh safaridriver drops that pairing.
                await sleep(10_000);
                await startDriver();
            }
        }
        sid = sess.sessionId;
        verdict.capabilities = { browserName: sess.capabilities.browserName, browserVersion: sess.capabilities.browserVersion,
            platformName: sess.capabilities.platformName, device: sess.capabilities['safari:deviceName'] || DEVICE,
            platformVersion: sess.capabilities['safari:platformVersion'] || null };
        console.log(`session: ${JSON.stringify(verdict.capabilities)}`);
        const S = `/session/${sid}`;
        const exec = (expr) => wd('POST', `${S}/execute/sync`, { script: `return (${expr});`, args: [] });
        const boot = async () => {
            await wd('POST', `${S}/url`, { url: BASE + PAGE });
            for (let i = 0; i < 120; i++) {
                if (await exec(`!!document.querySelector('body > nav .nav-drop')`)) break;
                await sleep(250);
            }
            await sleep(2000);
        };
        await boot();
        const finger = (list) => wd('POST', `${S}/actions`, { actions: [{ type: 'pointer', id: 'finger1',
            parameters: { pointerType: 'touch' }, actions: list }] });
        const at = (x, y) => ({ x: Math.max(1, Math.round(x)), y: Math.max(1, Math.round(y)) });
        // THREE WAYS TO TAP, and the run picks one by measuring. On GitHub's
        // macOS VM safaridriver delivered a chain's pointerDown at once and
        // its pointerUp 7–12 s later (traced, on a light page too): a long
        // press, which sends no click. Rather than guess at the cause:
        const chain = (x, y) => finger([{ type: 'pointerMove', origin: 'viewport', ...at(x, y), duration: 0 },
            { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
        // The trace then showed WHERE the time goes: the finger-up is HELD
        // until the next input arrives (it reached the page 70 ms before the
        // next tap's finger-down, or after the next page load). So each mode
        // below is the tap plus a harmless input that may push it through.
        // Measured on iOS 18.6 (iPad): an empty action after the chain gave a
        // 96 ms press, a move with no press 44 ms, Release Actions also works;
        // the bare chain, a Shift key and Element Click each left a touchstart
        // with no end, and safaridriver then hung the NEXT action for 5 min —
        // so those are not offered.
        const TAPS = {
            'chain+hover': async (x, y) => { await chain(x, y); await finger([{ type: 'pointerMove', origin: 'viewport', ...at(x + 1, y), duration: 0 }]); },
            'chain+pause': async (x, y) => { await chain(x, y); await finger([{ type: 'pause', duration: 30 }]); },
            'chain+release': async (x, y) => { await chain(x, y); await wd('DELETE', `${S}/actions`); },
        };
        let tapMode = 'chain+hover';
        const adapter = {
            exec,
            reload: boot,
            tap: (x, y) => TAPS[tapMode](x, y),
            // A real finger scroll: down, drag dy over 300 ms, lift.
            swipe: (x, y, dy) => finger([{ type: 'pointerMove', origin: 'viewport', ...at(x, y), duration: 0 },
                { type: 'pointerDown', button: 0 },
                { type: 'pointerMove', origin: 'viewport', ...at(x, y + dy), duration: 300 },
                { type: 'pointerUp', button: 0 }]).then(() => finger([{ type: 'pause', duration: 30 }])), // flush the held finger-up
            wait: sleep,
        };
        verdict.tapCalibration = await calibrateTaps(adapter, TAPS, (m) => { tapMode = m; });
        await run(adapter, verdict);
        try {
            const png = await wd('GET', `${S}/screenshot`);
            writeFileSync(join(OUT, `${NAME}.png`), Buffer.from(png, 'base64'));
        } catch (e) { console.log(`screenshot: ${e.message}`); }
    } finally {
        if (sid) await wd('DELETE', `/session/${sid}`).catch(() => {});
        driver.kill();
        if (!verdict.ok && dlog) verdict.driverLog = dlog.slice(-4000);
    }
}

// ── Android: the Chrome APK on an emulator, over Playwright + adb ────────
async function runAndroid(verdict) {
    const { _android } = await import('playwright');
    const port = new URL(BASE).port || '80';
    execFileSync('adb', ['reverse', `tcp:${port}`, `tcp:${port}`]);
    // Chrome reads its command-line file only on a rooted device or with the
    // flag set; the google_apis emulator image roots with `adb root`.
    try { execFileSync('adb', ['root']); await sleep(3000); execFileSync('adb', ['wait-for-device']); } catch (e) { console.log(`adb root: ${e.message}`); }
    execFileSync('adb', ['reverse', `tcp:${port}`, `tcp:${port}`]);   // again: adb root restarts adbd
    const [dev] = await _android.devices();
    if (!dev) throw new Error('no Android device visible to adb');
    // The google_apis image updates Google Play Services on its own; when its
    // persistent process restarts, Android kills Chrome too ("depends on
    // provider …FontsProvider in dying proc", measured in logcat) and the
    // run dies on a closed page. That is the emulator, not the nav: relaunch
    // Chrome and run the whole set again, once, and say so.
    try {
        for (let attempt = 1; ; attempt++) {
            try { await runAndroidOnce(verdict, dev); return; }
            catch (e) {
                if (attempt >= 2 || !/has been closed|Target closed|crashed/i.test(e.message)) throw e;
                console.log(`Chrome was killed under the run (${e.message.split('\n')[0]}) — relaunching and running every scenario again`);
                verdict.chromeKilledRetry = true;
                await sleep(15000);
            }
        }
    } finally { dev.close(); }
}

async function runAndroidOnce(verdict, dev) {
    await dev.shell('am force-stop com.android.chrome');
    const context = await dev.launchBrowser();
    try {
        const page = context.pages()[0] || await context.newPage();
        const boot = async () => {
            await page.goto(BASE.replace(/\/\/[^/:]+/, '//localhost') + PAGE, { waitUntil: 'domcontentloaded', timeout: 90_000 });
            await page.waitForSelector('body > nav .nav-drop', { state: 'attached', timeout: 60_000 });
            await page.waitForTimeout(2000);
        };
        await boot();
        verdict.capabilities = { browserName: 'chrome', platformName: 'Android',
            device: dev.model(), browserVersion: await page.evaluate(() => (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || null) };
        console.log(`session: ${JSON.stringify(verdict.capabilities)}`);
        const cdp = await context.newCDPSession(page);
        const adapter = {
            exec: (expr) => page.evaluate(expr),
            reload: boot,
            // A tap the BROWSER synthesizes: its own timing, a real touch
            // gesture through the same input pipeline as a finger. Sending
            // touchStart / touchEnd as two CDP calls held the finger down for
            // ~460 ms on the software emulator (each call waits for a slow
            // renderer) — near Chrome's long-press time, and a long press
            // sends no click, so taps were silently lost. (page.touchscreen
            // refuses a context Playwright did not create with hasTouch.)
            tap: (x, y) => cdp.send('Input.synthesizeTapGesture', { x: Math.round(x), y: Math.round(y), duration: 50, tapCount: 1, gestureSourceType: 'touch' }),
            swipe: (x, y, dy) => cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: dy, gestureSourceType: 'touch', speed: 900 }),
            wait: (ms) => page.waitForTimeout(ms),
        };
        await run(adapter, verdict);
        try { await page.screenshot({ path: join(OUT, `${NAME}.png`) }); } catch (e) { console.log(`screenshot: ${e.message}`); }
    } finally {
        await context.close().catch(() => {});
    }
}

// One instrumented tap before the scenarios: the real event sequence a
// device delivers for a tap on a caret (types, pointerType, targets, times),
// printed to the job log — artifacts cannot be read from every machine, and
// a sequence is what explains a failure the scenarios only measure.
const TRACE_JS = `(function(){ if (window.__tapTrace) return 1; var t0 = performance.now(), L = window.__tapTrace = [];
  function who(n){ if (!n || !n.closest) return String(n && n.nodeName); var d = n.closest('.nav-drop');
    return (n.className && typeof n.className === 'string' ? n.nodeName.toLowerCase() + '.' + n.className.trim().split(/\\s+/)[0] : n.nodeName.toLowerCase())
      + (d ? '[' + d.getAttribute('data-drop') + ']' : '') + (n.closest('nav') ? '' : ' (outside nav)'); }
  ['touchstart','touchend','touchcancel','pointerdown','pointerup','pointercancel','pointerover','pointerenter','pointerleave','mouseover','mousedown','mouseup','click'].forEach(function(k){
    document.addEventListener(k, function(e){ L.push(Math.round(performance.now() - t0) + ' ' + k + (e.pointerType ? ':' + e.pointerType : '') + ' ' + who(e.target)
      + ' open=' + [].map.call(document.querySelectorAll('body > nav .nav-drop.open'), function(d){ return d.getAttribute('data-drop'); }).join(',')); }, true); });
  return 1; })()`;
// Tap the burger once per mode and measure what the page received: the
// finger-down → finger-up gap and whether a touch AND a click arrived. The
// fastest mode that delivers both wins, and the log says so.
async function calibrateTaps(adapter, modes, choose) {
    const out = {};
    let best = null;
    for (const name of Object.keys(modes)) {
        try {
            await adapter.reload();
            await adapter.exec(TRACE_JS);
            const b = await adapter.exec(`(function(){ var b = document.getElementById('nav-burger'); if (!b || !b.offsetParent) return null;
              var r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
            if (!b) { out[name] = { error: 'no burger (bar layout)' }; continue; }
            const t0 = Date.now();
            await Promise.race([modes[name](b.x, b.y), new Promise((_, rej) => setTimeout(() => rej(new Error('tap call > 60 s')), 60_000))]);
            const callMs = Date.now() - t0;
            // Wait for the finger-up to reach the page (up to 6 s), then a beat for
            // the click.
            let L = [];
            for (const t1 = Date.now(); Date.now() - t1 < 6_000;) {
                await adapter.wait(250);
                L = await adapter.exec('window.__tapTrace') || [];
                if (L.some(x => / touchend /.test(x))) break;
            }
            await adapter.wait(1200);
            L = await adapter.exec('window.__tapTrace') || [];
            const tOf = (k) => { const l = L.find(x => x.split(' ')[1].startsWith(k)); return l ? +l.split(' ')[0] : null; };
            const down = tOf('pointerdown'), up = tOf('pointerup'), click = tOf('click');
            const open = await adapter.exec(`!!(document.getElementById('nav-menu') || {}).classList && document.getElementById('nav-menu').classList.contains('open')`);
            const touch = L.some(x => / pointerdown:touch /.test(x)) && L.some(x => / touchend /.test(x));
            out[name] = { callMs, pressMs: down != null && up != null ? up - down : null, touch, click: click != null, panelOpened: open };
            console.log(`tap mode ${name}: ${JSON.stringify(out[name])}\n    ${L.filter(x => !/pointer(over|enter|leave)/.test(x)).join('\n    ')}`);
            const ok = touch && click != null && open && out[name].pressMs != null && out[name].pressMs >= 0;
            if (ok && (!best || out[name].pressMs < out[best].pressMs)) best = name;
        } catch (e) { out[name] = { error: e.message }; console.log(`tap mode ${name}: ${e.message}`); }
    }
    await adapter.reload();
    if (!best) {
        console.log('no tap mode delivered a touch and a click — the scenarios will say what failed');
        return { modes: out, chosen: null };
    }
    choose(best);
    console.log(`tapping with: ${best}`);
    return { modes: out, chosen: best };
}

async function traceTap(adapter) {
    try {
        await adapter.exec(TRACE_JS);
        const burger = await adapter.exec(`(function(){ var b = document.getElementById('nav-burger'); if (!b || !b.offsetParent) return null;
          var r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (burger) await adapter.tap(burger.x, burger.y);
        // Wait (up to 6 s) for the caret to be laid out: on a slow simulator
        // the burger's click lands a second after the tap.
        let c = null;
        for (let i = 0; i < 40 && !(c && c.w > 0); i++) {
            await adapter.wait(150);
            c = await adapter.exec(`(function(){ var t = document.querySelector('body > nav .nav-drop-toggle'); if (!t) return null;
              var r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; })()`);
        }
        await adapter.wait(400);
        if (c) { await adapter.tap(c.x, c.y); await adapter.wait(900); }
        const lines = await adapter.exec('window.__tapTrace');
        console.log(`tap trace (burger${burger ? '' : ' hidden'}, then the first caret at ${c ? Math.round(c.x) + ',' + Math.round(c.y) : '—'}):\n    ` + lines.join('\n    '));
        return lines;
    } catch (e) { console.log(`tap trace failed: ${e.message}`); return null; }
    finally { await adapter.reload(); }
}

async function run(adapter, verdict) {
    verdict.tapTrace = await traceTap(adapter);
    const t0 = Date.now();
    const out = await runNavTouchScenarios(adapter, { keepRecords: true, log: (s) => console.log(s) });
    verdict.ok = out.ok;
    verdict.env = out.env;
    verdict.results = out.results;
    verdict.seconds = Math.round((Date.now() - t0) / 1000);
    verdict.ua = await adapter.exec('navigator.userAgent');
    verdict.touch = await adapter.exec(`({ maxTouchPoints: navigator.maxTouchPoints, coarse: matchMedia('(pointer: coarse)').matches, dpr: devicePixelRatio })`);
}

async function main() {
    mkdirSync(OUT, { recursive: true });
    const verdict = { platform: PLATFORM, device: DEVICE, base: BASE, page: PAGE, startedAt: new Date().toISOString() };
    try {
        if (PLATFORM === 'ios') await runIos(verdict);
        else if (PLATFORM === 'android') await runAndroid(verdict);
        else throw new Error(`unknown --platform ${PLATFORM}`);
    } catch (e) {
        verdict.ok = false;
        verdict.error = e.message;
        console.error(`ERROR: ${e.stack || e.message}`);
    }
    writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify(verdict, null, 1));
    const c = verdict.capabilities || {};
    const head = `${PLATFORM} ${c.device || DEVICE} · ${c.browserName || ''} ${c.browserVersion || ''}${c.platformVersion ? ` · iOS ${c.platformVersion}` : ''}`;
    const summary = (verdict.results || []).map(r => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`).join('\n');
    console.log(`\n${head} — ${verdict.ok ? 'OK' : 'FAILED'}\n${summary}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
        const md = `### ${head} — ${verdict.ok ? '✅' : '❌'}\n\n` +
            (verdict.error ? `Error: \`${verdict.error}\`\n\n` : '') +
            (verdict.env ? `Viewport ${verdict.env.viewport.join('×')} (${verdict.env.layout}), ${verdict.seconds}s\n\n` : '') +
            (verdict.results || []).map(r => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.problems.length && !r.expectFail ? `: ${r.problems.join('; ')}` : ''}`).join('\n') + '\n';
        writeFileSync(process.env.GITHUB_STEP_SUMMARY, md, { flag: 'a' });
    }
    process.exit(verdict.ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });

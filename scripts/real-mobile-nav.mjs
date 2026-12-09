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
    let stalled = false;   // set on the first unanswered call; cleared by a new session
    async function wd(method, path, body) {
        // 60 s per call: a hung safaridriver otherwise waits out Node's 5 min
        // header timeout and reports only "fetch failed".
        if (stalled && path.startsWith('/session/')) throw new Error(`${method} ${path} → no answer from safaridriver (the session had already stalled)`);
        let r;
        try {
            r = await fetch(D + path, { method, headers: { 'content-type': 'application/json' },
                body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(path === '/session' ? 300_000 : 60_000) });
        } catch (e) {
            if (e.name === 'TimeoutError' && path.startsWith('/session/')) stalled = true;
            throw new Error(`${method} ${path} → ${e.name === 'TimeoutError' ? 'no answer from safaridriver in 60 s' : (e.cause?.code || e.message)}`);
        }
        const j = await r.json().catch(() => ({}));
        if (!r.ok || (j.value && j.value.error)) {
            throw new Error(`${method} ${path} → ${r.status} ${j.value?.error || ''}: ${String(j.value?.message || '').split('\n')[0]}`);
        }
        return j.value;
    }
    // (Re)start safaridriver. It can take a while to listen while a simulator
    // is booting, and may bind the IPv6 loopback only — try both for 60 s.
    const startDriver = async () => {
        if (driver) {
            if (!exited) driver.kill();
            // A dead session leaves Safari PAIRED ("already paired with
            // another WebDriver session" on every new one, measured): quit
            // Safari in the simulator so the next session gets a fresh one.
            try { execFileSync('xcrun', ['simctl', 'terminate', process.env.UDID || 'booted', 'com.apple.mobilesafari']); console.log('Safari quit in the simulator'); }
            catch (e) { console.log(`simctl terminate: ${String(e.message).split('\n')[0]}`); }
            await sleep(4000);
        }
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
        let S = '';
        const openSession = async () => {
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
        S = `/session/${sid}`;
        stalled = false;
        };
        await openSession();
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
        const chain = (x, y) => finger([{ type: 'pointerMove', origin: 'viewport', ...at(x, y), duration: 0 },
            { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
        // EVERY iOS input ends by lifting everything. Measured on iOS 18.6:
        // safaridriver delivers a chain's finger-up only when the next input
        // arrives, and a touch left held makes it block the NEXT command (an
        // action or a script) for good — the iPad hung on its second tap, the
        // iPhone on the script after a swipe. Release Actions (the W3C call
        // for exactly this) and then an empty action deliver it: a 29–39 ms
        // press with touchend and click (calibrated across three flushes; the
        // bare chain, a Shift key and Element Click left a touchstart open).
        // An empty action first (it delivers the held finger-up), then Release
        // Actions (nothing left to release). Release FIRST hung on the first
        // tap of a session on both devices.
        // The one configuration that ran three full scenarios (dozens of taps)
        // on iOS 18.6: the session's FIRST input is a tap followed by a move
        // with no press, and every later input ends with Release Actions
        // alone. (Release as the first input, an empty-action flush, and a
        // page load straight after the first tap each stalled the session.)
        const lift = () => wd('DELETE', `${S}/actions`);
        const adapter = {
            exec,
            reload: boot,
            tap: async (x, y) => { await chain(x, y); await lift(); },
            // No swipe on iOS: a finger-drag action stalled safaridriver for
            // good on every attempt (iPad, iOS 18.6: the scenario before it
            // passed three times out of three, the scroll scenario never got
            // past its swipe). The runner scrolls the panel from the page and
            // says so; a REAL finger scroll is covered on Android Chrome.
            swipe: undefined,
            wait: sleep,
        };
        // The FIRST touch of a session is the fragile one (measured: the
        // first tap of a session hung safaridriver, or took 1.2 s, while later
        // ones took 30-90 ms). Spend it on an empty spot; if it hangs, start
        // safaridriver and the session again, once.
        const warmUp = async () => {
            // Inside the burger (a tap there toggles the panel; the scenarios
            // close it again before they start), so no link is followed.
            const p = await exec(`(function(){ var b = document.getElementById('nav-burger'); var r = b && b.offsetParent ? b.getBoundingClientRect() : null;
              return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: 6, y: 6 }; })()`);
            await chain(p.x, p.y);
            await finger([{ type: 'pointerMove', origin: 'viewport', ...at(p.x + 1, p.y), duration: 0 }]);
            await sleep(1500);
        };
        // safaridriver on this simulator sometimes stops answering after a
        // touch (measured: a script call after a tap, an action after a tap,
        // each on a run whose other taps all worked). That is the driver, not
        // the page: restart safaridriver and the session and run the whole set
        // again — at most three attempts, each restart logged and recorded.
        verdict.driverRestarts = 0;
        for (let attempt = 1; ; attempt++) {
            try {
                await warmUp();
                console.log(`warm-up tap: ok (attempt ${attempt})`);
                await run(adapter, verdict);
                // A stall inside a scenario is recorded there as "threw"; it
                // is the driver's, so it goes to the restart below.
                const stall = (verdict.results || []).flatMap(r => r.problems).find(p => /no answer from safaridriver/.test(p));
                if (stall) throw new Error(stall.replace(/^threw: /, ''));
                break;
            } catch (e) {
                if (attempt >= 3 || !/no answer from safaridriver/.test(e.message)) throw e;
                console.log(`safaridriver stopped answering (${e.message}) — restarting it and the session, running every scenario again`);
                verdict.driverRestarts++;
                await startDriver();
                await openSession();
                await boot();
            }
        }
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

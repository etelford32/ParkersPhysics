/**
 * nav-scenarios.mjs — the nav hover scenarios, written ONCE and driven by two
 * adapters: Playwright (tests/nav-flicker.spec.js, bundled engines in CI) and
 * W3C WebDriver (scripts/real-browser-nav.mjs, the REAL Safari, Chrome, Edge
 * and Firefox on macOS / Windows runners).
 *
 * Every scenario: reset the probe (nav-probe.mjs) → drive a human-like path
 * (nav-paths.mjs) → read the frame-by-frame record → score it with the PURE
 * analyzer (nav-flicker.mjs) → check the END STATE from the same record.
 * A scenario passes only when BOTH hold: the right menu is open and visible
 * at the end, AND nothing flickered on the way there.
 *
 * The adapter contract (all async):
 *   exec(expr)          evaluate a JS EXPRESSION string in the page, return JSON
 *   move(path)          pointer through [{x,y,dt}], starting from where it is
 *   click()             press + release the primary button where the pointer is
 *   wait(ms)
 *
 * `control: true` adds the NEGATIVE CONTROL — the 2026-12 bug put back by
 * rewriting the nav's innerHTML under a hovered menu. It must FAIL; a runner
 * that reports it passing has lost the ability to see a flicker.
 */
import { NAV_PROBE_SOURCE } from './nav-probe.mjs';
import { analyzeNavRecord, openAt } from './nav-flicker.mjs';
import { humanPath, pathThrough, wiggleIn, centre } from './nav-paths.mjs';

const RECTS = `(function () {
  var nav = document.querySelector('body > nav') || document.querySelector('nav');
  var R = function (el) { if (!el) return null; var r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height }; };
  // The panel a pointer can actually reach: the scrolling inner box,
  // intersected with the viewport. On a short window (a macOS runner gave
  // Firefox 604 px) the tallest panel runs past the bottom edge, and a
  // target in the part you cannot see is not 'in the panel'.
  var VIS = function (el) { var r = R(el); if (!r) return null;
    var top = Math.max(r.top, 0), bottom = Math.min(r.top + r.height, innerHeight);
    var left = Math.max(r.left, 0), right = Math.min(r.left + r.width, innerWidth);
    return { left: left, top: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }; };
  var drops = [].map.call(nav.querySelectorAll('.nav-drop'), function (d) {
    var menu = d.querySelector('.nav-drop-menu');
    var links = menu ? [].slice.call(menu.querySelectorAll('a')).slice(0, 6).map(R) : [];
    return { id: d.getAttribute('data-drop'), chip: R(d), toggle: R(d.querySelector('.nav-drop-toggle')),
             panel: d.classList.contains('open') ? VIS(d.querySelector('.nav-drop-inner') || menu) : null, links: links,
             open: d.classList.contains('open') };
  });
  return { drops: drops, vw: innerWidth, vh: innerHeight, nav: R(nav) };
})()`;

/** Run the scenarios through an adapter. Returns { ok, results, env }. */
export async function runNavScenarios(ad, opts = {}) {
    const seed = opts.seed ?? 1;
    const log = opts.log ?? (() => {});
    // The cookie-consent banner is fixed to the bottom of every page and
    // takes the pointer there. On a short window (a macOS runner gave 604 px)
    // it covers the lower part of the taller panels, so a pointer 'in the
    // panel' was really on the banner and the menu correctly closed — three
    // browsers 'failed' on that. A first-time visitor sees the banner too;
    // the gate is about the nav, so it is hidden for the run and says so.
    await ad.exec(`(function(){ var st = document.createElement('style'); st.textContent = '.pp-consent-banner{display:none!important}';
      document.head.appendChild(st); return 1; })()`);
    log('cookie-consent banner hidden for the run');
    const installed = await ad.exec(NAV_PROBE_SOURCE);
    if (installed === 'no-nav') throw new Error('page has no <nav>');
    let geo = await ad.exec(RECTS);
    const env = { viewport: [geo.vw, geo.vh], drops: geo.drops.map(d => d.id) };
    log(`viewport ${geo.vw}×${geo.vh}, ${geo.drops.length} menus`);
    if (geo.vw <= 1280) {
        return { ok: false, env, results: [{ name: 'viewport', ok: false,
            problems: [`innerWidth ${geo.vw} ≤ 1280 — the nav is in burger mode, hover is not exercised`] }] };
    }
    // Where the pointer goes to LEAVE: the bottom-right corner, which no
    // panel reaches (the widest ends at x ≈ 1133). The bottom-centre point
    // used first lay INSIDE the tallest panels on a 477–604 px macOS window,
    // so 'leaving' never left.
    const neutral = { x: geo.vw - 40, y: geo.vh - 30 };
    let at = { x: 4, y: geo.vh - 4 };
    const go = async (to, o = {}) => {
        // Clamp to the viewport: WebDriver REFUSES a move outside it ("move
        // target out of bounds"), and a short window (a macOS runner's
        // display gave Firefox 604 px) puts the bottom of a tall panel off
        // screen; the bow and tremor can also push an edge point out.
        const clampP = (q) => ({ ...q, x: Math.min(geo.vw - 2, Math.max(1, q.x)), y: Math.min(geo.vh - 2, Math.max(1, q.y)) });
        if (Array.isArray(to)) to = to.map(clampP); else to = clampP(to);
        const p = (Array.isArray(to) ? pathThrough([at, ...to], { seed, ...o }) : humanPath(at, to, { seed, ...o })).map(clampP);
        await ad.move(p);
        at = Array.isArray(to) ? to[to.length - 1] : to;
    };
    const mark = (k) => ad.exec(`window.__navProbe.mark(${JSON.stringify(k)})`);
    const reset = () => ad.exec('window.__navProbe.reset()');
    const read = () => ad.exec('window.__navProbe.read()');
    const refresh = async () => { geo = await ad.exec(RECTS); return geo; };
    const drop = (id) => geo.drops.find(d => d.id === id);
    const chipPoint = (d) => ({ x: d.chip.left + Math.min(28, d.chip.width / 3), y: d.chip.top + d.chip.height / 2 });

    const results = [];
    const scenario = async (name, fn, { expectFail = false } = {}) => {
        await go(neutral);
        await ad.wait(500);                 // any menu left open closes
        await reset();
        const problems = [];
        try { await fn(problems); } catch (e) { problems.push(`threw: ${e.message}`); }
        await ad.wait(150);
        const rec = await read();
        const a = analyzeNavRecord(rec);
        for (const f of a.flickers) problems.push(`flicker ${f.kind} on ${f.id} at ${Math.round(f.t)} ms${f.opacity != null ? ` (opacity ${f.opacity})` : ''}${f.gapMs != null ? ` (reopened after ${f.gapMs} ms)` : ''}`);
        const failed = problems.length > 0;
        const ok = expectFail ? failed : !failed;
        results.push({ name, ok, expectFail, problems, stats: a.stats, notes: a.notes, record: opts.keepRecords ? rec : undefined });
        log(`${ok ? 'PASS' : 'FAIL'} ${name}${expectFail ? ' (negative control — must see a flicker)' : ''}${problems.length ? '\n    ' + problems.join('\n    ') : ''}`);
        await mark('leave');
        await go(neutral);
    };
    const expectOpen = async (id, problems, when) => {
        const rec = await read();
        const last = rec.samples[rec.samples.length - 1];
        if (!openAt(rec, id)) {
            // Say WHY in the log: a CI artifact is not always reachable.
            const close = [...rec.events].reverse().find(e => !e.open && e.id === id);
            const atClose = close && [...rec.samples].reverse().find(x => x.t <= close.t);
            problems.push(`${id} not open+visible ${when} (open: ${JSON.stringify(last?.open)}, opacity ${last?.op?.[id] ?? 0}; ` +
                `pointer now ${Math.round(last?.x)},${Math.round(last?.y)} over ${last?.under}; ` +
                (close ? `closed at ${Math.round(close.t)} ms with the pointer at ${Math.round(atClose?.x)},${Math.round(atClose?.y)} over ${close.under}; ` : 'never closed; ') +
                `panel ${JSON.stringify(drop(id)?.panel && Object.values(drop(id).panel).map(Math.round))})`);
        }
    };
    const expectClosed = async (id, problems, when) => {
        const rec = await read();
        if (rec.open.includes(id)) problems.push(`${id} still open ${when}`);
    };

    const ids = opts.only ? geo.drops.map(d => d.id).filter(i => opts.only.includes(i)) : geo.drops.map(d => d.id);

    // 1. Dwell on each chip, then leave.
    await scenario('dwell on each chip opens it, leaving closes it', async (P) => {
        for (const id of ids) {
            await go(chipPoint(drop(id)));
            await ad.wait(450);
            await expectOpen(id, P, 'after dwelling on its chip');
            await mark('leave');
            await go(neutral);
            await ad.wait(450);
            await expectClosed(id, P, 'after leaving');
        }
    });

    // 2. Chip → straight down into the panel → over its links → read around.
    await scenario('chip into panel, across links, reading', async (P) => {
        for (const id of ids) {
            await go(chipPoint(drop(id)));
            await ad.wait(260);
            await refresh();
            const d = drop(id);
            if (!d.panel) { P.push(`${id} did not open on hover`); continue; }
            const inView = (q) => q.y > d.panel.top + 4 && q.y < d.panel.top + d.panel.height - 4;
            const links = d.links.filter(l => l && l.height > 0).map(centre).filter(inView).slice(0, 4);
            if (links.length) await go(links, { pxPerMs: 0.7 });
            await go(wiggleIn(d.panel, { seed: seed + id.length, points: 3 }), { pxPerMs: 0.6 });
            await ad.wait(300);
            await expectOpen(id, P, 'after reading the panel');
            await mark('leave');
            await go(neutral);
            await ad.wait(400);
        }
    });

    // 3. Menu aim: chip → the panel's FAR corner in one diagonal sweep.
    await scenario('diagonal to the far corner of the panel', async (P) => {
        for (const id of ids) {
            await go(chipPoint(drop(id)));
            await ad.wait(260);
            await refresh();
            const d = drop(id);
            if (!d.panel) { P.push(`${id} did not open on hover`); continue; }
            await go({ x: d.panel.left + d.panel.width - 18, y: d.panel.top + d.panel.height - 18 }, { pxPerMs: 1.8, bow: 0.04 });
            await ad.wait(350);
            await expectOpen(id, P, 'after a diagonal into its far corner');
            await mark('leave');
            await go(neutral);
            await ad.wait(400);
        }
    });

    // 4. Sweep along the bar: each chip opens in turn; the last stays open.
    await scenario('sweep across every chip', async (P) => {
        const pts = ids.map(id => chipPoint(drop(id)));
        await go(pts[0]);
        for (const p of pts.slice(1)) { await ad.wait(220); await go(p, { pxPerMs: 0.9, bow: 0.01 }); }
        await ad.wait(450);
        const rec = await read();
        for (const id of ids) {
            if (!rec.events.some(e => e.open && e.id === id)) P.push(`${id} never opened during the sweep`);
        }
        await expectOpen(ids[ids.length - 1], P, 'at the end of the sweep');
    });

    // 5. Hover then click the caret straight away: it must PIN, not toggle shut.
    await scenario('hover then click the caret pins the menu', async (P) => {
        const id = ids[0];
        const d = drop(id);
        await go(centre(d.toggle));
        await ad.wait(120);
        await ad.click();
        await ad.wait(400);
        // The nav PINS a caret click that lands within 700 ms of the hover
        // that opened the menu, and TOGGLES (closes) one that lands later —
        // both are the design. A remote driver can add hundreds of ms
        // between the move and the click (real Edge on a macOS runner did),
        // so the expectation follows the gap the page itself measured.
        const rec = await read();
        const down = rec.marks.filter(m => m.kind === 'pointerdown').pop();
        const opened = down && rec.events.filter(e => e.open && e.id === id && e.t <= down.t).pop();
        const gap = down && opened ? down.t - opened.t : null;
        if (gap == null) P.push(`no pointerdown/open recorded (down ${!!down}, open ${!!opened})`);
        else if (gap < 650) await expectOpen(id, P, `after hover + caret click ${Math.round(gap)} ms later`);
        else {
            log(`    (driver latency: the click landed ${Math.round(gap)} ms after the hover-open — past the 700 ms pin window, so it must CLOSE)`);
            await expectClosed(id, P, `after a caret click ${Math.round(gap)} ms after the hover-open`);
            await ad.exec(`window.__navProbe.markAt('click-close', ${down.t - 1})`);
            await mark('click-close');
            await ad.click();               // reopen, so the rest of the scenario holds
            await ad.wait(400);
            await expectOpen(id, P, 'after a second caret click');
        }
        await mark('click-close');
        await ad.click();
        await ad.wait(450);
        await expectClosed(id, P, 'after a second, deliberate caret click');
    });

    // 6. The nav re-renders (auth-changed) under a hovered menu.
    await scenario('auth re-render under a hovered menu', async (P) => {
        const id = ids[Math.min(1, ids.length - 1)];
        await go(chipPoint(drop(id)));
        await ad.wait(260);
        await refresh();
        const d = drop(id);
        if (!d.panel) { P.push(`${id} did not open on hover`); return; }
        await go(centre(d.links[0] || d.panel), { pxPerMs: 0.8 });
        await ad.wait(400);
        for (let i = 0; i < 3; i++) { await ad.exec(`window.dispatchEvent(new Event('auth-changed'))`); await ad.wait(120); }
        await ad.exec(`(localStorage.setItem('pp_auth', JSON.stringify({ signedIn: true, id: 't', email: 't@example.com', plan: 'free', role: 'user' })), window.dispatchEvent(new Event('auth-changed')), 1)`);
        await ad.wait(500);
        await expectOpen(id, P, 'after the nav re-rendered for a sign-in');
        await ad.exec(`(localStorage.removeItem('pp_auth'), window.dispatchEvent(new Event('auth-changed')), 1)`);
        await ad.wait(500);
        await expectOpen(id, P, 'after the nav re-rendered for a sign-out');
    });

    // 7a. NEGATIVE CONTROL: the menu-level pointerleave put back (fixed
    //     2026-12 after THIS gate found it): approach a chip from below, the
    //     panel's hover bridge opens under the pointer, the next pixel up
    //     "leaves the menu" and the menu closes with the pointer on its chip.
    if (opts.control !== false) {
        await scenario('NEGATIVE CONTROL: menu pointerleave closes it from its own chip', async (P) => {
            const id = ids[0];
            await ad.exec(`(function(){ var d = document.querySelector('.nav-drop[data-drop=${JSON.stringify(id)}]');
              var m = d.querySelector('.nav-drop-menu');
              m.addEventListener('pointerleave', function () { setTimeout(function () { d.classList.remove('open'); }, 250); });
              return 1; })()`);
            const c = chipPoint(drop(id));
            await go({ x: c.x + 6, y: c.y + 60 });
            // Into the lower part of the chip (the menu opens), a small move
            // that lands on the panel's hover bridge — which reaches up into
            // the chip row — then up to the chip's top edge, off the bridge.
            const top = drop(id).chip.top;
            await go({ x: c.x, y: top + 22 }, { pxPerMs: 0.4, bow: 0 });
            await ad.wait(150);
            await go({ x: c.x + 2, y: top + 21 }, { minMs: 30 });
            await ad.wait(80);
            await go({ x: c.x, y: top + 4 }, { pxPerMs: 0.3, bow: 0 });
            await ad.wait(700);
        }, { expectFail: true });
    }

    // 7b. NEGATIVE CONTROL: the old bug — a raw rebuild drops .open under the pointer.
    if (opts.control !== false) {
        await scenario('NEGATIVE CONTROL: raw innerHTML rebuild under the pointer', async (P) => {
            const id = ids[0];
            await go(chipPoint(drop(id)));
            await ad.wait(260);
            await refresh();
            const d = drop(id);
            if (d.panel) await go(centre(d.links[0] || d.panel), { pxPerMs: 0.8 });
            await ad.wait(400);
            // What the pre-fix initNav did on auth-changed: replace the nav
            // with freshly rendered markup, which carries no `.open`. (A bare
            // `n.innerHTML = n.innerHTML` would serialise the open class back
            // in and show nothing — the first draft of this control did.)
            await ad.exec(`(function(){ var n = document.querySelector('body > nav') || document.querySelector('nav');
              var c = n.cloneNode(true); [].forEach.call(c.querySelectorAll('.open'), function (e) { e.classList.remove('open'); });
              n.innerHTML = c.innerHTML; return 1; })()`);
            await ad.wait(400);
        }, { expectFail: true });
    }

    return { ok: results.every(r => r.ok), env, results };
}

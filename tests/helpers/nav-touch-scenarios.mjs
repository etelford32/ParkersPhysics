/**
 * nav-touch-scenarios.mjs — the nav driven by a FINGER, recorded frame by
 * frame (the touch half of nav-scenarios.mjs; same probe, same analyzer).
 *
 * WHY (2026-12). The hover scenarios only ever ran with a mouse on a desktop
 * bar. The touch gates in nav-responsive.spec.js check END STATES — a tap
 * that opens, closes and reopens a menu, or an accordion that collapses
 * under the finger and comes back, ends right and passed. And nothing at all
 * exercised TOUCH ON THE DESKTOP BAR: an iPad in landscape or a touch laptop
 * is wider than the 1280 px burger breakpoint, so it gets the hover bar
 * driven by taps.
 *
 * Two layouts, chosen by the viewport:
 *   burger (≤ 1280 px) — the panel, its scroll lock, the accordions, scrolling
 *                        inside the panel, a re-render under an open accordion;
 *   bar    (> 1280 px) — tap-to-open on the hover bar, switching menus, a tap
 *                        outside a panel, a re-render under it.
 *
 * Every scenario is scored by analyzeNavRecord (close under the finger,
 * close/reopen bounce, fade, scroll lock vs panel, an open accordion
 * shrinking) PLUS two checks only a finger needs:
 *   unrequested-open — a menu opened that no tap asked for (sticky :hover or
 *                      a compatibility mouse event opening a sibling);
 *   jump             — the caret just tapped moved under the finger (a
 *                      sibling accordion collapsing ABOVE it pulls the row
 *                      up by that accordion's height).
 * Each layout ends with NEGATIVE CONTROLS that put a real bug back and must
 * be reported.
 *
 * Adapter (all async): exec(expr) · tap(x, y) · swipe(x, y, dy) · wait(ms) ·
 * reload() (load the page afresh and let it settle — used before each control).
 * `swipe` may be missing; the runner then scrolls the panel from the page
 * (a scroll event without the finger — it says so in the log).
 */
import { NAV_PROBE_SOURCE } from './nav-probe.mjs';
import { analyzeNavRecord, openAt } from './nav-flicker.mjs';

export const BURGER_MAX = 1280;
export const JUMP_PX = 24;                 // a finger is ~ 9 mm; 24 px moves a target out from under it

const RECTS = `(function () {
  var nav = document.querySelector('body > nav') || document.querySelector('nav');
  var R = function (el) { if (!el) return null; var r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height }; };
  var panel = document.getElementById('nav-menu');
  var drops = [].map.call(nav.querySelectorAll('.nav-drop'), function (d) {
    var menu = d.querySelector('.nav-drop-menu');
    var inner = d.querySelector('.nav-drop-inner');
    var sec = menu && menu.querySelector('.nav-drop-section');
    return { id: d.getAttribute('data-drop'), toggle: R(d.querySelector('.nav-drop-toggle')),
             menu: R(menu), content: inner ? inner.scrollHeight : 0, section: R(sec),
             open: d.classList.contains('open') };
  });
  return { vw: innerWidth, vh: innerHeight, href: location.href, burger: R(document.getElementById('nav-burger')),
           panel: R(panel), panelOpen: !!(panel && panel.classList.contains('open')),
           lock: document.body.style.overflow === 'hidden', drops: drops,
           panelScroll: panel ? Math.round(panel.scrollTop) : 0, docScroll: Math.round(scrollY) };
})()`;

// A point on the page outside the nav that a tap cannot navigate from. The
// page under test has cards with click handlers a selector cannot see, so the
// runner puts down its OWN inert pad (an ordinary element, outside the nav,
// below it in the stacking order of nothing) and taps that.
const QUIET_POINT = `(function () {
  var pad = document.getElementById('__nav_touch_pad');
  if (!pad) {
    pad = document.createElement('div'); pad.id = '__nav_touch_pad';
    pad.style.cssText = 'position:fixed;left:8px;bottom:8px;width:64px;height:64px;z-index:5;background:transparent';
    document.body.appendChild(pad);
  }
  var r = pad.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

const CENTRE = (r) => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });

/** Run the touch scenarios through an adapter. Returns { ok, env, results }. */
export async function runNavTouchScenarios(ad, opts = {}) {
    const log = opts.log ?? (() => {});
    const prepare = async () => {
        await ad.exec(`(function(){ var st = document.createElement('style'); st.textContent = '.pp-consent-banner{display:none!important}';
          document.head.appendChild(st); return 1; })()`);
        const installed = await ad.exec(NAV_PROBE_SOURCE);
        if (installed === 'no-nav') throw new Error('page has no <nav>');
    };
    await prepare();
    let geo = await ad.exec(RECTS);
    const layout = geo.vw <= BURGER_MAX ? 'burger' : 'bar';
    const env = { viewport: [geo.vw, geo.vh], layout, drops: geo.drops.map(d => d.id) };
    log(`touch · ${layout} · viewport ${geo.vw}×${geo.vh}, ${geo.drops.length} menus${ad.swipe ? '' : ' · no swipe: panel scrolled from the page'}`);
    const startHref = geo.href;

    const refresh = async () => { geo = await ad.exec(RECTS); return geo; };
    const drop = (id) => geo.drops.find(d => d.id === id);
    const mark = (k) => ad.exec(`window.__navProbe.mark(${JSON.stringify(k)})`);
    const read = () => ad.exec('window.__navProbe.read()');
    // A slow device (the Android emulator: ~460 ms from touchstart to
    // touchend for a 60 ms press) delivers a tap's click long after the
    // driver marked a close it asked for; the analyzer's allowance is
    // therefore the slowest tap MEASURED in this run, never under 400 ms.
    let slowestTapMs = 0;
    const tapAt = async (p) => { const t = Date.now(); await ad.tap(p.x, p.y); slowestTapMs = Math.max(slowestTapMs, Date.now() - t); };
    // Wait for the nav to stop moving: the accordion's .28 s height
    // transition takes over a second on a software-rendered emulator, and a
    // tap aimed by coordinates read mid-transition lands on whatever the
    // finished layout put there (measured: outside the nav, which closed the
    // panel). Two identical reads 150 ms apart, at most 5 s.
    const SHAPE = (g) => JSON.stringify([g.panel, g.panelOpen, g.drops.map(d => [d.toggle && Math.round(d.toggle.top), d.menu && Math.round(d.menu.height), d.open])]);
    const settle = async (minMs = 0) => {
        if (minMs) await ad.wait(minMs);
        let last = SHAPE(await refresh());
        for (const t0 = Date.now(); Date.now() - t0 < 5000;) {
            await ad.wait(150);
            const cur = SHAPE(await refresh());
            if (cur === last) return geo;
            last = cur;
        }
        return geo;
    };
    const closeAll = () => ad.exec(`(window.__navProbe.mark('escape'), document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), 1)`);

    const results = [];
    const scenario = async (name, fn, { expectFail = false } = {}) => {
        // A control patches the page; every control therefore starts on a
        // freshly loaded one, or the first control's patch catches the rest.
        if (expectFail) { await ad.reload(); await prepare(); }
        await closeAll();
        // Each scenario starts from a clean page: close the burger panel and
        // drop a scroll lock a previous (control) scenario may have orphaned,
        // so one control cannot pass on the last one's damage.
        await ad.exec(`(function(){ var m = document.getElementById('nav-menu');
          if (m && m.classList.contains('open')) { var b = document.getElementById('nav-burger'); if (b) b.click(); }
          [].forEach.call(document.querySelectorAll('body > nav .nav-drop.open'), function (d) { d.classList.remove('open'); });
          if (!(m && m.classList.contains('open'))) document.body.style.overflow = ''; return 1; })()`);
        await ad.wait(450);
        await ad.exec('window.__navProbe.reset()');
        await refresh();
        const problems = [];
        try { await fn(problems); } catch (e) { problems.push(`threw: ${e.message}`); }
        await ad.wait(150);
        // A tap that followed a link leaves a new page with no probe on it:
        // that is a measured problem (the scenario's own outcome), not a
        // driver error, and the next scenario needs the probe back.
        let rec = await ad.exec('window.__navProbe ? window.__navProbe.read() : null');
        if (!rec) {
            const href = await ad.exec('location.href').catch(() => '?');
            problems.push(`a tap navigated away (${href}); the probe went with the page`);
            await ad.reload(); await prepare();
            rec = { events: [], marks: [], samples: [], open: [] };
        }
        const a = analyzeNavRecord(rec, { markSlackMs: Math.max(400, slowestTapMs + 400) });
        for (const f of a.flickers) problems.push(`flicker ${f.kind} on ${f.id} at ${Math.round(f.t)} ms${f.gapMs != null ? ` (reopened after ${f.gapMs} ms)` : ''}${f.detail ? ` (${f.detail})` : ''}`);
        // A menu a finger did not ask for: every open of a dropdown must
        // follow a pointerdown on that dropdown (the burger panel is opened
        // by its own button and is not a dropdown).
        for (const e of rec.events) {
            if (!e.open || e.id === '__menu') continue;
            const asked = rec.marks.some(m => m.kind === 'pointerdown' && m.extra === e.id && e.t - m.t >= -1 && e.t - m.t <= 1200);
            const restored = rec.marks.some(m => m.kind === 'rerender' && e.t - m.t >= -1 && e.t - m.t <= 1200);
            if (!asked && !restored) problems.push(`unrequested-open ${e.id} at ${Math.round(e.t)} ms (no tap on it)`);
        }
        const now = await refresh();
        // An open accordion in the burger shows all of it (the panel scrolls,
        // a menu never does) — read once the layout has stopped moving.
        if (layout === 'burger' && now.href === startHref) {
            await settle();
            for (const d of geo.drops) if (d.open && d.menu && d.menu.height < d.content - 2) {
                const msg = `${d.id} clips ${Math.round(d.content - d.menu.height)} px of its content`;
                if (!problems.includes(msg)) problems.push(msg);
            }
        }
        if (now.href !== startHref && !problems.some(x => x.startsWith('a tap navigated away'))) problems.push(`a tap navigated away (${now.href})`);
        const failed = problems.length > 0;
        // A control is CAUGHT only by a measured problem: a driver that threw
        // never ran the bug, so a throw can never pass a control.
        // (A tap that followed a link is itself measured; a driver throwing
        // on the page it left is its consequence, not a driver error.)
        const navigated = problems.some(x => x.startsWith('a tap navigated away'));
        const threw = !navigated && problems.some(x => x.startsWith('threw:'));
        const ok = expectFail ? failed && !threw : !failed;
        results.push({ name, ok, expectFail, problems, stats: a.stats, record: opts.keepRecords ? rec : undefined });
        log(`${ok ? 'PASS' : 'FAIL'} ${name}${expectFail ? ' (negative control — must be caught)' : ''}${problems.length ? '\n    ' + problems.join('\n    ') : ''}`);
    };

    const lastSample = async () => { const r = await read(); return { rec: r, s: r.samples[r.samples.length - 1] }; };
    const expectOpen = async (id, P, when) => {
        const { rec, s } = await lastSample();
        if (!openAt(rec, id)) P.push(`${id} not open+visible ${when} (open: ${JSON.stringify(s?.open)}, opacity ${s?.op?.[id] ?? 0})`);
    };
    const expectClosed = async (id, P, when) => {
        const { rec } = await lastSample();
        if (rec.open.includes(id)) P.push(`${id} still open ${when}`);
    };
    const expectPanel = async (open, P, when) => {
        const g = await refresh();
        if (g.panelOpen !== open) P.push(`burger panel ${g.panelOpen ? 'open' : 'closed'} ${when}`);
        if (g.lock !== open) P.push(`scroll lock ${g.lock ? 'on' : 'off'} with the panel ${open ? 'open' : 'closed'} ${when}`);
    };
    // Tap a caret, then check it did not move out from under the finger.
    const tapCaret = async (id, P, settleMs = 650) => {
        const before = drop(id).toggle;
        const c = CENTRE(before);
        if (c.y < 0 || c.y > geo.vh || c.x < 0 || c.x > geo.vw) {
            // A row the runner could not bring on screen is one a thumb cannot
            // reach either: report where it is and what the panel can scroll.
            const m = await ad.exec(`(function(){ var p = document.getElementById('nav-menu'); if (!p) return null; var cs = getComputedStyle(p), r = p.getBoundingClientRect();
              return { top: Math.round(r.top), height: Math.round(r.height), scrollTop: Math.round(p.scrollTop), scrollHeight: p.scrollHeight, clientHeight: p.clientHeight,
                overflowY: cs.overflowY, position: cs.position, cssHeight: cs.height, maxHeight: cs.maxHeight, docScroll: Math.round(scrollY), vv: window.visualViewport ? [Math.round(visualViewport.offsetTop), Math.round(visualViewport.height)] : null }; })()`);
            P.push(`unreachable: ${id}'s caret is off screen at (${Math.round(c.x)}, ${Math.round(c.y)}) in ${geo.vw}×${geo.vh}; panel ${JSON.stringify(m)}`);
            return 0;
        }
        await tapAt(c);
        await settle(settleMs);
        const after = drop(id).toggle;
        const dy = Math.round(after.top - before.top);
        if (Math.abs(dy) > JUMP_PX) P.push(`jump: ${id}'s caret moved ${dy} px under the finger`);
        return dy;
    };
    // Bring a burger row to the middle of the panel, where a thumb reaches it.
    const rowToMiddle = async (id) => {
        // In the burger, scroll the PANEL by the row's offset: real Chrome on
        // Android answered scrollIntoView by scrolling the document behind
        // the locked panel and left the row off screen (measured).
        await ad.exec(`(function(){ var d = document.querySelector('.nav-drop[data-drop=${JSON.stringify(id)}] .nav-drop-toggle');
          var p = document.getElementById('nav-menu');
          if (p && p.classList.contains('open') && p.scrollHeight > p.clientHeight) {
            var pr = p.getBoundingClientRect(), r = d.getBoundingClientRect();
            p.scrollTop += (r.top + r.height / 2) - (pr.top + pr.height / 2);
          } else d.scrollIntoView({ block: 'center' });
          return 1; })()`);
        await settle(250);
    };
    // A finger scroll in the open burger must move the PANEL and never the
    // page behind it (the scroll lock): returns how far the panel moved.
    const scrollPanel = async (dy, P) => {
        const p = geo.panel;
        const before = { panel: geo.panelScroll, doc: geo.docScroll };
        const at = { x: Math.round(p.left + p.width * 0.35), y: Math.round(p.top + p.height * 0.6) };
        if (ad.swipe) await ad.swipe(at.x, at.y, dy);
        else await ad.exec(`(document.getElementById('nav-menu').scrollBy(0, ${-dy}), 1)`);
        await settle(400);
        if (P && geo.docScroll !== before.doc) P.push(`scroll leak: a finger scroll on the open panel moved the page behind it ${before.doc} → ${geo.docScroll} px`);
        return geo.panelScroll - before.panel;
    };
    const rerender = async (n = 3) => {
        for (let i = 0; i < n; i++) { await mark('rerender'); await ad.exec(`(window.dispatchEvent(new Event('auth-changed')), 1)`); await ad.wait(120); }
        await mark('rerender');
        await ad.exec(`(localStorage.setItem('pp_auth', JSON.stringify({ signedIn: true, id: 't', email: 't@example.com', plan: 'free', role: 'user' })), window.dispatchEvent(new Event('auth-changed')), 1)`);
        await ad.wait(450);
        await mark('rerender');
        await ad.exec(`(localStorage.removeItem('pp_auth'), window.dispatchEvent(new Event('auth-changed')), 1)`);
        await ad.wait(450);
        await refresh();
    };
    // NEGATIVE CONTROL helper: the 2026-08 phone bug. A compatibility mouse
    // event opened the dropdown on touchend, so the tap's click found it open
    // and toggled it SHUT — no phone could open a submenu.
    const installCompatOpenBug = (id) => ad.exec(`(function(){ var d = document.querySelector('.nav-drop[data-drop=${JSON.stringify(id)}]');
      d.querySelector('.nav-drop-toggle').addEventListener('touchend', function () { d.classList.add('open'); }, true); return 1; })()`);

    const ids = geo.drops.map(d => d.id);

    if (layout === 'burger') {
        const openPanel = async () => { await tapAt(CENTRE(geo.burger)); await settle(350); };

        await scenario('the burger opens and closes the panel with its scroll lock', async (P) => {
            await openPanel();
            await expectPanel(true, P, 'after tapping the burger');
            await mark('click-close');
            await tapAt(CENTRE(geo.burger));
            await ad.wait(350);
            await expectPanel(false, P, 'after tapping the burger again');
        });

        await scenario('every accordion opens on tap, at full height, in place', async (P) => {
            await openPanel();
            for (const id of ids) {
                await rowToMiddle(id);
                await tapCaret(id, P);
                await expectOpen(id, P, 'after tapping its caret');
                await settle();
                const d = drop(id);
                if (d.menu && d.menu.height < d.content - 2) P.push(`${id} clips ${Math.round(d.content - d.menu.height)} px of its content`);
            }
            await expectPanel(true, P, 'after opening every accordion');
        });

        await scenario('tapping the open caret closes it; tapping again reopens', async (P) => {
            const id = ids[0];
            await openPanel();
            await rowToMiddle(id);
            await tapCaret(id, P);
            await expectOpen(id, P, 'after the first tap');
            await mark('click-close');
            await tapCaret(id, P, 500);
            await expectClosed(id, P, 'after tapping its open caret');
            await tapCaret(id, P);
            await expectOpen(id, P, 'after tapping it again');
        });

        await scenario('scrolling the panel keeps an open accordion open', async (P) => {
            // The tallest menu: it is the one a reader scrolls through.
            const id = [...geo.drops].sort((a, b) => b.content - a.content)[0].id;
            await openPanel();
            await rowToMiddle(id);
            await tapCaret(id, P);
            await expectOpen(id, P, 'after opening it');
            const moved = [await scrollPanel(-260, P), await scrollPanel(-260, P), await scrollPanel(380, P)];
            if (ad.swipe && moved.every(m => Math.abs(m) < 20)) P.push(`a finger scroll did not move the panel (moved ${moved.join(', ')} px)`);
            await expectOpen(id, P, 'after scrolling the panel');
            await expectPanel(true, P, 'after scrolling the panel');
        });

        await scenario('a re-render under an open accordion keeps it, and the lock', async (P) => {
            const id = ids[Math.min(1, ids.length - 1)];
            await openPanel();
            await rowToMiddle(id);
            await tapCaret(id, P);
            await rerender();
            await expectOpen(id, P, 'after the nav re-rendered');
            await expectPanel(true, P, 'after the nav re-rendered');
        });

        if (opts.control !== false) {
            await scenario('NEGATIVE CONTROL: a compatibility event opens it on touchend, the tap shuts it', async (P) => {
                const id = ids[0];
                await openPanel();
                await rowToMiddle(id);
                await installCompatOpenBug(id);
                await tapCaret(id, P);
                await expectOpen(id, P, 'after tapping its caret');
            }, { expectFail: true });

            await scenario('NEGATIVE CONTROL: opening an accordion collapses the one above it', async (P) => {
                // The behaviour before 2026-12: a tap closed every sibling,
                // and the row tapped jumped up by the collapsed menu's height.
                await ad.exec(`(function(){ [].forEach.call(document.querySelectorAll('body > nav .nav-drop-toggle'), function (t) {
                  t.addEventListener('click', function () { var me = t.closest('.nav-drop');
                    [].forEach.call(document.querySelectorAll('body > nav .nav-drop.open'), function (d) { if (d !== me) d.classList.remove('open'); });
                  }, true); }); return 1; })()`);
                await openPanel();
                await rowToMiddle(ids[0]);
                await tapCaret(ids[0], P);
                await rowToMiddle(ids[1]);
                await tapCaret(ids[1], P);
            }, { expectFail: true });

            await scenario('NEGATIVE CONTROL: an open accordion clipped while it is read', async (P) => {
                const id = [...geo.drops].sort((a, b) => b.content - a.content)[0].id;
                await openPanel();
                await rowToMiddle(id);
                await tapCaret(id, P);
                await ad.exec(`(function(){ var m = document.querySelector('.nav-drop[data-drop=${JSON.stringify(id)}] .nav-drop-menu');
                  m.style.maxHeight = '120px'; m.style.overflow = 'hidden'; return 1; })()`);
                await ad.wait(400);
            }, { expectFail: true });
            await scenario('NEGATIVE CONTROL: a raw rebuild drops the panel and orphans the lock', async (P) => {
                const id = ids[0];
                await openPanel();
                await rowToMiddle(id);
                await tapCaret(id, P);
                await ad.exec(`(function(){ var n = document.querySelector('body > nav') || document.querySelector('nav');
                  var c = n.cloneNode(true); [].forEach.call(c.querySelectorAll('.open'), function (e) { e.classList.remove('open'); });
                  n.innerHTML = c.innerHTML; return 1; })()`);
                await ad.wait(400);
            }, { expectFail: true });
        }
    } else {
        await scenario('a tap on each caret opens its menu; the next tap switches', async (P) => {
            for (const id of ids) {
                await tapCaret(id, P, 450);
                await expectOpen(id, P, 'after tapping its caret');
                const { rec } = await lastSample();
                const others = rec.open.filter(x => x !== id);
                if (others.length) P.push(`${others.join(', ')} still open after tapping ${id}`);
            }
        });

        await scenario('tapping the open caret closes it; tapping again reopens', async (P) => {
            const id = ids[0];
            await tapCaret(id, P, 450);
            await expectOpen(id, P, 'after the first tap');
            await mark('click-close');
            await tapCaret(id, P, 450);
            await expectClosed(id, P, 'after tapping its open caret');
            await tapCaret(id, P, 450);
            await expectOpen(id, P, 'after tapping it again');
        });

        // NOT tested: a tap inside the panel "off the links". The section
        // headers are 19 px rows between links, and touch adjustment (Chromium,
        // iOS) snaps a finger there to the nearest link — measured: a tap on
        // "Live planet" opened earth.html. That is the platform, not the nav.
        await scenario('a tap on the page outside an open menu closes it', async (P) => {
            const id = ids[0];
            await tapCaret(id, P, 450);
            await expectOpen(id, P, 'after tapping its caret');
            const quiet = await ad.exec(QUIET_POINT);
            await mark('leave');
            await tapAt(quiet);
            await ad.wait(400);
            await expectClosed(id, P, 'after tapping the page outside it');
        });

        await scenario('a tap outside closes it even when the page sends no click (WebKit)', async (P) => {
            // WebKit sends no click for a tap on a non-clickable element; the
            // pad swallows its click so every engine exercises that path.
            const id = ids[Math.min(2, ids.length - 1)];
            const quiet = await ad.exec(QUIET_POINT);
            await ad.exec(`(document.getElementById('__nav_touch_pad').addEventListener('click', function (e) { e.stopPropagation(); }, { once: true }), 1)`);
            await tapCaret(id, P, 450);
            await expectOpen(id, P, 'after tapping its caret');
            await mark('leave');
            await tapAt(quiet);
            await ad.wait(400);
            await expectClosed(id, P, 'after a click-less tap on the page outside it');
        });

        await scenario('a re-render under a tapped-open menu keeps it', async (P) => {
            const id = ids[Math.min(1, ids.length - 1)];
            await tapCaret(id, P, 450);
            await rerender();
            await expectOpen(id, P, 'after the nav re-rendered');
        });

        if (opts.control !== false) {
            await scenario('NEGATIVE CONTROL: a compatibility event opens it on touchend, the tap shuts it', async (P) => {
                const id = ids[0];
                await installCompatOpenBug(id);
                await tapCaret(id, P, 450);
                await expectOpen(id, P, 'after tapping its caret');
            }, { expectFail: true });
        }
    }

    await closeAll();
    return { ok: results.every(r => r.ok), env, results };
}

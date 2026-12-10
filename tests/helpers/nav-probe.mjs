/**
 * nav-probe.mjs — an in-page RECORDER for the site nav's open/close behaviour.
 *
 * WHY THIS EXISTS (2026-12). The nav's hover flicker shipped green because
 * every gate asserted an END STATE ("after hovering, the menu is open"). A
 * menu that closes and reopens under the pointer, or a panel that fades out
 * and back in during a rebuild, ends in the right state and passes. The only
 * way to see a flicker is to RECORD the whole interaction and score the
 * record — which is what this probe does, frame by frame.
 *
 * It is a SOURCE STRING (`NAV_PROBE_SOURCE`), not a module, because it must
 * run inside every engine we test: Playwright injects it with
 * `page.evaluate`, the real-browser WebDriver runner (scripts/
 * real-browser-nav.mjs) with `execute/sync`. Keep it ES2017 and dependency
 * free — Safari runs it verbatim.
 *
 * What it records (read back with `window.__navProbe.read()`):
 *   events  — every change of the SET of open dropdowns, diffed from the DOM
 *             inside a MutationObserver. A diff, not attribute events,
 *             because the old bug removed `.open` by REPLACING the nav's
 *             innerHTML (a childList mutation) — an attribute observer saw
 *             nothing. Each event carries the dropdown under the pointer at
 *             that instant (`under`), resolved by `data-drop` id, so a
 *             rebuilt node still counts as the same menu.
 *   samples — one per animation frame: which dropdowns are open, the
 *             computed opacity of each open panel, and what is under the
 *             pointer. This is what sees a panel FADE under the pointer even
 *             when its class never changed.
 *   rebuilds — how many times the nav's children were replaced.
 *   marks   — named instants the driver writes (`mark('click-close')`) so the
 *             analyzer can tell a deliberate close from a flicker.
 *
 * TOUCH (2026-12, tests/nav-touch.spec.js): the burger PANEL is recorded as
 * the pseudo-menu '__menu' in every open set; a '__menu' close is attributed
 * to '__menu' when the last pointer event landed inside the panel (a finger
 * in the panel that sees it vanish), else to whatever it landed on. Each
 * sample also carries `lock` (body scroll lock on?) and `h` (the rendered
 * height of every open dropdown panel) so the analyzer can see a scroll lock
 * that outlives its panel and an accordion that shrinks while open. On a
 * desktop bar '__menu' never opens and the lock is never set, so desktop
 * records are unchanged.
 *
 * The pointer position comes from the page's own `pointermove` events, so it
 * is where the BROWSER thinks the pointer is — the same thing the nav's
 * handlers see — not where the test harness meant to put it.
 */
export const NAV_PROBE_SOURCE = String.raw`(function () {
  if (window.__navProbe) { window.__navProbe.reset(); return 'reset'; }
  var nav = document.querySelector('body > nav') || document.querySelector('nav');
  if (!nav) return 'no-nav';
  var now = function () { return performance.now(); };
  var st = { events: [], samples: [], marks: [], rebuilds: 0, x: -1, y: -1, ptype: '', lastOver: undefined, lastInMenu: false, t0: now() };
  var MAX_SAMPLES = 20000;

  function idOf(el) { return el && el.getAttribute ? el.getAttribute('data-drop') : null; }
  function underPointer() {
    if (st.x < 0) return null;
    var el = document.elementFromPoint(st.x, st.y);
    var d = el && el.closest ? el.closest('.nav-drop') : null;
    return idOf(d);
  }
  function openIds() {
    var out = [];
    var panel = document.getElementById('nav-menu');
    if (panel && panel.classList.contains('open')) out.push('__menu');
    var list = nav.querySelectorAll('.nav-drop.open');
    for (var i = 0; i < list.length; i++) out.push(idOf(list[i]));
    return out;
  }
  var prevOpen = openIds();

  // pointerover as well as pointermove: a browser dispatches pointerover /
  // pointerenter BEFORE the pointermove that carried the pointer there, so a
  // sibling's pointerenter handler (which closes the previous menu) runs
  // while a move-only probe still holds the OLD position — and that close
  // would be recorded as happening under the pointer. Measured on the first
  // run: every chip-to-chip sweep step read as a flicker.
  //
  // lastOver is the menu the last pointer event TARGETED. Open/close events
  // are attributed with it, not with a fresh hit test: when a rebuild drops
  // a panel under a still pointer, the panel is already hidden by the time
  // the observer runs, so elementFromPoint finds the page behind it and the
  // flicker would be recorded as "pointer elsewhere". A still pointer is
  // still where it was. (The first negative control was missed this way.)
  function track(e) {
    st.x = e.clientX; st.y = e.clientY; st.ptype = e.pointerType || 'unknown';
    var d = e.target && e.target.closest ? e.target.closest('.nav-drop') : null;
    st.lastOver = idOf(d);
    st.lastInMenu = !!(e.target && e.target.closest && e.target.closest('#nav-menu'));
  }
  document.addEventListener('pointerdown', function (e) {
    var d = e.target && e.target.closest ? e.target.closest('.nav-drop') : null;
    st.marks.push({ t: now() - st.t0, kind: 'pointerdown', extra: idOf(d) });
    track(e);
  }, { capture: true, passive: true });
  document.addEventListener('pointerover', track, { capture: true, passive: true });
  document.addEventListener('pointermove', track, { capture: true, passive: true });

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === 'childList' && m.target === nav && m.addedNodes.length) st.rebuilds++;
    }
    var cur = openIds();
    var t = now() - st.t0, under = st.lastOver !== undefined ? st.lastOver : underPointer();
    for (var a = 0; a < prevOpen.length; a++) {
      if (cur.indexOf(prevOpen[a]) < 0) st.events.push({ t: t, id: prevOpen[a], open: false,
        under: prevOpen[a] === '__menu' && st.lastInMenu ? '__menu' : under });
    }
    for (var b = 0; b < cur.length; b++) {
      if (prevOpen.indexOf(cur[b]) < 0) st.events.push({ t: t, id: cur[b], open: true, under: under });
    }
    prevOpen = cur;
  });
  mo.observe(nav, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

  var running = true;
  function frame() {
    if (!running) return;
    if (st.samples.length < MAX_SAMPLES) {
      var op = {}, h = {};
      var list = nav.querySelectorAll('.nav-drop');
      for (var i = 0; i < list.length; i++) {
        var id = idOf(list[i]);
        var menu = list[i].querySelector('.nav-drop-menu');
        if (!menu) continue;
        var o = parseFloat(getComputedStyle(menu).opacity);
        if (o > 0) op[id] = Math.round(o * 1000) / 1000;
        if (list[i].classList.contains('open')) h[id] = Math.round(menu.getBoundingClientRect().height);
      }
      st.samples.push({ t: now() - st.t0, open: openIds(), op: op, h: h, under: underPointer(), x: st.x, y: st.y,
                        lock: document.body.style.overflow === 'hidden' });
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.__navProbe = {
    mark: function (kind, extra) { st.marks.push({ t: now() - st.t0, kind: kind, extra: extra || null }); },
    markAt: function (kind, t) { st.marks.push({ t: t, kind: kind, extra: 'retro' }); },
    reset: function () {
      st.events = []; st.samples = []; st.marks = []; st.rebuilds = 0; st.t0 = now();
      prevOpen = openIds();
    },
    read: function () {
      return { events: st.events.slice(), samples: st.samples.slice(), marks: st.marks.slice(),
               rebuilds: st.rebuilds, pointerType: st.ptype, open: openIds(),
               ua: navigator.userAgent, viewport: [innerWidth, innerHeight],
               hoverMQ: matchMedia('(hover: hover) and (pointer: fine)').matches };
    },
    stop: function () { running = false; mo.disconnect(); },
  };
  return 'installed';
})()`;

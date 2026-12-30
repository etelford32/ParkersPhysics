/**
 * chicxulub/today-view.js — the controls of THE CRATER TODAY on chicxulub.html:
 * 66 million years on the slider, four ways of looking at the ground, and the
 * way down the drill hole with the core's photographs. Loaded on the first press.
 * It computes nothing: today.js says what is where and when, stage-today.js draws it.
 *
 * Like stand.js it borrows the canvas (stage.setGuest), the slider and Play; `clock` and `setTime` take the place of the page's own
 * while it is on. Its "time" is the slider itself (0–1): today.js turns that into years or into depth.
 */
import * as T from './today.js';
import { createToday } from './stage-today.js';
import { markRows, halfWidth } from './marks.js';

const $ = (id) => document.getElementById(id), DATA = 'data/chicxulub/';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LOOKS = ['ground', 'gravity', 'under'], still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const m0 = (m) => `${Math.round(m).toLocaleString('en-GB')} m`;

/** The baked files, fetched once. */
export async function loadToday(gunzip) {
    const ok = (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };
    const [head, bin] = await Promise.all([fetch(`${DATA}today.json`).then(ok).then((r) => r.json()), fetch(`${DATA}today.bin.gz`).then(ok).then((r) => r.arrayBuffer())]);
    return { head, map: T.decodeToday(await gunzip(bin), head) };
}

export function createTodayView({ stage, canvas, tl, low, head, map, hooks }) {
    const view = createToday(stage.renderer, canvas, { map, head, photoUrl: `${DATA}today-photo.webp`, low, onUser: () => hooks.onUser?.(), onHover: (p) => { S.under = p; facts(); } });
    const ring = T.ringAnswer(head), along = T.grooveAlong(map, ring), lapse = T.lapseEvents(map), dive = T.drillEvents(), miss = T.compareFloor(tl);
    const S = { on: false, tab: 'land', look: 'photo', s: 0, event: null, playing: false, under: null, whole: false, photo: null, seen: { land: 1, hole: 0 } };
    const guest = { frame: (now) => view.frame(now), resize: () => view.resize(), hKm: 0 };
    const hole = () => S.tab === 'hole', ma = () => T.sliderToMa(S.s), depth = () => T.sliderToDepth(S.s), events = () => (hole() ? dive : lapse), sOf = (e) => (hole() ? T.depthToSlider(e.m) : T.maToSlider(e.ma)), past = () => !hole() && ma() > 0.02;

    // ── what the reader sees written ──
    const dl = (rows) => rows.filter(Boolean).map(([k, v, cls]) => (v == null ? `<dt class="chx-kv-head">${k}</dt>` : `<dt${cls ? ` class="${cls}"` : ''}>${k}</dt><dd${cls ? ` class="${cls}"` : ''}>${v}</dd>`)).join('');
    function landShare(at) { let n = 0, k = 0; for (let N = -145; N <= 145; N += 10) for (let E = -145; E <= 145; E += 10) { k++; if (T.topM(map, E, N, at) > 0) n++; } return n / k; }
    function facts() {
        if (!S.on) return; let r;
        if (hole()) {
            const d = depth(), u = T.unitAt(d), a = T.ageAtDepth(d), q = T.densityNear(head, d), ph = T.photoAt(head, d);
            r = [ph && ['In the photograph', T.PHOTO_WORDS[ph.key], 'chx-narrow'], ['Rock at the bit', u.name], ['Depth', d < 0 ? 'in the sea' : `${m0(d)} below the sea floor`], ['Laid down', a != null ? `about ${a.toFixed(a > 60 ? 1 : 0)} million years ago` : d > T.UNITS[5].topM && d < T.UNITS[7].topM ? 'on the day of the impact' : u.key === 'granite' ? 'an old rock, moved here on that day' : u.key === 'cover' ? 'not sampled' : '—'],
                ['Density measured here', q ? `${q.gCm3.toFixed(2)} g/cm³${u.key === 'granite' ? ' (unbroken crust in the simulations: 2.63)' : ''}` : 'none']];
        } else if (past()) {
            const at = ma(), c = T.coverM(at), sea = -T.topM(map, T.DRILL.E, T.DRILL.N, at), dry = landShare(at);
            r = [['Laid down on the ring so far', c < 20 ? `${c.toFixed(1)} m` : m0(c)], ['Sea over the ring of peaks', sea > 0 ? m0(sea) : 'none'], ['Dry land in this square', dry < 0.005 ? 'none' : `${Math.round(dry * 100)} %`], ['How the dates are known', at > T.LAST_DATED_MA ? 'fossils in the core' : 'they are not: one steady pace is assumed']];
        } else {
            const p = S.under, h = p && map.heightM(p.E, p.N), g = p && map.grooveM(p.E, p.N);
            r = [S.look === 'ground' && ['The circle that fits best', `radius ${ring.radiusKm.toFixed(0)} km, centred ${ring.fromCentreKm.toFixed(0)} km from the crater`], S.look === 'ground' && ['Measured twelve ways', `radius ${ring.radiusSpan[0].toFixed(0)}–${ring.radiusSpan[1].toFixed(0)} km, ${ring.offSpan[0].toFixed(0)}–${ring.offSpan[1].toFixed(0)} km off`], S.look === 'ground' && ['The groove', `${Math.round(along.lengthKm / 10) * 10} km long, ${along.depthM[0].toFixed(0)}–${along.depthM[2].toFixed(0)} m deep`],
                S.look === 'gravity' && ['Dashed circle', 'the one found in the ground alone'], S.look !== 'ground' && ['Limestone over the ring', m0(T.coverM(0))], S.look !== 'ground' && ['Limestone over the middle', `about ${m0(miss.floorWellsM)}`],
                S.look === 'under' && ['The page\'s own crater', `deeper than the wells find it: by ${((miss.floorOursM - miss.assumedSeaM - miss.floorWellsM) / 1000).toFixed(1)} km with no sea over it, ${((miss.floorOursM - miss.floorWellsM) / 1000).toFixed(1)} with the sea we assume`],
                [p ? 'Under the pointer' : 'Point at the map', null], p && [h > 0 ? 'Ground' : 'Sea floor', h > 0 ? `${h.toFixed(0)} m above the sea` : `${(-h).toFixed(0)} m down`], p && h > 0 && g === g && ['Hollow', `${g.toFixed(1)} m below the ground around it`], p && ['Gravity', `${map.gravityMgal(p.E, p.N).toFixed(0)} mGal`], p && Math.hypot(p.E, p.N) < 140 && ['The crater\'s rock', `about ${m0(Math.round(-T.underM(map, p.E, p.N) / 50) * 50)} down (drawn between wells)`]];
        }
        $('chx-stage-kv').innerHTML = dl(r);
    }
    const KEYS = { ground: '<span><i style="background:linear-gradient(90deg,#f0e8d3,#6b9edb,#0d2b80)"></i>how far the ground lies below its surroundings: 0 to 6 m</span><span><i class="line" style="background:#e64d1a"></i>the circle that fits best</span>',
        gravity: '<span><i style="background:linear-gradient(90deg,#1a40a8,#f0ede6,#cc5414)"></i>pull of the rock: −10 to +40 mGal (a millionth part of your weight each)</span><span><i class="line" style="background:#e64d1a"></i>the circle found in the ground</span>',
        under: '<span><i style="background:#d99a8c"></i>granite of the ring</span><span><i style="background:#5f6f70"></i>melted and broken rock</span><span><i style="background:#a39f93"></i>the old sea floor, broken</span>',
        hole: '<span><i style="background:#e6dcbd"></i>limestone, laid down since</span><span><i style="background:#5d776f"></i>broken and melted rock</span><span><i style="background:#2f2a38"></i>melt</span><span><i style="background:#c98270"></i>granite</span><span><i style="background:#8d8a84"></i>old sea-floor rock</span>' };
    function key() { const k = hole() ? 'hole' : past() ? null : S.look; $('chx-today-key').innerHTML = KEYS[k] ?? '<span>Heights are drawn 12 times too tall</span>'; $('chx-today-key').dataset.key = k ?? ''; }
    function words() {
        const e = hole() ? T.drillAt(dive, depth()) : T.lapseAt(lapse, ma()), own = !hole() && !past() ? T.lookWords(S.look, { ring, along }) : null, id = own ? `look-${S.look}` : e.id, w = own ?? e;
        $('chx-stage-clock').textContent = hole() ? (depth() < 0 ? 'At the surface' : `${m0(depth())} down`) : T.maWords(ma()); if (id === S.event) return; S.event = id;
        $('chx-stage-phase').querySelector('b').textContent = w.title; $('chx-stage-phase').querySelector('span').textContent = w.text; view.setInset($('chx-stage-phase').offsetHeight * 0.86);
    }
    /** The core's photograph and, beside it, the densities down the whole hole. */
    function core() {
        const fig = $('chx-core'); fig.hidden = !hole(); if (!hole()) return; const d = depth(), p = T.photoAt(head, d);
        if (p?.key !== S.photo) { S.photo = p?.key ?? null; const im = $('chx-core-img'); im.hidden = !p; fig.dataset.none = p ? '' : '1'; if (p) { im.src = `${DATA}core/${p.key}.webp`; im.style.objectPosition = `50% ${(T.PHOTO_FOCUS[p.key] ?? 0.5) * 100}%`; $('chx-core-frame').href = im.src; im.alt = `Photograph of the core from ${p.topM.toFixed(2)} to ${p.bottomM.toFixed(2)} m below the sea floor: ${T.PHOTO_WORDS[p.key]}`; } $('chx-core-text').innerHTML = p ? `<b>${p.topM.toFixed(1)} m, a real photograph.</b> <span>${esc(T.PHOTO_WORDS[p.key])}</span>` : 'No core yet: the photographs start at 506 m.'; }
        const y = (m) => 6 + (Math.max(480, m) - 480) / (1340 - 480) * 188; if (!$('chx-core-log').firstChild) { const x = (g) => 26 + (g - 1.6) / 1.2 * 78;
            $('chx-core-log').innerHTML = `<svg viewBox="-7 0 117 214" role="img" aria-label="Density of the rock, measured on ${head.density.length} pieces of the core, against depth">${T.UNITS.filter((u) => u.bottomM > 480).map((u) => `<rect x="17" y="${y(u.topM).toFixed(1)}" width="6" height="${Math.max(1, y(u.bottomM) - y(u.topM)).toFixed(1)}" fill="${u.colour}"/>`).join('')}${[600, 800, 1000, 1200].map((m) => `<text x="14" y="${y(m) + 2.5}" text-anchor="end">${m}</text>`).join('')}${[1.8, 2.2, 2.6].map((g) => `<line x1="${x(g)}" x2="${x(g)}" y1="6" y2="194" class="g"/><text x="${x(g)}" y="203" text-anchor="middle">${g}</text>`).join('')}${head.density.filter((_, i) => i % 2 === 0).map(([m, g]) => `<circle cx="${x(Math.max(1.6, Math.min(2.8, g))).toFixed(1)}" cy="${y(m).toFixed(1)}" r="0.9"/>`).join('')}<text x="65" y="212" text-anchor="middle">density, g/cm³</text><line id="chx-core-bit" x1="16" x2="106"/></svg>`; }
        const b = $('chx-core-bit'); b.setAttribute('y1', y(d)); b.setAttribute('y2', y(d)); b.style.opacity = d < 480 ? 0 : 1;
    }
    function strip() {
        const el = $('chx-today-strip'), n = 240;
        if (hole()) { el.innerHTML = `<svg viewBox="0 0 1000 40" preserveAspectRatio="none" role="img" aria-label="The rock along the way down">${T.UNITS.map((u) => { const a = T.depthToSlider(u.topM) * 1000, b = T.depthToSlider(u.bottomM) * 1000; return `<rect x="${a.toFixed(1)}" y="16" width="${Math.max(2, b - a).toFixed(1)}" height="22" fill="${u.colour}"/>`; }).join('')}<line class="head" y1="8" y2="40"/></svg><span style="top:0">the rock on the way down</span>`; return head_(); }
        let d = 'M0 40'; for (let i = 0; i <= n; i++) d += `L${(i / n * 1000).toFixed(1)} ${(40 - 36 * T.fillShare(T.sliderToMa(i / n))).toFixed(1)}`; const x = T.maToSlider(T.LAST_DATED_MA) * 1000;
        el.innerHTML = `<svg viewBox="0 0 1000 40" preserveAspectRatio="none" role="img" aria-label="Limestone over the ring of peaks along the timeline: 11 metres after 13 million years, 617 metres today"><path d="${d}L1000 40Z" fill="#d8c79a" fill-opacity=".34"/><rect x="${x}" y="0" width="${1000 - x}" height="40" fill="url(#chx-today-hatch)"/><defs><pattern id="chx-today-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="1.2" height="9" fill="#0a0e1e" fill-opacity=".55"/></pattern></defs><line class="head" y1="0" y2="40"/></svg><span style="top:0">limestone over the ring of peaks, up to 617 m (hatched: not dated)</span>`; head_();
    }
    function head_() { const h = $('chx-today-strip').querySelector('.head'); h?.setAttribute('x1', S.s * 1000); h?.setAttribute('x2', S.s * 1000); }
    function marks() {
        const end = (e) => sOf(e) > 0.985, el = $('chx-today-marks'), wide = el.clientWidth || 900, E = events().filter((e) => e.label), at = markRows(E.map((e) => ({ id: e.id, label: e.label, x: end(e) ? wide - halfWidth(e.label) : sOf(e) * wide })), wide, ['now', 'open', 'day', 'bottom', 'granite', 'core', 'fast']);
        el.innerHTML = E.map((e) => { const row = at.get(e.id), show = row >= 0, s = sOf(e); return `<button type="button" data-s="${s}" data-row="${show ? row : 0}"${end(e) ? ' data-end="1"' : ''}${show ? '' : ` data-bare="1" aria-label="${esc(e.label)}"`} style="left:${(s * 100).toFixed(2)}%" title="${esc(e.title)}">${show ? esc(e.label) : ''}</button>`; }).join(''); el.style.height = `${34 + 16 * Math.max(0, ...at.values())}px`;
    }
    function note() { $('chx-stage-note').textContent = `heights ×${T.DISPLAY.tall}${hole() ? ' · the boat and the drill are drawn far too big' : ''} · drag to turn`; }
    function buttons() {
        for (const b of $('chx-today-tab').children) b.setAttribute('aria-pressed', String(b.dataset.v === S.tab)); for (const b of $('chx-today-look').children) b.setAttribute('aria-pressed', String(!past() && b.dataset.v === S.look));
        $('chx-today-look').hidden = hole(); $('chx-today-cut').hidden = !hole(); $('chx-today-cut').setAttribute('aria-pressed', String(S.whole)); $('chx-time').setAttribute('aria-label', hole() ? 'Depth in the drill hole' : 'Millions of years ago');
    }
    function write() { words(); facts(); key(); core(); head_(); for (const b of $('chx-today-marks').children) b.dataset.past = Number(b.dataset.s) <= S.s + 1e-9 ? '1' : '0'; }

    // ── the clock: the slider itself ──
    const clock = { toTime: (s) => s, toSlider: (s) => s, startS: 0, endS: 1, get loopS() { return hole() ? T.DESCENT_S : T.LAPSE_S; }, real: false };
    let wroteAt = 0;
    function setTime(s, { playing = false } = {}) {
        const was = past(); S.s = s; S.seen[S.tab] = s;
        if (hole()) view.setDepth(depth()); else { view.setFill(T.fillShare(ma())); if (past() && S.look !== 'photo') { S.look = 'photo'; view.setLook('photo'); } if (was !== past()) { S.event = null; buttons(); if (!view.state.user) { if (!past()) { if (playing) view.fly('photo'); } else if (!playing) view.fly('lapse', { instant: still() }); } } }
        const t = performance.now(); if (!playing || t - wroteAt > 120 || s >= 1) { wroteAt = t; write(); }
    }
    function look(name) { hooks.hold(); if (past()) hooks.seek(1); S.look = name; view.setLook(name); if (still()) view.settleLook(); view.setUser(false); view.fly(name, { instant: still() }); S.event = null; buttons(); write(); url(); }
    function tab(name, { at = null } = {}) {
        hooks.hold(); S.tab = name; S.whole = false; S.event = null; S.photo = null; S.under = null; $('chx-watch').dataset.today = name; if (hole()) { S.look = 'photo'; view.setLook('photo'); view.settleLook(); view.setFill(1); }
        view.setView(name); view.setUser(false); view.fly(hole() ? 'hole' : past() ? 'lapse' : S.look, { instant: still() }); buttons(); strip(); marks(); note(); hooks.seek(at ?? S.seen[name]); url();
    }
    function url() { const u = new URL(location.href); u.searchParams.set('today', hole() ? 'hole' : S.look === 'photo' ? '1' : S.look); history.replaceState(null, '', u); }
    let markW = 0; new ResizeObserver(() => { const w = $('chx-today-marks').clientWidth; if (S.on && w && w !== markW) { markW = w; marks(); write(); } }).observe($('chx-today-marks'));
    return {
        clock, setTime, view, map, head, ring, along, miss, photoWords: (k) => T.PHOTO_WORDS[k] ?? '',
        moment() {}, setFollow() {},
        /** `then`: 'lapse' (start at the crater and let it fill), 'hole', or a way of looking at today's ground. */
        enter(then = 'lapse') { S.on = true; S.seen = { land: 1, hole: 0 }; S.look = 'photo'; stage.setGuest(guest); view.enter(); view.setLook('photo'); view.settleLook(); if (then === 'hole') { view.fly('cut', { instant: true }); tab('hole', { at: 0 }); } else { const go = then === 'lapse' && !still(); S.s = go ? 0 : 1; view.fly(go ? 'lapse' : 'photo', { instant: true }); tab('land', { at: S.s }); if (LOOKS.includes(then)) look(then); } },
        leave() { S.on = false; view.leave(); stage.setGuest(null); $('chx-core').hidden = true; $('chx-time').setAttribute('aria-label', 'Time relative to impact'); const u = new URL(location.href); u.searchParams.delete('today'); history.replaceState(null, '', u); },
        play(on) { S.playing = on; if (on && !hole() && past()) view.fly('lapse', { ms: 1400 }); if (!on && S.on) write(); }, look, tab,
        /** The whole cut, or back to the hole. */
        whole(on = !S.whole) { S.whole = on; view.setUser(false); view.fly(on ? 'cut' : 'hole', { instant: still() }); buttons(); },
        next() { const e = events().find((x) => sOf(x) > S.s + 1e-4); return e ? sOf(e) : 1; },
        /** For the film (film-view.js): the picture alone. `pose`: { from: [view, degrees round, how wide], to, w }. */
        film: {
            show() { S.film = true; stage.setGuest(guest); view.enter(); view.setLook('photo'); view.settleLook(); S.filmView = null; },
            set({ view: v, ma: at, depthM, lookAs, pose }, { instant = false, insetPx = 0 } = {}) {
                if (v !== S.filmView) { S.filmView = v; view.setView(v); }
                if (v === 'hole') { view.setFill(1); view.setDepth(depthM); } else view.setFill(T.fillShare(at));
                if (view.state.look !== lookAs) view.setLook(lookAs); if (instant) view.settleLook(); view.setInset(insetPx, instant); view.film(pose);
            },
            draw() { view.draw(); }, hide() { if (!S.film) return; S.film = false; view.leave(); stage.setGuest(null); },
        },
        get state() { return { on: S.on, tab: S.tab, look: S.look, s: S.s, ma: hole() ? null : ma(), depthM: hole() ? depth() : null, event: S.event, photo: S.photo, view: view.state }; },
    };
}

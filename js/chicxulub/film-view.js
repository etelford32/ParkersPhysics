/**
 * chicxulub/film-view.js — the projector of THE FILM on chicxulub.html: it puts on the screen, second by second, what film.js says.
 * Loaded on the first press. It computes nothing about the event and holds no list of its own.
 *
 * The four pictures are the page's own (stage.js, stand.js with its climb, today-view.js), each lent without its words, buttons and
 * links (`film` in stand.js and today-view.js, `film()` in stage.js). Between two of them the last frame of the old one is laid over
 * the new one and fades. Its "time" is the film's own seconds: the slider, Play and the marks run on it like in the other views.
 *
 * The film may be stopped by touching the picture: the clock halts and the camera is the reader's; Play goes back to the film's view.
 */
import { film as makeFilm, FILM, CHORDS } from './film.js';
import { createSound } from './stage-sound.js';
import { markRows } from './marks.js';

const $ = (id) => document.getElementById(id), DATA = 'data/chicxulub/';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** `stand`, `today`: the page's kits (null: that part of the film is left out). `hooks`: { hold() } stops the clock. */
export function createFilm({ stage, canvas, tl, stand = null, today = null, hasCut = false, low = false, hooks }) {
    const wit = stand?.witnessFor(FILM.place, FILM.hour) ?? null, years = stand?.laterFor(FILM.place, { winter: 'soot', seasons: false }) ?? null;      // (six years in nine seconds: no time for seasons)
    const F = makeFilm({ tl, wit, years, now: today ? { map: today.map, head: today.head, ring: today.ring, along: today.along } : null }), sound = stand?.sound ?? createSound();
    const S = { on: false, f: 0, id: null, group: null, playing: false, loose: false, ready: false, loud: false, still: matchMedia('(prefers-reduced-motion: reduce)').matches, said: '', grabs: 0, blasts: 0 };
    const veil = $('chx-film-veil'), dark = $('chx-film-dark'), ink = veil.getContext('2d');
    const groupOf = (s) => (s.scene === 'stage' ? 'stage' : s.scene === 'today' ? 'today' : s.era === 'years' ? 'years' : 'day');

    // ── the pictures ──
    function hide() { if (S.group === 'today') today.film.hide(); else if (S.group === 'day' || S.group === 'years') stand.film.hide(); }
    function show(group) { if (group === S.group) return; hide(); S.group = group; if (group === 'today') today.film.show(); else if (group === 'day') stand.film.show(wit); else if (group === 'years') stand.film.show(years); }
    function paint() { if (S.group === 'stage') stage.renderNow(); else if (S.group === 'today') today.film.draw(); else if (S.group) stand.film.repaint(); }
    /** Lay the picture that is on the screen over the one that comes, and let it fade. */
    function grab() {
        if (!S.group || !canvas.width) return; paint(); if (veil.width !== canvas.width || veil.height !== canvas.height) { veil.width = canvas.width; veil.height = canvas.height; }
        ink.drawImage(canvas, 0, 0); S.grabs++; veil.style.transition = 'none'; veil.style.opacity = '1'; const n = S.grabs;
        requestAnimationFrame(() => requestAnimationFrame(() => { if (n !== S.grabs) return; veil.style.transition = `opacity ${FILM.dissolveS}s ease-in-out`; veil.style.opacity = '0'; }));
    }
    const clearVeil = () => { S.grabs++; veil.style.transition = 'none'; veil.style.opacity = '0'; };
    function put(o, fresh, playing) {
        const g = groupOf(o.shot); show(g);
        if (g === 'stage') {
            if (fresh) stage.setCut(o.cut && hasCut); stage.setTime(o.t); stage.setClear(o.clear);
            if (o.cam === 'opening') { if (fresh) { stage.fly('approach', { instant: true }); stage.ride(true); stage.cinema(true); } } else if (o.cam === 'sea') { if (fresh) { stage.fly('sea', { instant: true }); stage.cinema(true); } } else stage.film({ ...o.cam, sun: o.sun });
        } else if (g === 'today') today.film.set(o, { instant: fresh || !playing, insetPx: 34 });
        else { if (o.scene === 'climb' && fresh) { stage.setCut(false); stage.setClear(0); stage.setTime(o.t); } stand.film.set(o.t, { playing, look: o.look, u: o.u ?? 0 }); if (!playing) stand.film.draw(); }
    }

    // ── the words ──
    const say = (id, text) => { const el = $(id); if (el.textContent !== text) el.textContent = text; };
    function words(o) {
        const l = o.line?.text ?? ''; if (l !== S.said) { S.said = l; const el = $('chx-film-line'); el.textContent = l; el.dataset.on = l ? '1' : '0'; }
        say('chx-film-when', o.title || o.id === 'end' ? '' : o.when); say('chx-film-where', o.title || o.id === 'end' ? '' : o.where); say('chx-film-how', o.how);
        const t = $('chx-film-title'); t.dataset.on = o.title ? '1' : '0'; if (o.title) { t.querySelector('b').textContent = o.title.text; t.querySelector('span').textContent = o.title.sub; }
        dark.style.opacity = o.black.toFixed(3);
        const p = $('chx-film-photo'), key = o.photo ?? ''; if (p.dataset.key !== key) { p.dataset.key = key; p.dataset.on = key ? '1' : '0'; if (key) { p.querySelector('img').src = `${DATA}core/${key}.webp`; p.querySelector('img').alt = `Photograph of the drill core: ${today.photoWords(key)}`; p.querySelector('figcaption').textContent = 'A real photograph of the core'; const i = p.querySelector('i'); i.hidden = o.mark == null; if (o.mark != null) i.style.top = `${o.mark * 100}%`; } }
        for (const b of $('chx-film-marks').children) { b.dataset.past = Number(b.dataset.f) <= S.f + 1e-6 ? '1' : '0'; b.setAttribute('aria-current', String(b.dataset.id === o.id)); }
    }
    function marks() {
        const el = $('chx-film-marks'), wide = el.clientWidth || 900, at = markRows(F.chapters.map((c) => ({ id: c.id, label: c.label, x: c.f / F.durationS * wide })), wide, ['fall', 'strike', 'dusk', 'wave', 'fire', 'up', 'blast', 'dark', 'sun', 'stone', 'core', 'today', 'winter', 'collapse']);
        el.innerHTML = F.chapters.map((c) => { const row = at.get(c.id), ok = row >= 0; return `<button type="button" data-id="${c.id}" data-f="${c.f}" data-row="${ok ? row : 0}"${ok ? '' : ` data-bare="1" aria-label="${esc(c.label)}"`} style="left:${(c.f / F.durationS * 100).toFixed(2)}%" title="${esc(c.label)}">${ok ? esc(c.label) : ''}</button>`; }).join('');
    }

    // ── the sound ──
    const NONE = { rumble: 0, beads: 0, blast: 0, wind: 0, water: 0 }; let heardAt = 0;
    function hear(o, force = false) {
        const now = performance.now(); if (!force && now - heardAt < 160) return; heardAt = now;
        if (o.sea) sound.set(o.sea, 'shore'); else if (S.group === 'day' || S.group === 'years') sound.set((stand.film.now ?? (S.group === 'years' ? years : wit).at(o.t)).sound, 'river', { upM: o.u > 0 ? stand.rise.hKm * 1000 : 0 }); else sound.set(NONE, 'none');
        sound.music(o.score.chord, CHORDS[o.score.chord] ?? null, o.score.level);
    }

    // ── the clock: the film's own seconds ──
    const clock = { toTime: (s) => s * F.durationS, toSlider: (f) => f / F.durationS, startS: 0, endS: F.durationS, get loopS() { return F.durationS; }, real: false, dtCap: 0.5 };
    function setTime(f, { playing = false } = {}) {
        const o = F.at(f, { view: stage.lens, still: S.still }), before = S.f, fresh = o.id !== S.id, wasT = S.t; S.f = o.f;
        if (fresh) { const into = o.shot.into; if (playing && S.id && (into === 'dissolve' || (S.still && into !== 'black'))) grab(); else if (!playing || into !== 'none') clearVeil(); S.id = o.id; S.last = 0; }
        put(o, fresh, playing); words(o); hear(o, fresh);
        if (playing && o.id === 'blast' && wasT < wit.blast.arrivalS && o.t >= wit.blast.arrivalS && o.f > before) { S.blasts++; sound.blast(wit.at(wit.blast.arrivalS + 1).sound.blast); }
        S.t = o.t; card(f >= F.durationS - 0.02 ? 'end' : null); return fresh;
    }
    /** 'start', 'end' or null. */
    function card(which) { if (S.card === which) return; S.card = which; $('chx-film-start').hidden = which !== 'start'; $('chx-film-end').hidden = which !== 'end'; }

    /**
     * Everything the film will need, drawn once behind the title card, so that nothing stutters later. Without a graphics card that takes
     * most of a minute, so there each part is made when it is reached, and the clock waits for it.
     */
    async function prepare(onStep) {
        const steps = [
            ['the crater', () => { S.group = 'stage'; for (const id of ['collapse', 'wave', 'round', 'dark']) { const s = F.shots.find((x) => x.id === id), o = F.at(s.startS + s.lengthS * 0.6, { view: stage.lens }); put(o, true, false); stage.renderNow(); } }],
            wit && ['the river bank', () => { const s = F.shots.find((x) => x.id === 'dusk'); put(F.at(s.startS + 10), true, false); }],
            wit && ['the way up', () => { const s = F.shots.find((x) => x.id === 'up'); for (const x of [0.12, 0.3, 0.98]) { put(F.at(s.startS + s.lengthS * x), true, false); } }],
            years && ['the years after', () => { const s = F.shots.find((x) => x.id === 'sun'); put(F.at(s.startS + 10), true, false); }],
            today && ['the crater today', () => { for (const id of ['core', 'stone', 'today']) { const s = F.shots.find((x) => x.id === id); put(F.at(s.startS + s.lengthS * 0.7), true, false); today.film.draw(); } }],
        ].filter((x) => x && !low);
        for (let i = 0; i < steps.length; i++) { onStep(i / steps.length, steps[i][0]); await nextFrame(); if (!S.on) return false; steps[i][1](); }
        for (const p of today?.head.photos ?? []) if (/contact-617|granite-753|suevite-618|contact-747|melt/.test(p.key)) new Image().src = `${DATA}core/${p.key}.webp`;
        S.ready = true; onStep(1, ''); return true;
    }

    let markW = 0; new ResizeObserver(() => { const w = $('chx-film-marks').clientWidth; if (S.on && w && w !== markW) { markW = w; marks(); } }).observe($('chx-film-marks'));
    document.addEventListener('visibilitychange', () => { if (S.on) sound.play(S.playing && !document.hidden); });
    const soundButton = () => { const b = $('chx-film-sound'); b.setAttribute('aria-pressed', String(sound.state.on)); b.textContent = sound.state.on ? 'Sound on' : S.noAudio ? 'No sound here' : 'Sound off'; };
    return {
        clock, setTime, film: F, sound,
        /** test hook: draw the picture that is on once more, so that it can be read. */
        repaint: paint,
        /** The first press: the opening frame stays on the screen while the rest is made ready behind it. */
        async enter() {
            S.on = true; S.id = null; S.group = 'stage'; S.f = 0; S.loose = false; marks(); card('start'); soundButton(); words({ ...F.at(0), black: 0, title: null, how: '' });
            const box = $('chx-film-start'), run = (on) => { for (const b of box.querySelectorAll('button')) b.disabled = !on; };
            if (!S.ready) {
                run(false); grab(); S.grabs++; veil.style.transition = 'none'; veil.style.opacity = '1';      // (the opening frame, held)
                const ok = await prepare((x, name) => { $('chx-film-bar').style.width = `${Math.round(100 * x)}%`; $('chx-film-load').textContent = x < 1 ? `Getting the film ready: ${name}` : ''; });
                if (!ok) return false; hide(); S.group = 'stage'; S.id = null;
            }
            run(true); $('chx-film-load').parentElement.dataset.done = '1'; put(F.at(0, { view: stage.lens, still: S.still }), true, false); stage.renderNow(); clearVeil(); S.id = 'fall'; return true;
        },
        leave() { S.on = false; S.playing = false; clearVeil(); dark.style.opacity = '0'; card(null); hide(); S.group = null; S.id = null; sound.music(null, null, 0); sound.play(false); sound.stop(); stage.setCut(false); stage.setClear(0); stage.film(null); },
        play(on) {
            if (on && S.loose) { S.loose = false; grab(); S.id = null; }      // (back from where the reader looked to where the film was)
            S.playing = on; if (on) card(null); sound.play(on); $('chx-film-hint').dataset.on = '0'; if (on && S.id) hear(F.at(S.f, { view: stage.lens, still: S.still }), true);
        },
        /** The reader took hold of the picture. */
        touched() { if (!S.on || S.card === 'start') return; if (S.playing) hooks.hold(); S.loose = true; clearVeil(); $('chx-film-hint').dataset.on = '1'; },
        async setSound(on) { if (on) { S.noAudio = !(await sound.start()); if (!S.noAudio) { sound.play(S.playing); hear(F.at(S.f, { view: stage.lens }), true); } } else sound.stop(); soundButton(); },
        get state() { return { on: S.on, f: S.f, id: S.id, group: S.group, playing: S.playing, loose: S.loose, ready: S.ready, card: S.card, line: S.said, grabs: S.grabs, blasts: S.blasts, still: S.still, sound: sound.state, t: S.t }; },
    };
}

/**
 * chicxulub/stand.js — the controls of STAND THERE on chicxulub.html: which
 * place, which hour, sound, pace, the captions, the readout and the clock.
 * Two spans of time (`era`): the first day (witness.js) and the years after
 * (later.js), which has no hour to choose but three winters.
 * Loaded on the first press of the button. It computes no physics: witness.js
 * says what happens, stage-ground.js draws it, stage-sound.js plays it.
 *
 * The page lends it the canvas (stage.setGuest), its slider and its Play
 * button; while the view is on, `clock` replaces the page's own clock and
 * `setTime` its own drawing. Leaving gives everything back.
 */
import * as W from './witness.js';
import { later, YEAR } from './later.js';
import { monthName } from './seasons.js';
import { createGround } from './stage-ground.js';
import { createSound } from './stage-sound.js';
import { formatClock } from './scene-model.js';
import { compass, round2, spell } from './witness.js';
import { markRows } from './marks.js';
import { createRise } from './rise.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const INK = '#f3f5ff', BLUE = '#3987e5', ORANGE = '#d95926', AQUA = '#199e70', GRID = 'rgba(255,255,255,.10)';
const SECONDS_PER_EVENT = 9;
const pct = (f) => (f >= 0.995 ? 'all' : f < 0.001 ? 'less than 0.1 %' : f < 0.1 ? `${(f * 100).toFixed(1)} %` : `${Math.round(f * 100)} %`);
const lux = (x) => (x >= 1 ? `${round2(x)} lux` : x >= 0.0005 ? `${x.toPrecision(1)} lux` : 'no light at all');
const kW = (w) => (w >= 9500 ? Math.round(w / 1000) : (w / 1000).toFixed(1));

export function createStand({ stage, canvas, tl, quake, dust, low, hooks }) {
    const ground = createGround(stage.renderer, canvas, { low, onLook: () => { hooks.onLook(); if (!S.film) note(); }, onWheel: (f) => !S.film && rise.wheel(f) });
    const sound = createSound(), cloud = W.debrisCloud(), made = new Map();
    const S = { on: false, wit: null, place: 'tanis', hour: 'evening', era: 'day', winter: 'soot', pace: 'story', t: -W.LEAD_S, event: null, playing: false, follow: true, heard: false, strips: 0 };
    let dustUsed = null;
    // up from the ground to orbit and back, at this one moment (rise.js); the stage draws whichever of the two pictures the height calls for
    const rise = createRise({ stage, ground, canvas, now: () => ({ wit: S.wit, t: S.t, event: S.wit ? W.eventAt(S.wit, S.t) : null }), hold: () => { if (S.playing) hooks.hold(); }, onChange: (small) => { if (S.wit && S.on && !S.film) write(small); },
        onStart: (on) => { S.rising = on; if (on) card(false); sound.play(S.playing || on); if (on) hear(); note(); } });
    const guest = { frame(now, again) { rise.tick(now); if (rise.fresh() || again || S.playing) ground.frame(now); }, resize: () => ground.resize(), get hKm() { return rise.hKm; } };
    const witnessFor = (place, hour) => { if (dust() !== dustUsed) { dustUsed = dust(); made.clear(); } const key = `${place}|${hour}`; if (!made.has(key)) made.set(key, W.witness(place, { hour: typeof hour === 'number' ? hour : W.HOURS.find((h) => h.key === hour).hour, tl, quake, dust: dustUsed, cloud })); return made.get(key); };

    const laterFor = (place, { winter = S.winter, seasons = true } = {}) => { const key = `${place}|years|${winter}|${seasons}`; if (!made.has(key)) made.set(key, later(place, { tl, winter, seasons })); return made.get(key); };

    // ── what the reader sees written ──
    function note() {
        if (!S.on) return; if (rise.up) { $('chx-stage-note').textContent = `above ${S.wit.place.short === 'India' ? 'the Deccan' : S.wit.place.short === 'Gulf shore' ? 'the Gulf shore' : S.wit.place.short}${S.playing ? '' : ' · the clock is held'}${rise.leftOut ? ` · the ${S.winter === 'sulfur' ? 'haze' : S.winter} is left out so you can see the ground` : ''}`; return; }
        const p = S.wit.place, rate = clock.real ? 1 : S.wit.clock.rate(S.wit.clock.slider(S.t)) / clock.loopS;
        $('chx-stage-note').textContent = `${p.short} · ${round2(p.rKm)} km · facing ${compass(p.toCraterDeg + ground.state.yaw)}${Math.abs(((ground.state.yaw + 540) % 360) - 180) < 20 ? ', toward the crater' : ''} · ${rate < 1.5 ? 'real time' : S.era === 'years' ? `${rate / 86400 < 1.5 ? 'about a day' : `${round2(rate / 86400)} days`} a second` : `time ×${round2(rate)}`}`;
    }
    function rows(a) {
        const w = S.wit, t = S.t, p = w.place, out = [], sun = a.sun.altDeg > 0;
        out.push(['Light', `${W.luxWords(a.lux)} · ${lux(a.lux)}${sun && t > 0 ? ` · ${pct(a.sunShare * a.veil.light)} of the Sun's light gets through` : ''}${a.cloud > 5 && a.cloud > 0.05 * a.lux ? ` · ${round2(a.cloud)} lux of it from sunlit rock in space` : ''}`]);
        out.push(['Rock overhead', a.cover > 0.004 ? `covers ${pct(a.cover)} of the sky${a.cloud < 1 && sun ? ', its near side in shadow' : ''}` : t > 0 && t < w.pulse.startS ? 'still under your horizon' : t > 0 ? 'fallen; what is left is dust' : '—']);
        out.push(['Heat from the sky', a.fireball.heatWm2 > 100 ? `${kW(a.fireball.heatWm2)} kW/m² from the fireball (full sunlight is 1)` : a.heat.hiWm2 > 20 ? `${kW(a.heat.loWm2)}–${kW(a.heat.hiWm2)} kW/m² (full sunlight is 1)` : 'none']);
        const next = [['first', w.w.pS], ['second', w.w.sS], ['strongest', w.w.arrivalS]].find(([, s]) => s > t);
        out.push(['Ground', a.shake.waves ? `moving at ${(a.shake.velocityMs * 100).toFixed(a.shake.velocityMs < 0.1 ? 1 : 0)} cm/s: ${a.shake.waves === 'surface' ? 'the surface waves' : `${a.shake.waves} waves`}` : t < 0 ? 'still' : next ? `still; the ${next[0]} waves come ${spell(next[1])} after impact` : 'still']);
        if (p.scene === 'river') out.push(['River', a.water.m > 0.05 ? `${a.water.m.toFixed(1)} m above its usual level, ${a.water.rateMs >= 0 ? 'rising' : 'falling'}` : 'at its usual level, 11 m below you']);
        if (p.scene === 'shore') out.push(['Sea', a.water.m > 0.05 ? `${round2(a.water.m)} m above where it was${ground.state.under ? ': you are under it' : ''}` : 'at its usual level']);
        out.push(['Falling glass', a.beads.grainsM2S > 0.5 ? `${round2(a.beads.grainsM2S)} beads on each square metre every second · ${a.beads.depthMm < 1 ? a.beads.depthMm.toFixed(1) : round2(a.beads.depthMm)} mm deep so far · you can see ${a.beads.visibilityM > 20000 ? 'as far as before' : a.beads.visibilityM > 1000 ? `about ${(a.beads.visibilityM / 1000).toFixed(0)} km` : `about ${round2(a.beads.visibilityM)} m`}` : a.beads.depthMm > 0.05 ? `stopped · ${round2(a.beads.depthMm)} mm deep` : t > 0 ? `none yet; the first reaches the ground ${spell(w.beads.firstS)} after impact` : '—']);
        out.push(['Sound of the impact', t < w.blast.arrivalS ? `not here yet: it takes ${spell(w.blast.arrivalS)}` : a.blast.windMs > 0.5 ? `passing: ${(a.blast.overpressurePa / 1000).toFixed(1)} kPa, wind ${Math.round(a.blast.windMs)} m/s` : 'passed']);
        return out;
    }
    function write(small = false) {
        const up = rise.caption(), e = up ?? W.eventAt(S.wit, S.t), id = up ? `up-${e.id}${e.id === 'whole' ? S.t.toFixed(0) : ''}` : e.id;
        $('chx-stage-clock').textContent = formatClock(S.t) + (S.era === 'years' ? ` · ${monthName(S.t / YEAR)}` : '');
        if (id !== S.event) {
            S.event = id; $('chx-stage-phase').querySelector('b').textContent = e.title;
            $('chx-stage-phase').querySelector('span').innerHTML = `${esc(e.text)}${e.basis ? ` <i class="chx-basis">${esc(e.basis)}</i>` : ''}`;
            if (S.follow && !up) ground.lookAt(e.id, { instant: !S.playing });
        }
        S.shown = S.playing && ground.now ? ground.now : S.wit.at(S.t);      // (while it plays, the picture's own numbers: at most a tenth of a second old)
        if (small && up) hear();
        $('chx-stage-kv').innerHTML = (up ? `${rise.rows().map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}<dt class="chx-kv-head">Down there, on the ground</dt>` : '') + (S.wit.rows ?? rows)(S.shown).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
        for (const b of $('chx-stand-marks').children) b.dataset.past = Number(b.dataset.t) <= S.t ? '1' : '0';
        $('chx-stand-head')?.setAttribute('x1', S.wit.clock.slider(S.t) * 1000); $('chx-stand-head')?.setAttribute('x2', S.wit.clock.slider(S.t) * 1000);
        note();
    }

    // ── the clock ──
    const clock = {
        toTime: (s) => S.wit.clock.time(s), toSlider: (t) => S.wit.clock.slider(t), get startS() { return S.wit?.startS ?? -W.LEAD_S; }, get endS() { return S.wit.endS; }, get loopS() { return SECONDS_PER_EVENT * (S.wit.events.length + 0.6); }, get real() { return S.pace === 'real' && S.era === 'day'; },
    };
    let wroteAt = 0;
    function setTime(t, { playing = false } = {}) {
        const before = S.t; S.t = t; ground.setTime(t, { playing });
        const now = performance.now();
        // while it plays the words are looked over a few times a second; what the kernel says is not cheap enough for every frame
        if (!playing || now - wroteAt > 180) { wroteAt = now; if (!ground.now) ground.renderNow(); write(); hear(); }
        const b = S.wit.blast; if (playing && before < b.arrivalS && t >= b.arrivalS && t - before < 1200) boom();
    }
    const boom = () => sound.blast(S.wit.at(S.wit.blast.arrivalS + 1).sound.blast);
    function hear() { sound.set((S.shown ?? S.wit.at(S.t)).sound, S.wit.place.scene, { under: ground.state.under && !rise.up, upM: rise.hKm * 1000 }); }
    /** The events as buttons under the slider, in up to three rows by how wide their words are, the turning points placed first; one that fits in no row keeps its tick only. */
    function marks() {
        const el = $('chx-stand-marks'), wide = el.clientWidth || 900, xOf = (e) => S.wit.clock.slider(e.t) * wide;
        const at = markRows(S.wit.events.map((e) => ({ id: e.id, label: e.label, x: xOf(e) })), wide, ['sunout', 'sky', 'blast', 'fire', 'sea', 'impact', 'surge', 'cloud', 'r', 'hail', 'coldest', 'year', 'again', 'summer', 'light', 'sun', 'freeze', 'green', 'thaw', 'glimmer']);
        el.innerHTML = S.wit.events.map((e) => { const x = xOf(e), row = at.get(e.id), show = row >= 0; return `<button type="button" data-ev="${e.id}" data-t="${e.t + 0.01}" data-row="${show ? row : 0}"${show ? '' : ` data-bare="1" aria-label="${esc(e.label)}"`} style="left:${(x / wide * 100).toFixed(2)}%" title="${esc(e.title)}, ${esc(formatClock(e.t))}">${show ? esc(e.label) : ''}</button>`; }).join('');
    }
    /** Five thin curves on the slider's own axis, each on its own scale: light and glass on log scales. */
    function strip() {
        const id = ++S.strips, wit = S.wit, n = 180, v = [], el = $('chx-stand-strip'); el.innerHTML = '';
        const R = wit.curves ? wit.curves.map(([name, key, f]) => [name, { light: INK, temperature: ORANGE, frost: BLUE }[key], f]) : [['light', INK, (q) => Math.max(0, Math.min(1, (Math.log10(Math.max(q.lux, 1e-3)) + 3) / 8.7))], ['heat', ORANGE, (q) => Math.max(0, Math.log10(Math.max(q.heatWm2, 30) / 30) / 3.6)], ['shaking', AQUA, (q) => Math.max(0, Math.log10(Math.max(q.shakeMs, 1e-3) / 1e-3) / 3)], ['falling glass', BLUE, (q) => Math.max(0, Math.log10(Math.max(q.beadKgM2S, 1e-6) / 1e-6) / 5.5)], ['wind', '#aab3cb', (q) => Math.min(1, Math.sqrt(q.windMs / 300))]];
        const h = 13, gap = 4, H = R.length * (h + gap);
        const step = () => {
            if (id !== S.strips || !S.on) return;
            for (let k = 0; k < 14 && v.length <= n; k++) v.push(wit.sample(Math.min(wit.endS, wit.clock.time(v.length / n))));
            if (v.length <= n) { setTimeout(step, 8); return; }
            el.innerHTML = `<svg viewBox="0 0 1000 ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(R.map(([name]) => name).join(', '))} at this place along the timeline">${R.map(([, c, f], j) => { const y0 = j * (h + gap) + h; let d = `M0 ${y0}`; v.forEach((q, i) => { d += `L${(i / n * 1000).toFixed(1)} ${(y0 - f(q) * h).toFixed(1)}`; }); return `<path d="${d}L1000 ${y0}Z" fill="${c}" fill-opacity="${j ? 0.75 : 0.55}"/><line x1="0" x2="1000" y1="${y0}" y2="${y0}" stroke="${GRID}" vector-effect="non-scaling-stroke"/>`; }).join('')}<line id="chx-stand-head" x1="0" x2="0" y1="0" y2="${H}" stroke="${INK}" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>` + R.map(([name], j) => `<span style="top:${((j * (h + gap)) / H * 100).toFixed(1)}%">${name}</span>`).join('');
            S.stripReady = true; write();
        };
        S.stripReady = false; step();
    }
    function buttons() {
        $('chx-stand-place').innerHTML = W.PLACES.map((p) => `<button type="button" data-v="${p.key}" aria-pressed="${p.key === S.place}" title="${esc(p.name)}, ${round2(p.rKm)} km from the impact">${esc(p.short)}<span class="km"> · ${round2(p.rKm)} km</span></button>`).join('');
        $('chx-stand-hour').innerHTML = W.HOURS.map((h) => `<button type="button" data-v="${h.key}" aria-pressed="${h.key === S.hour}" title="${Math.floor(h.hour)}:${String(Math.round(h.hour % 1 * 60)).padStart(2, '0')} at the crater">${h.label}</button>`).join('');
    }
    /** Which span of time: the hour and the pace belong to the first day only. */
    function eraButtons() {
        const y = S.era === 'years'; for (const b of $('chx-stand-era').children) b.setAttribute('aria-pressed', String(b.dataset.v === S.era)); $('chx-stand-hour').hidden = $('chx-stand-pace').hidden = y; $('chx-watch').dataset.era = S.era;
    }
    function soundButton() { const b = $('chx-stand-sound'); b.setAttribute('aria-pressed', String(sound.state.on)); b.textContent = sound.state.on ? 'Sound on' : 'Sound off'; }
    function card(show) {
        const c = $('chx-stand-card'); c.hidden = !show; if (!show) return; const p = S.wit.place, h = W.localHour(p, S.wit.hour ?? 12), first = S.wit.events.find((e) => e.t > 1);
        c.querySelector('h3').textContent = `Stand at ${p.key === 'gulf' ? 'the Gulf shore' : p.key === 'deccan' ? 'the Deccan Traps' : 'Tanis'}`;
        if (S.era === 'years') { c.querySelector('h3').textContent += ', in the years after'; c.querySelector('p').textContent = `From the second day to the ${S.winter === 'dust' ? 'sixth' : 'twelfth'} year. It is always noon here${S.winter === 'soot' ? '; for two years you could not tell' : ''}. How dark and how cold each month is comes from a published climate model that was given one thing at a time: ${S.winter === 'soot' ? 'this is the soot' : `this is the ${S.winter}`}. The landscape${S.winter === 'soot' ? ', the lamp' : ''} and the plants are invented.`; return; }
        c.querySelector('p').textContent = `${round2(p.rKm)} km from the impact, ${W.sunAt(p, S.wit.hour).altDeg > 0 ? 'in daylight' : 'at night'}, about ${Math.floor(h)}:${String(Math.floor(h % 1 * 60)).padStart(2, '0')} local time. What reaches you, and when, is calculated. The landscape is invented. ${first ? `You will see or feel nothing for the first ${spell(first.t)}.` : ''}${ground.state.still ? ' Your device asks for less motion, so the view will not shake.' : ' The view shakes when the ground does.'}`;
    }
    /** Put the reader somewhere. Slow enough (a third of a second) that the button says so first. */
    function go(place = S.place, hour = S.hour, era = S.era, at = null) {
        S.place = place; S.hour = hour; S.era = era; S.wit = era === 'years' ? laterFor(place) : witnessFor(place, hour); S.event = null; S.t = at == null ? clock.startS : Math.max(clock.startS, Math.min(clock.endS, at)); S.shown = null; eraButtons();
        ground.enter(S.wit); ground.setTime(S.t); ground.lookAt(era === 'years' ? W.eventAt(S.wit, S.t).id : 'before', { instant: true }); ground.renderNow(); hooks.onMoment(S.t); rise.reset(); buttons(); marks(); strip(); check(); hooks.onPlace(S.wit.place);
        const u = new URL(location.href); u.searchParams.set('stand', place); if (era === 'years') { u.searchParams.set('then', 'years'); u.searchParams.delete('hour'); } else { u.searchParams.set('hour', hour); u.searchParams.delete('then'); } history.replaceState(null, '', u);
    }
    /** The independent check, in words, beside the numbers of the place it is about. */
    function check() {
        const T = W.TANIS_PAPER, w = witnessFor('tanis', S.place === 'tanis' ? S.hour : 'midday'), m = (s) => (s / 60).toFixed(1);
        $('chx-stand-check').textContent = `The paper that described Tanis (DePalma et al. 2019) worked out its own times for that place: the three kinds of seismic wave at ${T.pMin}, ${T.sMin} and ${T.rayleighMin} minutes after impact, and rock reaching the top of the air from ${T.debrisTopMin[0]} to ${T.debrisTopMin[1]} minutes. This page, made without them, gets ${m(w.w.pS)}, ${m(w.w.sS)} and ${m(w.w.arrivalS)} minutes, and ${m(w.pulse.startS)} to ${m(w.pulse.endS)}.`;
    }

    let markW = 0; new ResizeObserver(() => { const w = $('chx-stand-marks').clientWidth; if (S.on && w && w !== markW) { markW = w; marks(); write(); } }).observe($('chx-stand-marks'));
    // a hidden tab stops the clock, so it must stop the sound too
    document.addEventListener('visibilitychange', () => { if (S.on && !S.film) sound.play(S.playing && !document.hidden); });
    /** The same ground, climb and sound for the film (film-view.js), with none of the words, buttons and links round them. */
    const film = {
        show(wit) { S.film = S.on = true; S.playing = false; S.era = wit.era === 'years' ? 'years' : 'day'; S.wit = wit; S.t = null; rise.leave(); stage.setGuest(guest); ground.enter(wit); },
        /** `u`: how high (0 the ground); `look`: [degrees right of the crater, degrees up]. */
        set(t, { playing, look, u = 0 }) { S.t = t; S.playing = playing; ground.setTime(t, { playing: playing && u === 0 }); ground.look(...look); if (u > 0 || rise.up) { if (!ground.now) ground.renderNow(); rise.place(u); } },
        draw() { ground.renderNow(); }, repaint() { ground.repaint(); },
        hide() { if (!S.film) return; S.film = S.on = S.playing = false; rise.leave(); ground.leave(); stage.setGuest(null); },
        get now() { return ground.now; },
    };
    const api = {
        clock, setTime, ground, sound, witnessFor, laterFor, rise, film,
        /** The stage behind has been put at a new time: its Sun and the rock in flight follow. */
        moment() { if (S.on && S.wit) rise.moment(); },
        enter({ place = S.place, hour = S.hour, era = 'day', ask = true } = {}) { S.on = true; stage.setGuest(guest); go(place, hour, era); card(ask); soundButton(); canvas.tabIndex = 0; note(); },
        leave() { S.on = false; S.strips++; rise.leave(); ground.leave(); stage.setGuest(null); sound.play(false); sound.stop(); soundButton(); card(false); canvas.removeAttribute('tabindex'); const u = new URL(location.href); u.searchParams.delete('stand'); u.searchParams.delete('hour'); u.searchParams.delete('then'); delete $('chx-watch').dataset.era; history.replaceState(null, '', u); },
        play(on) { S.playing = on; if (on) rise.stop(); sound.play(on); if (on) { card(false); hear(); const late = S.t - S.wit.blast.arrivalS; if (S.era === 'day' && late >= 0 && late < 30) boom(); } else if (S.wit) { ground.setTime(S.t); write(); } },
        setFollow(on) { S.follow = on; if (on && S.wit) { ground.lookAt(null); ground.lookAt(W.eventAt(S.wit, S.t).id); } },
        /** The next thing that happens. */
        next() { const e = S.wit.events.find((x) => x.t > S.t + 1); return e ? e.t + 0.01 : S.wit.endS; },
        async setSound(on) { if (on) { const ok = await sound.start(); if (ok) { sound.play(S.playing); if (S.wit) hear(); } S.noAudio = !ok; } else sound.stop(); soundButton(); if (S.noAudio && on) $('chx-stand-sound').textContent = 'No sound here'; },
        setPace(p) { S.pace = p; note(); },
        choose({ place, hour, era }) { go(place ?? S.place, hour ?? S.hour, era ?? S.era); card(false); },
        /** Another winter, at the same place and the same moment: that is what makes the three worth comparing. */
        setWinter(key) { if (key === S.winter) return; S.winter = key; if (S.on && S.era === 'years' && !S.film) { const t = S.t, u = rise.u; go(S.place, S.hour, S.era, t); card(false); if (u > 0) rise.goTo(u, { instant: true }); } },      // (from the same height: that is the comparison)
        get state() { return { on: S.on, place: S.place, hour: S.hour, era: S.era, winter: S.winter, pace: S.pace, event: S.event, t: S.t, stripReady: !!S.stripReady, sound: sound.state, view: ground.state, rise: rise.state }; },
        get wit() { return S.wit; },
    };
    return api;
}

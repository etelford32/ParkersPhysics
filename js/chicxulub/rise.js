/**
 * chicxulub/rise.js — the controls of RISE TO ORBIT: from the reader's own eyes at a place (stand.js) to the whole planet and back, with the
 * clock held. It computes no physics: ascent.js says where the camera is and what is at each height, stage-ground.js and stage.js draw it.
 *
 * One number, `u`, is how high the reader is (0 the ground, 1 the top). Three hands move it: the button (a one-shot flight), the
 * scale beside the picture, and the wheel or a pinch. Any drag, wheel or key during a flight stops it where it is and leaves the height to
 * the reader: the page may start a flight, it may not hold the camera.
 */
import * as A from './ascent.js';
import * as W from './witness.js';
import { YEAR } from './after.js';
import { monthName } from './seasons.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RANK = ['whole', 'stand', 'burn', 'out', 'haze', 'sight', 'rock', 'left', 'hot', 'air', 'space', 'land'];
const share = (f) => (f < 0.005 ? 'less than 1 %' : `${Math.round(100 * f)} %`);

/** `now()`: { wit, t, event } of the view from the ground; `hold()`: stop the page's clock; `onChange()`: the words beside the picture need writing. */
export function createRise({ stage, ground, canvas, now, hold, onChange, onStart }) {
    const S = { u: 0, top: A.topKm(), at: null, flight: null, t0: 0, off: { yaw: 0, pitch: 0 }, turn: [...A.NO_TURN], goal: null, look: null, last: 0, moment: '', marks: [], mark: null, planet: null, pace: 0, still: matchMedia('(prefers-reduced-motion: reduce)').matches, warm: false, pose: null };
    const aspect = () => (canvas.clientWidth || 16) / (canvas.clientHeight || 9);
    const height = () => A.heightM(S.u, S.top), up = () => S.u > 0;
    const listen = () => ground.state;

    /** The planet under the same Sun, at the same moment. Called when the clock moves or the place changes; `fine` when the rock is about to be seen from above. */
    function moment(force = false, fine = up()) {
        const { wit, t } = now(); if (!wit) return; S.at = stage.placeOnGlobe(wit.place);
        const key = `${wit.place.key}|${wit.era ?? ''}|${wit.winter?.key ?? ''}|${wit.hour}|${t.toFixed(1)}|${S.at.dDeg.toFixed(3)}|${fine}`; if (key === S.moment && !force) return; S.moment = key;
        // in the years after: the Sun of that date, no rock in flight, and the haze that hides it (ascent.js hazeAt)
        const late = wit.era === 'years', a = late ? wit.at(t) : null, yr = t / YEAR; S.haze = late ? A.hazeAt(wit.winter, yr) : null;
        if (t > 0 && wit.cloud) wit.cloud.at(t);
        S.sun = A.sunInStage(wit.place, wit.hour, t, S.at, a?.sun);
        stage.setMoment({ haze: S.haze, years: a?.years ?? null, murkPerM: a?.beads.blockPerM ?? 0, sun: S.sun, at: S.at, kind: wit.place.scene, key: `${wit.place.key}|${S.at.dDeg.toFixed(3)}`, cloud: wit.cloud, fine });
        S.marks = null; S.planet = null; S.rescale = S.dirty = true;
    }
    const facts = () => (S.planet ??= A.fromOutside(now().t, { shadow: stage.climb?.shadowMap(), sun: S.sun, ...stage.climb?.shadowGrid }));
    const marks = () => (S.marks ??= now().wit.era === 'years' ? A.milestonesAfter(now().wit, { top: S.top, haze: S.haze, month: monthName(now().t / YEAR), ...((y) => ({ snow: y.snow, dead: y.bare * (1 - y.ferns) }))(now().wit.at(now().t).years) }) : A.milestones(now().wit, now().t, { at: S.at, top: S.top }));
    /** The words for the top: this one moment, from outside. */
    function fromOutside() {
        const { wit, t, event } = now(); if (wit.era === 'years') return afterOutside(wit, t); const f = facts(), place = wit.place.short === 'Gulf shore' ? 'on the Gulf shore' : `at ${wit.place.short === 'India' ? 'the Deccan' : wit.place.short}`;
        if (t < 0) return `The asteroid will strike in ${Math.max(1, Math.round(-t))} seconds. Down there ${place} there is no sign of it.`;
        const out = [];
        if (f.hot > 0.002) out.push(`Over ${share(f.hot)} of the planet the heat from the sky is stronger than full sunlight.`);
        if (f.dark > 0.01) out.push(`The rock in flight hides the Sun from ${share(f.dark)} of the side that has day.`);
        out.push(`Down there ${place}: ${/^(The|A|It|Now|Glass|Morning|Something|Nothing) /.test(event.title) ? event.title[0].toLowerCase() + event.title.slice(1) : event.title}.`);
        return out.join(' ');
    }

    /** … and in the years after: how much of the land is frozen that month, how much light is left under the haze. */
    function afterOutside(wit, t) {
        const yr = t / YEAR, w = wit.winter, five = (f) => Math.round(20 * f) * 5, ice = five(w.frozenLand(yr, { seasons: true })), was = five(w.frozenLand(yr - Math.ceil(yr), { seasons: true })), L = w.clearing(yr), out = [];
        out.push(ice > was ? `About ${ice} % of the land is frozen. In an ordinary ${monthName(yr)} it was about ${was} %.` : `About ${ice} % of the land is frozen, as in an ordinary ${monthName(yr)}.`);
        out.push(S.haze ? `${L < 0.001 ? 'Less than a thousandth' : `${L < 0.095 ? (100 * L).toFixed(1) : Math.round(100 * L)} %`} of the sunlight gets down there. The ${{ soot: 'soot', sulfur: 'haze', dust: 'dust' }[w.key]} is left out of this picture; with it, the planet is a plain pale ball.` : 'The sky is clear, and the Sun reaches the ground again.');
        return out.join(' ');
    }

    // ── one frame ──
    function pose() {
        const fovGroundDeg = ground.ownFovDeg; S.top = A.topKm({ aspect: aspect() });
        return (S.pose = A.climbPose(height(), { at: S.at, top: S.top, aspect: aspect(), fovGroundDeg, look: S.look, off: S.off, turn: S.turn }));
    }
    function apply() {
        if (!up()) { if (S.lifted) { if (S.left) { S.left = 0; stage.setClear(0); } S.lifted = false; ground.setRise(null); ground.look(S.look.yaw, S.look.pitch); S.off = { yaw: 0, pitch: 0 }; S.turn = [...A.NO_TURN]; } return; }
        if (!S.lifted) { S.lifted = true; S.look = { yaw: listen().yaw, pitch: listen().pitch }; }
        const p = pose(), s = A.shares(height()); S.dirty = true;
        // high up in the dark years the haze is taken away, or there would be nothing to see (display; the note over the picture says so)
        if (S.haze || S.left) { const q = S.haze ? Math.round(20 * A.hazeLeftOut(p.hKm)) / 20 : 0; if (q !== S.left) { S.left = q; stage.setClear(q); onChange(true); } }
        ground.setRise({ hM: height(), pose: p, ground: S.force ?? s.ground, drawPlanet: (meet) => stage.drawClimb(p, meet), onDrag: drag });
    }
    /** Called before each frame of the ground view. */
    function tick(ms) {
        // one long frame (something loading) may not throw the camera up; a machine that is slow all the time still gets there in about the same time
        const raw = S.last ? (ms - S.last) / 1000 : 0.016, dt = Math.min(raw, Math.max(0.1, S.pace)); S.last = ms; S.pace += 0.25 * (Math.min(0.6, raw) - S.pace);
        if (S.flight) {
            S.t0 += dt; S.u = S.flight.at(S.t0); settle(dt);
            if (S.flight.done(S.t0)) { S.u = S.flight.to; S.flight = null; onStart?.(false); }
        } else if (S.goal != null) {
            const d = S.goal - S.u; S.u += d * (1 - Math.exp(-dt / 0.13)); if (Math.abs(d) < 1e-4) { S.u = S.goal; S.goal = null; }
            if (S.u < 0.004 && (S.goal ?? 0) === 0) { S.u = 0; S.goal = null; }
        } else if (!S.lifted || !(S.dirty || S.rescale || A.shares(height()).ground > 0)) return;
        apply(); tell();
    }
    /** Has anything changed since the last frame? High up nothing moves by itself, and a planet need not be drawn sixty times a second. */
    function fresh() { const d = !up() || S.dirty || !!S.flight || S.goal != null || A.shares(height()).ground > 0; S.dirty = false; return d; }
    /** On a flight the reader's own turns ease away, so it always ends at its own view. */
    function settle(dt) { const k = Math.exp(-dt / 1.1); S.off.yaw *= k; S.off.pitch *= k; S.turn = A.qPart(S.turn, k); }
    /** The words and the scale follow the height; written only when they change. */
    function tell(force = false) {
        if (S.quiet) { S.rescale = false; return; }      // (in the film the words are the film's)
        if (S.rescale) { S.rescale = false; scale(); force = true; }
        const h = height(), el = $('chx-height-range'); if (el && document.activeElement !== el || S.flight) el.value = S.u;
        const m = up() ? A.milestoneAt(marks(), h) : null, words = up() ? A.heightWords(h) : 'on the ground';
        if (words !== S.words) { S.words = words; $('chx-height-now').textContent = words; el.setAttribute('aria-valuetext', words); }
        const id = m?.id ?? null; if (id !== S.mark || force) { S.mark = id; for (const b of $('chx-height-marks').children) b.dataset.past = up() && Number(b.dataset.h) <= h * 1.001 ? '1' : '0'; onChange(); }
        else if (performance.now() - (S.told ?? 0) > 250) { S.told = performance.now(); onChange(true); }
        button();
    }
    function button() {
        const b = $('chx-rise'), text = S.flight ? 'Stop here' : S.u >= 0.5 ? 'Come back down' : 'Rise to orbit'; if (b.textContent !== text) b.textContent = text;
        b.setAttribute('aria-pressed', String(!!S.flight)); $('chx-watch').dataset.up = up() ? '1' : '0';
    }
    /** The scale: a mark at each height that means something, those that would touch left out. */
    function scale() {
        const box = $('chx-height-marks'), H = box.clientHeight || 300; S.rescale = false;
        const rows = marks().map((m) => ({ ...m, y: (1 - A.uOf(m.hM, S.top)) * H })).sort((a, b) => RANK.indexOf(a.id) - RANK.indexOf(b.id)), kept = [];
        for (const r of rows) { r.show = kept.every((k) => Math.abs(k.y - r.y) >= 15); if (r.show) kept.push(r); }
        rows.sort((a, b) => a.hM - b.hM);
        box.innerHTML = rows.map((m) => `<button type="button" data-id="${m.id}" data-h="${m.hM}" style="top:${m.y.toFixed(1)}px"${m.show ? '' : ' data-bare="1"'} title="${esc(m.title)}, ${esc(A.heightWords(m.hM))}" aria-label="${esc(m.label)}, ${esc(A.heightWords(m.hM))}">${m.show ? esc(m.label) : ''}</button>`).join('');
    }

    // ── the hands ──
    function stop() { if (!S.flight) return; S.flight = null; onStart?.(false); tell(true); }
    /** Fly to a height (share of the scale). Compiles what it will need before it leaves, so the climb does not stutter at the hand-over. */
    function fly(to) {
        hold(); moment(false, to > 0 || up()); S.goal = null;
        if (!S.warm) { S.warm = true; warm(); }
        if (S.still) { S.u = to; apply(); scale(); tell(true); return; }
        if (S.u === 0) S.look = null;
        S.flight = A.flight(S.u, to); S.t0 = 0; onStart?.(true); scale(); tell(true);
    }
    function warm() { const u = S.u, l = S.lifted, k = S.look; S.look ??= { yaw: listen().yaw, pitch: listen().pitch }; S.lifted = true; for (const h of [240, 40000]) { S.u = A.uOf(h, S.top); apply(); ground.renderNow(); } S.u = u; S.lifted = l; S.look = k; ground.setRise(null); if (u > 0) apply(); }
    function goTo(u, { instant = false } = {}) { stop(); hold(); moment(false, u > 0 || up()); if (!S.warm) { S.warm = true; warm(); } if (instant || S.still) { S.u = u; S.goal = null; apply(); tell(true); } else S.goal = u; }
    function drag(dx, dy) {
        stop(); const p = S.pose ?? pose(), b = A.handShare(p.hKm);
        S.off.yaw -= dx * (1 - b); S.off.pitch = Math.max(-70, Math.min(100, S.off.pitch + dy * (1 - b)));
        S.turn = A.dragPlanet(S.turn, p, dx * b, dy * b); apply();
    }
    /** Zooming out goes up, zooming in comes down; on the ground, in is the lens (returns false). */
    function wheel(f) {
        if (!up() && f <= 1) return false; if (S.flight) stop();
        if (!up() && S.goal == null) { hold(); moment(false, true); if (!S.warm) { S.warm = true; warm(); } scale(); }
        const step = 3.2 * Math.log(f) / Math.log(S.top * 1000 / A.CLIMB.eyeM); S.goal = Math.max(0, Math.min(1, (S.goal ?? S.u) + step)); if (S.still) { S.u = S.goal; S.goal = null; apply(); tell(true); }
        return true;
    }
    const press = () => (S.flight ? stop() : fly(S.u >= 0.5 ? 0 : 1));

    /** What the caption says while the reader is off the ground: { title, text, basis }; null on the ground. */
    function caption() { if (!up()) return null; const m = A.milestoneAt(marks(), height()); return m.id === 'whole' ? { ...m, text: fromOutside() } : m; }
    /** Rows for the read-out: where the reader is. */
    function rows() {
        const h = height() / 1000, { t } = now(), f = facts(), out = [['Height', A.heightWords(h * 1000)], ['Horizon', `${W.round2(A.horizonKm(h))} km away`]];
        if (h > 0.5) out.push(['Air below you', h > 45 ? 'more than 99 %' : `${Math.round(100 * A.airBelow(h))} % of it`]);
        if (h > 60) out.push(['In sight', `${share(A.planetInSight(h))} of the planet`]);
        if (S.haze) out.push(['Sunlight up here', `${h >= S.haze.topKm ? 'all of it' : (() => { const q = A.hazeLight(S.haze, h); return q < 0.001 ? 'less than 0.1 %' : `${q < 0.095 ? (100 * q).toFixed(1) : Math.round(100 * q)} % of it`; })()}`]);
        if (S.haze) out.push(['The haze', `from ${W.round2(S.haze.baseKm)} to ${W.round2(S.haze.topKm)} km up${S.haze.key === 'soot' ? '' : ' (how fast it sank is assumed)'}`]);
        if (t > 0 && f.dark > 0.005) out.push(['Rock in flight', `hides the Sun from ${share(f.dark)} of the day side`]);
        if (t > 0 && f.hot > 0.002) out.push(['Burning sky', `over ${share(f.hot)} of the planet`]);
        return out;
    }
    $('chx-height-marks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { const to = A.uOf(Number(b.dataset.h), S.top); if (S.still) goTo(to); else fly(b.dataset.id === 'stand' ? 0 : to); } });
    $('chx-height-range').addEventListener('input', (e) => goTo(Number(e.target.value), { instant: false }));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.flight) stop(); });
    new ResizeObserver(() => { if (S.at) { S.top = A.topKm({ aspect: aspect() }); S.marks = null; scale(); if (up()) apply(); } }).observe(canvas);

    return {
        tick, fresh, press, wheel, caption, rows, moment, stop, fly, goTo, scale,
        /** Down at once (a new place, leaving). */
        reset() { S.quiet = false; S.flight = null; S.goal = null; S.u = 0; apply(); S.lifted = false; S.moment = ''; S.words = ''; S.mark = null; if (now().wit) { moment(true); scale(); } else { S.at = null; S.marks = null; stage.setMoment(null); } tell(true); },
        /** For the film: this high (share of the scale), looking the way the view from the ground does; no words, no scale. */
        place(u) { S.quiet = true; S.flight = null; S.goal = null; S.off = { yaw: 0, pitch: 0 }; S.turn = [...A.NO_TURN]; if (u > 0) moment(false, true); S.u = u; if (u > 0 && S.lifted) S.look = { yaw: listen().yaw, pitch: listen().pitch }; apply(); },
        leave() { if (S.left) { S.left = 0; stage.setClear(0); } S.quiet = false; S.flight = null; S.goal = null; S.u = 0; S.lifted = false; ground.setRise(null); stage.setMoment(null); S.moment = ''; $('chx-watch').dataset.up = '0'; },
        get leftOut() { return S.left > 0.5; }, get u() { return S.u; },
        get up() { return up(); }, get hKm() { return up() ? height() / 1000 : 0; },
        /** test hook: this much of the ground view, whatever the height (null = as it should be). */
        forceShare(x) { S.force = x; apply(); },
        get state() { return { u: S.u, heightM: height(), topKm: S.top, flying: !!S.flight, goal: S.goal, off: { ...S.off }, turn: [...S.turn], at: S.at, sun: S.sun, mark: S.mark, pose: S.pose, share: A.shares(height()).ground, marks: (S.marks ?? []).map(({ id, hM, title }) => ({ id, hM, title })) }; },
    };
}

/**
 * page.js — wires sagittarius.html. Every number comes from the PURE modules
 * (orbits, flow/model, variability, eht); this file computes no physics.
 */
import { STARS } from './stars-data.js';
import { ROWS as S301, skyError } from './s301.js';
import { makeStars, makeStar, skyAt, seenState, skySigmaMas, nextPericentre, yearOfMs, msOfYear, MAS_PER_AU, DIST_PC, KMS_PER_AU_YR } from './orbits.js';
import { FITS, DEFAULT_SPIN } from './fit-data.js';
import { CONSTRAINTS as K, verdict } from './constraints.js';
import { NU, INC, SPIN_PA, RING_BLUR_MUAS, makeRasters } from './model.js';
import { TG_S, RG_MUAS, raster, orbitMinutes } from './flow.js';
import * as C from './camera.js';
import { blur } from './observables.js';
import { mapRaster, brightAt } from './lens-map.js';
import { createFrameGovernor } from '../frame-governor.js';
import { GasField, FIELD, slowFlux, nirFlux, flareAt, FLARE_MJY, flaresBetween } from './variability.js';
import { createStage, telescopeBlur, HOLE_MAX } from './stage.js';
import { FEEDERS } from './emitters-data.js';
import * as L from './starlight.js';
import { around, readCubes, sampleGas, meanGas, exposure } from './wind-gas.js';
import { MARCH } from './march.js';
import { createTracer } from './tracer.js';
import { createOverlay, sizeText, auText } from './overlay.js';
import { createMagnifier } from './magnifier.js';
import { SCORES } from './eht-scores.js';
import { CONTROLS, rowsFor, visTable, turned, curve } from './eht.js';
import { amplitudeChart, lightCurves } from './charts.js';
import { liveClock, jdAt, setRate, setPaused, seekJd, isLive, jdToMs, msToJd } from '../neo-watch/sim-clock.js';
import { skyFrame, horizontalOf, horizonEvents, sunAltitudeDeg } from '../skyview/sky-engine.js';
import { loadUserLocation } from '../user-location.js';
import { showPicture } from './top-picture.js';

const $ = (id) => document.getElementById(id), q = new URLSearchParams(location.search), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const SGRA_RA = 266.41684, SGRA_DEC = -29.00781; // J2000
const VIEWS = { feeders: 2.3e7, stars: 1.5e6, near: 3.2e5, orbit: 2600, ring: 135 }, SPAN = [60, 3.4e7];
/** Faster than this the gas cannot be followed by eye, so its average is drawn. */
const GAS_MAX_RATE = 3600;
const S = { span: VIEWS.stars, q: C.HOME, circle: false, clock: liveClock(Date.now()), freq: 'mm', tel: false, spin: DEFAULT_SPIN, inc: INC, gas: true, guides: true, orbits: true, edge: false, grid: false, sky: true, wind: true, shells: true, lens: true, frozen: still, sel: 'S2', sigma: 0, fly: null, map: null, stage: '', gain: 1, blurGain: 1, peak: 1 };
const stars = makeStars(STARS), over = createOverlay(stars, [makeStar(S301[1])]), stage = createStage($('sg-gl'), $('sg-over'), { detail: q.get('detail') }), tracer = createTracer(), lens = createMagnifier($('sg-lens'), { detail: q.get('detail') });
let field = null, fieldKey = '', dirty = true;
const fit = () => FITS.find((f) => f.a === S.spin), opt = () => ({ a: S.spin, inc: S.inc, mix: fit().mix });
const nowMs = () => jdToMs(jdAt(S.clock, Date.now()));
const rate = () => (S.clock.paused ? 0 : S.clock.live ? 1 : S.clock.rate), gasFollows = () => S.gas && Math.abs(rate()) <= GAS_MAX_RATE && rate() >= 0;

// ── tracing ──────────────────────────────────────────────────────────
function retrace() {
    const o = opt(), wide = S.freq === 'mm3', nir = S.freq === 'nir', nu = nir ? NU.mm : NU[S.freq], key = `${S.spin}`; S.stage = ''; $('sg-trace').textContent = 'Tracing light round the hole…';
    if (fieldKey !== key) { field = new GasField(o); fieldKey = key; }
    const gas = { opt: o, m: fit().m, nu, rmax: wide ? 110 : MARCH.rmax }; S.expose = null; tracer.expose(gas.opt, gas.m, nu, wide).then((e) => { if (gas.m === fit().m && nu === (S.freq === 'nir' ? NU.mm : NU[S.freq])) { S.expose = e; dirty = true; } });
    tracer.build({ opt: wide ? { ...o, rmax: 110 } : o, m: gas.m, nu, smax: wide ? 13 : 4.2, fine: stage.soft ? { nIn: 26, nOut: 66, nPsi: 72, K: 9 } : {} }, (map, step) => {
        // exposure: a display choice, set once per picture from its own time average
        const im = mapRaster(map, 80, wide ? 130 : 40), top = [...im.I].sort((a, b) => b - a), peak = top[Math.floor(im.I.length * 0.006)] || 1, b = telescopeBlur(nir ? NU.mm : NU[S.freq]);
        S.blurGain = peak / Math.max(...blur(im, 2.3548 * Math.sqrt(b.maj * b.min)).I); stage.setMap(map, peak); stage.setGas({ ...gas, peak }); S.map = map; S.peak = peak; if (!stage.soft) stage.build3(); S.stage = step; dirty = true; $('sg-trace').textContent = step === 'fine' ? '' : 'Sharpening…';
    }).catch((e) => { $('sg-trace').textContent = `The hole could not be drawn (${e.message}).`; });
}

const P = new Map(); // fingers and buttons on the picture
// ── camera ───────────────────────────────────────────────────────────
const clampSpan = (x) => Math.min(SPAN[1], Math.max(SPAN[0], x)), smooth = (x) => x * x * x * (x * (6 * x - 15) + 10);
function setSpan(x, keep) { S.span = clampSpan(x); if (!keep) S.fly = null; dirty = true; }
/** One-shot: any drag, wheel or key ends it. q: where to look from (default Earth's direction). */
function flyTo(span, ms, q = C.HOME) { S.circle = false; paintCam(); if (still) { S.q = q; setSpan(span); return; } const ang = C.angleBetween(S.q, q); S.fly = { a: Math.log(S.span), b: Math.log(span), q0: S.q, q1: q, t0: performance.now(), ms: ms || 900 + 260 * Math.abs(Math.log(span / S.span)) + 1100 * ang }; }
/** Circling goes round the spin axis near the hole and round the screen's upright among the stars, once in 40 s. */
const CIRCLE_S = 40; let lastCam = 0;
function camera(t) {
    const dt = Math.min(0.1, (t - lastCam) / 1000); lastCam = t; const f = S.fly;
    if (f) { const x = Math.min(1, (t - f.t0) / f.ms), e = smooth(x); S.span = Math.exp(f.a + (f.b - f.a) * e); S.q = C.slerp(f.q0, f.q1, e); dirty = true; if (x >= 1) { S.q = f.q1; S.fly = null; if (f.then) f.then(); } }
    else if (S.circle && !P.size) { const w = dt * 2 * Math.PI / CIRCLE_S; S.q = S.span < 2e4 ? C.circle(S.q, w, S.inc, SPIN_PA) : C.unit(C.mul(C.about([0, 1, 0], w), S.q)); dirty = true; }
}
const zoomToSlider = (x) => 1000 * (Math.log(SPAN[1]) - Math.log(x)) / (Math.log(SPAN[1]) - Math.log(SPAN[0])), sliderToZoom = (v) => Math.exp(Math.log(SPAN[1]) - v / 1000 * (Math.log(SPAN[1]) - Math.log(SPAN[0])));
{
    const c = $('sg-over'); let armed = false, moved = 0, t0 = 0, pinch = 0;
    c.addEventListener('pointerdown', (e) => { armed = true; try { c.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } P.set(e.pointerId, [e.clientX, e.clientY]); if (P.size === 1) { moved = 0; t0 = e.timeStamp; } else { const [a, b] = [...P.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    c.addEventListener('pointermove', (e) => { const p = P.get(e.pointerId); if (!p) { const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; c.style.cursor = over.hit.some((h) => !lens.covers(h.x, h.y) && Math.hypot(h.x - x, h.y - y) < h.r + 7) ? 'pointer' : 'grab'; return; } const dx = e.clientX - p[0], dy = e.clientY - p[1]; moved += Math.hypot(dx, dy); P.set(e.pointerId, [e.clientX, e.clientY]);
        if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch > 0 && d > 0) setSpan(S.span * pinch / d); pinch = d; S.q = C.drag(S.q, dx / 2, dy / 2); leave(); } else if (moved > 4) { S.fly = null; S.q = C.drag(S.q, dx, dy); leave(); } });
    const up = (e) => { const had = P.delete(e.pointerId); if (!had || moved > 5 || e.timeStamp - t0 > 700 || e.type !== 'pointerup') return; const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = over.hit.filter((s) => !lens.covers(s.x, s.y)).map((s) => [Math.hypot(s.x - x, s.y - y) - s.r, s]).sort((a, b) => a[0] - b[0])[0]; if (h && h[0] < (e.pointerType === 'mouse' ? 9 : 22)) select(h[1].name); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    // the page scrolls past the picture until the picture has been pressed
    c.addEventListener('wheel', (e) => { if (!armed && !e.ctrlKey) return; e.preventDefault(); setSpan(S.span * Math.exp(Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 16 : 1))) * 0.0022)); }, { passive: false }); c.addEventListener('pointerleave', () => { if (!P.size) armed = false; });
    c.addEventListener('keydown', (e) => { const k = { '+': 0.8, '=': 0.8, '-': 1.25, _: 1.25 }[e.key], a = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key]; if (k) setSpan(S.span * k); else if (a) { S.fly = null; S.q = C.drag(S.q, ...a); leave(); } else if (e.key === 'Home') flyTo(S.span); else return; e.preventDefault(); });
}
$('sg-zoom').addEventListener('input', (e) => setSpan(sliderToZoom(+e.target.value)));
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => flyTo(VIEWS[b.dataset.view], 0, S.q)));
/** Where to stand: tilt from the spin axis. Two of them, and Earth. */
const LOOKS = { earth: null, angle: 112, side: 88 };
const lookQ = (k) => (LOOKS[k] == null ? C.HOME : C.lookFrom(LOOKS[k], 0, S.inc, SPIN_PA));
document.querySelectorAll('[data-look]').forEach((b) => b.addEventListener('click', () => { flyTo(S.span, 0, lookQ(b.dataset.look)); if (b.dataset.look !== 'earth') leave(); }));
$('sg-circle').addEventListener('click', () => { if (S.circle) { S.circle = false; paintCam(); return; } leave(); const go = () => { S.circle = true; paintCam(); }; if (S.span < 2e4 && C.offEarth(S.q) < 0.35) { flyTo(S.span, 0, lookQ('angle')); if (S.fly) S.fly.then = go; else go(); } else { S.fly = null; go(); } });
/** The view has left Earth's direction: telescopes only look from there, so the picture goes back to sharp. */
function leave() { dirty = true; $('sg-hint').hidden = true; if (S.tel) { S.tel = false; paintControls(); } }
function paintCam() { $('sg-circle').setAttribute('aria-pressed', S.circle); }

// ── time ─────────────────────────────────────────────────────────────
function clockTo(c) { S.clock = c; dirty = true; curveKey = ''; paintClock(); }
document.querySelectorAll('[data-rate]').forEach((b) => b.addEventListener('click', () => { const r = +b.dataset.rate, t = Date.now(); S.frozen = false; clockTo(setRate(setPaused(S.clock, false, t), r, t)); }));
$('sg-now').addEventListener('click', () => { S.frozen = false; clockTo(liveClock(Date.now())); }); $('sg-pause').addEventListener('click', () => { S.frozen = !S.clock.paused; clockTo(setPaused(S.clock, S.frozen, Date.now())); }); // stops the lens as well
$('sg-year').addEventListener('input', (e) => clockTo(setPaused(seekJd(S.clock, msToJd(msOfYear(+e.target.value)), Date.now()), true, Date.now())));
$('sg-flare').addEventListener('click', () => { const t = nowMs() / 1000, f = flaresBetween(t - 4 * 86400, t - 600).filter((x) => x.t1 - x.t0 > 1500).at(-1); if (!f) return; clockTo(setRate(seekJd(S.clock, msToJd((f.t0 + 60) * 1000), Date.now()), 600, Date.now())); setFreq('nir'); flyTo(VIEWS.ring, 0, S.q); });
function paintClock() { const r = rate(), live = isLive(S.clock); $('sg-now').setAttribute('aria-pressed', live); $('sg-pause').textContent = S.clock.paused ? 'Resume' : 'Pause'; document.querySelectorAll('[data-rate]').forEach((b) => b.setAttribute('aria-pressed', !live && !S.clock.paused && +b.dataset.rate === r)); }

// ── controls ─────────────────────────────────────────────────────────
const seg = (attr, get) => document.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', b.getAttribute(attr) === String(get())));
function setFreq(f) { if (S.freq === f) return; S.freq = f; retrace(); paintControls(); }
function paintControls() {
    seg('data-freq', () => S.freq); seg('data-tel', () => (S.tel ? 1 : 0)); seg('data-spin', () => S.spin); $('sg-inc-v').textContent = `${Math.round(S.inc)}°${Math.abs(S.inc - INC) < 0.6 ? ' (from the flares)' : ' (what if)'}`;
    $('sg-freq-note').textContent = { mm: 'The Event Horizon Telescope’s wavelength.', mm3: 'Longer waves: the gas is brighter further out and hides the shadow.', sub: 'Shorter waves: the gas is thinner and the ring stands out.', nir: `Only flares are drawn: the steady glow is below 1 mJy. A blob ${K.spotR.value} GM/c² out goes round in about ${Math.round(orbitMinutes(K.spotR.value, S.spin))} minutes.` }[S.freq]; dirty = true;
}
document.querySelectorAll('[data-freq]').forEach((b) => b.addEventListener('click', () => setFreq(b.dataset.freq))); document.querySelectorAll('[data-tel]').forEach((b) => b.addEventListener('click', () => { S.tel = b.dataset.tel === '1'; if (S.tel && !C.isHome(S.q)) flyTo(S.span); paintControls(); }));
document.querySelectorAll('[data-spin]').forEach((b) => b.addEventListener('click', () => { S.spin = +b.dataset.spin; retrace(); paintControls(); rescore(); }));
let incT = 0; $('sg-inc').addEventListener('input', (e) => { S.inc = +e.target.value; paintControls(); clearTimeout(incT); incT = setTimeout(() => { retrace(); rescore(); }, 350); }); $('sg-inc-reset').addEventListener('click', () => { S.inc = INC; $('sg-inc').value = INC; retrace(); rescore(); paintControls(); });
for (const [id, k] of [['sg-gas', 'gas'], ['sg-guides', 'guides'], ['sg-orbits', 'orbits'], ['sg-edge', 'edge'], ['sg-grid', 'grid'], ['sg-sky3', 'sky'], ['sg-wind', 'wind'], ['sg-shells', 'shells'], ['sg-lens-on', 'lens']]) $(id).addEventListener('change', (e) => { S[k] = e.target.checked; dirty = true; });

// ── score table ──────────────────────────────────────────────────────
const MARK = { in: ['✓', 'inside the measured range'], near: ['~', 'just outside it'], out: ['✕', 'outside it'], none: ['·', 'no range given'] };
const fmt = (x) => (!Number.isFinite(x) ? 'none' : Math.abs(x) < 1e-3 ? 'about 0' : Math.abs(x) >= 1e5 ? `${(x / 1e6).toPrecision(2)} million` : `${+x.toPrecision(3)}`);
function scoreTable(v) {
    $('sg-score').innerHTML = Object.entries(K).filter(([, c]) => c.role !== 'set' && c.name && c.src && !['m3'].includes(c.id)).map(([id, c]) => { const x = v[id], m = MARK[c.lo == null ? 'none' : verdict(c, x)], r = c.lo != null ? (c.lo === 0 ? `below ${fmt(c.hi)}` : `${fmt(c.lo)} to ${fmt(c.hi)}`) : `about ${fmt(c.value)}`; return `<tr data-row="${id}"><td>${c.name}</td><td class="num">${r}${c.unit ? ` ${c.unit}` : ''}</td><td class="num"><b>${fmt(x)}</b></td><td title="${m[1]}"><span class="sg-mark" data-v="${m[1]}">${m[0]}</span></td><td>${c.role === 'fit' ? 'fitted' : 'predicted'}</td><td><a href="https://arxiv.org/abs/${c.src.arxiv}" rel="noopener">${c.src.label.replace('Collaboration ', '')}</a></td></tr>`; }).join('');
}
let scoreN = 0; async function rescore() { const n = ++scoreN, f = fit(); $('sg-score-note').textContent = ''; if (Math.abs(S.inc - INC) < 0.01) { S.inc = INC; scoreTable(f.v); return; } $('sg-score-note').textContent = 'Working out what the telescopes would see from this side…'; const r = await tracer.predict(opt(), f.m); if (n !== scoreN) return; scoreTable(r.v); $('sg-score-note').textContent = `The same gas seen from ${Math.round(S.inc)}°. A what-if: nothing is refitted.`; }

// ── the gas the winds make, against what was measured ────────────────
const sci = (x, d = 1) => { if (!(x > 0)) return '0'; const [m, q] = x.toExponential(d).split('e'), e = +q; return e >= -2 && e < 6 ? (+x.toPrecision(d + 1)).toLocaleString('en-US') : `${m} × 10<sup>${`${e}`.replace('-', '−')}</sup>`; };
/** The clockwise disc of young stars: the direction it turns about (Gillessen et al. 2017, i 126°, Ω 104°). */
const DISC_AXIS = C.holeAxes(K.discTilt.value, K.discNode.value + 90)[2];
function gasTable() {
    const ix = GAS3.index, T = $('sg-gastable'); if (!ix) { T.innerHTML = ''; $('sg-gasnote').textContent = GAS3.failed ? 'The simulated gas did not load, so only the stars are drawn. Reload the page to try again.' : ''; return; }
    const now = ix.series.reduce((a, r) => (Math.abs(r[0] - 2026) < Math.abs(a[0] - 2026) ? r : a)), g = meanGas(ix, 1.5 * 0.0401228), ang = (a, b) => Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180 / Math.PI, rows = [[K.xIn, now[2] / 1e33], [K.xOut, now[3] / 1e33], [K.neOut, g.ne], [K.mdotSim, now[1] * 1e6]];
    T.innerHTML = rows.map(([c, x]) => { const m = MARK[c.lo == null ? 'none' : verdict(c, x)]; return `<tr><td>${c.name}</td><td class="num">${c.lo != null ? `${fmt(c.lo)} to ${fmt(c.hi)}` : `about ${fmt(c.value)}`} ${c.unit}</td><td class="num"><b>${fmt(x)}</b></td><td title="${m[1]}"><span class="sg-mark" data-v="${m[1]}">${m[0]}</span></td><td><a href="https://arxiv.org/abs/${c.src.arxiv}" rel="noopener">${c.src.label}</a></td></tr>`; }).join('');
    $('sg-gasnote').innerHTML = `Near the hole the simulated gas turns about an axis <b>${Math.round(ang(ix.axis, DISC_AXIS))}°</b> from that of the disc of young stars, and <b>${Math.round(ang(ix.axis, C.holeAxes(INC, SPIN_PA)[2]))}°</b> from the one the infrared flares circle. That direction was not put in: it follows from how the wind-blowing stars move. Only about ${(100 * now[1] / FEEDERS.reduce((a, f) => a + f.mdot, 0)).toFixed(1)} % of the winds gets within ${Math.round(ix.rIn * 206264.806)} AU, and the rest blows away.`;
}
function lightTable() {
    const how = { measured: '', scaled: '<i>scaled</i>', assumed: '<i>assumed</i>', theory: '<i>theory</i>', expected: '<i>expected</i>' }, wd = (w) => (w ? `${sci(w.mdot)} ${how[w.how]}` : 'not worked out'), rows = small.map((o) => ({ n: o.s.name, o })).sort((a, b) => b.o.e.L - a.o.e.L);
    $('sg-light').innerHTML = `<tr class="sg-hole"><td><b>Sgr A*</b>, its gas</td><td class="num">billions</td><td class="num">about ${Math.round(L.HOLE_SUNS)}</td><td class="num">1, more in flares</td><td class="num">2,400,000,000</td><td class="num">takes in about ${sci((K.mdotHole.lo + K.mdotHole.hi) / 2, 0)}</td></tr>${rows.map(({ n, o: { e, rgb } }) => `<tr><td><span class="sg-dot" style="background:rgb(${rgb.map((c) => Math.round(255 * c ** 0.45)).join()})"></span><b>${n}</b>${e.late ? ', old giant' : ''}</td><td class="num">${(+e.T.toPrecision(2)).toLocaleString('en-US')} ${how[e.how]}</td><td class="num">${sci(e.L, 1)}</td><td class="num">${sci(e.infrared, 1)}</td><td class="num">${sci(e.radio * 1e6, 1)}</td><td class="num">${wd(e.wind)}</td></tr>`).join('')}`;
}

// ── light curves ─────────────────────────────────────────────────────
const STEP = 600, ratio = new Map(); let curveKey = '', busy = false;
async function curves() {
    const t1 = nowMs() / 1000, k1 = Math.floor(t1 / STEP), key = `${S.spin}|${k1}`; if (key === curveKey || busy || Math.abs(rate()) > GAS_MAX_RATE) return; busy = true; const id = `${S.spin}|`, need = []; for (let k = k1 - 72; k <= k1 + 1; k++) if (!ratio.has(id + k)) need.push(k);
    try { if (need.length) { const o = { a: S.spin, inc: INC, mix: fit().mix }, r = await tracer.curve(o, fit().m, need.map((k) => k * STEP)); need.forEach((k, i) => ratio.set(id + k, r.ratio[i])); if (ratio.size > 4000) ratio.clear(); } } finally { busy = false; }
    curveKey = key; const radio = [], nir = [], t0 = t1 - 12 * 3600; for (let k = k1 - 72; k <= k1 + 1; k++) if (ratio.has(id + k) && k * STEP >= t0) radio.push([Math.min(k * STEP, t1) * 1000, radioAt(Math.min(k * STEP, t1))]); for (let t = t0; t <= t1; t += 180) nir.push([t * 1000, nirFlux(t)]);
    lightCurves($('sg-curves'), { t0: t0 * 1000, t1: t1 * 1000, radio, nir, flare: FLARE_MJY });
}
function radioAt(t) { const k = Math.floor(t / STEP), f = t / STEP - k, a = ratio.get(`${S.spin}|${k}`), b = ratio.get(`${S.spin}|${k + 1}`); return a == null ? slowFlux(t) : slowFlux(t) * (b == null ? a : a * (1 - f) + b * f); }

// ── read-outs ────────────────────────────────────────────────────────
const date = (ms, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(ms), monthYear = (yr) => date(msOfYear(yr), { month: 'long', year: 'numeric' });
function select(name) { S.sel = name; dirty = true; starCard(); document.querySelectorAll('#sg-stars tr').forEach((r) => r.setAttribute('aria-selected', r.dataset.star === name)); }
function starCard() { const s = stars.find((x) => x.name === S.sel), t = yearOfMs(nowMs()), p = skyAt(s, t), n = nextPericentre(s, t); $('sg-star').innerHTML = `<b>${s.name}</b> is ${auText(p.r)} from the hole, moving at ${Math.round(p.speed).toLocaleString('en-US')} km/s. Next closest approach: ${monthYear(n.t)}, at ${auText(n.r)}. ${starLight(s, t)}${s.row.alt ? ' It passes closer than any other star known here. Its spectrum has not been taken, so its type is what a star this faint should be, and it may be on either of two mirror-image orbits: turn the view to see both. <a href="#s301">What the hole’s spin would do to it</a>' : ''}`; }
function starLight(s, year) { const o = small.find((x) => x.s === s), e = o.e, h = holdOff(o, year); return `It shines as brightly as ${(+e.L.toPrecision(2)).toLocaleString('en-US')} Suns${e.how === 'measured' ? '' : ` (${e.how})`}, ${e.L > 1.5 * L.HOLE_SUNS ? `${(+(e.L / L.HOLE_SUNS).toPrecision(2)).toLocaleString('en-US')} times the light of the hole’s own gas` : e.L > 0.67 * L.HOLE_SUNS ? 'about as much as the hole’s own gas' : 'less than the hole’s own gas'}.${h ? ` Its wind should hold the hot gas off about ${auText(h.au)} in front of it just now.` : ''}`; }
function starTable() {
    const t = yearOfMs(nowMs()); $('sg-stars').innerHTML = stars.map((s) => ({ s, p: skyAt(s, t), n: nextPericentre(s, t), e: s.row.alt ? skyError(s.row, t) : skySigmaMas(s, t, 80) })).sort((a, b) => a.p.r - b.p.r).map(({ s, p, n, e }) => `<tr data-star="${s.name}" aria-selected="${s.name === S.sel}" tabindex="0"><td><b>${s.name}</b></td><td class="num">${Math.round(p.r).toLocaleString('en-US')}</td><td class="num">${Math.hypot(p.dRA, p.dDec).toFixed(0)} ± ${e < 1 ? '1' : e.toFixed(0)}</td><td class="num">${Math.round(p.speed).toLocaleString('en-US')}</td><td class="num">${n.t.toFixed(1)}${n.sigma >= 0.05 ? ` ± ${n.sigma < 10 ? n.sigma.toFixed(1) : n.sigma.toFixed(0)}` : ''}</td><td class="num">${Math.round(n.r).toLocaleString('en-US')}</td></tr>`).join('');
    document.querySelectorAll('#sg-stars tr').forEach((r) => { const go = () => { select(r.dataset.star); if (S.span < 5e4) flyTo(VIEWS.near); showPicture('stars', { up: true }); }; r.addEventListener('click', go); r.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }); });
    const soon = stars.filter((s) => s.rPeri < 1500).map((s) => ({ s, n: nextPericentre(s, t) })).sort((a, b) => a.n.t - b.n.t)[0]; $('sg-t-next').textContent = soon.s.name; $('sg-t-next-s').textContent = `next star to swing close: ${monthYear(soon.n.t)}${soon.n.sigma > 0.04 ? `, give or take ${Math.max(1, Math.round(soon.n.sigma * 12))} months` : ''}, at ${auText(soon.n.r)}`;
}
let skyKey = ''; function skyPanel(ms) {
    const jd = msToJd(ms), key = Math.floor(ms / 60000); if (key === skyKey) return; skyKey = key; const alt = (la, lo, j = jd) => horizontalOf(skyFrame(j, la, lo), SGRA_RA, SGRA_DEC), site = loadUserLocation(), hm = (j) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(jdToMs(j));
    if (site && Number.isFinite(+site.lat)) { const la = +site.lat, lo = +site.lon, h = alt(la, lo), e = horizonEvents((j) => alt(la, lo, j).altDeg, jd), dark = sunAltitudeDeg(jd, la, lo) < -12, dir = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(h.azDeg / 45) % 8];
        $('sg-sky').innerHTML = `<p class="sg-body">From <b>${String(site.city || 'your place').replace(/[<>&]/g, '')}</b> it is ${h.altDeg > 0 ? `<b>${Math.round(h.altDeg)}° up in the ${dir}</b>${dark ? '' : ', in daylight or twilight'}` : `<b>below the horizon</b>`}. ${e.neverRises ? 'It never rises this far north.' : e.circumpolar ? 'It never sets.' : `It ${h.altDeg > 0 ? `sets at ${e.set ? hm(e.set) : '…'}` : `rises at ${e.rise ? hm(e.rise) : '…'}`} and climbs to ${Math.round(e.transit.altDeg)}° (your device’s clock).`} You cannot see it by eye: dust hides it, but the spot is just west of the Teapot’s spout in Sagittarius.</p>`; }
    else $('sg-sky').innerHTML = '<p class="sg-body">Set your place on <a href="skyview.html">SkyView</a> or <a href="earth.html">EarthView</a> and this will say where to look.</p>';
    if (EHT) { const N = { AA: 'ALMA, Chile', AZ: 'SMT, Arizona', LM: 'LMT, Mexico', PV: 'IRAM 30 m, Spain', SM: 'SMA and JCMT, Hawaiʻi', SP: 'South Pole' }; $('sg-sites').innerHTML = Object.entries(N).map(([k, n]) => { const h = alt(...EHT.sites[k]).altDeg; return `<li data-up="${h > 15}"><i></i>${n}<span class="num">${h > 0 ? `${Math.round(h)}° up` : 'below horizon'}</span></li>`; }).join(''); }
}
function readouts(ms, t) {
    const live = isLive(S.clock), r = rate(), f = flareAt(t, S.spin); $('sg-date').textContent = Math.abs(r) > 1e5 ? date(ms, { month: 'short', year: 'numeric' }) : `${date(ms, { day: 'numeric', month: 'short', year: 'numeric' })}, ${date(ms, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} UT`;
    $('sg-state').textContent = live ? 'Now' : S.clock.paused ? 'Paused' : r < 0 ? 'Running backwards' : 'Sped up'; $('sg-year').value = yearOfMs(ms); $('sg-year-v').textContent = Math.floor(yearOfMs(ms));
    const close = S.span < 1.2e4; $('sg-trace').hidden = S.span > HOLE_MAX; $('sg-chip').innerHTML = close ? (S.freq === 'nir' ? (f ? '<b>Simulated flare</b>, not an observation' : 'No simulated flare at this moment') : gasFollows() ? (C.isHome(S.q) ? '<b>Simulated gas</b>, not an observation' : '<b>Simulated gas</b>, seen from a side no telescope can see') : '<b>The gas on average</b>: at this speed, or with movement off, it cannot be followed') : `<b>${live ? 'Where the stars are now' : 'Where the stars are on this date'}</b>, from published orbits${C.isHome(S.q) ? '' : ', seen from the side'}. ${stage.gasShown ? '<b>Simulated gas</b>, drawn as X-rays' : S.wind && !GAS3.failed ? 'Loading the gas…' : 'No gas drawn'}`;
    $('sg-t-radio').textContent = `${radioAt(t).toFixed(2)} Jy`; $('sg-t-nir').textContent = `${nirFlux(t) < 10 ? nirFlux(t).toFixed(1) : nirFlux(t).toFixed(0)} mJy`; $('sg-t-nir-s').textContent = f ? `infrared, simulated: a flare, ${Math.round(f.age / 60)} minutes old` : 'infrared, simulated: quiet';
    $('sg-zoom').value = zoomToSlider(S.span); $('sg-span').textContent = `${sizeText(S.span)} top to bottom (${auText(S.span / MAS_PER_AU / 1000)})`; { document.querySelectorAll('[data-look]').forEach((b) => { const q = lookQ(b.dataset.look); b.setAttribute('aria-pressed', !S.fly && !S.circle && C.angleBetween(S.q, q) < 0.01); }); } document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', !S.fly && Math.abs(Math.log(S.span / VIEWS[b.dataset.view])) < 0.12));
}

// ── the EHT's own data ───────────────────────────────────────────────
let EHT = null; async function ehtPanel() {
    try { const r = await fetch('data/sgra/eht-2017.json'); if (!r.ok) throw new Error(r.status); EHT = await r.json(); } catch { $('sg-eht').innerHTML = '<p class="sg-body">The telescope data did not load. Reload the page to try again.</p>'; return; }
    skyKey = ''; const rows = rowsFor(EHT, 97), sc = SCORES.days[97], us = Array.from({ length: 60 }, (_, k) => 0.12 + k * 0.149); const paint = () => { const m = sc.models.find((x) => x.a === S.spin), f = fit(), T = visTable(raster(makeRasters({ a: f.a, inc: INC, mix: f.mix }, { N: 48 }).near, f.m, NU.mm)); amplitudeChart($('sg-eht'), { rows: rows.amp, model: curve(turned(T, 0), m.here.flux, us), ring: curve(CONTROLS.ring.make(sc.controls.ring.p), sc.controls.ring.flux, us) }); }; paint(); let W = $('sg-eht').clientWidth; addEventListener('resize', () => { if ($('sg-eht').clientWidth !== W) { W = $('sg-eht').clientWidth; paint(); curveKey = ''; } }); document.querySelectorAll('[data-spin]').forEach((b) => b.addEventListener('click', paint));
    const d = [96, 97].map((k) => SCORES.days[k]), x = (v) => `×${(10 ** v).toFixed(2)}`, deg = (v) => `${Math.round(v)}°`; $('sg-ehtscore').innerHTML = [...Object.keys(CONTROLS).map((k) => [CONTROLS[k].name, d.map((q) => q.controls[k].rms), d.map((q) => q.controls[k].clo)]), ...FITS.map((f, i) => [`This model, spin ${f.a}`, d.map((q) => q.models[i].here.rms), d.map((q) => q.models[i].here.clo)])].map(([n, a, c]) => `<tr><td>${n}</td>${a.map((v) => `<td class="num">${x(v)}</td>`).join('')}${c.map((v) => `<td class="num">${deg(v)}</td>`).join('')}</tr>`).join('');
}

/** Where labels may not go: the note top left, the compass bottom right, the scale bar. */
function chrome() { const c = $('sg-chip'), [W, H] = stage.size; return [[0, 0, c.offsetLeft + c.offsetWidth, c.offsetTop + c.offsetHeight], [W - 84, H - 78, 84, 78], [0, H - 52, W * 0.3, 52], ...lens.keepOut()]; }

// ── stars, their light and their winds, with the hole ─────────────────
const PC = 4.84813681109536e-12 * DIST_PC, KMS_PC_KYR = 1.0227121650537077e-3, soft01 = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
/** Every star with what it gives off. The strength of its dot is compressed: 1 is about a 3 mJy star. */
const dotFor = (mJy) => Math.min(4.5, 1.15 * (mJy / 3) ** 0.4);
const small = stars.map((s) => { const e = L.emission(s.row, STARS); return { s, e, rgb: L.tint(e.T), a: dotFor(e.infrared) }; });
const big = makeStars(FEEDERS.filter((r) => !r.orbit && !Object.values(L.TWIN).includes(r.id))).map((s) => ({ s, rgb: L.tint(L.TEMPS.hi), a: dotFor(L.infrared(s.row.mK)) }));
/** The gas files: fetched when first wanted, kept for the visit. */
const GAS3 = { index: null, cubes: new Map(), asked: new Set(), failed: false, get: (l, y) => GAS3.cubes.get(`${l}|${y}`) || null };
async function inflate(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status}`); const b = new Uint8Array(await r.arrayBuffer()); return b[0] === 0x1f && b[1] === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b.buffer; }
function wantGas(kind, y) { const k = `${kind}-${y}`; if (GAS3.asked.has(k)) return; GAS3.asked.add(k); const ix = GAS3.index, ls = kind === 'in' ? ix.inner : ix.outer; inflate(`data/sgra/winds/${k}.bin.gz`).then((b) => { readCubes(b, ix.n, ls.length).forEach((c, i) => GAS3.cubes.set(`${ls[i]}|${y}`, c)); dirty = true; }).catch(() => { GAS3.failed = true; setTimeout(() => GAS3.asked.delete(k), 15000); }); }
fetch('data/sgra/winds/index.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((j) => { GAS3.index = j; dirty = true; gasTable(); }).catch(() => { GAS3.failed = true; gasTable(); });
/** How the hot gas moves round the hole at p (pc), km/s, from the simulation's own turning rate. */
function gasSpeed(p) { const i = GAS3.index, r = Math.hypot(...p), w = i.turn * Math.sqrt(i.gm) / r ** 1.5 / KMS_PC_KYR, a = i.axis; return [(a[1] * p[2] - a[2] * p[1]) * w, (a[2] * p[0] - a[0] * p[2]) * w, (a[0] * p[1] - a[1] * p[0]) * w]; }
/** Where a small star's wind holds the gas off now: distance in AU, and which way it leans (scene axes). */
function holdOff(o, year) { const w = o.e.wind, ix = GAS3.index; if (!w || w.how === 'measured' || !ix) return null; const st = seenState(o.s, year), p = [-st[1], st[0], -st[2]].map((x) => x / 206264.806), g = sampleGas(ix, GAS3.get, p, year) || meanGas(ix, Math.hypot(...p)), u = gasSpeed(p), d = [-st[4] * KMS_PER_AU_YR - u[0], st[3] * KMS_PER_AU_YR - u[1], -st[5] * KMS_PER_AU_YR - u[2]], v = Math.hypot(...d); return { au: L.standOff(w, g.ne, g.T, v), dir: d.map((x) => x / v), speed: v, gas: g, p }; }
function cosmos(ms, t, near) {
    const wide = soft01(2500, 9000, S.span); if (!(wide > 0) || !stage.gl) return null; const year = yearOfMs(ms), [W, H] = stage.size, half = [S.span / 2 * W / H * PC, S.span / 2 * PC], inv = C.inverse(S.q), axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => C.turn(inv, e)), ix = GAS3.index;
    const dots = [], put = (e, n, a, rgb, k, up = 1) => { const p = C.project(e, n, a, S.q, near); if (!p) return null; const x = p[0] * PC / half[0], y = p[1] * PC / half[1]; if (Math.abs(x) < 1.3 && Math.abs(y) < 1.3) dots.push({ x, y, rgb, a: Math.min(6, k * Math.sqrt(Math.min(4, p[3])) * up) }); return p; };
    for (const o of small) { const q = skyAt(o.s, year); o.now = q; put(q.dRA * 1000, q.dDec * 1000, q.away * MAS_PER_AU * 1000, o.rgb, o.a, L.boost(o.e.T, q.rv) ** 0.4); }
    const named = []; if (S.span > 3e5) for (const o of big) { const q = o.s.stateAt(year), p = put(q[1] * MAS_PER_AU * 1000, q[0] * MAS_PER_AU * 1000, q[2] * MAS_PER_AU * 1000, o.rgb, o.a); if (p) named.push({ name: o.s.name, p, mK: o.s.row.mK }); }
    // the hole as a point: as bright, on the stars' own scale, as its infrared light is now
    const pt = soft01(6000, HOLE_MAX, S.span); if (pt > 0) dots.push({ x: 0, y: 0, rgb: [1, 0.62, 0.3], a: pt * dotFor(nirFlux(t)) });
    const shells = []; if (S.shells && ix && S.span < 4e6) for (const o of small) { const h = holdOff(o, year); if (!h) continue; const px = h.au * MAS_PER_AU * 1000 / S.span * H; if (px < 1.5) continue; const m = (v) => axes.map((a) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2]), k = 0.055 * Math.min(1, (px - 1.5) / 3) * (1 - soft01(45, 95, px)); if (!(k > 0)) continue; shells.push({ pos: m(h.p), dir: m(h.dir), r0: h.au / 206264.806, rgb: o.rgb.map((c) => (0.35 + 0.65 * c) * k) }); }
    const on = S.wind && ix, wIn = on && around(ix.years, year), wOut = on && around(ix.outYears, year); if (on) { for (const [k, w, l] of [['in', wIn, ix.years], ['out', wOut, ix.outYears]]) { wantGas(k, w.a); wantGas(k, w.b); const n = l[l.indexOf(rate() < 0 ? w.a : w.b) + (rate() < 0 ? -1 : 1)]; if (n && Math.abs(rate()) > 1e6) wantGas(k, n); } }
    const ex = ix ? exposure(ix, half[1]) : { bright: 1, curve: 1 };
    return { half, u: near / PC, axes, year, gas: on ? GAS3 : null, wIn, wOut, gasW: S.wind ? soft01(2500, 6e4, S.span) ** 0.6 : 0, local: S.local ?? 1.3 - 0.75 * soft01(2e6, 1.2e7, S.span), topW: wide, best: S.gasBest, fine: GSHARP[gon], ...ex, dots, shells, feeders: named.sort((a, b) => a.mK - b.mK) };
}

// ── loop ─────────────────────────────────────────────────────────────
const shown = () => $('sg-stage').clientWidth > 0; // the other picture may have the top of the page
let seen = shown(), last = 0, slow = 0, frameN = 0; new IntersectionObserver((l) => { const on = l.at(-1).isIntersecting; if (on && !seen && S.fly) S.fly.t0 = performance.now(); seen = on; dirty = true; }).observe($('sg-stage')); // a flight waits until it can be watched
new ResizeObserver(() => { if (shown()) { stage.resize(); dirty = true; } }).observe($('sg-stage'));
/** The lens looks from where the stars are looked at. */
const lensView = () => ({ axes: C.cameraIn(S.q, S.inc, SPIN_PA), u: C.nearness(S.q, S.span) * RG_MUAS, spin: S.spin, rate: Math.abs(rate()), frozen: S.frozen });
function drawView(ms, t) {
    const cos = S.tel && C.isHome(S.q) && S.span <= HOLE_MAX ? null : cosmos(ms, t, C.nearness(S.q, S.span)), nir = S.freq === 'nir', fl = nir ? flareAt(t, S.spin) : null, want = gasFollows() ? FIELD.sigma : 0; S.sigma += (want - S.sigma) * 0.2; if (Math.abs(want - S.sigma) < 0.004) S.sigma = want; else dirty = true;
    if (S.span < HOLE_MAX && field && (field.step == null || gasFollows())) { field.at(t / TG_S); stage.setField(field); }
    const home = C.isHome(S.q), free = S.span <= HOLE_MAX && (!home || S.inc < 120), near = C.nearness(S.q, S.span), part = near ? near / (Math.tan(C.LENS_DEG / 360 * Math.PI) / (S.span / 2)) : 0, tilt = C.tiltOf(S.q, S.inc, SPIN_PA);
    // exposure follows the tilt (a display choice): from the side the approaching gas is far brighter
    const eye = free && S.expose ? brightAt(S.expose, S.inc) / brightAt(S.expose, tilt) * (1 - 0.1 * part) : 1, b = S.tel && home ? telescopeBlur(nir ? NU.mm : NU[S.freq]) : null;
    const v = { cosmos: cos, span: S.span, pa: SPIN_PA, sigma: S.sigma, gain: nir ? 0 : eye * (gasFollows() ? slowFlux(t) / K.drw.value[0] : 1), blur: b, blurGain: S.blurGain, spot: fl ? { r: fl.r, phase: fl.phase, rate: fl.omega, w: 0.9 * fl.mJy / FLARE_MJY } : null, best: S.best, cam: free ? { axes: C.cameraIn(S.q, S.inc, SPIN_PA), u: near * RG_MUAS, sky: S.sky ? part * (1 - soft01(2500, 9000, S.span)) : 0, stars: starSky(ms), grid: S.grid === true ? 0.8 : S.grid || 0, rim: S.edge || nir } : null };
    stage.render(v); if (free && !stage.free && stage.gl) { dirty = true; $('sg-trace').textContent = 'Getting the 3D view ready…'; } else if ($('sg-trace').textContent.startsWith('Getting')) $('sg-trace').textContent = '';
    { const c = $('sg-chip'); lens.mark(stage.ctx, ...stage.size, S.span, S.lens && !!stage.gl, [c.offsetLeft + c.offsetWidth, c.offsetTop + c.offsetHeight]); }
    over.draw(stage.ctx, ...stage.size, { ...v, lit: !!cos, feeders: cos?.feeders, names: S.guides, q: S.q, u: near, sel: S.sel, guides: S.guides, orbits: S.orbits, orbitsW: S.orbitsW, edge: (S.edge || nir) && !free, axis: S.grid === true && free ? C.holeAxes(S.inc, SPIN_PA)[2] : null, map: stage.map, bottom: 22, keepOut: chrome() }, yearOfMs(ms)); return v;
}
/** The S-stars as they stand in the hole's sky: direction in its own frame, and brightness. */
let skyOf = ['', null]; function starSky(ms) {
    const key = `${Math.round(ms / 864e5)}|${S.inc}`; if (skyOf[0] === key) return skyOf[1]; const t = yearOfMs(ms), H = C.holeAxes(S.inc, SPIN_PA), out = new Float32Array(stars.length * 4);
    stars.forEach((s, i) => { const p = skyAt(s, t), v = [-p.dRA, p.dDec, -p.away * MAS_PER_AU], n = Math.hypot(...v); for (let k = 0; k < 3; k++) out[4 * i + k] = (v[0] * H[k][0] + v[1] * H[k][1] + v[2] * H[k][2]) / n; out[4 * i + 3] = 10 ** (-0.4 * (s.row.mK - 15.5)) * (s.row.sp === 'l' ? -1 : 1); }); skyOf = [key, out]; return out;
}
// sharpness of the 3D view follows what the computer can draw in time (never on a software renderer)
const SHARP = [0.3, 0.42, 0.6, 0.8, 1], pace = createFrameGovernor(SHARP.slice(1).map((x, k) => ({ id: `${x}`, on: k < 2, maxFails: 2 }))); let on = 2, prev = 0;
// and so does that of the gas among the stars
const GSHARP = [0.22, 0.32, 0.45, 0.6], gpace = createFrameGovernor(GSHARP.slice(1).map((x, k) => ({ id: `gas ${x}`, on: k < 1, maxFails: 2 }))); let gon = 1;
let turnN = 0, drawnN = 0; function keepPace(now) { const dt = now - prev, next = turnN === drawnN + 1; prev = now; drawnN = turnN; if (!next || stage.soft) return; // only frames drawn back to back say how fast it is
    if (S.span > HOLE_MAX) { const s = stage.gasShown && gpace.tick(dt, now); if (s) { gon += s.dir === 'up' ? 1 : -1; dirty = true; } return; } if (!stage.free) return;
    const s = pace.tick(dt, now); if (s) { on += s.dir === 'up' ? 1 : -1; stage.fine = SHARP[on]; dirty = true; } }
function loop(now) {
    requestAnimationFrame(loop); turnN++; if (S.hold || !seen || document.hidden || now < slow) return; camera(now); const ms = nowMs(), t = ms / 1000, r = Math.abs(rate()), close = S.span < HOLE_MAX;
    // redraw when something moved: at normal speed the gas needs only a few frames a second
    lens.tick(now, lensView()); const every = close && gasFollows() ? (r > 30 ? 0 : 120) : r > 1e5 ? 0 : 500; if (!dirty && now - last < every) return; last = now; dirty = false; const t0 = performance.now(); S.view = drawView(ms, t); frameN++; keepPace(now); if (stage.soft) slow = now + (performance.now() - t0) * 1.5;
    if (now - (S.read || 0) > 200) { S.read = now; readouts(ms, t); skyPanel(ms); }
}
function slowTick() { if (document.hidden) return; curves(); starCard(); if (!seen) { const ms = nowMs(); readouts(ms, ms / 1000); skyPanel(ms); } }

paintControls(); paintClock(); rescore(); starTable(); lightTable(); ehtPanel(); retrace(); setInterval(slowTick, 1000); slowTick();
if (!stage.gl) $('sg-trace').textContent = 'This browser has no WebGL2, so the hole itself is not drawn. The stars and tables still work.';
{ const v = VIEWS[q.get('view')]; if (q.get('look') in LOOKS) S.q = lookQ(q.get('look')); if (v || still) setSpan(v || VIEWS.stars); else { setSpan(VIEWS.feeders); flyTo(VIEWS.stars, 5000, S.q); } }
requestAnimationFrame(loop);
// inert hooks for the browser gate
window.__sgra = { S, stage, stars, fit, get frames() { return frameN; }, get field() { return field; }, setSpan, flyTo, clockTo, seek: (ms, paused = true) => clockTo(setPaused(seekJd(S.clock, msToJd(ms), Date.now()), paused, Date.now())), gas3: GAS3, holdOff: (name, year) => holdOff(small.find((o) => o.s.name === name), year),
    /** Resolves once the gas for this moment is here (films, tests). */
    gasReady: async (ms) => { for (let k = 0; k < 600; k++) { const ix = GAS3.index, y = yearOfMs(ms); if (ix) { const a = around(ix.years, y), b = around(ix.outYears, y); for (const q of [a.a, a.b]) wantGas('in', q); for (const q of [b.a, b.b]) wantGas('out', q); if (GAS3.get(ix.inner[0], a.a) && GAS3.get(ix.inner[0], a.b) && GAS3.get(0, b.a) && GAS3.get(0, b.b)) return true; } await new Promise((r) => setTimeout(r, 50)); } return false; },
    draw: () => drawView(nowMs(), nowMs() / 1000), nowMs, lens, lensView, view: (ms) => drawView(ms, ms / 1000), tracer, over, blurMuas: RING_BLUR_MUAS };

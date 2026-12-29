/**
 * page.js — wires sagittarius.html. Every number comes from the PURE modules
 * (orbits, flow/model, variability, eht); this file computes no physics.
 */
import { STARS } from './stars-data.js';
import { makeStars, skyAt, skySigmaMas, nextPericentre, yearOfMs, msOfYear, MAS_PER_AU } from './orbits.js';
import { FITS, DEFAULT_SPIN } from './fit-data.js';
import { CONSTRAINTS as K, verdict } from './constraints.js';
import { NU, INC, SPIN_PA, RING_BLUR_MUAS, makeRasters } from './model.js';
import { TG_S, raster, orbitMinutes } from './flow.js';
import { blur } from './observables.js';
import { mapRaster } from './lens-map.js';
import { GasField, FIELD, slowFlux, nirFlux, flareAt, FLARE_MJY, flaresBetween } from './variability.js';
import { createStage, telescopeBlur } from './stage.js';
import { createTracer } from './tracer.js';
import { createOverlay, sizeText, auText } from './overlay.js';
import { SCORES } from './eht-scores.js';
import { CONTROLS, rowsFor, visTable, turned, curve } from './eht.js';
import { amplitudeChart, lightCurves } from './charts.js';
import { liveClock, jdAt, setRate, setPaused, seekJd, isLive, jdToMs, msToJd } from '../neo-watch/sim-clock.js';
import { skyFrame, horizontalOf, horizonEvents, sunAltitudeDeg } from '../skyview/sky-engine.js';
import { loadUserLocation } from '../user-location.js';

const $ = (id) => document.getElementById(id), q = new URLSearchParams(location.search), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const SGRA_RA = 266.41684, SGRA_DEC = -29.00781; // J2000
const VIEWS = { stars: 1.5e6, near: 3.2e5, orbit: 2600, ring: 135 }, SPAN = [60, 5e6];
/** Faster than this the gas cannot be followed by eye, so its average is drawn. */
const GAS_MAX_RATE = 3600;
const S = { span: VIEWS.stars, yaw: 0, pitch: 0, clock: liveClock(Date.now()), freq: 'mm', tel: false, spin: DEFAULT_SPIN, inc: INC, gas: true, guides: true, orbits: true, edge: false, sel: 'S2', sigma: 0, fly: null, map: null, stage: '', gain: 1, blurGain: 1 };
const stars = makeStars(STARS), over = createOverlay(stars), stage = createStage($('sg-gl'), $('sg-over'), { detail: q.get('detail') }), tracer = createTracer();
let field = null, fieldKey = '', dirty = true;
const fit = () => FITS.find((f) => f.a === S.spin), opt = () => ({ a: S.spin, inc: S.inc, mix: fit().mix });
const nowMs = () => jdToMs(jdAt(S.clock, Date.now()));
const rate = () => (S.clock.paused ? 0 : S.clock.live ? 1 : S.clock.rate), gasFollows = () => S.gas && Math.abs(rate()) <= GAS_MAX_RATE && rate() >= 0;

// ── tracing ──────────────────────────────────────────────────────────
function retrace() {
    const o = opt(), wide = S.freq === 'mm3', nir = S.freq === 'nir', key = `${S.spin}`; S.stage = ''; $('sg-trace').textContent = 'Tracing light round the hole…';
    if (fieldKey !== key) { field = new GasField(o); fieldKey = key; }
    tracer.build({ opt: wide ? { ...o, rmax: 110 } : o, m: fit().m, nu: nir ? NU.mm : NU[S.freq], smax: wide ? 13 : 4.2, fine: stage.soft ? { nIn: 26, nOut: 66, nPsi: 72, K: 9 } : {} }, (map, step) => {
        // exposure: a display choice, set once per picture from its own time average
        const im = mapRaster(map, 80, wide ? 130 : 40), top = [...im.I].sort((a, b) => b - a), peak = top[Math.floor(im.I.length * 0.006)] || 1, b = telescopeBlur(nir ? NU.mm : NU[S.freq]);
        S.blurGain = peak / Math.max(...blur(im, 2.3548 * Math.sqrt(b.maj * b.min)).I); stage.setMap(map, peak); S.map = map; S.stage = step; dirty = true; $('sg-trace').textContent = step === 'fine' ? '' : 'Sharpening…';
    }).catch((e) => { $('sg-trace').textContent = `The hole could not be drawn (${e.message}).`; });
}

// ── camera ───────────────────────────────────────────────────────────
const clampSpan = (x) => Math.min(SPAN[1], Math.max(SPAN[0], x)), smooth = (x) => x * x * x * (x * (6 * x - 15) + 10);
function setSpan(x, keep) { S.span = clampSpan(x); if (!keep) S.fly = null; dirty = true; }
function flyTo(span, ms) { if (still) { setSpan(span); S.yaw = S.pitch = 0; return; } S.fly = { a: Math.log(S.span), b: Math.log(span), yaw: S.yaw, pitch: S.pitch, t0: performance.now(), ms: ms || 900 + 260 * Math.abs(Math.log(span / S.span)) }; }
function camera(t) { const f = S.fly; if (f) { const x = Math.min(1, (t - f.t0) / f.ms), e = smooth(x); S.span = Math.exp(f.a + (f.b - f.a) * e); S.yaw = f.yaw * (1 - e); S.pitch = f.pitch * (1 - e); dirty = true; if (x >= 1) S.fly = null; } if (S.span < 2e4 && (S.yaw || S.pitch) && !f) { S.yaw *= 0.8; S.pitch *= 0.8; if (Math.hypot(S.yaw, S.pitch) < 0.002) S.yaw = S.pitch = 0; dirty = true; } }
const zoomToSlider = (x) => 1000 * (Math.log(SPAN[1]) - Math.log(x)) / (Math.log(SPAN[1]) - Math.log(SPAN[0])), sliderToZoom = (v) => Math.exp(Math.log(SPAN[1]) - v / 1000 * (Math.log(SPAN[1]) - Math.log(SPAN[0])));
{
    const c = $('sg-over'), P = new Map(); let armed = false, moved = 0, t0 = 0, pinch = 0;
    c.addEventListener('pointerdown', (e) => { armed = true; try { c.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } P.set(e.pointerId, [e.clientX, e.clientY]); if (P.size === 1) { moved = 0; t0 = e.timeStamp; } else { const [a, b] = [...P.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    c.addEventListener('pointermove', (e) => { const p = P.get(e.pointerId); if (!p) { const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; c.style.cursor = over.hit.some((h) => Math.hypot(h.x - x, h.y - y) < h.r + 7) ? 'pointer' : S.span > 2e4 ? 'grab' : 'default'; return; } const dx = e.clientX - p[0], dy = e.clientY - p[1]; moved += Math.hypot(dx, dy); P.set(e.pointerId, [e.clientX, e.clientY]);
        if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch > 0 && d > 0) setSpan(S.span * pinch / d); pinch = d; } else if (S.span > 2e4 && moved > 4) { S.fly = null; S.yaw += dx * 0.006; S.pitch = Math.min(1.5, Math.max(-1.5, S.pitch + dy * 0.006)); dirty = true; } });
    const up = (e) => { const had = P.delete(e.pointerId); if (!had || moved > 5 || e.timeStamp - t0 > 700 || e.type !== 'pointerup') return; const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = over.hit.map((s) => [Math.hypot(s.x - x, s.y - y) - s.r, s]).sort((a, b) => a[0] - b[0])[0]; if (h && h[0] < (e.pointerType === 'mouse' ? 9 : 22)) select(h[1].name); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    // the page scrolls past the picture until the picture has been pressed
    c.addEventListener('wheel', (e) => { if (!armed && !e.ctrlKey) return; e.preventDefault(); setSpan(S.span * Math.exp(Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 16 : 1))) * 0.0022)); }, { passive: false }); c.addEventListener('pointerleave', () => { if (!P.size) armed = false; });
    c.addEventListener('keydown', (e) => { const k = { '+': 0.8, '=': 0.8, '-': 1.25, _: 1.25 }[e.key]; if (k) { setSpan(S.span * k); e.preventDefault(); } });
}
$('sg-zoom').addEventListener('input', (e) => setSpan(sliderToZoom(+e.target.value)));
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => flyTo(VIEWS[b.dataset.view])));

// ── time ─────────────────────────────────────────────────────────────
function clockTo(c) { S.clock = c; dirty = true; curveKey = ''; paintClock(); }
document.querySelectorAll('[data-rate]').forEach((b) => b.addEventListener('click', () => { const r = +b.dataset.rate, t = Date.now(); clockTo(setRate(setPaused(S.clock, false, t), r, t)); }));
$('sg-now').addEventListener('click', () => clockTo(liveClock(Date.now()))); $('sg-pause').addEventListener('click', () => clockTo(setPaused(S.clock, !S.clock.paused, Date.now())));
$('sg-year').addEventListener('input', (e) => clockTo(setPaused(seekJd(S.clock, msToJd(msOfYear(+e.target.value)), Date.now()), true, Date.now())));
$('sg-flare').addEventListener('click', () => { const t = nowMs() / 1000, f = flaresBetween(t - 4 * 86400, t - 600).filter((x) => x.t1 - x.t0 > 1500).at(-1); if (!f) return; clockTo(setRate(seekJd(S.clock, msToJd((f.t0 + 60) * 1000), Date.now()), 600, Date.now())); setFreq('nir'); flyTo(VIEWS.ring); });
function paintClock() { const r = rate(), live = isLive(S.clock); $('sg-now').setAttribute('aria-pressed', live); $('sg-pause').textContent = S.clock.paused ? 'Resume' : 'Pause'; document.querySelectorAll('[data-rate]').forEach((b) => b.setAttribute('aria-pressed', !live && !S.clock.paused && +b.dataset.rate === r)); }

// ── controls ─────────────────────────────────────────────────────────
const seg = (attr, get) => document.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', b.getAttribute(attr) === String(get())));
function setFreq(f) { if (S.freq === f) return; S.freq = f; retrace(); paintControls(); }
function paintControls() {
    seg('data-freq', () => S.freq); seg('data-tel', () => (S.tel ? 1 : 0)); seg('data-spin', () => S.spin); $('sg-inc-v').textContent = `${Math.round(S.inc)}°${Math.abs(S.inc - INC) < 0.6 ? ' (from the flares)' : ' (what if)'}`;
    $('sg-freq-note').textContent = { mm: 'The Event Horizon Telescope’s wavelength.', mm3: 'Longer waves: the gas is brighter further out and hides the shadow.', sub: 'Shorter waves: the gas is thinner and the ring stands out.', nir: `Only flares are drawn: the steady glow is below 1 mJy. A blob ${K.spotR.value} GM/c² out goes round in about ${Math.round(orbitMinutes(K.spotR.value, S.spin))} minutes.` }[S.freq]; dirty = true;
}
document.querySelectorAll('[data-freq]').forEach((b) => b.addEventListener('click', () => setFreq(b.dataset.freq))); document.querySelectorAll('[data-tel]').forEach((b) => b.addEventListener('click', () => { S.tel = b.dataset.tel === '1'; paintControls(); }));
document.querySelectorAll('[data-spin]').forEach((b) => b.addEventListener('click', () => { S.spin = +b.dataset.spin; retrace(); paintControls(); rescore(); }));
let incT = 0; $('sg-inc').addEventListener('input', (e) => { S.inc = +e.target.value; paintControls(); clearTimeout(incT); incT = setTimeout(() => { retrace(); rescore(); }, 350); }); $('sg-inc-reset').addEventListener('click', () => { S.inc = INC; $('sg-inc').value = INC; retrace(); rescore(); paintControls(); });
for (const [id, k] of [['sg-gas', 'gas'], ['sg-guides', 'guides'], ['sg-orbits', 'orbits'], ['sg-edge', 'edge']]) $(id).addEventListener('change', (e) => { S[k] = e.target.checked; dirty = true; });

// ── score table ──────────────────────────────────────────────────────
const MARK = { in: ['✓', 'inside the measured range'], near: ['~', 'just outside it'], out: ['✕', 'outside it'], none: ['·', 'no range given'] };
const fmt = (x) => (!Number.isFinite(x) ? 'none' : Math.abs(x) < 1e-3 ? 'about 0' : Math.abs(x) >= 1e5 ? `${(x / 1e6).toPrecision(2)} million` : `${+x.toPrecision(3)}`);
function scoreTable(v) {
    $('sg-score').innerHTML = Object.entries(K).filter(([, c]) => c.role !== 'set' && c.name && c.src && !['m3'].includes(c.id)).map(([id, c]) => { const x = v[id], m = MARK[c.lo == null ? 'none' : verdict(c, x)], r = c.lo != null ? (c.lo === 0 ? `below ${fmt(c.hi)}` : `${fmt(c.lo)} to ${fmt(c.hi)}`) : `about ${fmt(c.value)}`; return `<tr data-row="${id}"><td>${c.name}</td><td class="num">${r}${c.unit ? ` ${c.unit}` : ''}</td><td class="num"><b>${fmt(x)}</b></td><td title="${m[1]}"><span class="sg-mark" data-v="${m[1]}">${m[0]}</span></td><td>${c.role === 'fit' ? 'fitted' : 'predicted'}</td><td><a href="https://arxiv.org/abs/${c.src.arxiv}" rel="noopener">${c.src.label.replace('Collaboration ', '')}</a></td></tr>`; }).join('');
}
let scoreN = 0; async function rescore() { const n = ++scoreN, f = fit(); $('sg-score-note').textContent = ''; if (Math.abs(S.inc - INC) < 0.01) { S.inc = INC; scoreTable(f.v); return; } $('sg-score-note').textContent = 'Working out what the telescopes would see from this side…'; const r = await tracer.predict(opt(), f.m); if (n !== scoreN) return; scoreTable(r.v); $('sg-score-note').textContent = `The same gas seen from ${Math.round(S.inc)}°. A what-if: nothing is refitted.`; }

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
function starCard() { const s = stars.find((x) => x.name === S.sel), t = yearOfMs(nowMs()), p = skyAt(s, t), n = nextPericentre(s, t); $('sg-star').innerHTML = `<b>${s.name}</b> is ${auText(p.r)} from the hole, moving at ${Math.round(p.speed).toLocaleString('en-US')} km/s. Next closest approach: ${monthYear(n.t)}, at ${auText(n.r)}.`; }
function starTable() {
    const t = yearOfMs(nowMs()); $('sg-stars').innerHTML = stars.map((s) => ({ s, p: skyAt(s, t), n: nextPericentre(s, t), e: skySigmaMas(s, t, 80) })).sort((a, b) => a.p.r - b.p.r).map(({ s, p, n, e }) => `<tr data-star="${s.name}" aria-selected="${s.name === S.sel}" tabindex="0"><td><b>${s.name}</b></td><td class="num">${Math.round(p.r).toLocaleString('en-US')}</td><td class="num">${Math.hypot(p.dRA, p.dDec).toFixed(0)} ± ${e < 1 ? '1' : e.toFixed(0)}</td><td class="num">${Math.round(p.speed).toLocaleString('en-US')}</td><td class="num">${n.t.toFixed(1)}${n.sigma >= 0.05 ? ` ± ${n.sigma < 10 ? n.sigma.toFixed(1) : n.sigma.toFixed(0)}` : ''}</td><td class="num">${Math.round(n.r).toLocaleString('en-US')}</td></tr>`).join('');
    document.querySelectorAll('#sg-stars tr').forEach((r) => { const go = () => { select(r.dataset.star); if (S.span < 5e4) flyTo(VIEWS.near); $('sg-stage').scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }); }; r.addEventListener('click', go); r.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }); });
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
    const close = S.span < 3e4; $('sg-chip').innerHTML = close ? (S.freq === 'nir' ? (f ? '<b>Simulated flare</b>, not an observation' : 'No simulated flare at this moment') : gasFollows() ? '<b>Simulated gas</b>, not an observation' : '<b>The gas on average</b>: at this speed, or with movement off, it cannot be followed') : `<b>${live ? 'Where the stars are now' : 'Where the stars are on this date'}</b>, worked out from published orbits`;
    $('sg-t-radio').textContent = `${radioAt(t).toFixed(2)} Jy`; $('sg-t-nir').textContent = `${nirFlux(t) < 10 ? nirFlux(t).toFixed(1) : nirFlux(t).toFixed(0)} mJy`; $('sg-t-nir-s').textContent = f ? `infrared, simulated: a flare, ${Math.round(f.age / 60)} minutes old` : 'infrared, simulated: quiet';
    $('sg-zoom').value = zoomToSlider(S.span); $('sg-span').textContent = `${sizeText(S.span)} top to bottom (${auText(S.span / MAS_PER_AU / 1000)})`; $('sg-turned').hidden = !(S.yaw || S.pitch); document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', !S.fly && Math.abs(Math.log(S.span / VIEWS[b.dataset.view])) < 0.12));
}
$('sg-turned').addEventListener('click', () => flyTo(S.span, 700));

// ── the EHT's own data ───────────────────────────────────────────────
let EHT = null; async function ehtPanel() {
    try { const r = await fetch('data/sgra/eht-2017.json'); if (!r.ok) throw new Error(r.status); EHT = await r.json(); } catch { $('sg-eht').innerHTML = '<p class="sg-body">The telescope data did not load. Reload the page to try again.</p>'; return; }
    skyKey = ''; const rows = rowsFor(EHT, 97), sc = SCORES.days[97], us = Array.from({ length: 60 }, (_, k) => 0.12 + k * 0.149); const paint = () => { const m = sc.models.find((x) => x.a === S.spin), f = fit(), T = visTable(raster(makeRasters({ a: f.a, inc: INC, mix: f.mix }, { N: 48 }).near, f.m, NU.mm)); amplitudeChart($('sg-eht'), { rows: rows.amp, model: curve(turned(T, 0), m.here.flux, us), ring: curve(CONTROLS.ring.make(sc.controls.ring.p), sc.controls.ring.flux, us) }); }; paint(); let W = $('sg-eht').clientWidth; addEventListener('resize', () => { if ($('sg-eht').clientWidth !== W) { W = $('sg-eht').clientWidth; paint(); curveKey = ''; } }); document.querySelectorAll('[data-spin]').forEach((b) => b.addEventListener('click', paint));
    const d = [96, 97].map((k) => SCORES.days[k]), x = (v) => `×${(10 ** v).toFixed(2)}`, deg = (v) => `${Math.round(v)}°`; $('sg-ehtscore').innerHTML = [...Object.keys(CONTROLS).map((k) => [CONTROLS[k].name, d.map((q) => q.controls[k].rms), d.map((q) => q.controls[k].clo)]), ...FITS.map((f, i) => [`This model, spin ${f.a}`, d.map((q) => q.models[i].here.rms), d.map((q) => q.models[i].here.clo)])].map(([n, a, c]) => `<tr><td>${n}</td>${a.map((v) => `<td class="num">${x(v)}</td>`).join('')}${c.map((v) => `<td class="num">${deg(v)}</td>`).join('')}</tr>`).join('');
}

/** Where labels may not go: the note top left, the compass bottom right, the scale bar. */
function chrome() { const c = $('sg-chip'), [W, H] = stage.size; return [[0, 0, c.offsetLeft + c.offsetWidth, c.offsetTop + c.offsetHeight], [W - 84, H - 78, 84, 78], [0, H - 52, W * 0.3, 52]]; }

// ── loop ─────────────────────────────────────────────────────────────
let seen = true, last = 0, slow = 0, frameN = 0; new IntersectionObserver(([e]) => { seen = e.isIntersecting; dirty = true; }).observe($('sg-stage'));
new ResizeObserver(() => { stage.resize(); dirty = true; }).observe($('sg-stage'));
function drawView(ms, t) {
    const nir = S.freq === 'nir', fl = nir ? flareAt(t, S.spin) : null, want = gasFollows() ? FIELD.sigma : 0; S.sigma += (want - S.sigma) * 0.2; if (Math.abs(want - S.sigma) < 0.004) S.sigma = want; else dirty = true;
    if (S.span < 6e4 && field && (field.step == null || gasFollows())) { field.at(t / TG_S); stage.setField(field); }
    const b = S.tel ? telescopeBlur(nir ? NU.mm : NU[S.freq]) : null, v = { span: S.span, pa: SPIN_PA, sigma: S.sigma, gain: nir ? 0 : gasFollows() ? slowFlux(t) / K.drw.value[0] : 1, blur: b, blurGain: S.blurGain, spot: fl ? { r: fl.r, phase: fl.phase, rate: fl.omega, w: 0.9 * fl.mJy / FLARE_MJY } : null };
    stage.render(v); over.draw(stage.ctx, ...stage.size, { ...v, yaw: S.yaw, pitch: S.pitch, sel: S.sel, guides: S.guides, orbits: S.orbits, edge: S.edge || nir, map: stage.map, bottom: 22, keepOut: chrome() }, yearOfMs(ms)); return v;
}
function loop(now) {
    requestAnimationFrame(loop); if (!seen || document.hidden || now < slow) return; camera(now); const ms = nowMs(), t = ms / 1000, r = Math.abs(rate()), close = S.span < 6e4;
    // redraw when something moved: at normal speed the gas needs only a few frames a second
    const every = close && gasFollows() ? (r > 30 ? 0 : 120) : r > 1e5 ? 0 : 500; if (!dirty && now - last < every) return; last = now; dirty = false; const t0 = performance.now(); S.view = drawView(ms, t); frameN++; if (stage.soft) slow = now + (performance.now() - t0) * 1.5;
    if (now - (S.read || 0) > 200) { S.read = now; readouts(ms, t); skyPanel(ms); }
}
function slowTick() { if (!document.hidden) { curves(); starCard(); } }

paintControls(); paintClock(); rescore(); starTable(); ehtPanel(); retrace(); setInterval(slowTick, 1000); slowTick();
if (!stage.gl) $('sg-trace').textContent = 'This browser has no WebGL2, so the hole itself is not drawn. The stars and tables still work.';
{ const v = VIEWS[q.get('view')]; if (v || still) setSpan(v || VIEWS.ring); else flyTo(VIEWS.ring, 7000); }
requestAnimationFrame(loop);
// inert hooks for the browser gate
window.__sgra = { S, stage, stars, fit, get frames() { return frameN; }, get field() { return field; }, setSpan, flyTo, clockTo, seek: (ms, paused = true) => clockTo(setPaused(seekJd(S.clock, msToJd(ms), Date.now()), paused, Date.now())), draw: () => drawView(nowMs(), nowMs() / 1000), nowMs, tracer, over, blurMuas: RING_BLUR_MUAS };

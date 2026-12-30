/**
 * chicxulub-page.js — chicxulub.html's renderer.
 * Draws ONLY what js/chicxulub/{observations,impact-model,reconstruct}.js
 * return; it computes no physics (unit conversions for display only).
 * Colours: the validated dark categorical slots 1–3 (blue / orange / aqua,
 * all-pairs CVD ΔE ≥ 9.4 on #0a0e1e); "no bound orbit" is a neutral, because
 * it is the absence of a class. One hue (blue) carries probability.
 */
import * as O from './chicxulub/observations.js';
import * as M from './chicxulub/impact-model.js';
import * as R from './chicxulub/reconstruct.js';
import * as SM from './chicxulub/scene-model.js';
import * as AF from './chicxulub/after.js';
import * as Se from './chicxulub/seasons.js';
import * as LA from './chicxulub/later.js';
import * as WI from './chicxulub/witness.js';
import * as SW from './chicxulub/sea-wave.js';
import * as C from './chicxulub/constraints.js';
import * as Q from './chicxulub/seismic.js';
import * as V from './chicxulub/volcanism.js';
import * as AT from './chicxulub/atmosphere.js';
import * as GL from './chicxulub/glow.js';
import * as RK from './chicxulub/rock.js';
import * as DC from './chicxulub/dust-column.js';
import * as DZ from './chicxulub/dust-zonal.js';
import { PALEO_SITES, PALEO_BEARING_SHIFT_DEG } from './chicxulub/paleo-sites.js';
import * as TS from './chicxulub/tsunami.js';
import { azimuthal } from './chicxulub/paleo-map.js';
import * as SA from './chicxulub/sea-air.js';
import * as CR from './chicxulub/crater-runs.js';
import * as RU from './chicxulub/run-up.js';
import * as PG from './chicxulub/paleo-globe.js';
import { markRows } from './chicxulub/marks.js';
import * as TD from './chicxulub/today.js';

const $ = (id) => document.getElementById(id);
const INK = '#f3f5ff', INK2 = '#aab3cb', MUTED = '#8a93ad', GRID = 'rgba(255,255,255,.08)', SURFACE = '#0a0e1e';
const BLUE = '#3987e5', ORANGE = '#d95926', AQUA = '#199e70', NONE = '#2a3046';
const CLASS = Object.freeze({
    asteroidal: { color: BLUE, label: 'asteroid-like orbit' },
    'jupiter-family-like': { color: AQUA, label: 'Jupiter-family-comet-like' },
    'long-period-like': { color: ORANGE, label: 'long-period or retrograde' },
    retrograde: { color: ORANGE, label: 'long-period or retrograde' },
    unbound: { color: NONE, label: 'no bound orbit (ruled out)' },
});
const LAT = O.CRATER.centre.latDeg, LON = O.CRATER.centre.lonDeg;
// the trajectory is evaluated where the plate model puts the crater at 66 Ma,
// with today's bearings turned by the plate's rotation since then
const TLAT = R.TRAJECTORY_SITE.latDeg, AZ_SHIFT = R.TRAJECTORY_SITE.bearingShiftDeg;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fx = (x, d = 1) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d));
const sci = (x) => { if (!(x > 0)) return '—'; const e = Math.floor(Math.log10(x)); return `${(x / 10 ** e).toFixed(1)}×10${String(e).replace(/-/g, '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])}`; };
const range = (q, d = 0, s = 1) => `${fx(q.lo * s, d)}–${fx(q.hi * s, d)}`;
const clock = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}`;
function dur(s) {
    if (s == null || !Number.isFinite(s)) return '—';
    if (s < 90) return `${Math.round(s)} s`;
    if (s < 5400) return `${Math.round(s / 60)} min`;
    if (s < 172800) return `${(s / 3600).toFixed(1)} h`;
    return `${(s / 86400).toFixed(1)} days`;
}

// ── tooltip (one element, text only) ────────────────────────────────────────
const tip = $('chx-tip');
function showTip(text, x, y) {
    tip.textContent = text; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, x + 14))}px`;
    tip.style.top = `${Math.max(6, y - h - 12 < 6 ? y + 16 : y - h - 12)}px`;
}
document.addEventListener('pointermove', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (t) showTip(t.dataset.tip, e.clientX, e.clientY); else if (!e.target.closest?.('canvas')) tip.hidden = true;
});
document.addEventListener('pointerleave', () => { tip.hidden = true; });

function segmented(id, onPick) {
    const el = $(id);
    el.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        for (const x of el.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
        onPick(b.dataset.v);
    });
}

// ── state ───────────────────────────────────────────────────────────────────
const cache = new Map();
function posterior(scenario, craterKm) {
    const key = `${scenario}|${craterKm}`;
    if (!cache.has(key)) cache.set(key, R.reconstructImpactor({ scenario, craterKm }));
    return cache.get(key);
}
const S = { scenario: 'asteroid', craterKm: 155 };
const base = posterior('asteroid', 155);
const FWD = M.forward({ diameterKm: base.diameterKm.med, speedKms: base.speedKms.med, angleDeg: base.angleDeg.med, density: base.density.med, fDep: base.fDep.med });

// ── hero ────────────────────────────────────────────────────────────────────
function renderTiles() {
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    $('chx-tiles').innerHTML = [
        t(`${fx(base.diameterKm.med, 0)} km`, 'asteroid diameter', `${range(base.diameterKm)} km`),
        t(`${fx(base.speedKms.med, 0)} km/s`, 'speed at the ground', `${range(base.speedKms)} km/s`),
        t(`${sci(base.massKg.med)} kg`, 'mass', `${sci(base.massKg.lo)} – ${sci(base.massKg.hi)}`),
        t(`${sci(base.energyJ.med)} J`, 'energy released', `${fx(base.energyJ.med / M.J_PER_MT / 1e6, 0)} million megatons`),
        t(`${range(base.angleDeg)}°`, 'angle above the horizon', 'from the north-east (published)'),
        t(`${fx(FWD.seismicM, 1)}`, 'earthquake magnitude', `published range ${O.ENERGY.seismicMw.lo}–${O.ENERGY.seismicMw.hi}`),
        t(`${fx(O.AGE.ma.value, 3)} Ma`, 'when', `± ${O.AGE.ma.sigma * 1000} thousand years`),
    ].join('');
}

// ── step 1: posterior map ───────────────────────────────────────────────────
let postHover = null;
function drawPosterior() {
    const p = posterior(S.scenario, S.craterKm);
    const cv = $('chx-post'), g = cv.getContext('2d'), W = cv.width, H = cv.height;
    const m = { l: 62, r: 16, t: 14, b: 46 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const Ls = p.map.diameters, vs = p.map.speeds;
    const x = (L) => m.l + pw * Math.log(L / Ls[0]) / Math.log(Ls[Ls.length - 1] / Ls[0]);
    const y = (v) => m.t + ph * (1 - Math.log(v / vs[0]) / Math.log(vs[vs.length - 1] / vs[0]));
    g.fillStyle = SURFACE; g.fillRect(0, 0, W, H);
    const cw = pw / (Ls.length - 1), ch = ph / (vs.length - 1);
    for (let i = 0; i < Ls.length; i++) for (let j = 0; j < vs.length; j++) {
        const d = p.map.density[i * vs.length + j];
        if (d < 0.02) continue;
        g.fillStyle = `rgba(57,135,229,${Math.min(1, 0.12 + 0.88 * Math.sqrt(d))})`;
        g.fillRect(x(Ls[i]) - cw / 2, y(vs[j]) - ch / 2, cw + 0.6, ch + 0.6);
    }
    g.save(); g.beginPath(); g.rect(m.l, m.t, pw, ph); g.clip();
    // the speed each size needs (the crater's curve)
    g.strokeStyle = INK; g.lineWidth = 2; g.beginPath();
    let started = false;
    for (let i = 0; i < Ls.length; i++) {
        const v = R.speedForCrater(Ls[i], { craterKm: S.craterKm, angleDeg: 55, density: 2200 });
        if (v == null) continue;
        if (started) g.lineTo(x(Ls[i]), y(v)); else { g.moveTo(x(Ls[i]), y(v)); started = true; }
    }
    g.stroke();
    // the size the iridium layer weighs
    const irL = M.diameterFromMass(M.massFromIridium({ fluenceNgCm2: O.IRIDIUM.fluenceNgCm2.value, abundanceNgG: O.IRIDIUM.abundanceNgG.CM }), 2200) / 1000;
    g.strokeStyle = ORANGE; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(x(irL), m.t); g.lineTo(x(irL), m.t + ph); g.stroke(); g.setLineDash([]);
    g.restore();
    // axes
    g.font = '12px Segoe UI, system-ui, sans-serif'; g.fillStyle = MUTED; g.strokeStyle = GRID; g.lineWidth = 1;
    g.textAlign = 'center';
    for (const L of [3, 5, 7, 10, 14, 20, 30]) { g.beginPath(); g.moveTo(x(L), m.t); g.lineTo(x(L), m.t + ph); g.stroke(); g.fillText(String(L), x(L), H - 26); }
    g.fillText('impactor diameter, km', m.l + pw / 2, H - 8);
    g.textAlign = 'right';
    for (const v of [12, 15, 20, 30, 42, 60, 72]) { g.beginPath(); g.moveTo(m.l, y(v)); g.lineTo(m.l + pw, y(v)); g.stroke(); g.fillText(String(v), m.l - 8, y(v) + 4); }
    g.save(); g.translate(14, m.t + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('speed at the ground, km/s', 0, 0); g.restore();
    // limits, labelled on the chart
    g.fillStyle = INK2; g.textAlign = 'left';
    g.fillText('fastest a Sun-bound body can arrive (72 km/s)', m.l + 8, y(72) + 15);
    g.fillText('iridium layer', Math.min(x(irL) + 6, m.l + pw - 80), m.t + ph - 8);
    // published simulations
    const pts = [];
    for (const q of O.PUBLISHED_IMPACTORS) {
        const px = x(q.diameterKm), py = y(q.speedKms);
        g.beginPath(); g.arc(px, py, 6.5, 0, 7); g.fillStyle = SURFACE; g.fill();
        g.beginPath(); g.arc(px, py, 4.5, 0, 7); g.fillStyle = INK; g.fill();
        pts.push({ px, py, q });
    }
    cv._geo = { m, pw, ph, Ls, vs, pts, x, y, p };
    if (postHover) { g.strokeStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.moveTo(postHover.x, m.t); g.lineTo(postHover.x, m.t + ph); g.moveTo(m.l, postHover.y); g.lineTo(m.l + pw, postHover.y); g.stroke(); }

    const irNote = S.scenario === 'all-iridium'
        ? `With every gram of iridium counted, the body is ${range(p.diameterKm, 1)} km across and has to arrive at ${fx(p.speedKms.lo, 0)} km/s or more — the search runs into the 72 km/s ceiling. That is a comet's speed, and the ruthenium isotopes say it was not a comet.`
        : S.scenario === 'crater-only'
            ? `The crater alone allows anything from a ${fx(p.diameterKm.hi, 0)} km body at ${fx(p.speedKms.lo, 0)} km/s to a ${fx(p.diameterKm.lo, 0)} km body at ${fx(p.speedKms.hi, 0)} km/s.`
            : `At the speeds main-belt asteroids arrive, the body is ${range(p.diameterKm)} km across, and the global layer holds only ${range(p.fDep, 0, 100)} % of its iridium.`;
    $('chx-post-kv').innerHTML = [
        ['Diameter', `${fx(p.diameterKm.med, 1)} km (${range(p.diameterKm, 1)})`],
        ['Speed', `${fx(p.speedKms.med, 1)} km/s (${range(p.speedKms, 1)})`],
        ['Mass', `${sci(p.massKg.med)} kg`],
        ['Energy', `${sci(p.energyJ.med)} J (${sci(p.energyJ.lo)} – ${sci(p.energyJ.hi)})`],
        ['Iridium in the global layer', S.scenario === 'all-iridium' ? 'all of it (imposed)' : `${range(p.fDep, 0, 100)} % of the impactor's`],
    ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    $('chx-post-note').textContent = `${irNote} Ranges are 68 %. The white curve is drawn for a 55° arrival and a density of 2200 kg/m³; the shading covers 1400–2700 kg/m³ and all angles.`;
}
$('chx-post').addEventListener('pointermove', (e) => {
    const cv = e.currentTarget, geo = cv._geo; if (!geo) return;
    const r = cv.getBoundingClientRect(), k = cv.width / r.width;
    const px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k;
    const hit = geo.pts.find((p) => Math.hypot(p.px - px, p.py - py) < 14);
    const inside = px >= geo.m.l && px <= geo.m.l + geo.pw && py >= geo.m.t && py <= geo.m.t + geo.ph;
    if (hit) {
        const q = hit.q, w = M.forward({ diameterKm: q.diameterKm, speedKms: q.speedKms, angleDeg: q.angleDeg, density: q.density });
        showTip(`${q.label}\n${q.diameterKm} km at ${q.speedKms} km/s, ${q.angleDeg}°\nthrough these scaling laws: ${fx(w.finalKm, 0)} km crater\n${`inputs: ${CHECKED.get(q.verified)[1]}`}`, e.clientX, e.clientY);
        postHover = null;
    } else if (inside) {
        const L = geo.Ls[0] * (geo.Ls[geo.Ls.length - 1] / geo.Ls[0]) ** ((px - geo.m.l) / geo.pw);
        const v = geo.vs[0] * (geo.vs[geo.vs.length - 1] / geo.vs[0]) ** (1 - (py - geo.m.t) / geo.ph);
        const w = M.forward({ diameterKm: L, speedKms: v, angleDeg: 55, density: 2200 });
        showTip(`${fx(L, 1)} km at ${fx(v, 1)} km/s\ncrater ${fx(w.finalKm, 0)} km · energy ${sci(w.energyJ)} J\ncarries ${fx(w.iridiumNgCm2 / O.IRIDIUM.fluenceNgCm2.value, 1)}× the layer's iridium`, e.clientX, e.clientY);
        postHover = { x: px, y: py };
    } else { tip.hidden = true; postHover = null; }
    drawPosterior();
});
$('chx-post').addEventListener('pointerleave', () => { postHover = null; tip.hidden = true; drawPosterior(); });

// ── step 2: trajectory ──────────────────────────────────────────────────────
const T = { v: 18, th: 55, az: 45, sun: 30, hr: 10 };
const SEASON = (lon) => (lon < 8 ? 'March equinox' : lon > 82 ? 'June solstice' : `${Math.round(lon / 30.4 * 30.4)} days into spring`);
function bearingName(az) { return ['north', 'north-north-east', 'north-east', 'east-north-east', 'east'][Math.round(az / 22.5)] ?? `${az}°`; }

function drawOrbit() {
    const b = R.backtrack({ speedKms: T.v, angleDeg: T.th, fromAzimuthDeg: T.az + AZ_SHIFT, latDeg: TLAT, localHour: T.hr, sunLonDeg: T.sun });
    const o = b.orbit, W = 520, H = 300, cx = 200, cy = 150, s = 26;       // px per au
    const earthAng = (T.sun + 180) * Math.PI / 180;
    const ring = (a, label, dash) => `<circle cx="${cx}" cy="${cy}" r="${a * s}" fill="none" stroke="${GRID}" stroke-width="1" ${dash ? 'stroke-dasharray="3 4"' : ''}/><text x="${cx + a * s * 0.707 + 4}" y="${cy - a * s * 0.707}" fill="${MUTED}" font-size="10">${label}</text>`;
    let path = '';
    const col = CLASS[b.cls].color === NONE ? MUTED : CLASS[b.cls].color;
    if (o) {
        const p = o.bound ? o.aAu * (1 - o.e * o.e) : o.qAu * (1 + o.e);
        const peri = earthAng - o.nuDeg * Math.PI / 180;                  // direction of perihelion
        const lim = o.e >= 1 ? Math.acos(-1 / o.e) - 0.02 : Math.PI;
        const pts = [];
        for (let k = -240; k <= 240; k++) {
            const nu = lim * k / 240, r = p / (1 + o.e * Math.cos(nu));
            if (!(r > 0) || r > 9) { if (pts.length && pts[pts.length - 1] !== 'M') pts.push('M'); continue; }
            const X = cx + s * r * Math.cos(peri + nu), Y = cy - s * r * Math.sin(peri + nu);
            pts.push(`${pts.length === 0 || pts[pts.length - 1] === 'M' ? 'M' : 'L'}${X.toFixed(1)} ${Y.toFixed(1)}`);
        }
        path = `<path d="${pts.filter((q) => q !== 'M').join(' ')}" fill="none" stroke="${col}" stroke-width="2" ${o.bound ? '' : 'stroke-dasharray="5 4"'}/>`;
    }
    const ex = cx + s * Math.cos(earthAng), ey = cy - s * Math.sin(earthAng);
    $('chx-orbit').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="The reconstructed orbit seen from above the Solar System">
      <rect x="${cx - 3.3 * s}" y="0" width="0" height="0"/>
      <circle cx="${cx}" cy="${cy}" r="${3.3 * s}" fill="rgba(255,255,255,.035)"/><circle cx="${cx}" cy="${cy}" r="${2.1 * s}" fill="${SURFACE}"/>
      ${ring(1, 'Earth')}${ring(1.52, 'Mars')}${ring(5.2, 'Jupiter', true)}
      <text x="${cx}" y="${cy - 2.65 * s}" fill="${MUTED}" font-size="10" text-anchor="middle">asteroid belt</text>
      ${path}
      <circle cx="${cx}" cy="${cy}" r="5" fill="#ffd27a"/><text x="${cx + 8}" y="${cy + 4}" fill="${INK2}" font-size="10">Sun</text>
      <circle cx="${ex}" cy="${ey}" r="6" fill="${SURFACE}"/><circle cx="${ex}" cy="${ey}" r="4" fill="${INK}"/>
      <text x="${ex + 8}" y="${ey + 14}" fill="${INK2}" font-size="10">impact</text>
      <text x="362" y="24" fill="${INK}" font-size="13" font-weight="700">${esc(CLASS[b.cls].label)}</text>
      <text x="362" y="44" fill="${INK2}" font-size="11">${o?.bound ? `reaches ${fx(o.qAu, 2)}–${fx(o.QAu, 2)} au` : 'faster than the Sun can hold'}</text>
      <text x="362" y="60" fill="${INK2}" font-size="11">${o ? `tilted ${fx(o.incDeg, 0)}° to Earth's orbit` : ''}</text>
      <text x="362" y="${H - 10}" fill="${MUTED}" font-size="10">drawn in the orbit's own plane</text>
    </svg>`;
    const g = b.geocentric;
    $('chx-orbit-kv').innerHTML = [
        ['Speed far from Earth', `${fx(g.vInfKms, 1)} km/s (Earth's pull added ${fx(T.v - g.vInfKms, 1)} km/s and bent the path ${fx(g.bendDeg, 1)}°)`],
        ['It came out of the sky', `${fx(b.elongationDeg, 0)}° from the Sun, ${fx(Math.abs(b.radiant.eclLatDeg), 0)}° ${b.radiant.eclLatDeg >= 0 ? 'north' : 'south'} of the planets' plane`],
        ['Orbit', o?.bound ? `a ${fx(o.aAu, 2)} au · e ${fx(o.e, 2)} · i ${fx(o.incDeg, 1)}° · Tisserand ${fx(o.tisserand, 2)}` : `not bound to the Sun (${fx(o.vHelioKms, 1)} km/s at 1 au; the limit is 42.1)`],
    ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

function drawHours() {
    const fam = R.orbitFamily({ latDeg: TLAT, speedKms: T.v, angleDeg: T.th, fromAzimuthDeg: T.az + AZ_SHIFT, sunLonDeg: T.sun, hours: 48 });
    const W = 520, H = 92, l = 8, r = 8, w = (W - l - r) / 48;
    let cells = '';
    fam.rows.forEach((row, i) => {
        const c = CLASS[row.cls], o = row.orbit;
        const sel = Math.abs(row.localHour - T.hr) < 0.01;
        const txt = `${clock(row.localHour)} local time\n${c.label}${o?.bound ? `\nreaches ${fx(o.qAu, 2)}–${fx(o.QAu, 2)} au, tilted ${fx(o.incDeg, 0)}°` : ''}`;
        cells += `<rect x="${l + i * w + 1}" y="22" width="${w - 2}" height="${sel ? 40 : 34}" rx="2" fill="${c.color}" data-tip="${esc(txt)}" data-hr="${row.localHour}" style="cursor:pointer"/>`;
        if (sel) cells += `<rect x="${l + i * w - 0.5}" y="19.5" width="${w + 1}" height="45" rx="3" fill="none" stroke="${INK}" stroke-width="1.5"/>`;
    });
    const ticks = [0, 6, 12, 18, 24].map((h) => `<text x="${l + h * 2 * w}" y="80" fill="${MUTED}" font-size="10" text-anchor="${h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}">${['midnight', 'dawn', 'noon', 'dusk', 'midnight'][h / 6]}</text>`).join('');
    $('chx-hours').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kind of orbit for each local time of impact">
      <text x="${l}" y="13" fill="${INK2}" font-size="11">The orbit it must have been on, for each time of day it could have hit</text>${cells}${ticks}</svg>`;
    const used = [...new Set(fam.rows.map((x) => CLASS[x.cls].label))];
    $('chx-class-legend').innerHTML = Object.values(CLASS).filter((c, i, a) => a.findIndex((d) => d.label === c.label) === i && used.includes(c.label))
        .map((c) => `<span><i style="background:${c.color}"></i>${c.label}</span>`).join('');
    const a = fam.share.asteroidal;
    $('chx-traj-note').textContent = a === 1
        ? `At ${fx(T.v, 1)} km/s every hour of the day gives an ordinary asteroid orbit: the trajectory says nothing about the time of impact. Raise the speed and hours start to drop out.`
        : `At ${fx(T.v, 1)} km/s, ${Math.round(a * 100)} % of the day gives an asteroid-like orbit. Across the reconstruction's whole range of speeds, angles and bearings, a main-belt-like orbit is possible in ${Math.round(HOURS.overall * 100)} % of cases — most often for an impact around ${clock(HOURS.bestHour)} local time. Before dawn the site faced the way Earth was travelling, and a body met head-on there was on a small orbit that stays inside Mars's: still an asteroid's orbit, but not one that reaches the belt. Click a bar to pick that hour.`;
}
let HOURS = null;
function renderTrajectory() {
    $('chx-v-o').textContent = `${fx(T.v, 1)} km/s`; $('chx-th-o').textContent = `${T.th}°`;
    $('chx-az-o').textContent = `from ${bearingName(T.az)}`; $('chx-sun-o').textContent = SEASON(T.sun); $('chx-hr-o').textContent = clock(T.hr);
    drawOrbit(); drawHours();
}
for (const [id, key] of [['chx-v', 'v'], ['chx-th', 'th'], ['chx-az', 'az'], ['chx-sun', 'sun'], ['chx-hr', 'hr']]) {
    $(id).addEventListener('input', (e) => { T[key] = Number(e.target.value); renderTrajectory(); });
}
$('chx-hours').addEventListener('click', (e) => {
    const h = e.target.dataset?.hr; if (h == null) return;
    T.hr = Number(h); $('chx-hr').value = h; renderTrajectory();
});

// ── step 3: effects with distance ───────────────────────────────────────────
const R_MIN = 150, R_MAX = 20000;
const sliderKm = (f) => R_MIN * (R_MAX / R_MIN) ** f;
const SITES = O.EJECTA_SITES.map((s) => ({ ...s, rKm: R.siteDistanceKm(s), rTodayKm: M.greatCircle(LAT, LON, s.latDeg, s.lonDeg) / 1000 }));
function renderEffects() {
    const rKm = sliderKm(Number($('chx-r').value)), x = M.effectsAt(FWD, rKm);
    $('chx-r-o').textContent = `${rKm < 1000 ? Math.round(rKm / 10) * 10 : Math.round(rKm / 100) * 100} km`;
    const nearSite = SITES.find((s) => Math.abs(Math.log(s.rKm / rKm)) < 0.06);
    $('chx-r-place').textContent = nearSite ? `about as far as ${nearSite.name} is today` : rKm > 19000 ? 'the far side of the planet' : '';
    const items = [];
    if (x.thermalJm2 > 0) items.push([0, 'seconds', `<b>The fireball is above the horizon.</b> About ${sci(x.thermalJm2)} J/m² of heat arrives — ${x.thermalJm2 > 1e6 ? 'enough to set fire to anything that burns' : 'a strong flash'}.`]);
    else items.push([0, '—', `The ${fx(FWD.fireballKm, 0)} km fireball is below the horizon. Nothing is seen yet.`]);
    items.push([x.seismic.arrivalS, dur(x.seismic.arrivalS), `<b>The ground shakes.</b> A magnitude ${fx(x.seismic.magnitude, 1)} earthquake — the first waves arrive now and the shaking lasts many minutes.`]);
    if (x.ejecta.arrivalS != null) {
        const th = x.ejecta.thicknessM;
        const how = th == null ? '' : th >= 1 ? `a blanket about ${fx(th, 0)} m thick` : th >= 0.01 ? `a layer about ${fx(th * 100, 0)} cm thick` : `a layer of a few millimetres`;
        items.push([x.ejecta.arrivalS, dur(x.ejecta.arrivalS), `<b>Debris falls from the sky.</b> Rock thrown out at ${fx(x.ejecta.launchKms, 1)} km/s has flown ${x.ejecta.apogeeKm > 100 ? `${fx(x.ejecta.apogeeKm, 0)} km up, above the atmosphere, and re-enters glowing` : 'here on a low arc'}; it builds ${how}.`]);
    }
    items.push([x.tsunami.arrivalS, dur(x.tsunami.arrivalS), `<b>On an open coast, the sea arrives.</b> A wave of roughly ${x.tsunami.heightM >= 1000 ? `${fx(x.tsunami.heightM / 1000, 1)} km` : `${fx(x.tsunami.heightM, 0)} m`} in deep water${rKm > 3000 ? ' — real coasts and seafloor change this a great deal' : ''}.`]);
    items.push([x.blast.arrivalS, dur(x.blast.arrivalS), `<b>The air blast.</b> Winds near ${fx(x.blast.windMs, 0)} m/s (${fx(x.blast.windMs * 3.6, 0)} km/h)${rKm > 3000 ? ' — an order-of-magnitude figure this far out' : ''}.`]);
    items.sort((a, b) => a[0] - b[0]);
    $('chx-timeline').innerHTML = x.insideCrater
        ? '<li><b>0 s</b><span>This is inside the crater. The ground here is excavated or melted in the first seconds.</span></li>'
        : items.map(([, when, text]) => `<li><b>${when}</b><span>${text}</span></li>`).join('');
    drawEjecta(rKm);
}
function drawEjecta(rSel) {
    const W = 900, H = 250, m = { l: 60, r: 130, t: 14, b: 40 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const x = (r) => m.l + pw * Math.log(r / R_MIN) / Math.log(R_MAX / R_MIN);
    const y = (t) => m.t + ph * (1 - (Math.log10(t) + 3.3) / 5.3);            // 0.5 mm … 100 m
    let d = '';
    for (let i = 0; i <= 120; i++) {
        const r = R_MIN * (R_MAX / R_MIN) ** (i / 120), t = M.ejectaThickness(FWD.transientKm * 1000, r * 1000);
        if (t == null || t < 10 ** -3.3) continue;
        d += `${d ? 'L' : 'M'}${x(r).toFixed(1)} ${y(t).toFixed(1)}`;
    }
    const grid = [[100, '100 m'], [1, '1 m'], [0.01, '1 cm'], [0.001, '1 mm']].map(([t, lab]) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(t)}" y2="${y(t)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y(t) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${lab}</text>`).join('');
    const xt = [200, 500, 1000, 2000, 5000, 10000, 20000].map((r) => `<text x="${x(r)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${r.toLocaleString('en-US')}</text>`).join('');
    const dots = SITES.filter((s) => s.thicknessM != null).map((s) => {
        const pred = M.ejectaThickness(FWD.transientKm * 1000, s.rKm * 1000);
        const txt = `${s.name}\nmeasured ${fx(s.thicknessM * 100, 1)} cm · this law ${fx(pred * 100, 1)} cm\n${Math.round(s.rKm)} km away 66 million years ago${Math.abs(s.rKm - s.rTodayKm) > 5 ? ` (${Math.round(s.rTodayKm)} km today: the plate has moved)` : ' (same today: same plate)'}\n${s.verified ? 'thickness checked' : 'thickness from memory'}`;
        const whisk = s.hiM ? `<line x1="${x(s.rKm)}" x2="${x(s.rKm)}" y1="${y(s.hiM)}" y2="${y(Math.max(s.loM || s.thicknessM, 0.002))}" stroke="${INK2}" stroke-width="1.5"/>` : '';
        return `${whisk}<circle cx="${x(s.rKm)}" cy="${y(s.thicknessM)}" r="6.5" fill="${SURFACE}"/><circle cx="${x(s.rKm)}" cy="${y(s.thicknessM)}" r="4.5" fill="${INK}"/>
          <circle cx="${x(s.rKm)}" cy="${y(s.thicknessM)}" r="14" fill="transparent" data-tip="${esc(txt)}"/>
          <text x="${x(s.rKm) + (s.fit ? -9 : 9)}" y="${y(s.thicknessM) + (s.fit ? 17 : -8)}" fill="${INK2}" font-size="11" text-anchor="${s.fit ? 'end' : 'start'}">${esc(s.name.split(',')[0])}</text>`;      // each fitted site has a held-out one just beyond it: one label below left, one above right
    }).join('');
    const yd = y(O.DISTAL_LAYER.thicknessMm / 1000);
    $('chx-ejecta').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Thickness of the debris layer against distance from the crater">
      ${grid}${xt}<text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">distance from the crater, km</text>
      <line x1="${x(O.DISTAL_LAYER.beyondKm)}" x2="${m.l + pw}" y1="${yd}" y2="${yd}" stroke="${ORANGE}" stroke-width="2"/>
      <text x="${m.l + pw + 8}" y="${yd + 4}" fill="${INK2}" font-size="11">global layer, 3 mm</text>
      <path d="${d}" fill="none" stroke="${BLUE}" stroke-width="2"/>
      <text x="${m.l + pw + 8}" y="${m.t + 12}" fill="${INK2}" font-size="11">thrown-out rock</text><text x="${m.l + pw + 8}" y="${m.t + 26}" fill="${INK2}" font-size="11">(scaling law)</text>
      <line x1="${x(rSel)}" x2="${x(rSel)}" y1="${m.t}" y2="${m.t + ph}" stroke="rgba(255,255,255,.35)" stroke-dasharray="3 4"/>
      ${dots}</svg>`;
    $('chx-ejecta-note').textContent = 'Blue: debris thrown out along the ground-hugging blanket, thinning as the cube of distance. Orange: the fine layer that condensed from the vapour plume and settled everywhere, which the blanket law does not describe. White points are measured sections, plotted at today\'s distance from the crater — Haiti was closer 66 million years ago, which is part of why it sits above the curve.';
}

// ── step 3⅔: the tsunami ────────────────────────────────────────────────────
const TSU = { run: null, state: 'loading', sum: null };
const hm = (s) => (s == null ? '—' : s < 5400 ? `${Math.round(s / 60)} min` : `${fx(s / 3600, 1)} h`);
const metres = (m) => (m == null ? '—' : m >= 1000 ? `${fx(m / 1000, 1)} km` : m >= 20 ? `${Math.round(m / 10) * 10} m` : `${fx(m, 0)} m`);
function loadTsunami() {
    return fetch('data/chicxulub/tsunami-66.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((j) => { TSU.run = TS.decodeRun(j); TSU.sum = TSU.run.summary; TSU.state = 'loaded'; }, (e) => { TSU.state = 'failed'; console.warn('[chicxulub] tsunami run unavailable:', e?.message ?? e); })
        .finally(() => { renderTsunami(); window.__chicxulub.tsunami = { state: TSU.state, summary: TSU.sum }; });
}
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rampRgb = TS.WAVE_RAMP.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
function waveRgb(m) { const s = TS.waveShow(m), a = s < 0.5 ? rampRgb[0] : rampRgb[1], b = s < 0.5 ? rampRgb[1] : rampRgb[2], f = s < 0.5 ? s * 2 : s * 2 - 1; return a.map((x, i) => Math.round(x + (b[i] - x) * f)); }
function renderTsunami() {
    const local = SM.localTsunami(), e0 = local.runs.reduce((a, r) => a + r.energy0J, 0) / local.runs.length, sum = TSU.sum;
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    const tiles = [t(sci(e0) + ' J', 'in the wave at the hand-off', `${(e0 / FWD.energyJ * 100).toFixed(1)} % of the impact; ${sum ? `${Math.round(sum.energy30J / e0 * 100)} % of it left after 30 min of breaking` : 'the planet-wide run is loading'}`)];
    if (sum) tiles.push(
        t(metres(sum.oneHour.hiM), 'highest crest in the Gulf after one hour', `${metres(sum.oneHour.loM)}–${metres(sum.oneHour.hiM)} by direction`),
        t(metres(sum.nearCoastM.mid), 'against a typical coast of the Gulf', `${metres(sum.nearCoastM.lo)}–${metres(sum.nearCoastM.hi)} for most of them`),
        t(metres(sum.farCoastM.mid), 'against a typical coast an ocean away', `${metres(sum.farCoastM.lo)}–${metres(sum.farCoastM.hi)} for most; ${Math.round(sum.farCoastOver10)} % of them over 10 m`),
        t(hm(sum.farCoastArriveS.most), 'to reach nine far coasts in ten', `half of them within ${hm(sum.farCoastArriveS.mid)}; ${Math.round(sum.seaReachedPct)} % of the sea rose a metre or more`));
    else tiles.push(t('—', TSU.state === 'failed' ? 'the planet-wide run did not load' : 'loading the planet-wide run', 'the local wave below is computed in the page'));
    $('chx-tsu-tiles').innerHTML = tiles.join('');
    drawTsuProfile(local);
    drawTsuMap(); drawTsuChart(); renderTsuCheck(e0); renderRunUp();
    $('chx-tsu-note').innerHTML = `<b>What is computed.</b> For the first half hour the wave is a kilometre high in a sea a few kilometres deep, so it is run with the full nonlinear shallow-water equations along 120 lines out from the crater: it steepens into a bore, and the bore destroys energy. Its state at 30 minutes is then laid on a grid of the whole ocean (¼°, 75° S to 75° N) and run for 40 hours: the wave's speed follows the depth, so it bends over the sea floor, goes round continents, squeezes through straits and bounces off coasts. Both solvers are checked against closed-form cases and against each other. <b>What is not.</b> The first ten minutes (a sketch between two published points); <b>dispersion</b> (real waves this short trail off into a train and lose height faster, so far heights here lean high); the Earth's rotation; breaking after the first half hour; and, in the planet-wide run, flooding of land: there a coast is a wall, so "against a coast" is the water piled against that wall in a cell 28 km wide. The flooding itself is run separately, one line at a time: the table "On land" above. The width of the starting ring (50 km, read as full width at half height) is our reading of one phrase. <b>Sea floor and coasts:</b> Scotese &amp; Wright 2018, PALEOMAP PaleoDEM at the K–Pg boundary, known at 1° (CC BY 4.0). It is the map the globe above is drawn from, so the wave and the coasts are one. Within 2.5° of the crater the stage's own sea is used, blending into the map by 5°.`;
}
/** The run-up table (run-up.js, baked): the kernel's own bands; nothing is worked out here. */
function renderRunUp() {
    const ru = TSU.run?.runup, body = $('chx-tsu-runup').querySelector('tbody'), note = $('chx-tsu-runup-note');
    if (!ru) { body.innerHTML = `<tr><td colspan="6">${TSU.state === 'failed' ? 'The planet-wide run did not load, so there is no run-up to show.' : 'Loading…'}</td></tr>`; note.textContent = ''; return; }
    const rng = (o, f) => (o.mid === null ? '—' : `${f(o.mid)} <small>(${f(o.lo)}–${f(o.hi)})</small>`), kmf = (v) => `${Math.round(v).toLocaleString('en-US')} km`;
    body.innerHTML = RU.BANDS.map((b) => { const d = ru.bands[b.key]; return `<tr><td>${b.label}</td><td>${d.n}</td><td>${rng(d.runupM, metres)}</td><td>${rng(d.inlandKm, kmf)}</td><td>${rng(d.flowMs, (v) => `${Math.round(v)} m/s`)}</td><td>${d.clipped} of ${d.n}</td></tr>`; }).join('');
    const dry = ru.sites.filter((s) => !s.direct && !(s.runupM > 0)).length, driven = ru.sites.filter((s) => !s.direct), wet = driven.filter((s) => s.runupM > 0 && s.incidentM > 0);
    const amp = wet.map((s) => s.runupM / s.incidentM).sort((a, b) => a - b)[Math.floor(wet.length / 2)];
    note.innerHTML = `Each cell gives the typical line and, in brackets, the range most lines fall in. <b>How to read it.</b> The heights are the sturdier numbers: on the far coasts the water climbs to about ${amp ? amp.toFixed(1) : '2'} times the height of the wave that arrives, which is what a long wave does at any shore. The distances are only as good as the land: it is the PaleoDEM's, known every 1° (about 110 km), so a coastal plain is one or two points and its real slope, valleys and ridges are missing; distance goes as one over that slope. Where the water reached the end of the land on its line (another sea, or the 600 km the line is run for) the numbers are lower bounds. ${dry} of the ${driven.length} far lines stayed dry: the shore there rises too steeply in the PaleoDEM for half a metre of water to get onto land. One line knows nothing of water spreading sideways or funnelling up a valley; friction is one value for all land (Manning n = ${ru.settings.manningN}, chosen). The solver is held to two textbook run-up results in the page's tests (a solitary wave on a plane beach, a sine wave on a shelf and beach), both written from memory. On the map above, flooded land is drawn ${`<span style="display:inline-block;width:11px;height:11px;border-radius:2px;vertical-align:-1px;background:${SM.RUNUP_RAMP[0]}"></span>`} to ${`<span style="display:inline-block;width:11px;height:11px;border-radius:2px;vertical-align:-1px;background:${SM.RUNUP_RAMP[1]}"></span>`} (3 m to 300 m of run-up); the strips' length is the run's, their width is drawn. On the globe the flooded ground round the Gulf is painted darker, and each far line is a dot in the same colours.`;
}
function drawTsuProfile(local) {
    const Wd = 900, H = 250, m = { l: 56, r: 12, t: 26, b: 38 }, gap = 34, pw = (Wd - m.l - m.r - gap) / 2, ph = H - m.t - m.b;
    const n = local.runs.length, pick = [[Math.round(n * 45 / 360) % n, 'north-east: 2 km of water'], [Math.round(n * 225 / 360) % n, 'south-west: 100 m of water']];
    const times = [600, 1200, 1800, 2700, 3600], R0 = 100, R1 = 640, Y0 = -400, Y1 = 1600;
    const shade = (i) => `rgb(${[0, 1, 2].map((c) => Math.round(rampRgb[2][c] + (rampRgb[0][c] - rampRgb[2][c]) * i / (times.length - 1))).join(',')})`;
    let out = '';
    pick.forEach(([a, title], q) => {
        const x0 = m.l + q * (pw + gap), x = (r) => x0 + pw * (r - R0) / (R1 - R0), y = (v) => m.t + ph * (1 - (v - Y0) / (Y1 - Y0)), run = local.runs[a];
        out += [0, 500, 1000, 1500].map((v) => `<line x1="${x0}" x2="${x0 + pw}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? GRID : 'rgba(255,255,255,.3)'}"/>${q ? '' : `<text x="${x0 - 8}" y="${y(v) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${v ? v.toLocaleString('en-US') + ' m' : 'sea level'}</text>`}`).join('');
        out += [200, 300, 400, 500, 600].map((r) => `<text x="${x(r)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${r}</text>`).join('');
        out += `<text x="${x0 + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">distance from the crater, km</text><text x="${x0}" y="14" fill="${INK}" font-size="12" font-weight="700">${title}</text>`;
        times.forEach((tt, i) => {
            let d = '', pk = [0, -1e9];
            for (let r = R0 + 2; r <= R1 - 2; r += 2) { const v = TS.sampleLine(run, tt, r * 1000); if (v > pk[1]) pk = [r, v]; d += `${d ? 'L' : 'M'}${x(r).toFixed(1)} ${y(Math.max(Y0, Math.min(Y1, v))).toFixed(1)}`; }
            out += `<path d="${d}" fill="none" stroke="${shade(i)}" stroke-width="2"><title>${Math.round(tt / 60)} min after impact: crest ${Math.round(pk[1])} m at ${pk[0]} km</title></path>`;
            if (pk[1] > 30) out += `<text x="${x(pk[0])}" y="${y(Math.min(Y1, pk[1])) - 5}" fill="${INK2}" font-size="10" text-anchor="middle">${Math.round(tt / 60)} min</text>`;
        });
    });
    $('chx-tsu-profile').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Sea surface height against distance at 10, 20, 30, 45 and 60 minutes, north-east and south-west of the crater">${out}</svg>`;
}
const TSU_MAP = { size: 720, maxDeg: 176, isoS: 3 * 3600 };
function tsuCell(px, py) {
    const run = TSU.run; if (!run) return null;
    const c0 = TSU_MAP.size / 2, dx = px - c0, dy = c0 - py, d = Math.hypot(dx, dy) / (c0 - 6) * TSU_MAP.maxDeg;
    if (d >= TSU_MAP.maxDeg) return null;
    const b = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360, k = run.meta.crater66;
    const [lat, lon] = TS.destination(k.latDeg, k.lonDeg, d, b), c = TS.cellAt(run, lat, lon);
    return { d, b, c, lat, lon };
}
function drawTsuMap() {
    const cv = $('chx-tsu-canvas'), ctx = cv.getContext('2d'), N = TSU_MAP.size, run = TSU.run;
    ctx.fillStyle = SURFACE; ctx.fillRect(0, 0, N, N);
    if (!run) { ctx.fillStyle = MUTED; ctx.font = '14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(TSU.state === 'failed' ? 'The planet-wide run did not load.' : 'Loading the planet-wide run…', N / 2, N / 2); $('chx-tsu-key').textContent = ''; return; }
    const img = ctx.createImageData(N, N), px = img.data, iso = new Int16Array(N * N).fill(-1);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const q = tsuCell(x + 0.5, y + 0.5); if (!q) continue;
        const o = 4 * (y * N + x), c = q.c;
        let rgb;
        if (c < 0) rgb = [30, 32, 44];                                       // poleward of the run
        else if (!(run.depthM[c] > 0)) rgb = [86, 84, 72];
        else if (run.maxM[c] >= TS.WAVE_SHOW.loM) { rgb = waveRgb(run.maxM[c]); iso[y * N + x] = run.arriveS[c] < Infinity ? Math.floor(run.arriveS[c] / TSU_MAP.isoS) : 999; }
        else { const s = Math.min(1, run.depthM[c] / 5000); rgb = [14 + 8 * (1 - s), 26 + 22 * (1 - s), 48 + 30 * (1 - s)]; }
        px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2]; px[o + 3] = 255;
    }
    // where the front stood every three hours: a dark line wherever the arrival time crosses a multiple
    for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) {
        const a = iso[y * N + x]; if (a < 0 || a === 999) continue;
        const r = iso[y * N + x + 1], d = iso[(y + 1) * N + x];
        if ((r >= 0 && r !== 999 && r !== a) || (d >= 0 && d !== 999 && d !== a)) { const o = 4 * (y * N + x); px[o] = px[o] * 0.35; px[o + 1] = px[o + 1] * 0.35; px[o + 2] = px[o + 2] * 0.4; }
    }
    ctx.putImageData(img, 0, 0);
    const c0 = N / 2, sc = (c0 - 6) / TSU_MAP.maxDeg;
    ctx.strokeStyle = 'rgba(255,255,255,.2)'; ctx.fillStyle = INK2; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left';
    for (const km of [5000, 10000, 15000]) { const r = km * 1000 / TS.DEG_M * sc; ctx.beginPath(); ctx.arc(c0, c0, r, 0, 2 * Math.PI); ctx.stroke(); ctx.fillText(`${km.toLocaleString('en-US')} km`, c0 + 4, c0 - r - 3); }
    // the flooded land: one stroke per run-up line, from the old shore to where the water stopped (length true; width drawn)
    if (run.runup) {
        const at = (d, b) => [c0 + d * sc * Math.sin(b * Math.PI / 180), c0 - d * sc * Math.cos(b * Math.PI / 180)], lo = hexRgb(SM.RUNUP_RAMP[0]), hi = hexRgb(SM.RUNUP_RAMP[1]);
        ctx.lineCap = 'round';
        for (const s of run.runup.sites) {
            if (!(s.runupM > 0)) continue;
            const k = SM.runupShow(s.runupM), [x0, y0] = at(s.d0, s.b0), [x1, y1] = at(s.d1, s.b1);
            ctx.strokeStyle = `rgb(${lo.map((v, i) => Math.round(v + (hi[i] - v) * k)).join(',')})`; ctx.lineWidth = s.direct ? 2 : 3.5;
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(Math.hypot(x1 - x0, y1 - y0) < 1.5 ? x0 + 1.5 : x1, y1); ctx.stroke();
        }
    }
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(c0, c0, 3, 0, 2 * Math.PI); ctx.fill(); ctx.fillText('crater', c0 + 6, c0 + 4); ctx.textAlign = 'center'; ctx.fillStyle = INK2; ctx.fillText('north (66 Ma)', c0, 14);
    const box = (rgb) => `<span style="display:inline-block;width:11px;height:11px;border-radius:2px;vertical-align:-1px;background:rgb(${rgb.join(',')})"></span>`;
    $('chx-tsu-key').innerHTML = `Highest water: ${[1, 3, 10, 30, 100, 300, 1000].map((m) => `${box(waveRgb(m))} ${metres(m)}`).join(' &nbsp; ')} &nbsp;·&nbsp; ${box([86, 84, 72])} land &nbsp; ${box([16, 30, 54])} sea that rose less than 1 m &nbsp; ${box([30, 32, 44])} beyond 75°, not run. Dark lines: where the front stood every 3 hours. Colour is on a log scale (display).`;
}
function drawTsuChart() {
    const run = TSU.run;
    if (!run) { $('chx-tsu-chart').innerHTML = ''; return; }
    const Wd = 900, H = 280, m = { l: 60, r: 16, t: 14, b: 40 }, pw = Wd - m.l - m.r, ph = H - m.t - m.b, X0 = 200, X1 = 12000, Y0 = 0.3, Y1 = 3000;
    const x = (km) => m.l + pw * Math.log(km / X0) / Math.log(X1 / X0), y = (v) => m.t + ph * (1 - Math.log(Math.max(Y0, Math.min(Y1, v)) / Y0) / Math.log(Y1 / Y0));
    let out = [1, 10, 100, 1000].map((v) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y(v) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${metres(v)}</text>`).join('');
    out += [200, 500, 1000, 2000, 5000, 10000].map((km) => `<text x="${x(km)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${km.toLocaleString('en-US')}</text>`).join('') + `<text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">distance from the crater, km</text>`;
    let d = ''; for (let i = 0; i <= 80; i++) { const km = X0 * (X1 / X0) ** (i / 80), v = M.tsunamiAt(km * 1000).heightM; d += `${d ? 'L' : 'M'}${x(km).toFixed(1)} ${y(v).toFixed(1)}`; }
    out += `<path d="${d}" fill="none" stroke="${INK2}" stroke-width="1.5" stroke-dasharray="5 5"/><text x="${x(7000)}" y="${y(M.tsunamiAt(7e6).heightM) - 8}" fill="${INK2}" font-size="11" text-anchor="middle">Step 3's rule: 1 ⁄ distance</text>`;
    const pts = run.decay.filter((b) => b.km >= X0 && b.km <= X1 && b.mid > 0);
    const band = pts.map((b, i) => `${i ? 'L' : 'M'}${x(b.km).toFixed(1)} ${y(b.hi).toFixed(1)}`).join('') + pts.slice().reverse().map((b) => `L${x(b.km).toFixed(1)} ${y(b.lo).toFixed(1)}`).join('') + 'Z';
    out += `<path d="${band}" fill="${BLUE}" opacity=".22"/><path d="${pts.map((b, i) => `${i ? 'L' : 'M'}${x(b.km).toFixed(1)} ${y(b.mid).toFixed(1)}`).join('')}" fill="none" stroke="${BLUE}" stroke-width="2"/>`;
    out += pts.map((b) => `<circle cx="${x(b.km)}" cy="${y(b.mid)}" r="9" fill="transparent" data-tip="${esc(`${b.km.toLocaleString('en-US')} km out, open sea deeper than 1 km\nhighest water: typically ${metres(b.mid)}\n(${metres(b.lo)}–${metres(b.hi)} for most of it)`)}"/>`).join('');
    const lab = pts[Math.min(pts.length - 1, 6)];
    if (lab) out += `<text x="${x(lab.km)}" y="${y(lab.lo) + 16}" fill="${INK}" font-size="11" text-anchor="middle">this run: typical (line) and most of the open sea (band)</text>`;
    out += `<circle cx="${x(220)}" cy="${y(1500)}" r="5" fill="${SURFACE}" stroke="${INK}" stroke-width="2"><title>The published hand-off: 1.5 km at 220 km, 10 minutes after impact</title></circle><text x="${x(220) + 9}" y="${y(1500) - 6}" fill="${INK2}" font-size="11">published hand-off</text>`;
    $('chx-tsu-chart').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Highest water in the open sea against distance from the crater, with the 1 over distance rule">${out}</svg>`;
}
function renderTsuCheck(e0) {
    const sum = TSU.sum, P = O.TSUNAMI, rows = [];
    rows.push(['Energy, as a multiple of the 2004 Indian Ocean tsunami', `${Math.round(e0 / TS.TSUNAMI_2004_J.value / 1000).toLocaleString('en-US')},000× at 10 min${sum ? `; ${Math.round(sum.energy30J / TS.TSUNAMI_2004_J.value / 1000).toLocaleString('en-US')},000× at 30 min` : ''}`, `up to ${P.energyVs2004.value.toLocaleString('en-US')}×`,
        'More here. A ring 1.5 km high and 50 km wide holds the first figure whatever happens later, so either "50 km wide" means something narrower than we read, or the 2004 figure we divide by (4.2 × 10¹⁵ J, from memory) is not theirs. Not tuned.']);
    if (sum) {
        rows.push(['Open-sea crest in the Gulf after one hour', `${metres(sum.oneHour.loM)}–${metres(sum.oneHour.hiM)}`, `more than ${P.gulfOneHourM.lo} m (one press release) or ${P.gulfOneHourM.hi} m (another)`, sum.oneHour.hiM > P.gulfOneHourM.lo ? 'Agrees in size.' : 'Lower here.']);
        rows.push(['Water against coasts an ocean away', `${metres(sum.farCoastM.lo)}–${metres(sum.farCoastM.hi)}; ${Math.round(sum.farCoastOver10)} % over 10 m`, `more than ${P.farCoastsM.lo} m on most North Atlantic and South Pacific coasts`, sum.farCoastOver10 >= 50 ? 'Agrees: most far coasts over 10 m.' : 'Fewer far coasts reach 10 m here; our far coasts include every ocean, theirs two.']);
        rows.push(['Fastest flow near those coasts', `${fx(sum.farCoastFlowMs.lo, 1)}–${fx(sum.farCoastFlowMs.hi, 1)} m/s`, `more than ${P.coastFlowMs.lo} m/s`, sum.farCoastFlowMs.mid > P.coastFlowMs.lo ? 'Agrees: fast enough to strip sea-floor sediment.' : 'Slower here on a typical coast.']);
    }
    $('chx-tsu-check').querySelector('tbody').innerHTML = rows.map((r) => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('');
}
const bearingWord = (b) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(b / 45) % 8];
$('chx-tsu-canvas').addEventListener('mousemove', (ev) => {
    const cv = ev.currentTarget, b = cv.getBoundingClientRect(), q = tsuCell((ev.clientX - b.left) / b.width * TSU_MAP.size, (ev.clientY - b.top) / b.height * TSU_MAP.size), run = TSU.run;
    if (!q) { tip.hidden = true; return; }
    const km = Math.round(q.d * TS.DEG_M / 1e4) * 10, c = q.c;
    const what = c < 0 ? 'beyond 75°: not run' : !(run.depthM[c] > 0) ? 'land' : `sea ${Math.round(run.depthM[c] / 50) * 50} m deep\n${run.maxM[c] >= 0.5 ? `highest water ${metres(run.maxM[c])}` : 'rose less than half a metre'}${run.arriveS[c] < Infinity ? `, first rose a metre ${hm(run.arriveS[c])} after impact` : ''}${run.speedMs[c] > 0.05 ? `\nfastest flow ${fx(run.speedMs[c], 1)} m/s` : ''}`;
    showTip(`${km.toLocaleString('en-US')} km ${bearingWord(q.b)} of the crater\n${what}`, ev.clientX, ev.clientY);
});
$('chx-tsu-canvas').addEventListener('mouseleave', () => { tip.hidden = true; });

// ── step 3½: the earthquake and the volcanoes ───────────────────────────────
// The PREM travel-time table costs ~0.4 s to build, once (the clock marks need it at load).
let QB = null;
function quakeBundle() {
    if (QB) return QB;
    const assess = V.volcanismAssessment(FWD, { sourceDurationS: TL.formS }), q = assess.quake;
    const named = { 'el-mimbral': 'El Mimbral, NE Mexico', beloc: 'Beloc, Haiti', raton: 'Raton Basin, USA', tanis: 'Tanis, North Dakota', deccan: 'Deccan Traps, India' };
    const places = Object.entries(named).map(([key, name]) => ({ key, name, rKm: PALEO_SITES[key].distance66Km, bearingDeg: PALEO_SITES[key].bearing66Deg }))
        .concat([{ key: 'antipode', name: 'The antipode (the far side)', rKm: Q.HALF_CIRCUMFERENCE_KM, bearingDeg: 0 }])
        .map((p) => ({ ...p, w: q.at(p.rKm), debrisS: M.ballisticFlight(p.rKm * 1000)?.timeS ?? null }));
    return (QB = { assess, q, places });
}
const mag = (x) => x.toFixed(1);
// ── Step 3¾: the air and the dust (atmosphere.js) ───────────────────────────
function renderAir() {
    const inp = FWD.input, e = AT.entryPassage({ diameterM: inp.diameterKm * 1000, density: inp.density, speed: inp.speedKms * 1000, angleDeg: inp.angleDeg });
    const cap = AT.tangentCap(), dm = AT.dustModel(), Y = SM.YEAR_S;
    const vSpace = AT.speedToReach(AT.SPACE_M), fSpace = AT.ejectaAboveSpeed(TL.transientRadiusKm, vSpace), fEsc = AT.ejectaAboveSpeed(TL.transientRadiusKm, M.V_ESC);
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    $('chx-air-tiles').innerHTML = [
        t(`${fx(e.crossingS, 1)} s`, 'to cross the air', `from 100 km to the ground at ${fx(inp.speedKms, 0)} km/s`),
        t(`${fx(e.speedLostMs, 0)} m/s`, 'speed the air took off it', `${(e.energyShare * 100).toFixed(2)} % of its energy, into ${sci(e.sweptAirKg)} kg of air`),
        t(`${fx(cap.escapeEnergyJ / FWD.energyJ * 100, 0)} %`, 'of the impact to throw off the air above the horizon', `${sci(cap.capKg)} kg, ${(cap.share * 100).toFixed(2)} % of the atmosphere`),
        t(`${fx(fSpace * 100, 1)} %`, 'of the rock thrown out reached space', `faster than ${fx(vSpace / 1000, 1)} km/s; ${fx(fEsc * 100, 2)} % faster than escape`),
        t(`${fx(dm.darkEndS / Y, 1)} yr`, 'of darkness from the dust alone', `settling only; Senel et al. 2023: almost 2 yr`),
    ].join('');
    drawDust(dm);
    $('chx-air-note').textContent = `The air hardly slowed it: about ${fx(e.speedLostMs, 0)} m/s out of ${fx(inp.speedKms, 0)} km/s. But every kilogram of air it shoved aside took up about ${fx(e.specificEnergyJkg / 1e6, 0)} MJ, ${Math.round(e.specificEnergyJkg / 4.184e6)} times what a kilogram of TNT releases. That left a tunnel of hot, thin air as wide as the rock, from space to the sea, and the vapour plume vented up it (the stage draws this as a sketch). The most air an impact can throw off is the air above the horizon at the impact point: ${sci(cap.capKg)} kg. Sending all of it to escape speed would take ${fx(cap.escapeEnergyJ / FWD.energyJ * 100, 0)} % of the impact's energy, and Vickery & Melosh's minimum for blow-off, ~${AT.BLOWOFF.minSpeedKms} km/s, is above this impact's ${fx(inp.speedKms, 0)} km/s. Their simulation of a K–Pg-size impact let at most ~7 % of the vapour and air escape, so the atmosphere lost a little air but was not stripped. The dust is what mattered: ${sci(AT.DUST.massKg * 1000)} g spread round the world is an optical depth of about ${Math.round(dm.tau0).toLocaleString('en-US')} — utter darkness. How long it stayed dark does not depend on that mass: a hundred times more or less dust changes it by under 5 %. It is set by how long the finest grains take to fall through the lower stratosphere, ${fx(dm.darkEndS / Y, 1)} years here, against the almost 2 years Senel et al. found with a full climate model. That agreement is a check, not a fit. But settling alone clears the sky by ${fx(dm.clearS / Y, 1)} years, while they found dust lingering for ~15 years: mixing, and sunlight heating the dark grains so they rise, keep the finest dust up far longer than falling alone allows. That part is not modelled here.`;
}
function drawDust(dm) {
    const Y = SM.YEAR_S, Wd = 900, H1 = 200, H2 = 130, gap = 26, m = { l: 64, r: 30, t: 14, b: 40 }, pw = Wd - m.l - m.r, H = m.t + H1 + gap + H2 + m.b;
    const TMAX = 3;
    const x = (yr) => m.l + pw * yr / TMAX;
    const y1 = (f) => m.t + H1 * (1 - f);
    const y2 = (lg) => m.t + H1 + gap + H2 * (1 - (lg + 4) / 4);       // log10 light, 10⁻⁴ … 1
    const pick = [0, Math.floor(dm.bins.length / 2), dm.bins.length - 1], cols = [AQUA, BLUE, ORANGE];
    let paths = '';
    pick.forEach((k, j) => {
        const b = dm.bins[k]; let d = '';
        for (let i = 0; i <= 240; i++) { const yr = TMAX * i / 240; d += `${i ? 'L' : 'M'}${x(yr).toFixed(1)} ${y1(dm.remaining(b, yr * Y)).toFixed(1)}`; }
        paths += `<path d="${d}" fill="none" stroke="${cols[j]}" stroke-width="2.2"/>`;
    });
    let dl = '';
    for (let i = 0; i <= 300; i++) { const yr = TMAX * i / 300, L = Math.max(1e-4, dm.lightAt(yr * Y)); dl += `${i ? 'L' : 'M'}${x(yr).toFixed(1)} ${y2(Math.log10(L)).toFixed(1)}`; }
    const g1 = [0, 0.5, 1].map((f) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y1(f)}" y2="${y1(f)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y1(f) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${f * 100} %</text>`).join('');
    const g2 = [-4, -2, 0].map((lg) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y2(lg)}" y2="${y2(lg)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y2(lg) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${['≤ 0.01 %', '1 %', '100 %'][(lg + 4) / 2]}</text>`).join('');
    const xt = [0, 0.5, 1, 1.5, 2, 2.5, 3].map((yr) => `<text x="${x(yr)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${yr}</text>`).join('');
    const dark = `<line x1="${m.l}" x2="${m.l + pw}" y1="${y2(-2)}" y2="${y2(-2)}" stroke="${INK2}" stroke-dasharray="5 4"/><text x="${m.l + pw - 4}" y="${y2(-2) - 6}" fill="${INK2}" font-size="11" text-anchor="end">too dark for plants to grow</text>`;
    const senel = `<line x1="${x(620 / 365.25)}" x2="${x(620 / 365.25)}" y1="${m.t}" y2="${m.t + H1 + gap + H2}" stroke="${INK2}" stroke-width="1" stroke-dasharray="2 4"/><text x="${x(620 / 365.25) + 6}" y="${m.t + 12}" fill="${INK2}" font-size="11">Senel et al.: ~620 days dark</text>`;
    $('chx-dust').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Share of the dust still in the air, by grain size, and the sunlight reaching the ground, over three years">
      ${g1}${g2}${xt}${senel}${dark}
      <text x="${m.l}" y="${m.t - 2}" fill="${INK2}" font-size="11">dust still up</text>
      <text x="${m.l}" y="${m.t + H1 + gap - 4}" fill="${INK2}" font-size="11">sunlight reaching the ground (log scale)</text>
      ${paths}<path d="${dl}" fill="none" stroke="${INK}" stroke-width="2"/>
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">years after the impact</text></svg>`;
    $('chx-dust-legend').innerHTML = pick.map((k, j) => `<span><i class="line" style="background:${cols[j]}"></i>${fx(dm.bins[k].diameterUm, 1)} µm grains</span>`).join('') + `<span><i class="line" style="background:${INK}"></i>sunlight, from all the dust</span>`;
}

// ── the dust in the air over time (dust-column.js) ──────────────────────────
// ONE time axis for the maps and the lofting chart: soft-log, 0 → 20 years, so the first weeks get room
const COL = { run: null, loft: null, T0: 10 * 86400, TMAX: 20 * SM.YEAR_S, ZMAX: 70 };
const colX = (t, x0, w) => x0 + w * Math.log1p(Math.max(0, t) / COL.T0) / Math.log1p(COL.TMAX / COL.T0);
const colT = (px, x0, w) => COL.T0 * Math.expm1(Math.max(0, Math.min(1, (px - x0) / w)) * Math.log1p(COL.TMAX / COL.T0));
const COL_TICKS = [[86400 * 7, '1 wk'], [86400 * 30.4, '1 mo'], [SM.YEAR_S / 4, '3 mo'], [SM.YEAR_S, '1 yr'], [3 * SM.YEAR_S, '3 yr'], [10 * SM.YEAR_S, '10 yr'], [20 * SM.YEAR_S, '20 yr']];
const tDur = (t) => t < 86400 * 60 ? `${Math.round(t / 86400)} days` : t < SM.YEAR_S * 2 ? `${(t / SM.YEAR_S * 12).toFixed(0)} months` : `${(t / SM.YEAR_S).toFixed(1)} years`;
/** Sequential ramp from the panel surface to one hue (one hue per map: magnitude, never identity). */
const ramp = (to) => { const a = [10, 14, 30], b = to; return (f) => { f = Math.max(0, Math.min(1, f)); const g = f ** 0.85; return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * g)); }; };
const DUST_RAMP = ramp([236, 214, 168]), HEAT_RAMP = ramp([255, 132, 72]);
const DUST_DEC = 5;                    // decades of dust density shown
const CM = { Wd: 900, l: 54, r: 16, t: 24, h: 150, gap: 40, b: 38 };
function columnRun() {
    if (!COL.run) COL.run = DC.runColumn({ sample: 1 });
    return COL.run;
}
function renderColumn() {
    const r = columnRun(), Y = SM.YEAR_S, still = AT.dustModel();
    const pk = r.peakDT.reduce((a, b) => Math.max(a, b), 0), pkI = r.peakDT.indexOf(pk);
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    $('chx-col-tiles').innerHTML = [
        t(`${fx(r.darkEndS / Y, 1)} yr`, 'too dark for plants', `with mixing and rain; ${fx(still.darkEndS / Y, 1)} yr falling alone`),
        t(`${fx(r.clearS / Y, 1)} yr`, 'until the sky clears', `optical depth below 0.1`),
        t(`+${fx(pk, 0)} °C`, 'warmest the stratosphere got', `at ${fx(r.peakDTKm[pkI], 0)} km, ${tDur(r.t[pkI])} after`),
        t(`${fx(r.rained.at(-1) * 100, 1)} %`, 'washed out by rain', `once mixed below 15 km; ${fx(r.fallen.at(-1) * 100, 1)} % fell to the ground`),
    ].join('');
    drawColumnMap(r);
    drawProfile();
    W.stage?.setDust(r);
    $('chx-col-legend').innerHTML = `<span><i class="line" style="background:${INK}"></i>dust's mean height</span><span><i class="line" style="background:${INK2};height:0;border-top:2px dashed ${INK2}"></i>tropopause (15 km): below it rain washes the dust out</span><span><i class="line" style="background:${BLUE}"></i>the time on the slider</span>`;
    // lofting cases off the main thread (a second or two each); inline after first paint if no Worker
    const cases = [0.1, 0.3];
    const done = (list) => { COL.loft = list; drawLoft(); };
    try {
        const wk = new Worker(new URL('./chicxulub/dust-worker.js', import.meta.url), { type: 'module' });
        const got = [];
        wk.onmessage = (e) => { if (!e.data.ok) { wk.terminate(); return; } got[e.data.id] = { loft: cases[e.data.id], ...e.data.r }; if (got.filter(Boolean).length === cases.length) { wk.terminate(); done(got); } };
        wk.onerror = () => { wk.terminate(); setTimeout(() => done(cases.map((loft) => ({ loft, ...DC.runColumn({ loft, dtDays: 2 }) }))), 50); };
        cases.forEach((loft, id) => wk.postMessage({ id, opts: { loft, dtDays: 2 } }));
    } catch { setTimeout(() => done(cases.map((loft) => ({ loft, ...DC.runColumn({ loft, dtDays: 2 }) }))), 50); }
    drawLoft();
    $('chx-col-note').textContent = `What the air does to the dust, measured with nothing tuned. Within weeks the biggest grains are gone and the layer has sunk from 20–60 km to below 40. Mixing then spreads the finest grains through the stratosphere, which slows their way out: the sky stays too dark for plants for ${fx(r.darkEndS / Y, 1)} years against ${fx(still.darkEndS / Y, 1)} falling alone, and longer than the ~620 days Senel et al. found. Almost all the dust leaves by rain, once eddies have carried it down past the tropopause. What the dust does to the air: it soaks up about ${fx(DC.S0 / 4 * (1 - DC.OPTICS.omega), 0)} W/m² of sunlight, and while it is thick it stops all of it in its top few kilometres. That warms the stratosphere by up to ${fx(pk, 0)} °C, much less than you might expect, because a thick layer of dust radiates the heat straight back out (without that, the check shows the warming would be several times larger). The warm layer follows the dust down. Even so, the sky clears after about ${fx(r.clearS / Y, 1)} years, not the ~15 years of lingering dust Senel et al. found.`;
}
function drawColumnMap(r) {
    const { Wd, l, t: top, h, gap, b } = CM, pw = Wd - l - CM.r, H = top + 2 * h + gap + b;
    const W = 360, R = COL.ZMAX, N = r.zc.length, dzKm = r.zc[1] - r.zc[0];
    const cv = document.createElement('canvas'); cv.width = W; cv.height = 2 * R;
    const g = cv.getContext('2d'), img = g.createImageData(W, 2 * R);
    let dmax = 0; for (const c of r.dust) for (const x of c) if (x > dmax) dmax = x;
    const pkAll = r.peakDT.reduce((a, x) => Math.max(a, x), 0) || 1;
    for (let i = 0; i < W; i++) {
        const tt = colT(l + pw * (i + 0.5) / W, l, pw), k = r.indexAt(tt), c = r.dust[k], dT = r.dT[k];
        for (let j = 0; j < R; j++) {
            const z = R - 1 - j, cell = Math.min(N - 1, Math.floor(z / dzKm));
            const dl = c[cell] > 0 ? 1 + Math.log10(c[cell] / dmax) / DUST_DEC : 0;
            const c1 = DUST_RAMP(dl), c2 = HEAT_RAMP(dT[cell] / pkAll);
            for (const [row, col] of [[j, c1], [R + j, c2]]) { const o = (row * W + i) * 4; img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255; }
        }
    }
    g.putImageData(img, 0, 0);
    const url = cv.toDataURL();
    const y = (z, p) => top + p * (h + gap) + h * (1 - z / R);
    const xs = (tt) => colX(tt, l, pw);
    let cen = '';
    r.t.forEach((tt, i) => { if (i % 3 && i < r.t.length - 1) return; if (r.aloft[i] < 1e-4) return; cen += `${cen ? 'L' : 'M'}${xs(Math.max(tt, 1)).toFixed(1)} ${y(r.centroidKm[i], 0).toFixed(1)}`; });
    const panel = (p, title) => `<image href="${url}" x="${l}" y="${top + p * (h + gap)}" width="${pw}" height="${h}" preserveAspectRatio="none" style="image-rendering:pixelated" clip-path="url(#chx-cm${p})"/>
      <clipPath id="chx-cm${p}"><rect x="${l}" y="${top + p * (h + gap)}" width="${pw}" height="${h}"/></clipPath>
      ${[0, 20, 40, 60].map((z) => `<text x="${l - 8}" y="${y(z, p) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${z} km</text>`).join('')}
      <line x1="${l}" x2="${l + pw}" y1="${y(15, p)}" y2="${y(15, p)}" stroke="${INK2}" stroke-dasharray="5 4" stroke-width="1.2"/>
      <text x="${l + 4}" y="${top + p * (h + gap) - 4}" fill="${INK2}" font-size="11">${title}</text>`;
    const xt = COL_TICKS.map(([tt, lab]) => `<line x1="${xs(tt)}" x2="${xs(tt)}" y1="${top + 2 * h + gap}" y2="${top + 2 * h + gap + 4}" stroke="${MUTED}"/><text x="${xs(tt)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${lab}</text>`).join('');
    const keyW = 120, kx = Wd - CM.r - keyW;
    const key = (p, f, lab0, lab1) => { let s = ''; for (let i = 0; i < 24; i++) { const c = f(i / 23); s += `<rect x="${kx + i * keyW / 24}" y="${top + p * (h + gap) - 13}" width="${keyW / 24 + 0.5}" height="7" fill="rgb(${c})"/>`; } return s + `<text x="${kx - 5}" y="${top + p * (h + gap) - 6}" fill="${MUTED}" font-size="10" text-anchor="end">${lab0}</text><text x="${kx + keyW}" y="${top + p * (h + gap) - 17}" fill="${MUTED}" font-size="10" text-anchor="end">${lab1}</text>`; };
    const dmaxMg = dmax / (dzKm * 1000) * 1e6;
    $('chx-col-map').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Height against time: the dust's density, and how much it warmed the air, over 20 years">
      ${panel(0, 'dust in the air')}${panel(1, 'how much the dust warmed the air')}
      ${key(0, DUST_RAMP, `${sci(dmaxMg * 10 ** -DUST_DEC)}`, `${sci(dmaxMg)} mg/m³`)}${key(1, HEAT_RAMP, '0', `+${fx(pkAll, 0)} °C`)}
      <path d="${cen}" fill="none" stroke="${INK}" stroke-width="2"/>
      ${xt}<text x="${l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">time after the impact (stretched: the first weeks get room)</text>
      <line id="chx-col-now" x1="0" x2="0" y1="${top}" y2="${top + 2 * h + gap}" stroke="${BLUE}" stroke-width="2" visibility="hidden"/>
      <rect id="chx-col-hit" x="${l}" y="${top}" width="${pw}" height="${2 * h + gap}" fill="transparent"/></svg>`;
    // the raster holds both maps (dust on top, warming below): each panel shows its half through its clip
    const ims = $('chx-col-map').querySelectorAll('image');
    ims[0].setAttribute('height', String(2 * h)); ims[1].setAttribute('height', String(2 * h)); ims[1].setAttribute('y', String(top + (h + gap) - h));
    const svg = $('chx-col-map').querySelector('svg'), hit = $('chx-col-hit');
    hit.addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const tt = colT(q.x, l, pw), k = r.indexAt(tt), lower = q.y > top + h + gap / 2;
        const z = Math.max(0, Math.min(R - 0.01, R * (1 - (q.y - top - (lower ? h + gap : 0)) / h))), cell = Math.floor(z / dzKm);
        const dens = r.dust[k][cell] / (dzKm * 1000) * 1e6;
        $('chx-col-read').textContent = `${tDur(r.t[k])} after, ${z.toFixed(0)} km up: dust ${dens > 1e-6 ? `${sci(dens)} mg/m³` : 'none'}, air ${r.dT[k][cell] > 0.05 ? `+${r.dT[k][cell].toFixed(1)} °C` : 'not warmed'}; sky optical depth ${fx(r.tau[k], r.tau[k] < 10 ? 2 : 0)}, mean height ${fx(r.centroidKm[k], 1)} km`;
    });
}
/** The profile at the slider's time: dust density, and the air's temperature with and without the dust. */
function drawProfile() {
    const r = COL.run; if (!r || !$('chx-col-prof')) return;
    const tt = W.t, k = r.indexAt(tt), live = tt > 0;
    const Wd = 340, H = CM.t + 2 * CM.h + CM.gap + CM.b, top = CM.t, ph = 2 * CM.h + CM.gap, l = 40, gapX = 18, pw = (Wd - l - 10 - gapX) / 2, R = COL.ZMAX, dzKm = r.zc[1] - r.zc[0];
    const y = (z) => top + ph * (1 - z / R);
    // dust: log density over DUST_DEC+1 decades below the run's own peak
    let dmax = 0; for (const c of r.dust) for (const x of c) if (x > dmax) dmax = x;
    const xd = (c) => l + pw * Math.max(0, 1 + Math.log10(Math.max(c, 1e-300) / dmax) / (DUST_DEC + 1));
    const T0 = (z) => DC.stdTemp(z).T, tLo = 170, tHi = 310, xT = (T) => l + pw + gapX + pw * (T - tLo) / (tHi - tLo);
    let dP = '', tP = '', t0P = '';
    for (let j = 0; j < R / dzKm; j++) {
        const z = r.zc[j], c = live ? r.dust[k][j] : 0, dT = live ? r.dT[k][j] : 0;
        dP += `${j ? 'L' : 'M'}${xd(c).toFixed(1)} ${y(z).toFixed(1)}`;
        t0P += `${j ? 'L' : 'M'}${xT(T0(z)).toFixed(1)} ${y(z).toFixed(1)}`;
        tP += `${j ? 'L' : 'M'}${xT(T0(z) + dT).toFixed(1)} ${y(z).toFixed(1)}`;
    }
    const grid = [0, 20, 40, 60].map((z) => `<line x1="${l}" x2="${Wd - 10}" y1="${y(z)}" y2="${y(z)}" stroke="${GRID}"/><text x="${l - 6}" y="${y(z) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${z} km</text>`).join('');
    const tropo = `<line x1="${l}" x2="${Wd - 10}" y1="${y(15)}" y2="${y(15)}" stroke="${INK2}" stroke-dasharray="5 4"/>`;
    const xtT = [183, 243, 293].map((T) => `<text x="${xT(T)}" y="${H - 20}" fill="${MUTED}" font-size="10" text-anchor="middle">${T - 273} °C</text>`).join('');
    const head = live ? `${tDur(tt)} after` : 'before the impact';
    $('chx-col-prof').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="The column at the slider's time: dust by height, and the air's temperature with and without the dust">
      ${grid}${tropo}
      <text x="${l}" y="${top - 4}" fill="${INK2}" font-size="11">${head}</text>
      <text x="${l + pw / 2}" y="${H - 20}" fill="${MUTED}" font-size="10" text-anchor="middle">dust (log)</text>
      <path d="${dP}" fill="none" stroke="rgb(${DUST_RAMP(1)})" stroke-width="2"/>
      <path d="${t0P}" fill="none" stroke="${INK2}" stroke-width="1.5" stroke-dasharray="4 3"/>
      <path d="${tP}" fill="none" stroke="rgb(${HEAT_RAMP(1)})" stroke-width="2"/>
      ${xtT}<text x="${l + pw + gapX + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="10" text-anchor="middle">air temperature</text>
      <text x="${l + pw + gapX}" y="${top - 16}" fill="${INK2}" font-size="10">dashed: without dust</text>
      <text x="${l + pw + gapX}" y="${top - 4}" fill="rgb(${HEAT_RAMP(1)})" font-size="10">solid: with it</text></svg>`;
    const now = $('chx-col-now');
    if (now) { const x = colX(tt, CM.l, CM.Wd - CM.l - CM.r); now.setAttribute('x1', x); now.setAttribute('x2', x); now.setAttribute('visibility', live && tt <= COL.TMAX ? 'visible' : 'hidden'); }
}
/** Sunlight on the ground over 20 years: falling alone, the column, and the column with 10 % / 30 % of the heat going into rising. */
function drawLoft() {
    const r = COL.run, still = AT.dustModel(), Y = SM.YEAR_S;
    const Wd = 900, m = { l: 64, r: 120, t: 14, b: 40 }, ph = 230, H = m.t + ph + m.b, pw = Wd - m.l - m.r;
    const x = (tt) => colX(tt, m.l, pw), y = (L) => m.t + ph * (1 - (Math.log10(Math.max(1e-4, L)) + 4) / 4);
    const series = [
        { id: 'fall', name: 'falling alone', col: INK2, dash: '5 4', at: (tt) => still.lightAt(tt), dark: still.darkEndS },
        { id: 'col', name: 'mixing + rain, all heat warms the air', col: AQUA, at: (tt) => r.lightAt(tt), dark: r.darkEndS, clear: r.clearS },
    ];
    const cols = { 0.1: BLUE, 0.3: ORANGE };
    for (const c of COL.loft ?? []) series.push({ id: `loft${c.loft}`, name: `${c.loft * 100} % of the heat into rising`, col: cols[c.loft], at: (tt) => interpS(c.t, c.light, tt), dark: c.darkEndS, clear: c.clearS });
    const path = (s) => { let d = ''; for (let i = 0; i <= 400; i++) { const tt = colT(m.l + pw * i / 400, m.l, pw); d += `${i ? 'L' : 'M'}${x(tt).toFixed(1)} ${y(s.at(tt)).toFixed(1)}`; } return d; };
    const grid = [-4, -2, 0].map((lg) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(10 ** lg)}" y2="${y(10 ** lg)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y(10 ** lg) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${['≤ 0.01 %', '1 %', '100 %'][(lg + 4) / 2]}</text>`).join('');
    const xt = COL_TICKS.map(([tt, lab]) => `<text x="${x(tt)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${lab}</text>`).join('');
    const mark = (tt, lab, dy) => `<line x1="${x(tt)}" x2="${x(tt)}" y1="${m.t}" y2="${m.t + ph}" stroke="${INK2}" stroke-dasharray="2 4"/><text x="${x(tt) + 5}" y="${m.t + dy}" fill="${INK2}" font-size="11">${lab}</text>`;
    // each line is marked where it crosses the 1 % line (they all end near 100 %, so there are no ends to label)
    const labs = series.map((s) => s.dark ? `<circle cx="${x(s.dark)}" cy="${y(0.01)}" r="4" fill="${s.col}" stroke="${SURFACE}" stroke-width="2"/>` : '').join('');
    $('chx-loft').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Sunlight reaching the ground over 20 years, for four versions of the dust model">
      ${grid}${xt}${mark(620 * 86400, 'Senel et al.: ~620 days dark', ph - 30)}${mark(15 * Y, 'their dust: ~15 yr', ph - 30)}
      <line x1="${m.l}" x2="${m.l + pw}" y1="${y(0.01)}" y2="${y(0.01)}" stroke="${INK2}" stroke-dasharray="5 4"/><text x="${m.l + 4}" y="${y(0.01) - 6}" fill="${INK2}" font-size="11">too dark for plants</text>
      ${series.map((s) => `<path d="${path(s)}" fill="none" stroke="${s.col}" stroke-width="2"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`).join('')}${labs}
      <text x="${m.l}" y="${m.t - 2}" fill="${INK2}" font-size="11">sunlight reaching the ground (log scale)</text>
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">time after the impact (stretched)</text>
      <line id="chx-loft-x" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="${INK}" stroke-width="1" visibility="hidden"/>
      <rect id="chx-loft-hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
    $('chx-loft-legend').innerHTML = series.map((s) => `<span><i class="line" style="background:${s.col}"></i>${esc(s.name)}${s.dark ? ` · dark ${fx(s.dark / Y, 1)} yr` : ''}${s.clear ? `, clear ${fx(s.clear / Y, 1)} yr` : ''}</span>`).join('') + (COL.loft ? '' : '<span>running the rising-heat cases…</span>');
    const svg = $('chx-loft').querySelector('svg'), hit = $('chx-loft-hit'), cross = $('chx-loft-x');
    hit.addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const tt = colT(q.x, m.l, pw); cross.setAttribute('x1', x(tt)); cross.setAttribute('x2', x(tt)); cross.setAttribute('visibility', 'visible');
        $('chx-loft-read').textContent = `${tDur(tt)} after — ` + series.map((s) => { const L = s.at(tt); return `${s.name}: ${L < 1e-4 ? 'under 0.01 %' : L < 0.01 ? `${(L * 100).toFixed(2)} %` : `${Math.round(L * 100)} %`}`; }).join(' · ');
    });
    hit.addEventListener('pointerleave', () => cross.setAttribute('visibility', 'hidden'));
    if (COL.loft) {
        const l3 = COL.loft.find((c) => c.loft === 0.3), l1 = COL.loft.find((c) => c.loft === 0.1);
        $('chx-col-note').textContent += ` If a share of the heat goes into lifting the dust instead of warming the air, it stays up longer: with ${fx(l1.loft * 100, 0)} % the sky clears after ${fx(l1.clearS / Y, 1)} years, with ${fx(l3.loft * 100, 0)} % after ${fx(l3.clearS / Y, 1)} — about the ~15 years Senel et al. found. But the darkness hardly changes (${fx(l1.darkEndS / Y, 1)} and ${fx(l3.darkEndS / Y, 1)} years): lifting stretches the faint tail, not the dark years. Whether the real dust rose that much is the question a column cannot answer: it needs air that rises in one place to sink in another. The next section adds that.`;
    }
    window.__chicxulub.column = { run: COL.run, loft: COL.loft };
}
// ── the dust across latitudes (dust-zonal.js) ─────────────────────────────────
// Five runs, all in Workers (a few seconds each): the model, without the overturning, starting near the crater,
// and the lofting dial at 30 % with and without the return flow. The model's run arrives first and draws the maps.
const ZON = { main: null, noBD: null, cap: null, loft: null, loftNoReturn: null, noVortex: null, noSeasons: null, wMax: 0, vMax: 0 };
const LAT_RUNS = [
    ['main', { dtDays: 2 }],
    ['noVortex', { dtDays: 2, vortex: false, fields: false }],
    ['noSeasons', { dtDays: 2, bdSeasons: false, fields: false }],
    ['noBD', { dtDays: 2, brewerDobson: false, fields: false }],
    ['cap', { dtDays: 2, start: 'cap', fields: false }],
    ['loft', { dtDays: 2, loft: 0.3, fields: false }],
    ['loftNoReturn', { dtDays: 2, loft: 0.3, continuity: false, fields: false }],
];
const latX = (latDeg, x0, w) => x0 + w * (Math.sin(latDeg * Math.PI / 180) + 1) / 2;      // equal area: every band the same width
const LAT_TICKS = [[-60, '60°S'], [-30, '30°S'], [0, 'equator'], [30, '30°N'], [60, '60°N']];
const LIGHT_RAMP = ramp([255, 226, 150]);
function renderZonal() {
    const got = (key, d) => {
        ZON[key] = DZ.zonalAccessors(d);
        if (key === 'main') {
            for (const w of ZON.main.wMms) for (const x of w) ZON.wMax = Math.max(ZON.wMax, Math.abs(x));
            for (const v of ZON.main.vMs) for (const x of v) ZON.vMax = Math.max(ZON.vMax, Math.abs(x));
            drawLatMap(); drawLatSlice();
            W.stage?.setDust(ZON.main);
        }
        drawLatTiles(); drawLatDark(); drawLatLoft(); drawVortex(); drawOverturning();
        window.__chicxulub.zonal = ZON;
    };
    const inline = (list) => { let i = 0; const next = () => { if (i >= list.length) return; const [k, o] = list[i++]; got(k, DZ.zonalData(DZ.runZonal(o))); setTimeout(next, 30); }; setTimeout(next, 50); };
    // two workers share the queue; any failure finishes the rest on the page
    let queue = LAT_RUNS.slice(), failed = false;
    const worker = () => {
        let wk;
        try { wk = new Worker(new URL('./chicxulub/dust-worker.js', import.meta.url), { type: 'module' }); } catch { return false; }
        const take = () => { const job = queue.shift(); if (!job) { wk.terminate(); return; } wk.job = job; wk.postMessage({ id: job[0], kind: 'zonal', opts: job[1] }); };
        wk.onmessage = (e) => { if (!e.data.ok) { wk.terminate(); if (!failed) { failed = true; inline([wk.job, ...queue]); queue = []; } return; } got(e.data.id, e.data.r); take(); };
        wk.onerror = () => { wk.terminate(); if (!failed) { failed = true; inline([wk.job, ...queue].filter(Boolean)); queue = []; } };
        take();
        return true;
    };
    if (!worker()) inline(queue); else worker();
}
function drawLatTiles() {
    const r = ZON.main, Y = SM.YEAR_S;
    if (!r) return;
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    const eq = r.bandDarkEndS.filter((x, j) => Math.abs(r.latDeg[j]) < 20), pol = r.bandDarkEndS.filter((x, j) => Math.abs(r.latDeg[j]) > 60);
    const mx = (a) => a.reduce((m, x) => Math.max(m, x ?? 0), 0);
    $('chx-lat-tiles').innerHTML = [
        t(`${fx(r.darkEndS / Y, 1)} yr`, 'too dark for plants, whole planet', `last dark day, sunlight averaged over the globe; the column said ${fx(COL.run?.darkEndS / Y, 1)}`),
        t(`${fx(mx(eq) / Y, 1)} yr`, 'in the tropics', 'the Sun high, the shortest path through the dust'),
        t(`${fx(mx(pol) / Y, 1)} yr`, 'near the poles', 'a low Sun through a long path: every winter goes dark again'),
        ZON.cap ? t(`${fx(ZON.cap.evenS / Y, 1)} yr`, 'until the south has its share', `if the dust started within ${DZ.START_CAP.radiusDeg}° of the crater (21.9°N)`) : t('…', 'until the south has its share', 'running'),
    ].join('');
}
function drawLatMap() {
    const r = ZON.main; if (!r) return;
    const Wd = 900, m = { l: 64, r: 16, t: 34, b: 38 }, ph = 220, H = m.t + ph + m.b, pw = Wd - m.l - m.r, J = r.J;
    const Wpx = 360, cv = document.createElement('canvas'); cv.width = Wpx; cv.height = J;
    const g = cv.getContext('2d'), img = g.createImageData(Wpx, J);
    for (let i = 0; i < Wpx; i++) {
        const tt = colT(m.l + pw * (i + 0.5) / Wpx, m.l, pw), k = r.indexAt(tt);
        for (let j = 0; j < J; j++) {
            const L = r.bandLight[k][j], row = J - 1 - j, o = (row * Wpx + i) * 4;
            const c = Number.isFinite(L) ? LIGHT_RAMP((Math.log10(Math.max(1e-6, L)) + 6) / 6) : [42, 48, 70];
            img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
        }
    }
    g.putImageData(img, 0, 0);
    const y = (lat) => m.t + ph * (1 - (Math.sin(lat * Math.PI / 180) + 1) / 2), x = (tt) => colX(tt, m.l, pw);
    // each band's last dark day: a tick where the sunlight stays above 1 % for good
    const bh = ph / J;
    const ticks = r.bandDarkEndS.map((tt, j) => tt ? `<line x1="${x(tt)}" x2="${x(tt)}" y1="${m.t + (J - 1 - j) * bh + 1}" y2="${m.t + (J - j) * bh - 1}" stroke="${INK}" stroke-width="2"/>` : '').join('');
    const keyW = 140, kx = Wd - m.r - keyW;
    let key = ''; for (let i = 0; i < 28; i++) key += `<rect x="${kx + i * keyW / 28}" y="${m.t - 16}" width="${keyW / 28 + 0.5}" height="7" fill="rgb(${LIGHT_RAMP(i / 27)})"/>`;
    $('chx-lat-map').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Latitude against time: the share of sunlight reaching the ground, over 20 years">
      <image href="${cv.toDataURL()}" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" preserveAspectRatio="none" style="image-rendering:pixelated"/>
      ${LAT_TICKS.map(([la, lab]) => `<text x="${m.l - 8}" y="${y(la) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${lab}</text>`).join('')}
      ${COL_TICKS.map(([tt, lab]) => `<line x1="${x(tt)}" x2="${x(tt)}" y1="${m.t + ph}" y2="${m.t + ph + 4}" stroke="${MUTED}"/><text x="${x(tt)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${lab}</text>`).join('')}
      ${ticks}
      <text x="${m.l}" y="${m.t - 9}" fill="${INK2}" font-size="11">sunlight reaching the ground, by latitude</text>
      ${key}<text x="${kx - 5}" y="${m.t - 9}" fill="${MUTED}" font-size="10" text-anchor="end">0.0001 %</text><text x="${kx + keyW}" y="${m.t - 20}" fill="${MUTED}" font-size="10" text-anchor="end">100 %</text>
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">time after the impact (stretched: the first weeks get room)</text>
      <line id="chx-lat-now" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="${BLUE}" stroke-width="2" visibility="hidden"/>
      <rect id="chx-lat-hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
    $('chx-lat-legend').innerHTML = `<span><i class="sw" style="background:rgb(${LIGHT_RAMP(0.5)})"></i>sunlight on the ground (log scale)</span><span><i class="sw" style="background:rgb(42,48,70)"></i>polar night: no Sun to block</span><span><i class="line" style="background:${INK}"></i>each band's last day too dark for plants</span><span><i class="line" style="background:${BLUE}"></i>the time on the slider</span><span><i class="line" style="background:${INK};height:0;border-top:2px dashed ${INK}"></i>right: the tropopause; rain washes out dust below it</span><span>→ right: which way the air moves (direction true, lengths relative)</span>`;
    const svg = $('chx-lat-map').querySelector('svg');
    $('chx-lat-hit').addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const tt = colT(q.x, m.l, pw), j = Math.max(0, Math.min(J - 1, Math.floor((m.t + ph - q.y) / bh))), k = r.indexAt(tt), L = r.bandLight[k][j];
        $('chx-lat-read').textContent = `${tDur(tt)} after, ${fx(Math.abs(r.latDeg[j]), 0)}°${r.latDeg[j] < 0 ? 'S' : 'N'}: ${Number.isFinite(L) ? `${L < 1e-4 ? 'under 0.01' : L < 0.01 ? (L * 100).toFixed(2) : Math.round(L * 100)} % of the sunlight gets through` : 'polar night'} · optical depth ${fx(r.bandTau[k][j], r.bandTau[k][j] < 10 ? 1 : 0)} · last dark day ${r.bandDarkEndS[j] ? `${fx(r.bandDarkEndS[j] / SM.YEAR_S, 1)} yr` : '—'}`;
    });
    drawLatNow();
}
function drawLatNow() {
    drawVortexNow(); drawOverturningNow();
    const ln = $('chx-lat-now'); if (!ln) return;
    const Wd = 900, l = 64, pw = Wd - l - 16;
    if (W.t > 0) { const xx = colX(W.t, l, pw); ln.setAttribute('x1', xx); ln.setAttribute('x2', xx); ln.setAttribute('visibility', 'visible'); } else ln.setAttribute('visibility', 'hidden');
}
function drawLatSlice() {
    drawLatNow();
    const r = ZON.main; if (!r || !$('chx-lat-slice')) return;
    const Wd = 360, m = { l: 44, r: 10, t: 26, b: 36 }, ph = 220, H = m.t + ph + m.b, pw = Wd - m.l - m.r, J = r.J, N = r.N, ZM = 60;
    const k = r.fieldIndexAt(Math.max(0, W.t)), du = r.dust[k], ww = r.wMms[k], vv = r.vMs[k];
    let dmax = 0; for (const x of r.dust[0]) dmax = Math.max(dmax, x);
    const cv = document.createElement('canvas'); cv.width = J; cv.height = ZM;
    const g = cv.getContext('2d'), img = g.createImageData(J, ZM);
    for (let j = 0; j < J; j++) for (let z = 0; z < ZM; z++) {
        const c = du[j * N + z], dl = c > 0 ? 1 + Math.log10(c / dmax) / DUST_DEC : 0, col = DUST_RAMP(dl), o = ((ZM - 1 - z) * J + j) * 4;
        img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const xb = (j) => m.l + pw * (j + 0.5) / J, yz = (z) => m.t + ph * (1 - z / ZM);
    const tp = r.tropopauseKm.map((z, j) => `${j ? 'L' : 'M'}${xb(j).toFixed(1)} ${yz(z).toFixed(1)}`).join('');
    // the overturning: arrows at every other band and every 6 km — direction true, lengths relative (display)
    let arr = '';
    const sv = 9 / (ZON.vMax || 1), sw = 9 / (ZON.wMax || 1);
    for (let j = 1; j < J; j += 2) for (let z = 3; z < ZM; z += 6) {
        const w = ww[j * (N + 1) + z], v = 0.5 * (vv[j * N + z] + vv[(j + 1) * N + z]);
        const dx = v * sv, dy = -w * sw, len = Math.hypot(dx, dy);
        if (len < 1.2) continue;
        const x0 = xb(j), y0 = yz(z + 0.5), ux = dx / len, uy = dy / len;
        arr += `<path d="M${(x0 - dx / 2).toFixed(1)} ${(y0 - dy / 2).toFixed(1)}L${(x0 + dx / 2).toFixed(1)} ${(y0 + dy / 2).toFixed(1)}M${(x0 + dx / 2 - 4 * ux + 3 * uy).toFixed(1)} ${(y0 + dy / 2 - 4 * uy - 3 * ux).toFixed(1)}L${(x0 + dx / 2).toFixed(1)} ${(y0 + dy / 2).toFixed(1)}L${(x0 + dx / 2 - 4 * ux - 3 * uy).toFixed(1)} ${(y0 + dy / 2 - 4 * uy + 3 * ux).toFixed(1)}"/>`;
    }
    $('chx-lat-slice').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Height against latitude: the dust and the overturning of the stratosphere at the time on the slider">
      <image href="${cv.toDataURL()}" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" preserveAspectRatio="none" style="image-rendering:pixelated"/>
      <path d="${tp}" fill="none" stroke="${INK}" stroke-dasharray="5 4" stroke-width="1.4"/>
      <g stroke="${INK}" stroke-width="1.3" fill="none" stroke-linecap="round" opacity="0.85">${arr}</g>
      ${vortexWalls(r, m, pw, ph, yz)}
      ${[0, 20, 40, 60].map((z) => `<text x="${m.l - 6}" y="${yz(z) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${z} km</text>`).join('')}
      ${[[-60, '60°S'], [0, '0°'], [60, '60°N']].map(([la, lab]) => `<text x="${latX(la, m.l, pw)}" y="${m.t + ph + 16}" fill="${MUTED}" font-size="11" text-anchor="middle">${lab}</text>`).join('')}
      <text x="${m.l}" y="${m.t - 9}" fill="${INK2}" font-size="11">${W.t > 0 ? `${tDur(r.fieldT[k])} after` : 'at the impact'}: dust and the overturning</text>
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">south ← latitude → north</text>
      <rect id="chx-lat-shit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
    const svg = $('chx-lat-slice').querySelector('svg');
    $('chx-lat-shit').addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const j = Math.max(0, Math.min(J - 1, Math.floor((q.x - m.l) / pw * J))), z = Math.max(0, Math.min(ZM - 1, Math.floor((m.t + ph - q.y) / ph * ZM)));
        const c = du[j * N + z] / 1000 * 1e6, w = ww[j * (N + 1) + z];
        $('chx-lat-read').textContent = `${fx(Math.abs(r.latDeg[j]), 0)}°${r.latDeg[j] < 0 ? 'S' : 'N'}, ${z} km up: dust ${c > 1e-9 ? `${sci(c)} mg/m³` : 'none'} · air ${w > 0.005 ? `rising ${fx(w, 2)} mm/s` : w < -0.005 ? `sinking ${fx(-w, 2)} mm/s` : 'barely moving up or down'} · tropopause here ${fx(r.tropopauseKm[j], 0)} km`;
    });
}
// the vortex ring on the slice: a wall at the edge, from the local tropopause to its top, drawn as strong as the vortex is
function vortexWalls(r, m, pw, ph, yz) {
    if (!r.vortexAt || !r.vortexEdgeDeg) return '';
    const v = r.vortexAt(Math.max(0, W.t)), J = r.J, top = Math.min(DZ.VORTEX.topKm, 60);
    return [['north', r.vortexEdgeDeg.north, r.vortexEdgeIndex.north], ['south', r.vortexEdgeDeg.south, r.vortexEdgeIndex.south]].map(([h, la, f]) => {
        const V = v[h]; if (!(V > 0.05)) return '';
        const x = latX(la, m.l, pw), tp = 0.5 * (r.tropopauseKm[f - 1] + r.tropopauseKm[f]);
        return `<line x1="${x}" x2="${x}" y1="${yz(top)}" y2="${yz(tp)}" stroke="${VORTEX_INK}" stroke-width="${(1.5 + 2.5 * V).toFixed(1)}" opacity="${(0.25 + 0.75 * V).toFixed(2)}"/>` +
            (V > 0.3 ? `<text x="${x + (h === 'north' ? -4 : 4)}" y="${yz(top + 6)}" fill="${VORTEX_INK}" font-size="10" text-anchor="${h === 'north' ? 'end' : 'start'}">vortex</text>` : '');
    }).join('');
}
// ── the polar vortexes over time ──
const VX_YEARS = 10, VORTEX_INK = '#bfe0ff';
const vxGeom = () => ({ Wd: 900, m: { l: 64, r: 104, t: 22, b: 38 }, ph: 112, gap: 26 });
function drawVortex() {
    const r = ZON.main; if (!r || !$('chx-vx') || !r.vortexKN) return;
    const Y = SM.YEAR_S, { Wd, m, ph, gap } = vxGeom(), pw = Wd - m.l - m.r, H = m.t + 2 * ph + gap + m.b;
    const V = DZ.VORTEX;
    let kmax = V.fullK + 10; for (let i = 0; i < r.t.length && r.t[i] <= VX_YEARS * Y; i++) kmax = Math.max(kmax, r.vortexKN[i], r.vortexKS[i]);
    kmax = Math.ceil(kmax / 10) * 10;
    const x = (t) => m.l + pw * t / (VX_YEARS * Y);
    const panel = (h, y0) => {
        const yk = (K) => y0 + ph * (1 - Math.max(0, Math.min(kmax, K)) / kmax);
        const ser = h === 'north' ? [r.vortexKN, r.vortexBgKN, r.vortexN] : [r.vortexKS, r.vortexBgKS, r.vortexS];
        const path = (a) => { let d = ''; for (let i = 0; i < r.t.length && r.t[i] <= VX_YEARS * Y; i++) d += `${d ? 'L' : 'M'}${x(r.t[i]).toFixed(1)} ${yk(a[i]).toFixed(1)}`; return d; };
        // the vortex standing: a band under the curve wherever it is at half strength or more
        let bands = '', s0 = null;
        for (let i = 0; i < r.t.length && r.t[i] <= VX_YEARS * Y; i++) { const on = ser[2][i] >= 0.5; if (on && s0 == null) s0 = r.t[i]; if ((!on || r.t[i + 1] > VX_YEARS * Y || i === r.t.length - 1) && s0 != null) { bands += `<rect x="${x(s0)}" y="${y0}" width="${Math.max(1, x(r.t[i]) - x(s0))}" height="${ph}" fill="${VORTEX_INK}" opacity="0.12"/>`; s0 = null; } }
        return `${bands}
          ${[0, V.onK, V.fullK, kmax].map((K) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${yk(K)}" y2="${yk(K)}" stroke="${GRID}"/><text x="${m.l - 6}" y="${yk(K) + 4}" fill="${MUTED}" font-size="10" text-anchor="end">${K} °C</text>`).join('')}
          <text x="${m.l + pw + 6}" y="${yk(V.onK) + 4}" fill="${MUTED}" font-size="10">vortex forms</text>
          <text x="${m.l + pw + 6}" y="${yk(V.fullK) + 4}" fill="${MUTED}" font-size="10">full strength</text>
          <path d="${path(ser[1])}" fill="none" stroke="${AQUA}" stroke-width="1.6"/>
          <path d="${path(ser[0])}" fill="none" stroke="${BLUE}" stroke-width="1.8"/>
          <text x="${m.l}" y="${y0 - 7}" fill="${INK2}" font-size="11">${h === 'north' ? 'Northern' : 'Southern'} hemisphere: stratosphere of the middle latitudes minus the polar cap, 20–40 km</text>`;
    };
    const ticks = []; for (let yy = 0; yy <= VX_YEARS; yy++) ticks.push(yy);
    $('chx-vx').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="The temperature contrast that drives each polar vortex, and when the vortex stands, over the first ten years">
      ${panel('north', m.t)}${panel('south', m.t + ph + gap)}
      ${ticks.map((yy) => `<line x1="${x(yy * Y)}" x2="${x(yy * Y)}" y1="${m.t + 2 * ph + gap}" y2="${m.t + 2 * ph + gap + 4}" stroke="${MUTED}"/><text x="${x(yy * Y)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${yy}</text>`).join('')}
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">years after the impact (it struck in the northern spring)</text>
      <line id="chx-vx-now" x1="0" x2="0" y1="${m.t}" y2="${m.t + 2 * ph + gap}" stroke="${INK}" stroke-width="1.5" stroke-dasharray="3 3" visibility="hidden"/>
      <rect id="chx-vx-hit" x="${m.l}" y="${m.t}" width="${pw}" height="${2 * ph + gap}" fill="transparent"/></svg>`;
    $('chx-vx-legend').innerHTML = `<span><i class="line" style="background:${BLUE}"></i>with the dust's heating</span><span><i class="line" style="background:${AQUA}"></i>the season alone, no dust</span><span><i class="sw" style="background:${VORTEX_INK};opacity:.35"></i>the vortex stands (half strength or more)</span><span><i class="line" style="background:${INK};height:0;border-top:2px dashed ${INK}"></i>the time on the slider</span>`;
    const svg = $('chx-vx').querySelector('svg');
    $('chx-vx-hit').addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const t = Math.max(0, (q.x - m.l) / pw * VX_YEARS * Y), i = r.indexAt(t), north = q.y < m.t + ph + gap / 2;
        const [K, Kb, Vs] = north ? [r.vortexKN, r.vortexBgKN, r.vortexN] : [r.vortexKS, r.vortexBgKS, r.vortexS];
        const yr = Math.floor(t / Y), days = r.vortexDays?.[north ? 'north' : 'south']?.[yr], daysBg = r.vortexDays?.[north ? 'northBg' : 'southBg']?.[yr];
        $('chx-vx-read').textContent = `${tDur(t)} after, ${north ? 'north' : 'south'}: contrast ${fx(K[i], 0)} °C (${fx(K[i] - Kb[i], 1)} of it the dust's), vortex ${Vs[i] >= 0.99 ? 'at full strength' : Vs[i] > 0 ? `at ${Math.round(Vs[i] * 100)} %` : 'absent'} · that year: ${fx(days, 0)} days standing, ${fx(daysBg, 0)} without the dust`;
    });
    drawVortexNow();
    drawVortexTiles();
}
// ── the overturning's seasons (dust-zonal.js BD_SEASONS): the kernel's own readouts, nothing derived here ──
const BD_YEARS = 3;
const bdGeom = () => ({ Wd: 900, m: { l: 64, r: 16, t: 22, b: 38 }, ph: 220 });
function drawOverturning() {
    const r = ZON.main; if (!r || !$('chx-bd') || !r.wEqMms) return;
    const Y = SM.YEAR_S, { Wd, m, ph } = bdGeom(), pw = Wd - m.l - m.r, H = m.t + ph + m.b;
    const idx = []; for (let i = 0; i < r.t.length && r.t[i] <= BD_YEARS * Y; i++) idx.push(i);
    let lo = 0, hi = 0; for (const i of idx) { lo = Math.min(lo, r.wNorthMms[i], r.wSouthMms[i]); hi = Math.max(hi, r.wEqMms[i]); }
    lo = Math.floor(lo * 4) / 4; hi = Math.ceil(hi * 4) / 4;
    const x = (t) => m.l + pw * t / (BD_YEARS * Y), y = (w) => m.t + ph * (hi - w) / (hi - lo);
    const path = (a) => idx.map((i, n) => `${n ? 'L' : 'M'}${x(r.t[i]).toFixed(1)} ${y(a[i]).toFixed(1)}`).join('');
    const ns = ZON.noSeasons, flat = ns?.wEqMms ? [ns.wEqMms, ns.wNorthMms] : null;
    const ticks = []; for (let w = lo; w <= hi + 1e-9; w += 0.25) ticks.push(w);
    $('chx-bd').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="The stratosphere's overturning over the first three years: rising over the tropics, sinking over each pole">
      ${ticks.map((w) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(w)}" y2="${y(w)}" stroke="${Math.abs(w) < 1e-9 ? MUTED : GRID}"/><text x="${m.l - 6}" y="${y(w) + 4}" fill="${MUTED}" font-size="10" text-anchor="end">${fx(w, 2)}</text>`).join('')}
      ${flat ? `<path d="${idx.map((i, n) => `${n ? 'L' : 'M'}${x(r.t[i]).toFixed(1)} ${y(flat[0][Math.min(i, flat[0].length - 1)]).toFixed(1)}`).join('')}" fill="none" stroke="${MUTED}" stroke-width="1.2" stroke-dasharray="4 4"/>
      <path d="${idx.map((i, n) => `${n ? 'L' : 'M'}${x(r.t[i]).toFixed(1)} ${y(flat[1][Math.min(i, flat[1].length - 1)]).toFixed(1)}`).join('')}" fill="none" stroke="${MUTED}" stroke-width="1.2" stroke-dasharray="4 4"/>` : ''}
      <path d="${path(r.wEqMms)}" fill="none" stroke="${ORANGE}" stroke-width="1.8"/>
      <path d="${path(r.wNorthMms)}" fill="none" stroke="${BLUE}" stroke-width="1.8"/>
      <path d="${path(r.wSouthMms)}" fill="none" stroke="${AQUA}" stroke-width="1.8"/>
      <text x="${m.l}" y="${m.t - 8}" fill="${INK2}" font-size="11">air rising (+) and sinking (−), mm/s — over the tropics at 22 km, over each pole at 30 km</text>
      ${[0, 1, 2, 3].map((yy) => `<line x1="${x(yy * Y)}" x2="${x(yy * Y)}" y1="${m.t + ph}" y2="${m.t + ph + 4}" stroke="${MUTED}"/><text x="${x(yy * Y)}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${yy}</text>`).join('')}
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">years after the impact (it struck in the northern spring)</text>
      <line id="chx-bd-now" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="${INK}" stroke-width="1.5" stroke-dasharray="3 3" visibility="hidden"/>
      <rect id="chx-bd-hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
    $('chx-bd-legend').innerHTML = `<span><i class="line" style="background:${ORANGE}"></i>rising over the tropics</span><span><i class="line" style="background:${BLUE}"></i>sinking over the north pole</span><span><i class="line" style="background:${AQUA}"></i>sinking over the south pole</span><span><i class="line" style="background:none;height:0;border-top:2px dashed ${MUTED}"></i>the same circulation without seasons</span>`;
    const svg = $('chx-bd').querySelector('svg');
    $('chx-bd-hit').addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const t = Math.max(0, (q.x - m.l) / pw * BD_YEARS * Y), i = r.indexAt(t), d = r.bdWinterN[i];
        const season = Math.abs(d) < 0.15 ? 'between seasons' : d > 0 ? `northern winter (${Math.round(d * 100)} %)` : `southern winter (${Math.round(-d * 100)} %)`;
        $('chx-bd-read').textContent = `${tDur(t)} after, ${season}: tropics rising ${fx(r.wEqMms[i], 2)} mm/s · north pole ${r.wNorthMms[i] < 0 ? `sinking ${fx(-r.wNorthMms[i], 2)}` : `rising ${fx(r.wNorthMms[i], 2)}`} · south pole ${r.wSouthMms[i] < 0 ? `sinking ${fx(-r.wSouthMms[i], 2)}` : `rising ${fx(r.wSouthMms[i], 2)}`} mm/s`;
    });
    drawOverturningNow();
    const Yr = Y, B = DZ.BD_SEASONS;
    $('chx-bd-note').textContent = ns
        ? `What the seasons do, measured with nothing tuned. In each winter the pole sinks up to ${fx(-Math.min(...idx.map((i) => r.wNorthMms[i])), 1)} mm/s in the north and ${fx(-Math.min(...idx.map((i) => r.wSouthMms[i])), 1)} in the south, against ${fx(-ns.wNorthMms[ns.wNorthMms.length - 1], 2)} all year without seasons, while the summer pole barely moves at 30 km. That descent carries dust down into the polar troposphere, where rain removes it, so the seasons shorten things a little: the planet is dark for ${fx(r.darkEndS / Yr, 2)} years (${fx(ns.darkEndS / Yr, 2)} without them) and clears after ${fx(r.clearS / Yr, 2)} (${fx(ns.clearS / Yr, 2)}). The same comes out with 36 and 72 latitude bands, so it is not the grid. A stronger winter circulation does not keep dust up longer; it brings it down faster. Checked against search results: the summer cell's top near 50 hPa (${B.summerTopKm} km) and the tropical swing of about ${B.nhWinterRatio}× (table below). A sketch: how much of the sinking moves to the winter pole (${Math.round(B.winterSplit * 100)} %). The seasons follow the vortex's own lagged calendar, so the two cannot disagree. Not in it: the upper stratosphere's half-yearly cycle and the dust's own heating changing the waves.`
        : 'Running the same circulation without seasons, for comparison…';
}
function drawOverturningNow() {
    const ln = $('chx-bd-now'); if (!ln || !ZON.main) return;
    const { Wd, m } = bdGeom(), pw = Wd - m.l - m.r, t = W.t, Y = SM.YEAR_S;
    if (t > 0 && t <= BD_YEARS * Y) { const xx = m.l + pw * t / (BD_YEARS * Y); ln.setAttribute('x1', xx); ln.setAttribute('x2', xx); ln.setAttribute('visibility', 'visible'); } else ln.setAttribute('visibility', 'hidden');
}
function drawVortexNow() {
    const ln = $('chx-vx-now'), r = ZON.main; if (!ln || !r) return;
    const { Wd, m } = vxGeom(), pw = Wd - m.l - m.r, t = W.t;
    if (t > 0 && t <= VX_YEARS * SM.YEAR_S) { const xx = m.l + pw * t / (VX_YEARS * SM.YEAR_S); ln.setAttribute('x1', xx); ln.setAttribute('x2', xx); ln.setAttribute('visibility', 'visible'); } else ln.setAttribute('visibility', 'hidden');
}
// the barrier test (the kernel gate's own experiment): dust held in the northern cap over one winter, vortex on and off
let VX_BARRIER = null;
function vortexBarrier() {
    if (VX_BARRIER) return VX_BARRIER;
    const J = 18, init = new Float64Array(100); for (let k = 20; k < 45; k++) init[k] = 1e-3;
    const st = new Float64Array(J); st[J - 1] = J;
    const keep = (vortex) => { const z = DZ.runZonal({ J, v: 0, K: 0, rain: false, heating: false, brewerDobson: false, bins: 1, initial: init, start: st, years: 0.25, seasonPhase: 0.72, dtDays: 1, sample: 1, fields: false, vortex }); return z.bandTau.at(-1)[J - 1] / z.bandTau[0][J - 1]; };
    VX_BARRIER = { on: keep(true), off: keep(false) };
    return VX_BARRIER;
}
function drawVortexTiles() {
    const r = ZON.main, Y = SM.YEAR_S; if (!r || !$('chx-vx-tiles')) return;
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    const d = r.vortexDays, sum = (a, n) => a.slice(0, n).reduce((x, y) => x + y, 0);
    const first = (h) => { const k = h === 'north' ? 'north' : 'south'; return `${fx(d[k][0], 0)} d`; };
    let peak = 0, peakT = 0; for (let i = 0; i < r.t.length; i++) { const v = Math.max(r.vortexDustKN[i], r.vortexDustKS[i]); if (v > peak) { peak = v; peakT = r.t[i]; } }
    const nv = ZON.noVortex, J = r.J;
    const pole = (x) => x ? Math.max(x.bandDarkEndS[0] ?? 0, x.bandDarkEndS[J - 1] ?? 0) : null;
    $('chx-vx-tiles').innerHTML = [
        t(first('south'), 'the first southern vortex', `in the impact's first year; ${fx(d.southBg[0], 0)} days for the season alone`),
        t(`+${fx(sum(d.north, 5) + sum(d.south, 5) - sum(d.northBg, 5) - sum(d.southBg, 5), 0)} d`, 'added by the dust in five years', 'both hemispheres together, at half strength or more'),
        t(`+${fx(peak, 1)} °C`, 'the most the dust adds to the contrast', `${tDur(peakT)} after the impact`),
        nv ? t(`${fx(pole(r) / Y, 2)} yr`, 'poles dark, with the vortex', `${fx(pole(nv) / Y, 2)} yr without it`) : t('…', 'poles dark, with the vortex', 'running'),
    ].join('');
    $('chx-vx-note').textContent = `What the vortex does here, measured, nothing tuned. It is a real barrier: dust held inside the northern polar cap over a winter stays ${Math.round(vortexBarrier().on * 100)} % put behind it and only ${Math.round(vortexBarrier().off * 100)} % without it. But the impact spread the dust over the whole planet from the start, and a barrier only holds back a difference; with the same dust on both sides of the ring, it has little to hold${nv ? `, and the polar darkness ends after ${fx(pole(r) / Y, 2)} years with it and ${fx(pole(nv) / Y, 2)} without it` : ''}. The dust's heating does change the vortex: it warms the sunlit stratosphere and not the dark pole, so it adds up to ${fx(peak, 0)} °C to the contrast and keeps the vortex a few days longer each winter while the dust lasts. The season's own contrast (${DZ.VORTEX.contrastMaxK} °C in deep winter), the tenfold slowdown and the contrasts at which the vortex forms and is full are recalled numbers, not solved ones; the edge at ${DZ.VORTEX.edgeDeg}° and the ${DZ.VORTEX.tauRadDays}-day lag behind the Sun are supported by search results (the table below). The overturning now sinks hardest over the winter pole, inside the vortex (the next chart). Not in it: the planetary waves that break up the northern vortex early, the vortex's own winds, and ozone.`;
}
function drawLatDark() {
    const r = ZON.main; if (!r || !$('chx-lat-dark')) return;
    const Y = SM.YEAR_S, Wd = 900, m = { l: 64, r: 16, t: 20, b: 38 }, ph = 200, H = m.t + ph + m.b, pw = Wd - m.l - m.r;
    const series = [
        { name: 'the model', col: BLUE, run: ZON.main },
        { name: 'without the overturning', col: AQUA, run: ZON.noBD },
        { name: `dust starting within ${DZ.START_CAP.radiusDeg}° of the crater`, col: ORANGE, run: ZON.cap },
    ];
    let ymax = 2; for (const s of series) if (s.run) for (const d of s.run.bandDarkEndS) ymax = Math.max(ymax, (d ?? 0) / Y);
    ymax = Math.ceil(ymax + 0.5);
    const x = (la) => latX(la, m.l, pw), y = (yr) => m.t + ph * (1 - yr / ymax);
    const path = (run) => run.bandDarkEndS.map((d, j) => `${j ? 'L' : 'M'}${x(run.latDeg[j]).toFixed(1)} ${y((d ?? 0) / Y).toFixed(1)}`).join('');
    const grid = Array.from({ length: ymax + 1 }, (_, i) => i).filter((i) => i % (ymax > 8 ? 2 : 1) === 0).map((i) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(i)}" y2="${y(i)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y(i) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${i} yr</text>`).join('');
    const colDark = COL.run?.darkEndS;
    $('chx-lat-dark').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="The last day too dark for plants at each latitude, for three versions of the model">
      ${grid}
      ${colDark ? `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(colDark / Y)}" y2="${y(colDark / Y)}" stroke="${INK2}" stroke-dasharray="5 4"/>` : ''}
      ${series.filter((s) => s.run).map((s) => `<path d="${path(s.run)}" fill="none" stroke="${s.col}" stroke-width="2"/>${s.run.bandDarkEndS.map((d, j) => `<circle cx="${x(s.run.latDeg[j])}" cy="${y((d ?? 0) / Y)}" r="2.6" fill="${s.col}"/>`).join('')}`).join('')}
      ${LAT_TICKS.map(([la, lab]) => `<text x="${x(la)}" y="${m.t + ph + 16}" fill="${MUTED}" font-size="11" text-anchor="middle">${lab}</text>`).join('')}
      <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">latitude (each band the same area)</text>
      <line id="chx-lat-dx" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="${INK}" visibility="hidden"/>
      <rect id="chx-lat-dhit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
    $('chx-lat-dark-legend').innerHTML = series.map((s) => `<span><i class="line" style="background:${s.col}"></i>${esc(s.name)}${s.run ? '' : ' (running…)'}</span>`).join('') + `<span><i class="line" style="background:${INK2};height:0;border-top:2px dashed ${INK2}"></i>the single column, for comparison${colDark ? `: ${fx(colDark / Y, 1)} yr` : ''}</span>`;
    const svg = $('chx-lat-dark').querySelector('svg'), cross = $('chx-lat-dx');
    $('chx-lat-dhit').addEventListener('pointermove', (e) => {
        const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse());
        const sx = (q.x - m.l) / pw * 2 - 1, j = Math.max(0, Math.min(r.J - 1, Math.floor((sx + 1) / 2 * r.J)));
        cross.setAttribute('x1', x(r.latDeg[j])); cross.setAttribute('x2', x(r.latDeg[j])); cross.setAttribute('visibility', 'visible');
        $('chx-lat-dark-read').textContent = `${fx(Math.abs(r.latDeg[j]), 0)}°${r.latDeg[j] < 0 ? 'S' : 'N'} — ` + series.filter((s) => s.run).map((s) => `${s.name}: ${fx((s.run.bandDarkEndS[j] ?? 0) / Y, 1)} yr`).join(' · ');
    });
    $('chx-lat-dhit').addEventListener('pointerleave', () => cross.setAttribute('visibility', 'hidden'));
}
function drawLatLoft() {
    const Y = SM.YEAR_S, c3 = COL.loft?.find((c) => c.loft === 0.3);
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    const yr = (x) => x == null ? 'over 20 yr' : `${fx(x / Y, 1)} yr`;
    $('chx-lat-loft').innerHTML = [
        t(c3 ? yr(c3.clearS) : '…', 'one column: all of the heat lifts', 'nothing has to come down — the dial above'),
        t(ZON.loftNoReturn ? yr(ZON.loftNoReturn.clearS) : '…', 'latitudes: only uneven heat lifts', 'the part above the average at each height; still nothing comes down (a check, not the answer)'),
        t(ZON.loft ? yr(ZON.loft.clearS) : '…', 'latitudes: and the air comes back down', 'what rises in a heated band sinks in the others'),
        t(ZON.main ? yr(ZON.main.clearS) : '…', 'latitudes, no lifting at all', 'for comparison: the model above'),
    ].join('');
    if (!ZON.main || !ZON.loft || !ZON.loftNoReturn || !c3) { $('chx-lat-note').textContent = ''; return; }
    const r = ZON.main;
    $('chx-lat-note').textContent = `What the latitudes add, measured with nothing tuned. The poles stay dark longest because the Sun there is low and its light crosses more dust on the way down, and every winter the long slant makes them dark again; the tropics clear first. The planet as a whole is dark for ${fx(r.darkEndS / Y, 1)} years, a little longer than the single column, because the stratosphere's overturning lifts dust in the tropics and spreads it toward the poles. Taken out, the darkness falls to ${fx(ZON.noBD?.darkEndS / Y, 1)} years. Dust that started near the crater would reach the far hemisphere in about ${fx(ZON.cap?.evenS / Y, 1)} years, but the darkness hardly changes, because by then the thickest dust has already fallen. And the heat: with 30 % of it going into rising, one column keeps the sky hazy for ${yr(c3.clearS)}. Across the latitudes only the part of the heating that is stronger than average at a height can lift anything, and that alone gives ${yr(ZON.loftNoReturn.clearS)}. Once the air that rises comes back down elsewhere, it is ${yr(ZON.loft.clearS)}. Most of the heat is spread too evenly across the planet to lift anything. So in this model rising heat does not explain the ~15 years Senel et al. found; their climate model has winds, weather and a full year of seasons that this does not.`;
}
function interpS(xs, ys, x0) { if (!(x0 > xs[0])) return ys[0]; if (x0 >= xs.at(-1)) return ys.at(-1); let lo = 0, hi = xs.length - 1; while (hi - lo > 1) { const mm = (lo + hi) >> 1; if (xs[mm] <= x0) lo = mm; else hi = mm; } return ys[lo] + (x0 - xs[lo]) / (xs[hi] - xs[lo]) * (ys[hi] - ys[lo]); }

function renderQuake() {
    const { assess: a, q, places } = quakeBundle(), g = a.geometry;
    const t = (big, label, sub) => `<div class="chx-tile"><b>${big}</b><span>${label}</span><i>${sub}</i></div>`;
    $('chx-quake-tiles').innerHTML = [
        t(`M ${mag(q.magnitude)}`, 'the earthquake', `largest ever recorded: M 9.5 (Chile, 1960) — ${Math.round(10 ** (1.5 * (q.magnitude - 9.5)))}× less energy`),
        t(sci(q.Es) + ' J', 'seismic energy', `10⁻⁴ of the impact (10⁻⁵–10⁻³)`),
        t(dur(Q.arrivalS('P', 180)), 'P waves reach the far side', 'straight through the core'),
        t(dur(Q.arrivalS('R', 180)), 'surface waves meet at the antipode', 'and come back'),
        t(`${(a.triggering.globalFloorPa / 1e6).toFixed(2)} MPa`, 'the least any place felt', `nowhere on Earth was spared`),
    ].join('');
    drawStress();
    // the modern earthquake that would shake the ground as hard (same model); past an M 9.5 right beneath it, say so
    const eq = (w) => { for (const Mw of [9, 9.5]) { const d = Q.equivalentDistanceKm(w.velocityMs, Mw); if (d && d > 100) return `M ${Mw} at ${kmRound(d)}`; } return 'more than an M 9.5 beneath it'; };
    $('chx-quake-sites').querySelector('tbody').innerHTML = places.map((p) => {
        const w = p.w, extra = p.key === 'tanis' ? `<div class="chx-fine" style="margin-top:2px">surface waves ${dur(w.rS)}, debris starts falling ${dur(p.debrisS)}: the shaking came first</div>` : p.key === 'deccan' ? `<div class="chx-fine" style="margin-top:2px">${Math.round(g.deg)}° from the crater, ${Math.round(g.fromAntipodeDeg)}° short of the antipode</div>` : '';
        return `<tr><td>${esc(p.name)}${extra}</td><td class="num">${kmRound(p.rKm)}</td><td class="num">${dur(w.pS)}</td><td class="num">${dur(w.rS)}</td>
          <td class="num">${fx(w.velocityMs * 100, w.velocityMs < 0.1 ? 1 : 0)} cm/s · ${w.displacementM >= 1 ? `${fx(w.displacementM, 1)} m` : `${fx(w.displacementM * 100, 0)} cm`}</td>
          <td class="num">${eq(w)}</td><td>${esc(w.intensity.roman)} · ${esc(w.intensity.words)}</td></tr>`;
    }).join('');
    const tanis = places.find((p) => p.key === 'tanis');
    $('chx-quake-note').textContent = `"Ground moved" is the surface waves' peak speed and how far the ground went up and down, period ~${Math.round(q.periodS)} s. "Like an earthquake of" runs a modern earthquake through the same model and finds the distance at which it would shake the ground as hard. At Tanis, ${kmRound(tanis.rKm)} away 66 million years ago, the first P waves arrived ${dur(tanis.w.pS)} after impact and the surface waves at ${dur(tanis.w.rS)}, before the first debris (${dur(tanis.debrisS)}) — the order in which the river deposit there has been read: water thrown about by shaking, with glass spherules falling into it.`;
    $('chx-readings').innerHTML = V.readings(a).map((r) => `<div class="chx-reading" data-reading="${r.id}"><b>${esc(r.title)}</b><i>Needs: ${esc(r.needs)}</i>${esc(r.found)}</div>`).join('');
    drawEnergy();
    renderRecord();
    const e = a.energy;
    $('chx-volc-note').textContent = `The heat the Deccan's lava carried — ${sci(e.deccanHeatJ)} J for about a million cubic kilometres — is ${fx(e.heatOverImpact, 0)}× the impact's whole energy and ${sci(e.heatOverIntercepted)}× what the surface waves delivered to a ${e.regionKm.toLocaleString('en-US')} km stretch of India. An impact cannot make a flood basalt; that heat came from a mantle plume. At most the shaking could have released magma the plume had already made. The crater did make its own lava: about ${Math.round(a.melt.craterKm3 / 100) * 100} km³ of melt in minutes, ${(a.melt.share * 100).toFixed(1)} % of the Deccan's volume.`;
}
/** How a number was checked (observations.js header), strongest first. */
const CHECKED = new Map([
    [true, ['ok', 'read', 'read in the paper that reports it']],
    ['quoted', ['ok', 'read, quoted', 'read in a paper that quotes the original']],
    ['search', ['mid', 'search', 'seen in a search result quoting the source; the paper itself was not read']],
    [false, ['no', 'from memory', 'written from memory, not checked']],
]);
const badge = (v) => { const [cls, text, title] = CHECKED.get(v); return `<span class="chx-badge ${cls}" title="${title}">${text}</span>`; };
const paperLink = (id) => { const p = O.PAPERS[id]; return `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.cite)}</a>`; };
const countBy = (rows, v) => rows.filter((r) => r.verified === v).length;
function renderLife() {
    const soot = O.CLIMATE_TARGETS.find((r) => r.id === 'soot'), heat = GL.reentryPulse(5000);
    const bears = {
        dark: `Step 4: sunlight under 1 % for about ${soot.darkYears} years and ${soot.peakCoolingK} °C of cooling in the published soot run. Photosynthesis stops; whatever eats green plants or plankton starves first.`,
        heat: `The stage's re-entry pulse: up to about ${Math.round(heat.peakWm2 / 1000)} kW/m² at the top of the air 5,000 km away for ${Math.round(heat.durationS / 60)} minutes (an upper bound). Shelter underground or under water is what that selects for.`,
    };
    $('chx-life-record').querySelector('tbody').innerHTML = O.LIFE_RECORD.map((r) =>
        `<tr data-row="${r.id}"><td>${esc(r.label)}</td><td>${esc(r.value)}</td><td>${badge(r.verified)}</td><td class="chx-fine">${r.bearsOn ? bears[r.bearsOn] : 'Nothing computed here: recovery over hundreds of thousands of years is beyond this page.'}</td><td class="chx-fine">${esc(r.evidence)}${r.readIn ? ` ${paperLink(r.readIn)}.` : ''}</td></tr>`).join('');
    const L = O.LIFE_RECORD, mem = countBy(L, false);
    $('chx-life-note').textContent = `${countBy(L, true) + countBy(L, 'quoted')} of ${L.length} lines were read in a paper and ${countBy(L, 'search')} were seen in search results${mem ? `; ${mem} are from memory` : ''}. The links in the fourth column are our reading of which physical effect matters for which loss, not a model of it: nothing here computes who dies. The sea got a second blow this page does not model at all: acid from the sulfur and the carbon dioxide thrown into the air.`;
}
function renderRecord() {
    $('chx-deccan-record').querySelector('tbody').innerHTML = V.DECCAN_RECORD.map((r) =>
        `<tr data-row="${r.id}"><td>${esc(r.label)}</td><td>${esc(r.value)}</td><td>${badge(r.verified)}</td><td class="chx-fine">${esc(r.evidence)}</td></tr>`).join('');
    // the dust and vortex models' recalled numbers, one row each (dust-column.js COLUMN_RECORD + dust-zonal.js ZONAL_RECORD)
    const air = [...DC.COLUMN_RECORD, ...DZ.ZONAL_RECORD];
    $('chx-air-record').querySelector('tbody').innerHTML = air.map((r) =>
        `<tr data-row="${r.id}"><td>${esc(r.label)}</td><td>${esc(r.value)}</td><td>${badge(r.verified)}</td><td class="chx-fine">${esc(r.evidence)}</td></tr>`).join('');
    const n = air.filter((r) => r.verified === 'search').length;
    $('chx-air-record-note').textContent = `${n} of ${air.length} numbers are supported by a search result; ${air.length - n} are still from memory or are sketches. Two checks bear on the results: the dust's albedo (0.92) is at the absorbing end of what desert dust measures, and at the measured central 0.96 the stratosphere warms half as much while the darkness does not change; and the vortex is read where the air relaxes in ~15 days rather than 25, which brings each winter a few days earlier. The two numbers that set how fast dust crosses latitudes and how tight the vortex is — the latitude mixing and the tenfold barrier — were not found, so those results lean on memory.`;
}
function drawStress() {
    const { assess: a, q, places } = quakeBundle();
    const Wd = 900, H = 300, m = { l: 64, r: 140, t: 14, b: 40 }, pw = Wd - m.l - m.r, ph = H - m.t - m.b;
    const RMIN = 150, RMAX = Q.HALF_CIRCUMFERENCE_KM;
    const x = (r) => m.l + pw * (r - RMIN) / (RMAX - RMIN);
    const yLo = 3, yHi = 8;                                       // log10 Pa: 1 kPa … 100 MPa
    const y = (pa) => m.t + ph * (1 - (Math.log10(Math.max(pa, 10 ** yLo)) - yLo) / (yHi - yLo));
    let dMid = '', dBand = '', dBandLo = '', dM9 = '';
    const pts = [];
    for (let i = 0; i <= 200; i++) {
        const r = RMIN + (RMAX - RMIN) * i / 200;
        if (r < q.nearFieldKm) continue;
        const mid = q.at(r).stressPa, lo = q.at(r, { eff: q.efficiencyRange[0] }).stressPa, hi = q.at(r, { eff: q.efficiencyRange[1] }).stressPa;
        pts.push([r, mid, lo, hi]);
        if (r <= 12000) dM9 += `${dM9 ? 'L' : 'M'}${x(r).toFixed(1)} ${y(Q.earthquakeAt(r, 9).stressPa).toFixed(1)}`;
    }
    for (const [r, mid] of pts) dMid += `${dMid ? 'L' : 'M'}${x(r).toFixed(1)} ${y(mid).toFixed(1)}`;
    dBand = pts.map(([r, , , hi], i) => `${i ? 'L' : 'M'}${x(r).toFixed(1)} ${y(hi).toFixed(1)}`).join('') + pts.slice().reverse().map(([r, , lo]) => `L${x(r).toFixed(1)} ${y(lo).toFixed(1)}`).join('') + 'Z';
    const band = (lo, hi, fill, text) => `<rect x="${m.l}" width="${pw}" y="${y(hi)}" height="${y(lo) - y(hi)}" fill="${fill}"/><text x="${m.l + pw + 8}" y="${(y(lo) + y(hi)) / 2 + 4}" fill="${INK2}" font-size="11">${text}</text>`;
    const grid = [3, 4, 5, 6, 7, 8].map((e) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(10 ** e)}" y2="${y(10 ** e)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y(10 ** e) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${['1 kPa', '10 kPa', '0.1 MPa', '1 MPa', '10 MPa', '100 MPa'][e - 3]}</text>`).join('');
    const xt = [0, 5000, 10000, 15000, 20000].map((r) => `<text x="${x(Math.max(RMIN, r))}" y="${H - 20}" fill="${MUTED}" font-size="11" text-anchor="middle">${r.toLocaleString('en-US')}</text>`).join('');
    const dots = places.map((p, i) => {
        const cx = x(p.rKm), cy = y(p.w.stressPa), hot = p.key === 'deccan' || p.key === 'antipode', below = i % 2 === 1;
        const txt = `${p.name}
${kmRound(p.rKm)} from the crater at 66 Ma
dynamic stress ${(p.w.stressPa / 1e6).toFixed(2)} MPa · ground speed ${fx(p.w.velocityMs * 100, 1)} cm/s
surface waves arrive ${dur(p.w.rS)}`;
        return `<circle cx="${cx}" cy="${cy}" r="6.5" fill="${SURFACE}"/><circle cx="${cx}" cy="${cy}" r="4.5" fill="${hot ? ORANGE : INK}"/>
          <circle cx="${cx}" cy="${cy}" r="14" fill="transparent" data-tip="${esc(txt)}"/>
          <text x="${cx + (p.key === 'antipode' ? -8 : 8)}" y="${below ? cy + 19 : cy - 9}" fill="${INK2}" font-size="11" text-anchor="${p.key === 'antipode' ? 'end' : 'start'}">${esc(p.name.split(/[,(]/)[0].trim())}</text>`;
    }).join('');
    $('chx-stress').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Dynamic stress from the impact's surface waves against distance from the crater">
      ${grid}${xt}<text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="11" text-anchor="middle">distance from the crater along the surface, km (the antipode at the right edge)</text>
      ${band(V.TRIGGERING.eruptionTypicalPa[0], V.TRIGGERING.eruptionTypicalPa[1], 'rgba(217,89,38,.12)', 'far eruptions (typical)')}
      ${band(V.TRIGGERING.remoteSeismicityPa[0], V.TRIGGERING.remoteSeismicityPa[1], 'rgba(255,255,255,.05)', 'far quakes triggered')}
      <path d="${dBand}" fill="rgba(25,158,112,.22)"/>
      <path d="${dM9}" fill="none" stroke="${INK2}" stroke-width="1.4" stroke-dasharray="5 4"/>
      <path d="${dMid}" fill="none" stroke="${AQUA}" stroke-width="2.2"/>
      ${dots}</svg>`;
    $('chx-stress-legend').innerHTML = `<span><i class="line" style="background:${AQUA}"></i>the impact</span><span><i style="background:rgba(25,158,112,.4)"></i>seismic efficiency 10⁻⁵–10⁻³</span><span><i class="line" style="background:${INK2}"></i>a magnitude 9 earthquake, same model</span><span><i style="background:rgba(217,89,38,.3)"></i>stress typical of earthquakes followed by distant eruptions (0.01–0.1 MPa, Manga &amp; Brodsky 2006)</span><span><i style="background:rgba(255,255,255,.15)"></i>…that has triggered distant earthquakes (0.1–90 kPa, van der Elst &amp; Brodsky 2010)</span>`;
}
function drawEnergy() {
    const e = quakeBundle().assess.energy;
    const rows = [['The Deccan lava\'s heat', e.deccanHeatJ, ORANGE], ['The impact, all of it', e.impactJ, INK], ['…as seismic waves', e.seismicJ, AQUA], ['…reaching a 1,000 km stretch of the Deccan', e.interceptedJ, AQUA]];
    const Wd = 900, rowH = 26, m = { l: 300, r: 110, t: 8 }, H = m.t + rows.length * rowH + 26, pw = Wd - m.l - m.r;
    const lo = 16, hi = 26, x = (j) => m.l + pw * (Math.log10(j) - lo) / (hi - lo);
    const bars = rows.map(([label, j, c], i) => `<text x="${m.l - 10}" y="${m.t + i * rowH + 16}" fill="${INK2}" font-size="12" text-anchor="end">${esc(label)}</text>
      <rect x="${m.l}" y="${m.t + i * rowH + 5}" width="${Math.max(2, x(j) - m.l)}" height="15" rx="2" fill="${c}"/>
      <text x="${x(j) + 8}" y="${m.t + i * rowH + 16}" fill="${INK}" font-size="12">${sci(j)} J</text>`).join('');
    const ticks = [16, 18, 20, 22, 24, 26].map((k) => `<line x1="${x(10 ** k)}" x2="${x(10 ** k)}" y1="${m.t}" y2="${H - 22}" stroke="${GRID}"/><text x="${x(10 ** k)}" y="${H - 6}" fill="${MUTED}" font-size="11" text-anchor="middle">10${String(k).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])} J</text>`).join('');
    $('chx-energy').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Energy of the Deccan lava against the energy of the impact">${ticks}${bars}</svg>`;
}

// ── step 4: climate ─────────────────────────────────────────────────────────
/** What is left of it (today.js): the crater in the wells against the one worked out here, and the ring in the ground. */
function renderNow() {
    const tiny = innerWidth < 640, W = tiny ? 380 : 900, H = tiny ? 270 : 330, m = { l: tiny ? 58 : 60, r: 18, t: 16, b: 40 }, pw = W - m.l - m.r, ph = H - m.t - m.b, x = (km) => m.l + pw * km / 160,          // (a phone gets its own drawing: only the 2016 hole is named, the table under it has the rest)
        y = (depth) => m.t + ph * depth / 3000, c = TD.compareFloor(TL);
    const line = (f) => { let d = ''; for (let k = 0; k <= 160; k++) d += `${k ? 'L' : 'M'}${x(k).toFixed(1)} ${y(f(k)).toFixed(1)}`; return d; }, found = (km) => -TD.between(TD.BURIED_KNOTS, km), ours = (km) => -TD.freshM(TL, km);
    const gx = [0, 40, 80, 120, 160].map((k) => `<line x1="${x(k)}" x2="${x(k)}" y1="${m.t}" y2="${H - m.b}" stroke="${GRID}"/><text x="${x(k)}" y="${H - m.b + 15}" fill="${MUTED}" font-size="11" text-anchor="middle">${k}</text>`).join('');
    const gy = [0, 1000, 2000, 3000].map((d) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(d)}" y2="${y(d)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${y(d) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${d ? `${d / 1000} km` : 'sea level'}</text>`).join('');
    const wells = TD.WELLS.map((w) => { const right = w.rKm > 140 || w.key === 'S1', up = w.key === 'S1' || w.key === 'M0077'; return `<g data-well="${w.key}" data-tip="${esc(`${w.name}\n${w.rKm} km from the middle\ncrater's rock ${Math.round(w.depthM)} m down`)}"><rect x="${x(w.rKm) - 9}" y="${m.t}" width="18" height="${ph}" fill="transparent"/><line x1="${x(w.rKm)}" x2="${x(w.rKm)}" y1="${y(0)}" y2="${y(w.depthM)}" stroke="${INK2}" stroke-width="1"/><circle cx="${x(w.rKm)}" cy="${y(w.depthM)}" r="4.5" fill="${INK}" stroke="${SURFACE}" stroke-width="2"/><text x="${x(w.rKm) + (right ? -8 : 8)}" y="${y(w.depthM) + (up ? -7 : 16)}" fill="${INK2}" stroke="${SURFACE}" stroke-width="3" paint-order="stroke" font-size="11" text-anchor="${right ? 'end' : 'start'}">${!tiny ? esc(w.name) : w.key === 'M0077' ? '2016' : ''}</text></g>`; }).join('');
    $('chx-now-chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Section from the middle of the crater outward. Wells find the crater's rock about a kilometre down in the middle, 617 metres down on the ring of peaks and 200 to 330 metres down outside. The crater this page works out lies up to 1.7 kilometres deeper.">
      ${gx}${gy}<path d="${line(found)}L${x(160)} ${y(0)}L${x(0)} ${y(0)}Z" fill="#d8c79a" fill-opacity=".20"/><path d="${line(ours)}" fill="none" stroke="${ORANGE}" stroke-width="2"/>
      <rect x="${x(36)}" y="${y(c.ringThenM[0])}" width="${x(54) - x(36)}" height="${y(c.ringThenM[1]) - y(c.ringThenM[0])}" fill="${BLUE}" fill-opacity=".45" data-tip="Sea over the ring of peaks within about 30,000 years of the impact:\n600 to 700 m (Lowery et al. 2018)"/>
      <path d="${line(found)}" fill="none" stroke="${INK}" stroke-width="2"/>${wells}<text x="${m.l + pw / 2}" y="${H - 6}" fill="${MUTED}" font-size="11" text-anchor="middle">km from the middle ${tiny ? '' : 'of the crater '}(heights drawn ${Math.round((ph / 3) / (pw / 160))} times too tall)</text></svg>`;
    const km1 = (v) => fx(v / 1000, 1);
    $('chx-now-miss').innerHTML = `<b>Our crater is too deep.</b> The wells were never used to work it out, so they are a fair test, and it fails it. In the middle they reach the crater's rock ${km1(c.floorWellsM)} km below the sea. Ours lies ${km1(c.floorOursM)} km down, or ${km1(c.floorOursM - c.assumedSeaM)} if there had been no sea at all. At its edge our rim stands ${km1(c.rimOursM)} km above the old sea floor; no well finds a trace of that. Some of the difference is to be expected: broken rock washed back in, and the rim wore down. We cannot say how much, and the page's crater has not been changed to fit.`;
    $('chx-now-wells').querySelector('tbody').innerHTML = TD.WELLS.map((w) => `<tr><td>${esc(w.name)}</td><td class="num">${w.rKm} km</td><td class="num">${Math.round(w.depthM)} m</td><td>${esc(w.source)}</td><td>${badge(w.verified)}</td></tr>`).join('');
    const F = TD.COVER, at = (a) => TD.coverM(a);
    $('chx-now-fill').textContent = `Seventeen fossil dates in the core tell how fast it filled. In the first ${fx(F[0][0] - TD.SLOW_END_MA, 1)} million years only ${fx(at(TD.SLOW_END_MA), 0)} m settled on the ring of peaks, and there are gaps where even that was washed away. In the next ${fx(TD.SLOW_END_MA - TD.LAST_DATED_MA, 1)} million years came ${fx(at(TD.LAST_DATED_MA) - at(TD.SLOW_END_MA), 0)} m. After that nothing is dated. The mean over all of it is ${fx(at(0) / F[0][0], 0)} m in a million years: about the thickness of a sheet of paper every ${fx(0.1 / (at(0) / F[0][0] / 1000), 0)} years.`;
    const rows = (A) => [...TD.RINGS.map((q) => ({ ...q, r: `${fx(q.radiusKm, q.radiusKm % 1 ? 1 : 0)}${q.pm ? ` ± ${q.pm}` : ''} km` })), { radiusKm: TL.finalRadiusKm, name: 'rim worked out on this page', r: `${fx(TL.finalRadiusKm, 0)} km`, how: 'from the size of the asteroid', source: 'Step 1', own: true }, ...(A ? [{ radiusKm: A.radiusKm, name: 'the groove in the ground', r: `${fx(A.radiusSpan[0], 0)}–${fx(A.radiusSpan[1], 0)} km`, how: 'the search below', source: 'this page', own: true }] : [])].sort((a, b) => a.radiusKm - b.radiusKm);
    const table = (A) => { $('chx-now-rings').querySelector('tbody').innerHTML = rows(A).map((q) => `<tr${q.own ? ' data-own="1"' : ''}><td>${q.own ? `<b>${esc(q.name)}</b>` : esc(q.name)}</td><td class="num">${q.r}</td><td>${esc(q.how)}</td><td>${esc(q.source)}</td><td>${q.own ? '<span class="chx-badge model">our result</span>' : badge(q.verified)}</td></tr>`).join(''); };
    table(null); $('chx-now-ring').textContent = 'Loading the search…';
    fetch('data/chicxulub/today.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then((head) => {
        const A = TD.ringAnswer(head); table(A); W2.ring = A;
        $('chx-now-ring').innerHTML = `<b>Yes, as far as a circle can tell.</b> We laid ${A.tried.toLocaleString('en-US')} circles on the map of hollows, with centres all over the northern peninsula and radii from 40 to 140 km. The one that fits best has a radius of ${fx(A.radiusKm, 0)} km and its centre is ${fx(A.fromCentreKm, 0)} km from the crater's. Nothing about the crater went into the search. A point picked blindly would fall that near about once in ${(Math.round(1 / A.luck / 1000) * 1000).toLocaleString('en-US')} tries. The groove runs some ${fx(A.radiusKm - TL.finalRadiusKm, 0)} km outside the rim this page works out, between two steps that seismic lines find in the buried rock.`;
        $('chx-now-how').textContent = `A circle scores by how much deeper than usual the ground's hollows are along the part of it that lies on land, counting only circles with at least 120 km on land. The search was run ${A.ways} times with different smoothing, disc sizes and measures of "usual". All ${A.ways} times the best circle was centred ${fx(A.offSpan[0], 0)} to ${fx(A.offSpan[1], 0)} km from the crater, with a radius of ${fx(A.radiusSpan[0], 0)} to ${fx(A.radiusSpan[1], 0)} km; the best circle anywhere else scored ${fx(Math.min(...A.margins), 1)} to ${fx(Math.max(...A.margins), 1)} lower (the best scores ${fx(A.score, 1)}). In 1993 a ring of more than 200 sinkholes was traced on satellite pictures: 82.5 ± 2.5 km in radius, centred on the coast 17 km east of Progreso. That is ${fx(Math.hypot(A.E - TD.CENOTE_CENTRE.E, A.N - TD.CENOTE_CENTRE.N), 0)} km from the centre of our circle, which was found from heights alone. A radar track read hollows 5 to 10 m deep where it crossed that ring; our map, smoothed over 800 m, reads 2 to 4. The usual explanation is that ground water follows the broken rock over the buried rim and dissolves the limestone there. This page finds the groove; it does not test the explanation. An earlier try of ours, with coarser heights, found nothing it could rely on.`;
    }).catch(() => { $('chx-now-ring').textContent = 'The search result did not load. The published rings are below.'; });
}
const W2 = {};
$('chx-now-open').addEventListener('click', () => { $('chx-watch').scrollIntoView({ block: 'start' }); if (!TODAY) setToday(true); });

/** The three winters side by side, month by month at Tanis: small multiples on the same scales; pressing one chooses it (setWinter). */
function renderWinters() {
    const el = $('chx-winters'); if (!el) return; $('chx-winter-about').textContent = W.winter.about; const Wd = 300, h1 = 34, h2 = 128, m = { l: 34, r: 8, t: 14 }, gap = 22, years = 8, H = m.t + h1 + gap + h2 + 32, top2 = m.t + h1 + gap, pw = Wd - m.l - m.r, lo = -34, hi = 32, place = WI.placeOf('tanis');
    const x = (y) => m.l + pw * y / years, yL = (f) => m.t + h1 * (1 - f), yT = (k) => top2 + h2 * (hi - k) / (hi - lo), at = (w, y) => LA.placeTemp(place, y, w, { seasons: true }), was = (y) => LA.placeTemp(place, -1, AF.WINTERS.soot, { seasons: true, month: Se.monthAt(y) }), n = 24 * years, sg = (k) => `${k < -0.5 ? '−' : ''}${Math.abs(Math.round(k))} °C`;
    const path = (f, yy) => Array.from({ length: n + 1 }, (_, i) => `${i ? 'L' : 'M'}${x(i / 24).toFixed(1)} ${yy(f(Math.max(1e-4, i / 24))).toFixed(1)}`).join(''), before = path(was, yT);
    el.innerHTML = Object.values(AF.WINTERS).map((w) => {
        const T = w.track(), cold = path((y) => Math.min(0, at(w, y)), yT), warmed = Array.from({ length: years }, (_, k) => Se.nextMonth(6.5) + k), good = warmed.findIndex((y, k) => k > 0 && at(w, y) > was(y) - 12 && warmed.slice(0, k).some((q) => at(w, q) < was(q) - 12));
        const hover = Array.from({ length: 12 * years }, (_, i) => { const y = (i + 0.5) / 12, q = w.clearing(y); return `<rect x="${x(i / 12).toFixed(1)}" y="${m.t}" width="${(pw / 12 / years).toFixed(2)}" height="${top2 + h2 - m.t}" fill="transparent" data-tip="${esc(`${w.name}: ${Se.monthName(y)}, ${y < 1 ? `${i} months` : `${fx(y, 1)} years`} after\nTanis ${sg(at(w, y))}; before the impact ${sg(was(y))}\nsunlight ${q < 0.001 ? 'less than 0.1' : fx(q * 100, q < 0.1 ? 1 : 0)} %`)}"/>`; }).join('');
        return `<figure class="chx-win" data-on="${w === W.winter ? 1 : 0}"><button type="button" data-v="${w.key}" aria-pressed="${w === W.winter}" title="Tell the page by this winter">${w.name}</button>
          <svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="${w.name}: sunlight, and the temperature at Tanis month by month, over eight years">
          ${[0, 2, 4, 6, 8].map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${top2 + h2}" stroke="${GRID}"/><text x="${x(t)}" y="${H - 17}" fill="${MUTED}" font-size="9.5" text-anchor="middle">${t}</text>`).join('')}
          ${[0, 1].map((f) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${yL(f)}" y2="${yL(f)}" stroke="${GRID}"/><text x="${m.l - 5}" y="${yL(f) + 3}" fill="${MUTED}" font-size="9.5" text-anchor="end">${f * 100} %</text>`).join('')}
          ${[-30, -15, 0, 15, 30].map((k) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${yT(k)}" y2="${yT(k)}" stroke="${k ? GRID : MUTED}"/><text x="${m.l - 5}" y="${yT(k) + 3}" fill="${MUTED}" font-size="9.5" text-anchor="end">${k < 0 ? '−' : ''}${Math.abs(k)}°</text>`).join('')}
          <text x="${m.l}" y="${m.t - 4}" fill="${INK2}" font-size="9.5">Sunlight</text><text x="${m.l}" y="${top2 - 5}" fill="${INK2}" font-size="9.5">Temperature at Tanis, month by month</text>
          <path d="${path((y) => w.clearing(y), yL)}L${x(years)} ${yL(0)}L${x(0)} ${yL(0)}Z" fill="${INK}" fill-opacity=".22"/><path d="${path((y) => w.clearing(y), yL)}" fill="none" stroke="${INK}" stroke-width="1.5"/>
          <path d="${cold}L${x(years)} ${yT(0)}L${x(0)} ${yT(0)}Z" fill="${BLUE}" fill-opacity=".30"/>
          <path d="${before}" fill="none" stroke="${MUTED}" stroke-width="1" stroke-opacity=".75"/><path data-line="tanis" d="${path((y) => at(w, y), yT)}" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
          <text x="${m.l + pw / 2}" y="${H - 4}" fill="${MUTED}" font-size="9.5" text-anchor="middle">years after the impact</text>${hover}</svg>
          <figcaption>${T.lightYr ? `Under 1 % of the sunlight for ${fx(12 * T.lightYr, 0)} months.` : `Never less than ${fx(100 * T.leastLight, T.leastLight < 0.1 ? 1 : 0)} % of the light.`} The first July averages ${sg(at(w, warmed[0]))}${good > 0 ? `, the ${['', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'][good]} ${sg(at(w, warmed[good]))}: the first real summer` : ''}.</figcaption></figure>`;
    }).join('');
    $('chx-winters-table').querySelector('tbody').innerHTML = Array.from({ length: years }, (_, k) => { const j = Se.nextMonth(6.5) + k, d = Se.nextMonth(0.5) + k, W3 = Object.values(AF.WINTERS); return `<tr><td>${k + 1}</td>${W3.map((w) => `<td class="num">${sg(at(w, j))}</td>`).join('')}${W3.map((w) => `<td class="num">${sg(at(w, d))}</td>`).join('')}</tr>`; }).join('') + `<tr><td>before</td>${`<td class="num">${sg(was(Se.nextMonth(6.5)))}</td>`.repeat(3)}${`<td class="num">${sg(was(Se.nextMonth(0.5)))}</td>`.repeat(3)}</tr>`;
}

function renderClimate() {
    const soot = O.CLIMATE_TARGETS.find((c) => c.id === 'soot'), win = W.winter, T = win.track(), Y = AF.yearly(T), years = 20, RUN = AF.RUN_OF[win.key], pub = AF.RUNS[RUN], L = win.clearing;
    const Wd = 900, h1 = 78, h2 = 250, gap = 34, m = { l: 60, r: 150, t: 18 }, pw = Wd - m.l - m.r, H = m.t + h1 + gap + h2 + 34, top2 = m.t + h1 + gap, tMin = -32, tMax = 4;
    const x = (t) => m.l + pw * t / years, yL = (f) => m.t + h1 * (1 - f), yT = (k) => top2 + h2 * (tMax - k) / (tMax - tMin), n = Math.round(years / T.dt), deg = (k, d = 0) => `${k < -0.049 ? '−' : k > 0.049 ? '+' : ''}${fx(Math.abs(k), d)} °C`;
    const line = (f, yy) => { let d = ''; for (let i = 0; i <= n; i += 3) d += `${d ? 'L' : 'M'}${x(i * T.dt).toFixed(1)} ${yy(f(i)).toFixed(1)}`; return d; };
    const xt = [0, 2, 5, 10, 15, 20].map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${top2 + h2}" stroke="${GRID}"/><text x="${x(t)}" y="${H - 16}" fill="${MUTED}" font-size="11" text-anchor="middle">${t}</text>`).join('');
    const tl = [0, -10, -20, -30].map((k) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${yT(k)}" y2="${yT(k)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${yT(k) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${k === 0 ? '0' : `−${-k}`} °C</text>`).join('');
    const ll = [0, 1].map((f) => `<line x1="${m.l}" x2="${m.l + pw}" y1="${yL(f)}" y2="${yL(f)}" stroke="${GRID}"/><text x="${m.l - 8}" y="${yL(f) + 4}" fill="${MUTED}" font-size="11" text-anchor="end">${f * 100} %</text>`).join('');
    // the published points are means over a year: each is drawn in the middle of its own
    const others = Object.entries(AF.RUNS).filter(([k]) => k !== RUN).map(([k, r]) => `<path data-run="${k}" d="${r.map((v, y) => `${y ? 'L' : 'M'}${x(y ? y - 0.5 : 0).toFixed(1)} ${yT(v).toFixed(1)}`).join('')}" fill="none" stroke="${MUTED}" stroke-width="1" stroke-opacity=".5"/>`).join('');
    const dots = pub.slice(1).map((v, i) => `<circle data-year="${i + 1}" cx="${x(i + 0.5).toFixed(1)}" cy="${yT(v).toFixed(1)}" r="4" fill="#0b0f1d" stroke="${INK}" stroke-width="1.6"/>`).join('');
    const hover = Array.from({ length: years }, (_, i) => `<rect x="${x(i)}" y="${m.t}" width="${pw / years}" height="${top2 + h2 - m.t}" fill="transparent" data-tip="${esc(`Year ${i + 1} (mean over it)\nsunlight at its middle: ${(() => { const f = L(i + 0.5); return f < 0.001 ? 'less than 0.1' : fx(f * 100, f < 0.1 ? 1 : 0); })()} %\nland ${deg(Y[i + 1].land, 1)}, sea ${deg(Y[i + 1].sea, 1)}, planet ${deg(Y[i + 1].global, 1)}\nthe same run off the review\'s figure: ${deg(pub[i + 1], 1)}\nall eight runs: ${deg(Math.min(...Object.values(AF.RUNS).map((r) => r[i + 1])), 1)} to ${deg(Math.max(...Object.values(AF.RUNS).map((r) => r[i + 1])), 1)}`)}"/>`).join('');
    const dark = T.lightYr ? `too dark for plants for ${fx(12 * T.lightYr, 0)} months; half the light after ${fx(T.halfLightYr, 1)} years` : `never less than ${fx(100 * T.leastLight, T.leastLight < 0.1 ? 1 : 0)} % of the light; half of it back after ${fx(T.halfLightYr, 1)} years`;
    $('chx-climate').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Sunlight, and the temperature of the land, the sea and the whole planet, over the twenty years after the impact, with eight published climate runs">
      ${xt}${ll}${tl}
      <text x="${m.l}" y="${m.t - 5}" fill="${INK2}" font-size="11">Sunlight reaching the ground</text>
      <text x="${m.l}" y="${top2 - 5}" fill="${INK2}" font-size="11">Temperature, change of the yearly mean</text>
      ${T.lightYr ? `<rect x="${x(0)}" y="${m.t}" width="${x(T.lightYr) - x(0)}" height="${h1}" fill="rgba(255,255,255,.05)"/>` : ''}
      <text x="${x(7.2)}" y="${yL(0.12)}" fill="${INK2}" font-size="11">${dark}</text>
      <path data-line="light" d="${line((i) => L(i * T.dt), yL)}" fill="none" stroke="${INK}" stroke-width="2"/>
      ${others}
      <path data-line="sea" d="${line((i) => T.sea[i], yT)}" fill="none" stroke="${BLUE}" stroke-width="2"/>
      <path data-line="land" d="${line((i) => T.land[i], yT)}" fill="none" stroke="${ORANGE}" stroke-width="2"/>
      <path data-line="planet" d="${line((i) => T.global[i], yT)}" fill="none" stroke="${INK}" stroke-width="2"/>
      ${dots}
      <text x="${x(Math.max(1.9, T.coldestYr + 1.65))}" y="${yT(-T.landK) + 4}" fill="${INK2}" font-size="12">land, down to ${deg(-T.landK)}</text>
      <text x="${m.l + pw + 8}" y="${yT(0) + 4}" fill="${INK2}" font-size="11">before the impact</text>
      <text x="${x(6.3)}" y="${yT(-19)}" fill="${INK2}" font-size="11">thin lines: the other seven published runs</text>
      <text x="${m.l + pw / 2}" y="${H - 2}" fill="${MUTED}" font-size="11" text-anchor="middle">years after the impact</text>
      ${hover}</svg>`;
    $('chx-climate-legend').innerHTML = `<span><i class="line" style="background:${ORANGE}"></i>land</span><span><i class="line" style="background:${BLUE}"></i>sea</span><span><i class="line" style="background:${INK}"></i>whole planet (and sunlight, above)</span><span><i style="background:#0b0f1d;border:2px solid ${INK};border-radius:50%"></i>the same run as printed in a review (Morgan et al. 2022)</span>`;
    // what else there is to hold it against
    const shelf = (() => { let s = 0; const k = 240; for (let i = 1; i <= k; i++) s += win.tempAt(35, false, i / 12) - win.tempAt(35, false, 0); return { mean: s / k, low: Math.min(...Array.from({ length: k }, (_, i) => win.tempAt(35, false, (i + 1) / 12))) - AF.tempAt(35, false, 0) }; })(), all = Object.values(AF.RUNS), worst = all.map((r) => Math.min(...r));
    const rows = [
        ['How cold the planet gets', deg(-T.coldestK), `${deg(Math.max(...worst))} to ${deg(Math.min(...worst))} in the eight published runs`],
        ['How long until it is within 2 °C again', `${fx(T.nearlyYr, 0)} years`, `${AF.BACK_RANGE.lo} to more than ${AF.BACK_RANGE.hi} years in the eight runs`],
        ['How many times more the land cools than the sea', fx(T.landK / T.seaK, 1), `${fx(AF.OTHER.landK / AF.OTHER.seaK, 1)} in another team's maps (Brugger et al. 2021)`],
        ['Too dark for plants to grow', T.lightYr ? `${fx(12 * T.lightYr, 0)} months` : 'never, by the usual 1 % of sunlight', 'almost two years in a third team\'s dust runs (Senel et al. 2023, seen in search results)'],
        ['Surface sea off Texas and New Jersey', `${deg(shelf.mean)} over twenty years, ${deg(shelf.low)} at its coldest`, '6–7 °C colder in the months to decades after: MEASURED, from molecules in the sediment'],
    ];
    $('chx-climate-check').querySelector('tbody').innerHTML = rows.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('');
    renderWinters();
    const about = { sulfur: `The light never fell below ${fx(100 * T.leastLight, 0)} %, and half of it was back after ${fx(T.halfLightYr, 1)} years. That was enough to freeze the land all the same, and for as long as under the soot.`, dust: `The Sun was all but gone for a few weeks, and half the light was back after ${fx(12 * T.halfLightYr, 0)} months. The land grew ${fx(T.landK, 0)} °C colder at most, and after two years it was nearly as warm as before.` }[win.key];
    const sub = $('chx-climate-sub'); sub.dataset.soot ??= sub.textContent; sub.textContent = about ?? sub.dataset.soot;
    const co2 = M.co2Forcing(O.VOLATILES.co2Gt.value), re = M.reentryHeating();
    $('chx-climate-note').textContent = `The page is told by the soot run, which put ${soot.massTg.toLocaleString('en-US')} million tonnes of soot into the upper air, more than some of the evidence supports (see the soot rows in the evidence table). The same team ran the same model with sulfur alone and with dust alone; the real cloud held all three. Nothing on this page is fitted to them or by them: their months of light and their temperatures by latitude, land and sea apart, are used as they are. They start in January. In the far north its first weeks are warmer than a usual January, because the heated upper air shines down on land that had little Sun to lose; the impact came in the northern spring, so for the first six months the page takes the pace of the cooling from the tropics, where the starting month hardly matters. A month of the year is put together the same way: what each calendar month adds to the yearly mean is read at the two times the run passed that month, before and after, and joined between them. Started in January, that gives the run's own months back. The eight published runs differ more from each other than any of this. Left out: inland against coast, the weather within a month, and the first hours, when re-entering debris heated the upper air by up to ${fx(re.fluxWm2 / 1000, 0)} kW/m² (an upper bound); and the ${O.VOLATILES.co2Gt.value} billion tonnes of CO₂, worth about +${fx(co2.forcingWm2 / 1.2, 1)} °C once the sky cleared.`;
}

// ── the 3-D stage ───────────────────────────────────────────────────────────
// three.js is imported dynamically so a browser without WebGL still gets the
// rest of the page; the stage draws scene-model.js and nothing else.
const TL = SM.timeline(FWD, { fromAzimuthDeg: O.TRAJECTORY.fromAzimuthDeg.value });
const W = { t: -SM.APPROACH_S, s: 0, playing: false, stage: null, last: 0, loopS: 70, follow: true, view: 'approach', winter: AF.winterOf(new URLSearchParams(location.search).get('winter')) };
// the scene's own marks, plus ONE seismic mark (seismic.js's arrival time): the stretch between the
// crater and the debris is already crowded, and three marks there covered "crater formed" (measured)
const eventsOf = (winter) => SM.timelineEvents(TL, winter).concat([
    { t: Q.arrivalS('R', 180), id: 'antipode', label: 'waves meet at the antipode' },
].map((e) => ({ ...e, slider: SM.timeToSlider(e.t) }))).sort((a, b) => a.t - b.t);
let EVENTS = eventsOf(AF.WINTERS.soot);
const kmRound = (km) => (km >= 1000 ? `${(Math.round(km / 100) * 100).toLocaleString('en-US')} km` : `${Math.round(km / 10) * 10} km`);
/** One button per event on the slider's own axis; a mark with no room for its words keeps its tick (marks.js). */
function layMarks() {
    const el = $('chx-clock-marks'), wide = el.clientWidth || 1200;
    const at = markRows(EVENTS.map((e) => ({ id: e.id, label: e.label, x: e.slider * wide })), wide, ['contact', 'crater', 'dark', 'light', 'debris', 'tsunami', 'bowl', 'antipode']);
    el.innerHTML = EVENTS.map((e) => { const row = at.get(e.id), show = row >= 0; return `<button type="button" data-ev="${e.id}" data-t="${e.t}" data-row="${show ? row : 0}"${show ? '' : ` data-bare="1" aria-label="${esc(e.label)}"`} title="${esc(e.label)}, ${esc(SM.formatClock(e.t))}" style="left:${(e.slider * 100).toFixed(2)}%" data-past="${e.t <= W.t ? 1 : 0}">${show ? esc(e.label) : ''}</button>`; }).join('');
}
function buildClock() {
    layMarks(); let wide = $('chx-clock-marks').clientWidth;
    new ResizeObserver(() => { const w = $('chx-clock-marks').clientWidth; if (w && w !== wide) { wide = w; layMarks(); } }).observe($('chx-clock-marks'));
    $('chx-clock-marks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (W.playing) setPlaying(false); setStageTime(Number(b.dataset.t)); });
    EVENTS = eventsOf(W.winter); layMarks(); layStrip(); winterButtons();
}
/** The strip over the slider: sunlight and temperature on its axis (two small rows, one x axis, no second y scale), for the winter chosen. */
function layStrip() {
    const Wd = 1000, hL = 26, hT = 30, gap = 6, H = hL + gap + hT, n = 400, c = SM.climateTrack(W.winter), deep = SM.climateTrack().landK * 1.03;      // (one scale for all three, so that they can be compared)
    let dL = '', dT = '', dG = '';
    for (let k = 0; k <= n; k++) {
        const s = k / n, sky = SM.skyAt(SM.sliderToTime(s), W.winter), x = (s * Wd).toFixed(1);
        dL += `${k ? 'L' : 'M'}${x} ${(hL * (1 - sky.light)).toFixed(1)}`;
        dT += `${k ? 'L' : 'M'}${x} ${(hL + gap + hT * Math.min(1, -sky.seaK / deep)).toFixed(1)}`; dG += `${k ? 'L' : 'M'}${x} ${(hL + gap + hT * Math.min(1, -sky.landK / deep)).toFixed(1)}`;
    }
    const x0 = SM.timeToSlider(0) * Wd;
    $('chx-clock-strip').innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" preserveAspectRatio="none" role="img" aria-label="Sunlight, and the temperature of land and sea, along the timeline">
      ${c.darkEndS ? `<rect x="${SM.timeToSlider(c.darkStartS) * Wd}" y="0" width="${(SM.timeToSlider(c.darkEndS) - SM.timeToSlider(c.darkStartS)) * Wd}" height="${hL}" fill="rgba(255,255,255,.06)"/>` : ''}
      <line x1="0" x2="${Wd}" y1="${hL}" y2="${hL}" stroke="${GRID}" vector-effect="non-scaling-stroke"/><line x1="0" x2="${Wd}" y1="${hL + gap}" y2="${hL + gap}" stroke="${GRID}" vector-effect="non-scaling-stroke"/>
      <line x1="${x0}" x2="${x0}" y1="0" y2="${H}" stroke="${GRID}" vector-effect="non-scaling-stroke"/>
      <path d="${dL}" fill="none" stroke="${INK}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      <path d="${dT}" fill="none" stroke="${BLUE}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      <path d="${dG}" fill="none" stroke="${ORANGE}" stroke-width="1.6" stroke-opacity=".85" vector-effect="non-scaling-stroke"/>
      <line id="chx-clock-head" x1="0" x2="0" y1="0" y2="${H}" stroke="${INK}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}
const DUST0 = AT.dustModel();
/** The numbers in the stage's fine print about the steam and the sea's surface (sea-air.js), once. */
function renderSeaAir() {
    const el = $('chx-sea-nums'); if (!el) return;
    const s = SA.steamHistory(TL), sk = SA.seaSkinBoil(2000);
    el.textContent = !s.ok ? '' : ` For this impact: the sheet crosses the floor in about ${Math.round(s.crossS / 60)} minutes; at its strongest the floor gives up ${(s.peak.powerW / 1e12).toFixed(0)} million megawatts, boiling ${(s.peak.steamKgS / 1e6).toFixed(0)} thousand tonnes of water a second; over the ${(Math.round((s.endS - s.startS) / 360) / 10)} hours until the pool covers the floor, ${(s.totalSteamKg / 1e12).toFixed(2)} km³ of sea water in all. Each square metre of floor gives up enough heat to boil a layer ${Math.round(s.filmBoiledM * 100)} cm deep; a kilometre of water over it warms by ${s.poolWarmingK.toFixed(2)} °C instead.${sk ? ` Under the glowing sky 2,000 km away the surface could lose up to ${sk.boiledMm.toFixed(0)} mm.` : ''}`;
}
/** The numbers in the fine print about the rain (sea-air.js rainHistory), once. */
function renderRain() {
    const el = $('chx-rain-nums'); if (!el) return;
    const r = SA.rainHistory(TL);
    if (!r.ok) { el.textContent = ''; return; }
    const col = SA.plumeColumn(1e12), meanMm = 1000 * r.rainKg / 1000 / (Math.PI * (r.endRadiusKm * 1000) ** 2);
    el.textContent = ` For this impact: ${(r.rainKg / 1e12).toFixed(2)} km³ of rain in all (${(r.steamKg / 1e12).toFixed(2)} km³ of steam and ${(r.entrainedKg / 1e12).toFixed(3)} km³ wrung out of the air mixed in), falling from about ${Math.round(r.startS / 60)} minutes to ${(r.endS / 3600).toFixed(1)} hours after impact under a cloud that grows to ${Math.round(r.endRadiusKm)} km in radius. Spread over that footprint it is ${meanMm.toFixed(0)} mm; ${Math.round(r.depthAt(50) * 1000)} mm falls 50 km out, and far more under the column itself, where the cloud is still narrow (up to ${Math.round(r.peak.rateMmH).toLocaleString('en-US')} mm an hour by this even-spread rule, a rough number). The rain arrives ${Math.round(r.peak.delayS / 60)} minutes after the steam that made it left the floor. Integrated, the plume equations put the top at ${col.topCoeff.toFixed(2)} F^¼ N^-¾ for an entrainment rate of ${SA.RAIN.alpha}, against the recalled law's 5.0.`;
}
function renderStageText() {
    if (STAND || TODAY || FILM) return;        // the film, the ground view and the crater today write their own words (chicxulub/stand.js, today-view.js)
    const ph = SW.wavePhase(W.t) ?? SM.phaseAt(TL, W.t, W.winter, { seasons: seasonShown() }), st = SM.impactorState(TL, W.t), fr = SM.frontsAt(W.t), sky = SM.skyAt(W.t, W.winter), local = W.t <= SM.END_S, month = seasonShown() ? Se.monthName(W.t / SM.YEAR_S) : null;
    $('chx-stage-clock').textContent = SM.formatClock(W.t) + (month ? ` · ${month}` : '');
    $('chx-stage-phase').querySelector('b').textContent = ph.title;
    $('chx-stage-phase').querySelector('span').textContent = ph.text;
    const st0 = W.stage?.state;
    $('chx-stage-note').textContent = [st0?.exaggeration > 1 ? `ground relief drawn ×${st0.exaggeration}` : 'true scale · 1 unit = 1 km', st0?.shaking ? `shaking drawn ×${st0.shakeX}` : '', TL.runs && W.t > 0 && W.t < TL.collapseEndS ? 'crater: Collins et al. 2020 (CC BY 4.0)' : '', (W.stage && W.clear > 0.5 && W.t > 1.5 * 86400 && W.winter.clearing(W.t / SM.YEAR_S) < 0.9) ? `the ${W.winter.key === 'sulfur' ? 'haze' : 'dust'} is left out so you can see the ground; ${W.winter.clearing(W.t / SM.YEAR_S) < 0.001 ? 'down there it is dark' : `down there ${(() => { const f = 100 * W.winter.clearing(W.t / SM.YEAR_S); return f < 9.5 ? f.toFixed(1) : Math.round(f); })()} % of normal sunlight arrives`}` : '', st0?.sea && st0.filled > 0 && st0.filled < 0.999 ? `crater ${Math.round(st0.filled * 100)} % flooded` : ''].filter(Boolean).join(' · ');
    if ($('chx-air-rung')) $('chx-air-rung').textContent = !st0 ? '' : !st0.air ? 'The air is switched off in this view (?air=0): black sky, and the fireball as flat sprites.' : st0.airQuality === 'low' ? 'This browser is drawing without a graphics card, so the fireball and plume are marched in fewer steps and look grainier than they should.' : '';
    const s = SM.timeToSlider(W.t);
    $('chx-clock-head')?.setAttribute('x1', s * 1000); $('chx-clock-head')?.setAttribute('x2', s * 1000);
    for (const b of $('chx-clock-marks').children) b.dataset.past = Number(b.dataset.t) <= W.t ? '1' : '0';
    const front = (f) => (W.t <= 0 ? '—' : f.done ? 'right round the planet' : kmRound(f.km));
    const rows = [
        ['Asteroid', W.t <= 0 ? `${fx(st.altitudeKm, 0)} km up · ${fx(Math.hypot(st.east, st.north), 0)} km away along the ground` : st.remaining > 0 ? `${Math.round((1 - st.remaining) * 100)} % consumed` : (() => { const left = TL.runs && W.t >= 8 && W.t <= 600 ? RK.asteroidLeftKm(TL, W.t).mostKm : 0; return `gone — vapour and melt${left >= 0.5 ? `. In the published run what is left of it lies on top of the melted rock, up to ${fx(left, 0)} km thick` : ''}`; })()],
        ['Hole', W.t <= 0 ? '—' : `${fx(2 * SM.craterRadiusKm(TL, W.t), 0)} km across · centre ${fx(SM.surfaceHeightKm(TL, 0, W.t), 1)} km`],
        ['Reached so far', W.t <= 0 ? '—' : `debris ${front(fr.debris)} · blast ${front(fr.blast)} · tsunami ${(() => { const w = W.t > 60 ? SW.frontNow(W.t) : null; return w && w.km[1] < 600 ? kmRound((w.km[0] + w.km[1]) / 2) : front(fr.tsunami); })()}`],      // (the computed front while it is on the sea round the crater)
        ['Seismic waves', W.t <= 0 ? '—' : (() => { const wf = Q.wavefrontsAt(W.t), r = wf.R; return `P ${front(wf.P)} · S ${front(wf.S)} · surface ${r.orbit === 1 ? kmRound(r.km) : r.orbit === 2 ? 'through the antipode, coming back' : r.orbit === 3 ? 'back past the crater, fading' : 'died away'}`; })()],
    ];
    // the wall sliding back in and the melt's crust (rock.js)
    if (TL.runs && W.t > 0) {
        const sl = RK.slideNow(TL, W.t), m = RK.meltFace(TL, W.t);
        if (sl.movedKm > 0.5 && !sl.over) rows.push(['Landslide', `the broken edge of the sea floor has slid ${fx(sl.movedKm, 0)} km back into the hole${sl.ms >= 20 ? `, now at about ${Math.round(sl.ms / 10) * 10} m/s (${Math.round(sl.ms * 3.6 / 50) * 50} km/h)` : ''}, in the published run`]);
        else if (sl.over && local) rows.push(['Landslide', `over: ${fx(sl.movedKm, 0)} km of sea floor slid in, in the published run`]);
        const K = (x) => (Math.round(x / 50) * 50).toLocaleString('en-US');
        if (W.t >= 5 && local) rows.push(['Melt', RK.dryShare(TL, W.t) < 0.02 ? `the returning sea has covered it and put out its glow; under a chilled face it is still about ${K(m.bulkK)} K` : m.open > 0.7 ? `about ${K(m.bulkK)} K at its face, torn open faster than it can crust over` : `a crust at about ${K(m.skinK)} K, with ${K(m.bulkK)} K melt showing through ${m.open >= 0.1 ? Math.round(m.open * 100) : (m.open * 100).toFixed(m.open >= 0.01 ? 0 : 1)} % of it`]);
    }
    // what glows (glow.js): the fireball's temperature, and the heat of thrown-out rock coming back into the air
    const fbNow = SM.fireballState(TL, W.t);
    if (W.t > 0 && fbNow.opacity > 0.02) rows.push(['Fireball', `${fx(2 * fbNow.radiusKm, 0)} km across · about ${(Math.round(GL.fireballTemperatureK(W.t) / 100) * 100).toLocaleString('en-US')} K`]);
    // the light where the reader looks from (light.js cameraLight, worked out by the stage for its exposure)
    const days = st0?.air && W.t > 0 ? st0.cameraDays : 1;
    if (days > 1.2) rows.push(['Light', `${days < 10 ? days.toFixed(1) : Number(days.toPrecision(days < 100 ? 2 : 1)).toLocaleString('en-US')} times full daylight where you are looking from, nearly all of it from the fire; the exposure is closed to match`]);
    const re = W.t > 0 ? GL.reentryPeakAt(W.t) : null;
    if (re && re.wm2 > 500) rows.push(['Falling rock', `heating the sky most ${kmRound(re.rKm)} away: up to ${fx(re.wm2 / 1000, re.wm2 < 10000 ? 1 : 0)} kW/m² at the top of the air, ${fx(re.solar, re.solar < 10 ? 1 : 0)}× full sunlight (an upper bound; the ground got less)`]);
    // where the sea, the hot rock and the air meet (sea-air.js)
    if (re && re.wm2 > 500) { const sk = SA.seaSkinBoil(re.rKm); if (sk && sk.boiledMm >= 0.1) rows.push(['Sea under it', `enough heat to boil off up to ${fx(sk.boiledMm, sk.boiledMm < 10 ? 1 : 0)} mm of the sea's surface there (an upper bound)`]); }
    const stm = W.t > 0 ? SA.steamHistory(TL).at(W.t) : null;
    if (stm && stm.powerW > SA.STEAM_SHOW.loW) rows.push(['Steam', `the returning sea is a thin sheet over ${fx(stm.areaKm2, 0).toLocaleString('en-US')} km² of melt: about ${fx(stm.steamKgS / 1e6, stm.steamKgS < 1e7 ? 1 : 0)} thousand tonnes of water boil each second, in a plume ${stm.capped ? 'at least' : 'about'} ${fx(stm.topM / 1000, 0)} km high`]);
    const rain = W.t > 0 ? SA.rainHistory(TL) : null, rn = rain ? rain.at(W.t) : null, cl = rain ? rain.cloudAt(W.t) : null;
    if (rn && rn.rateMmH >= 0.1) rows.push(['Rain', `the steam is coming back down: about ${rn.rateMmH >= 10 ? Math.round(rn.rateMmH).toLocaleString('en-US') : rn.rateMmH.toFixed(1)} mm an hour within ${fx(rn.radiusKm, rn.radiusKm < 10 ? 1 : 0)} km of the column, from a cloud ${fx(2 * cl.radiusKm, 0)} km across and ${fx(cl.baseKm, 0)} km up (all of it taken to fall: an upper bound)`]);
    if (local && W.t > 0) { const u = SA.underVeil(COL.run ?? DUST0, W.t, fr.debris.km, 0); if (u.covered > 0) rows.push(['Sky here', u.light < 0.001 ? 'under the cloud of thrown-out dust: less than 0.1 % of the sunlight gets through (drawn dim, not black)' : `the dust is arriving overhead: ${Math.round(u.light * 100)} % of the sunlight left`]); }
    if (!local && W.t > 86400) { const ice = Math.round(W.winter.frozenLand(W.t / SM.YEAR_S, { seasons: !!month }) * 20) * 5; rows.push(['Ground', `land ${fx(Math.abs(sky.landK), 0)} °C colder than before, sea ${fx(Math.abs(sky.seaK), Math.abs(sky.seaK) < 9.5 ? 1 : 0)} · ${ice >= 95 ? 'nearly all' : `about ${ice} %`} of the land frozen (${Math.round(AF.frozenLand(0) * 20) * 5} % before) · ${month ? `that is ${month}, and frozen ground is drawn white` : 'yearly means, drawn white'}`]); }
    if (month) { const yr = W.t / SM.YEAR_S, d = Se.declination(yr); rows.push(['Time of year', `${month}: ${Se.seasonName(1, yr)} in the north, ${Se.seasonName(-1, yr)} in the south; the Sun stands overhead at ${Math.round(Math.abs(d))}° ${d >= 0 ? 'north' : 'south'}`]); }
    if (!local) rows.push(['Sky', `${sky.light < 0.001 ? 'less than 0.1' : sky.light < 0.1 ? (sky.light * 100).toFixed(1) : Math.round(sky.light * 100)} % of normal sunlight · ${sky.tempK > -0.05 ? 'no cooling yet' : `${Math.abs(sky.tempK).toFixed(1)} °C colder`}`]);
    if (!local && COL.run && W.t > 0 && W.winter.key === 'soot') { const k = COL.run.indexAt(W.t), pk = COL.run.dT[k].reduce((a, x) => Math.max(a, x), 0); rows.push(['Dust', COL.run.aloft[k] < 1e-4 ? 'gone' : `optical depth ${fx(COL.run.tau[k], COL.run.tau[k] < 10 ? 1 : 0)}, mostly at ${fx(COL.run.centroidKm[k], 0)} km · by this page's dust model alone ${COL.run.light[k] < 0.001 ? 'under 0.1' : fx(COL.run.light[k] * 100, COL.run.light[k] < 0.1 ? 1 : 0)} % of sunlight (the Sky row is the published climate model) · stratosphere up to +${fx(pk, 0)} °C`]); }
    if (!local) rows.push(['Continents', !st0?.land ? 'hidden' : W.landState === 'loaded' ? 'the land and sea floor of 66 million years ago (Scotese & Wright 2018), the map the tsunami was run over; colours and fine coastline are drawn' : W.landState === 'crust' ? 'the elevation map did not load — a plate model\'s continental crust instead, much of it under shallow sea; pale lines are today\'s coastlines carried back' : W.landState === 'failed' ? 'the 66 Ma map did not load — plain globe' : 'loading the 66 Ma map…']);
    // in the years after, what matters is the ground and the sky: they come first, and what was over on the first day is left out
    if (W.t > SM.YEARS_FROM_S) { const top = ['Time of year', 'Ground', 'Sky', 'Dust', 'Continents']; rows.splice(0, rows.length, ...top.map((k) => rows.find(([q]) => q === k)).filter(Boolean), ['Crater', `${fx(2 * SM.craterRadiusKm(TL, W.t), 0)} km across, under the sea`]); }
    $('chx-stage-kv').innerHTML = rows.filter(([, v]) => v !== '—').map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    renderFarKey();
    drawProfile();
    drawLatSlice();
}
/** The key of the small view: what it shows, and the rings that are on the planet at this moment, in the stage's own colours. */
const FAR_WORDS = { P: 'first seismic waves', S: 'second waves', R: 'surface waves', debris: 'falling rock', blast: 'air blast', tsunami: 'tsunami' };
function renderFarKey() {
    const st = W.stage; if (!st) return;
    const planet = st.overview.shows === 'planet', t = W.t, fr = t > 0 ? { ...SM.frontsAt(t), ...Q.wavefrontsAt(t) } : null;
    const live = planet && fr ? st.fronts.filter((f) => (f.key === 'R' ? fr.R.orbit <= 3 : !fr[f.key].done)) : [];
    const html = (planet ? `<span class="dot" style="--c:#ff8a4c">impact</span>${STAND ? '<span class="dot" style="--c:#ffffff">you</span>' : ''}` : '') + live.map((f) => `<span style="--c:${f.color}">${FAR_WORDS[f.key]}</span>`).join('');
    if (html === W.farHtml) return; W.farHtml = html;
    $('chx-over-key').innerHTML = html; $('chx-over-title').textContent = planet ? 'The whole planet' : 'Close in, at the crater';
    $('chx-overview').setAttribute('aria-label', planet ? 'The same moment seen from far away: the whole planet, with the impact marked' : 'The same moment close in, at the crater');
}
function setView(v, { instant = false } = {}) {
    W.view = v;
    for (const x of $('chx-view').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x.dataset.v === (v === 'years' ? 'planet' : v)));      // (the years after are seen from another side of the same planet)
    W.stage?.fly(v, { instant });
}
/** The bytes of a .gz file, unpacked — unless the host already did (it says so by the missing magic number, not by the name). */
async function gunzip(buf) {
    const bytes = new Uint8Array(buf);
    return bytes[0] === 0x1f && bytes[1] === 0x8b ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) : bytes;
}
// the cut along the asteroid's path: the published run's rock (data/chicxulub/crater-section.*), fetched on the first press
async function loadSection() {
    if (W.section) return W.section;
    const [head, bin] = await Promise.all([fetch('data/chicxulub/crater-section.json').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
        fetch('data/chicxulub/crater-section.bin.gz').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })]);
    return (W.section = CR.decodeSection(await gunzip(bin), head));
}
/** What the colours on the cut face are; shown only while it is on. */
function renderCutKey() {
    const el = $('chx-cutkey'), sw = (k, text) => `<span><i style="background:${W.stage.sectionColours[k]}"></i>${text}</span>`;
    el.hidden = !W.cut || !W.stage;
    if (el.hidden) return;
    el.innerHTML = sw('sediment', 'sea-floor rock (3 km thick)') + sw('crust', 'crust') + sw('mantle', 'mantle (from 33 km down)') + sw('melt', 'melted rock (before the impact: the rock that will melt)')
        + sw('ring', 'rock that ends up as the ring of peaks; it starts 5–14 km down') + '<span>Black grid: drawn straight before the impact, so its bends show how the rock moved</span>';
}
async function setCut(on) {
    const b = $('chx-cut');
    W.cut = on; b.setAttribute('aria-pressed', String(on));
    if (on && W.stage && !W.section) {
        b.textContent = 'Loading the rock…'; b.disabled = true;
        try { W.stage.setSection(await loadSection()); } catch { W.cut = false; b.setAttribute('aria-pressed', 'false'); W.cutFailed = true; }
        b.disabled = false; b.textContent = W.cutFailed && !W.section ? 'The rock did not load' : 'Cut it open';
    }
    W.stage?.setCut(W.cut);
    renderCutKey();
    if (W.follow) followStory({ instant: false });
    else if (W.cut && W.t <= SM.END_S) setView('section');
    renderStageText();
}
function setFollow(on) { W.follow = on; if (on) W.dustSet = false; $('chx-follow').setAttribute('aria-pressed', String(on)); if (!on) W.stage?.ride(false); if (STAND) STAND.setFollow(on); else if (on) followStory({ instant: false }); }
/** With "Camera follows" on, the story picks the scale: approach → crater → planet. One-shot flights only. */
function followStory({ instant = false } = {}) {
    if (STAND || TODAY || FILM || !W.follow || !W.stage) return;
    const chapter = SM.chapterAt(W.t), want = W.cut && chapter !== 'planet' && chapter !== 'years' ? 'section' : chapter;
    if (want !== W.view) setView(want, { instant });
    W.stage.ride(want === 'approach');      // before the impact the camera falls beside the asteroid (opening.js)
    if (!W.dustSet) setClear(W.winter.peek(W.t / SM.YEAR_S));      // … and in the dark years it looks under the dust for a while
}
/** How far the dust is left out of the picture (0–1). The story sets it (after.js PEEK) until the reader presses the button. */
function setClear(x) {
    W.clear = x; W.stage?.setClear(x); const on = x > 0.5; if (on !== W.clearOn) { W.clearOn = on; $('chx-dust').setAttribute('aria-pressed', String(on)); }
}
// the page's own clock, and the one that takes its place while the reader stands on the ground (chicxulub/stand.js)
const MAIN_CLOCK = { toTime: SM.sliderToTime, toSlider: SM.timeToSlider, startS: -SM.APPROACH_S, endS: SM.LONG_END_S, loopS: W.loopS, real: false, pace: SM.playPace };
let STAND = null, standKit = null;
// … or while they look at the crater as it is now (chicxulub/today-view.js); never both
let TODAY = null, todayKit = null;
// … or the film, which runs through all of them in one go (chicxulub/film-view.js) and has the canvas, the slider and Play to itself
let FILM = null, filmKit = null;
const clockNow = () => FILM?.clock ?? STAND?.clock ?? TODAY?.clock ?? MAIN_CLOCK;
function setStageTime(t, { fromSlider = false } = {}) {
    const K = clockNow();
    W.t = Math.max(K.startS, Math.min(K.endS, t));
    if (!fromSlider) $('chx-time').value = W.s = K.toSlider(W.t);
    if (FILM) { if (FILM.setTime(W.t, { playing: W.playing })) W.last = 0; return; }      // (a new shot may take a moment to draw: the film waits for it)
    if (TODAY) { TODAY.setTime(W.t, { playing: W.playing }); return; }
    if (STAND) {
        STAND.setTime(W.t, { playing: W.playing }); W.stage.setSeason(STAND.state.era === 'years' ? 1 : 0, { instant: true });      // (down there a year takes seconds, and its months are in the picture)
        // the far view beside the ground runs on the same clock; what it shows moves slowly, so a few times a second is enough
        const now = performance.now(); if (!W.playing || now - (W.farAt ?? 0) > 200) { W.farAt = now; W.stage.setTime(W.t); STAND.moment(); renderFarKey(); }
        return;
    }
    $('chx-watch').toggleAttribute('data-years', W.t > SM.YEARS_FROM_S); W.stage?.setSeason(seasonShown() ? 1 : 0);
    W.stage?.setTime(W.t);
    followStory();
    renderStageText();
}
/** The time of year is in the picture when the clock stands still in the years after; while Play crosses a year in a second it would only flicker. */
const seasonShown = () => !W.playing && !FILM && W.t > SM.YEARS_FROM_S;
/** Which winter: one choice for the planet, the ground, the slider and Step 4 (after.js WINTERS). The film is always told by the soot. */
function setWinter(key) {
    const w = AF.winterOf(key); W.winter = w; W.stage?.setWinter(FILM ? AF.WINTERS.soot : w); EVENTS = eventsOf(w); layMarks(); layStrip(); winterButtons();
    const u = new URL(location.href); if (w.key === 'soot') u.searchParams.delete('winter'); else u.searchParams.set('winter', w.key); if (u.href !== location.href) history.replaceState(null, '', u);
    standKit?.setWinter(w.key); if (STAND) setStageTime(STAND.state.t); else if (!FILM && !TODAY) { followStory(); renderStageText(); }
    renderClimate();
}
function winterButtons() {
    const w = W.winter; for (const id of ['chx-winter-far', 'chx-winter-near']) $(id).innerHTML = Object.values(AF.WINTERS).map((x) => `<button type="button" data-v="${x.key}" aria-pressed="${x === w}" title="${esc(x.about)}">${x.name.toLowerCase()}</button>`).join('');
}
function setPlaying(on) {
    W.playing = on; W.last = 0;
    $('chx-play').textContent = on ? 'Pause' : 'Play'; $('chx-play').setAttribute('aria-pressed', String(on));
    STAND?.play(on); TODAY?.play(on); FILM?.play(on); if (!STAND && !TODAY && !FILM) { W.stage?.setSeason(seasonShown() ? 1 : 0); if (!on) renderStageText(); }
    const run = (W.run = (W.run ?? 0) + 1);      // (one clock at a time, also when Pause and Play come within one frame)
    if (on) requestAnimationFrame(function playTick(now) { if (run === W.run && playStep(now)) requestAnimationFrame(playTick); });
}
/** One frame of Play. Its place is kept in W.s, never read back from the slider: a range input rounds what it is given to its step, and at 60
 *  frames a second the steps are smaller than half of that. Until 2026-12-29 it was read back, and on a smooth screen Play stood still. */
function playStep(now) {
    const K = clockNow(), dt = W.last ? Math.min(K.dtCap ?? 0.1, (now - W.last) / 1000) : 0; W.last = now;
    if (K.real) { setStageTime(W.t + dt); if (W.t >= K.endS) setPlaying(false); return W.playing; }
    const s = W.s + dt / K.loopS * (K.pace?.(W.s) ?? 1);      // the slider's own (stretched) clock
    if (s >= 1) { setStageTime(K.endS); setPlaying(false); return false; }
    $('chx-time').value = W.s = s; setStageTime(K.toTime(s), { fromSlider: true });
    return true;
}
$('chx-time').addEventListener('input', (e) => { if (W.playing) setPlaying(false); W.s = Number(e.target.value); setStageTime(clockNow().toTime(W.s), { fromSlider: true }); });
$('chx-play').addEventListener('click', () => {
    if (!W.playing && W.s >= 0.999) setStageTime(clockNow().startS);
    setPlaying(!W.playing);
});
// ── stand there: the view from the ground at a real place ──
const standKitWith = (createStand) => createStand({ stage: W.stage, canvas: $('chx-stage'), tl: TL, quake: quakeBundle().q, dust: () => COL.run ?? DUST0, low: W.stage.state.airQuality === 'low',
    hooks: { onLook: () => { if (FILM) FILM.touched(); else if (W.follow) setFollow(false); }, hold: () => setPlaying(false), onMoment: (t) => W.stage.setTime(t), onPlace: (p) => { if (W.playing) setPlaying(false); W.t = -Infinity; $('chx-time').value = W.s = 0; W.stage.setYou(p); } } });
const todayKitWith = (createTodayView, data) => createTodayView({ stage: W.stage, canvas: $('chx-stage'), tl: TL, low: W.stage.state.airQuality === 'low', ...data, hooks: { hold: () => { if (W.playing) setPlaying(false); }, seek: (s) => setStageTime(s), onUser: () => FILM?.touched() } });
/** `ask`: show the card with the two Play buttons first. `place` / `hour`: keys of witness.js PLACES / HOURS. */
async function setStand(on, { place, hour, era, ask = true } = {}) {
    const b = $('chx-stand'); if (!W.stage || b.disabled || TODAY || FILM || !!STAND === on) return;
    if (W.playing) setPlaying(false);
    if (!on) {
        const kit = STAND; STAND = null; delete $('chx-watch').dataset.stand; kit.leave(); W.stage.setYou(null); b.textContent = 'Stand there'; b.setAttribute('aria-pressed', 'false');
        setStageTime(W.mainT ?? -SM.APPROACH_S); if (W.mainFollow === false) setFollow(false); return;
    }
    b.disabled = true; b.textContent = 'Working out what you would see…';
    try {
        const { createStand } = await import('./chicxulub/stand.js');
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));        // (so the button's words are on the screen first)
        W.mainT = W.t; W.mainFollow = W.follow; era ??= W.t > SM.YEARS_FROM_S ? 'years' : 'day';      // (pressed while the planet lies in the dark: down into those years, at that moment)
        standKit ??= standKitWith(createStand); standKit.setWinter(W.winter.key);
        $('chx-watch').dataset.stand = '1'; STAND = standKit; window.__chicxulub.stand = standKit;
        if (!W.follow) setFollow(true);
        standKit.enter({ place, hour, era, ask }); setStageTime(era === 'years' ? Math.max(standKit.clock.startS, Math.min(standKit.clock.endS, W.mainT)) : standKit.clock.startS);
        b.textContent = 'Leave the ground'; b.setAttribute('aria-pressed', 'true');
        if ($('chx-clock').getBoundingClientRect().bottom > innerHeight) $('chx-theatre').scrollIntoView({ block: 'start' });
    } catch (err) {
        console.warn('[chicxulub] the ground view did not start:', err?.message ?? err);
        STAND = null; W.stage.setGuest(null); W.stage.setYou(null); delete $('chx-watch').dataset.stand; b.textContent = 'The ground view did not start';
        setStageTime(W.mainT ?? W.t);
    }
    b.disabled = false;
}
// ── the crater today: how it was buried, how it is found, and what the drill brought up ──
/** `then`: 'lapse' (66 million years, then today), 'ground', 'gravity', 'under' or 'hole'. */
async function setToday(on, then = 'lapse') {
    const b = $('chx-today'); if (!W.stage || b.disabled || STAND || FILM || !!TODAY === on) return;
    if (W.playing) setPlaying(false);
    if (!on) {
        const kit = TODAY; TODAY = null; delete $('chx-watch').dataset.today; kit.leave(); b.textContent = 'The crater today'; b.setAttribute('aria-pressed', 'false');
        setStageTime(W.mainT ?? -SM.APPROACH_S); return;
    }
    b.disabled = true; b.textContent = 'Loading Yucatán…';
    try {
        const { createTodayView, loadToday } = await import('./chicxulub/today-view.js'), data = todayKit ? null : await loadToday(gunzip);
        W.mainT = W.t;
        todayKit ??= todayKitWith(createTodayView, data);
        $('chx-watch').dataset.today = 'land'; TODAY = todayKit; window.__chicxulub.today = todayKit; todayKit.enter(then); b.textContent = 'Back to the impact'; b.setAttribute('aria-pressed', 'true');
        if ($('chx-clock').getBoundingClientRect().bottom > innerHeight) $('chx-theatre').scrollIntoView({ block: 'start' });
        if (then === 'lapse' && !matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(true);
    } catch (err) {
        console.warn('[chicxulub] the crater today did not start:', err?.message ?? err);
        TODAY = null; W.stage.setGuest(null); delete $('chx-watch').dataset.today; b.textContent = 'Today\'s map did not load'; setStageTime(W.mainT ?? W.t);
    }
    b.disabled = false;
}
// ── the film: everything above in one go, from twenty seconds before the impact to the crater today ──
async function setFilm(on) {
    const b = $('chx-film'); if (!W.stage || b.disabled || !!FILM === on) return;
    if (W.playing) setPlaying(false);
    if (!on) {
        const kit = FILM; FILM = null; delete $('chx-watch').dataset.film; kit.leave(); filmButton(false); W.stage.setWinter(W.winter);
        W.stage.setCut(W.cut); W.view = null; setStageTime(W.mainT ?? -SM.APPROACH_S); if (!W.follow) setView('approach', { instant: true }); return;
    }
    if (STAND) await setStand(false); if (TODAY) await setToday(false);
    b.disabled = true; W.mainT = W.t;
    try {
        // each part that cannot be had is left out, and the film closes up round it
        const missing = (what) => (e) => { console.warn(`[chicxulub] the film goes on without ${what}:`, e?.message ?? e); return null; };
        const [view, ground, today] = await Promise.all([import('./chicxulub/film-view.js'), import('./chicxulub/stand.js').catch(missing('the ground')), todayKit ? {} : import('./chicxulub/today-view.js').then(async (m) => ({ m, data: await m.loadToday(gunzip) })).catch(missing('the crater today')), loadSection().then((r) => W.stage.setSection(r)).catch(missing('the cut'))]);
        if (ground) try { standKit ??= standKitWith(ground.createStand); } catch (e) { missing('the ground')(e); }
        if (today?.m) try { todayKit ??= todayKitWith(today.m.createTodayView, today.data); } catch (e) { missing('the crater today')(e); }
        filmKit ??= view.createFilm({ stage: W.stage, canvas: $('chx-stage'), tl: TL, stand: standKit, today: todayKit, hasCut: !!W.section, low: W.stage.state.airQuality === 'low', hooks: { hold: () => { if (W.playing) setPlaying(false); } } });
        $('chx-watch').dataset.film = '1'; FILM = filmKit; W.stage.setWinter(AF.WINTERS.soot); W.stage.setSeason(0, { instant: true }); window.__chicxulub.film = filmKit; $('chx-time').value = W.s = 0; W.t = 0; filmButton(true);
        if ($('chx-clock').getBoundingClientRect().bottom > innerHeight || $('chx-theatre').getBoundingClientRect().top < 0) $('chx-theatre').scrollIntoView({ block: 'start' });
        b.disabled = false; await filmKit.enter();
    } catch (err) {
        console.warn('[chicxulub] the film did not start:', err?.message ?? err);
        FILM = null; W.stage.setGuest(null); delete $('chx-watch').dataset.film; filmButton(false); b.querySelector('b').textContent = 'The film did not start'; setStageTime(W.mainT ?? W.t);
    }
    b.disabled = false;
}
function filmButton(on) { const u = new URL(location.href); if (on) u.searchParams.set('film', '1'); else u.searchParams.delete('film'); history.replaceState(null, '', u);
    const b = $('chx-film'); b.setAttribute('aria-pressed', String(on)); b.querySelector('b').textContent = on ? 'Leave the film' : 'Watch the film'; b.querySelector('span').hidden = on; }
$('chx-film').addEventListener('click', () => setFilm(!FILM)); $('chx-film-leave').addEventListener('click', () => setFilm(false));
$('chx-film-loud').addEventListener('click', async () => { await FILM?.setSound(true); setPlaying(true); });
$('chx-film-mute').addEventListener('click', () => { FILM?.setSound(false); setPlaying(true); });
$('chx-film-sound').addEventListener('click', () => FILM?.setSound(!FILM.state.sound.on));
$('chx-film-again').addEventListener('click', () => { setStageTime(0); setPlaying(true); });
$('chx-film-stand').addEventListener('click', async () => { await setFilm(false); setStand(true, { place: 'tanis', hour: 'evening', era: 'day' }); });
$('chx-film-under').addEventListener('click', async () => { await setFilm(false); setToday(true, 'under'); });
$('chx-film-marks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !FILM) return; const go = W.playing; if (go) setPlaying(false); setStageTime(Number(b.dataset.f) + 0.001); if (go) setPlaying(true); });
document.addEventListener('keydown', (e) => { if (e.key !== ' ' || !FILM || e.target.closest?.('button, input, summary, a, select, textarea')) return; e.preventDefault(); if (FILM.state.card !== 'start') setPlaying(!W.playing); });
$('chx-today').addEventListener('click', () => setToday(!TODAY));
$('chx-today-tab').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && TODAY) TODAY.tab(b.dataset.v); });
$('chx-today-look').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && TODAY) TODAY.look(b.dataset.v); });
$('chx-today-cut').addEventListener('click', () => TODAY?.whole());
$('chx-today-next').addEventListener('click', () => { if (!TODAY) return; if (W.playing) setPlaying(false); setStageTime(TODAY.next()); });
$('chx-today-marks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !TODAY) return; if (W.playing) setPlaying(false); setStageTime(Number(b.dataset.s)); });
$('chx-stand').addEventListener('click', () => setStand(!STAND));
$('chx-stand-loud').addEventListener('click', async () => { await STAND?.setSound(true); setPlaying(true); });
$('chx-stand-mute').addEventListener('click', () => { STAND?.setSound(false); setPlaying(true); });
$('chx-stand-sound').addEventListener('click', () => STAND?.setSound(!STAND.state.sound.on));
$('chx-rise').addEventListener('click', () => STAND?.rise.press());
$('chx-stand-next').addEventListener('click', () => { if (STAND) setStageTime(STAND.next()); });
$('chx-stand-marks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !STAND) return; if (W.playing) setPlaying(false); setStageTime(Number(b.dataset.t)); });
$('chx-stand-place').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !STAND) return; if (W.playing) setPlaying(false); STAND.choose({ place: b.dataset.v }); setStageTime(STAND.clock.startS); });
for (const id of ['chx-winter-far', 'chx-winter-near', 'chx-winters']) $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || b.dataset.v === W.winter.key) return; if (W.playing) setPlaying(false); setWinter(b.dataset.v); });
$('chx-stand-hour').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !STAND) return; if (W.playing) setPlaying(false); STAND.choose({ hour: b.dataset.v }); setStageTime(STAND.clock.startS); });
$('chx-stand-era').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || !STAND) return; if (W.playing) setPlaying(false); STAND.choose({ era: b.dataset.v }); setStageTime(STAND.clock.startS); });
segmented('chx-stand-pace', (v) => STAND?.setPace(v));
if (document.fullscreenEnabled) {
    $('chx-full').hidden = false;
    $('chx-full').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else $('chx-theatre').requestFullscreen().catch(() => {}); });
    document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; $('chx-full').textContent = on ? 'Leave full screen' : 'Full screen'; $('chx-full').setAttribute('aria-pressed', String(on)); });
}
// the layers menu closes when the reader presses elsewhere, or Escape
document.addEventListener('pointerdown', (e) => { const m = $('chx-layers'); if (m.open && !m.contains(e.target)) m.open = false; });
$('chx-layers').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('chx-layers').open = false; $('chx-layers').querySelector('summary').focus(); } });
/** Swap the two views: what is small becomes the large one. */
const swapViews = () => { if (STAND || TODAY || FILM || !W.stage) return; setFollow(false); setView(W.stage.overview.shows === 'planet' ? 'planet' : 'crater'); };
$('chx-over-swap').addEventListener('click', swapViews);
// a link to something inside a fold opens the fold
const openTo = () => { const el = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null; if (!el) return; for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; el.scrollIntoView(); };
addEventListener('hashchange', openTo);
$('chx-follow').addEventListener('click', () => setFollow(!W.follow));
$('chx-cut').addEventListener('click', () => setCut(!W.cut));
$('chx-dust').addEventListener('click', () => { W.dustSet = true; setClear(W.clear > 0.5 ? 0 : 1); renderStageText(); });
$('chx-land').addEventListener('click', () => { const on = $('chx-land').getAttribute('aria-pressed') !== 'true'; $('chx-land').setAttribute('aria-pressed', String(on)); W.stage?.setLand(on); renderStageText(); });
$('chx-sea').addEventListener('click', () => { const on = $('chx-sea').getAttribute('aria-pressed') !== 'true'; $('chx-sea').setAttribute('aria-pressed', String(on)); W.stage?.setSea(on); renderStageText(); });
$('chx-shake').addEventListener('click', () => { const on = $('chx-shake').getAttribute('aria-pressed') !== 'true'; $('chx-shake').setAttribute('aria-pressed', String(on)); W.stage?.setShake(on); renderStageText(); });
$('chx-view').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; setFollow(false); setView(b.dataset.v); });
segmented('chx-exag', (v) => { W.stage?.setExaggeration(Number(v)); renderStageText(); });
async function bootStage() {
    try {
        const { createStage } = await import('./chicxulub/stage.js');
        // a drag, wheel or pinch on the stage hands the camera to the reader
        const { q, places } = quakeBundle();
        // ?air=0 draws the stage without the sky, the haze and the emission march (the old look: the A/B); ?airq=high|low forces a rung
        const qp = new URLSearchParams(location.search), airq = qp.get('airq');
        W.stage = createStage($('chx-stage'), TL, { latDeg: LAT, onUserMove: () => { if (FILM) FILM.touched(); else if (W.follow) setFollow(false); }, onSettle: () => renderStageText(), quake: q, air: qp.get('air') !== '0', quality: airq === 'high' || airq === 'low' ? airq : null,
            sites: places.filter((p) => p.key === 'deccan' || p.key === 'tanis').map((p) => ({ key: p.key, label: p.key === 'deccan' ? 'Deccan Traps' : 'Tanis', rKm: p.rKm, bearingDeg: p.bearingDeg })) });
        W.stage.setWinter(W.winter);
        if (COL.run) W.stage.setDust(COL.run);
        W.stage.setOverview($('chx-overview'), { onChange: renderFarKey, onPress: swapViews });
        W.stage.setTime(W.t);
        // the planet of 66 Ma: the elevation map the tsunami was run over (paleo-globe.js); if it fails, the plate model's crust; if that fails
        // too, a plain ocean-blue globe — and the readout says which
        W.landState = 'loading';
        const json = (r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)));
        fetch('data/chicxulub/paleodem-66.json.gz').then(async (r) => (r.ok ? JSON.parse(new TextDecoder().decode(await gunzip(await r.arrayBuffer()))) : Promise.reject(new Error(`HTTP ${r.status}`))))
            .then((dem) => { W.stage.setPlanet(dem, PG.frameFor(dem, PALEO_SITES.chicxulub.today, PALEO_BEARING_SHIFT_DEG)); W.landState = 'loaded'; })
            .catch((e) => {
                console.warn('[chicxulub] 66 Ma elevation map unavailable:', e?.message ?? e);
                return fetch('data/chicxulub/paleo-map-66.json').then(json).then((j) => { W.stage.setPaleoMap(j); W.landState = 'crust'; });
            })
            .catch((e) => { W.landState = 'failed'; console.warn('[chicxulub] 66 Ma map unavailable:', e?.message ?? e); })
            .finally(() => { renderStageText(); window.__chicxulub.landState = W.landState; });
        // the tsunami run across the 66 Ma oceans (baked): a failed load keeps the round estimate on the globe and says so
        loadTsunami().then(() => {
            const run = TSU.run; if (!run) return;
            // every cell's place on the stage's globe: its distance from the crater, and its bearing turned from the run's frame into the stage's
            const n = run.nx * run.ny, dDeg = new Float32Array(n), bDeg = new Float32Array(n), k = run.meta.crater66, turn = PALEO_BEARING_SHIFT_DEG - run.meta.bearingShiftDeg;
            for (let c = 0; c < n; c++) { const [d, b] = azimuthal(run.latS + (Math.floor(c / run.nx) + 0.5) * run.stepDeg, run.lon0 + (c % run.nx + 0.5) * run.stepDeg, k.latDeg, k.lonDeg); dDeg[c] = d; bDeg[c] = b + turn; }
            W.stage.setTsunami({ nx: run.nx, ny: run.ny, latS: run.latS, lon0: run.lon0, stepDeg: run.stepDeg, dDeg, bDeg, maxM: run.maxM, arriveS: run.arriveS, depthM: run.depthM, runup: run.runup ? run.runup.sites.map((s) => ({ ...s, b0: s.b0 + turn, b1: s.b1 + turn })) : null });
            renderStageText();
        });
    } catch (err) {
        console.warn('[chicxulub] 3-D stage unavailable:', err?.message ?? err);
        $('chx-stage').hidden = true; $('chx-stage').style.display = 'none'; $('chx-stage-fail').hidden = false; $('chx-over').hidden = true;
    }
    renderStageText();
    followStory({ instant: true });
    window.__chicxulub.stage = W.stage; window.__chicxulub.stageReady = true;
    const stand = new URLSearchParams(location.search).get('stand');       // ?stand=tanis&hour=night, ?stand=tanis&then=years
    if (new URLSearchParams(location.search).get('film') && W.stage) { await setFilm(true); return; }       // ?film=1
    const today = new URLSearchParams(location.search).get('today');       // ?today=1, ?today=ground, gravity, under or hole
    if (today && !stand && W.stage) await setToday(true, ['ground', 'gravity', 'under', 'hole'].includes(today) ? today : 'photo');
    if (stand && W.stage) { await setStand(true, { place: ['tanis', 'gulf', 'deccan'].includes(stand) ? stand : 'tanis', hour: ['morning', 'midday', 'evening', 'night'].find((h) => h === new URLSearchParams(location.search).get('hour')) ?? 'evening', era: new URLSearchParams(location.search).get('then') === 'years' ? 'years' : undefined }); $('chx-theatre').scrollIntoView({ block: 'start' }); }
}

// ── the constraint lab ──────────────────────────────────────────────────────
const FIT = C.fit();
const LAB = { vars: { ...FIT.vars }, px: 'diameterKm', py: 'speedKms' };
const fmtVar = (p, x) => `${x.toFixed(p.digits)}${p.unit ? ` ${p.unit}` : ''}`;
const pct = (f) => `${f >= 1.995 ? `×${f.toFixed(1)}` : `${Math.round((f - 1) * 100)} %`}`;
function zBar(z) {
    const w = 92, c = w / 2, zz = Math.max(-3, Math.min(3, z)), x = c + zz / 3 * (c - 2), miss = Math.abs(z) > 2;
    return `<svg width="${w}" height="12" viewBox="0 0 ${w} 12" aria-hidden="true"><rect x="${c - (c - 2) / 3}" y="1" width="${(c - 2) * 2 / 3}" height="10" fill="rgba(255,255,255,.07)"/>` +
        `<rect x="${Math.min(c, x)}" y="3" width="${Math.max(1.5, Math.abs(x - c))}" height="6" rx="2" fill="${miss ? ORANGE : BLUE}"/><line x1="${c}" x2="${c}" y1="0" y2="12" stroke="${INK2}"/></svg>`;
}
function buildLab() {
    $('chx-vars').innerHTML = C.PARAMS.map((p) => `<label for="chx-var-${p.key}">${p.label}</label>` +
        `<input type="range" id="chx-var-${p.key}" data-key="${p.key}" min="0" max="1" step="0.001"><output id="chx-var-${p.key}-o"></output>`).join('');
    for (const el of $('chx-vars').querySelectorAll('input')) el.addEventListener('input', (e) => { LAB.vars[e.target.dataset.key] = C.unitToParam(e.target.dataset.key, Number(e.target.value)); renderLab({ fromSlider: true }); });
    const opts = C.PARAMS.map((p) => `<option value="${p.key}">${p.label}</option>`).join('');
    $('chx-px').innerHTML = opts; $('chx-py').innerHTML = opts; $('chx-px').value = LAB.px; $('chx-py').value = LAB.py;
    $('chx-px').addEventListener('change', (e) => { LAB.px = e.target.value; if (LAB.py === LAB.px) { LAB.py = C.PARAM_KEYS.find((k) => k !== LAB.px); $('chx-py').value = LAB.py; } drawPair(); });
    $('chx-py').addEventListener('change', (e) => { LAB.py = e.target.value; if (LAB.py === LAB.px) { LAB.px = C.PARAM_KEYS.find((k) => k !== LAB.py); $('chx-px').value = LAB.px; } drawPair(); });
    $('chx-fit').addEventListener('click', () => { LAB.vars = { ...FIT.vars }; renderLab(); });
    // fixed analyses of the best fit
    const loo = C.leaveOneOut(FIT);
    $('chx-loo').querySelector('tbody').innerHTML = loo.map((l) => {
        const row = C.ROWS.find((r) => r.id === l.id), own = l.loosens ? C.PARAMS.find((p) => p.key === l.loosens).label.toLowerCase() : null;
        const verdict = Math.abs(l.predictedZ) <= 1.5 ? 'yes' : own ? 'no — nothing else measures it' : 'only roughly';
        return `<tr data-row="${l.id}"><td>${esc(row.label)}</td><td class="z">${zBar(l.predictedZ)}${l.predictedZ >= 0 ? '+' : '−'}${Math.abs(l.predictedZ).toFixed(1)}σ · ${verdict}</td><td>${own ? `the ${esc(own)}` : '—'}</td></tr>`;
    }).join('');
    const st = C.stiffness(FIT.vars);
    $('chx-modes').innerHTML = st.modes.map((m) => {
        const parts = C.PARAMS.filter((p) => Math.abs(m.weights[p.key]) > 0.2).sort((a, b) => Math.abs(m.weights[b.key]) - Math.abs(m.weights[a.key]))
            .map((p) => `${m.weights[p.key] > 0 ? '↑' : '↓'} ${p.label.toLowerCase()}`).join(', ');
        return `<li><b>free by ${pct(Math.exp(m.freedom))}</b><span>${esc(parts)}</span></li>`;
    }).join('');
    $('chx-profiles').innerHTML = C.PARAMS.map((p) => `<dt>${p.label}</dt><dd id="chx-prof-${p.key}">working…</dd>`).join('');
    let i = 0;
    const next = () => {
        if (i >= C.PARAMS.length) { window.__chicxulub.labReady = true; return; }
        const p = C.PARAMS[i++], pr = C.profile(p.key, { n: 31 });
        const edge = pr.lo <= p.lo * 1.0001 ? ' (down to the slowest possible arrival)' : '';
        $(`chx-prof-${p.key}`).textContent = `${pr.lo.toFixed(p.digits)} – ${pr.hi.toFixed(p.digits)} ${p.unit}${p.key === 'speedKms' ? edge : ''}`;
        setTimeout(next, 0);
    };
    setTimeout(next, 30);
}
function renderLab({ fromSlider = false } = {}) {
    const ev = C.evaluate(LAB.vars);
    for (const p of C.PARAMS) {
        if (!fromSlider) $(`chx-var-${p.key}`).value = C.paramToUnit(p.key, LAB.vars[p.key]);
        $(`chx-var-${p.key}-o`).textContent = p.key === 'fDep' ? `${Math.round(LAB.vars.fDep * 100)} %` : fmtVar(p, LAB.vars[p.key]);
    }
    const atFit = C.PARAM_KEYS.every((k) => Math.abs(Math.log(LAB.vars[k] / FIT.vars[k])) < 2e-3);
    $('chx-chi').innerHTML = `Misfit χ² <b>${ev.chi2.toFixed(1)}</b> over ${C.FITTED.length} fitted rows · best possible <b>${FIT.chi2.toFixed(1)}</b>${atFit ? ' — this is the best fit' : ''}`;
    $('chx-fit').disabled = atFit;
    let html = '', last = null;
    for (const r of ev.rows) {
        const row = C.ROWS.find((q) => q.id === r.id), k = row.scale ?? 1;
        if (r.group !== last) { html += `<tr class="grp"><td colspan="4">${r.group === 'fitted' ? 'Fitted' : 'Held back — predicted only'}</td></tr>`; last = r.group; }
        const num = (x) => (x == null ? '—' : Math.abs(x * k) >= 1e5 ? sci(x * k) : Number((x * k).toPrecision(3)).toString());
        const obs = row.obs == null ? `~${C.speedPriorMode().toFixed(0)}–30` : num(row.obs);
        html += `<tr data-row="${r.id}" data-z="${r.z.toFixed(3)}"><td>${esc(row.label)}<div class="chx-fine" style="margin-top:1px">${esc(row.basis)}</div></td>` +
            `<td class="num">${obs} ${esc(row.unit)}</td><td class="num">${num(r.model)} ${esc(row.unit)}</td>` +
            `<td class="z">${zBar(r.z)}${r.z >= 0 ? '+' : '−'}${Math.abs(r.z).toFixed(1)}σ${Math.abs(r.z) > 2 ? ' · miss' : ''}</td></tr>`;
    }
    $('chx-score').querySelector('tbody').innerHTML = html;
    const el = C.elasticity(LAB.vars);
    $('chx-el').querySelector('thead').innerHTML = `<tr><th>1 % more…</th>${C.PARAMS.map((p) => `<th class="num">${p.label === 'Iridium in the layer' ? 'Ir share' : p.label}</th>`).join('')}</tr>`;
    $('chx-el').querySelector('tbody').innerHTML = el.map((r) => `<tr><td>${esc(r.label)}</td>${C.PARAMS.map((p) => {
        const d = r.d[p.key], a = Math.min(1, Math.abs(d) / 3.2);
        return `<td class="el" style="background:rgba(57,135,229,${(a * 0.55).toFixed(2)})">${Math.abs(d) < 0.005 ? '0' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}`}</td>`;
    }).join('')}</tr>`).join('');
    drawPair();
}
function drawPair() {
    const cv = $('chx-pair'), g = cv.getContext('2d'), W = cv.width, H = cv.height, m = { l: 64, r: 14, t: 12, b: 44 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const pm = C.pairMap(LAB.px, LAB.py, LAB.vars, { n: 56 }), n = pm.n, px = C.PARAMS.find((p) => p.key === LAB.px), py = C.PARAMS.find((p) => p.key === LAB.py);
    let floor = Infinity; for (const c of pm.chi2) floor = Math.min(floor, c);
    g.fillStyle = SURFACE; g.fillRect(0, 0, W, H);
    const cw = pw / n, chh = ph / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const d = pm.chi2[i * n + j] - floor; if (d > 25) continue;
        g.fillStyle = `rgba(57,135,229,${(0.08 + 0.9 * Math.exp(-d / 4)).toFixed(3)})`;
        g.fillRect(m.l + i * cw, m.t + ph - (j + 1) * chh, cw + 0.6, chh + 0.6);
    }
    // outline of Δχ² ≤ 1: cell edges where membership changes
    g.strokeStyle = INK; g.lineWidth = 1.6; g.beginPath();
    const inside = (i, j) => i >= 0 && j >= 0 && i < n && j < n && pm.chi2[i * n + j] - floor <= 1;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (!inside(i, j)) continue;
        const x0 = m.l + i * cw, y0 = m.t + ph - (j + 1) * chh;
        if (!inside(i - 1, j)) { g.moveTo(x0, y0); g.lineTo(x0, y0 + chh); }
        if (!inside(i + 1, j)) { g.moveTo(x0 + cw, y0); g.lineTo(x0 + cw, y0 + chh); }
        if (!inside(i, j + 1)) { g.moveTo(x0, y0); g.lineTo(x0 + cw, y0); }
        if (!inside(i, j - 1)) { g.moveTo(x0, y0 + chh); g.lineTo(x0 + cw, y0 + chh); }
    }
    g.stroke();
    const X = (v) => m.l + pw * C.paramToUnit(LAB.px, v), Y = (v) => m.t + ph * (1 - C.paramToUnit(LAB.py, v));
    g.font = '12px Segoe UI, system-ui, sans-serif'; g.fillStyle = MUTED; g.strokeStyle = GRID; g.lineWidth = 1;
    const ticks = (p) => Array.from({ length: 5 }, (_, i) => C.unitToParam(p.key, i / 4));
    g.textAlign = 'center';
    for (const v of ticks(px)) { g.beginPath(); g.moveTo(X(v), m.t); g.lineTo(X(v), m.t + ph); g.stroke(); g.fillText(v.toFixed(px.digits), X(v), H - 26); }
    g.fillText(`${px.label.toLowerCase()}${px.unit ? `, ${px.unit}` : ''}`, m.l + pw / 2, H - 8);
    g.textAlign = 'right';
    for (const v of ticks(py)) { g.beginPath(); g.moveTo(m.l, Y(v)); g.lineTo(m.l + pw, Y(v)); g.stroke(); g.fillText(v.toFixed(py.digits), m.l - 8, Y(v) + 4); }
    g.save(); g.translate(14, m.t + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText(`${py.label.toLowerCase()}${py.unit ? `, ${py.unit}` : ''}`, 0, 0); g.restore();
    const dot = (v, fill, label) => { const x = X(v[LAB.px]), y = Y(v[LAB.py]); g.beginPath(); g.arc(x, y, 7, 0, 7); g.fillStyle = SURFACE; g.fill(); g.beginPath(); g.arc(x, y, 5, 0, 7); g.fillStyle = fill; g.fill(); g.fillStyle = INK2; g.textAlign = 'left'; g.fillText(label, Math.min(x + 10, m.l + pw - 60), Math.max(y - 8, m.t + 12)); };
    dot(FIT.vars, INK, 'best fit');
    if (!C.PARAM_KEYS.every((k) => Math.abs(Math.log(LAB.vars[k] / FIT.vars[k])) < 2e-3)) dot(LAB.vars, ORANGE, 'sliders');
    cv._geo = { m, pw, ph, pm, floor };
}
$('chx-pair').addEventListener('pointermove', (e) => {
    const cv = e.currentTarget, geo = cv._geo; if (!geo) return;
    const r = cv.getBoundingClientRect(), k = cv.width / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const ux = (x - geo.m.l) / geo.pw, uy = 1 - (y - geo.m.t) / geo.ph;
    if (ux < 0 || ux > 1 || uy < 0 || uy > 1) { tip.hidden = true; return; }
    const px = C.PARAMS.find((p) => p.key === LAB.px), py = C.PARAMS.find((p) => p.key === LAB.py);
    const vars = { ...LAB.vars, [LAB.px]: C.unitToParam(LAB.px, ux), [LAB.py]: C.unitToParam(LAB.py, uy) }, ev = C.evaluate(vars);
    const worst = ev.rows.filter((q) => q.group === 'fitted').sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
    showTip(`${px.label} ${fmtVar(px, vars[LAB.px])} · ${py.label} ${fmtVar(py, vars[LAB.py])}\nmisfit χ² ${ev.chi2.toFixed(1)}\nfurthest row: ${worst.label} (${worst.z >= 0 ? '+' : '−'}${Math.abs(worst.z).toFixed(1)}σ)`, e.clientX, e.clientY);
});
$('chx-pair').addEventListener('pointerleave', () => { tip.hidden = true; });

// ── evidence ────────────────────────────────────────────────────────────────
const GROUPS = { crater: 'The crater', age: 'When', target: 'What it hit', iridium: 'The iridium layer', density: 'The body', type: 'What kind of body', trajectory: 'Trajectory', published: 'Published impactors', energy: 'Energy', ejecta: 'Debris', tsunami: 'The sea', volatiles: 'Into the air', climate: 'Climate-model results', extinction: 'Life' };
const LABEL = { ringWidthKm: 'Tsunami ring width at 10 min', gulfOneHourM: 'Tsunami in the Gulf after 1 h', coastFlowMs: 'Tsunami flow near far coasts', centre: 'Crater centre', rimDiameterKm: 'Outer rim', innerRimDiameterKm: 'Inner (topographic) rim', peakRingDiameterKm: 'Peak ring', transientCavityDiameterKm: 'Transient cavity', mohoUpliftKm: 'Mantle uplift', burialDepthKm: 'Buried under', ma: 'Age', season: 'Season', sedimentThicknessKm: 'Sediment cover', lithology: 'Rock', crustDensity: 'Crust density', waterDepthKm: 'Water depth', fluenceNgCm2: 'Global iridium', fluenceLowNgCm2: 'Global iridium (lower estimate)', nearCraterNgCm2: 'Iridium near the crater', abundanceNgG: 'Iridium in chondrites', density: 'Bulk density', angleDeg: 'Angle to the ground', fromAzimuthDeg: 'Came from', evidence: 'Asymmetry', joules: 'Impact energy', seismicMw: 'Earthquake magnitude', distal: 'Global layer', earlyWave: 'First wave', ringWave: 'Ring wave', gulfOpenOceanM: 'Gulf of Mexico', farCoastsM: 'Distant coasts', energyVs2004: 'Tsunami energy vs 2004', sulfurGt: 'Sulfur, measured in the rock', sulfurModelGt: 'Sulfur, simulated', sootLowTg: 'Soot, lower estimate', firstDayM: 'Laid down on the first day', resurgeMin: 'Sea back over the peak ring', peakRingOffsetKm: 'Peak ring\'s centre', mantleOffsetKm: 'Mantle uplift\'s centre', co2Gt: 'Carbon dioxide', sootTg: 'Soot', fineDustTg: 'Fine dust', extinction: 'Species lost' };
const UNIT = { rimDiameterKm: 'km', innerRimDiameterKm: 'km', peakRingDiameterKm: 'km', transientCavityDiameterKm: 'km', mohoUpliftKm: 'km', burialDepthKm: 'km', sedimentThicknessKm: 'km', waterDepthKm: 'km', crustDensity: 'kg/m³', fluenceNgCm2: 'ng/cm²', fluenceLowNgCm2: 'ng/cm²', nearCraterNgCm2: 'ng/cm²', density: 'kg/m³', angleDeg: '°', fromAzimuthDeg: '° bearing', joules: 'J', sulfurGt: 'Gt', sulfurModelGt: 'Gt', co2Gt: 'Gt', sootTg: 'Tg', sootLowTg: 'Tg', fineDustTg: 'Tg', firstDayM: 'm', resurgeMin: 'min', peakRingOffsetKm: 'km off', mantleOffsetKm: 'km off', gulfOpenOceanM: 'm', farCoastsM: 'm', ringWidthKm: 'km', gulfOneHourM: 'm', coastFlowMs: 'm/s', ma: 'million years', energyVs2004: '×' };
function valueOf(r, key) {
    const u = UNIT[key] ? ` ${UNIT[key]}` : '', big = (n) => (Math.abs(n) >= 1e5 ? sci(n) : String(n));
    if (r.latDeg != null && r.thicknessM === undefined) return `${fx(r.latDeg, 2)}°N ${fx(-r.lonDeg, 2)}°W`;
    if (r.thicknessM !== undefined) return r.thicknessM == null ? '—' : `${fx(r.thicknessM * 100, 1)} cm`;
    if (r.thicknessMm != null) return `${r.thicknessMm} mm`;
    if (r.diameterKm != null) return `${r.diameterKm} km · ${r.speedKms} km/s · ${r.angleDeg}°`;
    if (r.heightKm != null) return `${r.heightKm} km at ${r.atMin} min`;
    if (r.peakCoolingK != null) return `−${r.peakCoolingK} °C`;
    if (r.speciesLostPct != null) return `~${r.speciesLostPct} %`;
    if (r.CM != null) return `CM ${r.CM} · CI ${r.CI} ng/g`;
    if (r.result) return r.result;
    if (typeof r.value === 'number') return `${big(r.value)}${r.sigma ? ` ± ${r.sigma}` : r.lo != null ? ` (${big(r.lo)}–${big(r.hi)})` : ''}${u}`;
    if (typeof r.value === 'string') return r.value;
    if (r.lo != null && r.hi != null) return `${big(r.lo)}–${big(r.hi)}${u}`;
    if (r.lo != null) return `> ${big(r.lo)}${u}`;
    return '—';
}
function renderEvidence() {
    const rows = O.allRows(); let html = '', last = null;
    for (const r of rows) {
        if (r.group !== last) { html += `<tr class="grp"><td colspan="5">${GROUPS[r.group] ?? r.group}</td></tr>`; last = r.group; }
        const kind = r.kind === 'inferred' || r.group === 'published' || r.group === 'climate' ? '<span class="chx-badge model">model result</span>' : 'measured';
        html += `<tr data-row="${esc(`${r.group}/${r.key}`)}"><td>${esc(LABEL[r.key] ?? r.key)}${r.note ? `<div class="chx-fine" style="margin-top:2px">${esc(r.note)}</div>` : ''}</td><td class="num">${esc(valueOf(r, r.key))}</td><td>${kind}</td><td>${esc(r.source)}</td><td>${badge(r.verified)}${r.readIn ? `<div class="chx-fine" style="margin-top:2px">${paperLink(r.readIn)}: ${esc(r.says)}</div>` : ''}</td></tr>`;
    }
    $('chx-evidence').querySelector('tbody').innerHTML = html;
    const mem = countBy(rows, false), read = countBy(rows, true) + countBy(rows, 'quoted');
    $('chx-evidence-sum').innerHTML = `<b>${rows.length} rows.</b> ${read} were read in a published paper, ${countBy(rows, 'search')} were seen in search results that quote one, and ${mem} ${mem === 1 ? 'was' : 'were'} written from memory. Nothing the asteroid is fitted to had to change, so its size and speed did not either.`;
    const tanis = O.EJECTA_SITES.find((q) => q.name.startsWith('Tanis')), cm = M.ejectaThickness(FWD.transientKm * 1000, R.siteDistanceKm(tanis) * 1000) * 100;
    $('chx-corrections').innerHTML = `<li data-id="tanis"><b>A test it had never seen.</b> In south-western North Dakota the layer of thrown-out rock is ${fx(tanis.loM * 100, 1)} to ${fx(tanis.hiM * 100, 1)} cm thick. The reconstruction, made without it, says ${fx(cm, 1)} cm. (${paperLink(tanis.readIn)})</li>`
        + O.CORRECTIONS.map((c) => `<li data-id="${c.id}">${esc(c.text)} (${paperLink(c.readIn)})</li>`).join('');
    $('chx-open').innerHTML = `` + O.OPEN_DATA.map((t) => `<li>${esc(t)}</li>`).join('');
}

// ── boot ────────────────────────────────────────────────────────────────────
segmented('chx-scenario', (v) => { S.scenario = v; drawPosterior(); });
segmented('chx-rim', (v) => { S.craterKm = Number(v); drawPosterior(); });
$('chx-r').addEventListener('input', renderEffects);
renderTiles(); drawPosterior(); renderEvidence(); renderEffects(); renderClimate();
T.v = Math.round(base.speedKms.med * 2) / 2; $('chx-v').value = T.v;
{
    const speeds = [14, 17, 20, 24, 28, 34];
    HOURS = R.hourConstraint({ latDeg: TLAT, azimuthShiftDeg: AZ_SHIFT, speeds, speedWeights: speeds.map(R.asteroidSpeedDensity), hours: 48 });
    T.hr = HOURS.bestHour; $('chx-hr').value = T.hr;
}
renderTrajectory();
window.__chicxulub = { AF, CR, RU, O, M, R, SM, SW, Q, V, AT, GL, DC, DZ, SA, base, FWD, TL, state: { S, T, W }, HOURS, setStageTime, setFollow, setPlaying, setStand, EVENTS, stage: null, stageReady: false, quake: () => quakeBundle() };
buildClock();
setStageTime(-SM.APPROACH_S);
bootStage();
window.__chicxulub.C = C; window.__chicxulub.FIT = FIT; window.__chicxulub.LAB = LAB;
buildLab(); renderLab();
renderQuake();
renderLife(); renderSeaAir(); renderRain(); renderNow();
setTimeout(renderTsunami, 0);      // (the local wave costs ~0.8 s to run: after first paint)
renderAir();
renderColumn();
renderZonal();
openTo();

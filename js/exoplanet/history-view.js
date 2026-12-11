// js/exoplanet/history-view.js — the "Planet through time" panel (DOM only).
//
// It computes no physics: it draws the history kernel's time line
// (js/exoplanet/history.js) — small multiples on ONE shared time axis (the
// kernel's `timeAxis`: logarithmic through the opening act, linear after) —
// the events, and the readout of one instant. page.js owns the wiring.

import { timeAxis, fmtAge, fmtOceans, fmtSpan, fmtSci } from './history.js';

const NS = 'http://www.w3.org/2000/svg';
const sig = (v, n = 3) => (v == null || !Number.isFinite(v) ? '—' : Number(v.toPrecision(n)).toLocaleString('en-US', { maximumSignificantDigits: n }));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Series colours: one fixed order that follows the QUANTITY (validated slots
// on #0b1120): starlight gold, temperature coral, CO₂ violet, water blue, land
// green, and the air's total pressure a neutral grey (it is not a sixth hue).
export const SERIES = [
    { key: 'S', label: 'Starlight', unit: '× Earth', colour: '#ffd36b', log: true },
    { key: 'meanK', label: 'Mean temperature', unit: 'K', colour: '#ff8a65' },
    { key: 'pCO2', label: 'CO₂', unit: 'bar', colour: '#b39dff', log: true },
    { key: 'gelM', label: 'Surface water', unit: 'm', colour: '#5aa9ff' },
    { key: 'contFraction', label: 'Continental crust', unit: '%', colour: '#7ed492', pct: true },
    { key: 'pressureBar', label: 'Air pressure', unit: 'bar', colour: '#cfd8e6', log: true },
];

const PHASE_TEXT = {
    disk: 'Disk and giant impacts',
    magma: 'Magma ocean',
    surface: 'A solid surface',
    envelope: 'Gas giant',
};

/** Draw the small multiples into `host` (replacing). onSeek(tMyr) on click. */
export function drawHistoryChart(host, h, tCur, onSeek) {
    const ax = timeAxis(h);
    const W = Math.max(320, host.clientWidth || 640), rowH = 54, pad = { l: 118, r: 10, t: 18, b: 26 };
    const rows = h.kind === 'gas' ? SERIES.slice(0, 1) : SERIES;
    const imp = h.kind === 'rocky' ? h.impacts?.listed : null;
    const nRows = rows.length + (imp?.length ? 1 : 0);
    const H = pad.t + nRows * rowH + pad.b;
    const x = t => pad.l + ax.toU(t) * (W - pad.l - pad.r);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'xp-hist-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'The planet’s history: starlight, temperature, carbon dioxide, water, continents and air pressure against time');
    const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; svg.appendChild(e); return e; };
    // phase bands
    const tImp = h.asm.impacts?.length ? h.asm.impacts[h.asm.impacts.length - 1].tMyr : h.asm.tAssemblyMyr;
    const bands = h.kind === 'gas' ? [[0.1, h.asm.tAssemblyMyr, '#2a2140']] : [[0.1, tImp, '#2a2140'], [tImp, h.tSolidMyr, '#3a1d14']];
    for (const [a, b, c] of bands) el('rect', { x: x(a), y: pad.t, width: Math.max(1, x(b) - x(a)), height: nRows * rowH, fill: c, opacity: 0.55 });
    // the steam atmosphere: a band over every row (the oceans are in the air)
    const pts0 = h.points.filter(q => q.phase === 'surface');
    for (let j = 0; j < pts0.length; j++) {
        if (!pts0[j].steam) continue;
        let k = j; while (k + 1 < pts0.length && pts0[k + 1].steam) k++;
        const tb = k + 1 < pts0.length ? pts0[k + 1].tMyr : pts0[k].tMyr;
        el('rect', { x: x(pts0[j].tMyr), y: pad.t, width: Math.max(2, x(tb) - x(pts0[j].tMyr)), height: nRows * rowH, fill: '#ff9e80', opacity: 0.16, class: 'xp-hist-steam' });
        j = k;
    }
    // future shading
    el('rect', { x: x(h.tNowMyr), y: pad.t, width: Math.max(0, x(h.tEndMyr) - x(h.tNowMyr)), height: nRows * rowH, fill: '#ffffff', opacity: 0.03 });
    rows.forEach((s, i) => {
        const y0 = pad.t + i * rowH, y1 = y0 + rowH - 10;
        el('line', { x1: pad.l, x2: W - pad.r, y1: y1, y2: y1, stroke: 'rgba(140,190,255,.14)' });
        el('text', { x: 6, y: y0 + 16, fill: s.colour, 'font-size': 11 }, s.label);
        const pts = h.points.filter(p => p[s.key] != null && Number.isFinite(p[s.key]) && (!s.log || p[s.key] > 0));
        if (!pts.length) { el('text', { x: 6, y: y0 + 31, fill: '#7e8ba3', 'font-size': 10 }, s.key === 'pCO2' ? 'no carbon cycle' : '—'); return; }
        const v = p => s.pct ? p[s.key] * 100 : s.log ? Math.log10(p[s.key]) : p[s.key];
        let lo = Math.min(...pts.map(v)), hi = Math.max(...pts.map(v));
        if (s.key === 'meanK') { lo = Math.min(lo, 250); hi = Math.max(hi, 300); }
        if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
        const y = val => y1 - (val - lo) / (hi - lo) * (rowH - 16);
        const fmtV = val => s.log ? sig(10 ** val, 2) : s.pct ? `${Math.round(val)} %` : s.key === 'gelM' ? fmtOceans(val) : sig(val, 3);
        el('text', { x: 6, y: y0 + 30, fill: '#7e8ba3', 'font-size': 10 }, `${fmtV(lo)} – ${fmtV(hi)}`);
        if (s.key === 'meanK' && 273.15 > lo && 273.15 < hi) el('line', { x1: pad.l, x2: W - pad.r, y1: y(273.15), y2: y(273.15), stroke: '#cfe0f2', 'stroke-dasharray': '2 3', opacity: 0.5 });
        let d = '';
        pts.forEach((p, j) => { d += `${j ? 'L' : 'M'}${x(p.tMyr).toFixed(1)},${y(v(p)).toFixed(1)}`; });
        el('path', { d, fill: 'none', stroke: s.colour, 'stroke-width': 1.8 });
        if (s.key === 'meanK') {
            for (const p of h.points) if (p.snowball) el('circle', { cx: x(p.tMyr), cy: y(v(p)), r: 2.5, fill: '#cfe0f2' });
        }
    });
    // the late bombardment: one tick per basin-sized impact, height by log energy; ocean-boiling ones in red
    if (imp?.length) {
        const y0 = pad.t + rows.length * rowH, y1 = y0 + rowH - 10;
        el('line', { x1: pad.l, x2: W - pad.r, y1: y1, y2: y1, stroke: 'rgba(140,190,255,.14)' });
        el('text', { x: 6, y: y0 + 16, fill: '#e8b38a', 'font-size': 11 }, 'Large impacts');
        el('text', { x: 6, y: y0 + 30, fill: '#7e8ba3', 'font-size': 10 }, `${imp.length} basins · seed ${h.impacts.seed}`);
        const lE = imp.map(q => Math.log10(q.energyJ));
        const lo = Math.min(...lE), hi = Math.max(lo + 1, ...lE);
        let dn = '', db = '';
        imp.forEach((q, j) => {
            const xx = x(q.tMyr).toFixed(1), yy = (y1 - 2 - (lE[j] - lo) / (hi - lo) * (rowH - 18)).toFixed(1);
            const seg = `M${xx},${y1}L${xx},${yy}`;
            if (q.boiledAll) db += seg; else dn += seg;
        });
        el('path', { d: dn, fill: 'none', stroke: '#e8b38a', 'stroke-width': 1, opacity: 0.55, class: 'xp-hist-impacts' });
        if (db) el('path', { d: db, fill: 'none', stroke: '#ff5a5a', 'stroke-width': 1.6, class: 'xp-hist-boils' });
    }
    // axis ticks
    const ticks = [0.1, 1, 10, 100, 1000, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000].filter(t => t <= h.tEndMyr && (t <= ax.tSplit ? [0.1, 1, 10, 100].includes(t) : true));
    const yb = pad.t + nRows * rowH;
    for (const t of ticks) {
        el('line', { x1: x(t), x2: x(t), y1: yb - 6, y2: yb - 2, stroke: '#7e8ba3' });
        el('text', { x: x(t), y: yb + 10, fill: '#9aa7bd', 'font-size': 10, 'text-anchor': 'middle' }, t < 1 ? '0.1 Myr' : t < 1000 ? `${t} Myr` : `${t / 1000} Gyr`);
    }
    el('text', { x: x(h.tNowMyr), y: pad.t - 6, fill: '#e3eaf6', 'font-size': 10, 'text-anchor': 'middle' }, 'today');
    el('line', { x1: x(h.tNowMyr), x2: x(h.tNowMyr), y1: pad.t, y2: yb, stroke: '#e3eaf6', 'stroke-dasharray': '3 3', opacity: 0.5 });
    const cur = el('line', { x1: x(tCur), x2: x(tCur), y1: pad.t - 2, y2: yb, stroke: '#ffd36b', 'stroke-width': 1.5, class: 'xp-hist-cursor' });
    host.replaceChildren(svg);
    svg.addEventListener('click', e => {
        const r = svg.getBoundingClientRect();
        const px = (e.clientX - r.left) * W / r.width;
        const u = (px - pad.l) / (W - pad.l - pad.r);
        if (u >= 0 && u <= 1) onSeek(ax.fromU(u));
    });
    return { moveCursor: t => { cur.setAttribute('x1', x(t)); cur.setAttribute('x2', x(t)); } };
}

export function renderEvents(host, h, onSeek) {
    const evs = h.events.filter(e => e.kind !== 'reorg');
    const reorgs = h.events.filter(e => e.kind === 'reorg').length;
    host.innerHTML = `<ol class="xp-events">${evs.map((e, i) => `<li><button type="button" class="xp-btn" data-ev="${i}"><b>${esc(fmtAge(e.tMyr))}</b> ${esc(e.text)}${e.tMyr > h.tNowMyr ? ' <small>(projection)</small>' : ''}</button></li>`).join('')}</ol>${reorgs ? `<p class="xp-note">Plus ${reorgs} plate reorganisations (new boundaries and directions every 150–300 Myr).</p>` : ''}`;
    host.querySelectorAll('[data-ev]').forEach(b => b.addEventListener('click', () => onSeek(evs[+b.dataset.ev].tMyr)));
}

/** The readout of one instant (from `frameAt`). */
export function renderFrame(host, h, f) {
    const when = f.future ? 'projection' : Math.abs(f.tMyr - h.tNowMyr) < 1 ? 'today' : 'reconstruction';
    const rows = [
        ['Age of the system', `${fmtAge(f.tMyr)} <small>(${when})</small>`],
        ['Stage', PHASE_TEXT[f.phase] || f.phase],
        ['Star', f.L == null ? 'has left the main sequence (beyond the model)' : `${sig(f.L, 3)} L☉ — ${f.starPhase === 'pre-ms' ? 'still contracting, brighter than it will be' : 'on the main sequence'}`],
        ['Starlight on the planet', f.S == null ? '—' : `${sig(f.S, 3)} × Earth's`],
    ];
    if (f.phase === 'disk') rows.push(['Planet assembled', `${Math.round(f.massFraction * 100)} % of its final mass`]);
    if (h.migration && (f.phase === 'disk' || f.phase === 'envelope') && f.aAU != null) {
        const m = h.migration, drifting = f.tMyr < (m.samples[m.samples.length - 1]?.tMyr ?? 0) && m.aFormAU / m.aNowAU > 1.05;
        rows.push(['Distance from the star', `${sig(f.aAU, 3)} AU${drifting ? ` — drifting inward through the gas (formed at ${sig(m.aFormAU, 2)} AU; today ${sig(m.aNowAU, 3)} AU)` : ''} <small>(the snow line is at ${sig(m.snowLineAU, 2)} AU; type ${m.regime} migration, assumed disk; modelled. Drawn: the gold dashed ring is where it formed, the blue one the snow line, and the gold spiral its drift so far — the real track is thousands of orbits, the spiral's few turns are only a picture)</small>`]);
    }
    if (f.impactNow) {
        const x = f.impactNow;
        rows.push(['Incoming path', `${x.kind === 'giant' ? 'the impactor' : `a ${sig(x.impactorKm, 2)} km body`} arrives at ${sig(x.vImpKms, 2)} km/s, ${Math.round(x.angleDeg)}° from the horizontal, on a ${x.vInfKms / x.vImpKms < 0.2 ? 'hyperbola barely faster than escape' : 'fast hyperbola'} <small>(drawn beside the planet: its shape is the two-body path for that speed and angle; its orientation in space is illustrative)</small>`]);
    }
    if (f.giantImpact && f.phase !== 'surface') {
        const g = f.giantImpact;
        rows.push(['Latest giant impact', `${fmtSpan(f.tMyr - g.tMyr) === '—' ? 'just now' : `${fmtSpan(f.tMyr - g.tMyr)} earlier`}: a body of ${sig(g.impactorEarth, 2)} Earth masses hit one of ${sig(g.targetEarth, 2)} at ${sig(g.vImpKms, 2)} km/s (${fmtSci(g.energyJ)} J, ${Math.round(g.angleDeg)}° from the horizontal) <small>(modelled; speeds just above the two bodies' escape speed)</small>`]);
        rows.push(['Melted', `${Math.round(g.melt * 100)} % of the mantle — a magma ocean ~${Math.round(g.magmaDepthKm)} km deep; ${Math.round(g.atmosphereLoss * 100)} % of the air blown off by the ground's motion <small>(assumed shares of the energy; modelled)</small>`]);
    }
    if (f.phase === 'magma') rows.push(['Surface', `molten, ~${sig(f.magmaK, 3)} K <small>(schematic cooling)</small>`]);
    if (f.phase === 'surface') {
        rows.push(['Mean surface temperature', `${f.steamThin ? '≥ ' : ''}${sig(f.meanK, 3)} K${f.steam ? ' — under a steam atmosphere' : ''}${f.snowball ? ' — a snowball' : ''}${f.hothouse ? ' — a dry hothouse' : ''}`]);
        rows.push(['Ice cover', `${Math.round((f.iceFraction ?? 0) * 100)} %`]);
        if (f.pCO2 != null) rows.push(['CO₂ in the air', `${f.pCO2 >= 1 ? `${sig(f.pCO2, 2)} bar` : `${sig(f.pCO2 * 1e3, 2)} mbar`} <small>(${sig(f.pCO2 / 280e-6, 2)} × pre-industrial Earth)</small>`]);
        if (f.pressureBar != null) {
            const parts = [];
            if (f.steamBar > 0) parts.push(`${sig(f.steamBar, 3)} bar of it steam`);
            if (f.pCO2 != null && f.pCO2 >= 0.01) parts.push(`${sig(f.pCO2, 2)} bar CO₂`);
            rows.push(['Air pressure', `${sig(f.pressureBar, 3)} bar${parts.length ? ` <small>(${parts.join(', ')}; mean molecular mass ${sig(f.mu, 3)})</small>` : ''}`]);
        }
        if (f.D != null && h.points.length) {
            const today = h.points.find(q => q.phase === 'surface' && Math.abs(q.tMyr - h.tNowMyr) < 1e-6)?.D;
            if (today > 0) rows.push(['Heat carried pole-ward', `${sig(f.D / today, 2)} × today's <small>(follows the air's pressure and weight)</small>`]);
        }
        if (f.orbitMoves) rows.push(['Orbit', `eccentricity ${sig(f.e, 2)}, ${sig(f.aAU, 4)} AU on average <small>(${h.orbit.mode === 'forced' ? 'held by something that keeps pumping it' : 'being rounded off by the tides'}; modelled)</small>`]);
        if (f.heatWm2 > 0.001) rows.push(['Tidal heating', `${sig(f.heatWm2, 2)} W m⁻² <small>(${sig(f.heatWm2 / 0.09, 2)} × Earth’s geothermal flow; assumed k₂ and Q)</small>`]);
        if (f.impactsSoFar > 0 && f.lastImpact) {
            const x = f.lastImpact;
            const boil = x.boiledAll ? 'boiled the whole ocean' : x.boiledM >= 1 ? `boiled ${fmtOceans(x.boiledM)} of ocean` : 'found no ocean to boil';
            const rain = x.boiledM >= 1 ? (Number.isFinite(x.rainYears) ? `, which rained back out over ~${fmtSpan(x.rainYears / 1e6)}` : ', which stays in the air') : '';
            rows.push(['Latest large impact', `${fmtSpan(x.ageMyr)} earlier: a ${sig(x.impactorKm, 2)} km body at ${sig(x.speedKms, 2)} km/s left a ${sig(x.craterKm, 3)} km basin and ${boil}${rain} <small>(${f.impactsSoFar} basin-sized impacts since the surface froze; the Solar System's bombardment as the Moon recorded it — assumed for this planet; modelled)</small>`]);
        }
        if (h.accretion) {
            const a = h.accretion, rg = a.range;
            rows.push(['Water it was built with', `${fmtOceans(a.gelM)} at the surface <small>(${a.formedWet ? 'formed beyond the snow line — wet rock' : 'formed inside the snow line'}${a.list.some(x => x.fromOuter) ? ', plus a wet impactor from beyond it' : ''}; other assemblies give ${fmtOceans(rg.p05)} to ${fmtOceans(rg.p95)}; modelled)</small>`]);
        }
        rows.push(['Surface water', f.steam ? `none on the surface — ${fmtOceans(f.gelM)} is in the air as steam` : f.gelM > 0.5 ? fmtOceans(f.gelM) : 'none']);
        rows.push(['Ocean / land', `${Math.round((f.oceanFraction ?? 0) * 100)} % / ${Math.round((f.landFraction ?? 0) * 100)} %`]);
        rows.push(['Continental crust', `${Math.round((f.contFraction ?? 0) * 100)} % of the surface`]);
        if (f.steam) rows.push(['', '<small>a runaway greenhouse: steam cannot radiate more than ~282 W m⁻², so the surface heats until heat leaks out through the near-infrared window, near 1500 K (modelled; the two sources put it at 1400–1600 K, and this temperature moves with it). The planet is drawn evenly hot — deep air evens the surface out — and the water escapes to space as slowly as the star’s fading X-ray and ultraviolet light lets it: the hydrogen goes, the oxygen it leaves behind is not modelled</small>']);
        if (f.steamThin) rows.push(['', '<small>starlight above the runaway limit, but too little steam left to hold it: the temperature shown is a LOWER bound from the energy-balance model</small>']);
        if (f.hothouse) rows.push(['', '<small>a dry hothouse: with no rain, nothing removes volcanic CO₂, so it piles up — the road Venus took (modelled, capped at Venus’s 92 bar)</small>']);
    }
    host.innerHTML = `<table class="xp-table">${rows.map(([a, b]) => `<tr><th scope="row">${a}</th><td>${b}</td></tr>`).join('')}</table>`;
}

// js/exoplanet/page.js — the Exoplanet Simulator page (DOM + wiring).
//
// It computes no physics: it reads the catalogue (js/exoplanet/catalog.js),
// asks the kernel (js/exoplanet/model.js) for one assessment, and hands the
// numbers to the readouts, the habitable-zone chart and the 3D stage. The
// reader's what-if choices are applied to the kernel's INPUTS, and every
// readout says which kind of number it is (measured / minimum / derived /
// modelled / assumed / what-if).

import * as M from './model.js';
import { decodeCatalog, searchPlanets, modelInputs, findPlanet, sizeErrors } from './catalog.js';

const $ = id => document.getElementById(id);
const S = {
    cat: null, planet: null, display: null, result: null, stage: null,
    opts: { atmosphere: 'auto', water: 'auto', albedo: null, tau: null, epsilon: null, pressureBar: null, locked: 'auto' },
    scale: { a: 1, m: 1, r: 1 },
};
window.__exo = S;

const KIND_LABEL = {
    measured: 'measured', minimum: 'minimum', derived: 'derived', modelled: 'modelled', assumed: 'assumed', whatif: 'what-if',
};
const badge = k => `<span class="xp-badge" data-kind="${k}">${KIND_LABEL[k] || k}</span>`;
const fmt = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(d - 1 > 0 ? d - 1 : 1) : v.toFixed(d));
const sig = (v, n = 3) => (v == null || !Number.isFinite(v) ? '—' : Number(v.toPrecision(n)).toLocaleString('en-US', { maximumSignificantDigits: n }));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function seedOf(name) { let h = 2166136261; for (const c of name) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 37; }

const PLACEMENT_TEXT = {
    'too-hot': 'Inside the inner edge (hotter than "recent Venus")',
    'optimistic-inner': 'Optimistic habitable zone, inner side',
    conservative: 'Conservative habitable zone',
    'optimistic-outer': 'Optimistic habitable zone, outer side',
    'too-cold': 'Beyond the outer edge (colder than "early Mars")',
};
const SURFACE_NAMES = ['Frozen', 'Liquid water possible', 'Dry', 'Hot rock', 'Molten', '—'];
const SURFACE_COLOURS = ['#cfe0f2', '#3987e5', '#c9a173', '#6b5446', '#ff6a2a', '#555'];

// ── assessment ─────────────────────────────────────────────────────────────
function assess() {
    const { planet, star } = modelInputs(S.planet);
    const w = { ...planet };
    const whatIf = S.scale.a !== 1 || S.scale.m !== 1 || S.scale.r !== 1;
    if (S.scale.a !== 1) {
        const a0 = planet.aAU > 0 ? planet.aAU : M.semiMajorFromPeriod(planet.periodDays, M.resolveStar(star).massSun);
        w.aAU = a0 * S.scale.a; w.periodDays = null;       // Kepler III re-derives the period
    }
    if (S.scale.m !== 1 && w.massME) w.massME *= S.scale.m;
    if (S.scale.r !== 1 && w.radiusRE) w.radiusRE *= S.scale.r;
    const known = M.KNOWN_ATMOSPHERES[S.planet.name];
    const o = { ...S.opts };
    const opts = {};
    if (o.atmosphere !== 'auto') opts.atmosphere = o.atmosphere;
    else if (known) { opts.atmosphere = known.atmosphere; opts.atmosphereKnown = true; }
    if (o.water !== 'auto') opts.water = o.water;
    else if (known) opts.water = known.water;
    for (const k of ['albedo', 'tau', 'epsilon', 'pressureBar']) if (o[k] != null) opts[k] = o[k];
    if (o.locked !== 'auto') opts.locked = o.locked === 'locked';
    const r = M.assessPlanet(w, star, opts);
    r.whatIf = whatIf;
    r.tuned = ['albedo', 'tau', 'epsilon', 'pressureBar'].some(k => o[k] != null);
    return r;
}

function recompute({ restage = true } = {}) {
    const r = assess();
    S.result = r;
    if (!r.ok) {
        $('xp-readouts').innerHTML = `<p class="xp-empty">${esc(r.reason)}</p>`;
        return;
    }
    renderReadouts(r);
    renderSurface(r);
    renderControls(r);
    drawHz(r);
    renderNotes(r);
    if (restage && S.stage) {
        const tex = M.temperatureTexture({
            meanK: r.climate.meanK, epsilon: r.atmosphere.epsilon, locked: r.rotation.locked,
            boilK: r.climate.boilK, solidSurface: r.climate.solidSurface,
        });
        S.stage.setPlanet(r, tex, { seed: seedOf(S.planet.name) });
        $('xp-scale-note').textContent = `System view: 1 grid unit = 1 % of the orbit's semi-major axis; the star is drawn at its true size, the planet ×${sig(S.stage.enlargement, 2)} enlarged so it can be seen. Planet view: the star is shown at its true angular size from the planet (${sig(angularSizeDeg(r), 2)}° across; the Sun from Earth is 0.53°).`;
    }
}

function angularSizeDeg(r) {
    return 2 * Math.atan((r.star.radiusSun * M.R_SUN_M) / (r.orbit.aAU * M.AU_M)) * 180 / Math.PI;
}

// ── readouts ───────────────────────────────────────────────────────────────
function row(label, value, kind, hint = '') {
    return `<tr><th scope="row">${label}</th><td>${value}${hint ? ` <small>${hint}</small>` : ''}</td><td>${badge(kind)}</td></tr>`;
}

function renderReadouts(r) {
    const p = S.planet, h = p.host;
    const pv = r.provenance;
    const wi = r.whatIf ? 'whatif' : null;
    const err = sizeErrors(p);
    const errTxt = e => (e ? ` (−${sig(e[0], 2)} / +${sig(e[1], 2)})` : '');
    const atmKind = r.atmosphere.known ? 'measured' : r.atmosphere.assumed ? 'assumed' : 'whatif';
    const tKind = r.climate.solidSurface ? (r.atmosphere.known && !r.tuned ? 'modelled' : 'assumed') : 'derived';
    const lock = r.rotation;
    const lockTxt = lock.tLockYears == null ? '—' : `${lock.locked ? 'Tidally locked' : 'Free rotation'} <small>(despin ~${sig(lock.tLockYears, 1)} yr vs age ${sig(lock.ageGyrUsed, 2)} Gyr${lock.ageAssumed ? ', assumed' : ''})</small>`;
    const shore = r.atmosphere.shoreline;
    const shoreTxt = { 'likely-retains': 'Likely to keep an atmosphere', marginal: 'Marginal', 'likely-stripped': 'Likely stripped bare' }[shore.verdict];
    const rows = [
        `<tr class="xp-sec"><th colspan="3">Host star — ${esc(h.name)}${h.spectralType ? ` <small>${esc(h.spectralType)}</small>` : ''}</th></tr>`,
        row('Temperature', `${sig(h.teffK, 4)} K`, 'measured'),
        row('Radius / mass', `${sig(r.star.radiusSun, 3)} R☉ / ${sig(r.star.massSun, 3)} M☉`, r.star.estimated.length ? 'modelled' : 'measured', r.star.estimated.length ? `${r.star.estimated.join(', ')} from a main-sequence relation` : ''),
        row('Luminosity', `${sig(r.star.luminositySun, 3)} L☉`, pv.luminosity, 'R² T⁴'),
        h.distancePc ? row('Distance', `${sig(h.distancePc * 3.2616, 3)} light-years`, 'measured') : '',
        `<tr class="xp-sec"><th colspan="3">Orbit</th></tr>`,
        row('Semi-major axis', `${sig(r.orbit.aAU, 3)} AU`, wi || pv.a),
        row('Year', `${r.orbit.periodDays < 2 ? sig(r.orbit.periodDays * 24, 3) + ' hours' : sig(r.orbit.periodDays, 4) + ' days'}`, wi || pv.period),
        row('Eccentricity', fmt(r.orbit.e, 3), p.eccentricity != null ? 'measured' : 'assumed', p.eccentricity == null ? 'not given — circular assumed' : ''),
        row('Starlight received', `${sig(r.light.S, 3)} × Earth's`, wi || 'derived'),
        row('Habitable zone', PLACEMENT_TEXT[r.light.placement] || '—', 'modelled', r.light.hz?.extrapolated ? 'star outside the fit’s 2600–7200 K range — clamped' : ''),
        row('Rotation', lockTxt, r.rotation.locked !== r.rotation.lockedModel ? 'whatif' : 'modelled'),
        `<tr class="xp-sec"><th colspan="3">The planet</th></tr>`,
        row('Mass', `${sig(r.size.mE, 3)} M⊕${errTxt(err.massME)}`, wi && S.scale.m !== 1 ? 'whatif' : pv.mass, pv.mass === 'modelled' ? 'from the mass–radius relation' : ''),
        row('Radius', `${sig(r.size.rE, 3)} R⊕${errTxt(err.radiusRE)}`, wi && S.scale.r !== 1 ? 'whatif' : pv.radius, pv.radius === 'modelled' ? 'from the mass–radius relation' : ''),
        row('Bulk', r.size.bulk.label, 'modelled', `density ${sig(r.size.densityGcc, 3)} g/cm³`),
        row('Gravity', `${sig(r.size.gravity / 9.80665, 3)} g`, 'derived', `escape ${sig(r.size.vEscKms, 3)} km/s`),
        r.light.transitDepth ? row('Transit depth', `${sig(r.light.transitDepth * 100, 3)} %`, 'derived', 'how much starlight it blocks crossing the star') : '',
        `<tr class="xp-sec"><th colspan="3">Atmosphere &amp; climate</th></tr>`,
        row('Can it hold air?', shoreTxt, 'modelled', `${sig(shore.ratio, 2)}× the shoreline${shore.mDwarfCaveat ? '; optimistic for a red dwarf (strong early X-rays)' : ''}`),
        row('Atmosphere', r.atmosphere.preset.label, atmKind, r.atmosphere.preset.calibratedOn ? `greenhouse calibrated on ${r.atmosphere.preset.calibratedOn}` : ''),
        row('Equilibrium temperature', `${sig(r.climate.teqK, 3)} K <small>(${sig(r.climate.teqK - 273.15, 3)} °C)</small>`, r.tuned || r.atmosphere.assumed ? 'assumed' : 'derived', `Bond albedo ${sig(r.atmosphere.albedo, 2)}`),
        r.climate.solidSurface
            ? row('Mean surface temperature', `${sig(r.climate.meanK, 3)} K <small>(${sig(r.climate.meanK - 273.15, 3)} °C)</small>`, tKind, `grey greenhouse τ = ${sig(r.atmosphere.tau, 3)}`)
            : row('Solid surface', 'None — the temperature shown is at the cloud tops', 'modelled'),
        row(r.rotation.locked ? 'Day side / night side' : 'Equator / poles', `${sig(r.climate.maxK, 3)} K / ${sig(r.climate.minK, 3)} K`, tKind, `heat redistribution ε = ${sig(r.atmosphere.epsilon, 2)}`),
        r.climate.solidSurface && r.atmosphere.pressureBar > 0 ? row('Surface pressure', `${sig(r.atmosphere.pressureBar, 3)} bar`, atmKind, r.climate.boilK ? `water boils at ${sig(r.climate.boilK, 3)} K` : '') : '',
    ];
    $('xp-readouts').innerHTML = `<table class="xp-table">${rows.join('')}</table>`;
    $('xp-title').textContent = S.display || p.name;
    $('xp-sub').textContent = [p.method ? `found by ${p.method}` : null, p.year, p.host?.system].filter(Boolean).join(' · ');
    $('xp-desc').textContent = p.description || '';
}

function renderSurface(r) {
    const el = $('xp-surface');
    if (!r.climate.solidSurface) {
        el.innerHTML = `<p class="xp-note">No solid surface: a ${esc(r.size.bulk.label.toLowerCase())} is drawn as cloud bands whose colour family follows its temperature (${sig(r.climate.teqK, 3)} K). The band pattern is invented.</p>`;
        return;
    }
    const f = r.climate.fractions;
    const segs = f.map((v, i) => v > 0.001 ? `<span style="flex:${v};background:${SURFACE_COLOURS[i]}" title="${SURFACE_NAMES[i]} ${(v * 100).toFixed(1)} %"></span>` : '').join('');
    const keys = f.map((v, i) => v > 0.001 ? `<span><i style="background:${SURFACE_COLOURS[i]}"></i>${SURFACE_NAMES[i]} ${(v * 100).toFixed(v < 0.1 ? 1 : 0)} %</span>` : '').join('');
    const water = r.atmosphere.water === 'none'
        ? 'No surface water is assumed, so nowhere is marked as liquid-capable.'
        : r.climate.boilK == null ? 'The pressure is below water’s triple point: water cannot be liquid at any temperature.' :
        `Liquid-capable means between 273 K and water's boiling point at this pressure (${sig(r.climate.boilK, 3)} K) — IF the planet has water, which no measurement here says.`;
    el.innerHTML = `<div class="xp-bar">${segs}</div><div class="xp-keys">${keys}</div><p class="xp-note">Share of the surface area in each regime under the chosen atmosphere. ${water}</p>`;
}

function renderNotes(r) {
    const notes = [...r.notes];
    if (r.atmosphere.assumed) notes.unshift('No measurement constrains this planet’s atmosphere: the one shown is a default assumption (Earth-like where the planet could hold air, bare where it likely could not, an envelope for gas planets). Change it under “What if”.');
    if (r.light.hz?.extrapolated) notes.push('This star is outside the temperature range the habitable-zone fit was made for; its edges are evaluated at the nearest valid temperature.');
    $('xp-notes').innerHTML = notes.map(n => `<li>${esc(n)}</li>`).join('');
    $('xp-notes').hidden = !notes.length;
}

// ── what-if controls ───────────────────────────────────────────────────────
function renderControls(r) {
    const a = r.atmosphere;
    $('xp-atm').value = S.opts.atmosphere;
    $('xp-water').value = S.opts.water;
    $('xp-lock').value = S.opts.locked;
    const set = (id, v, txt) => { const el = $(id); if (document.activeElement !== el) el.value = v; $(id + '-v').textContent = txt; };
    set('xp-albedo', a.albedo, sig(a.albedo, 2));
    set('xp-tau', Math.log10(a.tau + 0.01), sig(a.tau, 3));
    set('xp-eps', a.epsilon, sig(a.epsilon, 2));
    set('xp-pres', Math.log10(Math.max(a.pressureBar || 0.001, 0.001)), a.pressureBar ? `${sig(a.pressureBar, 3)} bar` : '—');
    const solid = r.climate.solidSurface;
    for (const id of ['xp-tau', 'xp-pres', 'xp-water']) $(id).disabled = !solid;
    set('xp-sa', Math.log2(S.scale.a), `×${sig(S.scale.a, 3)}`);
    set('xp-sm', Math.log2(S.scale.m), `×${sig(S.scale.m, 3)}`);
    set('xp-sr', Math.log2(S.scale.r), `×${sig(S.scale.r, 3)}`);
    $('xp-sm').disabled = !(S.planet.massMJ > 0);
    $('xp-sr').disabled = !(S.planet.radiusRJ > 0);
}

function wireControls() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on('xp-atm', 'change', e => { S.opts.atmosphere = e.target.value; S.opts.albedo = S.opts.tau = S.opts.epsilon = S.opts.pressureBar = null; recompute(); });
    on('xp-water', 'change', e => { S.opts.water = e.target.value; recompute(); });
    on('xp-lock', 'change', e => { S.opts.locked = e.target.value; recompute(); });
    on('xp-albedo', 'input', e => { S.opts.albedo = +e.target.value; recompute(); });
    on('xp-tau', 'input', e => { S.opts.tau = Math.max(10 ** +e.target.value - 0.01, 0); recompute(); });
    on('xp-eps', 'input', e => { S.opts.epsilon = +e.target.value; recompute(); });
    on('xp-pres', 'input', e => { S.opts.pressureBar = 10 ** +e.target.value; recompute(); });
    on('xp-sa', 'input', e => { S.scale.a = 2 ** +e.target.value; recompute(); });
    on('xp-sm', 'input', e => { S.scale.m = 2 ** +e.target.value; recompute(); });
    on('xp-sr', 'input', e => { S.scale.r = 2 ** +e.target.value; recompute(); });
    on('xp-reset', 'click', () => resetWhatIf(true));
}

function resetWhatIf(redraw) {
    S.opts = { atmosphere: 'auto', water: 'auto', albedo: null, tau: null, epsilon: null, pressureBar: null, locked: 'auto' };
    S.scale = { a: 1, m: 1, r: 1 };
    if (redraw) recompute();
}

// ── habitable-zone chart (Teff vs instellation) ────────────────────────────
const HZ_X = [Math.log10(0.1), Math.log10(10)];       // instellation, Earth units (reversed: hot on the left)
const HZ_Y = [2400, 7400];
function drawHz(r) {
    const cv = $('xp-hz');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth || 320, H = cv.clientHeight || 220;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const pad = { l: 44, r: 10, t: 10, b: 30 };
    const X = s => pad.l + (HZ_X[1] - Math.log10(s)) / (HZ_X[1] - HZ_X[0]) * (W - pad.l - pad.r);
    const Y = t => H - pad.b - (t - HZ_Y[0]) / (HZ_Y[1] - HZ_Y[0]) * (H - pad.t - pad.b);
    const band = (k1, k2, alpha) => {
        g.beginPath();
        const ts = []; for (let t = M.HZ_TEFF_RANGE[0]; t <= M.HZ_TEFF_RANGE[1]; t += 100) ts.push(t);
        ts.forEach((t, i) => { const h = M.habitableZone(t, 1); g[i ? 'lineTo' : 'moveTo'](X(h.seff[k1]), Y(t)); });
        ts.slice().reverse().forEach(t => { const h = M.habitableZone(t, 1); g.lineTo(X(h.seff[k2]), Y(t)); });
        g.closePath(); g.fillStyle = `rgba(63,191,127,${alpha})`; g.fill();
    };
    band('recentVenus', 'earlyMars', 0.14);
    band('runaway', 'maxGreenhouse', 0.32);
    // axes
    g.strokeStyle = 'rgba(140,190,255,.25)'; g.fillStyle = '#9aa7bd'; g.font = '11px system-ui'; g.lineWidth = 1;
    for (const s of [0.1, 0.3, 1, 3, 10]) { g.beginPath(); g.moveTo(X(s), pad.t); g.lineTo(X(s), H - pad.b); g.stroke(); g.textAlign = 'center'; g.fillText(`${s}`, X(s), H - pad.b + 14); }
    for (const t of [3000, 4000, 5000, 6000, 7000]) { g.beginPath(); g.moveTo(pad.l, Y(t)); g.lineTo(W - pad.r, Y(t)); g.stroke(); g.textAlign = 'right'; g.fillText(`${t}`, pad.l - 5, Y(t) + 4); }
    g.textAlign = 'center'; g.fillText('starlight received (× Earth’s) — hotter ←', pad.l + (W - pad.l - pad.r) / 2, H - 4);
    g.save(); g.translate(11, pad.t + (H - pad.t - pad.b) / 2); g.rotate(-Math.PI / 2); g.fillText('star temperature (K)', 0, 0); g.restore();
    // featured planets, then this one
    const dot = (s, t, fill, rad, label) => {
        const x = Math.min(Math.max(X(s), pad.l), W - pad.r), y = Math.min(Math.max(Y(t), pad.t), H - pad.b);
        g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
        if (label) { g.fillStyle = '#e3eaf6'; g.textAlign = 'left'; g.font = '600 11px system-ui'; g.fillText(label, x + rad + 3, y + 4); }
    };
    for (const f of S.cat.featured) {
        const { planet, star } = modelInputs(f.planet);
        const rr = M.assessPlanet(planet, star);
        if (rr.ok) dot(rr.light.S, star.teffK, 'rgba(170,182,204,.55)', 2.5);
    }
    dot(r.light.S, r.star.teffK, '#ffd36b', 5, S.display || S.planet.name);
}

// ── picker ─────────────────────────────────────────────────────────────────
function renderFeatured() {
    $('xp-featured').innerHTML = S.cat.featured.map(f => `<button type="button" data-name="${esc(f.planet.name)}" data-display="${esc(f.display)}">${esc(f.display)}</button>`).join('');
    $('xp-featured').addEventListener('click', e => {
        const b = e.target.closest('button[data-name]');
        if (b) choose(findPlanet(S.cat, b.dataset.name), b.dataset.display);
    });
}

function wireSearch() {
    const input = $('xp-search'), list = $('xp-results');
    const show = () => {
        const hits = searchPlanets(S.cat, input.value, 10);
        list.innerHTML = hits.map(p => `<li><button type="button" data-name="${esc(p.name)}">${esc(p.name)} <small>${p.host?.distancePc ? sig(p.host.distancePc * 3.2616, 3) + ' ly' : ''}${p.radiusRJ ? ' · ' + sig(p.radiusRJ * M.RE_PER_RJ, 2) + ' R⊕' : p.massMJ ? ' · ' + sig(p.massMJ * M.ME_PER_MJ, 2) + ' M⊕' : ''}</small></button></li>`).join('');
        list.hidden = !hits.length;
    };
    input.addEventListener('input', show);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { const first = searchPlanets(S.cat, input.value, 1)[0]; if (first) { choose(first); list.hidden = true; } }
        if (e.key === 'Escape') list.hidden = true;
    });
    list.addEventListener('click', e => {
        const b = e.target.closest('button[data-name]');
        if (b) { choose(findPlanet(S.cat, b.dataset.name)); list.hidden = true; input.value = ''; }
    });
}

function choose(p, display) {
    if (!p) return;
    S.planet = p;
    S.display = display || S.cat.featured.find(f => f.planet === p)?.display || p.name;
    resetWhatIf(false);
    for (const b of $('xp-featured').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.name === p.name));
    const u = new URL(location.href); u.searchParams.set('planet', S.display); history.replaceState(null, '', u);
    recompute();
}

// ── boot ───────────────────────────────────────────────────────────────────
async function boot() {
    try {
        const res = await fetch('data/exoplanets/catalog.json');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        S.cat = decodeCatalog(await res.json());
        $('xp-chip-cat').dataset.state = 'ok';
        $('xp-chip-cat').textContent = `Catalogue: ${S.cat.planets.length.toLocaleString()} planets · Open Exoplanet Catalogue, ${S.cat.source.retrieved}`;
    } catch (e) {
        $('xp-chip-cat').dataset.state = 'down';
        $('xp-chip-cat').textContent = `Catalogue failed to load (${e.message})`;
        return;
    }
    renderFeatured();
    wireSearch();
    wireControls();
    try {
        const { ExoStage } = await import('./stage.js');
        S.stage = new ExoStage($('xp-stage-host'));
        $('xp-stage-msg').hidden = true;
    } catch (e) {
        $('xp-stage-msg').textContent = `3D view unavailable (${e.message}). Every number on the page still works.`;
    }
    for (const b of document.querySelectorAll('[data-view]')) {
        b.addEventListener('click', () => {
            S.stage?.applyView(b.dataset.view);
            for (const o of document.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed', String(o === b));
        });
    }
    $('xp-play').addEventListener('click', () => {
        const p = !(S.stage?.paused);
        S.stage?.setPaused(p);
        $('xp-play').textContent = p ? '▶ Play' : '❚❚ Pause';
    });
    $('xp-rate').addEventListener('change', e => S.stage?.setRate(+e.target.value));
    window.addEventListener('resize', () => S.result?.ok && drawHz(S.result));
    const want = new URL(location.href).searchParams.get('planet');
    const first = (want && findPlanet(S.cat, want)) || S.cat.featured.find(f => f.display === 'TRAPPIST-1 e')?.planet || S.cat.featured[0].planet;
    choose(first, want && findPlanet(S.cat, want) ? (S.cat.featured.find(f => f.display.toLowerCase() === want.toLowerCase())?.display || null) : null);
    document.body.dataset.ready = '1';
}

boot();

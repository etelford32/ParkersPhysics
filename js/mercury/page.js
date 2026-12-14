/**
 * mercury/page.js — wires mercury.html. Computes no physics: settings go to
 * model.js (through the worker for the field-line tracing), and the numbers
 * that come back are drawn by stage.js and charts.js and printed here.
 */

import * as M from './model.js';
import { PRESETS, windAt, fromL1, liveCaveat, SCALING } from './solar-wind.js';
import { stateAtTrueAnomaly, subsolarPoint, earthSeparationDeg, THERMAL, IAU_ROTATION, DEG,
    SURFACE_G_MS2, ESCAPE_V_KMS, perihelia } from './orbit.js';
import { standoffRM, DIPOLE, MAGNETOPAUSE, BOW_SHOCK, PRECIP } from './magnetosphere.js';
import { sputterYield, yieldFor, REFERENCE_YIELDS, REFERENCE_META, YIELD_MODEL, COMPOSITION_META, THOMPSON,
    SOURCES, thompsonPdf, thompsonCdf, escapeEnergyEv, maxwellFluxEscapeFraction, ionEnergyKeV, TARGET } from './sputtering.js';
import { radiationAccel, createSodiumSim, D_LINE_PROFILE, NA_AMU } from './sodium.js';
import { drawOrbitChart, drawYieldChart, drawEnergyChart, drawLatitudeChart, fmt, SERIES } from './charts.js';

const $ = (id) => document.getElementById(id);
const tip = $('mc-tip');
const settings = M.defaultSettings();
let orbit = null, map = null, assembled = null, stage = null, sim = null;
let liveSample = null;
const status = (t) => { $('mc-status').textContent = t; };

// ── Worker (inline fallback) ─────────────────────────────────────────────────
let worker = null, reqId = 0, mode = 'worker';
try {
    if (new URLSearchParams(location.search).get('worker') === '0') throw new Error('off');
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
} catch { worker = null; mode = 'inline'; }
function requestMap(req) {
    const id = ++reqId;
    if (!worker) return new Promise(res => setTimeout(() => res(M.computeMap(req)), 0));
    return new Promise((res, rej) => {
        const on = (ev) => {
            if (ev.data.id !== id) return;
            worker.removeEventListener('message', on);
            ev.data.error ? rej(new Error(ev.data.error)) : res(ev.data.map);
        };
        worker.addEventListener('message', on);
        worker.postMessage({ id, req });
    });
}

// ── Recompute ────────────────────────────────────────────────────────────────
let pending = false, busy = false;
async function recompute() {
    if (busy) { pending = true; return; }
    busy = true;
    orbit = M.orbitFor(settings, Date.now());
    status(`Tracing ${90 * 72} field lines${mode === 'inline' ? ' (on the page — no worker)' : ''}…`);
    const t0 = performance.now();
    let m;
    try { m = await requestMap(M.mapRequest(settings, orbit)); }
    catch (err) {
        if (worker) { worker = null; mode = 'inline'; m = M.computeMap(M.mapRequest(settings, orbit)); }
        else { status('The model failed: ' + err.message); busy = false; return; }
    }
    map = m;
    assembled = M.assemble(settings, orbit, map);
    status(`Model up to date · ${Math.round(performance.now() - t0)} ms · ${mode === 'worker' ? 'traced in a worker' : 'traced on the page'}`);
    render();
    busy = false;
    if (pending) { pending = false; recompute(); }
}

// ── Readouts ─────────────────────────────────────────────────────────────────
const badge = (k) => `<span class="mc-kind mc-${k}" title="${KIND_TITLES[k]}">${k}</span>`;
const KIND_TITLES = {
    measured: 'An observation, copied from its source',
    derived: 'Computed here from stated inputs',
    modelled: 'An output of a model whose parameters are assumed',
    assumed: 'An input chosen for the model',
};
function kv(rows) {
    return rows.map(([k, v, kind, note]) => `<dt>${k}${note ? `<small>${note}</small>` : ''}</dt><dd>${v} ${badge(kind)}</dd>`).join('');
}
function render() {
    const a = assembled, w = a.wind, o = orbit;
    window.__mercury = { settings, orbit, map, assembled, mode, sim: () => sim };
    // Tiles
    $('mc-tiles').innerHTML = [
        [`${o.rAU.toFixed(3)} AU`, 'from the Sun', o.source === 'clock' ? 'today' : `at ν = ${o.nuDeg.toFixed(0)}°`],
        [`${fmt(w.n, 2)} cm⁻³`, 'wind density at Mercury', `${(w.n / settings.wind.n1).toFixed(1)}× the 1 AU value`],
        [`${map.Rss.toFixed(2)} R_M`, 'magnetopause standoff', map.Rss < 1 ? 'BELOW THE SURFACE' : `${Math.round((map.Rss - 1) * 2439)} km above the ground at noon`],
        [`${fmt(a.rates.ions.total, 2)} /s`, 'ions reaching the ground', a.exposed ? 'dayside exposed' : 'through the cusps'],
        [`${fmt(a.rates.naSputter, 2)} /s`, 'Na atoms sputtered', `${(100 * a.rates.sputterShare).toFixed(1)}% of sodium supply`],
        [`${(100 * a.radiation.accelMs2 / SURFACE_G_MS2).toFixed(0)}%`, 'of gravity: sunlight on Na', `radial speed ${o.vrKms.toFixed(1)} km/s`],
    ].map(([b, s, i]) => `<div class="mc-tile"><b>${b}</b><span>${s}</span><i>${i}</i></div>`).join('');

    const N = map.cusp.N, S = map.cusp.S;
    const latTxt = (c) => c ? `${Math.abs(c.mean).toFixed(0)}° (${Math.abs(c.min).toFixed(0)}–${Math.abs(c.max).toFixed(0)}°)` : 'closed';
    $('mc-kv-orbit').innerHTML = kv([
        ['Distance from the Sun', `${o.rAU.toFixed(4)} AU`, 'derived', 'Kepler solved on the mean elements'],
        ['True anomaly', `${o.nuDeg.toFixed(1)}°`, 'derived'],
        ['Radial velocity', `${o.vrKms >= 0 ? '+' : ''}${o.vrKms.toFixed(2)} km/s`, 'derived', '+ = moving away from the Sun'],
        ['Sunlight', `${fmt(o.state.solarConstant, 3)} W/m² (${(o.state.solarConstant / 1361).toFixed(1)}× Earth)`, 'derived'],
        ['Subsolar ground temperature', `${Math.round(a.cells.tempK.reduce((m, v) => Math.max(m, v), 0))} K`, 'modelled', 'radiative equilibrium, A = 0.068'],
    ]);
    $('mc-kv-wind').innerHTML = kv([
        ['Density', `${fmt(w.n, 3)} cm⁻³`, 'derived', 'n ∝ r⁻²'],
        ['Speed', `${w.v.toFixed(0)} km/s`, liveSample ? 'measured' : 'assumed'],
        ['Field |B|', `${w.B.toFixed(1)} nT · spiral ${w.spiralDeg.toFixed(0)}°`, 'derived', 'Parker spiral'],
        ['B north–south', `${w.Bz >= 0 ? '+' : ''}${w.Bz.toFixed(1)} nT`, 'derived', 'scaled ∝ r⁻¹'],
        ['Dynamic pressure', `${w.pdynNPa.toFixed(1)} nPa`, 'derived', 'Earth: ~2 nPa'],
        ['Magnetosonic Mach', `${w.Mms.toFixed(1)}`, 'derived'],
        ['Proton energy', `${(a.sputter.EHkeV * 1000).toFixed(0)} eV · alpha ${(a.sputter.EHekeV).toFixed(1)} keV`, 'derived'],
    ]);
    $('mc-kv-mag').innerHTML = kv([
        ['Magnetopause standoff', `${map.Rss.toFixed(3)} R_M`, 'derived', 'pressure balance, doubled dipole'],
        ['MESSENGER mean standoff', `~${a.measuredMeanRss.toFixed(2)} R_M`, 'measured', 'Winslow et al. 2013 (recalled)'],
        ['Bow shock nose', `${a.Rbs.toFixed(2)} R_M`, 'derived', 'Farris & Russell'],
        ['Northern cusp', latTxt(N), 'modelled', 'flux-weighted mean (span)'],
        ['Southern cusp', latTxt(S), 'modelled'],
        ['Open area N / S', `${fmt((map.areaKm2.N.cusp + map.areaKm2.N.lobe) / 1e6, 2)} / ${fmt((map.areaKm2.S.cusp + map.areaKm2.S.lobe) / 1e6, 2)} M km²`, 'modelled', 'traced field lines'],
        ['Bare dayside', a.exposed ? `${fmt((map.areaKm2.N.exposed + map.areaKm2.S.exposed) / 1e6, 2)} M km²` : 'none', 'modelled'],
    ]);
    $('mc-kv-sput').innerHTML = kv([
        ['Ions into the cusps', `${fmt(a.rates.ions.cusp, 2)} /s`, 'modelled', `η = ${settings.knobs.etaCusp}`],
        ['Ions onto a bare dayside', `${fmt(a.rates.ions.exposed, 2)} /s`, 'modelled'],
        ['Peak ion flux', `${fmt(map.peakFlux, 2)} cm⁻² s⁻¹`, 'modelled'],
        ['Yield, H⁺', `${fmt(a.sputter.YH, 3)} atoms/ion`, 'modelled', settings.knobs.yieldMode === 'reference' ? 'scaled to reference' : 'Sigmund theory'],
        ['Yield, He²⁺', `${fmt(a.sputter.YHe, 3)} atoms/ion`, 'modelled'],
        ['Alphas’ share of sputtering', `${(100 * a.sputter.alphaShare).toFixed(0)}%`, 'derived', `${(100 * w.alphaFraction).toFixed(1)}% of ions`],
        ['Erosion at the busiest cusp cell', `${fmt(a.erosionPeakAPerYr, 2)} Å/yr`, 'modelled', `${fmt(a.erosionPeakAPerYr * 1e-4, 2)} m per Myr`],
    ]);
    const share = (v) => `${(100 * v / (a.rates.naSputter + a.rates.psd + a.rates.miv)).toFixed(1)}%`;
    $('mc-budget').innerHTML = `
      <tr><td><i style="background:${SERIES.orange}"></i>Solar-wind sputtering</td><td class="num">${fmt(a.rates.naSputter, 2)}</td><td class="num">${share(a.rates.naSputter)}</td><td>Cusps (and a bare dayside); tracks the wind in minutes</td></tr>
      <tr><td><i style="background:${SERIES.blue}"></i>Photon-stimulated desorption</td><td class="num">${fmt(a.rates.psd, 2)}</td><td class="num">${share(a.rates.psd)}</td><td>Whole dayside ∝ cos z; supply-limited (photon ceiling ${fmt(a.rates.psdCeiling, 2)})</td></tr>
      <tr><td><i style="background:${SERIES.aqua}"></i>Micrometeoroid vapour</td><td class="num">${fmt(a.rates.miv, 2)}</td><td class="num">${share(a.rates.miv)}</td><td>Whole dayside; a fixed mean rate</td></tr>`;
    $('mc-kv-na').innerHTML = kv([
        ['Sunlight push on Na', `${a.radiation.accelMs2.toFixed(2)} m/s² (${(100 * a.radiation.accelMs2 / SURFACE_G_MS2).toFixed(0)}% of g)`, 'derived',
            `D2 sees ${(100 * a.radiation.parts[0].R).toFixed(0)}% of the continuum`],
        ['Na photoionisation lifetime', `${a.naLifetimeHr.toFixed(1)} h`, 'derived', '47 h at 1 AU × r²'],
        ['Sputtered Na faster than escape', `${(100 * a.naEscape.sputtered).toFixed(0)}%`, 'derived', `escape ${escapeEnergyEv(NA_AMU).toFixed(2)} eV`],
        ['Desorbed (1200 K) faster than escape', `${fmt(100 * maxwellFluxEscapeFraction(NA_AMU, SOURCES.psdTempK), 2)}%`, 'derived'],
    ]);

    // Stage
    if (stage) {
        stage.buildShells(map.Rss, map.offset, map.alpha, a.Rbs);
        stage.setFieldLines(map.lines);
        stage.setOverlay(overlayRGBA(settings.overlay ?? 'na'));
        const ss = subsolarPoint(Date.now());
        stage.setSubsolarLon((o.source === 'clock' ? ss.lonEastDeg : subsolarAtNu(o.nuDeg)) * DEG);
    }
    if (sim) {
        sim.setOrbit(o.rAU, o.vrKms);
        sim.setSources(M.sputterSources(map, a), a.rates.psd);
        sim.setIonEnergy(a.sputter.EHkeV * 1000);
    } else if (stage) {
        sim = createSodiumSim({ count: 1400, seed: 7, rAU: o.rAU, vrKms: o.vrKms,
            sputterCells: M.sputterSources(map, a), psdRate: a.rates.psd, ionEnergyEv: a.sputter.EHkeV * 1000 });
        sim.advance(3 * 3600, 30);
    }
    renderOverlayKey();
    drawCharts();
}
/** At a chosen true anomaly, the 3:2 lock: λ_ss = ν − 1.5·M (0° E at the reference perihelion). */
function subsolarAtNu(nuDeg) {
    // Exact for the lock: body turns 1.5 × the mean anomaly while the Sun moves by ν.
    const e = 0.20563175, nu = nuDeg * DEG;
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    const Mn = E - e * Math.sin(E);
    return ((nuDeg - 1.5 * Mn / DEG) % 360 + 360) % 360;
}

// ── Overlays ─────────────────────────────────────────────────────────────────
const OVERLAYS = {
    na: { label: 'Sodium sputtered', unit: 'Na cm⁻² s⁻¹' },
    ions: { label: 'Ions reaching the ground', unit: 'ions cm⁻² s⁻¹' },
    topology: { label: 'Open / closed field', unit: '' },
    temp: { label: 'Ground temperature', unit: 'K' },
    none: { label: 'Off', unit: '' },
};
const rampOrange = (t) => [Math.round(60 + 195 * t), Math.round(20 + 190 * t * t), Math.round(10 + 110 * t * t * t)];
const rampBlue = (t) => [Math.round(20 + 120 * t * t), Math.round(60 + 160 * t), Math.round(140 + 115 * t)];
const rampHeat = (t) => [Math.round(70 + 185 * Math.min(1, t * 1.4)), Math.round(15 + 215 * t * t), Math.round(20 + 130 * Math.pow(t, 4))];
function logNorm(v, peak) { if (!(v > 0) || !(peak > 0)) return -1; return Math.max(0, 1 + Math.log10(v / peak) / 3); }
function overlayRGBA(kind) {
    const out = new Uint8Array(72 * 90 * 4);
    const a = assembled, n = map.kind.length;
    const peak = kind === 'na' ? Math.max(...a.cells.naSputter) : Math.max(...map.flux);
    for (let c = 0; c < n; c++) {
        let rgb = [0, 0, 0], al = 0;
        if (kind === 'na' || kind === 'ions') {
            const v = kind === 'na' ? a.cells.naSputter[c] : map.flux[c];
            const t = logNorm(v, peak);
            if (t > 0) { rgb = kind === 'na' ? rampOrange(t) : rampBlue(t); al = 0.15 + 0.75 * t; }
        } else if (kind === 'topology') {
            const k = map.kind[c];
            if (k === 1) { rgb = [231, 102, 36]; al = 0.75; } else if (k === 2) { rgb = [0, 168, 136]; al = 0.6; }
            else if (k === 3) { rgb = [51, 140, 237]; al = 0.75; }
        } else if (kind === 'temp') {
            const t = (a.cells.tempK[c] - 100) / 620; rgb = rampHeat(Math.max(0, Math.min(1, t))); al = 0.62;
        }
        out.set([rgb[0], rgb[1], rgb[2], Math.round(al * 255)], c * 4);
    }
    return out;
}
function renderOverlayKey() {
    const kind = settings.overlay ?? 'na';
    const host = $('mc-key');
    if (kind === 'topology') {
        host.innerHTML = `<span><i style="background:#e76624"></i>Cusp — open to the dayside sheath</span><span><i style="background:#00a888"></i>Lobe — open down the tail</span><span><i style="background:#338ced"></i>Bare — outside the magnetopause</span><span><i style="background:#3a4155"></i>Closed (unshaded)</span>`;
        return;
    }
    if (kind === 'none') { host.innerHTML = ''; return; }
    const ramp = kind === 'na' ? rampOrange : kind === 'ions' ? rampBlue : rampHeat;
    const stops = [0, 0.25, 0.5, 0.75, 1].map(t => `rgb(${ramp(t).join(',')}) ${t * 100}%`).join(',');
    let lo, hi;
    if (kind === 'temp') { lo = '100 K'; hi = '720 K'; }
    else { const peak = kind === 'na' ? Math.max(...assembled.cells.naSputter) : map.peakFlux; lo = fmt(peak / 1000, 1); hi = fmt(peak, 2); }
    host.innerHTML = `<span class="mc-ramp"><b>${lo}</b><em style="background:linear-gradient(90deg,${stops})"></em><b>${hi}</b> ${OVERLAYS[kind].unit}${kind !== 'temp' ? ' · log, 3 decades' : ''}</span>`;
}

// ── Charts ───────────────────────────────────────────────────────────────────
function drawCharts() {
    const pts = [];
    for (let nu = 0; nu <= 360; nu += 4) {
        const s = stateAtTrueAnomaly(nu);
        const ac = radiationAccel(s.rAU, s.vrKms).accel;
        pts.push({ nu, rAU: s.rAU, vr: s.vrKms, accel: ac, pushPct: 100 * ac / SURFACE_G_MS2,
            Rss: standoffRM(windAt(s.rAU, settings.wind).pdynNPa) });
    }
    const nowAccel = assembled.radiation.accelMs2;
    drawOrbitChart($('mc-chart-orbit'), tip, { points: pts, nowNu: orbit.nuDeg, nowLabel: orbit.source === 'clock' ? 'today' : 'chosen',
        now: { pushPct: 100 * nowAccel / SURFACE_G_MS2, Rss: map.Rss } });

    const mk = (ion, mode) => { const a = []; for (let lg = -1.5; lg <= 2; lg += 0.04) { const E = 10 ** lg; a.push([E, yieldFor(ion, E, mode)]); } return a; };
    drawYieldChart($('mc-chart-yield'), tip, {
        series: [
            { ion: 'H', label: 'H⁺', theory: mk('H', 'theory'), reference: mk('H', 'reference'), now: { E: assembled.sputter.EHkeV, Y: yieldFor('H', assembled.sputter.EHkeV, settings.knobs.yieldMode) } },
            { ion: 'He', label: 'He²⁺', theory: mk('He', 'theory'), reference: mk('He', 'reference'), now: { E: assembled.sputter.EHekeV, Y: yieldFor('He', assembled.sputter.EHekeV, settings.knobs.yieldMode) } },
        ],
        reference: REFERENCE_YIELDS,
        yieldAt: (ion, E) => ({ theory: yieldFor(ion, E, 'theory'), reference: yieldFor(ion, E, 'reference') }),
    });

    const U = THOMPSON.UNaEv, kT = 1.380649e-23 * SOURCES.psdTempK / 1.602176634e-19;
    const sp = [], pd = []; let ms = 0, mp = 0;
    for (let lg = -2; lg <= 2; lg += 0.02) { const E = 10 ** lg; const a = E * thompsonPdf(E, U); const b = E * (E / kT) * Math.exp(-E / kT) / kT; sp.push([E, a]); pd.push([E, b]); ms = Math.max(ms, a); mp = Math.max(mp, b); }
    drawEnergyChart($('mc-chart-energy'), tip, {
        sputter: sp.map(([e, v]) => [e, v / ms]), psd: pd.map(([e, v]) => [e, v / mp]),
        escapeEv: escapeEnergyEv(NA_AMU),
        speedAt: (E) => Math.sqrt(2 * E * 1.602176634e-19 / (NA_AMU * 1.66053907e-27)) / 1e3,
        aboveSputter: (E) => 1 - thompsonCdf(E, U), abovePsd: (E) => (1 + E / kT) * Math.exp(-E / kT),
    });

    const lat = (h) => { const arr = []; const n = map.nLat; for (let i = 0; i < n; i++) { const la = -90 + 180 * (i + 0.5) / n; if ((h === 'N') === (la > 0)) arr.push([Math.abs(la), assembled.latProfile[h][i]]); } return arr.sort((a, b) => a[0] - b[0]); };
    drawLatitudeChart($('mc-chart-lat'), tip, { N: lat('N'), S: lat('S') });
}

// ── Controls ─────────────────────────────────────────────────────────────────
const sliders = [
    ['mc-n1', 'n1', (v) => `${v} cm⁻³`], ['mc-v', 'v', (v) => `${v} km/s`], ['mc-b1', 'B1', (v) => `${v} nT`],
    ['mc-bz1', 'bz1', (v) => `${v > 0 ? '+' : ''}${v} nT`], ['mc-alpha', 'alphaFraction', (v) => `${(v * 100).toFixed(1)}%`],
];
function syncWindInputs() {
    for (const [id, key, f] of sliders) { const el = $(id); el.value = settings.wind[key]; $(id + '-o').textContent = f(Number(settings.wind[key])); }
    document.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset === settings.wind.preset)));
}
let debounce = null;
const soon = () => { clearTimeout(debounce); debounce = setTimeout(recompute, 160); };
function wire() {
    document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
        liveSample = null; $('mc-live-note').textContent = '';
        Object.assign(settings.wind, PRESETS[b.dataset.preset], { preset: b.dataset.preset });
        syncWindInputs(); recompute();
    }));
    for (const [id, key, f] of sliders) {
        $(id).addEventListener('input', (ev) => {
            settings.wind[key] = Number(ev.target.value); settings.wind.preset = 'custom'; liveSample = null;
            $(id + '-o').textContent = f(Number(ev.target.value));
            document.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', 'false'));
            soon();
        });
    }
    $('mc-live').addEventListener('click', loadLive);
    document.querySelectorAll('[data-orbit]').forEach(b => b.addEventListener('click', () => {
        settings.orbit.mode = b.dataset.orbit;
        document.querySelectorAll('[data-orbit]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        $('mc-nu').disabled = settings.orbit.mode === 'now';
        recompute();
    }));
    $('mc-nu').addEventListener('input', (ev) => {
        settings.orbit.nuDeg = Number(ev.target.value); $('mc-nu-o').textContent = `${ev.target.value}°`;
        if (settings.orbit.mode !== 'nu') { settings.orbit.mode = 'nu'; document.querySelectorAll('[data-orbit]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.orbit === 'nu'))); }
        soon();
    });
    $('mc-eta').addEventListener('input', (ev) => { settings.knobs.etaCusp = Number(ev.target.value); $('mc-eta-o').textContent = ev.target.value; soon(); });
    $('mc-kpen').addEventListener('input', (ev) => { settings.knobs.kPen = Number(ev.target.value); $('mc-kpen-o').textContent = ev.target.value; soon(); });
    document.querySelectorAll('[data-yield]').forEach(b => b.addEventListener('click', () => {
        settings.knobs.yieldMode = b.dataset.yield;
        document.querySelectorAll('[data-yield]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        recompute();
    }));
    document.querySelectorAll('[data-sector]').forEach(b => b.addEventListener('click', () => {
        settings.knobs.sector = Number(b.dataset.sector);
        document.querySelectorAll('[data-sector]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        recompute();
    }));
    document.querySelectorAll('[data-overlay]').forEach(b => b.addEventListener('click', () => {
        settings.overlay = b.dataset.overlay;
        document.querySelectorAll('[data-overlay]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        if (stage) stage.setOverlay(overlayRGBA(settings.overlay));
        renderOverlayKey();
    }));
    document.querySelectorAll('[data-layer]').forEach(el => el.addEventListener('change', () => stage && stage.setLayer(el.dataset.layer, el.checked)));
    document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => stage && stage.flyTo(b.dataset.view)));
    $('mc-speed').addEventListener('input', (ev) => { $('mc-speed-o').textContent = `${ev.target.value} min/s`; });
    window.addEventListener('resize', () => { if (assembled) drawCharts(); });
}

// ── Live L1 ──────────────────────────────────────────────────────────────────
async function loadLive() {
    const note = $('mc-live-note');
    note.textContent = 'Fetching the last two hours from NOAA SWPC…';
    try {
        const get = async (u) => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
        const [pl, mg] = await Promise.all([
            get('https://services.swpc.noaa.gov/products/solar-wind/plasma-2-hour.json'),
            get('https://services.swpc.noaa.gov/products/solar-wind/mag-2-hour.json'),
        ]);
        const last = (rows, cols) => {
            const h = rows[0]; const idx = cols.map(c => h.indexOf(c));
            for (let i = rows.length - 1; i > 0; i--) { const v = idx.map(k => Number(rows[i][k])); if (rows[i][idx[0]] != null && v.every(Number.isFinite)) return { t: rows[i][0], v }; }
            return null;
        };
        const p = last(pl, ['density', 'speed', 'temperature']), m = last(mg, ['bt', 'bz_gsm']);
        if (!p || !m) throw new Error('no complete sample in the last two hours');
        const sep = earthSeparationDeg(Date.now());
        const scaled = fromL1({ density: p.v[0], speed: p.v[1], tempK: p.v[2], bt: m.v[0], bz: m.v[1] }, 1, sep.earthAU);
        liveSample = { time: p.t, sep: sep.deg };
        Object.assign(settings.wind, scaled.oneAU, { preset: 'live' });
        settings.wind.n1 = Math.round(settings.wind.n1 * 10) / 10;
        syncWindInputs();
        note.innerHTML = `<b>L1, ${p.t.slice(11, 16)} UT:</b> ${p.v[0].toFixed(1)} cm⁻³, ${p.v[1].toFixed(0)} km/s, |B| ${m.v[0].toFixed(1)} nT, B<sub>z</sub> ${m.v[1].toFixed(1)} nT (GSM, used as the out-of-plane component — rough). ${liveCaveat(sep.deg)}`;
        recompute();
    } catch (err) {
        note.textContent = `The L1 feed did not answer (${err.message}); the wind is unchanged.`;
    }
}

// ── Ledger of unchecked numbers ──────────────────────────────────────────────
function renderLedger() {
    const rows = [
        ['Mercury rotation (pole, prime meridian, rate)', IAU_ROTATION.source, 'checked by consequence: the Sun stands over 0°/180° E at every perihelion'],
        ['Ground thermal constants', THERMAL.source, ''],
        ['Solar-wind temperature fall-off', SCALING.source, ''],
        ['Dipole moment and offset', DIPOLE.source, ''],
        ['Magnetopause shape, mean standoff', MAGNETOPAUSE.source, ''],
        ['Bow-shock conic', BOW_SHOCK.source, ''],
        ['Cusp entry efficiency, IMF penetration', PRECIP.source, 'model parameters — sliders'],
        ['Sputtering yield formula', YIELD_MODEL.source, 'structure gated (threshold, stopping maximum)'],
        ['Reference yields', REFERENCE_META.source, ''],
        ['Surface composition', COMPOSITION_META.source, `Na = ${(100 * TARGET.x.Na).toFixed(1)}% of atoms`],
        ['Na binding energy', THOMPSON.source, ''],
        ['Other sodium sources', SOURCES.source, ''],
        ['Solar D-line profile and continuum', D_LINE_PROFILE.source, 'gated: the Swings maxima fall between perihelion and aphelion'],
    ];
    $('mc-ledger').innerHTML = rows.map(([a, b, c]) => `<tr><td>${a}</td><td>${b}</td><td>${c}</td></tr>`).join('');
}

// ── Boot ─────────────────────────────────────────────────────────────────────
async function boot() {
    syncWindInputs(); wire(); renderLedger();
    const next = perihelia(Date.now(), 1).find(t => t > Date.now());
    if (next) $('mc-next-peri').textContent = new Date(next).toISOString().slice(0, 10);
    try {
        const { createStage } = await import('./stage.js');
        stage = createStage($('mc-stage'));
        window.__mercuryStage = stage;
    } catch (err) {
        $('mc-stage').innerHTML = `<p class="mc-nogl">The 3D view could not start (${err.message}). Every number below still comes from the model.</p>`;
    }
    await recompute();
    if (!stage) return;
    let last = performance.now(), visible = true;
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe($('mc-stage'));
    const frame = (now) => {
        requestAnimationFrame(frame);
        const dt = Math.min(0.1, (now - last) / 1000); last = now;
        if (!visible) return;
        if (sim && stage.layers.na) {
            const minPerSec = Number($('mc-speed').value);
            sim.advance(minPerSec * 60 * dt, 30);
            stage.setSodium(sim.viewPositions(), sim.src, sim.count);
            updateSimReadout();
        }
        stage.stepDisplay(dt);
        stage.render(dt);
    };
    requestAnimationFrame(frame);
}
let lastSim = 0;
function updateSimReadout() {
    const t = performance.now(); if (t - lastSim < 500) return; lastSim = t;
    const s = sim.stats(), w = sim.weights();
    const pct = (x) => `${(100 * x).toFixed(0)}%`;
    $('mc-sim').innerHTML = `<tr><td><i style="background:#ff9a3c"></i>Sputtered</td><td class="num">${pct(s.sputtered.escapeShare)}</td><td class="num">${pct(s.sputtered.ionShare)}</td><td class="num">${pct(s.sputtered.stuckShare)}</td><td class="num">${w.sputter ? fmt(w.sputter, 2) : '…'}</td></tr>
      <tr><td><i style="background:#d9b85a"></i>Desorbed</td><td class="num">${pct(s.desorbed.escapeShare)}</td><td class="num">${pct(s.desorbed.ionShare)}</td><td class="num">${pct(s.desorbed.stuckShare)}</td><td class="num">${w.psd ? fmt(w.psd, 2) : '…'}</td></tr>`;
    $('mc-sim-time').textContent = `${(s.simTime / 3600).toFixed(1)} simulated hours`;
}
boot();

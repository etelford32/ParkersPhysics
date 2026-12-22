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
import { radiationAccel, createSodiumSim, D_LINE_PROFILE, NA_AMU, residualIntensity, D_LINES } from './sodium.js';
import { drawOrbitChart, drawYieldChart, drawEnergyChart, drawLatitudeChart, drawDayChart, drawTerminatorChart,
    drawDepthChart, drawSpectrumChart, drawLineProfileChart, drawPathsChart, drawSiteSunChart, drawSiteTempChart, fmt, SERIES } from './charts.js';
import * as TH from './thermal.js';
import * as O from './orbit.js';
import * as FX from './fx.js';
import * as SURF from './surface.js';
import * as SH from './shadow.js';
import * as TL from './tiles.js';
import * as ST from './slope-thermal.js';
import { mountPolar } from './polar-view.js';
import { mountCraft } from './orbit-view.js';
import { mountLanding } from './landing-view.js';
import { landingRun } from './landing.js';
import * as SC from './spacecraft.js';
import { toHalf } from '../earth-terrain-detail.js';
import { ION_HEATING, speedKms } from './plasma.js';
import { flyNeutral, makeIonFields, pushIon, cuspIon } from './trajectories.js';
import { buildModel, imfMSO, traceFromSurface, bowShockGeometry } from './magnetosphere.js';
import { mulberry32 } from '../moon-exosphere-hops.js';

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
const INLINE_LANDING = {};
const INLINE = {
    map: (req) => ({ map: M.computeMap(req) }),
    thermal: (req) => { const field = TH.computeThermalField(req || {}); return { field, depth: { hot: TH.depthProfiles(0, 0), warm: TH.depthProfiles(0, 90) } }; },
    terminator: (req) => ({ term: TH.terminatorCrossings(req.M) }),
    dem: () => ({ ok: true }),
    shadow: (req) => {
        const t0 = performance.now(), r = SH.shadowHorizonGrid(surfaceDem, req.lonSSDeg);
        return { half: SH.horizonHalfFloats(r.H, toHalf), lonSSDeg: req.lonSSDeg, stats: r.stats, ms: performance.now() - t0 };
    },
    landing: (req) => landingRun(INLINE_LANDING, surfaceDem, req),
    sitethermal: (req) => { const t0 = performance.now(), r = ST.siteThermal(req.lat, req.lon, req.opts); return { r, ms: performance.now() - t0 }; },
    winshadow: (req) => {
        const t0 = performance.now(), r = SH.windowHorizonGrid(req.win, surfaceDem, req.lonSSDeg, { stride: req.stride });
        return { half: SH.horizonHalfFloats(r.H, toHalf), nx: r.nx, ny: r.ny, lonSSDeg: req.lonSSDeg, stats: r.stats, ms: performance.now() - t0 };
    },
};
function requestWorker(kind, req) {
    const id = ++reqId;
    if (!worker) return new Promise(res => setTimeout(() => res(INLINE[kind](req)), 0));
    return new Promise((res, rej) => {
        const on = (ev) => {
            if (ev.data.id !== id) return;
            worker.removeEventListener('message', on);
            ev.data.error ? rej(new Error(ev.data.error)) : res(ev.data);
        };
        worker.addEventListener('message', on);
        worker.postMessage({ id, kind, req });
    });
}
const requestMap = (req) => requestWorker('map', req).then(r => r.map);

// ── Recompute ────────────────────────────────────────────────────────────────
let pending = false, busy = false, mapReq = null, recomputes = 0;
// Test hooks (inert unless a test sets onTraceStart): whether a recompute is queued or running, and the request the drawn map was traced for.
window.__mercuryHooks = { busy: () => busy, settled: () => !busy && !pending && debounce == null, req: () => mapReq, recomputes: () => recomputes,
    shadows: () => ({ ...shadowInfo, busy: shadowBusy, pending: shadowPending, lonSSNow }), site: () => siteDay, siteThermal: () => ({ ...siteTherm, r: siteTherm.r }),
    closeup: () => closeupInfo(), landing: () => landingView && landingView.state(), polar: () => polarView && { ...polarView.state(), meta: polarView.meta(), cellAt: polarView.cellAt } };
let polarView = null, landingView = null;
async function recompute() {
    if (busy) { pending = true; return; }
    busy = true;
    orbit = M.orbitFor(settings, Date.now());
    status(`Tracing ${90 * 72} field lines${mode === 'inline' ? ' (on the page — no worker)' : ''}…`);
    const t0 = performance.now();
    let m;
    const req = M.mapRequest(settings, orbit);
    if (window.__mercuryHooks.onTraceStart) window.__mercuryHooks.onTraceStart();
    try { m = await requestMap(req); }
    catch (err) {
        if (worker) { worker = null; mode = 'inline'; m = M.computeMap(req); }
        else { status('The model failed: ' + err.message); busy = false; return; }
    }
    map = m; mapReq = req; recomputes++;
    assembled = M.assemble(settings, orbit, map, { thermal: thermalForOrbit() });
    status(`Model up to date · ${Math.round(performance.now() - t0)} ms · ${mode === 'worker' ? 'traced in a worker' : 'traced on the page'}`);
    render();
    busy = false;
    schedulePaths();
    requestTerminator();
    if (pending) { pending = false; recompute(); }
}

// ── The heat-flow field (thermal.js) ─────────────────────────────────────────
let thermalField = null, thermalDepth = null, thermalStatus = 'computing', msoThermal = null, msoThermalM = null;
let termData = null, termM = null, termBusy = false, dayPlace = 'hot';
function thermalForOrbit() {
    if (!thermalField || !orbit) return null;
    if (msoThermalM !== orbit.M || !msoThermal) {
        msoThermal = TH.msoTemperatures(thermalField, orbit.M, 90, 72);
        msoThermalM = orbit.M;
    }
    return msoThermal;
}
/**
 * The ground temperature the spacecraft section puts under an orbit (plan M6): the heat-flow
 * field at the orbit's own date, or — until the worker has it — no heat storage, said so.
 */
let craftView = null, craftTrack = null;
/** The orbit on the 3D stage, over the ground it flies over at the stage's drawn instant. */
function pushCraft() {
    if (!stage || !stage.setCraft || lonSSNow == null) return;
    if (!craftTrack) { stage.setCraft(null); return; }
    const L = lonSSNow;
    stage.setCraft({ pts: craftTrack.pts.map(b => SC.toStageMso(b, L)), lit: craftTrack.lit, past: craftTrack.past,
                     marker: craftTrack.marker ? SC.toStageMso(craftTrack.marker, L) : null });
}
function craftTempAt(ms) {
    const st = O.mercuryState(ms);
    if (thermalField) {
        const ph = TH.phaseFromMeanAnomaly(st.M);
        return { at: (lat, lon) => TH.fieldTemperature(thermalField, lat, lon, ph), label: 'ground: heat flow in a regolith column, modelled' };
    }
    const ss = O.subsolarPoint(ms), D = Math.PI / 180;
    const s = [Math.cos(ss.latDeg * D) * Math.cos(ss.lonEastDeg * D), Math.cos(ss.latDeg * D) * Math.sin(ss.lonEastDeg * D), Math.sin(ss.latDeg * D)];
    return { at: (lat, lon) => O.surfaceTemperatureK(Math.cos(lat * D) * Math.cos(lon * D) * s[0] + Math.cos(lat * D) * Math.sin(lon * D) * s[1] + Math.sin(lat * D) * s[2], st.rAU),
             label: 'ground: no heat storage (the heat-flow field is still computing)' };
}
async function loadThermal() {
    const t0 = performance.now();
    try {
        const r = await requestWorker('thermal', {});
        thermalField = r.field; thermalDepth = r.depth;
        thermalStatus = `computed in ${Math.round(performance.now() - t0)} ms (${r.field.lats.length * r.field.lons.length} columns, worst energy imbalance ${(100 * r.field.worstImbalance).toExponential(1)}%)`;
    } catch (err) { thermalStatus = 'failed: ' + err.message; }
    window.__mercury && (window.__mercury.thermalField = thermalField);
    if (craftView) craftView.refresh();
    if (landingView) landingView.setField(thermalField);
    if (map) { assembled = M.assemble(settings, orbit, map, { thermal: thermalForOrbit() }); render(); requestTerminator(); }
}
async function requestTerminator() {
    if (!orbit || termBusy) return;
    if (termM === orbit.M && termData) { drawThermalCharts(); return; }
    termBusy = true;
    const M0 = orbit.M;
    try { const r = await requestWorker('terminator', { M: M0 }); termData = r.term; termM = M0; }
    catch { termData = null; }
    termBusy = false;
    if (orbit.M !== M0) { requestTerminator(); return; }
    renderThermal(); drawThermalCharts();
}
/** Nearest-cell lookup of the field for the Monte Carlo's re-emission temperature. */
function groundTempAt(u) {
    const a = assembled; if (!a) return 100;
    const lat = Math.asin(Math.max(-1, Math.min(1, u[2]))) / DEG, lon = Math.atan2(u[1], u[0]) / DEG;
    const i = Math.min(89, Math.max(0, Math.floor((lat + 90) / 2))), j = Math.min(71, Math.max(0, Math.floor((lon + 180) / 5)));
    return a.cells.tempK[i * 72 + j];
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
    window.__mercury = { settings, orbit, map, assembled, mode, sim: () => sim, thermalField, paths: () => pathsData, term: () => termData, pickup: () => pickup };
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
        lonSSNow = o.source === 'clock' ? ss.lonEastDeg : subsolarAtNu(o.nuDeg);
        stage.setSubsolarLon(lonSSNow * DEG);
        pushCraft();
        scheduleShadows(); scheduleWinShadow();
        if (siteDay) renderSite();
        // Lighting and particle dynamics: every number the animation uses comes from here.
        stage.setSunlight(o.rAU);
        stage.setRadiation(a.radiation.accelMs2);
        if (a.plasma.cusp) stage.setIonTemperature(a.plasma.cusp.kTpKeV);
        if (a.plasma.jump && a.plasma.jump.shock) stage.setWindGeometry({ compression: a.plasma.jump.r });
        // The 10 µm camera: the model ground temperature through Planck's law (fx.irTexture).
        stage.setThermalIR(FX.irTexture(a.cells.tempK));
        // Live pick-up ions fly in the section-7 fields (the same makeIonFields).
        const imfNow = imfMSO(w, settings.knobs.sector);
        // The bow shock is coloured by θ_Bn against this field (fx.js THETA_BN_GLSL).
        stage.setIMF(imfNow);
        foreshock = FX.foreshockShare(bowShockGeometry(a.Rbs), imfNow);
        const ionFields = makeIonFields(buildModel({ pdynNPa: w.pdynNPa, imf: imfNow, kPen: settings.knobs.kPen }), imfNow, w.v);
        if (pickup) pickup.setFields(ionFields); else pickup = FX.createPickupIons({ fields: ionFields });
    }
    if (sim) {
        sim.setOrbit(o.rAU, o.vrKms);
        sim.setSources(M.sputterSources(map, a), a.rates.psd);
        sim.setIonEnergy(a.sputter.EHkeV * 1000);
    } else if (stage) {
        sim = createSodiumSim({ count: 1400, seed: 7, rAU: o.rAU, vrKms: o.vrKms,
            sputterCells: M.sputterSources(map, a), psdRate: a.rates.psd, ionEnergyEv: a.sputter.EHkeV * 1000 });
        sim.advance(3 * 3600, 30);
        // Every photoionisation the Monte Carlo counts is offered to the live Na⁺ layer.
        sim.setIonizeListener((p, v) => { if (pickup) pickup.offer(p, v); });
    }
    if (sim) sim.setGroundTemperature(a.tempSource === 'heat-flow' ? groundTempAt : null);
    renderOverlayKey();
    renderThermal();
    renderPlasma();
    drawCharts();
}

// ── Section 5: temperature at the terminator ────────────────────────────────
function renderThermal() {
    const a = assembled, o = orbit; if (!a) return;
    const flow = a.tempSource === 'heat-flow';
    const eqLat = 45;   // row index of the equator band: cells i = 44, 45 straddle 0°
    const at = (hDeg) => {
        const j = Math.min(71, Math.max(0, Math.floor((hDeg + 180) / 5)));
        return 0.5 * (a.cells.tempK[(eqLat - 1) * 72 + j] + a.cells.tempK[eqLat * 72 + j]);
    };
    const atEq = (hDeg) => {
        const j = Math.min(71, Math.max(0, Math.floor((hDeg + 180) / 5)));
        return 0.5 * (a.cells.tempEqK[(eqLat - 1) * 72 + j] + a.cells.tempEqK[eqLat * 72 + j]);
    };
    let tMax = 0, tMin = 1e9; for (const v of a.cells.tempK) { tMax = Math.max(tMax, v); tMin = Math.min(tMin, v); }
    const speed = TH.terminatorSpeedKmh(o.nuDeg), retro = TH.retrogradeBoundaryDeg();
    const sun = TH.sunAtMeanAnomaly(o.M);
    const kind = 'modelled';
    const rows = [
        ['Ground temperature model', flow ? 'heat flow in a regolith column' : (thermalField ? 'no heat storage (instantaneous)' : 'no heat storage — heat-flow field ' + thermalStatus), 'assumed', flow ? thermalStatus : ''],
        ['Hottest ground now', `${Math.round(tMax)} K`, kind],
        ['Coldest ground now', `${Math.round(tMin)} K`, kind, flow ? 'the end of an 88-day night' : 'a fixed night floor'],
        ['Equator just past dusk (5° of local time)', `${Math.round(at(92.5))} K · no storage ${Math.round(atEq(92.5))} K`, kind],
        ['Equator just before dawn (5° of local time)', `${Math.round(at(-92.5))} K · no storage ${Math.round(atEq(-92.5))} K`, kind],
        ['Terminator speed over the equator', Math.abs(speed) < 0.05 ? 'standing still' : `${Math.abs(speed).toFixed(2)} km/h ${speed < 0 ? '— BACKWARDS (the Sun is reversing)' : 'westward'}`, 'derived',
            `the Sun reverses within ν ±${retro.toFixed(1)}° of perihelion`],
        ['Width of the terminator band', `${(2 * sun.angRadius * 2439.4).toFixed(0)} km`, 'derived', `the Sun is ${(2 * sun.angRadius / DEG).toFixed(2)}° across from here`],
    ];
    if (termData) {
        rows.push(['Fastest warming at dawn', `${termData.dawn.maxRateKPerHour.toFixed(1)} K per hour`, 'modelled', 'equatorial lander, ±6 Earth days']);
        rows.push(['Fastest cooling at dusk', `${termData.dusk.maxRateKPerHour.toFixed(1)} K per hour`, 'modelled']);
    }
    $('mc-kv-therm').innerHTML = kv(rows);
    document.querySelectorAll('[data-thermal]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.thermal === (settings.thermalMode ?? 'flow'))));
}
const PLACES = { hot: { lon: 0, label: 'Hot pole, 0° E' }, warm: { lon: 90, label: 'Warm pole, 90° E' } };
function drawThermalCharts() {
    if (!thermalField) return;
    const P = PLACES[dayPlace];
    const D = TH.SOLAR_DAY_DAYS;
    // noon phase for this longitude: where λ☉ = λ (first solar-day sample nearest h = 0)
    const probe = TH.dayAtPlace(thermalField, 0, P.lon, { samples: 720 });
    let kN = 0; probe.forEach((p, k) => { if (Math.abs(p.h) < Math.abs(probe[kN].h)) kN = k; });
    const midPhase = (probe[kN].phase + 0.5) % 1;
    const shift = (ph) => (((ph - midPhase) % 1) + 1) % 1 * D;
    const ser = [0, 45, 70].map(lat => {
        const pts = TH.dayAtPlace(thermalField, lat, P.lon, { samples: 720 }).map(p => ({ d: shift(p.phase), T: p.T, Teq: p.Teq, rAU: p.rAU }));
        pts.sort((x, y) => x.d - y.d);
        return { label: `latitude ${lat}°`, pts };
    });
    const ev = TH.sunrisesAt(P.lon, { steps: 8000 }).map(e => ({ ...e, d: shift(e.days / D) })).filter(e => e.d > 0.3 && e.d < D - 0.3);
    const nights = []; let start = 0;
    const evs = [...ev].sort((x, y) => x.d - y.d);
    evs.forEach(e => { if (e.kind === 'rise') { nights.push([start, e.d]); start = null; } else start = e.d; });
    if (start != null) nights.push([start, D]);
    drawDayChart($('mc-chart-day'), tip, { dayDays: D, series: ser, eq: ser[0].pts, events: evs, nights });
    const nRise = evs.filter(e => e.kind === 'rise').length;
    $('mc-day-note').textContent = nRise > 1
        ? `At ${P.label} the Sun rises ${nRise} times in one solar day: it comes up, sets again near perihelion as it backs up, and rises for good a few days later.`
        : `At ${P.label} the Sun rises once and sets once a solar day; noon falls at ${P.lon === 0 ? 'perihelion, when Mercury is closest to the Sun' : 'aphelion, when Mercury is farthest out'}.`;
    document.querySelectorAll('[data-place]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.place === dayPlace)));
    if (termData) drawTerminatorChart($('mc-chart-term'), tip, termData);
    if (thermalDepth) drawDepthChart($('mc-chart-depth'), tip, { profile: thermalDepth[dayPlace] });
}

// ── Section 6: plasma and radiation ─────────────────────────────────────────
function renderPlasma() {
    const a = assembled, w = a.wind, P = a.plasma;
    const K = (t) => t >= 1e6 ? `${(t / 1e6).toFixed(2)} MK` : `${(t / 1e3).toFixed(0)} kK`;
    const rows = [];
    rows.push(['Solar wind', fmt(w.n, 3), w.v.toFixed(0), K(P.upT.Ti), K(P.upT.Te), w.B.toFixed(1), (P.up.p / (P.up.B * P.up.B / (2 * 4e-7 * Math.PI))).toFixed(2), 'derived']);
    if (P.sheath) {
        rows.push(['Behind the bow shock (nose)', fmt(P.sheath.nCm3, 3), P.sheath.vKms.toFixed(0), K(P.sheath.Ti), K(P.sheath.Te), P.sheath.BnT.toFixed(1), P.sheath.beta.toFixed(2), 'modelled']);
        rows.push(['Slowed to rest at the magnetopause', fmt(P.stag.nCm3, 3), '0', K(P.stag.Ti), K(P.stag.Te), '—', '—', 'modelled']);
        rows.push(['Ions entering the cusp (mean)', '—', '—', `${(P.cusp.meanEnergyKeV.H * 1000).toFixed(0)} eV H⁺ · ${(P.cusp.meanEnergyKeV.He).toFixed(2)} keV He²⁺`, '', '', '', 'modelled']);
    }
    $('mc-plasma').innerHTML = rows.map(r => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td><td class="num">${r[2]}</td><td class="num" colspan="${r[4] === '' ? 3 : 1}">${r[3]}</td>${r[4] === '' ? '' : `<td class="num">${r[4]}</td><td class="num">${r[5]}</td>`}<td class="num">${r[6]}</td><td>${badge(r[7])}</td></tr>`).join('');
    const lc = a.lossCone;
    const lcTxt = (x) => x ? `${x.alphaDeg.toFixed(1)}° · ${(100 * x.fluxFraction).toFixed(0)}% of the downgoing flux reaches the ground` : 'no open line';
    const sb = a.sputterBeam, ss = a.sputterSheath;
    const D2 = a.radiation.parts[0], D1 = a.radiation.parts[1];
    const kvRows = [
        ['Field angle to the shock normal at the nose', P.jump.shock ? `${P.thetaBn.toFixed(0)}° — ${P.jump.regime}` : '—', 'derived', 'the Parker spiral is only ~20° from radial here'],
        ['Shock compression', P.jump.shock ? `${P.jump.r.toFixed(2)}× (field ×${P.jump.Bratio.toFixed(2)})` : P.jump.reason, 'derived', 'exact oblique MHD jump'],
        ['Ion heating split', `T_i/T_e = ${ION_HEATING.TiOverTe} behind the shock · alphas ×${ION_HEATING.alphaTempRatio}`, 'assumed'],
        ['Cusp ions sputter with', a.ionEnergy === 'sheath' ? 'the heated-sheath spectrum' : 'the cold solar-wind beam', 'assumed', 'Model choices: “Cusp ions”'],
        ['Yield H⁺: spectrum vs beam', ss ? `${fmt(ss.YH, 3)} vs ${fmt(sb.YH, 3)} atoms/ion` : '—', 'modelled'],
        ['Yield He²⁺: spectrum vs beam', ss ? `${fmt(ss.YHe, 3)} vs ${fmt(sb.YHe, 3)} atoms/ion` : '—', 'modelled'],
        ['Loss cone, busiest northern cusp line', lcTxt(lc.N), 'modelled', lc.N ? `mirror ratio ${lc.N.mirrorRatio.toFixed(1)} along the traced line` : ''],
        ['Loss cone, busiest southern cusp line', lcTxt(lc.S), 'modelled', `compare η = ${settings.knobs.etaCusp}`],
        ['Sodium sees the D2 line at', `${D2.dLambdaA >= 0 ? '+' : ''}${D2.dLambdaA.toFixed(3)} Å — ${(100 * D2.R).toFixed(0)}% of the continuum`, 'derived', `D1 ${(100 * D1.R).toFixed(0)}%`],
        ['Photons scattered per atom', `${fmt(D2.g + D1.g, 3)} per second`, 'derived', 'g-factor, D1 + D2'],
    ];
    $('mc-kv-plasma').innerHTML = kv(kvRows);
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
            const t = (a.cells.tempK[c] - 80) / 640; rgb = rampHeat(Math.max(0, Math.min(1, t))); al = 0.66;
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
    if (kind === 'temp') { lo = '80 K'; hi = '720 K'; }
    else { const peak = kind === 'na' ? Math.max(...assembled.cells.naSputter) : map.peakFlux; lo = fmt(peak / 1000, 1); hi = fmt(peak, 2); }
    host.innerHTML = `<span class="mc-ramp"><b>${lo}</b><em style="background:linear-gradient(90deg,${stops})"></em><b>${hi}</b> ${OVERLAYS[kind].unit}${kind !== 'temp' ? ' · log, 3 decades' : ` · ${assembled.tempSource === 'heat-flow' ? 'heat-flow model' : 'no heat storage (instantaneous)'}`}</span>`;
}

// ── Charts ───────────────────────────────────────────────────────────────────
function drawCharts() {
    const pts = [];
    for (let nu = 0; nu <= 360; nu += 4) {
        const s = stateAtTrueAnomaly(nu);
        const ac = radiationAccel(s.rAU, s.vrKms).accel;
        pts.push({ nu, rAU: s.rAU, vr: s.vrKms, accel: ac, pushPct: 100 * ac / SURFACE_G_MS2,
            Rss: standoffRM(windAt(s.rAU, settings.wind).pdynNPa), termKmh: TH.terminatorSpeedKmh(nu) });
    }
    const nowAccel = assembled.radiation.accelMs2;
    drawOrbitChart($('mc-chart-orbit'), tip, { points: pts, nowNu: orbit.nuDeg, nowLabel: orbit.source === 'clock' ? 'today' : 'chosen',
        retroDeg: TH.retrogradeBoundaryDeg(),
        now: { pushPct: 100 * nowAccel / SURFACE_G_MS2, Rss: map.Rss, termKmh: TH.terminatorSpeedKmh(orbit.nuDeg) } });
    drawThermalCharts();
    drawPlasmaCharts();
    if (pathsData) drawPathsChart($('mc-chart-paths'), tip, pathsData.chart);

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
function drawPlasmaCharts() {
    const a = assembled; if (!a.plasma.cusp) return;
    const series = [['H', 'H⁺', a.plasma.cusp.kTpKeV, a.sputterBeam.EHkeV], ['He', 'He²⁺', a.plasma.cusp.kTaKeV, a.sputterBeam.EHekeV]].map(([ion, label, kT, beam]) => {
        const flux = [], wt = []; let mf = 0, mw = 0;
        for (let lg = -2; lg <= Math.log10(50); lg += 0.02) {
            const E = 10 ** lg, j = (E / kT) * Math.exp(-E / kT) * E;   // per log E
            const y = yieldFor(ion, E, settings.knobs.yieldMode);
            flux.push([E, j]); wt.push([E, j * y]); mf = Math.max(mf, j); mw = Math.max(mw, j * y);
        }
        return { ion, label, beamKeV: beam, flux: flux.map(([e, v]) => [e, v / mf]), weighted: wt.map(([e, v]) => [e, mw > 0 ? v / mw : 0]),
            yieldAt: (E) => yieldFor(ion, E, settings.knobs.yieldMode) };
    });
    drawSpectrumChart($('mc-chart-spectrum'), tip, { series });
    const prof = []; for (let d = -1.2; d <= 1.2001; d += 0.01) prof.push([d, residualIntensity(d)]);
    const aPerKms = D_LINES[0].lambdaNm * 10 / 299792.458;
    drawLineProfileChart($('mc-chart-dline'), tip, { profile: prof, sweepA: 10.0 * aPerKms * 1.0, aPerKms,
        now: { dA: a.radiation.parts[0].dLambdaA, R: a.radiation.parts[0].R }, Rat: residualIntensity });
}

// ── Section 7: particle paths ───────────────────────────────────────────────
let pathsData = null, pathsTimer = null;
function schedulePaths() { clearTimeout(pathsTimer); pathsTimer = setTimeout(computePaths, 30); }
function computePaths() {
    if (!assembled) return;
    const a = assembled, w = a.wind, o = orbit;
    const t0 = performance.now();
    const model = buildModel({ pdynNPa: w.pdynNPa, imf: imfMSO(w, settings.knobs.sector), kPen: settings.knobs.kPen });
    const imf = imfMSO(w, settings.knobs.sector);
    const fields = makeIonFields(model, imf, w.v);
    const xz = (pts) => pts.map(p => [p[0], p[2]]);
    const stagePaths = [];
    // (a) sodium atoms from the northern cusp foot, three energies × three directions
    const lat0 = (map.cusp.N ? map.cusp.N.mean : 65) * DEG;
    const u = [Math.cos(lat0), 0, Math.sin(lat0)];
    const east = [0, 1, 0], north = [-Math.sin(lat0), 0, Math.cos(lat0)];
    const dirAt = (tilt) => { const t = tilt * DEG; return [0, 1, 2].map(k => Math.cos(t) * u[k] - Math.sin(t) * north[k]); };
    const naPaths = [], naRows = [];
    for (const E of [1, 2.5, 6]) for (const tilt of [-35, 0, 35]) {
        const sp = speedKms(NA_AMU, E);
        const on = flyNeutral({ u, dir: dirAt(tilt), speedKms: sp, aRadMs2: a.radiation.accelMs2, maxS: 6 * 3600, every: 4, escapeRM: 20 });
        naPaths.push({ pts: xz(on.pts), color: E === 1 ? '#ffd9a0' : E === 2.5 ? '#ffb05a' : '#e76624', width: 1.5 });
        stagePaths.push({ kind: 'na', pts: on.pts, ts: on.ts });
        if (tilt === 0) {
            const off = flyNeutral({ u, dir: dirAt(tilt), speedKms: sp, aRadMs2: 0, maxS: 6 * 3600, every: 4, escapeRM: 20 });
            naPaths.push({ pts: xz(off.pts), color: 'rgba(207,214,234,0.55)', dash: [4, 4], width: 1.1 });
            naRows.push({ E, on, off });
        }
    }
    // (b) Na⁺ born at rest in the exosphere: a fan in the noon–midnight plane
    const ionPaths = [];
    for (const [r, latDeg] of [[1.25, 20], [1.6, 40], [1.9, 60], [2.2, 0], [1.4, -30], [2.6, 25], [3.0, -10], [1.15, 70]]) {
        const la = latDeg * DEG;
        const res = pushIon({ start: [r * Math.cos(la), 0, r * Math.sin(la)], v0: [0, 0, 0], fields, maxS: 300, every: 3 });
        ionPaths.push({ pts: xz(res.pts), color: '#c99bff', width: 1.3 });
        stagePaths.push({ kind: 'naIon', pts: res.pts, ts: res.ts });
    }
    // Statistics: Na⁺ born where the Monte Carlo's sunlit atoms are now (seeded draw)
    const stats = { sputtered: { n: 0, impact: 0, escaped: 0, held: 0, eSum: 0 }, desorbed: { n: 0, impact: 0, escaped: 0, held: 0, eSum: 0 } };
    if (sim) {
        const rand = mulberry32(11), pos = sim.pos, R = 2439.4, cand = [[], []];
        for (let i = 0; i < sim.n; i++) {
            if (!sim.alive[i]) continue;
            const x = pos[i * 3] / R, y = pos[i * 3 + 1] / R, z = pos[i * 3 + 2] / R, r = Math.hypot(x, y, z);
            if (r < 1.02 || r > 6 || (x < 0 && y * y + z * z < 1)) continue;
            cand[sim.src[i]].push([x, y, z]);
        }
        cand.forEach((list, k) => {
            const key = k === 0 ? 'sputtered' : 'desorbed';
            for (let j = 0; j < Math.min(60, list.length); j++) {
                const p = list[Math.floor(rand() * list.length)];
                const res = pushIon({ start: p, v0: [0, 0, 0], fields, maxS: 400, every: 1000 });
                const st = stats[key]; st.n++;
                if (res.fate === 'impact') { st.impact++; st.eSum += res.impactEeV; } else if (res.fate === 'escaped') st.escaped++; else st.held++;
            }
        });
    }
    // (c) protons down the busiest northern cusp line: inside and outside the loss cone
    const lc = a.lossCone.N;
    const protonPaths = [], fieldCurve = [];
    let protonInfo = null;
    if (lc) {
        const fu = [Math.cos(lc.lat * DEG) * Math.cos(lc.lon * DEG), Math.cos(lc.lat * DEG) * Math.sin(lc.lon * DEG), Math.sin(lc.lat * DEG)];
        const tr = traceFromSurface(model, fu, { keep: true });
        if (tr.pts && tr.pts.length > 6) {
            fieldCurve.push({ pts: xz(tr.pts), color: 'rgba(231,102,36,0.7)', width: 1.2 });
            const top = tr.pts[tr.pts.length - 3], nxt = tr.pts[tr.pts.length - 4];
            const Bv = model.field(top), bl = Math.hypot(...Bv);
            let down = Bv.map(c => c / bl);
            if (down[0] * (nxt[0] - top[0]) + down[1] * (nxt[1] - top[1]) + down[2] * (nxt[2] - top[2]) < 0) down = down.map(c => -c);
            const Bg = Math.hypot(...model.field([fu[0] * 1.0005, fu[1] * 1.0005, fu[2] * 1.0005]));
            const alc = Math.asin(Math.sqrt(Math.min(1, bl / Bg))) / DEG;
            const E = a.plasma.cusp ? a.plasma.cusp.meanEnergyKeV.H : a.sputterBeam.EHkeV;
            const inP = cuspIon({ top, down, EkeV: E, pitchDeg: 0.55 * alc, fields, every: 2 });
            const outP = cuspIon({ top, down, EkeV: E, pitchDeg: Math.min(85, 1.6 * alc), fields, every: 2 });
            protonPaths.push({ pts: xz(inP.pts), color: '#9fd6ff', width: 1.4 }, { pts: xz(outP.pts), color: '#e7f3ff', width: 1.1, dash: [3, 2] });
            stagePaths.push({ kind: 'proton', pts: inP.pts, ts: inP.ts }, { kind: 'proton', pts: outP.pts, ts: outP.ts });
            // where each one turned: the lowest point of the mirroring proton; the impact of the other
            let low = outP.pts[0]; for (const q of outP.pts) if (Math.hypot(...q) < Math.hypot(...low)) low = q;
            const hit = inP.pts[inP.pts.length - 1];
            protonInfo = { alc, E, inFate: inP.fate, outFate: outP.fate, mirrorRM: outP.minRM, top, foot: fu,
                marks: [{ x: hit[0], z: hit[2], color: '#9fd6ff', label: inP.fate === 'impact' ? 'reaches the ground' : '' },
                    { x: low[0], z: low[2], color: '#e7f3ff', label: outP.fate !== 'impact' ? `mirrors ${((outP.minRM - 1) * 2439.4).toFixed(0)} km up` : '' }] };
        }
    }
    const fx = protonInfo ? protonInfo.foot[0] : 0.35, fz = protonInfo ? protonInfo.foot[2] : 0.9;
    const up = protonInfo ? Math.max(0.2, (protonInfo.mirrorRM - 1) * 1.6) : 0.4;
    const gyro = (amu, vKms, BnT) => amu * 1.66054e-27 * vKms * 1e3 / (1.602e-19 * BnT * 1e-9) / 1e3;
    const vPerp = w.v * Math.sqrt(Math.max(0, 1 - (w.Br / w.B) ** 2));
    pathsData = {
        ms: performance.now() - t0, naRows, stats, protonInfo,
        gyroNaKm: gyro(NA_AMU, vPerp, w.B),
        chart: { panels: [
            { title: 'Sodium atoms from the northern cusp', sub: 'solid: today’s sunlight push · dashed: no push',
                extent: [-13, 4, -4, 8], paths: naPaths,
                hover: (x, z) => `x ${x.toFixed(2)} R_M (toward the Sun) · z ${z.toFixed(2)} R_M` },
            { title: 'Sodium ions after photoionisation', sub: `born at rest; ${settings.knobs.sector > 0 ? 'away' : 'toward'} sector, B_z ${w.Bz >= 0 ? '+' : ''}${w.Bz.toFixed(1)} nT`,
                extent: [-5, 4, -4, 5], paths: ionPaths, curves: [{ pts: magnetopauseCurve(), color: 'rgba(51,140,237,0.6)', width: 1, dash: [4, 3] }],
                hover: (x, z) => `x ${x.toFixed(2)} R_M · z ${z.toFixed(2)} R_M` },
            { title: 'Protons down a cusp field line (zoomed)', sub: protonInfo ? `${(protonInfo.E * 1000).toFixed(0)} eV · loss cone ${protonInfo.alc.toFixed(0)}° · pitch ${(0.55 * protonInfo.alc).toFixed(0)}° and ${Math.min(85, 1.6 * protonInfo.alc).toFixed(0)}°` : 'no open line',
                extent: [fx - up * 0.6, fx + up * 0.6, fz - up * 0.25, fz + up * 1.05], paths: protonPaths, curves: fieldCurve,
                marks: protonInfo ? protonInfo.marks : [], scaleRM: 0.05, scaleLabel: '122 km',
                hover: (x, z) => `x ${x.toFixed(3)} · z ${z.toFixed(3)} R_M` },
        ] },
    };
    if (stage) stage.setPaths(stagePaths);
    drawPathsChart($('mc-chart-paths'), tip, pathsData.chart);
    renderPaths();
}
function magnetopauseCurve() {
    const out = [];
    for (let th = -2.6; th <= 2.6; th += 0.04) {
        const r = map.Rss * Math.pow(2 / (1 + Math.cos(th)), map.alpha);
        out.push([r * Math.cos(th), map.offset + r * Math.sin(th)]);
    }
    return out;
}
function renderPaths() {
    const d = pathsData; if (!d) return;
    const fate = (r) => r.fate === 'landed' ? `lands after ${(r.tS / 60).toFixed(0)} min, ${(r.maxAltKm).toFixed(0)} km up` : r.fate === 'escaped' ? `escapes (${(r.tS / 3600).toFixed(1)} h to 20 R_M)` : 'still flying after 6 h';
    const rows = d.naRows.map(({ E, on, off }) => [`${E} eV sodium atom, straight up`, fate(on), 'modelled', `no push: ${fate(off)}`]);
    const st = d.stats;
    const share = (s, k) => s.n ? `${(100 * s[k] / s.n).toFixed(0)}%` : '—';
    rows.push(['Na⁺ gyroradius in the solar wind', `${fmt(d.gyroNaKm, 3)} km (${(d.gyroNaKm / 2439.4).toFixed(1)} R_M)`, 'derived', 'Mercury is small against its own ions']);
    rows.push(['Na⁺ from sputtered atoms: back to the ground', share(st.sputtered, 'impact'), 'modelled',
        `${st.sputtered.impact ? `mean impact ${fmt(st.sputtered.eSum / st.sputtered.impact, 3)} eV · ` : ''}${share(st.sputtered, 'escaped')} leave · ${share(st.sputtered, 'held')} still drifting after 400 s · ${st.sputtered.n} ions`]);
    rows.push(['Na⁺ from desorbed atoms: back to the ground', share(st.desorbed, 'impact'), 'modelled',
        `${st.desorbed.impact ? `mean impact ${fmt(st.desorbed.eSum / st.desorbed.impact, 3)} eV · ` : ''}${share(st.desorbed, 'escaped')} leave · ${share(st.desorbed, 'held')} still drifting after 400 s · ${st.desorbed.n} ions`]);
    if (d.protonInfo) rows.push(['A proton outside the loss cone', d.protonInfo.outFate === 'impact' ? 'reaches the ground' : `mirrors ${((d.protonInfo.mirrorRM - 1) * 2439.4).toFixed(0)} km above the ground`, 'modelled',
        `inside it: ${d.protonInfo.inFate === 'impact' ? 'reaches the ground' : 'mirrors'}`]);
    $('mc-kv-paths').innerHTML = kv(rows);
    $('mc-paths-time').textContent = `${Math.round(d.ms)} ms to fly`;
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
const soon = () => { clearTimeout(debounce); debounce = setTimeout(() => { debounce = null; recompute(); }, 160); };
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
    document.querySelectorAll('[data-ionenergy]').forEach(b => b.addEventListener('click', () => {
        settings.knobs.ionEnergy = b.dataset.ionenergy;
        document.querySelectorAll('[data-ionenergy]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        recompute();
    }));
    document.querySelectorAll('[data-thermal]').forEach(b => b.addEventListener('click', () => {
        settings.thermalMode = b.dataset.thermal; recompute();
    }));
    document.querySelectorAll('[data-place]').forEach(b => b.addEventListener('click', () => { dayPlace = b.dataset.place; drawThermalCharts(); }));
    document.querySelectorAll('[data-sector]').forEach(b => b.addEventListener('click', () => {
        settings.knobs.sector = Number(b.dataset.sector);
        document.querySelectorAll('[data-sector]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        recompute();
    }));
    document.querySelectorAll('[data-cam]').forEach(b => b.addEventListener('click', () => {
        document.querySelectorAll('[data-cam]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        if (stage) stage.setCamera(b.dataset.cam);
    }));
    const bloomBtn = document.querySelector('[data-bloom]');
    if (bloomBtn) bloomBtn.addEventListener('click', () => {
        const on = bloomBtn.getAttribute('aria-pressed') !== 'true';
        bloomBtn.setAttribute('aria-pressed', String(on));
        if (stage) stage.setBloom(on);
    });
    document.querySelectorAll('[data-overlay]').forEach(b => b.addEventListener('click', () => {
        settings.overlay = b.dataset.overlay;
        document.querySelectorAll('[data-overlay]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        if (stage) stage.setOverlay(overlayRGBA(settings.overlay));
        renderOverlayKey();
    }));
    document.querySelectorAll('[data-namode]').forEach(b => b.addEventListener('click', () => {
        document.querySelectorAll('[data-namode]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        if (stage) stage.setSodiumMode(b.dataset.namode);
    }));
    document.querySelectorAll('[data-surface]').forEach(el => el.addEventListener('click', () => {
        if (!stage || !stage.surface.loaded) return;
        const on = el.getAttribute('aria-pressed') !== 'true';
        el.setAttribute('aria-pressed', String(on)); stage.setSurfaceOn(on); showSurfaceStatus();
    }));
    document.querySelectorAll('[data-shadows]').forEach(el => el.addEventListener('click', () => {
        const on = el.getAttribute('aria-pressed') !== 'true';
        el.setAttribute('aria-pressed', String(on));
        if (stage) stage.setShadowsOn(on);
        showSurfaceStatus();
    }));
    // The close-up switch: one persistent button inside the ground readout (renderGround never replaces it).
    const closeToggle = () => {
        CLOSE.want = !CLOSE.want;
        if (stage) stage.setInsetOn(CLOSE.want);
        if (!CLOSE.want && stage) dropCloseup();
        groundClock = 1;
    };
    $('mc-ground')?.addEventListener('click', (e) => { if (e.target.closest('[data-closeup]')) closeToggle(); });
    const siteGo = () => {
        const la = Number($('mc-site-lat').value), lo = Number($('mc-site-lon').value);
        if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 89.5) setSite(la, lo, 'typed');
    };
    $('mc-site-go')?.addEventListener('click', siteGo);
    ['mc-site-lat', 'mc-site-lon'].forEach(id => $(id)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') siteGo(); }));
    $('mc-site-view')?.addEventListener('click', () => {
        const g = stage && stage.groundProbe();
        if (!g || !g.hit) { $('mc-site-note').textContent = 'The view centre is off the planet — turn the globe so it points at the ground.'; return; }
        setSite(g.hit.latDeg, ((g.subsolarLonDeg + g.hit.hDeg) % 360 + 540) % 360 - 180, 'view');
    });
    $('mc-site-facet')?.addEventListener('change', () => { syncFacetInputs(); scheduleSiteThermal(); });
    ['mc-site-slope', 'mc-site-aspect'].forEach(id => $(id)?.addEventListener('change', () => { if ($('mc-site-facet').value === 'custom') scheduleSiteThermal(); }));
    document.querySelectorAll('[data-site]').forEach(b => b.addEventListener('click', () => {
        const [la, lo] = b.dataset.site.split(',').map(Number); setSite(la, lo, b.textContent.trim());
    }));
    document.querySelectorAll('[data-layer]').forEach(el => el.addEventListener('change', () => stage && stage.setLayer(el.dataset.layer, el.checked)));
    document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => stage && stage.flyTo(b.dataset.view)));
    // The layer key folds away (it covers the lower left of the view); the choice is remembered.
    const leg = $('mc-legend');
    if (leg) {
        try { if (localStorage.getItem('mc-legend-open') === '0') leg.open = false; } catch {}
        leg.addEventListener('toggle', () => { try { localStorage.setItem('mc-legend-open', leg.open ? '1' : '0'); } catch {} });
    }
    document.querySelectorAll('[data-tour]').forEach(b => b.addEventListener('click', () => stage && stage.startTour()));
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
        ['Regolith thermal properties', TH.REGOLITH.source, 'gated: energy closes over the day; noon within 1% of equilibrium; a slab reproduces the analytic skin depth'],
        ['Shock heating split', ION_HEATING.source, 'the shock jump itself is exact (six conservation laws, gated)'],
        ['Mercury’s geometric albedo (the globe’s brightness)', FX.MERCURY_PHOTOMETRY.source, 'sets the level only; the shading law is the site’s airless-body one'],
        ['Slope temperature: the ground around a facet', ST.FACET.source, 'gated: level ground with no terrain is bit-identical to the level column; the direct Sun on level ground under terrain is the shadow model’s exactly; energy closes'],
    ];
    $('mc-ledger').innerHTML = rows.map(([a, b, c]) => `<tr><td>${a}</td><td>${b}</td><td>${c}</td></tr>`).join('');
}

// ── The ground under the view (close in) ─────────────────────────────────────
// Geometry is exact (fx.groundUnderView on the stage's own camera); the incident
// sunlight uses the finite solar disc (thermal.js absorbedFlux, albedo 0); the
// temperature is the heat-flow field read at that place and moment (modelled).
const GROUND_HUD_MAX_KM = 3000;
let groundClock = 0;
function renderGround(dt) {
    groundClock += dt; if (groundClock < 0.25) return; groundClock = 0;
    const el = $('mc-ground'); if (!el || !stage || !orbit) return;
    const g = stage.groundProbe();
    closeupTick(g);
    if (!(g.altKm < GROUND_HUD_MAX_KM)) { el.hidden = true; return; }
    el.hidden = false;
    const rows = [`<div class="mc-gh">Close to the ground</div>`, `Camera altitude <b>${Math.round(g.altKm).toLocaleString('en-US')} km</b> ${badge('derived')}`];
    if (g.hit) {
        const h = g.hit, lst = h.lst, hh = Math.floor(lst), mm = Math.floor((lst - hh) * 60);
        const lat = `${Math.abs(h.latDeg).toFixed(1)}° ${h.latDeg >= 0 ? 'N' : 'S'}`;
        const aRad = g.sunAngDeg * DEG;
        const up = TH.discVisibleFraction(h.sunElevDeg * DEG, aRad);
        const flux = TH.absorbedFlux(h.latDeg, h.hDeg, { lonSS: 0, rAU: orbit.rAU, angRadius: aRad }, { albedo: 0 });
        const lonV = ((g.subsolarLonDeg + h.hDeg) % 360 + 540) % 360 - 180;
        rows.push(`View centre <b>${lat} ${Math.abs(lonV).toFixed(1)}° ${lonV >= 0 ? 'E' : 'W'}</b> · local solar time <b>${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}</b> ${badge('derived')}`);
        rows.push(`Sun's centre <b>${h.sunElevDeg.toFixed(2)}°</b> above the horizon · <b>${Math.round(100 * up)}%</b> of the disc up ${badge('derived')}`);
        const sfNow = stage.surface;
        let keep = 1, terrainRow = null;
        if (sfNow.on && sfNow.dem) {
            // Cast shadow at the view centre: the same march the globe's grid uses, toward the Sun now
            // (over the close-up window's finer heights where it has its own shadows).
            const lonC = ((g.subsolarLonDeg + h.hDeg) % 360 + 540) % 360 - 180;
            const sun = SH.sunAt(h.latDeg, lonC, g.subsolarLonDeg);
            const Wd = CLOSE.drawn && stage.inset.drawn && CLOSE.drawn.plan.demPpd >= WIN_SHADOW_PPD ? CLOSE.drawn : null;
            const inW = Wd && TL.windowElevationAt(Wd.plan, Wd.dem, h.latDeg, lonC) != null;
            if (sun.e > -aRad) {
                const H = inW ? SH.horizonTowardWindow(winOf(Wd), sfNow.dem, h.latDeg, lonC, sun.az / DEG)
                    : SH.horizonToward(sfNow.dem, h.latDeg, lonC, sun.az / DEG);
                keep = SH.terrainShadow(sun.e, H, aRad);
                const word = keep >= 0.999 ? 'clear of it' : keep <= 0.001 ? '<b>in its shadow</b>' : `<b>${Math.round(100 * keep)}%</b> of the visible disc clears it`;
                terrainRow = `Terrain toward the Sun (az ${Math.round(sun.az / DEG)}°) rises to <b>${(H / DEG).toFixed(2)}°</b> · ${word} ${badge('derived')}`;
            }
        }
        rows.push(`Sunlight on level ground <b>${Math.round(flux * keep).toLocaleString('en-US')} W/m²</b>${keep < 0.999 ? ` (${Math.round(flux).toLocaleString('en-US')} without the terrain)` : ''} ${badge('derived')}`);
        if (terrainRow) rows.push(terrainRow);
        if (thermalField) {
            const sun = TH.sunAtMeanAnomaly(orbit.M);
            const T = TH.fieldTemperature(thermalField, h.latDeg, sun.lonSS + h.hDeg, TH.phaseFromMeanAnomaly(orbit.M));
            rows.push(`Ground temperature <b>${Math.round(T)} K</b> (${Math.round(T - 273.15)} °C) ${badge('modelled')}`);
        } else rows.push(`Ground temperature: heat-flow field ${thermalStatus}`);
        const sf = stage.surface;
        if (sf.on && sf.dem) {
            const lon = ((g.subsolarLonDeg + h.hDeg) % 360 + 540) % 360 - 180;
            // Inside the close-up window the finer grid answers (plan M2), else the 5.3 km map.
            const W = CLOSE.drawn && stage.inset.drawn ? CLOSE.drawn : null;
            const zw = W ? TL.windowElevationAt(W.plan, W.dem, h.latDeg, lon) : null;
            const slw = zw != null ? TL.windowSlopeAt(W.plan, W.dem, h.latDeg, lon) : null;
            const z = zw != null ? zw : SURF.elevationAt(sf.dem, h.latDeg, lon);
            const sl = slw || SURF.slopeAt(sf.dem, h.latDeg, lon);
            const grid = zw != null ? `${Math.round(TL.postingM(W.plan.demPpd))} m grid` : '5.3 km grid';
            rows.push(`Elevation <b>${z >= 0 ? '+' : '−'}${Math.abs(Math.round(z)).toLocaleString('en-US')} m</b> above the 2,439.4 km sphere (${grid}) ${badge('measured')}`);
            rows.push(`Slope <b>${sl.slopeDeg.toFixed(1)}°</b> facing <b>${Math.round(sl.aspectDeg)}°</b> over ${sl.baselineKm < 10 ? sl.baselineKm.toFixed(1) : sl.baselineKm.toFixed(0)} km ${badge('derived')}`);
            const shadowGrid = zw != null && stage.inset.horizon ? `shadows from the window's ${Math.round(TL.postingM(W.plan.demPpd) * (winShadow.stride || 1))} m heights` : 'shadows from the 5.3 km map';
            rows.push(`<span style="font-size:.62rem">USGS MESSENGER DEM${zw != null ? ' at its posting (its own detail is coarser)' : ''}; ${shadowGrid}; temperature for level ground; relief ×${sf.exag.toFixed(1)}.</span>`);
        } else rows.push(`<span style="font-size:.62rem">Level ground, no terrain — the crater pattern is statistical, not Mercury's map.</span>`);
    } else rows.push('The view centre is off the planet.');
    // The readout is redrawn 4× a second; the close-up switch is NOT part of that HTML (a button
    // replaced every 250 ms cannot be pressed reliably) — it is one element, updated in place.
    let body = el.querySelector('.mc-gbody'), close = el.querySelector('.mc-gclose');
    if (!body) {
        el.innerHTML = '<div class="mc-gh">Close to the ground</div><div class="mc-gclose">Close-up <button type="button" class="mc-closeup-btn" data-closeup></button> <span></span></div><div class="mc-gbody"></div>';
        body = el.querySelector('.mc-gbody'); close = el.querySelector('.mc-gclose');
    }
    body.innerHTML = rows.slice(1).join('<br>');
    const sfC = stage.surface;
    close.hidden = !(g.hit && sfC.on && sfC.dem);
    const btn = close.querySelector('button');
    btn.setAttribute('aria-pressed', String(CLOSE.want)); btn.textContent = CLOSE.want ? 'on' : 'off';
    close.querySelector('span').innerHTML = closeupRow();
    // Never under the layer key: the readout ends above it (measured each update — the key folds)
    // and scrolls inside that height when the gap is short (a laptop at 1280 × 720).
    const key = $('mc-legend');
    if (key) {
        const a = el.getBoundingClientRect(), k = key.getBoundingClientRect();
        const overlapX = k.left < a.right && k.right > a.left;
        el.style.maxHeight = overlapX && k.top > a.top ? `${Math.max(120, Math.floor(k.top - a.top - 8))}px` : '';
    }
}

// ── Close-ups (tiles.js; MERCURY_MESSENGER_PLAN.md M2) ─────────────────────────
// Under the camera (below 3,000 km, within 78° of the equator) the page fetches the same two
// MESSENGER products finer from /api/mercury/tile and hands the window to the stage. A failed
// tile leaves the baseline showing there and the readout says how many; ?closeup=0 is the A/B.
const CLOSE = { want: new URLSearchParams(location.search).get('closeup') !== '0', token: 0, tiles: new Map(),
    loading: null, got: 0, total: 0, failed: 0, reason: null, drawn: null, status: 'idle', loads: 0 };
const CLOSE_CONCURRENCY = 6, CLOSE_CACHE = 240, CLOSE_RETRY_MS = 30_000;
const tileKey = (t) => `${t.layer}/${t.ppd}/${t.x}/${t.y}`;
function closeupInfo() {
    const d = CLOSE.drawn;
    return { want: CLOSE.want, status: CLOSE.status, got: CLOSE.got, total: CLOSE.total, failed: CLOSE.failed, reason: CLOSE.reason,
        loads: CLOSE.loads, loading: CLOSE.loading ? { ...CLOSE.loading } : null,
        drawn: d ? { plan: { ...d.plan }, demFilled: d.demFilled, imageTilesMissing: d.imageTilesMissing, failed: d.failed } : null,
        stage: stage ? stage.inset : null,
        shadow: { busy: winShadow.busy, lonSSDeg: winShadow.lonSSDeg, ms: winShadow.ms, computed: winShadow.computed, stride: winShadow.stride, error: winShadow.error || null } };
}
function closeupTick(g) {
    const sf = stage.surface;
    if (!CLOSE.want || !sf.on || !surfaceDem) { if (CLOSE.drawn) dropCloseup(); CLOSE.status = CLOSE.want ? 'idle' : 'off'; return; }
    let plan = null;
    if (g.hit) {
        const lon = ((g.subsolarLonDeg + g.hit.hDeg) % 360 + 540) % 360 - 180;
        const cv = stage.renderer.domElement;
        const kmPerPx = g.hit.rangeKm * 2 * Math.tan(stage.camera.fov * Math.PI / 360) / Math.max(1, cv.clientHeight);
        plan = TL.planWindow({ latDeg: g.hit.latDeg, lonDeg: lon, altKm: g.altKm, kmPerPx });
    }
    if (!plan) { if (CLOSE.drawn || CLOSE.loading) dropCloseup(); CLOSE.status = g.altKm < TL.CLOSEUP.maxAltKm && g.hit ? 'poles' : 'idle'; return; }
    // A window whose every tile failed is not asked for again for CLOSE_RETRY_MS (the route is
    // down: retrying 4× a second would hammer it and flicker the status).
    if (CLOSE.status === 'unavailable' && CLOSE.failedKey === planKey(plan) && performance.now() - CLOSE.failedAt < CLOSE_RETRY_MS) return;
    const cur = CLOSE.loading || (CLOSE.drawn && CLOSE.drawn.plan);
    if (TL.needsReplan(cur, plan)) loadCloseup(plan);
}
function dropCloseup() { CLOSE.token++; CLOSE.loading = null; CLOSE.drawn = null; stage.clearInset(); }
async function loadCloseup(plan) {
    const token = ++CLOSE.token;
    CLOSE.loading = plan; CLOSE.status = 'loading';
    const list = TL.windowTiles(plan);
    // Counts belong to THIS load: a superseded load's requests still in flight must not add to the next one's.
    const run = { got: 0, failed: 0, reason: null };
    CLOSE.total = list.length; CLOSE.got = 0; CLOSE.failed = 0; CLOSE.reason = null;
    let next = 0;
    const one = async () => {
        while (next < list.length) {
            const t = list[next++];
            if (token !== CLOSE.token) return;
            const k = tileKey(t);
            if (!CLOSE.tiles.has(k)) {
                try {
                    const r = await fetch(TL.tilePath(t));
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    CLOSE.tiles.set(k, TL.decodeTileBody(t.layer, await gunzipBytes(await r.arrayBuffer())));
                } catch (e) { run.failed++; run.reason = String(e.message || e).slice(0, 60); }
            } else { const v = CLOSE.tiles.get(k); CLOSE.tiles.delete(k); CLOSE.tiles.set(k, v); }
            run.got++;
            if (token === CLOSE.token) Object.assign(CLOSE, run);
        }
    };
    await Promise.all(Array.from({ length: CLOSE_CONCURRENCY }, one));
    if (token !== CLOSE.token) return;
    Object.assign(CLOSE, run);
    CLOSE.loading = null;
    if (CLOSE.failed === list.length) {
        CLOSE.status = 'unavailable'; CLOSE.failedKey = planKey(plan); CLOSE.failedAt = performance.now();
        if (CLOSE.drawn) { CLOSE.drawn = null; stage.clearInset(); }
        return;
    }
    const A = TL.assembleWindow(plan, (layer, ppd, x, y) => CLOSE.tiles.get(`${layer}/${ppd}/${x}/${y}`) || null,
        (la, lo) => SURF.elevationAt(surfaceDem, la, lo));
    const half = new Uint16Array(A.dem.length);
    for (let i = 0; i < half.length; i++) half[i] = toHalf(A.dem[i] / 1000);
    stage.setInset(plan, half, A.img);
    CLOSE.drawn = { plan, dem: A.dem, demFilled: A.demFilled, imageTilesMissing: A.imageTilesMissing, failed: CLOSE.failed };
    CLOSE.status = CLOSE.failed ? 'partial' : 'drawn'; CLOSE.loads++;
    winShadow.planKey = null;
    scheduleWinShadow();
    // Keep the cache bounded; this window's tiles are the newest.
    while (CLOSE.tiles.size > CLOSE_CACHE) CLOSE.tiles.delete(CLOSE.tiles.keys().next().value);
}
// The window's own cast shadows (shadow.js windowHorizonGrid) — only where its heights are the
// DEM's full 64 px/° (8× the global grid; at 32 px/° and a 56° window the stride needed to keep
// it fast would give the global grid back). Recomputed under the same staleness rule as the global grid.
const WIN_SHADOW_PPD = 64, WIN_SHADOW_MAX = 560;
let winShadow = { busy: false, pending: false, lonSSDeg: null, planKey: null, ms: null, computed: 0, stride: 1 };
const winOf = (d) => ({ west: d.plan.west, east: d.plan.east, north: d.plan.north, south: d.plan.south, ppd: d.plan.demPpd,
    w: d.plan.demW, h: d.plan.demH, z: d.dem });
const planKey = (p) => `${p.imagePpd}/${p.x0}/${p.y0}/${p.x1}/${p.y1}`;
async function scheduleWinShadow() {
    const d = CLOSE.drawn;
    if (!stage || !d || !surfaceDem || lonSSNow == null || d.plan.demPpd < WIN_SHADOW_PPD) return;
    if (winShadow.busy) { winShadow.pending = true; return; }
    const key = planKey(d.plan);
    if (winShadow.planKey === key && !SH.shadowGridStale(winShadow.lonSSDeg, lonSSNow)) return;
    winShadow.busy = true; winShadow.pending = false;
    const stride = Math.max(1, Math.ceil(Math.max(d.plan.demW, d.plan.demH) / WIN_SHADOW_MAX));
    try {
        const r = await requestWorker('winshadow', { win: winOf(d), lonSSDeg: lonSSNow, stride });
        if (CLOSE.drawn === d) {
            stage.setInsetHorizon(r.half, r.nx, r.ny, r.lonSSDeg);
            winShadow = { ...winShadow, lonSSDeg: r.lonSSDeg, planKey: key, ms: r.ms, computed: winShadow.computed + 1, stride };
        }
    } catch (e) { winShadow.error = String(e.message || e); }
    winShadow.busy = false;
    if (winShadow.pending) scheduleWinShadow();
}
function closeupRow() {
    const d = CLOSE.drawn;
    let txt;
    if (!CLOSE.want) txt = 'off — the 5.3 km map is drawn';
    else if (CLOSE.status === 'poles') txt = 'none poleward of 78° (the polar maps are plan M5)';
    else if (CLOSE.status === 'unavailable') txt = `unavailable (${CLOSE.reason || 'tile route down'}) — the 5.3 km map is drawn`;
    else if (CLOSE.loading && !d) txt = `loading ${CLOSE.got} of ${CLOSE.total} tiles…`;
    else if (d) {
        const p = d.plan;
        txt = `heights <b>${Math.round(TL.postingM(p.demPpd))} m</b> · image <b>${Math.round(TL.postingM(p.imagePpd))} m</b> over ${(p.east - p.west).toFixed(0)}° × ${(p.north - p.south).toFixed(0)}°`
            + (d.failed ? ` · <b>${d.failed}</b> tile${d.failed > 1 ? 's' : ''} missing (the 5.3 km map shows there)` : '')
            + (CLOSE.loading ? ` · loading the next window ${CLOSE.got}/${CLOSE.total}` : '');
    } else txt = 'waiting for the view to settle';
    return `${txt} ${d && CLOSE.want ? badge('measured') : ''}`;
}

// ── MESSENGER's ground (MERCURY_MESSENGER_PLAN.md M1) ─────────────────────────
// Baked by scripts/build-mercury-surface.py; loaded after the first frame. A failure keeps the
// statistical globe and SAYS so; ?surface=stat keeps it on purpose (the A/B).
let surfaceStatus = 'not loaded';
async function gunzipBytes(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;      // the host already decompressed it
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
function showSurfaceStatus() {
    const el = $('mc-surface-src'); if (!el) return;
    const sf = stage && stage.surface;
    el.innerHTML = sf && sf.on
        ? `MESSENGER ${badge('measured')}`
        : sf && sf.loaded ? 'statistical craters (not Mercury\'s map)'
        : `statistical craters — MESSENGER map ${surfaceStatus}`;
}
async function loadSurface() {
    const box = document.querySelector('[data-surface]');
    if (new URLSearchParams(location.search).get('surface') === 'stat') {
        surfaceStatus = 'not loaded (?surface=stat)'; if (box) box.setAttribute('aria-pressed', 'false'); showSurfaceStatus(); return;
    }
    surfaceStatus = 'loading…'; showSurfaceStatus();
    try {
        const base = 'data/mercury/';
        const meta = await (await fetch(base + 'surface.json')).json();
        const [demBuf, img] = await Promise.all([
            fetch(base + meta.dem.file).then(r => { if (!r.ok) throw new Error(`DEM ${r.status}`); return r.arrayBuffer(); }),
            new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('albedo map')); im.src = base + meta.albedo.file; }),
        ]);
        const dem = SURF.decodeDem(meta.dem, await gunzipBytes(demBuf));
        stage.setSurface({ dem, albedoImage: img, meta });
        stage.setSurfaceOn(!box || box.getAttribute('aria-pressed') === 'true');
        surfaceStatus = 'loaded';
        surfaceDem = dem;
        const sb = document.querySelector('[data-shadows]');
        if (new URLSearchParams(location.search).get('shadows') === '0' && sb) sb.setAttribute('aria-pressed', 'false');
        stage.setShadowsOn(!sb || sb.getAttribute('aria-pressed') === 'true');
        try { await requestWorker('dem', { nx: dem.nx, ny: dem.ny, z: dem.z }); }
        catch { worker = null; mode = 'inline'; }
        scheduleShadows();
        if (landingView) landingView.setDem();
        if (!siteDay) setSite(SITE_DEFAULT.lat, SITE_DEFAULT.lon, SITE_DEFAULT.label);
    } catch (err) { surfaceStatus = `failed to load (${err.message})`; if (box) box.setAttribute('aria-pressed', 'false'); }
    showSurfaceStatus();
}

// ── Cast shadows (shadow.js; MERCURY_MESSENGER_PLAN.md M3) ────────────────────
// The horizon toward the Sun at every DEM node, computed in the worker (~1 s) when the Sun has
// moved by half the grid's margin (shadow.js shadowGridStale); one request at a time, the newest
// Sun position wins.
let surfaceDem = null, lonSSNow = null, shadowBusy = false, shadowPending = false;
let shadowInfo = { lonSSDeg: null, ms: null, marched: 0, computed: 0 };
async function scheduleShadows() {
    if (!stage || !surfaceDem || lonSSNow == null) return;
    if (shadowBusy) { shadowPending = true; return; }
    if (!SH.shadowGridStale(stage.shadows.lonSSDeg, lonSSNow)) return;
    shadowBusy = true; shadowPending = false;
    const want = lonSSNow;
    try {
        const r = await requestWorker('shadow', { lonSSDeg: want });
        stage.setShadowHorizon(r.half, surfaceDem.nx, surfaceDem.ny, r.lonSSDeg);
        shadowInfo = { lonSSDeg: r.lonSSDeg, ms: r.ms, marched: r.stats.marched, computed: shadowInfo.computed + 1 };
    } catch (err) {
        shadowInfo = { ...shadowInfo, error: String(err.message || err) };
    }
    shadowBusy = false;
    showSurfaceStatus();
    if (shadowPending) scheduleShadows();
}

// ── The Sun at one site over a solar day (shadow.js siteSunDay) ───────────────
// The site starts at Rachmaninoff's floor (a basin 290 km across, 4 km deep) because its walls
// show what the terrain does to the day; the reader types another, picks a preset or takes the
// view centre.
const SITE_DEFAULT = { lat: 27.6, lon: 57.6, label: 'Rachmaninoff floor' };
let siteDay = null, siteLabel = '';
const fmtLat = (v) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? 'N' : 'S'}`, fmtLon = (v) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? 'E' : 'W'}`;
function setSite(lat, lon, label) {
    if (!surfaceDem) { const n = $('mc-site-note'); if (n) n.textContent = 'MESSENGER\'s map is not loaded — the site needs its heights.'; return; }
    siteLabel = label;
    $('mc-site-lat').value = lat.toFixed(2); $('mc-site-lon').value = lon.toFixed(2);
    siteDay = SH.siteSunDay(surfaceDem, lat, lon);
    syncFacetInputs();
    renderSite();
    scheduleSiteThermal();
}

// ── The ground's temperature at the site (slope-thermal.js, plan M4) ──────────
// Two regolith columns over one solar day, in the worker: level ground with no terrain (the
// model the rest of the page uses — the A/B) and the site's FACET under its horizon. The facet is
// the DEM's own slope at the site (5.3 km grid, 11 km baseline), level ground, or one the reader
// types (a lander pad, a tilted radiator…).
const siteTherm = { r: null, busy: false, token: 0, ms: null, error: null, facet: null };
function facetNow() {
    const mode = $('mc-site-facet')?.value || 'ground';
    if (mode === 'level') return { mode, slopeDeg: 0, aspectDeg: 0 };
    if (mode === 'custom') {
        const b = Math.min(Math.max(Number($('mc-site-slope').value) || 0, 0), 89), a = ((Number($('mc-site-aspect').value) || 0) % 360 + 360) % 360;
        return { mode, slopeDeg: b, aspectDeg: a };
    }
    if (!surfaceDem || !siteDay) return { mode, slopeDeg: 0, aspectDeg: 0 };
    const sl = SURF.slopeAt(surfaceDem, siteDay.latDeg, siteDay.lonDeg);
    return { mode, slopeDeg: sl.slopeDeg, aspectDeg: sl.aspectDeg, baselineKm: sl.baselineKm };
}
function syncFacetInputs() {
    const f = facetNow(), custom = f.mode === 'custom';
    for (const id of ['mc-site-slope', 'mc-site-aspect']) { const el = $(id); if (el) el.disabled = !custom; }
    if (!custom) { $('mc-site-slope').value = f.slopeDeg.toFixed(1); $('mc-site-aspect').value = Math.round(f.aspectDeg); }
}
async function scheduleSiteThermal() {
    if (!siteDay) return;
    const token = ++siteTherm.token, f = facetNow();
    siteTherm.busy = true; siteTherm.error = null; renderSiteThermal();
    try {
        const out = await requestWorker('sitethermal', { lat: siteDay.latDeg, lon: siteDay.lonDeg,
            opts: { slopeDeg: f.slopeDeg, aspectDeg: f.aspectDeg, profile: { azStepDeg: siteDay.profile.azStepDeg, el: Float32Array.from(siteDay.profile.el) } } });
        if (token !== siteTherm.token) return;
        siteTherm.r = out.r; siteTherm.ms = out.ms; siteTherm.facet = f;
    } catch (err) {
        if (token !== siteTherm.token) return;
        siteTherm.r = null; siteTherm.error = String(err.message || err);
    }
    siteTherm.busy = false;
    renderSiteThermal();
}
const compass = (a) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((a % 360) + 360) % 360 / 45) % 8];
function renderSiteThermal() {
    const host = $('mc-kv-sitetemp'); if (!host) return;
    const st = $('mc-sitetemp-status'), r = siteTherm.r;
    if (siteTherm.busy && !r) { st.textContent = 'Running the regolith column at this site…'; host.innerHTML = ''; return; }
    if (siteTherm.error) { st.textContent = `The site's temperature could not be computed (${siteTherm.error}).`; host.innerHTML = ''; return; }
    if (!r) return;
    const f = siteTherm.facet, K = (v) => `${Math.round(v)} K (${Math.round(v - 273.15)} °C)`;
    const facetTxt = f.slopeDeg < 0.05 ? 'level' : `${f.slopeDeg.toFixed(1)}° facing ${compass(f.aspectDeg)} (${Math.round(f.aspectDeg)}°)`;
    st.innerHTML = `${siteTherm.busy ? 'Updating… ' : ''}Facet: <b>${facetTxt}</b> ${badge(f.mode === 'ground' ? 'measured' : 'assumed')}${f.mode === 'ground' ? ` — MESSENGER's slope over ${f.baselineKm.toFixed(0)} km` : f.mode === 'custom' ? ' — typed' : ''}; ground in its sky ${(100 * r.psi).toFixed(1)} %.`;
    host.innerHTML = kv([
        ['Hottest', K(r.site.max), 'modelled', `level ground, no terrain: ${K(r.level.max)}`],
        ['Coldest', K(r.site.min), 'modelled', `level ground: ${K(r.level.min)}`],
        ['Mean over the solar day', K(r.site.mean), 'modelled', `level ground: ${K(r.level.mean)}`],
        ['Hours above 400 K', `${Math.round(r.hoursAbove400.site).toLocaleString('en-US')} h`, 'modelled', `level ground: ${Math.round(r.hoursAbove400.level).toLocaleString('en-US')} h`],
        [`${(100 * r.depth.m).toFixed(0)} cm down`, `${Math.round(r.depth.min)}–${Math.round(r.depth.max)} K`, 'modelled', `mean ${Math.round(r.depth.mean)} K`],
    ]);
    const canvas = $('mc-site-temp');
    const now = orbit ? SH.solarDayNow(orbit.M, lonSSNow ?? 0) : null;
    if (canvas) drawSiteTempChart(canvas, tip, { ...r, nowDays: now, facetTxt });
}
function renderSite() {
    const d = siteDay; if (!d) return;
    const now = orbit ? SH.solarDayNow(orbit.M, lonSSNow ?? 0) : null;
    const dd = (v) => `${v.toFixed(1)} Earth days`, d1 = (v) => v.toFixed(1);
    const lost = d.litDays.level - d.litDays.terrain;
    $('mc-site-note').innerHTML = `${siteLabel === 'typed' ? 'Typed site' : siteLabel === 'view' ? 'The view centre' : siteLabel}: <b>${fmtLat(d.latDeg)}, ${fmtLon(d.lonDeg)}</b>, ${d.elevationM >= 0 ? '+' : '−'}${Math.abs(Math.round(d.elevationM)).toLocaleString('en-US')} m ${badge('measured')}`;
    const rise = d.events.terrain.filter(e => e.kind === 'rise').length;
    $('mc-kv-site').innerHTML = kv([
        ['Sun up (centre above the terrain)', `${d1(d.litDays.terrain)} of ${dd(d.dayDays)}`, 'derived', `level ground, no terrain: ${dd(d.litDays.level)}`],
        ['Sunlight the terrain takes away', lost > 0.05 ? `${dd(lost)} (${(24 * lost).toFixed(0)} h)` : lost < -0.05 ? `none — the site sees ${dd(-lost)} MORE sun (its horizon dips)` : 'none to within the samples', 'derived'],
        ['Longest night', dd(d.longestDarkDays.terrain), 'derived', `level ground: ${dd(d.longestDarkDays.level)}`],
        ['Sunrises in one solar day', String(rise), 'derived', rise > 1 ? 'the Sun reverses near perihelion: it rises, sets and rises again' : ''],
        ['Sun’s highest', `${d.maxElevationDeg.toFixed(1)}°`, 'derived'],
        ['Mean sunlight on level ground', `${Math.round(d.meanFlux.terrain).toLocaleString('en-US')} W/m²`, 'derived', `without the terrain: ${Math.round(d.meanFlux.level).toLocaleString('en-US')} W/m²`],
        ...polarSiteRow(d),
    ]);
    const canvas = $('mc-site-chart');
    if (canvas) drawSiteSunChart(canvas, tip, { ...d, nowDays: now });
    if (siteTherm.r) renderSiteThermal();
}

/** Within 10° of a pole the 1 km polar map (plan M5) is finer than this card's 5.3 km horizon: say what it says. */
function polarSiteRow(d) {
    if (Math.abs(d.latDeg) < 80) return [];
    const c = polarView && polarView.cellAt(d.latDeg, d.lonDeg);
    if (!c) return [['On the 1 km polar map', 'not loaded yet — scroll to "the poles"', 'derived']];
    if (c.interpolated) return [['On the 1 km polar map', 'DEM interpolated here — nothing claimed', 'measured']];
    return [['On the 1 km polar map', c.psr ? 'permanently dark' : `sunlit ${(100 * c.frac).toFixed(1)} % of the solar day`, 'derived',
        'finer heights than this card\'s 5.3 km horizon; the two can differ at a crater wall']];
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
        const bp = new URLSearchParams(location.search).get('bloom');
        const bb = document.querySelector('[data-bloom]');
        if (bb) bb.setAttribute('aria-pressed', String(bp === '1' || (bp !== '0' && !stage.software)));
    } catch (err) {
        $('mc-stage').innerHTML = `<p class="mc-nogl">The 3D view could not start (${err.message}). Every number below still comes from the model.</p>`;
    }
    loadThermal();
    try {
        craftView = mountCraft({ base: 'data/mercury/', badge, gunzip: gunzipBytes, tip, tempAt: craftTempAt,
            onTrack: (t) => { craftTrack = t; pushCraft(); },
            onLayer: (on) => { if (stage) stage.setLayer('craft', on); },
            onPick: (lat, lon) => { setSite(lat, lon, 'Picked on the ground-track map'); $('mc-site-sec')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
        window.__mercuryCraft = craftView;
    } catch (err) { const s = $('mc-craft-status'); if (s) s.textContent = `The spacecraft section could not start (${err.message}).`; }
    try {
        landingView = mountLanding({ run: (req) => requestWorker('landing', req), badge, tip,
            onPick: (lat, lon, label) => { setSite(lat, lon, label); $('mc-site-sec')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
        if (thermalStatus !== 'computing') landingView.setField(thermalField);
    } catch (err) { const s = $('mc-ld-status'); if (s) s.textContent = `The landing screen could not start (${err.message}).`; }
    try {
        polarView = mountPolar({ base: 'data/mercury/', badge, gunzip: gunzipBytes, onLoaded: () => { if (siteDay) renderSite(); },
            onPick: (lat, lon) => { setSite(lat, lon, 'Picked on the polar map'); $('mc-site-sec')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
    } catch (err) { const s = $('mc-poles-status'); if (s) s.textContent = `The polar maps could not start (${err.message}).`; }
    await recompute();
    if (!stage) return;
    loadSurface();
    let last = performance.now(), visible = true;
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe($('mc-stage'));
    const frame = (now) => {
        requestAnimationFrame(frame);
        const dt = Math.min(0.1, (now - last) / 1000); last = now;
        if (!visible) return;
        if (sim && stage.layers.na) {
            const minPerSec = Number($('mc-speed').value);
            sim.advance(minPerSec * 60 * dt, 30);
            naGlowBuf = FX.naGlow(sim.pos, sim.vel, sim.alive, sim.n, orbit.rAU, orbit.vrKms, naGlowBuf);
            naTailBuf = FX.streakTails(sim.pos, sim.vel, sim.n, FX.STREAK_TAU_S, naTailBuf);
            stage.setSodium({ heads: sim.viewPositions(), tails: naTailBuf, src: sim.src, alive: sim.alive, glow: naGlowBuf });
            updateSimReadout();
        }
        if (pickup) {
            pickup.commit();
            if (stage.layers.pickup) pickup.step(dt);
            stage.setPickupIons(pickup);
        }
        stage.stepDisplay(dt);
        stage.render(dt);
        renderMotion();
        renderGround(dt);
    };
    requestAnimationFrame(frame);
}
let lastSim = 0, naGlowBuf = null, naTailBuf = null, lastMotion = 0, pickup = null, foreshock = null;
// ── The 3D view's lighting and motion, in numbers (every one from mercury/fx.js) ──
function renderMotion() {
    const t = performance.now(); if (!stage || t - lastMotion < 700) return; lastMotion = t;
    const f = stage.fx(), el = $('mc-kv-motion'); if (!el) return;
    const rows = [
        ['Sunlight on the globe', `${f.sunlight.illum.toFixed(2)}× the mean · Sun ${(2 * f.sunlight.angRadiusDeg).toFixed(2)}° across`, 'derived', 'true apparent size from Mercury'],
        ['Shock compression the wind slows by', `${f.compression.toFixed(2)}×`, 'derived', 'the exact jump (section 6)'],
    ];
    if (f.naMode === 'glow') rows.push(['Na atoms dark in Mercury’s shadow', `${f.naShadowed} of ${f.naShadowed + f.naShown}`, 'modelled', 'no sunlight, no 589 nm photons']);
    if (f.rain) {
        const pred = (h) => { const ls = f.rain.lines.filter(l => l.hemi === h); return ls.length ? ls.reduce((s, l) => s + l.Btop / l.Bground, 0) / ls.length : null; };
        for (const h of ['N', 'S']) {
            const st = f.rain.stats.byHemi[h], n = st.landed + st.mirrored, p = pred(h);
            if (p == null) continue;
            rows.push([`Cusp ions reaching the ground, ${h === 'N' ? 'north' : 'south'}`,
                n ? `${(100 * st.landed / n).toFixed(0)}% of ${n} drawn · loss cone predicts ${(100 * p).toFixed(0)}%` : `loss cone predicts ${(100 * p).toFixed(0)}%`, 'modelled', 'B_top / B_ground, averaged over the drawn lines']);
        }
    }
    if (pickup) {
        const su = pickup.summary();
        rows.push(['Na⁺ picked up, drawn now', `${su.live} ions · ${su.born} born of ${su.offered} ionisations offered (${su.keptShare != null ? (100 * su.keptShare).toFixed(0) : '–'}% kept)`, 'modelled', `trajectories.js Boris step · ${FX.PICKUP.timeScale}× real time`]);
        if (su.ended >= 20) rows.push(['Na⁺ that came back to the ground', `${(100 * su.returnShare).toFixed(0)}% of ${su.ended} ended · mean impact ${fmt(su.meanReturnEeV, 2)} eV`, 'modelled', 'the rest left the 9 R_M box']);
    }
    if (foreshock) rows.push(['Bow shock quasi-parallel (foreshock)', `${(100 * foreshock.share).toFixed(0)}% of the dayside shock · θ_Bn ${foreshock.noseThetaDeg.toFixed(0)}° at the nose`, 'derived', `θ_Bn < ${FX.FORESHOCK.thetaDeg}° against the IMF, area-weighted`]);
    if (f.impacts) rows.push(['Ion impacts remembered', `${f.impacts.lit} cells lit · ${f.impacts.count} landings so far`, 'modelled', `energy per area, fading with τ = ${f.impacts.tauS} s (display)`]);
    if (f.camMode === 'ir') rows.push(['10 µm camera', `Planck radiance of the model ground · 700 K → 1, ${FX.IR_CAMERA.decades} decades`, 'derived', 'emissivity 1 (assumed); isotherms every 100 K; the 589 nm haze is not drawn — it is invisible at 10 µm']);
    rows.push(['Sodium thrown up by landings now', `${f.splashAtoms} atoms in flight`, 'modelled', `drawn ${FX.SPLASH.atomsPerLanding} per landing · ${FX.SPLASH.timeScale}× time`]);
    $('mc-kv-motion').innerHTML = kv(rows);
}
function updateSimReadout() {
    const t = performance.now(); if (t - lastSim < 500) return; lastSim = t;
    const s = sim.stats(), w = sim.weights();
    const pct = (x) => `${(100 * x).toFixed(0)}%`;
    $('mc-sim').innerHTML = `<tr><td><i style="background:#ff9a3c"></i>Sputtered</td><td class="num">${pct(s.sputtered.escapeShare)}</td><td class="num">${pct(s.sputtered.ionShare)}</td><td class="num">${pct(s.sputtered.stuckShare)}</td><td class="num">${w.sputter ? fmt(w.sputter, 2) : '…'}</td></tr>
      <tr><td><i style="background:#d9b85a"></i>Desorbed</td><td class="num">${pct(s.desorbed.escapeShare)}</td><td class="num">${pct(s.desorbed.ionShare)}</td><td class="num">${pct(s.desorbed.stuckShare)}</td><td class="num">${w.psd ? fmt(w.psd, 2) : '…'}</td></tr>`;
    $('mc-sim-time').textContent = `${(s.simTime / 3600).toFixed(1)} simulated hours`;
}
boot();

/**
 * mercury/model.js — the ONE place the page's settings become numbers.
 * PURE. The page, the worker and the gate call these; the renderer and the
 * DOM compute nothing of their own.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *   orbit (clock or true anomaly) ─┐
 *   wind (preset / sliders / L1) ──┼─► windAt(r) ─► buildModel ─► precipitationMap
 *   model knobs (η, k, sector) ────┘                                 │
 *                                                                    ▼
 *                    sputterPerProton(v, α) × flux ─► Na + total sputter per cell
 *                                                                    ▼
 *                                      source budget · erosion · sodium Monte Carlo inputs
 *
 * Since the second pass the assembly also carries the PLASMA CHAIN at the nose
 * (plasma.js: shock jump → stagnation → the cusp ions' energy spectrum, and
 * the loss cone of the busiest cusp line), and the cusp ions sputter with
 * that SPECTRUM by default (`knobs.ionEnergy` 'sheath'; 'beam' is the first
 * version's cold solar-wind beam, kept as the A/B). The ground temperature
 * per cell is the heat-flow field (thermal.js) when the page hands one in
 * (`extras.thermal`), else the instantaneous equilibrium — `tempSource`
 * says which.
 *
 * `KIND` is the vocabulary every printed number carries: measured (an
 * observation), derived (computed here from stated inputs), modelled (an
 * output of a model with assumed parameters), assumed (an input we chose).
 */

import { mercuryState, stateAtTrueAnomaly, surfaceTemperatureK, R_MERCURY_KM } from './orbit.js';
import { windAt, PRESETS } from './solar-wind.js';
import { buildModel, precipitationMap, imfMSO, bowShockStandoff, PRECIP, MAGNETOPAUSE, surfaceGrid,
    fieldLinesForView } from './magnetosphere.js';
import { sputterPerProton, psdNaFlux, psdNaFluxPhotonLimited, erosionAngstromPerYear, SOURCES,
    thompsonEscapeFraction, THOMPSON, TARGET } from './sputtering.js';
import { radiationAccel, photoionLifetimeHr } from './sodium.js';
import { noseChain, sputterPerProtonSpectrum, lossConeAt } from './plasma.js';
import { meanAnomalyFromTrue } from './thermal.js';

export const KIND = Object.freeze({ MEASURED: 'measured', DERIVED: 'derived', MODELLED: 'modelled', ASSUMED: 'assumed' });

const R_CM = R_MERCURY_KM * 1e5;

/** Default settings — the page's opening state. */
export function defaultSettings() {
    return {
        orbit: { mode: 'now', nuDeg: 60 },
        wind: { ...PRESETS.slow, preset: 'slow' },
        knobs: { etaCusp: PRECIP.etaCusp, etaLobe: PRECIP.etaLobe, kPen: PRECIP.kPenetration, sector: 1,
            yieldMode: 'reference', ionEnergy: 'sheath' },
        thermalMode: 'flow',
    };
}

/** The orbit state the settings ask for. */
export function orbitFor(settings, nowMs) {
    if (settings.orbit.mode === 'now') {
        const s = mercuryState(nowMs);
        return { source: 'clock', rAU: s.rAU, vrKms: s.vrKms, nuDeg: s.nuDeg, M: ((s.M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), state: s };
    }
    const s = stateAtTrueAnomaly(settings.orbit.nuDeg);
    return { source: 'true-anomaly', rAU: s.rAU, vrKms: s.vrKms, nuDeg: s.nuDeg, M: meanAnomalyFromTrue(settings.orbit.nuDeg), state: s };
}

/** Everything the heavy pass needs, as plain data (it crosses the worker). */
export function mapRequest(settings, orbit) {
    const w = windAt(orbit.rAU, settings.wind);
    return {
        pdynNPa: w.pdynNPa,
        imf: imfMSO(w, settings.knobs.sector),
        kPen: settings.knobs.kPen,
        wind: { n: w.n, v: w.v, alphaFraction: w.alphaFraction },
        etaCusp: settings.knobs.etaCusp, etaLobe: settings.knobs.etaLobe,
    };
}

/** The heavy pass: tracing + precipitation + drawn field lines. Plain data out. */
export function computeMap(req, { lines = true, grid = surfaceGrid() } = {}) {
    const model = buildModel({ pdynNPa: req.pdynNPa, imf: req.imf, kPen: req.kPen });
    const p = precipitationMap(model, req.wind, { grid, etaCusp: req.etaCusp, etaLobe: req.etaLobe });
    const kinds = { closed: 0, cusp: 1, lobe: 2, exposed: 3 };
    const kindCode = new Uint8Array(p.kind.length);
    for (let i = 0; i < p.kind.length; i++) kindCode[i] = kinds[p.kind[i]];
    return {
        Rss: model.Rss, offset: model.offset, alpha: model.alpha,
        nLat: grid.nLat, nLon: grid.nLon,
        kind: kindCode, flux: Float64Array.from(p.flux),
        areaKm2: p.areaKm2, rates: p.rates, peakFlux: p.peakFlux, cusp: p.cusp,
        // |B| (nT) at every drawn point of an OPEN line: the cusp ions' mirror points and
        // gyroradii on the 3D view come from it (mercury/fx.js createCuspRain).
        lines: lines ? fieldLinesForView(model).map(l => ({ kind: l.kind, lat: l.lat, lonDeg: l.lonDeg,
            pts: Float32Array.from(l.pts.flat()),
            B: l.kind === 'closed' ? null : Float32Array.from(l.pts, q => { const b = model.field(q); return Math.hypot(b[0], b[1], b[2]); }) })) : [],
    };
}

/**
 * The light pass: every printed number from the settings + a finished map.
 * Per-cell Na sputter, total sputter, PSD and temperature come back as arrays
 * on the same grid (lat-major, nLat × nLon) for the overlays.
 */
export function assemble(settings, orbit, map, extras = {}) {
    const w = windAt(orbit.rAU, settings.wind);
    const plasma = noseChain(w);
    const useSheath = (settings.knobs.ionEnergy ?? 'sheath') === 'sheath' && plasma.cusp;
    const beam = sputterPerProton(w.v, w.alphaFraction, settings.knobs.yieldMode);
    const sheath = plasma.cusp ? sputterPerProtonSpectrum(plasma.cusp.kTpKeV, plasma.cusp.kTaKeV, w.alphaFraction, settings.knobs.yieldMode) : null;
    const sp = useSheath ? sheath : beam;
    const thermal = (settings.thermalMode ?? 'flow') === 'flow' && extras.thermal && extras.thermal.length === map.kind.length ? extras.thermal : null;
    const grid = surfaceGrid(map.nLat, map.nLon);
    const n = grid.cells.length;
    const naSputter = new Float64Array(n), totalSputter = new Float64Array(n);
    const psd = new Float64Array(n), tempK = new Float64Array(n), tempEqK = new Float64Array(n);
    let naSputterRate = 0, psdRate = 0, psdCeilingRate = 0, mivRate = 0, peakErosionFlux = 0;
    const latProfile = { N: new Float64Array(map.nLat), S: new Float64Array(map.nLat) };
    grid.cells.forEach((cell, c) => {
        const A = cell.areaRM2 * R_CM * R_CM;
        const cosZ = cell.u[0];
        totalSputter[c] = map.flux[c] * sp.totalPerProton;
        naSputter[c] = map.flux[c] * sp.naPerProton;
        psd[c] = psdNaFlux(cosZ, orbit.rAU);
        tempEqK[c] = surfaceTemperatureK(cosZ, orbit.rAU);
        tempK[c] = thermal ? thermal[c] : tempEqK[c];
        naSputterRate += naSputter[c] * A;
        psdRate += psd[c] * A;
        psdCeilingRate += psdNaFluxPhotonLimited(cosZ, orbit.rAU) * A;
        if (cosZ > 0) mivRate += SOURCES.mivNaFlux * A;
        if (totalSputter[c] > peakErosionFlux) peakErosionFlux = totalSputter[c];
        latProfile[cell.lat >= 0 ? 'N' : 'S'][cell.i] += naSputter[c] * A;
    });
    const rad = radiationAccel(orbit.rAU, orbit.vrKms);
    // Loss cone of the busiest cusp line in each hemisphere (one trace each).
    const lossCone = { N: null, S: null };
    const model = buildModel({ pdynNPa: w.pdynNPa, imf: imfMSO(w, settings.knobs.sector), kPen: settings.knobs.kPen });
    for (const h of ['N', 'S']) {
        let best = -1, bc = -1;
        grid.cells.forEach((cell, c) => { if (map.kind[c] === 1 && (cell.lat >= 0) === (h === 'N') && map.flux[c] > best) { best = map.flux[c]; bc = c; } });
        if (bc >= 0) lossCone[h] = { ...lossConeAt(model, grid.cells[bc].u), lat: grid.cells[bc].lat, lon: grid.cells[bc].lon };
    }
    const Rbs = bowShockStandoff(map.Rss, w.Mms);
    const totalNa = naSputterRate + psdRate + mivRate;
    return {
        orbit, wind: w, sputter: sp, sputterBeam: beam, sputterSheath: sheath, plasma, lossCone, Rbs,
        ionEnergy: useSheath ? 'sheath' : 'beam',
        tempSource: thermal ? 'heat-flow' : 'instantaneous',
        cells: { naSputter, totalSputter, psd, tempK, tempEqK },
        latProfile,
        rates: {
            ions: map.rates,
            naSputter: naSputterRate, psd: psdRate, psdCeiling: psdCeilingRate, miv: mivRate,
            sputterShare: totalNa > 0 ? naSputterRate / totalNa : 0,
        },
        erosionPeakAPerYr: erosionAngstromPerYear(peakErosionFlux),
        exposed: map.areaKm2.N.exposed + map.areaKm2.S.exposed > 0,
        radiation: { accelMs2: rad.accel, parts: rad.parts },
        naLifetimeHr: photoionLifetimeHr(orbit.rAU),
        naEscape: { sputtered: thompsonEscapeFraction(22.98977, THOMPSON.UNaEv) },
        naFraction: TARGET.x.Na,
        measuredMeanRss: MAGNETOPAUSE.measuredMeanRss,
    };
}

/** Sputter cells for the Monte Carlo: Na rate per cell (atoms/s) and its direction. */
export function sputterSources(map, assembled) {
    const grid = surfaceGrid(map.nLat, map.nLon);
    const out = [];
    grid.cells.forEach((cell, c) => {
        const r = assembled.cells.naSputter[c] * cell.areaRM2 * R_CM * R_CM;
        if (r > 0) out.push({ u: cell.u, rate: r });
    });
    return out;
}

// js/exoplanet/history.js — a planet's life, from its star's disk to the far future (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-history.mjs` checks it.
//
// The orchestrator of the time simulation. It computes nothing of its own:
// it runs the history kernels in order and keeps the time line —
//
//   stellar.js    the star's luminosity, contracting then brightening
//   formation.js  the disk, the giant impacts, the magma ocean, the water ledger
//   evolution.js  plates drifting, mountains rising and wearing down, continents growing
//   carbon.js     the CO₂ thermostat against the brightening star
//   ebm.js        the climate at every step, with the planet's own ice
//   geology.js    the surface at any instant (`reliefFromState` + `finishGeology`)
//
// `runHistory` is a GENERATOR that yields progress (so a page can run it in
// slices without freezing and show how far it has got) and returns the
// history; `frameAt(h, tMyr)` reads any instant back. TIME is in Myr since
// the star formed. The present is the reader's planet as the page shows it
// (today's star, today's water, today's continental fraction — the history is
// CALIBRATED to land there); before it is a reconstruction, after it a
// PROJECTION, and every frame says which.
//
// THE HISTORY GROWS ITS OWN WORLD: it starts from the same seed, but plates
// that have moved for billions of years do not end where the snapshot's plates
// are drawn, so the coastlines of "today" in the history differ from the
// snapshot's. That is the honest result of letting the plates move.

import { luminosityHistory, xuvHistory } from './stellar.js';
import { orbitHistory } from './orbit.js';
import { bombardment, stampCraters, survivalMyr } from './impacts.js';
import { giantImpacts, waterRange, snowLineAU } from './accretion.js';
import { migrationHistory, resonances } from './migration.js';
import { assembly, magmaOcean, waterHistory, MAGMA, DISK } from './formation.js';
import { greenhouseLaw, outgassing, cycleStep, dryStep, P0_BAR } from './carbon.js';
import { solveEbm } from './ebm.js';
import { T_INTERNAL_K, ATMOSPHERES, GEOTHERMAL_W_M2 } from './model.js';
import { transportFor } from './ebm.js';
import { steamClimate, airColumn } from './steam.js';
import * as GEO from './geology.js';
import * as EV from './evolution.js';

// the runaway's time line: one step every 10 Myr for 400 Myr after the crossing
export const RUNAWAY_STEP_MYR = 10, RUNAWAY_WINDOW_MYR = 400;
export const HISTORY = { dtMyr: 20, snapEveryMyr: 100, landEveryMyr: 250, futureGyr: 2, width: 240, height: 120, ebmCells: 45 };

/**
 * @param {object} p
 *   luminosityNow, massSun, ageNowGyr   the star today
 *   S_now                                starlight today (× Earth's)
 *   runawayS                             the runaway-greenhouse limit for this star (× Earth's)
 *   periodDays, gravity, radiusEarth, solidSurface, tLockYears, obliquityDeg
 *   atm: { key, tau, openAlbedo, D, water (bool), tauEarth, tauVenus }
 *   geo: { seed, regime, gelNowM, continentalFraction, nPlates, nPlumes, clump, grain, latBias }
 *   waterMode 'calibrated' | 'forward', gelStartM
 */
export function* runHistory(p, cfg = {}) {
    const C = { ...HISTORY, ...cfg };
    const tNow = p.ageNowGyr * 1000;
    const K = historyKernels(p);
    const { star, S } = K;
    const tEnd = Math.min(star.tMs * 1000, tNow + C.futureGyr * 1000);
    const events = [];
    const ev = (tMyr, kind, text) => events.push({ tMyr, kind, text });
    const seed = p.geo.seed;

    // ── the opening act ──
    const asm = K.asm;
    ev(0, 'disk', 'The star is born inside a disk of gas and dust');
    migrationEvents(p, K.mig, ev);
    if (!p.solidSurface) {
        ev(asm.tAssemblyMyr, 'envelope', 'A core grabs a gas envelope before the disk disperses');
        ev(3, 'disk-gone', 'The gas disk is gone');
        const pts = [];
        for (let t = 0.1; t <= tEnd; t *= 1.15) pts.push(pointGas(t));
        if (pts[pts.length - 1].tMyr < tEnd) pts.push(pointGas(tEnd));
        return { kind: 'gas', tNowMyr: tNow, tEndMyr: tEnd, star, asm, events, points: pts, snapshots: [], migration: migrationPlain(K.mig, p) };
    }
    function pointGas(t) {
        const a = star.at(t / 1000);
        return { tMyr: t, L: a.L, S: S(t), phase: t < asm.tAssemblyMyr ? 'disk' : 'envelope', starPhase: a.phase, aAU: K.mig ? K.mig.aAt(t) : semiMajorAU(p) };
    }
    // the giant impacts with numbers (accretion.js): speeds, energies, melt, the water each brings
    const accretion = accretionOf(p, asm, K.mig?.aFormAU ?? null);
    for (const g of accretion.list) {
        const who = `${g.impactorEarth >= 0.1 ? sig(g.impactorEarth, 2) : sig(g.impactorEarth * 100, 2) + ' %'} ${g.impactorEarth >= 0.1 ? 'Earth masses' : 'of an Earth mass'}`;
        const what = `at ${sig(g.vImpKms, 2)} km/s (${fmtSci(g.energyJ)} J) melts ${Math.round(g.melt * 100)} % of the mantle — a magma ocean ${Math.round(g.magmaDepthKm)} km deep${g.fromOuter ? '; it came from beyond the snow line and brings water' : ''}`;
        ev(g.tMyr, 'impact', g.last ? `The last giant impact: ${who} ${what}` : `A giant impact: ${who} ${what}`);
    }
    const lastImpact = asm.impacts[asm.impacts.length - 1].tMyr;
    const magma = K.magma;
    const tSolid = magma.endMyr;
    ev(tSolid, 'solid', magma.type === 'I'
        ? 'The magma ocean freezes in a few Myr; the steam rains out'
        : 'The magma ocean stays molten ~100 Myr under a steam blanket above the runaway limit');
    if (star.tZams * 1000 < tEnd) ev(star.tZams * 1000, 'zams', 'The star settles onto the main sequence');
    yield { progress: 0.03, label: 'Formation' };

    // ── the geology: first crust, then plates through time ──
    const W = C.width, H = C.height;
    const geoBase = { seed, gravity: p.gravity, radiusEarth: p.radiusEarth, regime: p.geo.regime, nPlates: p.geo.nPlates, nPlumes: p.geo.nPlumes, continentClump: p.geo.clump, continentGrain: p.geo.grain, continentLatBias: p.geo.latBias, width: W, height: H };
    const fcFinal = p.geo.regime === 'mobile' ? (p.geo.continentalFraction ?? GEO.initialState(geoBase).fc) : 0;
    const geoO = { ...geoBase, continentalFraction: fcFinal * EV.GROWTH.startFraction };
    const st0 = GEO.initialState(geoO);
    const snapshots = [];
    let hist = null;
    if (p.geo.regime === 'mobile') {
        const r0 = GEO.reliefFromState(st0, geoO);
        hist = EV.startHistory(st0, { ageMyr: r0.age });
        hist.tMyr = tSolid;
        hist.nextReorgMyr += tSolid;
        snapshots.push(EV.snapshotOf(hist));
        const nSteps = Math.ceil((tEnd - tSolid) / C.dtMyr);
        let lastSnap = tSolid, lastReorg = 0;
        for (let i = 0; i < nSteps; i++) {
            const dt = Math.min(C.dtMyr, tEnd - hist.tMyr);
            if (dt <= 0) break;
            const tg = fcFinal * EV.growthFraction((hist.tMyr + dt) / 1000, p.ageNowGyr);
            EV.stepPlates(hist, dt, { targetFraction: tg });
            if (hist.stats.reorgs > lastReorg) { lastReorg = hist.stats.reorgs; ev(hist.tMyr, 'reorg', 'The plates reorganise: new boundaries, new directions'); }
            if (hist.tMyr - lastSnap >= C.snapEveryMyr - 1e-6 || i === nSteps - 1) { snapshots.push(EV.snapshotOf(hist)); lastSnap = hist.tMyr; }
            if (i % 5 === 4) yield { progress: 0.03 + 0.5 * (i + 1) / nSteps, label: `Plates · ${fmtAge(hist.tMyr)}` };
        }
    } else {
        snapshots.push({ tMyr: tSolid, stagnant: true });
    }

    // ── the climate time line ──
    const times = [];
    for (let t = tSolid; t < tSolid + 500 && t < tEnd; t += 25) times.push(t);
    for (let t = Math.ceil((tSolid + 500) / 100) * 100; t < tEnd; t += 100) times.push(t);
    if (!times.includes(tNow) && tNow > tSolid && tNow < tEnd) times.push(tNow);
    // the runaway: oceans boil into steam within one step, so the time line
    // steps every RUNAWAY_STEP_MYR from the first crossing (else the steam
    // phase lives inside one 100 Myr step and is never seen)
    if (p.atm.water) {
        for (let t = tSolid; t < tEnd; t += RUNAWAY_STEP_MYR) {
            if ((S(t) ?? 0) > p.runawayS) {
                // from the last step BELOW the limit, so no coarse step escapes water it never saw
                for (let u = Math.max(tSolid, Math.floor((t - RUNAWAY_STEP_MYR) / RUNAWAY_STEP_MYR) * RUNAWAY_STEP_MYR); u < Math.min(tEnd, t + RUNAWAY_WINDOW_MYR); u += RUNAWAY_STEP_MYR) times.push(u);
                break;
            }
        }
    }
    times.push(tEnd);
    times.sort((a, b) => a - b);
    for (let i = times.length - 1; i > 0; i--) if (times[i] - times[i - 1] < 1e-6) times.splice(i, 1);
    const water = waterHistory({
        times, solidMyr: tSolid, S: t => S(t) ?? 0, runawayS: p.runawayS, gravity: p.gravity,
        radiusEarth: p.radiusEarth, xuvRatio: K.xuv,
        gelNowM: p.geo.gelNowM, gelStartM: p.waterMode === 'accreted' ? accretion.gelM : p.gelStartM,
        mode: p.waterMode === 'accreted' ? 'forward' : (p.waterMode || 'calibrated'), nowMyr: tNow,
    });
    if (water.lostBeforeSolidM > 1) ev(tSolid, 'water-loss', `The steam atmosphere loses ${fmtOceans(water.lostBeforeSolidM)} of water to space before the magma freezes`);

    // land fraction for weathering, measured on the surface every landEveryMyr
    const landAt = [];
    const surfaceAt = (tMyr, gelM) => {
        const tect = tectonicsAt({ st0, geoO, snapshots, tSolid, regime: p.geo.regime }, tMyr);
        return GEO.finishGeology(tect, { gelM, erosionSteps: 0 }).stats;
    };
    for (let t = tSolid; t <= tEnd; t += C.landEveryMyr) {
        const st = surfaceAt(t, interp(times, water.at, t));
        landAt.push({ t, land: st.landFraction, ocean: st.oceanFraction, cont: st.continentalFraction });
        yield { progress: 0.53 + 0.17 * (t - tSolid) / (tEnd - tSolid), label: `Oceans · ${fmtAge(t)}` };
    }
    const landF = t => interpObj(landAt, t, 'land'), oceanF = t => interpObj(landAt, t, 'ocean'), contF = t => interpObj(landAt, t, 'cont');

    // carbon cycle: only for an Earth-like atmosphere with water and moving plates
    // (the thermostat needs rain on exposed rock and crust recycled to the mantle)
    const { carbonOn, law } = K;
    const points = [];
    // the opening act's points (no climate)
    for (let t = 0.1; t < tSolid; t *= 1.25) {
        const a = star.at(t / 1000);
        points.push({ tMyr: t, L: a.L, S: S(t), phase: t < lastImpact ? 'disk' : 'magma', starPhase: a.phase, massFraction: asm.massFraction(t), magmaK: magma.surfaceK(t), aAU: K.mig ? K.mig.aAt(t) : K.orbit.aAt(t), e: K.orbit.eAt(t) });
    }
    // a STARTING CONDITION the reader may set: begin frozen (a cold start)
    let prev = p.startCold ? { snowball: true, p: P0_BAR } : null, wasLocked = null, hadOcean = false, dried = false, prevRunaway = false, wasSteam = false;
    if (p.startCold) ev(tSolid, 'snowball', 'The planet starts frozen over (your starting condition)');
    // the orbit (orbit.js): a forced eccentricity is held; a free one is rounded off by the tides
    const orb = K.orbit;
    if (orb.mode === 'forced') ev(tSolid, 'orbit', `The orbit stays eccentric (e ${sig(p.e, 2)}): tides would round it off in ~${fmtSpan(orb.tauEMyr)}, so something — a sibling planet or an unseen companion — must keep pumping it`);
    else if (orb.mode === 'free' && orb.e0 > 1.2 * p.e) ev(tSolid, 'orbit', `The orbit starts more eccentric (e ${sig(orb.e0, 2)}, farther out on average and less lit); tides round it off over ~${fmtSpan(orb.tauEMyr)}`);
    let heatNoted = false;
    // THE AIR FOLLOWS WHAT IS IN IT (steam.js airColumn): the background gas
    // held, plus CO₂ beyond today's and any steam; the heat transport follows
    // the total pressure. With CO₂ at today's level this is the reader's air
    // exactly, and so is the transport (the identity the gate checks).
    // (inputs without a background pressure keep the fixed transport and report no pressure)
    const airKnown = p.atm.pressureBar != null && p.atm.mu > 0;
    const airFor = (pp, steamBar = 0) => airKnown ? airColumn({ bgBar: p.atm.pressureBar, bgMu: p.atm.mu, pCO2: carbonOn ? pp : null, pCO2Ref: P0_BAR, steamBar }) : null;
    // the CO₂ piles up on top of the reader's background gas (carbon.js accumulate)
    const bgBar = airKnown ? p.atm.pressureBar : 1;
    const transportOf = air => !air || (air.bar === p.atm.pressureBar && air.mu === p.atm.mu) ? p.atm.D : transportFor(air.bar, air.mu);
    for (let i = 0; i < times.length; i++) {
        const t = times[i];
        const a = star.at(t / 1000);
        if (a.L == null) break;
        const s = S(t);
        const locked = p.tLockYears != null && p.tLockYears < t * 1e6;
        const gelM = water.at[i];
        const hasWater = p.atm.water && gelM > 0;
        // tidal heating (orbit.js) is the synchronous-rotation formula: counted once the planet is locked
        const heatWm2 = locked ? K.orbit.heatWm2(t) : 0;
        const internalK = heatWm2 > 0 ? K.orbit.internalKAt(t) : T_INTERNAL_K;
        if (!heatNoted && heatWm2 > GEOTHERMAL_W_M2) { heatNoted = true; ev(t, 'tidal-heat', `Tides heat the interior with ${sig(heatWm2, 2)} W m⁻², more than Earth’s whole geothermal flow`); }
        const climate = (pp, start) => solveEbm({
            S: s, tau: law ? law.at(pp) : p.atm.tau, openAlbedo: p.atm.openAlbedo, water: hasWater, D: transportOf(airFor(pp)),
            locked, obliquityDeg: locked ? 0 : p.obliquityDeg, start, internalK, n: C.ebmCells,
        });
        let pt;
        // the steam atmosphere (steam.js): a thick column holds the surface near the window temperature
        const stm = p.atm.water && t > tSolid && gelM > 1 ? steamClimate({ S: s, runawayS: p.runawayS, gelM, gravity: p.gravity }) : null;
        const thick = !!stm?.thick;
        const dtStep = i ? t - times[i - 1] : 0;
        if (thick) {
            // no liquid water, no rain: nothing weathers, so CO₂ piles up as in the dry hothouse
            if (carbonOn) {
                const V = outgassing(t / 1000, p.gravity);
                const r = dryStep({ prev, V, dtMyr: prev?.dry ? dtStep : dtStep / 2, bgBar });
                prev = r;
                pt = { pCO2: r.p, tau: law.at(r.p), sol: null, snowball: false, V };
            } else {
                prev = { snowball: false };
                pt = { pCO2: null, tau: p.atm.tau, sol: null, snowball: false };
            }
        } else if (carbonOn && !hasWater && hadOcean) {
            // the dry hothouse: no rain, no weathering — CO₂ piles up (carbon.js dryStep)
            const V = outgassing(t / 1000, p.gravity);
            // the ocean ran out somewhere inside the step that first finds it gone: count half of it
            const r = dryStep({ prev, V, dtMyr: prev?.dry ? dtStep : dtStep / 2, bgBar });
            if (r.capped && !prev?.capped) ev(t, 'venus', 'The air holds as much CO₂ as Venus’s: the model stops adding more');
            prev = r;
            const tau = law.at(r.p);
            pt = { pCO2: r.p, tau, sol: climate(r.p, 'warm'), snowball: false, V, hothouse: true };
        } else if (carbonOn && hasWater) {
            const V = outgassing(t / 1000, p.gravity);
            // after a steam phase the climate starts again from the steady state (a hot start)
            const r = cycleStep({ climate, prev: prev?.dry ? null : prev, V, landFraction: landF(t), dtMyr: dtStep, bgBar });
            if (r.event === 'freeze') ev(t, 'snowball', 'The planet freezes over — a snowball');
            if (r.event === 'thaw') ev(t, 'thaw', 'Volcanic CO₂ piles up under the ice until it melts');
            prev = r;
            pt = { pCO2: r.p, tau: law.at(r.p), sol: r.sol, snowball: r.snowball, V };
        } else {
            const sol = climate(null, prev?.snowball ? 'cold' : 'warm');
            prev = { snowball: sol.snowball };
            pt = { pCO2: null, tau: p.atm.tau, sol, snowball: sol.snowball };
        }
        const runaway = s > p.runawayS;
        if (runaway && !prevRunaway && t > tSolid) ev(t, 'runaway', 'Starlight passes the runaway-greenhouse limit: oceans begin to boil away');
        prevRunaway = runaway;
        if (thick && !wasSteam) ev(t, 'steam', `The oceans boil into ${Math.round(stm.bar)} bar of steam: the surface heats to ~${Math.round(stm.surfaceK)} K`);
        if (wasSteam && !thick) ev(t, 'steam-end', gelM > 1 ? 'The steam thins below the limit it can hold: the climate returns to the energy-balance model' : 'The last of the steam is gone to space');
        wasSteam = thick;
        if (wasLocked === false && locked) ev(t, 'lock', 'Tides lock the planet: one side faces the star for good');
        wasLocked = locked;
        if (gelM > 1) { if (dried) { dried = false; ev(t, 'refill', 'Water returns: the mantle keeps degassing once the starlight falls below the runaway limit'); } hadOcean = true; }
        else if (hadOcean && !dried) { dried = true; ev(t, 'dry', carbonOn ? 'The last of the surface water is gone: with no rain to remove it, volcanic CO₂ starts to pile up' : 'The last of the surface water is gone'); }
        const air = airFor(pt.pCO2, thick ? stm.bar : 0);
        points.push({
            tMyr: t, L: a.L, S: s, phase: 'surface', starPhase: a.phase, future: t > tNow + 1e-6,
            meanK: thick ? stm.surfaceK : pt.sol.meanK, iceFraction: thick ? 0 : pt.sol.iceFraction, snowball: pt.snowball, pCO2: pt.pCO2, tau: pt.tau,
            gelM, landFraction: thick ? 1 : landF(t), oceanFraction: thick ? 0 : oceanF(t), contFraction: contF(t), locked, runaway,
            steam: thick, steamThin: !thick && !!stm, steamBar: thick ? stm.bar : 0,
            hothouse: !!pt.hothouse, pressureBar: air?.bar ?? null, mu: air?.mu ?? null, D: thick ? null : transportOf(airFor(pt.pCO2)),
            e: K.orbit.eAt(t), aAU: K.orbit.aAt(t), heatWm2, internalK,
        });
        yield { progress: 0.7 + 0.3 * (i + 1) / times.length, label: `Climate · ${fmtAge(t)}` };
    }
    // ── late impacts (impacts.js): a seeded bombardment from the frozen surface on ──
    const impacts = p.impacts === false ? null : lateImpacts(p, K, points, times, tSolid, tEnd, ev);
    events.sort((a, b) => a.tMyr - b.tMyr);
    return {
        kind: 'rocky', impacts, accretion, migration: migrationPlain(K.mig, p), tNowMyr: tNow, tEndMyr: tEnd, tSolidMyr: tSolid, star, asm, magma, water, times,
        carbonOn, law, events, points, snapshots, st0, geoO, regime: p.geo.regime, fcFinal,
        orbit: { mode: K.orbit.mode, tauEMyr: K.orbit.tauEMyr, e0: K.orbit.e0, eNow: p.e || 0 },
        evolutionStats: hist?.stats || null,
    };
}

/** The migration as plain data (samples for drawing; the function stays in the kernels). */
function migrationPlain(mig, p) {
    if (!mig) return null;
    return { aFormAU: mig.aFormAU, aNowAU: semiMajorAU(p), regime: mig.regime, capped: mig.capped, samples: mig.samples, snowLineAU: snowLineAU(p.luminosityNow),
        resonances: resonances([{ name: p.name || 'this planet', p: p.periodDays }, ...(p.neighbours || []).map(q => ({ name: q.name, p: q.periodDays }))]).filter(r => r.inner === (p.name || 'this planet') || r.outer === (p.name || 'this planet')) };
}

/** The migration's events: where it formed, and any resonance it sits in (an interpretation). */
function migrationEvents(p, mig, ev) {
    if (!mig) return;
    const snow = snowLineAU(p.luminosityNow), aNow = semiMajorAU(p);
    const side = mig.aFormAU >= snow ? `beyond the snow line (${sig(snow, 2)} AU) — icy, water-rich material` : `inside the snow line (${sig(snow, 2)} AU) — dry rock`;
    const moved = mig.aFormAU / aNow > 1.05;
    ev(0.1, 'formed', moved ? `It begins forming at ~${sig(mig.aFormAU, 2)} AU, ${side}${mig.capped ? ' (at the disk\'s edge: the model would start it farther out still)' : ''} (modelled)`
        : `It forms close to where it is today, ${side} (modelled)`);
    if (moved) ev(DISK.gasMyr, 'migrated', `The gas is gone: the planet has drifted in from ${sig(mig.aFormAU, 2)} AU to ${sig(aNow, 3)} AU (type ${mig.regime} migration, modelled)`);
    const me = p.name || 'this planet';
    for (const r of resonances([{ name: me, p: p.periodDays }, ...(p.neighbours || []).map(q => ({ name: q.name, p: q.periodDays }))])) {
        if (r.inner !== me && r.outer !== me) continue;
        ev(DISK.gasMyr, 'resonance', `Its period sits within ${sig(r.off * 100, 2)} % of a ${r.label} resonance with ${r.inner === me ? r.outer : r.inner} — likely captured while the two migrated (an interpretation of today's orbits)`);
    }
}

/**
 * The giant impacts with numbers and the water they deliver (accretion.js),
 * plus the spread of that water over other assemblies (plain data). The
 * planet's own material formed at `p.aFormAU` (migration.js) — today's orbit
 * when there is no migration.
 */
function accretionOf(p, asm, aFormAU) {
    const planet = { massEarth: p.massEarth ?? 1, radiusEarth: p.radiusEarth, aAU: semiMajorAU(p), starMassSun: p.massSun, luminositySun: p.luminosityNow };
    const g = giantImpacts({ asm, planet, aFormAU, seed: p.geo.seed });
    const range = waterRange({ assemblyOf: s => assembly({ periodDays: p.periodDays, seed: s, gasGiant: false }), planet, aFormAU, n: 120 });
    return { ...g, range };
}

/** The semi-major axis (AU) the inputs give, or from the period by Kepler III when absent. */
function semiMajorAU(p) {
    if (p.aAU > 0) return p.aAU;
    const yr = (p.periodDays || 365.25) / 365.25;
    return Math.cbrt((p.massSun || 1) * yr * yr);
}

/**
 * The seeded late bombardment (impacts.js) on this history's time line: the
 * water each impact finds is the surface water then (none under a steam
 * atmosphere — it is already in the air), the rain-out uses the starlight
 * then. Plain data. Adds the events a reader should find.
 */
function lateImpacts(p, K, points, times, tSolid, tEnd, ev) {
    const surf = points.filter(q => q.phase === 'surface');
    const waterAt = t => {
        let i = 0; while (i + 1 < surf.length && surf[i + 1].tMyr <= t) i++;
        const a = surf[i], b = surf[Math.min(i + 1, surf.length - 1)];
        if (!a || a.steam) return 0;
        const f = b.tMyr > a.tMyr ? Math.min(1, Math.max(0, (t - a.tMyr) / (b.tMyr - a.tMyr))) : 0;
        return (a.gelM ?? 0) + ((b.steam ? a.gelM : b.gelM) - a.gelM) * f;
    };
    const seed = p.impactSeed ?? p.geo.seed;
    const planet = { aAU: semiMajorAU(p), starMassSun: p.massSun, gravity: p.gravity, radiusEarth: p.radiusEarth };
    const b = bombardment({ seed, planet, tStart: tSolid, tEnd, steps: times, waterAt, sAt: K.S, runawayS: p.runawayS });
    const wet = !!p.atm?.water || surf.some(q => (q.gelM ?? 0) > 1);
    const out = {
        seed, listed: b.listed, counts: b.counts, expectedListed: b.expectedListed, focus: b.focus,
        vImpactKms: b.enc.vImpactKms, vInfKms: b.enc.vInfKms, gravity: p.gravity, survivalMyr: survivalMyr({ regime: p.geo.regime, wet }),
    };
    const L = b.listed;
    const boils = L.filter(x => x.boiledAll);
    const km = x => x.impactorKm >= 10 ? Math.round(x.impactorKm) : x.impactorKm.toPrecision(2);
    const rain = y => !Number.isFinite(y) ? 'it stays in the air (above the runaway limit)' : `it rains back out over ~${fmtSpan(y / 1e6)}`;
    if (boils.length) {
        ev(boils[0].tMyr, 'impact-boil', `A ${km(boils[0])} km impactor boils the whole ocean; ${rain(boils[0].rainYears)} (modelled)`);
        if (boils.length > 1) ev(boils[boils.length - 1].tMyr, 'impact-boil', `The last ocean-boiling impact (${boils.length} in all): a ${km(boils[boils.length - 1])} km body`);
    }
    if (L.length) {
        const big = L.reduce((m, x) => (x.energyJ > m.energyJ ? x : m), L[0]);
        if (!big.boiledAll) ev(big.tMyr, 'impact-big', `The largest late impact: a ${km(big)} km body leaves a ${Math.round(big.craterKm)} km basin`);
        const past = L.filter(x => x.tMyr <= p.ageNowGyr * 1000);
        if (past.length) ev(past[past.length - 1].tMyr, 'impact-last', `The last basin-sized impact before today (${past.length} since the surface froze, at the rate the Moon recorded)`);
    }
    return out;
}

/** A crater list's survivors on the relief at tMyr (impacts.js stampCraters), in place. */
export function applyCraters(h, tect, tMyr) {
    const im = h.impacts;
    if (!im?.listed?.length) return tect;
    const elev = Float64Array.from(tect.elev);
    const radiusKm = (tect.R ?? GEO.R_EARTH_KM);
    const n = stampCraters(elev, tect.grid, radiusKm, im.listed, tMyr, im.gravity, im.survivalMyr);
    return n ? { ...tect, elev } : tect;
}

/**
 * The kernels a history is built on that carry FUNCTIONS (the star's
 * luminosity track, the assembly curve, the magma ocean's cooling, the CO₂
 * law). They are built from the inputs alone and are deterministic (the
 * impacts come from the seed), so `runHistory` builds them HERE and a history
 * shipped from a Web Worker (`toPlain`, which drops them so it can be
 * structured-cloned) gets the very same ones back with `fromPlain`.
 * A LIGHT plain (`{ light: true }`, what the worker posts) also leaves the
 * plate snapshots and the starting state behind — ~23 MB for Earth — and the
 * page asks the worker for each frame's relief (`reliefAt`) instead.
 */
export function historyKernels(p) {
    const star = luminosityHistory({ massSun: p.massSun, luminosityNow: p.luminosityNow, ageNowGyr: p.ageNowGyr });
    // the orbit through time (orbit.js): a circular one has fluxFactor ≡ 1, so S is the old law exactly
    const orbit = orbitHistory({ aAU: p.aAU, e: p.e || 0, starMassSun: p.massSun, mE: p.massEarth, rE: p.radiusEarth, solidSurface: p.solidSurface, tNowMyr: p.ageNowGyr * 1000 });
    const asm = assembly({ periodDays: p.periodDays, seed: p.geo.seed, gasGiant: !p.solidSurface });
    // where it formed and how it drifted in (migration.js): integrated BACKWARD from today's orbit, so it ends there
    const aNow = semiMajorAU(p);
    const mig = p.migration === false || !(p.massEarth > 0) ? null
        : migrationHistory({ aNowAU: aNow, massEarthAt: t => p.massEarth * asm.massFraction(t), starMassSun: p.massSun, luminositySun: p.luminosityNow });
    const migFactor = tMyr => (mig && tMyr < DISK.gasMyr ? (aNow / mig.aAt(tMyr)) ** 2 : 1);
    const S = tMyr => { const a = star.at(tMyr / 1000); return a.L == null ? null : p.S_now * a.L / p.luminosityNow * orbit.fluxFactor(tMyr) * migFactor(tMyr); };
    const xuvStar = xuvHistory({ massSun: p.massSun, luminosityNow: p.luminosityNow, ageNowGyr: p.ageNowGyr });
    const xuv = tMyr => xuvStar.ratioAt(tMyr / 1000) ?? 0;
    if (!p.solidSurface) return { star, S, xuv, xuvSatGyr: xuvStar.tSatGyr, orbit, mig, asm, magma: null, law: null, carbonOn: false };
    const lastImpact = asm.impacts[asm.impacts.length - 1].tMyr;
    const magma = magmaOcean({ tImpactMyr: lastImpact, S, runawayS: p.runawayS });
    // carbon cycle: only for an Earth-like atmosphere with water and moving plates
    // (the thermostat needs rain on exposed rock and crust recycled to the mantle)
    const carbonOn = p.atm.key === 'earth' && !!p.atm.water && p.geo.regime === 'mobile';
    const law = carbonOn ? greenhouseLaw(p.atm.tauEarth, p.atm.tauVenus) : null;
    return { star, S, xuv, xuvSatGyr: xuvStar.tSatGyr, orbit, mig, asm, magma, law, carbonOn };
}

/**
 * A history with its function-bearing kernels removed, so it can cross a
 * Worker boundary (structured clone); everything else — the time line, the
 * events, the plate snapshots, the starting state — is data and goes as is.
 */
export function toPlain(h, { light = false } = {}) {
    const out = { ...h, plain: true, star: null, magma: null, law: null };
    if (h.st0) { const { cellArea, ...grid } = h.st0.grid; out.st0 = light ? { grid } : { ...h.st0, grid }; }
    // LIGHT: the plate snapshots stay where the relief is made (the worker);
    // the page keeps only their times (for `reliefKey`) and the grid.
    out.snapTimes = (h.snapshots || []).map(s => s.tMyr);
    if (light) { out.snapshots = null; out.remoteRelief = true; }
    out.asm = { tAssemblyMyr: h.asm.tAssemblyMyr, impacts: h.asm.impacts, gasGiant: h.asm.gasGiant };
    return out;
}

/** The typed-array buffers in a plain history, to hand over without copying. */
export function transferList(plain) {
    const seen = new Set();
    const walk = (v, depth) => {
        if (!v || typeof v !== 'object' || depth > 6) return;
        if (ArrayBuffer.isView(v)) { seen.add(v.buffer); return; }
        for (const k in v) walk(v[k], depth + 1);
    };
    walk(plain.snapshots, 0);
    walk(plain.st0, 0);
    return [...seen];
}

/** Rebuild a history posted by `toPlain` with the kernels its inputs give. */
export function fromPlain(plain, p) {
    if (!plain?.plain) return plain;
    const K = historyKernels(p);
    const h = { ...plain, star: K.star, asm: K.asm, magma: K.magma, law: K.law };
    if (h.st0) h.st0 = { ...h.st0, grid: { ...h.st0.grid, cellArea: GEO.cellAreaOf(h.st0.grid.area, h.st0.grid.width) } };
    delete h.plain;
    return h;
}

/** The geology state at an instant: the latest snapshot at or before it. */
export function tectonicsAt(h, tMyr) {
    const { st0, geoO, snapshots, tSolid, regime } = h;
    if (regime !== 'mobile') {
        const age = Math.max(0, tMyr - (tSolid ?? h.tSolidMyr));
        return GEO.reliefFromState(st0, { ...geoO, stagnantAgeMyr: Math.max(1, age) });
    }
    let snap = snapshots[0];
    for (const s of snapshots) if (s.tMyr <= tMyr + 1e-6) snap = s;
    const st = EV.stateFromSnapshot(st0, snap);
    const tect = GEO.reliefFromState(st, geoO, st.carried);
    tect.snapshotMyr = snap.tMyr;
    return tect;
}

/**
 * THE FRAME RELIEF — the surface drawn at one instant: the plates as they
 * stood (`tectonicsAt`, ~100 ms, so cached per tectonic KEY) under that
 * instant's water (`finishGeology`, a few ms, no erosion). ONE function
 * whether the page or the history worker runs it, so a relief shipped from
 * the worker is the one the page would have made (gated).
 *
 * The key is deterministic: a mobile lid is the latest snapshot at or before
 * the instant; a stagnant lid's continuous age is bucketed to 100 Myr and the
 * relief is built at the BUCKET's age (not at whichever instant asked first),
 * so the same key always means the same surface. Water is rounded to 1 m.
 */
export function reliefKey(h, tMyr, gelM) {
    let tk;
    if (h.regime === 'mobile') {
        const times = h.snapTimes || h.snapshots.map(s => s.tMyr);
        tk = times[0];
        for (const t of times) if (t <= tMyr + 1e-6) tk = t;
    } else tk = 100 * Math.round(tMyr / 100);
    return { tectKey: tk, gelM: Math.max(0, Math.round(gelM || 0)), key: `${tk}|${Math.max(0, Math.round(gelM || 0))}` };
}

export function reliefAt(h, tMyr, gelM, cache = null) {
    const k = reliefKey(h, tMyr, gelM);
    let tect = cache?.get(k.tectKey);
    if (!tect) {
        tect = tectonicsAt(h, h.regime === 'mobile' ? k.tectKey : Math.max(k.tectKey, h.tSolidMyr));
        if (cache) { cache.set(k.tectKey, tect); if (cache.size > 4) cache.delete(cache.keys().next().value); }
    }
    // the craters still visible at the key's own time (so a key always means one surface)
    const geo = GEO.finishGeology(applyCraters(h, tect, k.tectKey), { gelM: k.gelM, erosionSteps: 0 });
    geo.reliefKey = k.key;
    return geo;
}

/** A relief without its grid (the grid carries a function and is the same every frame). */
export function reliefToPlain(geo) {
    const { grid, ...rest } = geo;
    return rest;
}

/** Re-attach the grid the page already holds (`h.st0.grid` after `fromPlain`). */
export function reliefFromPlain(plain, grid) {
    return { ...plain, grid };
}

/** The time line read at one instant (linear in time between points). */
export function frameAt(h, tMyr) {
    const t = Math.min(Math.max(tMyr, 0.1), h.tEndMyr);
    const pts = h.points;
    let i = 0;
    while (i < pts.length - 1 && pts[i + 1].tMyr <= t) i++;
    const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    const f = b.tMyr > a.tMyr ? Math.min(1, Math.max(0, (t - a.tMyr) / (b.tMyr - a.tMyr))) : 0;
    const lerp = k => (a[k] == null || b[k] == null ? (a[k] ?? null) : a[k] + (b[k] - a[k]) * f);
    const star = h.star.at(t / 1000);
    const phase = h.kind === 'gas' ? (t < h.asm.tAssemblyMyr ? 'disk' : 'envelope')
        : t < h.asm.impacts[h.asm.impacts.length - 1].tMyr ? 'disk' : t < h.tSolidMyr ? 'magma' : 'surface';
    const mf = h.kind === 'gas' ? 1 : h.asm.massFraction(t);
    const tA = h.asm.tAssemblyMyr;
    const gas = Math.max(0, 1 - t / DISK.gasMyr);
    const dust = t < tA ? 0.35 + 0.65 * (1 - mf) : Math.exp(-(t - tA) / Math.max(tA, 1));
    const out = {
        tMyr: t, phase, future: t > h.tNowMyr + 1e-6, past: t < h.tNowMyr - 1e-6,
        L: star.L, starPhase: star.phase, S: lerp('S'),
        // the star's radius at that age, its temperature held (stellar.js)
        starRadiusFactor: star.L != null ? Math.sqrt(star.L / h.star.at(h.tNowMyr / 1000).L) : null,
        massFraction: mf,
        aAU: lerp('aAU'), e: lerp('e'),
        // a rocky body's radius goes as M^(1/3.7) (model.js rockyRadius)
        radiusFraction: Math.max(0.08, mf) ** (1 / 3.7),
        disk: gas > 0.01 || dust > 0.02 ? { gas, dust: Math.min(1, dust) } : null,
        flash: h.kind === 'gas' ? null : h.asm.impacts.find(im => t >= im.tMyr && t - im.tMyr < Math.max(0.04 * im.tMyr, 0.05)) || null,
    };
    // the latest giant impact so far (accretion.js), for the opening act's readout
    if (h.accretion?.list?.length) {
        let g = null; for (const x of h.accretion.list) if (x.tMyr <= t) g = x;
        out.giantImpact = g;
        // an impact happening NOW (the flash window): its incoming path is drawn (trajectory.js)
        if (g && t - g.tMyr < Math.max(0.04 * g.tMyr, 0.05)) out.impactNow = { kind: 'giant', tMyr: g.tMyr, vInfKms: g.vInfKms, vImpKms: g.vImpKms, angleDeg: g.angleDeg, contactRadiusP: g.contactRadiusP, impactorEarth: g.impactorEarth };
    }
    const LL = h.impacts?.listed;
    if (!out.impactNow && LL?.length) {
        let lo = 0, hi = LL.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (LL[m].tMyr <= t) lo = m + 1; else hi = m; }
        const x = LL[lo - 1];
        if (x && t - x.tMyr <= 0.01 * t) out.impactNow = { kind: 'late', tMyr: x.tMyr, vInfKms: h.impacts.vInfKms, vImpKms: x.speedKms, angleDeg: x.angleDeg, contactRadiusP: 1, impactorKm: x.impactorKm };
    }
    if (phase === 'magma') out.magmaK = h.magma.surfaceK(t);
    if (phase === 'surface') {
        // the climate fields at the point at or before t (they are states, not blends)
        const c = pts[f > 0.5 && b.phase === 'surface' ? Math.min(i + 1, pts.length - 1) : i];
        Object.assign(out, {
            meanK: lerp('meanK'), iceFraction: lerp('iceFraction'), pCO2: lerp('pCO2'), tau: lerp('tau'), gelM: lerp('gelM'),
            landFraction: lerp('landFraction'), oceanFraction: lerp('oceanFraction'), contFraction: lerp('contFraction'),
            snowball: !!c.snowball, locked: !!c.locked, runaway: !!c.runaway, steam: !!c.steam, steamThin: !!c.steamThin, hothouse: !!c.hothouse,
            // the air: a state like the flags (a steam column does not blend into dry air)
            pressureBar: c.pressureBar ?? null, mu: c.mu ?? null, steamBar: c.steamBar ?? 0, D: c.D ?? null,
            // the orbit then (orbit.js): e and a blend, the heat follows them
            e: lerp('e'), aAU: lerp('aAU'), heatWm2: lerp('heatWm2'), internalK: lerp('internalK'),
            orbitMoves: h.orbit?.mode === 'free' || h.orbit?.mode === 'forced',
        });
        if (c.steam) out.meanK = c.meanK;
        // the bombardment so far (impacts.js): the latest large impact and how many there have been
        const L = h.impacts?.listed;
        if (L?.length) {
            let lo = 0, hi = L.length;
            while (lo < hi) { const m = (lo + hi) >> 1; if (L[m].tMyr <= t) lo = m + 1; else hi = m; }
            out.impactsSoFar = lo;
            if (lo > 0) {
                const x = L[lo - 1];
                out.lastImpact = { ageMyr: t - x.tMyr, impactorKm: x.impactorKm, craterKm: x.craterKm, speedKms: x.speedKms, energyJ: x.energyJ, boiledM: x.boiledM, boiledAll: x.boiledAll, rainYears: x.rainYears };
            }
        }
    }
    return out;
}

/**
 * The time axis every view of the history shares: LOGARITHMIC through the
 * opening act (0.1 Myr to `tSplit`, the first 30 %), LINEAR after it — a
 * disk lasts a few Myr and a planet billions of years, and one linear axis
 * would give the disk a single pixel. u ∈ [0, 1].
 */
export function timeAxis(h) {
    const t0 = 0.1, tEnd = h.tEndMyr;
    const tSplit = Math.min(Math.max((h.tSolidMyr ?? h.asm.tAssemblyMyr) * 2, 50), tEnd / 4);
    const uSplit = 0.3;
    const toU = t => t <= tSplit ? uSplit * Math.log(Math.max(t, t0) / t0) / Math.log(tSplit / t0) : uSplit + (1 - uSplit) * (t - tSplit) / (tEnd - tSplit);
    const fromU = u => u <= uSplit ? t0 * (tSplit / t0) ** (u / uSplit) : tSplit + (u - uSplit) / (1 - uSplit) * (tEnd - tSplit);
    return { toU, fromU, tSplit, uSplit, t0, tEnd };
}

/**
 * The history's inputs from one assessment (model.js `assessPlanet`) and the
 * page's geology choices. Pure: it only reads the assessment.
 */
export function historyInputs(r, g) {
    const preset = r.atmosphere.preset;
    return {
        luminosityNow: r.star.luminositySun, massSun: r.star.massSun, ageNowGyr: r.rotation.ageGyrUsed,
        S_now: r.light.S, runawayS: r.light.hz?.seff?.runaway ?? Infinity, periodDays: r.orbit.periodDays,
        aAU: r.orbit.aAU, e: r.orbit.e || 0, massEarth: r.size.mE,
        gravity: r.size.gravity, radiusEarth: r.size.rE, solidSurface: r.climate.solidSurface,
        // when the tides lock it: the model's time, or from the start / never when the reader forced it
        tLockYears: r.rotation.locked === r.rotation.lockedModel ? r.rotation.tLockYears : r.rotation.locked ? 0 : null,
        obliquityDeg: r.climate.obliquityDeg || 0,
        atm: {
            key: r.atmosphere.key, tau: r.atmosphere.tau, openAlbedo: r.climate.ebm?.openAlbedo ?? r.atmosphere.albedo,
            D: g.backgroundBar != null ? transportFor(g.backgroundBar, preset.mu || 29) : r.climate.ebm?.D ?? transportFor(r.atmosphere.pressureBar || 0, preset.mu || 29),
            water: r.atmosphere.water !== 'none',
            // the background gas the history holds (a starting condition the reader may set)
            pressureBar: g.backgroundBar ?? (r.atmosphere.pressureBar || 0), mu: preset.mu || 29,
            tauEarth: ATMOSPHERES.earth.tau, tauVenus: ATMOSPHERES.venus.tau,
        },
        geo: { seed: g.seed, regime: g.regime, gelNowM: g.gelNowM, continentalFraction: g.continentalFraction ?? null, nPlates: g.nPlates, nPlumes: g.nPlumes, clump: g.clump, grain: g.grain, latBias: g.latBias },
        waterMode: g.waterMode || 'calibrated', gelStartM: g.gelStartM ?? null,
        startCold: !!g.startCold,
        impacts: g.impacts !== false, impactSeed: g.impactSeed ?? null,
        migration: g.migration !== false, name: g.name ?? null, neighbours: g.neighbours || [],
    };
}

// ── small helpers ──
function interp(xs, ys, x) {
    if (x <= xs[0]) return ys[0];
    for (let i = 0; i < xs.length - 1; i++) if (x <= xs[i + 1]) { const f = (x - xs[i]) / (xs[i + 1] - xs[i] || 1); return ys[i] + (ys[i + 1] - ys[i]) * f; }
    return ys[ys.length - 1];
}
function interpObj(arr, x, k) {
    if (!arr.length) return 0;
    if (x <= arr[0].t) return arr[0][k];
    for (let i = 0; i < arr.length - 1; i++) if (x <= arr[i + 1].t) { const f = (x - arr[i].t) / (arr[i + 1].t - arr[i].t || 1); return arr[i][k] + (arr[i + 1][k] - arr[i][k]) * f; }
    return arr[arr.length - 1][k];
}
export function fmtAge(tMyr) {
    if (tMyr < 0.001) return 'the star’s birth';
    if (tMyr < 0.001) return `${Math.max(1, Math.round(tMyr * 1e6)).toLocaleString('en-US')} years`;
    if (tMyr < 1) return `${Math.round(tMyr * 1000).toLocaleString('en-US')} thousand years`;
    if (tMyr < 1000) return `${tMyr < 10 ? tMyr.toFixed(1) : Math.round(tMyr)} million years`;
    return `${(tMyr / 1000).toFixed(tMyr < 10000 ? 2 : 1)} billion years`;
}
/** a span of time (Myr) in words: a duration, not an age */
export function fmtSpan(tMyr) {
    if (!(tMyr > 0)) return '—';
    if (tMyr >= 1e6) return 'far longer than the age of the universe';
    if (tMyr < 0.001) return `${Math.max(1, Math.round(tMyr * 1e6)).toLocaleString('en-US')} years`;
    if (tMyr < 1) return `${Math.round(tMyr * 1000).toLocaleString('en-US')} thousand years`;
    if (tMyr < 1000) return `${tMyr < 10 ? tMyr.toFixed(1) : Math.round(tMyr)} million years`;
    return `${(tMyr / 1000).toFixed(tMyr < 10000 ? 1 : 0)} billion years`;
}
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
/** 1.9×10³¹ style. */
export function fmtSci(x, n = 2) {
    if (!(x > 0)) return '0';
    const e = Math.floor(Math.log10(x)), m = x / 10 ** e;
    return `${sig(m, n)}×10${String(e).split('').map(c => SUP[c]).join('')}`;
}
function sig(x, n) { return Number(x).toPrecision(n).replace(/\.?0+$/, m => m.includes('.') ? '' : m); }
export function fmtOceans(m) { const o = m / GEO.EARTH_GEL_M; return o < 0.1 ? `${Math.round(m)} m` : `${o < 10 ? o.toFixed(1) : Math.round(o)} Earth oceans`; }
export { MAGMA, P0_BAR };

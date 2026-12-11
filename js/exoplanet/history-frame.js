// js/exoplanet/history-frame.js — one frame of a planet's history, ready to draw.
//
// PURE. The ONE place a history frame becomes what the stage draws: the
// reader's planet at that age (`assessWith` — model.js `assessPlanet` with
// the star's radius then and the history's greenhouse, water, rotation and
// climate start), its surface (history.js `reliefAt`, supplied by the
// caller so the expensive tectonic state can be cached where the history
// lives), the lapse-adjusted temperature (geology.js `lapseAdjust`) and the
// textures the shaders read (geology.js `geologyTextures`, model.js
// `temperatureTexture`).
//
// It runs in the history's Web Worker (js/exoplanet/history-worker.js) and,
// where there is none, on the page — the SAME function either way, so a
// frame drawn from the worker is the frame the page would have made (gated
// in tests/exoplanet-history.mjs). Its result is PLAIN: `frameToPlain`
// drops the climate's `tempAt` (a closure; the stage never reads it) and
// lists the texture buffers to transfer.
//
// The page builds `base` once per history (`assessBase` there): the planet
// and star as the reader set them, the model options, and the flags the
// readouts print. A history is dropped whenever any of those change, so
// one `base` serves every frame of it.

import * as M from './model.js';
import * as GEO from './geology.js';
import * as HI from './history.js';
import { incomingConic, migrationSpiral, epochOrbit } from './trajectory.js';

/** The planet as model.js assesses it, with a history frame's overrides (or none). */
export function assessWith(base, ov = null) {
    let star = base.star;
    if (ov?.starRadiusFactor) {
        // the star at another age: its radius then, temperature and mass held (history.js)
        const rs = M.resolveStar(base.star);
        star = { ...base.star, massSun: rs.massSun, radiusSun: rs.radiusSun * ov.starRadiusFactor };
    }
    const opts = { ...base.opts };
    if (ov) {
        if (ov.tau != null) opts.tau = ov.tau;
        if (ov.water) opts.water = ov.water;
        if (ov.locked != null) opts.locked = ov.locked;
        if (ov.start) opts.climateStart = ov.start;
        // the air the history says was there: pressure and mean molecular mass (steam.js airColumn)
        if (ov.pressureBar != null) opts.pressureBar = ov.pressureBar;
        if (ov.mu != null) opts.mu = ov.mu;
        // the orbit then (orbit.js): tides change a and e at fixed angular momentum, and heat the interior
        if (ov.internalK != null) opts.internalK = ov.internalK;
    }
    const planet = { ...base.planet };
    if (ov?.aAU != null) { planet.aAU = ov.aAU; planet.e = ov.e ?? planet.e; }
    const r = M.assessPlanet(planet, star, opts);
    r.whatIf = base.whatIf;
    r.tuned = base.tuned;
    r.obliquityKnown = base.obliquityKnown;
    return r;
}

/** The surface water a frame's relief is drawn with: none under a steam atmosphere (the ocean is in the air). */
export const reliefGel = f => (f.steam ? 0 : f.gelM);

/** A frame's overrides: what the history says that differs from the reader's planet. */
export function frameOverrides(h, f, inputs) {
    const surface = f.phase === 'surface';
    // in a steam atmosphere the ocean is in the air: no surface water
    const water = surface && !f.steam && f.gelM > 0.5 && inputs.atm.water ? 'seas' : 'none';
    return {
        starRadiusFactor: f.starRadiusFactor ?? 1, tau: surface ? f.tau : null, water, locked: surface ? f.locked : null, start: f.snowball ? 'cold' : 'warm',
        pressureBar: surface && f.pressureBar != null ? f.pressureBar : null, mu: surface && f.mu != null ? f.mu : null,
        // only an orbit the tides actually change overrides the reader's (a circular one is the planet as given)
        aAU: f.orbitMoves ? f.aAU : null, e: f.orbitMoves ? f.e : null, internalK: surface && f.heatWm2 > 0 ? f.internalK : null,
    };
}

/**
 * Everything the stage needs for the frame at `tMyr`.
 * `reliefFor(tMyr, gelM)` returns the surface (history.js `reliefAt`, cached
 * by the caller) — asked only for a rocky planet's surface phase.
 */
/**
 * What the stage draws of the planet's dynamics at this instant (trajectory.js):
 * the orbit's size and shape relative to the one drawn, the migration track
 * so far (in the gas era), and the incoming path of an impact happening now.
 * Plain data, in the stage's units (the drawn orbit's semi-major axis = 1; the
 * conic in PLANET radii).
 */
export function epochDynamics(h, f, r) {
    const out = { draw: epochOrbit(f.aAU, f.e, r.orbit.aAU, r.orbit.e), migration: null, trajectory: null };
    const m = h.migration;
    if (m && (f.phase === 'disk' || f.phase === 'envelope') && m.aFormAU / m.aNowAU > 1.05) {
        const samples = m.samples.filter(q => q.tMyr <= f.tMyr);
        if (samples.length && f.aAU != null) samples.push({ tMyr: f.tMyr, aAU: f.aAU });
        out.migration = { formK: m.aFormAU / r.orbit.aAU, snowK: m.snowLineAU / r.orbit.aAU, spiral: samples.length > 1 ? migrationSpiral(samples, r.orbit.aAU) : [] };
    }
    if (f.impactNow) {
        const c = incomingConic({ ...f.impactNow, reach: 60 });          // 60 contact radii: long enough to read at system scale
        out.trajectory = { kind: f.impactNow.kind, e: c.e, points: c.points.map(q => ({ x: q.x * f.impactNow.contactRadiusP, y: q.y * f.impactNow.contactRadiusP })) };
    }
    return out;
}

export function frameBundle(h, tMyr, base, inputs, reliefFor) {
    const f = HI.frameAt(h, tMyr);
    const ov = frameOverrides(h, f, inputs);
    const r = assessWith(base, ov);
    const epoch = { disk: f.disk, radiusFactor: h.kind === 'rocky' ? f.radiusFraction : 1, flashKey: f.flash ? f.flash.tMyr : f.impactNow ? f.impactNow.tMyr : null, hideOthers: f.phase === 'disk' };
    const out = { tMyr: f.tMyr, ok: !!r.ok, r, tex: null, geo: null, reliefKey: null, epoch };
    if (!r.ok) return out;
    Object.assign(epoch, epochDynamics(h, f, r));
    const surface = f.phase === 'surface';
    let tempAt = r.climate.tempAt;
    if (h.kind === 'rocky' && !surface) {
        // between impacts the embryo is drawn at the solidus (schematic): molten, not white-hot
        const hot = f.phase === 'magma' ? f.magmaK : HI.MAGMA.solidusK;
        tempAt = () => hot;
    }
    if (h.kind === 'rocky' && surface && f.steam) {
        // a thick steam atmosphere: the deep, hot air evens the surface out — drawn uniform (steam.js)
        const hot = f.meanK;
        tempAt = () => hot;
        // and its air is steam: drawn with a white haze (display only)
        out.r = r.atmosphere ? { ...r, atmosphere: { ...r.atmosphere, preset: { ...r.atmosphere.preset, haze: 'steam' } } } : r;
    }
    if (h.kind === 'rocky' && surface) {
        const geo = reliefFor(f.tMyr, reliefGel(f));
        if (geo) {
            const lapse = GEO.lapseRate({ gravity: r.size.gravity, pressureBar: r.atmosphere.pressureBar, mu: r.atmosphere.mu, water: ov.water !== 'none' });
            const base = tempAt;
            tempAt = f.steam ? base : GEO.lapseAdjust(r.climate.tempAt, geo, lapse.kPerKm);
            out.geo = {
                tex: GEO.geologyTextures(geo, (lat, lon) => M.surfaceClass(tempAt(lat, lon), r.climate.boilK)),
                rivers: [],
                hasOcean: geo.seaKm != null && geo.stats.oceanFraction > 0,
            };
            out.reliefKey = geo.reliefKey ?? null;
        }
    }
    out.tex = M.temperatureTexture({ tempAt, boilK: r.climate.boilK, solidSurface: r.climate.solidSurface, width: 256, height: 128 });
    return out;
}

/** A deep copy without functions (typed arrays kept as they are). */
export function stripFunctions(v) {
    if (typeof v === 'function') return undefined;
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (Array.isArray(v)) return v.map(stripFunctions);
    const o = {};
    for (const k of Object.keys(v)) { const x = stripFunctions(v[k]); if (x !== undefined) o[k] = x; }
    return o;
}

/** The bundle as structured-clone-safe data, and the buffers it may hand over. */
export function frameToPlain(b) {
    const plain = { ...b, r: stripFunctions(b.r) };
    const transfer = [];
    if (b.tex) transfer.push(b.tex.data.buffer);
    if (b.geo) transfer.push(b.geo.tex.data.buffer, b.geo.tex.elevKm.buffer);
    return { plain, transfer };
}

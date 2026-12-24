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
import * as TR from './transit.js';
import { ICE } from './ebm.js';
import * as GEO from './geology.js';
import * as HI from './history.js';
import * as HV from './history-view.js';
import * as HF from './history-frame.js';
import * as SK from './star.js';
import * as SE from './seasons.js';
import * as WX from './weather.js';
import * as HB from './habitat.js';
import * as BI from './biomes.js';
import * as SKY from './sky.js';
import { mountSkyView } from './sky-view.js';
import * as DZ from './designer.js';

const $ = id => document.getElementById(id);
const S = {
    cat: null, planet: null, display: null, result: null, stage: null,
    opts: { atmosphere: 'auto', water: 'auto', albedo: null, tau: null, epsilon: null, pressureBar: null, locked: 'auto', climateModel: 'ebm', obliquityDeg: null, climateStart: 'warm', dayHours: null },
    scale: { a: 1, m: 1, r: 1 },
    swap: { id: null, mode: 'sunlight' },     // S3 · another star in the planet's place (what-if)
    geoOpts: { world: 'auto', regime: 'auto', gelM: null, continentalFraction: null, seed: null, nPlates: null, nPlumes: null, clump: 0, grain: 1, latBias: 0 },
    geo: null, tect: null, tectKey: '', finKey: '', lastInput: 0,
    design: null, designId: null, designOrigin: null, designSaved: null, saved: [], anchors: [],
};
window.__exo = S;
// The what-if "life like Earth's" switch (biomes.js). OFF unless the reader turns it on or a link carries ?life=1.
const _q0 = new URL(location.href).searchParams;
const LIFE = { on: _q0.get('life') === '1', band: _q0.get('lifeband') === 'wide' ? 'wide' : 'par' };
function lifeUrl() {
    const u = new URL(location.href), had = u.searchParams.get('life'), hadB = u.searchParams.get('lifeband');
    const want = LIFE.on ? '1' : null, wantB = LIFE.on && LIFE.band === 'wide' ? 'wide' : null;
    if (had === want && hadB === wantB) return;
    if (want) u.searchParams.set('life', want); else u.searchParams.delete('life');
    if (wantB) u.searchParams.set('lifeband', wantB); else u.searchParams.delete('lifeband');
    try { history.replaceState(null, '', u); } catch { /* rate-limited: the next pass writes it */ }
}

const KIND_LABEL = {
    measured: 'measured', minimum: 'minimum', derived: 'derived', modelled: 'modelled', assumed: 'assumed', whatif: 'what-if', designed: 'your design',
};
// In a world the reader designed nothing is measured and nothing is a
// departure from a catalogue: both kinds read "your design".
const kindOf = k => (S.planet?.custom && (k === 'measured' || k === 'whatif') ? 'designed' : k);
const badge = k0 => { const k = kindOf(k0); return `<span class="xp-badge" data-kind="${k}">${KIND_LABEL[k] || k}</span>`; };
const knownOf = () => (S.planet?.custom ? null : M.KNOWN_ATMOSPHERES[S.planet.name]);
const fmt = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(d - 1 > 0 ? d - 1 : 1) : v.toFixed(d));
const sig = (v, n = 3) => (v == null || !Number.isFinite(v) ? '—' : Number(v.toPrecision(n)).toLocaleString('en-US', { maximumSignificantDigits: n }));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// A planet's OWN seed is a hash of its name (so every visit to a planet grows
// the same world); the reader may type or roll another. The geology takes the
// integer; the shader's fine roughness takes a small offset derived from it.
function planetSeed(name) { let h = 2166136261; for (const c of name) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) % 1000000; }
const seedNow = () => S.geoOpts.seed ?? planetSeed(S.planet.name);
const shaderSeed = n => (n % 1000) / 37;
const GEO_DEFAULTS = () => ({ world: 'auto', regime: 'auto', gelM: null, continentalFraction: null, seed: null, nPlates: null, nPlumes: null, clump: 0, grain: 1, latBias: 0 });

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
// The reader's planet as model.js sees it, before any history frame touches
// it: plain data, so one copy serves every frame of a history in the worker.
// S3 · the swapped-in star, or null. The kernel (star.js swapStar) does the
// arithmetic; the preset star is the catalogue's own record, found by name.
function swapped() {
    if (!S.swap.id || !S.cat) return null;
    const preset = SK.STAR_PRESETS.find(x => x.id === S.swap.id);
    const host = preset && S.cat.stars.find(x => x.name === preset.name);
    const res = host ? SK.swapStar(modelInputs(S.planet), host, S.swap.mode) : null;
    return res && res.ok ? { ...res, host, preset } : null;
}
// The star the planet orbits on the page right now (the swapped one, with the
// age the kernel chose, or the catalogue's own).
function hostNow() {
    const sw = swapped();
    return sw ? { ...sw.host, ageGyr: sw.star.ageGyr, swapped: true } : (S.planet.host || {});
}

function assessBase() {
    const sw = swapped();
    const { planet, star } = sw || modelInputs(S.planet);
    const w = { ...planet };
    const whatIf = !!sw || S.scale.a !== 1 || S.scale.m !== 1 || S.scale.r !== 1;
    if (S.scale.a !== 1) {
        const a0 = planet.aAU > 0 ? planet.aAU : M.semiMajorFromPeriod(planet.periodDays, M.resolveStar(star).massSun);
        w.aAU = a0 * S.scale.a; w.periodDays = null;       // Kepler III re-derives the period
    }
    if (S.scale.m !== 1 && w.massME) w.massME *= S.scale.m;
    if (S.scale.r !== 1 && w.radiusRE) w.radiusRE *= S.scale.r;
    const known = knownOf();
    const o = { ...S.opts };
    const opts = {};
    if (o.atmosphere !== 'auto') opts.atmosphere = o.atmosphere;
    else if (known) { opts.atmosphere = known.atmosphere; opts.atmosphereKnown = true; }
    if (o.water !== 'auto') opts.water = o.water;
    else if (known) opts.water = known.water;
    for (const k of ['albedo', 'tau', 'epsilon', 'pressureBar']) if (o[k] != null) opts[k] = o[k];
    if (o.locked !== 'auto') opts.locked = o.locked === 'locked';
    opts.climateModel = o.climateModel;
    opts.climateStart = o.climateStart;
    opts.obliquityDeg = o.obliquityDeg ?? (known ? known.obliquityDeg : 0);
    return {
        planet: w, star, opts, whatIf,
        tuned: ['albedo', 'tau', 'epsilon', 'pressureBar', 'obliquityDeg'].some(k => o[k] != null),
        obliquityKnown: o.obliquityDeg == null && !!known,
    };
}

// THE DAY. A locked planet's day is its year; the Solar System's are
// measured; for every other planet the spin is UNKNOWN, so 24 h is assumed
// (labelled) until the reader moves the slider. The weather and the drawn
// spin both read this one number.
const DAY_ASSUMED_H = 24;
function dayLength(r) {
    if (r.rotation.locked) return { hours: r.orbit.periodDays * 24, kind: 'derived', why: 'locked: one turn per orbit' };
    if (S.opts.dayHours != null) return { hours: S.opts.dayHours, kind: 'whatif', why: 'your choice' };
    const known = knownOf();
    if (known?.dayHours && !S.swap.id) return { hours: known.dayHours, kind: 'measured', why: '' };
    return { hours: DAY_ASSUMED_H, kind: 'assumed', why: 'unknown for exoplanets' };
}
const dayTxt = h => (h < 100 ? `${sig(h, 3)} h` : `${sig(h / 24, 3)} days`);
function assess() {
    const r = HF.assessWith(assessBase());
    if (r.ok) { const d = dayLength(r); r.rotation.dayHours = d.hours; r.rotation.day = d; }
    return r;
}
// How the star is drawn (star.js starLook): its limb law's temperature, its
// modelled spin and the spot DISPLAY level for its activity at that age.
const lookOf = (r, ageGyr) => SK.starLook(r.star, SK.describeStar(r.star, { ageGyr }));

function recompute({ restage = true } = {}) {
    if (S.hist || S.histRun) leaveHistory({ stale: true, redraw: false });
    const r = assess();
    S.result = r;
    if (!r.ok) {
        $('xp-readouts').innerHTML = `<p class="xp-empty">${esc(r.reason)}</p>`;
        return;
    }
    renderReadouts(r);
    renderStar(r);
    renderClimate(r);
    renderTransit(r);
    renderControls(r);
    drawHz(r);
    renderNotes(r);
    const geo = geography(r);
    S.geoInfo = geo;
    renderSurface(r, geo);
    renderGeography(r, geo);
    const year = seasons(r, geo);
    S.year = year;
    renderSeasons(r, geo, year);
    const wx = weather(r, geo, year);
    S.wx = wx;
    renderWeather(r, geo, wx);
    const hab = habitat(r, geo, year, wx);
    S.hab = hab;
    renderHabitat(r, geo, hab);
    const bio = biomes(r, geo, year, wx, hab);
    S.bio = bio;
    renderBiomes(r, bio);
    lifeUrl();
    renderSky();
    renderGlance(r, geo, year, wx);
    renderCheck(r, geo, wx);
    if (S.design) designSynced();
    paintRanges();
    const who = `${S.designId || ''}|${S.planet.name}|${S.saved?.length}`;
    if (who !== S._stripFor) { S._stripFor = who; requestAnimationFrame(() => stripSync(true)); }
    if (restage && S.stage) {
        const tempAt = geo ? geo.tempAt : r.climate.tempAt;
        const tex = M.temperatureTexture({
            tempAt,
            boilK: r.climate.boilK, solidSurface: r.climate.solidSurface, width: 512, height: 256,
        });
        const g = geo && {
            tex: GEO.geologyTextures(geo.geo, (lat, lon) => M.surfaceClass(tempAt(lat, lon), r.climate.boilK)),
            rivers: GEO.riverSegments(geo.geo),
            hasOcean: geo.geo.seaKm != null && geo.geo.stats.oceanFraction > 0,
        };
        // the map's range holds everything the year reaches, so the colours do not shift with the season
        const span = year?.active ? year.stats : (geo?.range || r.climate);
        const ramp = M.tempRampRange(span.minK, span.maxK, { water: r.atmosphere.water !== 'none' });
        S.stage.setPlanet(r, tex, { seed: shaderSeed(seedNow()), geo: g, starLook: lookOf(r, hostNow().ageGyr), seasons: year?.active ? SE.seasonTexture(year) : null, ramp,
            weather: wx?.active ? { ...WX.weatherTextures(wx), wet: wx.wet } : null,
            habitat: hab && geo ? HB.habitatTexture(hab, geo.geo) : null,
            biomes: bio ? { ...BI.biomeTexture(bio), colour: BI.foliageColour(r.star.teffK) } : null });
        syncStageUi();
        S.stage.selName = S.display || S.planet.name;
        S.stage.setSiblings(S.swap.id ? [] : (S.siblings || []));   // a swapped star: the siblings' orbits no longer belong to it
        $('xp-scale-note').textContent = `System view: 1 grid unit = 1 % of the orbit's semi-major axis; the star is drawn at its true size, the planet ×${sig(S.stage.enlargement, 2)} enlarged so it can be seen. Planet view: the star is shown at its true angular size from the planet (${sig(angularSizeDeg(r), 2)}° across; the Sun from Earth is 0.53°). ${starDrawNote(r)}`;
    }
}

// ── geography (js/exoplanet/geology.js) ────────────────────────────────────
// The tectonic build (plates, crust, mountains, volcanoes) depends only on
// the planet, its gravity and size, the regime and the seed, and is cached.
// The water stage (sea level, rain, erosion) depends on the climate too, so
// it re-runs when the climate moves — deferred while a slider is being
// dragged (the previous landscape is shown meanwhile, re-coloured).
function geography(r) {
    if (!r.climate.solidSurface) { S.geo = null; S.lastGeo = null; return null; }
    const fr = r.climate.fractions;
    const water = r.atmosphere.water !== 'none';
    const def = GEO.defaultRegime({ massEarth: r.size.mE, liquidWater: water && fr[M.SURFACE.temperate] > 0.01, moltenFraction: fr[M.SURFACE.molten] });
    const o = S.geoOpts;
    const regime = def.regime === 'magma' ? 'magma' : (o.regime === 'auto' ? def.regime : o.regime);
    const gelM = !water ? 0 : (o.gelM ?? GEO.GEL_PRESETS[r.atmosphere.water] ?? 0);
    const seed = seedNow();
    const tectKey = [S.planet.custom ? '~design' : S.planet.name, regime, seed, r.size.gravity.toFixed(3), r.size.rE.toFixed(3), o.continentalFraction, o.nPlates, o.nPlumes, o.clump, o.grain, o.latBias].join('|');
    // a mass or radius slider changes gravity on every step: while it is dragged the land already
    // grown is kept (the numbers above it still follow), and the new world is built when the hand stops
    if (tectKey !== S.tectKey && S.live && S.lastGeo) { S.stale = true; return { ...S.lastGeo, stale: true }; }
    if (tectKey !== S.tectKey) {
        S.tect = GEO.buildTectonics({
            seed, gravity: r.size.gravity, radiusEarth: r.size.rE, regime, continentalFraction: o.continentalFraction ?? undefined,
            nPlates: o.nPlates, nPlumes: o.nPlumes, continentClump: o.clump, continentGrain: o.grain, continentLatBias: o.latBias,
        });
        S.tectKey = tectKey; S.finKey = '';
    }
    const lapse = GEO.lapseRate({ gravity: r.size.gravity, pressureBar: r.atmosphere.pressureBar, mu: r.atmosphere.preset.mu, water });
    // rain falls where water is liquid at the ground's own height
    const dryKey = tectKey + '|' + gelM;
    if (S.dryKey !== dryKey) { S.dry0 = GEO.finishGeology(S.tect, { gelM, erosionSteps: 0 }); S.dryKey = dryKey; }
    const dry0 = S.dry0;
    const t0 = GEO.lapseAdjust(r.climate.tempAt, dry0, lapse.kPerKm);
    const boil = r.climate.boilK;
    // … and how MUCH runs off is the weather's (weather.js: rain less what evaporates again, Earth's land mean = 1),
    // worked out on the un-eroded land; with no air to carry rain it is the old all-or-nothing rule
    const wx0 = water && boil && gelM > 0 ? weatherOn(r, dry0, t0, null, 'wx0', tectKey + '|' + gelM) : null;
    const runoffAt = water && boil && gelM > 0 ? (lat, lon) => {
        const T = t0(lat, lon);
        if (!(T >= M.WATER.freezeK && T <= boil)) return 0;
        return wx0?.active ? WX.runoffIndex(WX.weatherAt(wx0, lat, lon).runoffMPerYr) : 1;
    } : null;
    let mask = '';
    if (runoffAt) for (let la = -85; la <= 85; la += 10) for (let lo = -175; lo <= 175; lo += 10) mask += Math.min(9, Math.round(3 * runoffAt(la * Math.PI / 180, lo * Math.PI / 180)));
    const finKey = [tectKey, gelM, mask].join('|');
    if (finKey !== S.finKey) {
        if (S.live && S.geo?.tectKey === tectKey) S.stale = true;
        else {
            const geo = runoffAt ? GEO.finishGeology(S.tect, { gelM, runoffAt }) : dry0;
            S.geo = { geo, tectKey };
            S.finKey = finKey;
        }
    }
    const geo = S.geo?.geo || dry0;
    const tempAt = GEO.lapseAdjust(r.climate.tempAt, geo, lapse.kPerKm);
    const sf = M.surfaceFractions({ tempAt, boilK: r.climate.boilK, n: 90 });
    return (S.lastGeo = { geo, tempAt, lapse, regime, regimeDefault: def, gelM, fractions: sf.fractions, range: { minK: sf.minK, maxK: sf.maxK }, stale: finKey !== S.finKey });
}

// ── the weather (js/exoplanet/weather.js) ──────────────────────────────────
// Circulation, winds, rain and the land's climate classes on the geology's
// grid. Cached by its inputs under a slot name; while a slider is dragged the
// previous field is kept and the new one follows (it costs ~0.2 s).
function circulationOf(r) {
    const a = r.atmosphere;
    return WX.circulation({
        rotationHours: r.rotation.dayHours, radiusKm: r.size.rE * GEO.R_EARTH_KM, gravity: r.size.gravity, meanK: r.climate.meanK,
        mu: a.mu, obliquityDeg: r.climate.obliquityDeg, locked: r.rotation.locked, pressureBar: a.pressureBar || 0,
    });
}
function weatherOn(r, g, tempAt, year, slot, geoKey) {
    const a = r.atmosphere, e = r.climate.ebm;
    const key = [geoKey, r.light.S, a.tau, r.climate.effectiveAlbedo, a.pressureBar, a.mu, a.water, r.climate.obliquityDeg, r.rotation.locked, r.rotation.dayHours,
        r.size.gravity, r.size.rE, r.climate.meanK, r.climate.model, e?.start, S.yearKey && year ? S.yearKey : ''].join('|');
    const c = (S.wxCache ||= {})[slot];
    if (c && c.key === key) return c.field;
    if (c && S.live) { S.stale = true; return c.field; }
    const field = WX.weatherField({
        geo: g, tempAt, circ: circulationOf(r), S: r.light.S, albedo: r.climate.effectiveAlbedo, pressureBar: a.pressureBar || 0, mu: a.mu,
        water: a.water !== 'none', boilK: r.climate.boilK, obliquityDeg: r.climate.obliquityDeg, locked: r.rotation.locked, seasons: year,
    });
    S.wxCache[slot] = { key, field };
    return field;
}
function weather(r, geo, year) {
    if (!geo || !r.climate.solidSurface) return null;
    return weatherOn(r, geo.geo, geo.tempAt, year?.active ? year : null, 'wx', S.finKey);
}

// ── the habitat layer (js/exoplanet/habitat.js) ────────────────────────────
// Where and when the surface is thawed and moist, and the usable light. It
// reads the climate, the year and the weather above; cached by their keys and
// held while a slider is dragged.
function habitat(r, geo, year, wx) {
    if (!geo || !r.climate.solidSurface) { S.habField = null; S.habKey = ''; return null; }
    const a = r.atmosphere, yr = year?.active ? year : null;
    const key = [S.wxCache?.wx?.key, yr ? S.yearKey : '', r.orbit.periodDays, r.climate.boilK].join('|');
    if (key === S.habKey && S.habField) return S.habField;
    if (S.habField && S.live) { S.stale = true; return S.habField; }
    S.habField = HB.habitatField({
        geo: geo.geo, tempAt: geo.tempAt, wx, seasons: yr, S: r.light.S, albedo: r.climate.effectiveAlbedo, pressureBar: a.pressureBar || 0, mu: a.mu,
        boilK: r.climate.boilK, obliquityDeg: r.climate.obliquityDeg, locked: r.rotation.locked, yearEarthYears: (r.orbit.periodDays || 365.25) / 365.25,
    });
    S.habKey = key;
    return S.habField;
}

// ── the what-if: life like Earth's (js/exoplanet/biomes.js) ────────────────
// Computed ONLY while the reader has the switch on. It reads the habitat
// field, so it follows the same keys and is held while a slider is dragged.
function biomes(r, geo, year, wx, hab) {
    if (!LIFE.on || !geo || !hab || !r.climate.solidSurface) { S.bioField = null; S.bioKey = ''; return null; }
    const lb = HB.lightBudget(r.star.teffK, r.light.S);
    const light = lb ? (LIFE.band === 'wide' ? lb.wideVsEarth : lb.parVsEarth) : 1;
    const key = [S.habKey, LIFE.band, r.star.teffK, r.light.S].join('|');
    if (key === S.bioKey && S.bioField) return S.bioField;
    if (S.bioField && S.live) { S.stale = true; return S.bioField; }
    S.bioField = BI.biomeField({ geo: geo.geo, tempAt: geo.tempAt, wx, hab, seasons: year?.active ? year : null, lightVsEarth: light });
    S.bioKey = key;
    return S.bioField;
}
const WHATIF = '<span class="xp-badge" data-kind="whatif">what-if</span>';
function renderBiomes(r, bio) {
    const panel = $('xp-biome-panel'), box = $('xp-biomes'), chip = $('xp-life-chip');
    document.body.toggleAttribute('data-life', LIFE.on);
    $('xp-life').checked = LIFE.on; $('xp-life-band').value = LIFE.band; $('xp-life-band').disabled = !LIFE.on;
    panel.hidden = !LIFE.on; chip.hidden = !(LIFE.on && bio);
    for (const a of document.querySelectorAll('a[href="#xp-biome-panel"]')) a.hidden = !LIFE.on;
    if (!LIFE.on) { box.innerHTML = ''; return; }
    if (!bio) { box.innerHTML = `<p class="xp-note">${r.climate.solidSurface ? 'The world is still being worked out.' : 'No solid surface: there is no land for anything to grow on.'}</p>`; return; }
    const st = bio.stats, wr = (label, value, hint = '') => `<tr><th scope="row">${label}</th><td>${value}${hint ? ` <small>${hint}</small>` : ''}</td><td>${WHATIF}</td></tr>`;
    const fol = cssRgb(BI.foliageColour(r.star.teffK));
    const rows = [];
    if (!st.hasLand) rows.push(wr('Land', 'None', 'this world is all sea; only land plants are considered here'));
    else {
        rows.push(
            wr('Growth on land', st.landNpp > 0.5 ? `${sig(st.landNpp, 2)} g m⁻² a year` : 'None', st.landNpp > 0.5 ? `${sig(st.vsEarth, 2)} × Earth’s land (about ${BI.BIO.earthLandNpp}) · dry plant matter, averaged over all the land` : 'nowhere is thawed, moist and lit'),
            wr('Land where anything grows', `${sig(st.growingShare * 100, 2)} %`),
            wr('Light the plants could use', `${sig(bio.lightFactor * 100, 2)} % of Earth’s`, LIFE.band === 'wide' ? 'counting photons out to 1100 nm, which Earth’s plants do not use' : 'photons between 400 and 700 nm, as Earth’s plants use' + (bio.lightFactor < 0.999 ? ' · growth is scaled down by this' : ' · never counted above Earth’s')),
            wr('Drawn foliage colour', `<i class="xp-sw" style="background:${fol}"></i>${r.star.teffK < 3900 ? 'near black' : r.star.teffK < 5000 ? 'dark olive' : r.star.teffK < 6400 ? 'green' : 'blue-green'}`, 'a guess from the star’s light, not a result'),
        );
        if (st.best) rows.push(wr('Most productive land', `${sig(st.best.npp, 2)} g m⁻² a year`, `${esc(BI.BIOMES[st.best.klass].name.toLowerCase())} at ${latLonTxt(st.best.lat, st.best.lon)}`));
    }
    const bs = BI.BIOMES.map((b, i) => ({ b, a: st.landShareBy[i] })).filter(x => x.b.id > 0 && x.a > 0.004).sort((p, q) => q.a - p.a);
    const bars = bs.length ? `<table class="xp-table xp-zones"><tr class="xp-sec"><th colspan="3">Biomes, if plants like Earth’s grew here <small>share of the land · Köppen’s temperature lines and the aridity classes</small></th></tr>
      ${bs.map(({ b, a }) => `<tr><td>${esc(b.name)}</td><td class="xp-zbar"><span style="width:${(a * 100).toFixed(1)}%;background:#ff78be"></span></td><td>${sig(a * 100, 2)} %</td></tr>`).join('')}</table>` : '';
    box.innerHTML = `<table class="xp-table">${rows.join('')}</table>${bars}
      <p class="xp-note"><b>This is a what-if, not a finding.</b> No life is known anywhere but Earth, and nothing here says this planet has any. With the switch on, the page asks what Earth’s own plants would make of this climate: biome names come from Köppen’s temperature lines and the aridity classes, growth from the Miami model (a fit to Earth’s vegetation by temperature and rainfall), cut to zero where the ground is never thawed and moist and scaled by the star’s usable light. Life elsewhere need not follow any of it. The coefficients are from memory and unchecked; the same rules give Earth-like test worlds 650–810 g m⁻² a year against Earth’s roughly 800.</p>`;
}

// ── the year (js/exoplanet/seasons.js) ─────────────────────────────────────
// The seasonal anomaly about the climate's annual mean, on the geology's grid
// (land holds little heat, the sea a lot). Only the energy-balance climate of
// a tilted, freely rotating planet has one. Cached by its inputs; while a
// slider is dragged the previous field is kept and the new one follows.
function seasons(r, geo) {
    const e = r.climate.ebm;
    if (!geo || !e || r.rotation.locked || !(r.climate.obliquityDeg > 0)) { S.yearKey = ''; S.yearField = null; return null; }
    const a = r.atmosphere;
    const key = [S.finKey, r.light.S, a.tau, e.openAlbedo, e.D, a.pressureBar, a.mu, a.water, r.climate.obliquityDeg, r.orbit.periodDays, r.size.gravity, r.size.rE, e.start, geo.lapse.kPerKm].join('|');
    if (key === S.yearKey && S.yearField) return S.yearField;
    if (S.yearField && S.live) { S.stale = true; return S.yearField; }
    S.yearField = SE.seasonalField({
        geo: geo.geo, tempAt: geo.tempAt, S: r.light.S, tau: a.tau, openAlbedo: e.openAlbedo, water: a.water !== 'none', D: e.D,
        pressureBar: a.pressureBar, gravity: r.size.gravity, mu: a.mu, periodDays: r.orbit.periodDays, radiusKm: r.size.rE * GEO.R_EARTH_KM,
        obliquityDeg: r.climate.obliquityDeg, locked: false,
    });
    S.yearKey = key;
    return S.yearField;
}

// ── the planet through time (js/exoplanet/history.js) ──────────────────────
// The history runs in a Web Worker (js/exoplanet/history-worker.js) so the
// stage keeps turning while ~10⁴ climate solves and the plate steps run; it
// posts progress and then the history as plain data, and `HI.fromPlain`
// gives it back the kernels that carry functions (rebuilt from the same
// inputs, deterministically). Where a Worker cannot be made — or fails —
// the SAME generator runs here in 40 ms slices (`?histworker=0` forces it).
// The worker posts a LIGHT history (no plate snapshots) and KEEPS the full
// one: each FRAME is asked of it — `HF.frameBundle`, the planet assessed at
// that age (the climate solve), its relief (`HI.reliefAt`, the plates at that
// instant under that instant's water) and the textures — one request in
// flight, the newest pending one replacing older ones; until the answer
// arrives the stage keeps the last frame it had. The page only uploads what
// comes back. In slices mode the page runs the same `HF.frameBundle` itself.
// Then a time slider reads it back. While a history is shown, the stage draws
// the frame at the slider's time; any change to the planet or the what-ifs
// drops back to the snapshot and asks for the history to be re-grown.
const HIST_WORKER_URL = new URL('./history-worker.js', import.meta.url);
const histWorkerAllowed = () => typeof Worker === 'function' && new URLSearchParams(location.search).get('histworker') !== '0';

// The history's STARTING CONDITIONS (the "Starting conditions" fold): what
// the reader typed, else the planet's own. Read only when a history is grown.
function histStartConditions(info) {
    const num = id => { const v = $(id).value.trim(); const x = Number(v); return v === '' || !Number.isFinite(x) || x < 0 ? null : x; };
    const waterMode = $('xp-hist-water').value;
    const oceans = num('xp-hist-oceans');
    return {
        waterMode,
        gelStartM: waterMode === 'forward' && oceans != null ? oceans * GEO.EARTH_GEL_M : info?.gelM ?? 0,
        backgroundBar: num('xp-hist-air'),
        startCold: $('xp-hist-start').value === 'cold',
        impacts: $('xp-hist-impacts').value !== 'off',
        migration: $('xp-hist-mig').value !== 'off',
        impactSeed: num('xp-hist-iseed'),
    };
}
function syncStartConditions() {
    const forward = $('xp-hist-water').value === 'forward';
    $('xp-hist-oceans').disabled = !forward;
    const c = histStartConditions(S.geoInfo);
    const bits = [];
    if (forward) bits.push(`${c.gelStartM >= 1 ? HI.fmtOceans(c.gelStartM) : 'no water'} at the start`);
    if (c.waterMode === 'accreted') bits.push('water delivered by its impacts');
    if (c.backgroundBar != null) bits.push(`${c.backgroundBar} bar of background gas`);
    if (c.startCold) bits.push('frozen start');
    if (!c.migration) bits.push('no migration');
    if (!c.impacts) bits.push('no late impacts');
    else if (c.impactSeed != null) bits.push(`bombardment seed ${c.impactSeed}`);
    $('xp-hist-iseed').disabled = !c.impacts; $('xp-hist-iroll').disabled = !c.impacts;
    $('xp-hist-init-sum').textContent = bits.length ? `— ${bits.join(' · ')}` : '— the planet’s own';
    if (S.hist) $('xp-hist-status').textContent = 'Starting conditions changed — grow the history again to apply them.';
}

function historyRun() {
    const r = S.result;
    if (!r?.ok || S.histRun) return;
    const info = S.geoInfo;
    const inputs = HI.historyInputs(r, {
        seed: seedNow(), regime: info?.regime ?? 'stagnant', gelNowM: info?.gelM ?? 0,
        continentalFraction: S.geoOpts.continentalFraction, nPlates: S.geoOpts.nPlates, nPlumes: S.geoOpts.nPlumes, clump: S.geoOpts.clump, grain: S.geoOpts.grain, latBias: S.geoOpts.latBias,
        name: S.planet?.name ?? null, neighbours: (S.siblings || []).map(q => ({ name: q.name, periodDays: q.periodDays })),
        ...histStartConditions(info),
    });
    const run = S.histRun = { cancelled: false, id: (S.histSeq = (S.histSeq || 0) + 1), t0: performance.now() };
    $('xp-hist-run').disabled = true;
    $('xp-hist-status').textContent = 'Growing the history…';
    const progress = (p, label) => { $('xp-hist-status').textContent = `Growing the history… ${Math.round(p * 100)} % · ${label}`; };
    const finish = (h, mode, why, worker = null) => {
        S.histRun = null;
        $('xp-hist-run').disabled = false;
        S.histMode = mode;
        S.histFallback = why || null;
        S.histMs = performance.now() - run.t0;
        enterHistory(h, inputs, worker ? { worker, id: run.id } : null);
    };
    const slices = why => {
        if (run.cancelled) return;
        run.mode = 'slices';
        const gen = HI.runHistory(inputs);
        const slice = () => {
            if (run.cancelled) return;
            const t0 = performance.now();
            let res;
            while (performance.now() - t0 < 40) {
                res = gen.next();
                if (res.done) break;
            }
            if (!res.done) { progress(res.value.progress, res.value.label); setTimeout(slice, 0); return; }
            finish(res.value, 'slices', why);
        };
        setTimeout(slice, 0);
    };
    if (!histWorkerAllowed()) { slices('disabled'); return; }
    let w;
    try {
        w = S.histWorker || (S.histWorker = new Worker(HIST_WORKER_URL, { type: 'module' }));
    } catch (err) {
        S.histWorker = null;
        slices('worker-unavailable');
        return;
    }
    run.mode = 'worker';
    const drop = () => { try { w.terminate(); } catch { /* already gone */ } if (S.histWorker === w) S.histWorker = null; };
    run.cancel = drop;
    w.onmessage = e => {
        const m = e.data || {};
        if (m.id !== run.id || run.cancelled) return;
        if (m.type === 'progress') progress(m.progress, m.label);
        else if (m.type === 'done') finish(HI.fromPlain(m.plain, inputs), 'worker', null, w);
        else if (m.type === 'error') { drop(); slices('worker-error'); }
    };
    // a module worker that fails to load (or throws outside the try) lands here
    w.onerror = ev => { ev.preventDefault?.(); if (run.cancelled || S.histRun !== run) return; drop(); slices('worker-error'); };
    w.postMessage({ type: 'run', id: run.id, inputs });
}

function enterHistory(h, inputs, remote = null) {
    S.hist = {
        h, inputs, t: h.tNowMyr, playing: false, tect: new Map(), axis: HI.timeAxis(h),
        base: assessBase(),
        // where each frame is made: 'worker' (asked of the history's own worker) or 'page'
        frames: { mode: h.remoteRelief && remote ? 'worker' : 'page', remote, last: null, inflight: null, pending: null, seq: 0, failed: null, ms: null },
    };
    if (S.hist.frames.mode === 'worker') wireFrameWorker(S.hist);
    renderSky();
    $('xp-hist-body').hidden = false;
    $('xp-hist-status').textContent = h.kind === 'gas'
        ? 'A giant’s history: its star and the disk it formed in (no surface to evolve).'
        : `Grown ${S.histMode === 'worker' ? 'in a background worker' : 'in slices on this page'} in ${(S.histMs / 1000).toFixed(1)} s · ${h.points.length} climate steps, ${(h.snapTimes || h.snapshots).length} plate snapshots${h.evolutionStats ? `, ${h.evolutionStats.reorgs} plate reorganisations` : ''}.`;
    S.hist.chart = HV.drawHistoryChart($('xp-hist-chart'), h, h.tNowMyr, t => seekHistory(t));
    HV.renderEvents($('xp-hist-events'), h, t => seekHistory(t));
    document.body.dataset.history = 'on';
    seekHistory(h.tNowMyr);
}

function leaveHistory({ stale = false, redraw = true } = {}) {
    if (S.histRun) { S.histRun.cancelled = true; S.histRun.cancel?.(); S.histRun = null; $('xp-hist-run').disabled = false; }
    if (!S.hist) { if (stale) $('xp-hist-status').textContent = ''; return; }
    S.hist.playing = false;
    // the worker holds the full history (~23 MB for Earth): let it go with the view
    const rw = S.hist.frames?.remote?.worker;
    if (rw) { try { rw.terminate(); } catch { /* already gone */ } if (S.histWorker === rw) S.histWorker = null; }
    S.hist = null;
    $('xp-hist-body').hidden = true;
    $('xp-hist-play').textContent = '▶ Play';
    delete document.body.dataset.history;
    $('xp-hist-status').textContent = stale ? 'The planet changed — grow its history again to see it.' : '';
    S.stage?.setEpoch(null);
    if (redraw) recompute();
}

function seekHistory(tMyr) {
    const H = S.hist; if (!H) return;
    H.t = Math.min(Math.max(tMyr, 0.1), H.h.tEndMyr);
    $('xp-hist-t').value = String(Math.round(H.axis.toU(H.t) * 1000));
    H.chart?.moveCursor(H.t);
    drawHistoryFrame();
}

// Draw the frame at S.hist.t: the reader's planet at that age (its star's
// radius then, the history's greenhouse, water and rotation), with the
// history's surface. The readout is drawn at once from the time line; the
// stage gets the frame when it is made — by the worker (the last one stays
// on the stage until then) or, in slices mode, here.
function drawHistoryFrame() {
    const H = S.hist; if (!H) return;
    const h = H.h, f = HI.frameAt(h, H.t);
    H.frame = f;
    H.frameWanted = f.tMyr;
    H.reliefWanted = h.kind === 'rocky' && f.phase === 'surface' ? HI.reliefKey(h, f.tMyr, HF.reliefGel(f)).key : null;
    $('xp-hist-when').textContent = `${HI.fmtAge(f.tMyr)} · ${f.future ? 'projection' : Math.abs(f.tMyr - h.tNowMyr) < 1 ? 'today' : 'reconstruction'}`;
    HV.renderFrame($('xp-hist-frame'), h, f);
    const R = H.frames;
    if (R.mode === 'page') {
        const t0 = performance.now();
        const b = HF.frameBundle(h, f.tMyr, H.base, H.inputs, (t, g) => HI.reliefAt(h, t, g, H.tect));
        R.ms = performance.now() - t0;
        showFrame(H, b);
        return;
    }
    if (!R.failed) requestFrame(H, f.tMyr);
}

// Put a made frame on the stage. Nothing here is physics: upload and pose.
function showFrame(H, b) {
    H.frames.last = b;
    H.frameShown = b.tMyr;
    H.reliefShown = b.reliefKey;
    if (!b.ok || !S.stage) return;
    S.stage.setPlanet(b.r, b.tex, { seed: shaderSeed(seedNow()), geo: b.geo, starLook: lookOf(b.r, b.tMyr / 1000) });   // the star as it was then: a young star spins fast
    S.stage.setEpoch(b.epoch);
    syncStageUi();
}

function requestFrame(H, tMyr) {
    const R = H.frames;
    if (R.inflight) { if (R.inflight.tMyr !== tMyr) R.pending = tMyr; return; }
    R.inflight = { tMyr, seq: ++R.seq };
    R.remote.worker.postMessage({ type: 'frame', id: R.remote.id, seq: R.inflight.seq, tMyr, base: H.base });
}

function wireFrameWorker(H) {
    const R = H.frames, w = R.remote.worker;
    const fail = msg => {
        if (S.hist !== H || R.failed) return;
        R.failed = msg || 'the worker stopped';
        R.inflight = R.pending = null;
        $('xp-hist-status').textContent = `The planet can no longer be drawn through time (${R.failed}) — grow the history again.`;
    };
    w.onmessage = e => {
        const m = e.data || {};
        if (S.hist !== H || m.id !== R.remote.id) return;
        if (m.type === 'frame-error') return fail(m.message);
        if (m.type !== 'frame' || m.seq !== R.inflight?.seq) return;
        R.inflight = null;
        R.ms = m.ms;
        const next = R.pending; R.pending = null;
        if (next != null && next !== m.plain.tMyr) requestFrame(H, next);
        // drawn on arrival — the newest made frame, even when a newer one is already asked for
        showFrame(H, m.plain);
    };
    w.onerror = ev => { ev.preventDefault?.(); fail('the worker stopped'); };
}

function historyTick() {
    const H = S.hist;
    if (!H?.playing) return;
    const now = performance.now();
    const dt = Math.min((now - (H.lastTick || now)) / 1000, 0.25);
    H.lastTick = now;
    // the whole axis in ~60 s, so the opening act and the billions of years get the same screen time per unit of the axis
    const u = Math.min(1, H.axis.toU(H.t) + dt / 60);
    H.t = H.axis.fromU(u);
    $('xp-hist-t').value = String(Math.round(u * 1000));
    H.chart?.moveCursor(H.t);
    if (now - (H.lastDraw || 0) > 300) { H.lastDraw = now; drawHistoryFrame(); }
    if (u >= 1) { H.playing = false; $('xp-hist-play').textContent = '▶ Play'; drawHistoryFrame(); return; }
    requestAnimationFrame(historyTick);
}

function wireHistory() {
    $('xp-hist-run').addEventListener('click', () => { if (S.hist) leaveHistory({ redraw: false }); historyRun(); });
    $('xp-hist-exit').addEventListener('click', () => leaveHistory());
    for (const id of ['xp-hist-water', 'xp-hist-oceans', 'xp-hist-air', 'xp-hist-start', 'xp-hist-impacts', 'xp-hist-iseed', 'xp-hist-mig']) $(id).addEventListener('change', syncStartConditions);
    $('xp-hist-iroll').addEventListener('click', () => { $('xp-hist-iseed').value = String(1 + Math.floor(Math.random() * 999998)); syncStartConditions(); });
    $('xp-hist-oceans').addEventListener('input', syncStartConditions);
    $('xp-hist-air').addEventListener('input', syncStartConditions);
    syncStartConditions();
    $('xp-hist-today').addEventListener('click', () => S.hist && seekHistory(S.hist.h.tNowMyr));
    $('xp-hist-play').addEventListener('click', () => {
        const H = S.hist; if (!H) return;
        H.playing = !H.playing;
        if (H.playing && H.axis.toU(H.t) >= 0.999) H.t = 0.1;
        $('xp-hist-play').textContent = H.playing ? '❚❚ Pause' : '▶ Play';
        H.lastTick = performance.now();
        if (H.playing) requestAnimationFrame(historyTick);
    });
    let pend = false;
    $('xp-hist-t').addEventListener('input', e => {
        const H = S.hist; if (!H) return;
        H.t = H.axis.fromU(+e.target.value / 1000);
        H.chart?.moveCursor(H.t);
        if (!pend) { pend = true; requestAnimationFrame(() => { pend = false; drawHistoryFrame(); }); }
    });
}

function angularSizeDeg(r) {
    return 2 * Math.atan((r.star.radiusSun * M.R_SUN_M) / (r.orbit.aAU * M.AU_M)) * 180 / Math.PI;
}

// ── readouts ───────────────────────────────────────────────────────────────
function row(label, value, kind, hint = '') {
    return `<tr><th scope="row">${label}</th><td>${value}${hint ? ` <small>${hint}</small>` : ''}</td><td>${badge(kind)}</td></tr>`;
}

function renderReadouts(r) {
    const p = S.planet, h = hostNow();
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
        `<tr class="xp-sec"><th colspan="3">Host star — ${esc(h.name)}${h.spectralType ? ` <small>${esc(h.spectralType)}</small>` : ''}${h.swapped ? ' <small>swapped in (what-if)</small>' : ''}</th></tr>`,
        row('Temperature', `${sig(h.teffK, 4)} K`, h.designed ? 'modelled' : h.swapped ? 'whatif' : 'measured', h.designed ? 'for a main-sequence star of the mass you chose' : ''),
        row('Radius / mass', `${sig(r.star.radiusSun, 3)} R☉ / ${sig(r.star.massSun, 3)} M☉`, h.designed || r.star.estimated.length ? 'modelled' : 'measured', h.designed ? 'the mass is yours; the radius is read between real stars' : r.star.estimated.length ? `${r.star.estimated.join(', ')} from a main-sequence relation` : ''),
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
        row('Equilibrium temperature', `${sig(r.climate.teqK, 3)} K <small>(${sig(r.climate.teqK - 273.15, 3)} °C)</small>`, r.tuned || r.atmosphere.assumed ? 'assumed' : 'derived', r.climate.ebm ? `Bond albedo ${sig(r.climate.effectiveAlbedo, 2)}, ice included` : `Bond albedo ${sig(r.atmosphere.albedo, 2)}`),
        r.climate.solidSurface
            ? row('Mean surface temperature', `${sig(r.climate.meanK, 3)} K <small>(${sig(r.climate.meanK - 273.15, 3)} °C)</small>`, tKind, `grey greenhouse τ = ${sig(r.atmosphere.tau, 3)}`)
            : row('Solid surface', 'None — the temperature shown is at the cloud tops', 'modelled'),
        row(r.rotation.locked ? 'Day side / night side' : 'Equator / poles', `${sig(r.rotation.locked ? r.climate.dayK : r.climate.dayK, 3)} K / ${sig(r.climate.nightK, 3)} K`, tKind,
            r.climate.ebm ? `heat transport D = ${sig(r.climate.ebm.D, 2)} W m⁻² K⁻¹` : `heat redistribution ε = ${sig(r.atmosphere.epsilon, 2)}`),
        r.climate.ebm && r.atmosphere.water !== 'none' ? row('Ice cover', `${sig(r.climate.ebm.sol.iceFraction * 100, 2)} % of the surface`, tKind,
            r.climate.ebm.sol.iceEdgeDeg != null ? `ice edge at ${sig(r.climate.ebm.sol.iceEdgeDeg, 2)}° latitude` : r.climate.ebm.sol.snowball ? 'a snowball' : '') : '',
        r.climate.ebm && !r.rotation.locked ? row('Axial tilt', `${sig(r.climate.obliquityDeg, 3)}°`, r.obliquityKnown ? 'measured' : (S.opts.obliquityDeg != null ? 'whatif' : 'assumed'), r.obliquityKnown ? '' : 'unknown for exoplanets') : '',
        r.climate.solidSurface && r.atmosphere.pressureBar > 0 ? row('Surface pressure', `${sig(r.atmosphere.pressureBar, 3)} bar`, atmKind, r.climate.boilK ? `water boils at ${sig(r.climate.boilK, 3)} K` : '') : '',
    ];
    $('xp-readouts').innerHTML = `<table class="xp-table">${rows.join('')}</table>`;
    $('xp-title').textContent = S.display || p.name;
    $('xp-sub').textContent = p.custom ? 'a world you designed — nothing here is observed'
        : [p.method ? `found by ${p.method}` : null, p.year, p.host?.system].filter(Boolean).join(' · ');
    $('xp-desc').textContent = p.custom ? `${p.name} is your own design. Its star, orbit and size are the ones you chose; its climate, land and weather are worked out by the same model the real planets go through.` : (p.description || '');
}

function renderSurface(r, geo) {
    const el = $('xp-surface');
    if (!r.climate.solidSurface) {
        el.innerHTML = `<p class="xp-note">No solid surface: a ${esc(r.size.bulk.label.toLowerCase())} is drawn as cloud bands whose colour family follows its temperature (${sig(r.climate.teqK, 3)} K). The band pattern is invented.</p>`;
        return;
    }
    const f = geo ? geo.fractions : r.climate.fractions;
    const segs = f.map((v, i) => v > 0.001 ? `<span style="flex:${v};background:${SURFACE_COLOURS[i]}" title="${SURFACE_NAMES[i]} ${(v * 100).toFixed(1)} %"></span>` : '').join('');
    const keys = f.map((v, i) => v > 0.001 ? `<span><i style="background:${SURFACE_COLOURS[i]}"></i>${SURFACE_NAMES[i]} ${(v * 100).toFixed(v < 0.1 ? 1 : 0)} %</span>` : '').join('');
    const water = r.atmosphere.water === 'none'
        ? 'No surface water is assumed, so nowhere is marked as liquid-capable.'
        : r.climate.boilK == null ? 'The pressure is below water’s triple point: water cannot be liquid at any temperature.' :
        `Liquid-capable means between 273 K and water's boiling point at this pressure (${sig(r.climate.boilK, 3)} K) — IF the planet has water, which no measurement here says.`;
    el.innerHTML = `<div class="xp-bar">${segs}</div><div class="xp-keys">${keys}</div><p class="xp-note">Share of the surface area in each regime under the chosen atmosphere${geo && geo.lapse.kPerKm > 0 ? `, with mountains colder by ${sig(geo.lapse.kPerKm, 2)} K per km of height` : ''}. ${water}</p>`;
}

// ── at a glance (the tiles above the view) ─────────────────────────────────
const cTxt = k => `${sig(k - M.WATER.freezeK, 3)} °C`;
function renderGlance(r, geo, year, wx) {
    const wi = r.whatIf ? 'whatif' : null;
    const tKind = r.climate.solidSurface ? (r.atmosphere.known && !r.tuned ? 'modelled' : 'assumed') : 'derived';
    const atmKind = r.atmosphere.known ? 'measured' : r.atmosphere.assumed ? 'assumed' : 'whatif';
    const hzShort = { 'too-hot': 'too hot', 'optimistic-inner': 'inner edge', conservative: 'in the zone', 'optimistic-outer': 'outer edge', 'too-cold': 'too cold' }[r.light.placement] || '—';
    const P = r.orbit.periodDays;
    const tiles = [
        [`${sig(r.light.S, 3)}×`, 'Earth’s starlight', wi || 'derived'],
        [r.climate.solidSurface ? cTxt(r.climate.meanK) : `${sig(r.climate.teqK, 3)} K`, r.climate.solidSurface ? `mean surface · ${sig(r.climate.meanK, 3)} K` : 'cloud tops', tKind],
        [hzShort, 'habitable zone', 'modelled'],
        [P < 2 ? `${sig(P * 24, 3)} h` : `${sig(P, 3)} d`, 'year', wi || r.provenance.period],
        [`${sig(r.size.gravity / 9.80665, 2)} g`, `gravity · ${sig(r.size.rE, 3)} R⊕`, 'derived'],
        [r.rotation.locked ? 'locked' : `${dayTxt(r.rotation.dayHours)} day`, r.rotation.locked ? 'one side always lit' : (year?.active ? `tilt ${sig(r.climate.obliquityDeg, 3)}° · seasons` : 'day and night'), r.rotation.locked ? (r.rotation.locked !== r.rotation.lockedModel ? 'whatif' : 'modelled') : r.rotation.day.kind],
        [r.atmosphere.preset.label.replace(/ \(.*\)$/, ''), r.atmosphere.pressureBar > 0 ? `air · ${sig(r.atmosphere.pressureBar, 2)} bar` : 'air', atmKind],
    ];
    if (wx?.active) {
        const c = wx.circ, st = wx.stats;
        const cells = c.regime === 'locked' ? 'day → night' : c.regime === 'single' ? '1 cell' : `${c.cellsPerHemisphere} cells`;
        tiles.push([wx.wet && st.meanRainMPerYr > 0.001 ? `${sig(st.meanRainMPerYr * 1000, 2)} mm` : cells,
            wx.wet && st.meanRainMPerYr > 0.001 ? `rain a year · ${cells}` : 'winds, no rain', 'modelled']);
    }
    $('xp-glance').innerHTML = tiles.map(([v, l, k0]) => { const k = kindOf(k0); return `<div class="xp-tile" data-kind="${k}" title="${KIND_LABEL[k] || k}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`; }).join('');
}

// ── the year: how far land and sea swing (js/exoplanet/seasons.js) ─────────
function renderSeasons(r, geo, year) {
    const box = $('xp-seasons');
    if (!r.climate.solidSurface) { box.innerHTML = ''; return; }
    if (!year?.active) {
        const why = r.rotation.locked ? 'A tidally locked planet keeps the same face to its star: it has a day side and a night side, not seasons.'
            : !r.climate.ebm ? 'The simple pattern has no seasons; the energy-balance climate does.'
                : 'With no axial tilt there are no seasons: every day of the year is the same. Give it a tilt under “Spin & orbit”.';
        box.innerHTML = `<p class="xp-note xp-seas-t"><b>Seasons.</b> ${why}</p>`;
        return;
    }
    const st = year.stats, P = r.orbit.periodDays;
    const lagTxt = d => (d == null ? '—' : P >= 20 ? `${sig(d, 2)} days after the solstice` : `${sig(d / P * 100, 2)} % of a year after the solstice`);
    const kind = S.opts.obliquityDeg != null ? 'whatif' : r.obliquityKnown && r.atmosphere.known && !r.tuned ? 'modelled' : 'assumed';
    const rows = [
        `<tr class="xp-sec"><th colspan="3">Through the year <small>tilt ${sig(r.climate.obliquityDeg, 3)}° — the swing about the yearly mean</small></th></tr>`,
        st.land.halfRangeK != null ? row('Land', `±${sig(st.land.halfRangeK, 2)} K`, kind, `warmest ${lagTxt(st.land.lagDays)}`) : '',
        st.sea.halfRangeK != null ? row('Open sea', `±${sig(st.sea.halfRangeK, 2)} K`, kind, `warmest ${lagTxt(st.sea.lagDays)}`) : '',
        row('Largest swing', `±${sig(st.largest.halfRangeK, 2)} K`, kind, `at ${latLonTxt(st.largest.lat, st.largest.lon)}${st.largest.ocean ? ' (sea ice)' : ''}`),
        row('Coldest / hottest of the year', `${sig(st.minK, 3)} K / ${sig(st.maxK, 3)} K`, kind, `${cTxt(st.minK)} / ${cTxt(st.maxK)}`),
    ];
    const capped = st.cappedShare > 0.005 ? ` Over ${sig(st.cappedShare * 100, 2)} % of the surface the swing was capped: it is too large for a linear response to be trusted there.` : '';
    box.innerHTML = `<table class="xp-table xp-seas-t">${rows.join('')}</table>
      <p class="xp-note">Land holds little heat and follows the Sun; water holds a lot and barely moves, a season late — so the middle of a continent has a harsher year than its coast, and the coast than the open sea. The swing is a linear response about the climate above (heat conducted into the ground, a ${SE.SEASON.mixedLayerM} m ocean layer and air that mixes it over ~${SE.SEASON.airMixKm} km are assumptions); the orbit is taken as circular.${capped}</p>`;
}

// ── the weather card (js/exoplanet/weather.js) ─────────────────────────────
const BELT_SERIES = '#3987e5';
function renderWeather(r, geo, wx) {
    const box = $('xp-weather');
    if (!r.climate.solidSurface) { box.innerHTML = '<p class="xp-note">No solid surface: the bands drawn on a giant are an invented pattern, and no weather is modelled for it.</p>'; return; }
    const d = r.rotation.day;
    const dayRow = row('Length of day', dayTxt(d.hours), d.kind, d.why);
    if (!wx?.active) {
        box.innerHTML = `<table class="xp-table">${dayRow}${row('Weather', 'None', 'modelled', 'too little air to carry heat or water (below 1 mbar)')}</table>`;
        return;
    }
    const c = wx.circ, st = wx.stats, P = r.orbit.periodDays;
    const kind = r.atmosphere.known && !r.tuned && d.kind === 'measured' ? 'modelled' : (d.kind === 'whatif' ? 'whatif' : 'assumed');
    const regime = c.regime === 'locked' ? 'One overturning cell, day side to night side'
        : c.regime === 'single' ? 'One cell per hemisphere, equator to pole'
            : `${c.cellsPerHemisphere} cells per hemisphere`;
    const regimeWhy = c.regime === 'locked' ? (c.fastLocked ? 'it also turns fast enough for east–west jets, which are not drawn' : 'air rises under the star and sinks on the night side')
        : c.regime === 'single' ? 'it turns too slowly to break the overturning into belts (like Venus or Titan)'
            : `the tropical cell reaches ${sig(c.hadleyDeg, 2)}°; beyond it, belts ${sig(c.beltDeg, 2)}° wide`;
    const mm = v => (v == null ? '—' : `${sig(v * 1000, 2)} mm a year`);
    const pct = v => (v == null ? '—' : `${sig(v * 100, 2)} %`);
    const rows = [dayRow, row('Circulation', regime, kind, regimeWhy)];
    if (c.regime === 'banded') rows.push(row('Tropopause', `${sig(c.tropopauseKm, 2)} km`, 'modelled', `scale height ${sig(c.scaleHeightKm, 2)} km`));
    if (wx.wet) {
        rows.push(
            row('Rain, whole planet', mm(st.meanRainMPerYr), kind, `Earth: about 1,000 mm · evaporation carries ${sig(st.latentWm2, 2)} W m⁻² (Earth ~80)`),
            st.landRainMPerYr != null ? row('Rain on land / at sea', `${sig(st.landRainMPerYr * 1000, 2)} / ${sig((st.seaRainMPerYr ?? 0) * 1000, 2)} mm`, kind, st.landRunoffMPerYr != null ? `${sig(st.landRunoffMPerYr * 1000, 2)} mm of it runs off to the rivers` : '') : '',
            st.wettest ? row('Wettest land', mm(st.wettest.mPerYr), kind, `at ${latLonTxt(st.wettest.lat, st.wettest.lon)} — a windward slope or the rain belt`) : '',
            st.driest ? row('Driest thawed land', mm(st.driest.mPerYr), kind, `at ${latLonTxt(st.driest.lat, st.driest.lon)}`) : '',
            st.cycloneSeaShare != null ? row('Cyclone seas', pct(st.cycloneSeaShare), kind, st.cycloneSeaShare > 0 ? 'of the sea is warm enough for tropical cyclones (above 26.5 °C) and far enough from the equator to spin' : (r.rotation.locked ? 'not assessed on a locked planet' : 'no sea is both warm enough and turning fast enough')) : '',
        );
    } else rows.push(row('Rain', 'None', 'modelled', 'no surface water: wind and dust only'));
    // the belts: one row each, equator outward
    const belts = c.belts.map(b => {
        const rising = b.kind === 'hadley' ? 'rises at the equator, sinks at its edge' : b.kind === 'overturning' ? 'rises under the star' : '';
        return `<tr><td>${c.regime === 'locked' ? 'whole planet' : `${sig(b.fromDeg, 2)}°–${sig(b.toDeg, 2)}°`}</td><td>${esc(b.wind)}</td><td class="xp-note">${rising}</td></tr>`;
    }).join('');
    // the land's climates, as shares of the land
    let zones = '';
    if (st.landShare > 0.001 && wx.wet) {
        const zs = WX.ZONES.filter(z => z.id >= 2).map(z => ({ z, a: st.zoneArea[z.id] / st.landShare })).filter(x => x.a > 0.004).sort((p, q) => q.a - p.a);
        zones = `<table class="xp-table xp-zones"><tr class="xp-sec"><th colspan="3">The land’s climates <small>share of the land · named by temperature and by rain ÷ potential evaporation · no vegetation is implied</small></th></tr>
          ${zs.map(({ z, a }) => `<tr><td>${esc(z.name)}</td><td class="xp-zbar"><span style="width:${(a * 100).toFixed(1)}%"></span></td><td>${sig(a * 100, 2)} %</td></tr>`).join('')}</table>`;
    }
    // rain against latitude (zonal mean), one axis
    let chart = '';
    if (wx.wet && st.meanRainMPerYr > 0.001 && c.regime !== 'locked') {
        const W = 460, H = 150, L = 44, R = 10, T = 10, B = 30;
        const zm = WX.zonalMean(wx, 'rain', 36).map(p => ({ lat: p.latDeg, v: p.value * 1000 }));
        const ymax = Math.max(...zm.map(p => p.v)) * 1.1 || 1;
        const X = lat => L + (lat + 90) / 180 * (W - L - R), Y = v => T + (1 - v / ymax) * (H - T - B);
        const step = [100, 200, 500, 1000, 2000, 5000].find(sv => ymax / sv <= 4) || 5000;
        const yt = []; for (let v = 0; v <= ymax; v += step) yt.push(v);
        const edges = [];
        for (const b of c.belts) for (const sgn of [-1, 1]) if (b.toDeg < 89.5) edges.push(sgn * b.toDeg);
        chart = `<svg viewBox="0 0 ${W} ${H}" class="xp-profile" role="img" aria-label="Rain against latitude, averaged round the planet">
            ${yt.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="xp-grid"/><text x="${L - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" class="xp-ax">${v}</text>`).join('')}
            ${edges.map(e => `<line x1="${X(e).toFixed(1)}" x2="${X(e).toFixed(1)}" y1="${T}" y2="${H - B}" class="xp-grid" stroke-dasharray="3 3"/>`).join('')}
            ${[-90, -60, -30, 0, 30, 60, 90].map(v => `<text x="${X(v)}" y="${H - 14}" text-anchor="middle" class="xp-ax">${v === 0 ? '0°' : `${Math.abs(v)}°${v > 0 ? 'N' : 'S'}`}</text>`).join('')}
            <text x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle" class="xp-ax">latitude · rain (mm a year), averaged round the planet · dashed: cell edges</text>
            <polyline fill="none" stroke="${BELT_SERIES}" stroke-width="2" stroke-linejoin="round" points="${zm.map(p => `${X(p.lat).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')}"/>
            ${zm.map(p => `<circle cx="${X(p.lat).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="7" fill="transparent"><title>${Math.abs(p.lat).toFixed(0)}°${p.lat >= 0 ? 'N' : 'S'}: ${sig(p.v, 2)} mm a year</title></circle>`).join('')}
          </svg>`;
    }
    box.innerHTML = `<table class="xp-table">${rows.join('')}</table>
      <table class="xp-table xp-belts"><tr class="xp-sec"><th colspan="3">Winds at the ground <small>${c.regime === 'locked' ? 'toward the place the star is overhead' : 'by latitude, the same in both hemispheres'}</small></th></tr>${belts}</table>
      ${chart}${zones}
      <p class="xp-note">This is the weather the planet <b>could</b> have, not a forecast: nobody has observed weather on an exoplanet. How far the tropical cell reaches follows the planet’s spin (Held &amp; Hou), with one factor set so Earth’s ends at 30°; Earth’s three cells then come out by themselves. Rain is what the open water evaporates, put where air rises and where the wind carries it: interiors far from the sea are dry, windward slopes are wet, and the far side of a range is in a rain shadow. No storms are simulated, no monsoon and no ocean currents; the coefficients are from memory and unchecked.${d.kind === 'assumed' ? ` <b>The length of this planet’s day is unknown</b> — ${DAY_ASSUMED_H} h is assumed; move “Length of day” to see how much it matters.` : ''}</p>`;
}

// ── the habitat card (js/exoplanet/habitat.js) ─────────────────────────────
const HAB_SERIES = '#00a888';
const cssRgb = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
function renderHabitat(r, geo, hab) {
    const box = $('xp-habitat');
    const pct = v => (v == null ? '—' : `${sig(v * 100, 2)} %`);
    const lb = HB.lightBudget(r.star.teffK, r.light.S);
    const rows = [];
    if (lb) {
        rows.push(
            row('Visible light, facing the star', `${sig(lb.parMicromol, 3)} µmol m⁻² s⁻¹`, 'modelled', `${sig(lb.parVsEarth, 2)} × what Earth gets (${sig(lb.parEarthMicromol, 3)}) · 400–700 nm photons at the top of the air · ${sig(lb.parShare * 100, 2)} % of this star’s light is in that band (Sun ${sig(lb.parShareSun * 100, 2)} %)`),
            row('… counting redder light too', `${sig(lb.wideVsEarth, 2)} × Earth’s`, 'modelled', '400–1100 nm · a cool star’s light is mostly here'),
        );
    }
    const d = SK.describeStar(r.star, { ageGyr: hostNow().ageGyr });
    if (d?.xuvNowRatio != null && SUN_D.xuvNowRatio) {
        rows.push(row('X-rays + extreme UV at the top of the air', `${sig(r.light.S * d.xuvNowRatio / SUN_D.xuvNowRatio, 2)} × Earth’s`, 'modelled', 'air absorbs it before the ground; over time it strips water · flares are not modelled'));
    }
    if (!r.climate.solidSurface) {
        box.innerHTML = `<table class="xp-table">${rows.join('')}</table><p class="xp-note">No solid surface: there is no ground or sea here to assess.</p>`;
        return;
    }
    if (!hab) { box.innerHTML = `<table class="xp-table">${rows.join('')}</table>`; return; }
    const st = hab.stats, P = r.orbit.periodDays, steady = hab.steps === 1;
    if (st.darkShare > 0.001) rows.push(row('Ground the star never rises over', pct(st.darkShare), 'derived', 'this planet keeps one face to its star'));
    let bars = '', chart = '';
    if (!hab.wet) {
        rows.push(row('Liquid water at the surface', 'None', 'modelled', r.atmosphere.water === 'none' ? 'this world has no surface water' : 'too little air, or nowhere between freezing and boiling'));
    } else {
        if (st.landWindow != null) {
            rows.push(row('Land thawed and moist', steady ? `${pct(st.landWindow)} of the land` : `${pct(st.landWindow)} of the year`, 'modelled',
                steady ? 'no seasons here, so a place is open all year or never' : `${sig(st.landWindow * P, 2)} of its ${sig(P, 3)} days, averaged over the land · the same model gives Earth-like worlds 31–40 %`));
            if (st.lostTo) {
                const parts = [['cold', st.lostTo.cold], ['dryness', st.lostTo.dry], ['heat', st.lostTo.hot]].filter(x => x[1] > 0.005).sort((p, q) => q[1] - p[1]);
                rows.push(row('What shuts the land out', parts.length ? parts.map(([nm, v]) => `${nm} ${sig(v * 100, 2)} %`).join(' · ') : 'nothing', 'modelled', 'of the land’s time outside the window'));
            }
        }
        if (st.seaOpen != null) rows.push(row('Sea free of ice', steady ? `${pct(st.seaOpen)} of the sea` : `${pct(st.seaOpen)} of the year`, 'modelled', steady ? '' : 'averaged over the sea'));
        const cls = HB.HABITATS.map((h, i) => ({ h, a: st.classArea[i] })).filter(x => x.a > 0.004);
        const sw = h => {
            const m = { opensea: [1, 0, true], seasonalice: [0.5, 1, true], icesea: [0, 1, true], yearround: [1, 0, false], long: [0.72, 0, false], short: [0.3, 0, false], brief: [0.05, 0, false], frozen: [0, 1, false], dry: [0, 2, false], hot: [0, 3, false], nowater: [0, 4, false] }[h.key];
            return cssRgb(HB.habitatColour(...m));
        };
        bars = `<table class="xp-table xp-zones xp-habs"><tr class="xp-sec"><th colspan="3">The surface, by its liquid-water window <small>share of the whole planet · colours as on the Habitat map</small></th></tr>
          ${cls.map(({ h, a }) => `<tr><td><i style="background:${sw(h)}"></i>${esc(h.name)}</td><td class="xp-zbar"><span style="width:${(a * 100).toFixed(1)}%;background:${HAB_SERIES}"></span></td><td>${sig(a * 100, 2)} %</td></tr>`).join('')}</table>`;
        const pts = st.profile.filter(p => p.share != null);
        if (!r.rotation.locked && pts.length > 3) {
            const W = 460, H = 150, L = 44, R = 10, T = 10, B = 30;
            const X = lat => L + (lat + 90) / 180 * (W - L - R), Y = v => T + (1 - v) * (H - T - B);
            // break the line where a latitude band has no land
            const runs = []; let cur = [];
            for (const p of st.profile) { if (p.share == null) { if (cur.length) runs.push(cur); cur = []; } else cur.push(p); }
            if (cur.length) runs.push(cur);
            chart = `<svg viewBox="0 0 ${W} ${H}" class="xp-profile" role="img" aria-label="Share of the year the land is thawed and moist, against latitude">
              ${[0, 0.25, 0.5, 0.75, 1].map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="xp-grid"/><text x="${L - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" class="xp-ax">${v * 100} %</text>`).join('')}
              ${[-90, -60, -30, 0, 30, 60, 90].map(v => `<text x="${X(v)}" y="${H - 14}" text-anchor="${v === 90 ? 'end' : v === -90 ? 'start' : 'middle'}" class="xp-ax">${v === 0 ? '0°' : `${Math.abs(v)}°${v > 0 ? 'N' : 'S'}`}</text>`).join('')}
              <text x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle" class="xp-ax">latitude · share of the year the land is thawed and moist${runs.length > 1 ? ' · gaps: no land' : ''}</text>
              ${runs.map(run => (run.length > 1 ? `<polyline fill="none" stroke="${HAB_SERIES}" stroke-width="2" stroke-linejoin="round" points="${run.map(p => `${X(p.latDeg).toFixed(1)},${Y(p.share).toFixed(1)}`).join(' ')}"/>` : `<circle cx="${X(run[0].latDeg).toFixed(1)}" cy="${Y(run[0].share).toFixed(1)}" r="2.5" fill="${HAB_SERIES}"/>`)).join('')}
              ${pts.map(p => `<circle cx="${X(p.latDeg).toFixed(1)}" cy="${Y(p.share).toFixed(1)}" r="7" fill="transparent"><title>${Math.abs(p.latDeg).toFixed(0)}°${p.latDeg >= 0 ? 'N' : 'S'}: ${sig(p.share * 100, 2)} % of the year</title></circle>`).join('')}
            </svg>`;
        }
    }
    box.innerHTML = `<table class="xp-table">${rows.join('')}</table>${chart}${bars}
      <p class="xp-note">This card assumes <b>no life</b>. It says where the surface could hold liquid water in the open, for how much of the year, and how much usable light falls there. “Thawed and moist” means the ground is between freezing and boiling and holds at least half the water the air could take from it; the ground is treated as a 15 cm bucket that rain fills, evaporation drains and snow tops up at the thaw. The light is a black body at the star’s temperature, without clouds; 400–700 nm is the band Earth’s photosynthesis uses, quoted as a yardstick. It runs short at Earth’s middle latitudes, where the seasons model’s winters are at the harsh end. No groundwater, no rivers feeding dry land, no ocean under ice. The threshold and the bucket depth are from memory and unchecked.</p>`;
}

function renderNotes(r) {
    const notes = [...r.notes];
    if (r.atmosphere.assumed) notes.unshift('No measurement constrains this planet’s atmosphere: the one shown is a default assumption (Earth-like where the planet could hold air, bare where it likely could not, an envelope for gas planets). Change it in the Parameters panel beside the view.');
    if (r.light.hz?.extrapolated) notes.push('This star is outside the temperature range the habitable-zone fit was made for; its edges are evaluated at the nearest valid temperature.');
    $('xp-notes').innerHTML = notes.map(n => `<li>${esc(n)}</li>`).join('');
    $('xp-notes').hidden = !notes.length;
}

// ── the reader's world: type, seed, and the link that carries them ──────────
const clumpTxt = v => (v > 0 ? `${Math.round(v * 100)} %` : 'off');
const grainTxt = v => (Math.abs(v - 1) < 0.02 ? 'as seeded' : v < 1 ? `broader ×${sig(1 / v, 2)}` : `finer ×${sig(v, 2)}`);
const latBiasTxt = v => (Math.abs(v) < 0.025 ? 'anywhere' : `${Math.round(Math.abs(v) * 100)} % toward the ${v > 0 ? 'poles' : 'equator'}`);
/** A world type sets the reader's own inputs (geology + atmosphere/water); 'auto' clears them. */
function applyWorld(id) {
    const w = GEO.WORLD_TYPES.find(x => x.id === id) || GEO.WORLD_TYPES[0];
    const seed = S.geoOpts.seed;
    S.geoOpts = { ...GEO_DEFAULTS(), seed, world: w.id };
    if (w.id === 'auto') { S.opts.atmosphere = 'auto'; S.opts.water = 'auto'; }
    else {
        Object.assign(S.geoOpts, { regime: w.regime, gelM: w.gelM, continentalFraction: w.continentalFraction ?? null, nPlates: w.nPlates ?? null, clump: w.continentClump ?? 0, grain: w.continentGrain ?? 1, latBias: w.continentLatBias ?? 0 });
        S.opts.atmosphere = w.atmosphere; S.opts.water = w.water;
    }
    S.opts.albedo = S.opts.tau = S.opts.epsilon = S.opts.pressureBar = null;
}
/** After any geography control: recompute, and write seed/world into the URL so the link reproduces the world. */
function geoChanged() {
    recompute();
    if (S.design) return;                                    // a designed world's link is its whole design
    const u = new URL(location.href);
    if (S.geoOpts.seed != null) u.searchParams.set('seed', String(S.geoOpts.seed)); else u.searchParams.delete('seed');
    if (S.geoOpts.world !== 'auto') u.searchParams.set('world', S.geoOpts.world); else u.searchParams.delete('world');
    history.replaceState(null, '', u);
}

// ── geography panel ─────────────────────────────────────────────────────────
const UNIT_CSS = GEO.UNITS.map(u => `rgb(${u.colour.map(c => Math.round(c * 255)).join(',')})`);
const latLonTxt = (lat, lon) => `${sig(Math.abs(lat * 180 / Math.PI), 2)}°${lat >= 0 ? 'N' : 'S'} ${sig(Math.abs(lon * 180 / Math.PI), 3)}°${lon >= 0 ? 'E' : 'W'}`;
function renderGeography(r, geo) {
    const box = $('xp-geo');
    const ctl = $('xp-geo-ctls');
    if (!geo) {
        ctl.hidden = true;
        box.innerHTML = '<p class="xp-note">No solid surface, so no geography.</p>';
        return;
    }
    ctl.hidden = false;
    const g = geo.geo, st = g.stats;
    const o = S.geoOpts;
    const water = r.atmosphere.water !== 'none';
    const regKind = geo.regime === 'magma' ? 'modelled' : o.regime === 'auto' ? 'assumed' : 'whatif';
    const seedKind = o.seed == null ? 'assumed' : 'whatif';
    const km = v => `${sig(v, 2)} km`;
    const big = v => (v >= 1e6 ? `${sig(v / 1e6, 2)} million` : sig(v, 2));
    const rows = [
        row('Seed', `${seedNow()}`, seedKind, o.seed == null ? 'this planet’s own, from its name — where its plates and plumes are is invented' : 'your seed — where its plates and plumes are is invented'),
        row('Tectonics', GEO.REGIMES[geo.regime], regKind, o.regime === 'auto' || geo.regime === 'magma' ? geo.regimeDefault.why : ''),
        geo.regime === 'mobile' ? row('Plates', `${st.plates}`, 'assumed', `ridges ${big(st.boundaryKm.divergent)} km · trenches &amp; collisions ${big(st.boundaryKm.convergent)} km · transforms ${big(st.boundaryKm.transform)} km`) : '',
        geo.regime === 'mobile' ? row('Continental crust', `${sig(st.continentalFraction * 100, 2)} % of the surface`, o.continentalFraction != null ? 'whatif' : 'assumed') : '',
        row('Water', water ? `${sig(geo.gelM / 1000, 3)} km deep if spread evenly` : 'None', o.gelM != null && water ? 'whatif' : 'assumed', water ? `Earth’s oceans: ${sig(GEO.EARTH_GEL_M / 1000, 3)} km` : ''),
        g.seaKm != null ? row('Ocean', `${sig(st.oceanFraction * 100, 3)} % of the surface`, 'modelled', st.meanOceanDepthKm != null ? `mean depth ${km(st.meanOceanDepthKm)} · deepest ${km(-st.deepest.km)} (${esc(GEO.UNITS.find(u => u.key === st.deepest.unit).name.toLowerCase())})` : '') : '',
        row(g.seaKm != null ? 'Highest point' : 'Highest point (above the median)', `${km(st.highest.km)}`, 'modelled', `${esc(GEO.UNITS.find(u => u.key === st.highest.unit).name.toLowerCase())}, ${latLonTxt(st.highest.lat, st.highest.lon)}`),
        row('Tallest a mountain can stand', km(g.capKm), 'modelled', `rock strength ÷ gravity: 10 km × (g⊕ / g)`),
        g.seaKm != null ? row('Land masses', `${st.continents} large${st.landMasses.count > st.continents ? ` · ${st.landMasses.count - st.continents} islands` : ''}`, 'modelled',
            `${st.landMasses.largestShareOfLand != null ? `the largest holds ${sig(st.landMasses.largestShareOfLand * 100, 2)} % of the land` : ''}${st.meanLandKm != null ? ` · mean height ${km(st.meanLandKm)}` : ''}`) : '',
        st.erodedKm3 > 0 ? row('Rivers', `${g.rivers.length} river reaches · ${st.lakes} lake cells`, 'modelled', `${big(st.erodedKm3)} km³ of rock carried to the sea`) : '',
        geo.lapse.kPerKm > 0 ? row('Colder with height', `${sig(geo.lapse.kPerKm, 2)} K per km`, 'assumed', `${esc(geo.lapse.basis)}; air couples to the ground ×${sig(geo.lapse.coupling, 2)}`) : '',
    ];
    // hypsometry: area against height, one axis
    const h = st.hypsometry;
    const W = 460, H = 150, L = 40, R = 10, T = 10, B = 30;
    const x0 = h.startKm, x1 = h.startKm + h.area.length * h.binKm;
    const ymax = Math.max(...h.area) * 1.08;
    const X = v => L + (v - x0) / (x1 - x0) * (W - L - R), Y = a => T + (1 - a / ymax) * (H - T - B);
    const bars = h.area.map((a, i) => {
        const lo = x0 + i * h.binKm, mid = lo + h.binKm / 2;
        const fill = g.seaKm != null ? (mid < 0 ? '#3987e5' : '#c9a173') : '#a59a8e';
        return `<rect x="${X(lo).toFixed(1)}" y="${Y(a).toFixed(1)}" width="${Math.max(X(lo + h.binKm) - X(lo) - 0.5, 0.5).toFixed(1)}" height="${(Y(0) - Y(a)).toFixed(1)}" fill="${fill}"/>`;
    }).join('');
    const ticks = []; const stp = x1 - x0 > 24 ? 5 : 2;
    for (let v = Math.ceil(x0 / stp) * stp; v <= x1; v += stp) ticks.push(v);
    const units = st.unitArea.map((a, i) => ({ a, i })).filter(u => u.a > 0.004).sort((p, q) => q.a - p.a);
    box.innerHTML = `
      <table class="xp-table">${rows.join('')}</table>
      <svg viewBox="0 0 ${W} ${H}" class="xp-profile" role="img" aria-label="Share of the surface at each height">
        ${ticks.map(v => `<text x="${X(v)}" y="${H - 14}" text-anchor="middle" class="xp-ax">${v}</text>`).join('')}
        <text x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle" class="xp-ax">height ${g.seaKm != null ? 'above sea level' : 'above the median'} (km) · share of the surface</text>
        ${bars}
        ${g.seaKm != null ? `<line x1="${X(0)}" x2="${X(0)}" y1="${T}" y2="${H - B}" class="xp-ice-line"/>` : ''}
      </svg>
      <div class="xp-keys xp-units">${units.map(u => `<span><i style="background:${UNIT_CSS[u.i]}"></i>${esc(GEO.UNITS[u.i].name)} ${sig(u.a * 100, 2)} %</span>`).join('')}</div>
      <p class="xp-note">${geo.stale ? '<b>Updating the rivers…</b> ' : ''}${geo.regime === 'mobile' ? 'Two humps in the heights — continents and ocean floor — are what plates make: two kinds of crust floating at two levels. ' : geo.regime === 'stagnant' ? 'One rigid shell: no plates, no continents; the heights are crust thickness, plume volcanoes and old impact basins. ' : ''}The SEED (where the plates and plumes are) is invented — “New seed” rolls another. Everything else follows from rules: plate motions, floating crust, cooling sea floor, volcano growth, the strength of rock, the water you set, and rain carving rivers.</p>`;
    $('xp-regime').value = geo.regime === 'magma' ? 'auto' : o.regime;
    $('xp-regime').disabled = geo.regime === 'magma';
    const gel = $('xp-gel');
    if (document.activeElement !== gel) gel.value = Math.log10(1 + geo.gelM);
    gel.disabled = !water;
    $('xp-gel-v').textContent = water ? `${sig(geo.gelM / 1000, 3)} km` : '—';
    const cont = $('xp-cont');
    if (document.activeElement !== cont) cont.value = st.continentalFraction;
    cont.disabled = geo.regime !== 'mobile';
    $('xp-cont-v').textContent = geo.regime === 'mobile' ? `${sig(st.continentalFraction * 100, 2)} %` : '—';
    const world = GEO.WORLD_TYPES.find(w => w.id === o.world) || GEO.WORLD_TYPES[0];
    if (!$('xp-world').options.length) $('xp-world').innerHTML = GEO.WORLD_TYPES.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    $('xp-world').value = world.id;
    $('xp-world-blurb').textContent = world.blurb + (world.id === 'auto' ? '' : ' The climate still follows this planet’s real star and orbit.');
    const seedEl = $('xp-seed');
    if (document.activeElement !== seedEl) seedEl.value = String(seedNow());
    $('xp-seed-own').disabled = o.seed == null;
    const mobile = geo.regime === 'mobile';
    const setR = (id, v, txt, dis) => { const el = $(id); if (document.activeElement !== el) el.value = v; $(id + '-v').textContent = txt; el.disabled = dis; };
    setR('xp-clump', o.clump, clumpTxt(o.clump), !mobile);
    setR('xp-grain', Math.log2(o.grain), grainTxt(o.grain), !mobile);
    setR('xp-latbias', o.latBias, latBiasTxt(o.latBias), !mobile);
    setR('xp-plates', o.nPlates ?? 0, o.nPlates ? `${st.plates}` : `auto (${st.plates})`, !mobile);
    setR('xp-plumes', o.nPlumes ?? -1, o.nPlumes != null ? `${g.volcanoes.length}` : `auto (${g.volcanoes.length})`, geo.regime === 'magma');
}

// ── the climate profile (EBM) ──────────────────────────────────────────────
// Temperature against latitude (a rotating planet) or against the angle from
// the substellar point (a locked one), with both climates when there are
// two. Drawn from the kernel's solution; one axis, never a second y scale.
function renderClimate(r) {
    const box = $('xp-climate');
    const e = r.climate.ebm;
    $('xp-start-wrap').hidden = !(e && e.bistable);
    if (!e) {
        box.innerHTML = r.climate.solidSurface
            ? '<p class="xp-note">Showing the simple pattern (an assumed redistribution ε, no ice). Switch “Climate model” to the energy-balance model for heat transport and ice.</p>'
            : '<p class="xp-note">No solid surface, so no surface climate to model.</p>';
        return;
    }
    const locked = r.rotation.locked;
    const pts = sol => sol.x.map((x, i) => [locked ? Math.acos(x) * 180 / Math.PI : Math.asin(x) * 180 / Math.PI, sol.T[i]]);
    const cur = pts(e.sol), oth = e.bistable ? pts(e.other) : null;
    const all = [...cur, ...(oth || [])].map(p => p[1]).concat([ICE.centreK]);
    let lo = Math.min(...all), hi = Math.max(...all);
    const pad = Math.max(5, (hi - lo) * 0.08); lo -= pad; hi += pad;
    const W = 460, H = 190, L = 44, R = 10, T = 10, B = 30;
    const X = d => locked ? L + (d / 180) * (W - L - R) : L + ((d + 90) / 180) * (W - L - R);
    const Y = k => T + (1 - (k - lo) / (hi - lo)) * (H - T - B);
    const path = p => p.map(([d, k], i) => `${i ? 'L' : 'M'}${X(d).toFixed(1)},${Y(k).toFixed(1)}`).join('');
    const ticksY = []; const step = (hi - lo) > 400 ? 200 : (hi - lo) > 150 ? 50 : 20;
    for (let k = Math.ceil(lo / step) * step; k <= hi; k += step) ticksY.push(k);
    const ticksX = locked ? [0, 45, 90, 135, 180] : [-90, -60, -30, 0, 30, 60, 90];
    const freeze = ICE.centreK >= lo && ICE.centreK <= hi && r.atmosphere.water !== 'none'
        ? `<line x1="${L}" x2="${W - R}" y1="${Y(ICE.centreK)}" y2="${Y(ICE.centreK)}" class="xp-ice-line"/><text x="${W - R - 2}" y="${Y(ICE.centreK) - 3}" text-anchor="end" class="xp-ax">sea ice forms</text>` : '';
    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" class="xp-profile" role="img" aria-label="Surface temperature profile">
        ${ticksY.map(k => `<line x1="${L}" x2="${W - R}" y1="${Y(k)}" y2="${Y(k)}" class="xp-grid"/><text x="${L - 5}" y="${Y(k) + 3}" text-anchor="end" class="xp-ax">${k}</text>`).join('')}
        ${ticksX.map(d => `<text x="${X(d)}" y="${H - 14}" text-anchor="middle" class="xp-ax">${d}°</text>`).join('')}
        <text x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle" class="xp-ax">${locked ? 'angle from the point under the star (0° = noon, 180° = midnight)' : 'latitude'}</text>
        <text x="10" y="${(T + H - B) / 2}" transform="rotate(-90 10 ${(T + H - B) / 2})" text-anchor="middle" class="xp-ax">K</text>
        ${freeze}
        ${oth ? `<path d="${path(oth)}" class="xp-curve xp-curve-alt"/>` : ''}
        <path d="${path(cur)}" class="xp-curve"/>
      </svg>`;
    const startBox = $('xp-start-wrap');
    startBox.hidden = !e.bistable;
    if (e.bistable) {
        const warm = e.start === 'warm' ? e.sol : e.other, cold = e.start === 'warm' ? e.other : e.sol;
        $('xp-bistable').innerHTML = `<b>Two climates are possible under the same starlight.</b> Started warm, the planet settles at ${sig(warm.meanK, 3)} K${warm.iceEdgeDeg != null ? ` with ice poleward of ${sig(warm.iceEdgeDeg, 2)}°` : ''}; started frozen, its ice reflects enough light to stay frozen at ${sig(cold.meanK, 3)} K. Which one a real planet is in depends on its history — the dashed line is the one not shown on the globe.`;
    }
}

// ── transits and eclipses ──────────────────────────────────────────────────
// ── the star, beside the Sun (js/exoplanet/star.js computes every number) ──
const SUN_D = SK.SUN_DESCRIPTION();
function starDrawNote(r) {
    const look = lookOf(r, hostNow().ageGyr);
    const spin = look.spinDays ? `it turns once every ${sig(look.spinDays, 2)} days (modelled)` : 'it is not spun — no spin law covers a star of this mass';
    const spots = look.spots != null ? 'its spots are drawn in proportion to its modelled X-ray activity, in an invented pattern' : 'it is drawn without spots, because its activity cannot be computed';
    return `The star’s limb darkening and colour come from a grey-atmosphere model at its temperature (a model that darkens the Sun’s limb ~9 % too much); ${spin}; ${spots}.`;
}

// ── S3 · swap the star ─────────────────────────────────────────────────────
const SWAP_AGE_TEXT = {
    system: 'kept at the system’s own age',
    assumed: 'at the assumed 5 Gyr (the system’s age is not catalogued)',
    star: 'at its own catalogued age — the system’s age is past the end of its life',
    'half-life': 'halfway through its life — the system’s age is past the end of it',
};
function renderSwap(r) {
    const sel = $('xp-swap'), sw = swapped();
    if (!sel.options.length) {
        sel.innerHTML = `<option value="">Its own star</option>` + SK.STAR_PRESETS.map(x => {
            const h = S.cat.stars.find(s => s.name === x.name);
            return h ? `<option value="${x.id}">${esc(x.kind)} — ${esc(x.name)}${h.spectralType ? ` (${esc(h.spectralType)})` : ''}</option>` : '';
        }).join('');
    }
    sel.value = S.swap.id || '';
    for (const b of document.querySelectorAll('[data-swapmode]')) {
        b.setAttribute('aria-pressed', String(b.dataset.swapmode === S.swap.mode));
        b.disabled = !S.swap.id;
    }
    const note = $('xp-swap-note');
    if (!S.swap.id) { note.textContent = 'Put a different real star at the centre of this system. Its temperature, mass, radius and age are the catalogue’s own; the swap is a what-if and everything it changes is badged pink.'; return; }
    if (!sw) { note.textContent = 'That swap cannot be made: not enough is known about one of the two stars, or the planet has no orbit.'; return; }
    const ownName = S.planet.host?.name;
    const own = ownName === 'Sun' ? 'the Sun' : (ownName || 'its own star');
    const move = sw.mode === 'sunlight'
        ? `The planet is moved to ${sig(sw.planet.aAU, 3)} AU (×${sig(sw.factor, 3)}) so it gets the same starlight it had around ${esc(own)} — what still changes is the light’s colour, the tides, the year (${sig(r.orbit.periodDays, 3)} days) and the star’s X-ray and ultraviolet history.`
        : `The planet stays at ${sig(sw.planet.aAU, 3)} AU, so it now gets ×${sig(sw.sNew / sw.sOld, 3)} the starlight it had around ${esc(own)}; the year becomes ${sig(r.orbit.periodDays, 3)} days.`;
    note.textContent = `${move} The star is ${SWAP_AGE_TEXT[sw.ageNote]}. The rest of the system is not drawn — its orbits belonged to the old star.`;
}

function renderStar(r) {
    const h = hostNow();
    renderSwap(r);
    const d = SK.describeStar(r.star, { ageGyr: h.ageGyr });
    const box = $('xp-star');
    if (!d.ok) { box.innerHTML = '<p class="xp-empty">Not enough is known about this star to describe it.</p>'; return; }
    const sp = d.spectral;
    const cat = h.spectralType ? ` (catalogued as ${esc(h.spectralType)})` : '';
    const isSun = h.name === 'Sun';
    const lede = isSun
        ? `The Sun is a yellow dwarf, class G2: the yardstick every other star here is measured against, ${sig(d.age.fraction * 100, 2)} % of the way through its ${sig(d.age.msLifetimeGyr, 2)}-billion-year life on the main sequence.`
        : `${esc(h.name || 'This star')} is ${sp.text}, class ${sp.label}${cat}: `
        + `${sig(r.star.massSun, 2)}× the Sun’s mass and ${sig(r.star.luminositySun, 2)}× as bright, `
        + `${sig(d.age.fraction * 100, 2)} % of the way through its ${sig(d.age.msLifetimeGyr, 2)}-billion-year life on the main sequence${d.age.assumed ? ' (its age is not catalogued — 5 Gyr assumed)' : ''}.`;
    const sci = v => {
        if (!(v > 0)) return '—';
        if (v >= 1e-2 && v < 1e4) return sig(v, 2);
        const e = Math.floor(Math.log10(v)), m = v / 10 ** e;
        return `${sig(m, 2)}×10<sup>${String(e).replace('-', '−')}</sup>`;
    };
    const ageKind = h.swapped ? 'whatif' : d.age.assumed ? 'assumed' : 'measured';
    const R = (label, v, sun, kind, hint = '') =>
        `<tr><th scope="row">${label}</th><td class="xp-v">${v}${hint ? ` <small>${hint}</small>` : ''}</td><td class="xp-sun">${sun}</td><td>${badge(kind)}</td></tr>`;
    const rot = d.rotation, act = d.activity;
    const rotTxt = rot.ok ? `${sig(rot.periodDays, 2)} days` : '—';
    const rotHint = rot.ok ? `${sig(rot.rangeDays[0], 2)}–${sig(rot.rangeDays[1], 2)} d for a fast or slow starter` : esc(rot.reason);
    const actTxt = act.ok ? (act.saturated ? 'saturated — as active as a star gets' : `Rossby ${sig(act.rossby, 2)}`) : '—';
    const xTxt = act.ok ? `${sci(act.xrayRatio)} of its light` : '—';
    const rows = [
        `<tr><th scope="col"></th><th scope="col">This star</th><th scope="col">The Sun</th><th scope="col"></th></tr>`,
        h.spectralType
            ? R('Class', esc(h.spectralType), 'G2V', 'measured', `~${sp.label} from its temperature`)
            : R('Class', sp.label, 'G2', 'derived', 'from its temperature'),
        R('Surface temperature', `${sig(r.star.teffK, 4)} K`, `${sig(SK.SUN.teffK, 4)} K`, 'measured', `peak colour ${sig(d.peakNm, 3)} nm`),
        R('Surface gravity', `${sig(d.gravityG, 2)} g`, `${sig(SUN_D.gravityG, 2)} g`, 'derived', `log g ${sig(d.logg, 3)}`),
        R('Mean density', `${sig(d.densityGcc, 2)} g/cm³`, `${sig(SUN_D.densityGcc, 2)} g/cm³`, 'derived'),
        R('Escape speed (surface)', `${sig(d.escapeKms, 3)} km/s`, `${sig(SUN_D.escapeKms, 3)} km/s`, 'derived'),
        R('Age', `${sig(d.age.gyr, 2)} Gyr`, `${sig(SK.SUN.ageGyr, 3)} Gyr`, ageKind, `main sequence lasts ~${sig(d.age.msLifetimeGyr, 2)} Gyr`),
        R('Where it gives Earth’s sunlight', `${sig(d.earthEquivalentAU, 2)} AU`, '1 AU', 'derived'),
        R('Spin (equator)', rotTxt, `${sig(SUN_D.rotation.periodDays, 2)} d`, 'modelled', rotHint),
        R('Magnetic activity', actTxt, `Rossby ${sig(SUN_D.activity.rossby, 2)}`, 'modelled', act.ok ? 'spin ÷ convective turnover time' : esc(act.reason || '')),
        R('X-rays (from its spin)', xTxt, sci(SUN_D.activity.xrayRatio), 'modelled', act.ok ? `${sci(act.xrayErgS)} erg/s` : ''),
        R('X-ray + extreme UV (drives water loss)', `${sci(d.xuvNowRatio)} of its light`, sci(SUN_D.xuvNowRatio), 'modelled',
            d.age.gyr <= d.xuvSatGyr ? `still saturated — it stays so until ${fmtAge(d.xuvSatGyr)}` : `was saturated for its first ${fmtAge(d.xuvSatGyr)}`),
    ];
    const agree = d.rotationSatGyr != null
        ? ` The two estimates of how long it stayed at its most active — from its spin (${fmtAge(d.rotationSatGyr)}) and from the X-ray history used for water loss (${fmtAge(d.xuvSatGyr)}) — come from independent studies and are shown as they fall.`
        : '';
    box.innerHTML = `<p class="xp-star-lede">${lede}</p>
      <table class="xp-table xp-star-t">${rows.join('')}</table>
      <p class="xp-note">Spin follows Barnes (2010) from a typical starting spin of 1.1 days; activity follows Wright et al. (2011). Both are calibrated on stars between about 0.15 and 1.25 solar masses, and outside that range they are not used.${agree} The Sun's own column is the same rules run on the IAU's nominal Sun.</p>`;
}
const fmtAge = g => (g >= 1 ? `${sig(g, 2)} Gyr` : `${sig(g * 1000, 2)} Myr`);

function renderTransit(r) {
    const box = $('xp-transit');
    const p = S.planet;
    const g = TR.transitGeometry({ aAU: r.orbit.aAU, periodDays: r.orbit.periodDays, starRadiusSun: r.star.radiusSun, rE: r.size.rE, incDeg: p.inclinationDeg });
    if (!g) { box.innerHTML = '<p class="xp-empty">No geometry.</p>'; return; }
    // A planet that misses its star from here is drawn as an observer in its
    // orbital plane would see it (a central crossing), and the note says so.
    const gc = g.transits ? g : TR.transitGeometry({ aAU: r.orbit.aAU, periodDays: r.orbit.periodDays, starRadiusSun: r.star.radiusSun, rE: r.size.rE });
    const lc = TR.lightCurve(gc);
    const ecl = TR.eclipseDepth({ k: g.k, aR: g.aR, bondAlbedo: r.climate.effectiveAlbedo ?? r.atmosphere.albedo, dayK: r.climate.dayK, teffK: r.star.teffK, lambdaUm: 4.5 });
    const ppm = v => v >= 1e-3 ? `${sig(v * 100, 3)} %` : `${sig(v * 1e6, 3)} ppm`;
    const hours = d => d * 24 < 1 ? `${sig(d * 1440, 3)} min` : `${sig(d * 24, 3)} h`;
    const W = 460, H = 170, L = 52, R = 10, T = 10, B = 30;
    const lo = 1 - lc.depth * 1.15, hi = 1 + lc.depth * 0.12;
    const X = t => L + ((t + lc.halfSpanDays) / (2 * lc.halfSpanDays)) * (W - L - R);
    const Y = f => T + (1 - (f - lo) / (hi - lo)) * (H - T - B);
    const d = lc.tDays.map((t, i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(lc.flux[i]).toFixed(1)}`).join('');
    const hTick = lc.halfSpanDays * 24 > 6 ? 2 : lc.halfSpanDays * 24 > 2 ? 1 : 0.5;
    const tks = []; for (let h = -Math.floor(lc.halfSpanDays * 24 / hTick) * hTick; h <= lc.halfSpanDays * 24 + 1e-9; h += hTick) tks.push(h);
    const status = !g.incKnown
        ? 'The catalogue gives no orbital tilt for this planet, so the dip is drawn for a central crossing — a what-if, not an observation.'
        : g.transits ? `Its orbit is tilted ${sig(g.incDeg, 4)}° to our line of sight: seen from Earth it crosses its star${g.b > 1 - g.k ? ', grazing the edge' : ''}.`
            : `Its orbit is tilted ${sig(g.incDeg, 4)}° to our line of sight: seen from Earth it never crosses its star. The dip is what an observer in the orbit's plane would see.`;
    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" class="xp-profile" role="img" aria-label="Transit light curve">
        <line x1="${L}" x2="${W - R}" y1="${Y(1)}" y2="${Y(1)}" class="xp-grid"/>
        <line x1="${L}" x2="${W - R}" y1="${Y(1 - lc.depth)}" y2="${Y(1 - lc.depth)}" class="xp-grid"/>
        <text x="${L - 5}" y="${Y(1) + 3}" text-anchor="end" class="xp-ax">100 %</text>
        <text x="${L - 5}" y="${Y(1 - lc.depth) + 3}" text-anchor="end" class="xp-ax">−${ppm(lc.depth)}</text>
        ${tks.map(h => `<text x="${X(h / 24)}" y="${H - 14}" text-anchor="middle" class="xp-ax">${h > 0 ? '+' : ''}${h}h</text>`).join('')}
        <text x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle" class="xp-ax">hours from mid-transit · starlight received</text>
        <path d="${d}" class="xp-curve"/>
      </svg>
      <table class="xp-table">
        ${row('Depth of the dip', ppm(lc.depth), 'derived', 'with a Sun-like limb darkening')}
        ${row('Crossing time', hours(gc.t14Days), 'derived', g.incKnown && g.transits ? `impact parameter ${sig(g.b, 2)}` : 'central crossing drawn')}
        ${row('Eclipse depth, 4.5 µm', ppm(ecl.thermal), 'modelled', 'its own heat, hidden behind the star (blackbody)')}
        ${row('Eclipse depth, reflected', ppm(ecl.reflected), 'modelled', 'starlight it reflects (Lambert sphere)')}
      </table>
      <p class="xp-note">${status}${r.orbit.e > 0.05 ? ' Timing is for a circular orbit; this one is eccentric (e = ' + sig(r.orbit.e, 2) + ').' : ''}</p>`;
}

// ── what-if controls ───────────────────────────────────────────────────────
function renderControls(r) {
    const a = r.atmosphere;
    $('xp-atm').value = S.opts.atmosphere;
    $('xp-water').value = S.opts.water;
    $('xp-lock').value = S.opts.locked;
    const set = (id, v, txt) => { const el = $(id); if (document.activeElement !== el) el.value = v; $(id + '-v').textContent = txt; };
    const alb = r.climate.ebm ? r.climate.ebm.openAlbedo : a.albedo;
    set('xp-albedo', alb, sig(alb, 2));
    set('xp-tau', Math.log10(a.tau + 0.01), sig(a.tau, 3));
    set('xp-eps', a.epsilon, sig(a.epsilon, 2));
    $('xp-model').value = S.opts.climateModel;
    set('xp-obl', r.climate.obliquityDeg ?? 0, `${sig(r.climate.obliquityDeg ?? 0, 3)}°`);
    $('xp-obl').disabled = !r.climate.ebm || r.rotation.locked;
    set('xp-day', Math.log10(r.rotation.dayHours), dayTxt(r.rotation.dayHours));
    $('xp-day').disabled = r.rotation.locked || !r.climate.solidSurface;
    $('xp-eps').disabled = !!r.climate.ebm || !r.climate.solidSurface;
    $('xp-model').disabled = !r.climate.solidSurface;
    $('xp-albedo-label').textContent = r.climate.ebm ? 'Albedo of open ground' : 'Bond albedo';
    for (const b of document.querySelectorAll('[data-start]')) b.setAttribute('aria-pressed', String(b.dataset.start === S.opts.climateStart));
    set('xp-pres', Math.log10(Math.max(a.pressureBar || 0.001, 0.001)), a.pressureBar ? `${sig(a.pressureBar, 3)} bar` : '—');
    const solid = r.climate.solidSurface;
    for (const id of ['xp-tau', 'xp-pres', 'xp-water']) $(id).disabled = !solid;
    set('xp-sa', Math.log2(S.scale.a), `×${sig(S.scale.a, 3)}`);
    set('xp-sm', Math.log2(S.scale.m), `×${sig(S.scale.m, 3)}`);
    set('xp-sr', Math.log2(S.scale.r), `×${sig(S.scale.r, 3)}`);
    $('xp-sm').disabled = !(S.planet.massMJ > 0);
    $('xp-sr').disabled = !(S.planet.radiusRJ > 0);
    // which controls the reader has moved (a pink dot each, a count per group)
    const o = S.opts, g = S.geoOpts;
    const changed = {
        'xp-model': o.climateModel !== 'ebm', 'xp-atm': o.atmosphere !== 'auto', 'xp-water': o.water !== 'auto', 'xp-albedo': o.albedo != null,
        'xp-tau': o.tau != null, 'xp-eps': o.epsilon != null, 'xp-pres': o.pressureBar != null, 'xp-obl': o.obliquityDeg != null, 'xp-lock': o.locked !== 'auto', 'xp-day': o.dayHours != null,
        'xp-sa': S.scale.a !== 1, 'xp-sm': S.scale.m !== 1, 'xp-sr': S.scale.r !== 1,
        'xp-world': g.world !== 'auto', 'xp-regime': g.regime !== 'auto', 'xp-gel': g.gelM != null, 'xp-cont': g.continentalFraction != null,
        'xp-clump': g.clump > 0, 'xp-grain': g.grain !== 1, 'xp-latbias': g.latBias !== 0, 'xp-plates': g.nPlates != null, 'xp-plumes': g.nPlumes != null,
    };
    const counts = {};
    for (const [id, on] of Object.entries(changed)) {
        const ctl = $(id).closest('.xp-ctl'); if (!ctl) continue;
        if (on) ctl.dataset.changed = '1'; else delete ctl.dataset.changed;
        const grp = ctl.closest('[data-grp]')?.dataset.grp;
        if (grp && on) counts[grp] = (counts[grp] || 0) + 1;
    }
    if (g.seed != null) counts.world = (counts.world || 0) + 1;
    for (const el of document.querySelectorAll('[data-grp-n]')) { const c = counts[el.dataset.grpN]; el.textContent = c ? `${c} changed` : ''; }
}

// ── the view's own controls and overlays (surface, seasons, legend, probe) ─
const VIEW = { surface: 'natural', year: 'orbit' };
function syncStageUi() {
    const st = S.stage; if (!st) return;
    const r = st.state, solid = !!r?.climate.solidSurface;
    st.setSurfaceView(VIEW.surface); st.setSeasonMode(VIEW.year);
    const hasYear = st.seasonTex != null;
    for (const b of document.querySelectorAll('[data-surface]')) { b.setAttribute('aria-pressed', String(b.dataset.surface === VIEW.surface)); b.disabled = (!solid && b.dataset.surface !== 'natural') || (b.dataset.surface === 'rain' && !st.hasWeather) || (b.dataset.surface === 'habitat' && !st.hasHabitat); }
    if (VIEW.surface === 'habitat' && (!solid || !st.hasHabitat)) { VIEW.surface = 'natural'; st.setSurfaceView('natural'); for (const b of document.querySelectorAll('[data-surface]')) b.setAttribute('aria-pressed', String(b.dataset.surface === 'natural')); }
    if (VIEW.surface === 'rain' && (!solid || !st.hasWeather)) { VIEW.surface = 'natural'; st.setSurfaceView('natural'); for (const b of document.querySelectorAll('[data-surface]')) b.setAttribute('aria-pressed', String(b.dataset.surface === 'natural')); }
    for (const b of document.querySelectorAll('[data-year]')) b.setAttribute('aria-pressed', String(b.dataset.year === VIEW.year));
    $('xp-year-seg').hidden = !hasYear; $('xp-jump-wrap').hidden = !hasYear || VIEW.year !== 'orbit';
    // the temperature map's legend: the kernel's ramp over the range the stage draws
    const leg = $('xp-tlegend'), rp = st.ramp;
    leg.hidden = !((VIEW.surface === 'temperature' && solid && rp) || VIEW.surface === 'rain' || VIEW.surface === 'habitat');
    if (VIEW.surface === 'habitat') {
        const stops = [];
        for (let i = 0; i <= 12; i++) stops.push(`${cssRgb(HB.windowColour(i / 12))} ${(i / 12 * 100).toFixed(1)}%`);
        const key = (c, t) => `<span><i style="background:${cssRgb(c)}"></i>${t}</span>`;
        const steady = S.hab?.steps === 1;
        leg.innerHTML = `<b>Thawed and moist</b> <span class="xp-badge" data-kind="modelled">modelled</span>
          <div class="xp-tlegend-bar" style="background:linear-gradient(90deg, ${stops.join(', ')})"></div>
          <div class="xp-tlegend-ax"><span style="left:0%">a few days</span><span style="left:50%">half the year</span><span style="left:100%">all year</span></div>
          <div class="xp-keys">${key(HB.LIMIT_COLOURS.cold, 'never thaws')}${key(HB.LIMIT_COLOURS.dry, 'never moist')}${key(HB.LIMIT_COLOURS.hot, 'past boiling')}${key(HB.LIMIT_COLOURS.nowater, 'no water')}${key(HB.SEA_COLOURS.open, 'open sea')}${key(HB.SEA_COLOURS.ice, 'sea ice')}</div>
          <small>${S.hab?.wet ? (steady ? 'no seasons here: a place is open all year or never' : 'land: share of the year · sea: share of the year free of ice') : 'no liquid water at this surface'}${S.hab?.stats.darkShare > 0.001 ? ' · dimmed: the star never rises' : ''} · no life is assumed</small>`;
    } else if (VIEW.surface === 'rain') {
        const RR = WX.RAIN_RANGE, stops = [];
        for (let i = 0; i <= 12; i++) stops.push(`rgb(${WX.rainRampColour(i / 12).map(v => Math.round(v * 255)).join(',')}) ${(i / 12 * 100).toFixed(1)}%`);
        const wet = S.wx?.wet && S.wx.stats.meanRainMPerYr > 0.001;
        leg.innerHTML = `<b>Rain a year</b> <span class="xp-badge" data-kind="modelled">modelled</span>
          <div class="xp-tlegend-bar" style="background:linear-gradient(90deg, ${stops.join(', ')})"></div>
          <div class="xp-tlegend-ax">${RR.ticksMm.map(mm => `<span style="left:${(WX.rainRampU(mm / 1000) * 100).toFixed(1)}%">${mm >= 1000 ? `${mm / 1000} m` : mm}</span>`).join('')}</div>
          <small>${wet ? 'mm of rain or snow a year (log scale) · ' : 'no rain on this world · '}the drifting speckle follows the wind at the ground${st.planetMat.uniforms.uSeaOn.value > 0.5 ? ' · dark line: the coast' : ''}</small>`;
    } else if (!leg.hidden) {
        const stops = [];
        for (let i = 0; i <= 20; i++) {
            const T = rp.loK + (rp.hiK - rp.loK) * i / 20;
            const c = M.tempRampColour(M.tempRampU(T, rp.loK, rp.midK, rp.hiK)).map(v => Math.round(v * 255));
            stops.push(`rgb(${c.join(',')}) ${i * 5}%`);
        }
        const pos = T => `${((T - rp.loK) / (rp.hiK - rp.loK) * 100).toFixed(1)}%`;
        const ticks = [rp.loK, ...(rp.onFreeze ? [M.WATER.freezeK] : []), rp.hiK];
        leg.innerHTML = `<b>Surface temperature</b> <span class="xp-badge" data-kind="modelled">modelled</span>
          <div class="xp-tlegend-bar" style="background:linear-gradient(90deg, ${stops.join(', ')})"></div>
          <div class="xp-tlegend-ax">${ticks.map(T => `<span style="left:${pos(T)}">${T === M.WATER.freezeK ? '0 °C' : `${sig(T, 3)} K`}</span>`).join('')}</div>
          <small>lines every ${rp.isoStepK} K${rp.onFreeze ? ' · white line: freezing' : ''}${st.planetMat.uniforms.uSeaOn.value > 0.5 ? ' · dark line: the coast' : ''}</small>`;
    }
    tickSeason();
}
function tickSeason() {
    const st = S.stage, el = $('xp-season'); if (!st) return;
    const lam = st.seasonLambda;
    if (lam == null) { el.hidden = true; return; }
    el.hidden = false;
    if (VIEW.year === 'mean') { el.innerHTML = '<b>Year average</b><small>snow = the share of the year a place is frozen</small>'; return; }
    const n = SE.seasonName(lam);
    el.innerHTML = `<b>${n.name}</b><small>${n.mark ? `${n.mark} · ` : ''}L<sub>s</sub> ${n.lsDeg.toFixed(0)}°</small>`;
}
// What is under the pointer: the kernel's temperature there (the year's mean, now, and its range), the height and the rock.
function showProbe(lat, lon, cx, cy) {
    const el = $('xp-probe'), st = S.stage, r = st?.state, info = S.geoInfo;
    if (lat == null || !r || S.hist || !r.climate.solidSurface) { el.hidden = true; return; }
    const tempAt = info ? info.tempAt : r.climate.tempAt;
    const Tm = tempAt(lat, lon), year = S.year?.active ? S.year : null;
    const lam = st.seasonLambda;
    const now = year && VIEW.year === 'orbit' && lam != null ? Tm + SE.anomalyAt(year, lat, lon, lam) : null;
    const lines = [`<small>${latLonTxt(lat, lon)}</small>`];
    lines.push(now != null ? `<b>${cTxt(now)}</b> now <small>${sig(now, 3)} K · year mean ${cTxt(Tm)}</small>` : `<b>${cTxt(Tm)}</b> <small>${sig(Tm, 3)} K · ${year ? 'the year’s mean' : 'steady'}</small>`);
    if (year) {
        const g = info.geo, j = Math.min(g.height - 1, Math.max(0, Math.floor((Math.PI / 2 - lat) / Math.PI * g.height)));
        const i = ((Math.floor((lon + Math.PI) / (2 * Math.PI) * g.width) % g.width) + g.width) % g.width;
        const x = SE.yearExtremes(year, j * g.width + i);
        lines.push(`<small>through the year ${cTxt(Tm + x.lo)} … ${cTxt(Tm + x.hi)}</small>`);
    }
    if (info) {
        const g = info.geo, j = Math.min(g.height - 1, Math.max(0, Math.floor((Math.PI / 2 - lat) / Math.PI * g.height)));
        const i = ((Math.floor((lon + Math.PI) / (2 * Math.PI) * g.width) % g.width) + g.width) % g.width, k = j * g.width + i;
        const sea = !!g.ocean[k];
        lines.push(`<small>${sea ? `sea, ${sig(Math.max(-g.surf[k], 0), 2)} km deep` : `${sig(GEO.surfaceHeightAt(g, lat, lon), 2)} km ${g.seaKm != null ? 'above the sea' : 'above the mean'}`} · ${esc(GEO.UNITS[g.unit[k]]?.name || '')}</small>`);
    }
    const w0 = S.wx?.active ? WX.weatherAt(S.wx, lat, lon, VIEW.year === 'orbit' && year ? lam : null) : null;
    if (w0) {
        const wind = w0.windFrom === 'calm' ? 'calm' : `wind from the ${w0.windFrom}`;
        if (S.wx.wet) lines.push(`<small><b>${sig(w0.rainMPerYr * 1000, 2)} mm</b> of rain a year · ${wind}</small>`, `<small>${esc(w0.zone.name)}${w0.cyclone ? ' · cyclone waters' : ''}</small>`);
        else lines.push(`<small>${wind} · no rain</small>`);
    }
    const h0 = S.hab ? HB.habitatAt(S.hab, lat, lon) : null;
    if (h0 && S.hab.wet) {
        const sea = h0.klass.id <= 2, all = h0.share >= 0.999, none = h0.share <= 0;
        const what = sea ? 'free of ice' : 'thawed and moist';
        lines.push(`<small>${none ? `never ${what}` : all ? `${what} all year` : `${what} <b>${sig(h0.share * 100, 2)} %</b> of the year`}${all ? '' : ` · held back by ${h0.limit.name}`}</small>`);
    }
    const b0 = S.bio && h0 && h0.klass.id > 2 ? BI.biomeAt(S.bio, lat, lon) : null;
    if (b0) lines.push(`<small><span class="xp-whatif">what-if:</span> ${esc(b0.biome.name.toLowerCase())}${b0.npp > 0.5 ? ` · ${sig(b0.npp, 2)} g m⁻² a year` : ''}</small>`);
    if (h0) {
        const lb = HB.lightBudget(r.star.teffK, r.light.S);
        lines.push(`<small>${h0.dark ? 'the star never rises here' : lb ? `visible light ${sig(lb.parMicromol * h0.light / 4, 2)} µmol m⁻² s⁻¹, the year’s mean` : ''}</small>`);
    }
    lines.push('<small>tap to stand here</small>');
    el.innerHTML = lines.join('');
    el.hidden = false;
    const host = $('xp-stage').getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = cx - host.left + 14, y = cy - host.top + 14;
    if (x + w > host.width - 6) x = cx - host.left - w - 12;
    if (y + h > host.height - 6) y = cy - host.top - h - 12;
    el.style.transform = `translate(${Math.max(4, x).toFixed(0)}px, ${Math.max(4, y).toFixed(0)}px)`;
}
// ── the sky from the ground ───────────────────────────────────────────
// Everything drawn or printed here is js/exoplanet/sky.js's (the star's place
// and size, the air's depth, the sky's light, the terrain's horizon); this
// block only chooses the place, the time of day and the way you face.
const SITE = { lat: null, lon: null, auto: true, hour: 0.5, look: { azDeg: 180, altDeg: 20 }, fov: 150, exposure: 'adapt', playing: false, key: '', horizon: null, view: null, seen: true };
// The surface colours of the globe's own shading for things the rock table does not hold (display).
const GROUND_LOOK = { sea: [0.10, 0.19, 0.30], snow: [0.90, 0.92, 0.95] };
function cellOf(g, lat, lon) {
    const j = Math.min(g.height - 1, Math.max(0, Math.floor((Math.PI / 2 - lat) / Math.PI * g.height)));
    const i = ((Math.floor((lon + Math.PI) / (2 * Math.PI) * g.width) % g.width) + g.width) % g.width;
    return j * g.width + i;
}
/** Where to stand when the reader has not chosen: land, with the star up, where the ground is open longest. */
function defaultSite(r, g, hab) {
    let best = null, bestScore = -Infinity;
    const locked = r.rotation.locked;
    for (let j = 6; j < g.height - 6; j += 3) for (let i = 0; i < g.width; i += 3) {
        const k = j * g.width + i; if (g.ocean[k]) continue;
        const lat = Math.PI / 2 - (j + 0.5) / g.height * Math.PI, lon = (i + 0.5) / g.width * 2 * Math.PI - Math.PI;
        const alt = locked ? SKY.lockedAltAz(lat, lon).altDeg : 45;
        const score = (hab ? hab.share[k] : 0) + (alt > 12 && alt < 60 ? 1 : alt > 0 ? 0.4 : 0) - Math.abs(Math.abs(lat) - 0.5) * 0.3;
        if (score > bestScore) { bestScore = score; best = { lat, lon }; }
    }
    return best || { lat: 0.45, lon: locked ? 0.7 : 0 };
}
function skyModel() {
    const r = S.result, info = S.geoInfo;
    if (!r?.ok || !r.climate.solidSurface || S.hist || !info?.geo) return null;
    const g = info.geo, a = r.atmosphere;
    const gkey = String(S.finKey);
    if (SITE.auto && SITE.autoKey !== gkey) { Object.assign(SITE, defaultSite(r, g, S.hab)); SITE.autoKey = gkey; SITE.faced = false; }
    if (SITE.lat == null) return null;
    const { lat, lon } = SITE, k = cellOf(g, lat, lon), sea = !!g.ocean[k];
    const radiusKm = r.size.rE * GEO.R_EARTH_KM;
    const hkey = [gkey, lat.toFixed(4), lon.toFixed(4)].join('|');
    if (SITE.key !== hkey) {
        SITE.horizon = SKY.horizonProfile({ heightAt: (la, lo) => GEO.surfaceHeightAt(g, la, lo), lat, lon, radiusKm, eyeM: 2 });
        SITE.key = hkey;
    }
    const year = S.year?.active ? S.year : null, lam = S.stage?.seasonLambda ?? 0;
    const locked = !!r.rotation.locked;
    const decl = locked ? 0 : SKY.declination(r.climate.obliquityDeg || 0, VIEW.year === 'orbit' ? lam : 0);
    const pos = locked ? SKY.lockedAltAz(lat, lon) : SKY.starAltAz(lat, decl, (SITE.hour - 0.5) * 2 * Math.PI);
    const tempAt = info.tempAt || r.climate.tempAt;
    const Tm = tempAt(lat, lon), Tnow = year && VIEW.year === 'orbit' ? Tm + SE.anomalyAt(year, lat, lon, lam) : Tm;
    // the air above THIS ground: thinner on a mountain (isothermal column at the model's own scale height)
    const upKm = sea ? 0 : GEO.surfaceHeightAt(g, lat, lon), Hkm = a.mu > 0 ? M.scaleHeightKm(r.climate.meanK, a.mu, r.size.gravity) : 0;
    const pHere = SKY.pressureAt(a.pressureBar || 0, upKm, Hkm);
    const st = SKY.skyState({ teffK: r.star.teffK, S: r.light.S, pressureBar: pHere, gravity: r.size.gravity, mu: a.mu || 0, starAltDeg: pos.altDeg });
    let albedo = sea ? GROUND_LOOK.sea : (GEO.UNITS[g.unit[k]]?.colour || [0.45, 0.42, 0.38]);
    const frozen = Tnow < M.WATER.freezeK && (sea ? r.atmosphere.water !== 'none' : !!S.wx?.wet);
    if (frozen) albedo = GROUND_LOOK.snow;
    let foliage = 0;
    if (!sea && !frozen && S.bio) { const b = BI.biomeAt(S.bio, lat, lon); foliage = b ? BI.coverOf(b.npp) : 0; if (foliage > 0) { const fc = BI.foliageColour(r.star.teffK); albedo = albedo.map((v, q) => v + (fc[q] - v) * foliage); } }
    return {
        r, g, k, sea, frozen, foliage, lat, lon, locked, decl, st, Tm, Tnow, radiusKm, upKm, pHere,
        star: { altDeg: pos.altDeg, azDeg: pos.azDeg, diamDeg: SKY.angularDiameterDeg(r.star.radiusSun, r.orbit.aAU) },
        horizon: SITE.horizon, path: locked ? null : SKY.dayPath(lat, decl, 96),
        ground: { albedo }, look: SITE.look, fovDeg: SITE.fov, exposure: SITE.exposure,
        dayShare: locked ? null : SKY.dayFraction(lat, decl),
    };
}
const rgbCss = c => `rgb(${c[0]},${c[1]},${c[2]})`;
const COMPASS16 = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
function renderSky({ light = false } = {}) {
    const panel = $('xp-sky-panel'), m = skyModel();
    panel.hidden = !m;
    for (const el of document.querySelectorAll('.xp-jump a[href="#xp-sky-panel"]')) el.hidden = !m;
    S.stage?.setSite(m ? m.lat : null, m ? m.lon : null);
    if (!m) { SITE.playing = false; return; }
    if (!SITE.view) SITE.view = mountSkyView($('xp-sky'));
    if (!SITE.faced) { const upNow = m.star.altDeg > -5; SITE.look = { azDeg: upNow ? m.star.azDeg : 180, altDeg: SITE.view.aimFor(upNow ? m.star.altDeg : 0, SITE.fov) }; SITE.faced = true; m.look = SITE.look; }
    const v = SITE.view.draw(m), st = m.st, r = m.r, E = SKY.earthReference();
    S.sky = { model: m, drawn: v };
    // caption on the picture
    const where = `${latLonTxt(m.lat, m.lon)} · ${m.sea ? 'at sea' : `${sig(GEO.surfaceHeightAt(m.g, m.lat, m.lon), 2)} km up`}`;
    $('xp-sky-cap').innerHTML = `${esc(S.display || r.name || 'This world')} — ${where}<small>${cTxt(m.Tnow)} ${m.Tnow === m.Tm ? '(the year’s mean)' : 'now'}${m.frozen ? ' · frozen ground' : ''}${m.foliage > 0.05 ? ' · <span class="xp-whatif">what-if foliage</span>' : ''}</small>`;
    const state = $('xp-sky-state');
    const hid = !st.night && m.star.altDeg < SKY.horizonAt(m.horizon, m.star.azDeg);
    state.hidden = !(st.night || hid || (st.thick && st.beamKept < 0.002));
    state.textContent = st.night ? (m.locked ? 'The star never rises here — permanent night' : 'Night — the star is below the horizon (no twilight is modelled)') : hid ? 'The star is behind the terrain' : 'The air is too thick to see the star’s disc';
    // time of day
    const hours = r.rotation.dayHours;
    $('xp-sky-time-wrap').hidden = m.locked; $('xp-sky-play').hidden = m.locked;
    $('xp-sky-hour').value = SITE.hour;
    const hh = SITE.hour * 24, part = hh < 5 ? 'night' : hh < 11 ? 'morning' : hh < 13 ? 'midday' : hh < 18 ? 'afternoon' : hh < 20 ? 'evening' : 'night';
    $('xp-sky-hour-o').textContent = `${dayTxt(SITE.hour * hours)} into a ${dayTxt(hours)} day · ${part}`;
    $('xp-sky-play').setAttribute('aria-pressed', String(SITE.playing));
    $('xp-sky-play').textContent = SITE.playing ? '❚❚ Pause' : '▶ Play a day';
    for (const b of document.querySelectorAll('[data-sky-fov]')) b.setAttribute('aria-pressed', String(+b.dataset.skyFov === SITE.fov));
    for (const b of document.querySelectorAll('[data-sky-exp]')) b.setAttribute('aria-pressed', String(b.dataset.skyExp === SITE.exposure));
    if (light) return;
    // the numbers
    const rows = [];
    const dir = COMPASS16[Math.round(m.star.azDeg / 22.5) % 16];
    rows.push(row('The star now', m.star.altDeg > 0 ? `${sig(m.star.altDeg, 3)}° up, to the ${dir}` : `${sig(-m.star.altDeg, 3)}° below the horizon`, 'derived',
        m.locked ? 'this planet keeps one face to its star, so the star stays at this point of the sky for ever' : `declination ${sig(m.decl * 180 / Math.PI, 2)}° ${VIEW.year === 'orbit' && S.year?.active ? 'at the season shown on the globe' : '(equinox)'}`));
    rows.push(row('The star’s size in the sky', `${sig(m.star.diamDeg, 3)}° across`, 'derived',
        `${sig(m.star.diamDeg / SKY.SKY.sunAngularDeg, 2)} × the Sun in Earth’s sky${v.starEnlarged ? ' · drawn at a 3-pixel minimum, larger than true at this zoom' : ' · drawn at true size'}`));
    if (m.dayShare != null) rows.push(row('Daylight here today', m.dayShare >= 1 ? 'The star does not set' : m.dayShare <= 0 ? 'The star does not rise' : `${dayTxt(m.dayShare * hours)} of its ${dayTxt(hours)} day`, 'derived', 'star’s centre above a level horizon · no refraction'));
    const air = st.airless ? 'None' : `optical depth ${sig(st.tau550, 2)} at 550 nm`;
    rows.push(row('The air overhead', air, 'modelled', st.airless ? 'no gas to scatter light: the sky is black by day'
        : `${sig(st.tau550 / E.tau550, 2)} × Earth’s at sea level${m.upKm > 0.3 ? ` · ${sig(m.pHere, 2)} bar at this height` : ''} · gas only — no clouds, dust or haze${st.thick ? ' · <b>thick</b>: most light is scattered more than once, drawn as an even glow' : ''}`));
    if (!st.night) {
        rows.push(row('Light on level ground', `${st.groundLux >= 1000 ? `${sig(st.groundLux / 1000, 3)} klx` : `${sig(st.groundLux, 3)} lx`}`, 'modelled',
            `${sig(st.groundLux / E.groundLux, 2)} × Earth under an overhead Sun (${sig(E.groundLux / 1000, 3)} klx in this model) · ${sig(100 * st.directLux / Math.max(st.groundLux, 1e-9), 2)} % straight from the star, the rest from the sky · as a human eye weighs it`));
        rows.push(row('Colours', `<span class="xp-sky-sw"><span><i style="background:${rgbCss(v.zenith)}"></i>overhead</span><span><i style="background:${rgbCss(v.horizon)}"></i>near the horizon</span><span><i style="background:${rgbCss(v.ground)}"></i>the ground</span></span>`, 'modelled',
            `to a human eye with a daylight camera · ${SITE.exposure === 'earth' ? 'exposed as for Earth’s daytime sky' : v.stopsVsEarth == null ? '' : Math.abs(v.stopsVsEarth) < 0.3 ? 'exposed for this scene, about as bright as Earth at midday' : `exposed for this scene: ${sig(Math.abs(v.stopsVsEarth), 2)} stops ${v.stopsVsEarth < 0 ? 'dimmer' : 'brighter'} than Earth under an overhead Sun`}`));
    }
    const hz = m.horizon, top = Math.max(...hz.elevDeg), ti = hz.elevDeg.indexOf(top);
    rows.push(row('Terrain on the horizon', top > hz.dipDeg + 0.05 ? `up to ${sig(top, 2)}° high, ${sig(hz.distKm[ti], 2)} km away to the ${COMPASS16[Math.round(hz.azDeg[ti] / 22.5) % 16]}` : 'Level all round', 'modelled',
        `from the grown terrain, on the sphere · only relief wider than ~${sig(hz.cellKm, 2)} km is in the model, out to ${sig(hz.reachKm, 2)} km`));
    $('xp-sky-rows').innerHTML = `<table class="xp-table">${rows.join('')}</table>`;
}
function standAt(lat, lon) {
    if (S.hist || !S.result?.ok || !S.result.climate.solidSurface) return;
    Object.assign(SITE, { lat, lon, auto: false, faced: false });
    renderSky();
}
function wireSky() {
    const cv = $('xp-sky');
    $('xp-sky-hour').addEventListener('input', e => { SITE.hour = +e.target.value; SITE.playing = false; renderSky(); });
    $('xp-sky-face').addEventListener('click', () => { SITE.faced = false; renderSky(); });
    for (const b of document.querySelectorAll('[data-sky-fov]')) b.addEventListener('click', () => { SITE.fov = +b.dataset.skyFov; SITE.faced = false; renderSky(); });
    for (const b of document.querySelectorAll('[data-sky-exp]')) b.addEventListener('click', () => { SITE.exposure = b.dataset.skyExp; renderSky(); });
    // one day in 16 s of wall time; any hand on the slider stops it
    let t0 = 0, h0 = 0;
    const tick = t => {
        if (!SITE.playing) return;
        SITE.hour = (h0 + (t - t0) / 16000) % 1;
        if (SITE.seen) renderSky({ light: Math.floor(t / 250) === Math.floor(SITE._t / 250) });
        SITE._t = t;
        requestAnimationFrame(tick);
    };
    $('xp-sky-play').addEventListener('click', () => {
        SITE.playing = !SITE.playing;
        if (SITE.playing) { t0 = performance.now(); SITE._t = t0; h0 = SITE.hour; requestAnimationFrame(tick); }
        renderSky();
    });
    // drag to look around (the page's own pointer handling; the kernel is not involved)
    let drag = null;
    cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, az: SITE.look.azDeg, alt: SITE.look.altDeg }; cv.setPointerCapture?.(e.pointerId); });
    cv.addEventListener('pointermove', e => {
        if (!drag) return;
        const k = SITE.view ? SITE.view.degPerPx() : 0.2;
        SITE.look = { azDeg: ((drag.az - (e.clientX - drag.x) * k) % 360 + 360) % 360, altDeg: Math.max(0, Math.min(88, drag.alt + (e.clientY - drag.y) * k)) };
        renderSky({ light: true });
    });
    const end = () => { if (drag) { drag = null; renderSky(); } };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('keydown', e => {
        const d = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (!d) return;
        e.preventDefault();
        SITE.look = { azDeg: ((SITE.look.azDeg + d[0]) % 360 + 360) % 360, altDeg: Math.max(0, Math.min(88, SITE.look.altDeg + d[1])) };
        renderSky({ light: true });
    });
    new IntersectionObserver(es => { SITE.seen = es[0].isIntersecting; }).observe($('xp-sky-panel'));
    new ResizeObserver(() => { if (S.sky && SITE.seen) SITE.view?.redraw(); }).observe(cv);
    // the season on the globe moves on; follow it while the panel is on screen
    setInterval(() => { if (SITE.seen && !SITE.playing && !S.live && !S.hist && S.sky && VIEW.year === 'orbit' && S.year?.active && !S.stage?.paused) renderSky({ light: true }); }, 2000);
}
function wireLife() {
    $('xp-life').addEventListener('change', e => { LIFE.on = e.target.checked; recompute(true); });
    $('xp-life-band').addEventListener('change', e => { LIFE.band = e.target.value === 'wide' ? 'wide' : 'par'; recompute(true); });
}
function wireStageUi() {
    for (const b of document.querySelectorAll('[data-surface]')) b.addEventListener('click', () => { VIEW.surface = b.dataset.surface; syncStageUi(); });
    for (const b of document.querySelectorAll('[data-year]')) b.addEventListener('click', () => { VIEW.year = b.dataset.year; syncStageUi(); });
    $('xp-jump').addEventListener('change', e => {
        if (e.target.value === '' || !S.stage) return;
        S.stage.jumpToSeason(+e.target.value * Math.PI / 180);
        S.stage.setPaused(true); $('xp-play').textContent = '▶ Play';
        e.target.value = '';
    });
    if (S.stage) S.stage.onProbe = showProbe;
    setInterval(tickSeason, 200);
    // the rail's quick links scroll the rail itself, never the page
    for (const a of document.querySelectorAll('.xp-rail-nav a')) a.addEventListener('click', ev => {
        ev.preventDefault();
        const t = document.querySelector(a.getAttribute('href')), body = $('xp-rail-body');
        if (!t) return;
        t.open = true;
        if (body.scrollHeight > body.clientHeight + 4) body.scrollTo({ top: t.offsetTop - body.offsetTop, behavior: 'smooth' });
        else t.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    // on a narrow screen the rail sits under the view at full height: open only its first group
    if (matchMedia('(max-width: 1080px)').matches) for (const d of [...document.querySelectorAll('.xp-grp')].slice(1)) d.open = false;
}

// ── page chrome: slider fills, the planet strip, full screen, the jump bar ──
// Display only — nothing here reads or changes the model.
function paintRange(el) {
    const lo = +el.min || 0, hi = el.max === '' ? 100 : +el.max;
    el.style.setProperty('--xp-fill', `${hi > lo ? Math.min(Math.max((+el.value - lo) / (hi - lo), 0), 1) * 100 : 0}%`);
}
function paintRanges() { for (const el of document.querySelectorAll('.xp-ctl input[type=range]')) paintRange(el); }
function stripSync(reveal) {
    const st = $('xp-strip');
    if (reveal) {
        const on = st.querySelector('#xp-saved [data-on="1"], #xp-featured button[aria-pressed="true"]');
        if (on) {
            const a = on.getBoundingClientRect(), b = st.getBoundingClientRect();
            if (a.left < b.left + 8 || a.right > b.right - 36) st.scrollLeft += a.left - b.left - 24;
        }
    }
    st.dataset.end = st.scrollLeft + st.clientWidth >= st.scrollWidth - 4 ? '1' : '0';
}
function wireChrome() {
    document.addEventListener('input', e => { if (e.target?.type === 'range') paintRange(e.target); }, true);
    $('xp-strip').addEventListener('scroll', () => stripSync(false), { passive: true });
    addEventListener('resize', () => stripSync(false));
    // full screen: the whole stage panel, so the view's own buttons come along
    const full = $('xp-full'), panel = $('xp-stage-panel');
    if (!panel.requestFullscreen || document.fullscreenEnabled === false) full.hidden = true;
    else {
        full.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else panel.requestFullscreen().catch(() => {}); });
        document.addEventListener('fullscreenchange', () => {
            const on = document.fullscreenElement === panel;
            full.setAttribute('aria-pressed', String(on)); full.textContent = on ? '⛶ Leave full screen' : '⛶ Full screen';
        });
    }
    // the jump bar appears once the view has scrolled away, and marks the section being read
    const bar = $('xp-jump-nav'), links = [...bar.querySelectorAll('a')];
    const targets = links.map(a => document.querySelector(a.getAttribute('href')));
    let tick = 0;
    if ('IntersectionObserver' in window) new IntersectionObserver(([en]) => { bar.hidden = en.isIntersecting; if (!bar.hidden) spy(); }, { threshold: 0.12 }).observe($('xp-stage'));
    const spy = () => {
        tick = 0;
        if (bar.hidden) return;
        let best = -1;
        targets.forEach((t, i) => { if (i && t && t.offsetParent && t.getBoundingClientRect().top < 140) { if (best < 0 || t.getBoundingClientRect().top > targets[best].getBoundingClientRect().top) best = i; } });
        links.forEach((a, i) => { if (i === best) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
        const cur = links[best];
        if (cur) { const a = cur.getBoundingClientRect(), b = bar.getBoundingClientRect(); if (a.left < b.left || a.right > b.right) bar.scrollLeft += a.left - b.left - 40; }
    };
    addEventListener('scroll', () => { if (!tick) tick = requestAnimationFrame(spy); }, { passive: true });
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    bar.addEventListener('click', e => {
        const a = e.target.closest('a'); if (!a) return;
        e.preventDefault();
        const t = document.querySelector(a.getAttribute('href')); if (!t) return;
        if (t.tagName === 'DETAILS') t.open = true;
        t.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    });
    // the rail's quick links mark the group in view
    const body = $('xp-rail-body'), rl = [...document.querySelectorAll('.xp-rail-nav a')];
    const railSpy = () => {
        let best = null;
        for (const a of rl) { const t = document.querySelector(a.getAttribute('href')); if (t && t.offsetParent && t.offsetTop - body.offsetTop <= body.scrollTop + 24) best = a; }
        for (const a of rl) { if (a === best && body.scrollHeight > body.clientHeight + 4) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }
    };
    body.addEventListener('scroll', railSpy, { passive: true }); railSpy();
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
    on('xp-swap', 'change', e => { S.swap.id = e.target.value || null; swapUrl(); geoChanged(); });
    for (const b of document.querySelectorAll('[data-swapmode]')) b.addEventListener('click', () => { S.swap.mode = b.dataset.swapmode; swapUrl(); geoChanged(); });
    on('xp-model', 'change', e => { S.opts.climateModel = e.target.value; recompute(); });
    on('xp-obl', 'input', e => { S.opts.obliquityDeg = +e.target.value; recompute(); });
    on('xp-day', 'input', e => { S.opts.dayHours = 10 ** +e.target.value; recompute(); });
    const snap = (v, at, tol) => (Math.abs(v - at) < tol ? at : v);
    on('xp-grain', 'change', e => { S.geoOpts.grain = snap(2 ** +e.target.value, 1, 0.04); geoChanged(); });
    on('xp-grain', 'input', e => { $('xp-grain-v').textContent = grainTxt(snap(2 ** +e.target.value, 1, 0.04)); });
    on('xp-latbias', 'change', e => { S.geoOpts.latBias = snap(+e.target.value, 0, 0.025); geoChanged(); });
    on('xp-latbias', 'input', e => { $('xp-latbias-v').textContent = latBiasTxt(+e.target.value); });
    for (const b of document.querySelectorAll('[data-start]')) b.addEventListener('click', () => { S.opts.climateStart = b.dataset.start; recompute(); });
    on('xp-regime', 'change', e => { S.geoOpts.regime = e.target.value; geoChanged(); });
    on('xp-gel', 'change', e => { S.geoOpts.gelM = 10 ** +e.target.value - 1; geoChanged(); });
    on('xp-gel', 'input', e => { $('xp-gel-v').textContent = `${sig((10 ** +e.target.value - 1) / 1000, 3)} km`; });
    on('xp-cont', 'change', e => { S.geoOpts.continentalFraction = +e.target.value; geoChanged(); });
    on('xp-cont', 'input', e => { $('xp-cont-v').textContent = `${sig(+e.target.value * 100, 2)} %`; });
    on('xp-reroll', 'click', () => { S.geoOpts.seed = Math.floor(Math.random() * 1000000); geoChanged(); });
    on('xp-seed-own', 'click', () => { S.geoOpts.seed = null; geoChanged(); });
    on('xp-seed', 'change', e => {
        const v = Math.floor(Math.abs(Number(e.target.value)));
        S.geoOpts.seed = Number.isFinite(v) ? v % 1000000 : null; geoChanged();
    });
    on('xp-world', 'change', e => { applyWorld(e.target.value); geoChanged(); });
    on('xp-clump', 'change', e => { S.geoOpts.clump = +e.target.value; geoChanged(); });
    on('xp-clump', 'input', e => { $('xp-clump-v').textContent = clumpTxt(+e.target.value); });
    on('xp-plates', 'change', e => { S.geoOpts.nPlates = +e.target.value || null; geoChanged(); });
    on('xp-plates', 'input', e => { $('xp-plates-v').textContent = +e.target.value ? `${e.target.value}` : 'auto'; });
    on('xp-plumes', 'change', e => { S.geoOpts.nPlumes = +e.target.value < 0 ? null : +e.target.value; geoChanged(); });
    on('xp-plumes', 'input', e => { $('xp-plumes-v').textContent = +e.target.value < 0 ? 'auto' : `${e.target.value}`; });
    // While a slider is being dragged the heavy fields (erosion, weather, seasons) keep their last
    // value and ONE full pass follows when the hand stops. The flag is explicit: a clock test
    // ("under 60 ms since the input") was already false by the time recompute reached those fields.
    const settle = () => { clearTimeout(S._settle); S.live = false; if (S.stale) { S.stale = false; recompute(); } };
    document.addEventListener('input', e => {
        S.lastInput = performance.now();
        if (e.target?.type !== 'range') return;
        S.live = true; clearTimeout(S._settle); S._settle = setTimeout(settle, 200);
    }, true);
    document.addEventListener('change', e => {
        if (e.target?.type !== 'range') { S.live = false; return; }
        S.live = false; clearTimeout(S._settle); S._settle = setTimeout(settle, 0);   // after the slider's own change handlers
    }, true);
}

function swapUrl() {
    const u = new URL(location.href);
    if (S.swap.id) { u.searchParams.set('star', S.swap.id); u.searchParams.set('starmode', S.swap.mode); }
    else { u.searchParams.delete('star'); u.searchParams.delete('starmode'); }
    history.replaceState(null, '', u);
}

function resetWhatIf(redraw) {
    if (redraw && S.design) { const d = DZ.decodeDesign(S.designOrigin); if (d) return enterDesign(d, { id: S.designId, keepOrigin: true }); }
    S.opts = { atmosphere: 'auto', water: 'auto', albedo: null, tau: null, epsilon: null, pressureBar: null, locked: 'auto', climateModel: 'ebm', obliquityDeg: null, climateStart: 'warm', dayHours: null };
    S.scale = { a: 1, m: 1, r: 1 };
    S.swap = { id: null, mode: 'sunlight' };
    S.geoOpts = GEO_DEFAULTS();
    if (redraw) geoChanged();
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
    // the featured planets never move: assess them once (it used to be 24 climate solves per redraw)
    S.hzDots ||= S.cat.featured.map(f => {
        const { planet, star } = modelInputs(f.planet);
        const rr = M.assessPlanet(planet, star);
        return rr.ok ? [rr.light.S, star.teffK] : null;
    }).filter(Boolean);
    for (const [s, t] of S.hzDots) dot(s, t, 'rgba(170,182,204,.55)', 2.5);
    dot(r.light.S, r.star.teffK, '#ffd36b', 5, S.display || S.planet.name);
}


// ── the designer (js/exoplanet/designer.js) ────────────────────────────────
// A designed world is a record of the catalogue's own shape, built by the
// kernel from S.design (name, star, planet); its air, spin, water and land
// are the page's ordinary controls (S.opts, S.geoOpts). Together they are
// the design: saved in this browser and written into the link.
const designNow = () => DZ.normalizeDesign({ ...S.design, opts: S.opts, geo: S.geoOpts });
function applyDesignRecord() {
    S.planet = DZ.designToRecord(S.design, S.anchors);
    S.display = S.planet.name;
}
function enterDesign(design, { world = null, id = null, keepOrigin = false } = {}) {
    if (S.hist || S.histRun) leaveHistory({ stale: true, redraw: false });
    const d = DZ.normalizeDesign(design);
    S.design = { name: d.name, star: d.star, planet: d.planet };
    S.opts = { ...d.opts }; S.geoOpts = { ...d.geo };
    S.scale = { a: 1, m: 1, r: 1 }; S.swap = { id: null, mode: 'sunlight' }; S.siblings = [];
    applyDesignRecord();
    if (world && world !== 'auto') { const keep = { ...S.opts }; applyWorld(world); for (const k of ['locked', 'obliquityDeg', 'dayHours', 'climateStart', 'climateModel']) S.opts[k] = keep[k]; if (keep.atmosphere !== 'auto') S.opts.atmosphere = keep.atmosphere; if (keep.water !== 'auto') S.opts.water = keep.water; }
    if (S.geoOpts.seed == null) S.geoOpts.seed = Math.floor(Math.random() * 1000000);
    S.designId = id;
    const code = DZ.encodeDesign(designNow());
    if (!keepOrigin) S.designOrigin = code;
    S.designSaved = id && S.saved.find(x => x.id === id)?.code || null;
    document.body.dataset.design = '1';
    for (const b of $('xp-featured').querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
    $('xd-starter').value = ''; $('xd-starter-blurb').textContent = '';
    recompute();
    renderSaved();
}
function leaveDesign() {
    if (!S.design) return;
    S.design = null; S.designId = null; S.designOrigin = null; S.designSaved = null;
    delete document.body.dataset.design;
    renderSaved();
}
// After every recompute in the designer: the controls, the status and the link.
let designUrlTimer = 0;
function designSynced() {
    const d = S.design, p = S.planet, r = S.result;
    const set = (id, v, txt) => { const el = $(id); if (document.activeElement !== el) el.value = v; $(id + '-v').textContent = txt; };
    if (document.activeElement !== $('xd-name')) $('xd-name').value = d.name;
    set('xd-smass', Math.log10(d.star.massSun), `${sig(d.star.massSun, 3)} M☉`);
    set('xd-sage', d.star.ageGyr, `${sig(d.star.ageGyr, 3)} Gyr`);
    set('xd-light', Math.log10(d.planet.sRel), `${sig(d.planet.sRel, 3)} × Earth’s`);
    set('xd-ecc', d.planet.e, fmt(d.planet.e, 2));
    set('xd-pmass', Math.log10(d.planet.massME), d.planet.massME >= 100 ? `${sig(d.planet.massME / M.ME_PER_MJ, 3)} Jupiters` : `${sig(d.planet.massME, 3)} M⊕`);
    const rNow = r?.ok ? r.size.rE : d.planet.radiusRE;
    set('xd-prad', Math.log10(rNow || 1), `${sig(rNow, 3)} R⊕${d.planet.radiusRE == null ? ' (auto)' : ''}`);
    $('xd-prad-auto').hidden = d.planet.radiusRE == null;
    const h = p.host;
    $('xd-star-note').textContent = `A main-sequence star of ${sig(h.teffK, 4)} K and ${sig(h.radiusSun, 3)} R☉, read between two real stars: ${h.between[0]} (${h.kinds[0]}) and ${h.between[1]} (${h.kinds[1]}).${h.gap ? ' No real star in the page’s set lies between them, so this one is a wide interpolation.' : ''}`;
    if (r?.ok) {
        $('xd-orbit-note').textContent = `That light is found ${sig(r.orbit.aAU, 3)} AU from this star; the year is ${r.orbit.periodDays < 2 ? sig(r.orbit.periodDays * 24, 3) + ' hours' : sig(r.orbit.periodDays, 4) + ' days'}. Change the star and the planet keeps its light, not its distance.`;
        $('xd-planet-note').textContent = `${r.size.bulk.label}: ${sig(r.size.densityGcc, 3)} g/cm³, ${sig(r.size.gravity / 9.80665, 3)} g.${r.climate.solidSurface ? '' : ' It has no solid surface, so the land and weather controls do not apply.'}`;
    }
    const code = DZ.encodeDesign(designNow());
    const dirty = code !== S.designSaved;
    $('xd-status').dataset.dirty = dirty ? '1' : '0';
    $('xd-status').textContent = dirty ? (S.designSaved ? 'Changed since you saved it.' : 'Not saved yet — Save keeps it in this browser; the link in the address bar always rebuilds it.') : 'Saved in this browser.';
    $('xd-save').textContent = S.designSaved && dirty ? 'Save changes' : 'Save';
    clearTimeout(designUrlTimer);
    designUrlTimer = setTimeout(() => {
        if (!S.design) return;
        const u = new URL(location.href);
        for (const k of ['planet', 'seed', 'world', 'star', 'starmode']) u.searchParams.delete(k);
        u.searchParams.set('design', DZ.encodeDesign(designNow()));
        try { history.replaceState(null, '', u); } catch { /* rate-limited: the next change writes it */ }
    }, 250);
}
function storeSaved() { try { localStorage.setItem(DZ.STORAGE_KEY, JSON.stringify(S.saved)); return true; } catch { return false; } }
function renderSaved() {
    $('xp-saved').innerHTML = S.saved.length ? `<span class="xp-saved-l">Your worlds</span>` + S.saved.map(x =>
        `<span class="xp-saved-i" data-on="${x.id === S.designId ? 1 : 0}"><button type="button" data-open="${x.id}">${esc(x.name)}</button><button type="button" data-del="${x.id}" aria-label="Delete ${esc(x.name)}" title="Delete this saved world">×</button></span>`).join('') : '';
}
function designEdited(mutate) { mutate(S.design); const n = DZ.normalizeDesign(S.design); S.design = { name: n.name, star: n.star, planet: n.planet }; applyDesignRecord(); recompute(); }
function remixDesign() {
    const r = S.result; if (!r?.ok) return null;
    const known = knownOf(), o = { ...S.opts };
    if (o.atmosphere === 'auto' && known) o.atmosphere = known.atmosphere;
    if (o.water === 'auto' && known) o.water = known.water;
    if (o.obliquityDeg == null && r.climate.obliquityDeg != null) o.obliquityDeg = r.climate.obliquityDeg;
    if (o.dayHours == null && r.rotation.day?.kind === 'measured') o.dayHours = r.rotation.dayHours;
    return DZ.normalizeDesign({
        name: `${S.display || S.planet.name} remix`,
        star: { massSun: r.star.massSun, ageGyr: hostNow().ageGyr ?? r.rotation.ageGyrUsed },
        planet: { massME: r.size.mE, radiusRE: S.planet.radiusRJ > 0 ? r.size.rE : null, sRel: r.light.S, e: r.orbit.e },
        opts: o, geo: { ...S.geoOpts, seed: seedNow() },
    });
}
function wireDesigner() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    $('xd-starter').innerHTML = `<option value="">a starter…</option>` + DZ.STARTERS.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    on('xp-design-new', 'click', () => { const s = DZ.starterDesign('earth', 'My world'); enterDesign(s.design, { world: s.world }); $('xp-params').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); $('xd-name').focus({ preventScroll: true }); $('xd-name').select(); });
    on('xp-remix', 'click', () => { const d = remixDesign(); if (d) enterDesign(d); });
    on('xd-starter', 'change', e => {
        const id = e.target.value; if (!id) return;
        const s = DZ.starterDesign(id, S.design.name);
        $('xd-starter-blurb').textContent = s.starter.blurb;
        enterDesign({ ...s.design, geo: { seed: S.geoOpts.seed } }, { world: s.world, id: S.designId, keepOrigin: true });
        $('xd-starter').value = id;
    });
    on('xd-random', 'click', () => { const s = DZ.randomDesign(Math.floor(Math.random() * 4294967296)); enterDesign(s.design, { world: s.world, id: null }); });
    on('xd-name', 'input', e => designEdited(d => { d.name = e.target.value; }));
    on('xd-name', 'change', e => { e.target.value = S.design.name; if (S.designSaved) renderSaved(); });
    on('xd-smass', 'input', e => designEdited(d => { d.star = { ...d.star, massSun: 10 ** +e.target.value }; }));
    on('xd-sage', 'input', e => designEdited(d => { d.star = { ...d.star, ageGyr: +e.target.value }; }));
    on('xd-light', 'input', e => designEdited(d => { d.planet = { ...d.planet, sRel: 10 ** +e.target.value }; }));
    on('xd-ecc', 'input', e => designEdited(d => { d.planet = { ...d.planet, e: +e.target.value }; }));
    on('xd-pmass', 'input', e => designEdited(d => { d.planet = { ...d.planet, massME: 10 ** +e.target.value }; }));
    on('xd-prad', 'input', e => designEdited(d => { d.planet = { ...d.planet, radiusRE: 10 ** +e.target.value }; }));
    on('xd-prad-auto', 'click', () => designEdited(d => { d.planet = { ...d.planet, radiusRE: null }; }));
    on('xd-save', 'click', () => {
        if (!S.designId) S.designId = DZ.newId(Math.random);
        S.saved = DZ.upsertSaved(S.saved, S.designId, designNow(), Date.now());
        const ok = storeSaved();
        S.designSaved = ok ? S.saved[0].code : null; S.designOrigin = S.saved[0].code;
        renderSaved(); designSynced();
        if (!ok) $('xd-status').textContent = 'This browser would not store it (private window or storage full). The link still rebuilds it.';
    });
    on('xd-copy', 'click', () => { enterDesign({ ...designNow(), name: `${S.design.name} copy`.slice(0, DZ.NAME_MAX) }, { id: null }); });
    on('xd-link', 'click', async () => {
        const u = new URL(location.href);
        for (const k of [...u.searchParams.keys()]) u.searchParams.delete(k);
        u.searchParams.set('design', DZ.encodeDesign(designNow()));
        try { await navigator.clipboard.writeText(u.href); $('xd-link').textContent = 'Link copied'; }
        catch { $('xd-link').textContent = 'Copy it from the address bar'; }
        setTimeout(() => { $('xd-link').textContent = 'Copy link'; }, 2200);
    });
    $('xp-saved').addEventListener('click', e => {
        const open = e.target.closest('button[data-open]'), del = e.target.closest('button[data-del]');
        if (open) { const x = S.saved.find(y => y.id === open.dataset.open); const d = x && DZ.decodeDesign(x.code); if (d) enterDesign(d, { id: x.id }); }
        if (del) {
            S.saved = DZ.removeSaved(S.saved, del.dataset.del); storeSaved();
            if (S.designId === del.dataset.del) { S.designId = null; S.designSaved = null; if (S.design) designSynced(); }
            renderSaved();
        }
    });
    renderSaved();
}

// ── checklist (designer.js designReport reads the assessment) ──────────────
const CHECK_MARK = { yes: '✓', partly: '~', no: '×', info: 'i' };
const CHECK_WORD = { yes: 'yes', partly: 'partly', no: 'no', info: 'note' };
function renderCheck(r, geo, wx) {
    const rows = DZ.designReport(r, { geoStats: geo?.geo?.stats || null, wxStats: wx?.active && wx.wet ? wx.stats : null });
    $('xp-check').innerHTML = rows.map(x => `<li data-state="${x.state}" data-check="${x.id}"><span class="xp-check-i" aria-label="${CHECK_WORD[x.state]}">${CHECK_MARK[x.state]}</span><b>${esc(x.label)}</b><span class="xp-check-t">${esc(x.text)}</span></li>`).join('');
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

// The rest of the system, each assessed with the kernel's defaults (the
// simple pattern — only a colour and a size are drawn from it). Computed
// once per selected planet, never per slider move.
function siblingsOf(p) {
    return S.cat.planets.filter(q => q.star === p.star && q !== p).map(q => {
        const { planet, star } = modelInputs(q);
        const r = M.assessPlanet(planet, star, { climateModel: 'pattern' });
        if (!r.ok) return null;
        const T = r.climate.meanK;
        const colour = !r.climate.solidSurface ? (T > 900 ? [0.55, 0.32, 0.22] : T > 300 ? [0.5, 0.62, 0.85] : [0.85, 0.76, 0.6])
            : T < 250 ? [0.82, 0.88, 0.95] : T < 373 ? [0.35, 0.6, 0.9] : T < 1000 ? [0.78, 0.6, 0.42] : [1.0, 0.45, 0.2];
        return { name: q.name, aAU: r.orbit.aAU, e: r.orbit.e, rE: r.size.rE, periodDays: r.orbit.periodDays, colour };
    }).filter(Boolean).sort((a, b) => a.aAU - b.aAU);
}

function choose(p, display) {
    if (!p) return;
    leaveDesign();
    S.planet = p;
    S.siblings = siblingsOf(p);
    S.display = display || S.cat.featured.find(f => f.planet === p)?.display || p.name;
    resetWhatIf(false);
    for (const b of $('xp-featured').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.name === p.name));
    const u = new URL(location.href); u.searchParams.set('planet', S.display); u.searchParams.delete('design'); u.searchParams.delete('seed'); u.searchParams.delete('world'); u.searchParams.delete('star'); u.searchParams.delete('starmode'); history.replaceState(null, '', u);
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
    S.anchors = DZ.starAnchors(S.cat.stars);
    try { S.saved = DZ.readSaved(localStorage.getItem(DZ.STORAGE_KEY)); } catch { S.saved = []; }
    renderFeatured();
    wireSearch();
    wireControls();
    wireDesigner();
    wireChrome();
    wireLife();
    wireSky();
    wireHistory();
    try {
        const { ExoStage } = await import('./stage.js');
        S.stage = new ExoStage($('xp-stage-host'));
        S.stage.onPick = name => choose(findPlanet(S.cat, name));
        S.stage.onTap = standAt;
        $('xp-stage-msg').hidden = true;
    } catch (e) {
        $('xp-stage-msg').textContent = `3D view unavailable (${e.message}). Every number on the page still works.`;
    }
    wireStageUi();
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
    $('xp-snap').addEventListener('click', () => {
        const url = S.stage?.snapshot();
        if (!url) return;
        const a = document.createElement('a');
        a.href = url; a.download = `${(S.display || S.planet.name).replace(/[^\w.-]+/g, '-')}.png`;
        document.body.appendChild(a); a.click(); a.remove();
    });
    window.addEventListener('resize', () => S.result?.ok && drawHz(S.result));
    const q0 = new URL(location.href).searchParams;
    const want = q0.get('planet');
    const q = new URL(location.href).searchParams;           // read before choose() tidies the URL
    const qDesign = DZ.decodeDesign(q0.get('design'));
    if (qDesign) {                                           // ?design= rebuilds a shared or saved world
        const mine = S.saved.find(x => x.code === DZ.encodeDesign(qDesign));
        enterDesign(qDesign, { id: mine?.id ?? null });
        document.body.dataset.ready = '1';
        return;
    }
    const first = (want && findPlanet(S.cat, want)) || S.cat.featured.find(f => f.display === 'TRAPPIST-1 e')?.planet || S.cat.featured[0].planet;
    choose(first, want && findPlanet(S.cat, want) ? (S.cat.featured.find(f => f.display.toLowerCase() === want.toLowerCase())?.display || null) : null);
    // ?seed= and ?world= reproduce a shared world (unknown values are ignored)
    const qSeed = q.get('seed'), qWorld = q.get('world');
    if (qWorld && GEO.WORLD_TYPES.some(w => w.id === qWorld)) applyWorld(qWorld);
    if (qSeed != null && /^\d{1,6}$/.test(qSeed)) S.geoOpts.seed = +qSeed;
    // ?star= and ?starmode= reproduce a swapped star (unknown values are ignored)
    const qStar = q.get('star'), qMode = q.get('starmode');
    if (qStar && SK.STAR_PRESETS.some(x => x.id === qStar)) { S.swap.id = qStar; if (SK.SWAP_MODES.includes(qMode)) S.swap.mode = qMode; swapUrl(); }
    if ((qWorld && S.geoOpts.world !== 'auto') || S.geoOpts.seed != null || S.swap.id) geoChanged();
    document.body.dataset.ready = '1';
}

boot();

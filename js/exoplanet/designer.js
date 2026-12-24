// js/exoplanet/designer.js — a world of the reader's own (PURE).
//
// A DESIGN is plain data: a star (its mass and age), a planet (mass, radius,
// the starlight it receives, eccentricity) and the page's existing what-if
// choices (air, spin, water, land). This module holds the limits, the
// starters, the link encoding, the saved list's rules and the checklist —
// and computes NO planet physics of its own:
//
//   • the star is a MAIN-SEQUENCE star of the chosen mass, read off the seven
//     REAL catalogue stars the page already uses for "Swap the star"
//     (star.js STAR_PRESETS), interpolated in log mass. No mass–luminosity
//     law is typed here; the anchors are the catalogue's own records, handed
//     in by the caller. Between 0.12 and 0.49 M☉ there is no anchor, so the
//     star there is an interpolation across a wide gap (said on the page).
//     Real stars of one mass differ with age and composition; these seven
//     are single examples, not a fitted sequence.
//   • the orbit is set by the STARLIGHT the planet receives, and the distance
//     that gives it comes from model.js instellation() — so changing the
//     star keeps the planet's light, as the swap's 'sunlight' mode does;
//   • everything after that is the same model the real planets go through:
//     designToRecord() returns a record of the catalogue's own shape.
//
// The checklist (designReport) READS an assessment and sorts what it finds
// into yes / partly / no. Its cut-offs are plain reading aids (which share of
// a surface counts as "partly"), not physics, and it is never a verdict on
// life — the page says so.

import { ME_PER_MJ, RE_PER_RJ, ATMOSPHERES, instellation, stellarLuminosity, radiusFromMass } from './model.js';
import { WORLD_TYPES } from './geology.js';
import { STAR_PRESETS } from './star.js';
import { msLifetimeGyr } from './stellar.js';

export const DESIGN_VERSION = 1;
export const NAME_MAX = 40;
export const SAVED_MAX = 24;
export const STORAGE_KEY = 'pp_exo_designs_v1';

/** Every number a design may hold: [min, max]. null is allowed where `nullable`. */
export const LIMITS = Object.freeze({
    'star.massSun': [0.09, 1.6], 'star.ageGyr': [0.1, 12],
    'planet.massME': [0.02, 3000], 'planet.radiusRE': [0.2, 25], 'planet.sRel': [0.01, 3000], 'planet.e': [0, 0.8],
    'opts.albedo': [0, 0.9], 'opts.tau': [0, 250], 'opts.epsilon': [0, 1], 'opts.pressureBar': [0.001, 300],
    'opts.obliquityDeg': [0, 90], 'opts.dayHours': [2, 2500],
    'geo.gelM': [0, 100000], 'geo.continentalFraction': [0, 0.8], 'geo.seed': [0, 999999], 'geo.nPlates': [2, 40],
    'geo.nPlumes': [0, 16], 'geo.clump': [0, 1], 'geo.grain': [0.4, 4], 'geo.latBias': [-1, 1],
});
const INTEGER = new Set(['geo.seed', 'geo.nPlates', 'geo.nPlumes']);
export const ENUMS = Object.freeze({
    'opts.atmosphere': ['auto', ...Object.keys(ATMOSPHERES)],
    'opts.water': ['auto', 'none', 'seas', 'ocean'],
    'opts.locked': ['auto', 'locked', 'free'],
    'opts.climateModel': ['ebm', 'pattern'],
    'opts.climateStart': ['warm', 'cold'],
    'geo.world': WORLD_TYPES.map(w => w.id),
    'geo.regime': ['auto', 'mobile', 'stagnant'],
});

export const OPTS_DEFAULT = Object.freeze({ atmosphere: 'auto', water: 'auto', albedo: null, tau: null, epsilon: null, pressureBar: null, locked: 'auto', climateModel: 'ebm', obliquityDeg: null, climateStart: 'warm', dayHours: null });
export const GEO_DEFAULT = Object.freeze({ world: 'auto', regime: 'auto', gelM: null, continentalFraction: null, seed: null, nPlates: null, nPlumes: null, clump: 0, grain: 1, latBias: 0 });
export const BASE_DEFAULT = Object.freeze({
    star: Object.freeze({ massSun: 1, ageGyr: 4.5 }),
    planet: Object.freeze({ massME: 1, radiusRE: null, sRel: 1, e: 0 }),
});

// ── cleaning ───────────────────────────────────────────────────────────────
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
function num(path, v, fallback) {
    if (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v))) return fallback;
    // six significant figures: what the link carries, so a design in memory IS its link
    const c = clamp(Number(Number(v).toPrecision(6)), LIMITS[path]);
    return INTEGER.has(path) ? Math.round(c) : c;
}
const pick = (path, v, fallback) => (ENUMS[path].includes(v) ? v : fallback);
export function cleanName(s) {
    const t = String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    return t || 'My world';
}

/**
 * Any object → a complete, in-range design. Unknown keys are dropped, junk
 * values fall back to the default, numbers are clamped to LIMITS. A world
 * type's own inputs are NOT re-applied here: the stored numbers are the design.
 */
export function normalizeDesign(d) {
    const o = d && typeof d === 'object' ? d : {};
    const s = o.star || {}, p = o.planet || {}, op = o.opts || {}, g = o.geo || {};
    const opts = {}, geo = {};
    for (const [k, def] of Object.entries(OPTS_DEFAULT)) {
        const path = `opts.${k}`;
        opts[k] = ENUMS[path] ? pick(path, op[k], def) : num(path, op[k], def);
    }
    for (const [k, def] of Object.entries(GEO_DEFAULT)) {
        const path = `geo.${k}`;
        geo[k] = ENUMS[path] ? pick(path, g[k], def) : num(path, g[k], def);
    }
    return {
        v: DESIGN_VERSION,
        name: cleanName(o.name),
        star: { massSun: num('star.massSun', s.massSun, BASE_DEFAULT.star.massSun), ageGyr: num('star.ageGyr', s.ageGyr, BASE_DEFAULT.star.ageGyr) },
        planet: {
            massME: num('planet.massME', p.massME, BASE_DEFAULT.planet.massME),
            radiusRE: num('planet.radiusRE', p.radiusRE, null),
            sRel: num('planet.sRel', p.sRel, BASE_DEFAULT.planet.sRel),
            e: num('planet.e', p.e, BASE_DEFAULT.planet.e),
        },
        opts, geo,
    };
}

// ── the link ───────────────────────────────────────────────────────────────
// JSON of what differs from the defaults, base64url. Decoding goes through
// normalizeDesign, so a hand-edited or damaged link can only produce an
// in-range design or null.
const round = v => (typeof v === 'number' ? Number(v.toPrecision(6)) : v);
function diff(obj, def) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) if (v !== def[k] && v != null) out[k] = round(v);
    return out;
}
const b64uEncode = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function b64uDecode(s) {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0)));
}
export const LINK_MAX = 2000;
export function encodeDesign(design) {
    const d = normalizeDesign(design);
    const o = { v: d.v, n: d.name, s: diff(d.star, {}), p: diff(d.planet, {}), o: diff(d.opts, OPTS_DEFAULT), g: diff(d.geo, GEO_DEFAULT) };
    for (const k of ['o', 'g']) if (!Object.keys(o[k]).length) delete o[k];
    return b64uEncode(JSON.stringify(o));
}
export function decodeDesign(text) {
    if (typeof text !== 'string' || !text || text.length > LINK_MAX || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
    try {
        const o = JSON.parse(b64uDecode(text));
        if (!o || typeof o !== 'object' || o.v !== DESIGN_VERSION) return null;
        return normalizeDesign({ name: o.n, star: o.s, planet: o.p, opts: o.o, geo: o.g });
    } catch { return null; }
}

// ── the star ───────────────────────────────────────────────────────────────
/** The anchors, from the catalogue's own records of star.js STAR_PRESETS (sorted by mass). */
export function starAnchors(stars) {
    const out = [];
    for (const preset of STAR_PRESETS) {
        const s = stars.find(x => x.name === preset.name);
        if (s && s.massSun > 0 && s.radiusSun > 0 && s.teffK > 0) out.push({ name: s.name, kind: preset.kind, massSun: s.massSun, radiusSun: s.radiusSun, teffK: s.teffK });
    }
    return out.sort((a, b) => a.massSun - b.massSun);
}
/**
 * A main-sequence star of this mass, log-interpolated between the two real
 * stars either side of it. At an anchor's mass it IS that star. Returns
 * { teffK, massSun, radiusSun, between: [nameLo, nameHi], gap } — `gap` is
 * true where the two anchors are more than a factor of two apart in mass.
 */
export function starFromMass(massSun, anchors) {
    if (!anchors || anchors.length < 2) return null;
    const m = Math.min(anchors[anchors.length - 1].massSun, Math.max(anchors[0].massSun, massSun));
    let i = 0;
    while (i < anchors.length - 2 && m > anchors[i + 1].massSun) i++;
    const a = anchors[i], b = anchors[i + 1];
    const t = (Math.log(m) - Math.log(a.massSun)) / (Math.log(b.massSun) - Math.log(a.massSun));
    const lerp = (x, y) => Math.exp(Math.log(x) + t * (Math.log(y) - Math.log(x)));
    return { teffK: lerp(a.teffK, b.teffK), massSun: m, radiusSun: lerp(a.radiusSun, b.radiusSun), between: [a.name, b.name], kinds: [a.kind, b.kind], gap: b.massSun / a.massSun > 2 };
}

/** The distance (AU) at which a planet of eccentricity e receives sRel × Earth's light from a star of this luminosity. */
export function distanceForLight(luminositySun, sRel, e = 0) {
    const at1 = instellation(luminositySun, 1, e);
    return at1 > 0 && sRel > 0 ? Math.sqrt(at1 / sRel) : null;
}

/**
 * The design as a record of the catalogue's own shape (catalog.js modelInputs
 * reads it like any planet). Units as the catalogue publishes them.
 */
export function designToRecord(design, anchors) {
    const d = normalizeDesign(design);
    const star = starFromMass(d.star.massSun, anchors);
    if (!star) return null;
    const L = stellarLuminosity(star.teffK, star.radiusSun);
    const aAU = distanceForLight(L, d.planet.sRel, d.planet.e);
    return {
        name: d.name, custom: true, aliases: [], star: -1,
        massMJ: d.planet.massME / ME_PER_MJ, massType: null,
        radiusRJ: d.planet.radiusRE != null ? d.planet.radiusRE / RE_PER_RJ : null,
        semiMajorAU: aAU, periodDays: null, eccentricity: d.planet.e,
        description: '',
        host: { name: `${d.name}’s star`, designed: true, teffK: star.teffK, massSun: star.massSun, radiusSun: star.radiusSun, ageGyr: d.star.ageGyr, between: star.between, kinds: star.kinds, gap: star.gap },
    };
}

/** The radius the mass–radius relation gives this mass (what "auto" means), or null where it is refused. */
export const autoRadius = massME => radiusFromMass(massME);

// ── starters ───────────────────────────────────────────────────────────────
// Starting points, not presets of physics: each is a design like any other.
// `world` names a geology WORLD_TYPES entry whose inputs the page applies.
export const STARTERS = Object.freeze([
    { id: 'earth', name: 'Earth twin', blurb: 'A Sun-like star, Earth’s light, mass, tilt and day.',
        star: { massSun: 1, ageGyr: 4.5 }, planet: { massME: 1, sRel: 1, e: 0.02 }, opts: { obliquityDeg: 23.4, dayHours: 24 }, world: 'earthlike' },
    { id: 'ocean', name: 'Ocean world', blurb: 'A larger planet under thirty kilometres of water.',
        star: { massSun: 1, ageGyr: 6 }, planet: { massME: 2.5, sRel: 1.05, e: 0 }, opts: { obliquityDeg: 12, dayHours: 30 }, world: 'ocean' },
    { id: 'desert', name: 'Desert world', blurb: 'Earth’s air with a fiftieth of its water, a little closer in.',
        star: { massSun: 1, ageGyr: 5 }, planet: { massME: 0.8, sRel: 1.15, e: 0.03 }, opts: { obliquityDeg: 30, dayHours: 20 }, world: 'desert' },
    { id: 'ice', name: 'Ice world', blurb: 'Earth-like, at two thirds of Earth’s light.',
        star: { massSun: 1, ageGyr: 4.5 }, planet: { massME: 1.2, sRel: 0.68, e: 0 }, opts: { obliquityDeg: 20, dayHours: 24, climateStart: 'cold' }, world: 'earthlike' },
    { id: 'super', name: 'Super-Earth', blurb: 'Five Earth masses of rock with a supercontinent.',
        star: { massSun: 0.9, ageGyr: 7 }, planet: { massME: 5, sRel: 0.9, e: 0.05 }, opts: { obliquityDeg: 15, dayHours: 36 }, world: 'supercontinent' },
    { id: 'eyeball', name: 'Red-dwarf eyeball', blurb: 'Close to a small red star, one face always to it.',
        star: { massSun: 0.12, ageGyr: 5 }, planet: { massME: 1.1, sRel: 0.75, e: 0 }, opts: { locked: 'locked' }, world: 'earthlike' },
    { id: 'tilted', name: 'Tilted world', blurb: 'Tipped 60° on its side with a ten-hour day: hard seasons, many wind belts.',
        star: { massSun: 1.1, ageGyr: 3 }, planet: { massME: 1.4, sRel: 1, e: 0.1 }, opts: { obliquityDeg: 60, dayHours: 10 }, world: 'scattered' },
    { id: 'mars', name: 'Cold desert', blurb: 'A small planet with thin CO₂ air and no seas.',
        star: { massSun: 1, ageGyr: 4.5 }, planet: { massME: 0.11, sRel: 0.43, e: 0.09 }, opts: { obliquityDeg: 25, dayHours: 24.6 }, world: 'mars' },
    { id: 'lava', name: 'Lava world', blurb: 'Airless rock at two thousand times Earth’s light.',
        star: { massSun: 0.9, ageGyr: 4 }, planet: { massME: 3, sRel: 2000, e: 0 }, opts: { atmosphere: 'airless', water: 'none' }, world: 'auto' },
    { id: 'neptune', name: 'Mini-Neptune', blurb: 'Eight Earth masses under a deep gas envelope.',
        star: { massSun: 0.7, ageGyr: 5 }, planet: { massME: 8, radiusRE: 2.7, sRel: 4, e: 0 }, opts: {}, world: 'auto' },
    { id: 'giant', name: 'Gas giant', blurb: 'A Jupiter far from its star.',
        star: { massSun: 1, ageGyr: 4.5 }, planet: { massME: 318, sRel: 0.04, e: 0.05 }, opts: {}, world: 'auto' },
]);

/** A starter as a design. The page then applies `world` (geology's inputs) and gives it a seed. */
export function starterDesign(id, name = null) {
    const s = STARTERS.find(x => x.id === id) || STARTERS[0];
    return { design: normalizeDesign({ name: name || s.name, star: s.star, planet: s.planet, opts: s.opts }), world: s.world, starter: s };
}

// ── surprise me ────────────────────────────────────────────────────────────
// A seeded draw across the designer's ranges (mulberry32). The draw favours
// solid planets near the temperate range because that is where the page has
// most to show; it is a dice roll for inspiration, not a population model.
function mulberry32(a) {
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const NAME_A = ['Ar', 'Bel', 'Cor', 'Dra', 'El', 'Fen', 'Gal', 'Hes', 'Ith', 'Jor', 'Kal', 'Lyr', 'Mor', 'Nym', 'Or', 'Pel', 'Quil', 'Rhe', 'Sol', 'Tha', 'Ul', 'Vey', 'Wyn', 'Xan', 'Yar', 'Zeph'];
const NAME_B = ['a', 'ara', 'en', 'eth', 'ia', 'ion', 'is', 'or', 'os', 'una', 'yx', 'andor', 'ell', 'ira', 'oth'];
export function randomDesign(seed) {
    const rnd = mulberry32(seed >>> 0);
    const u = (lo, hi) => lo + (hi - lo) * rnd();
    const logU = (lo, hi) => Math.exp(u(Math.log(lo), Math.log(hi)));
    const of = list => list[Math.floor(rnd() * list.length)];
    const name = `${of(NAME_A)}${of(NAME_B)}${rnd() < 0.35 ? ` ${of(['Prime', 'Minor', 'II', 'III', 'IV'])}` : ''}`;
    const solid = rnd() < 0.85;
    const worlds = WORLD_TYPES.filter(w => w.id !== 'auto').map(w => w.id);
    return {
        design: normalizeDesign({
            name,
            star: { massSun: logU(0.1, 1.4), ageGyr: u(1, 9) },
            planet: { massME: solid ? logU(0.3, 6) : logU(10, 600), sRel: solid ? logU(0.5, 1.6) : logU(0.02, 20), e: rnd() < 0.6 ? 0 : u(0, 0.25) },
            opts: solid ? { obliquityDeg: u(0, 50), dayHours: logU(8, 80) } : {},
            geo: { seed: Math.floor(rnd() * 1000000), clump: rnd() < 0.3 ? u(0.4, 0.9) : 0, grain: rnd() < 0.5 ? 1 : logU(0.6, 2.6), latBias: rnd() < 0.6 ? 0 : u(-0.8, 0.8) },
        }),
        world: solid ? of(worlds) : 'auto',
    };
}

// ── saved worlds ───────────────────────────────────────────────────────────
// The list a browser keeps: [{ id, code, name, savedAt }], newest first, at
// most SAVED_MAX. `code` is the link encoding, so a saved world and a shared
// one are the same thing.
export function readSaved(text) {
    try {
        const a = JSON.parse(text);
        if (!Array.isArray(a)) return [];
        const out = [];
        for (const x of a) {
            const d = x && typeof x.id === 'string' && /^[a-z0-9]{4,16}$/.test(x.id) ? decodeDesign(x.code) : null;
            if (d && !out.some(y => y.id === x.id)) out.push({ id: x.id, code: encodeDesign(d), name: d.name, savedAt: Number.isFinite(x.savedAt) ? x.savedAt : 0 });
        }
        return out.slice(0, SAVED_MAX);
    } catch { return []; }
}
export function upsertSaved(list, id, design, now) {
    const entry = { id, code: encodeDesign(design), name: normalizeDesign(design).name, savedAt: now };
    return [entry, ...list.filter(x => x.id !== id)].slice(0, SAVED_MAX);
}
export const removeSaved = (list, id) => list.filter(x => x.id !== id);
export const newId = rnd => Array.from({ length: 8 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rnd() * 36)]).join('');

// ── the checklist ──────────────────────────────────────────────────────────
// Reads one assessment (model.js assessPlanet's result, with the page's
// rotation.dayHours) and optional geography / weather statistics. Each row:
// { id, label, state: 'yes' | 'partly' | 'no' | 'info', text }.
export const REPORT = Object.freeze({ partlyShare: 0.1, yesShare: 0.5, youngStarGyr: 1 });
const pct = x => `${Math.round(x * 100)} %`;
const SHORE = { 'likely-retains': ['yes', 'Likely to keep an atmosphere'], marginal: ['partly', 'Marginal: it may or may not keep its air'], 'likely-stripped': ['no', 'Likely stripped bare by its star'] };
const PLACE = {
    'too-hot': ['no', 'Closer than the habitable zone’s inner edge'], 'optimistic-inner': ['partly', 'In the optimistic zone, on the hot side'],
    conservative: ['yes', 'In the conservative habitable zone'], 'optimistic-outer': ['partly', 'In the optimistic zone, on the cold side'], 'too-cold': ['no', 'Beyond the habitable zone’s outer edge'],
};
export function designReport(r, { geoStats = null, wxStats = null } = {}) {
    if (!r || !r.ok) return [];
    const rows = [];
    const add = (id, label, state, text) => rows.push({ id, label, state, text });
    const life = msLifetimeGyr(r.star.massSun), age = r.rotation.ageGyrUsed;
    add('star', 'Star', age > life ? 'no' : life < REPORT.youngStarGyr ? 'partly' : 'yes',
        age > life ? `It would have left the main sequence: such a star lasts about ${life.toPrecision(2)} Gyr, and this one is ${age.toPrecision(2)} Gyr old`
            : `Steady for about ${life >= 100 ? '100+' : life.toPrecision(2)} Gyr; now ${age.toPrecision(2)} Gyr old`);
    const pl = PLACE[r.light.placement];
    if (pl) add('light', 'Starlight', pl[0], `${pl[1]} (${r.light.S.toPrecision(3)} × Earth’s)`);
    if (!r.climate.solidSurface) {
        add('surface', 'Surface', 'no', `None: a ${r.size.bulk.label.toLowerCase()} — there is no ground to stand on`);
        return rows;
    }
    const sh = SHORE[r.atmosphere.shoreline.verdict];
    if (sh) add('air', 'Air', r.atmosphere.key === 'airless' ? 'no' : sh[0], r.atmosphere.key === 'airless' ? 'No atmosphere' : `${sh[1]} · ${r.atmosphere.preset.label}`);
    const f = r.climate.fractions || [];
    const liquid = r.atmosphere.water === 'none' ? 0 : (f[1] || 0);
    add('water', 'Liquid water', r.atmosphere.water === 'none' ? 'no' : liquid >= REPORT.yesShare ? 'yes' : liquid >= REPORT.partlyShare ? 'partly' : 'no',
        r.atmosphere.water === 'none' ? 'No surface water in this design'
            : `Possible on ${pct(liquid)} of the surface by temperature${f[0] > 0.005 ? `; ${pct(f[0])} frozen` : ''}${(f[2] || 0) + (f[3] || 0) + (f[4] || 0) > 0.005 ? `; ${pct((f[2] || 0) + (f[3] || 0) + (f[4] || 0))} too hot` : ''}`);
    const sol = r.climate.ebm?.sol;
    if (sol) {
        add('climate', 'Climate', sol.snowball ? 'no' : r.climate.ebm.bistable ? 'partly' : 'yes',
            sol.snowball ? 'A snowball: ice to the equator'
                : r.climate.ebm.bistable ? `Two climates fit this light: this one (${pct(sol.iceFraction)} ice) and a frozen one — which it has depends on its past`
                    : sol.iceFree ? 'One steady climate, no permanent ice' : `One steady climate, ${pct(sol.iceFraction)} ice-covered`);
    }
    add('spin', 'Day and night', r.rotation.locked ? 'partly' : 'yes',
        r.rotation.locked ? 'Tidally locked: one face always in daylight, one always dark'
            : r.rotation.dayHours ? `Turns once in ${r.rotation.dayHours < 100 ? `${r.rotation.dayHours.toPrecision(3)} h` : `${(r.rotation.dayHours / 24).toPrecision(3)} days`}` : 'Rotating freely');
    if (geoStats && Number.isFinite(geoStats.oceanFraction)) {
        const o = geoStats.oceanFraction;
        add('land', 'Land and sea', o > 0.995 || o < 0.005 ? 'partly' : 'yes', o > 0.995 ? 'All sea: nothing stands above the water' : o < 0.005 ? 'All land: no seas' : `${pct(o)} sea, ${pct(1 - o)} land`);
    }
    if (wxStats && Number.isFinite(wxStats.meanRainMPerYr)) {
        const dry = wxStats.dryShare ?? 0;
        add('rain', 'Rain', wxStats.meanRainMPerYr > 0.05 ? (dry > 0.6 ? 'partly' : 'yes') : 'no',
            wxStats.meanRainMPerYr > 0.05 ? `${Math.round(wxStats.meanRainMPerYr * 1000)} mm a year on average${Number.isFinite(dry) && wxStats.landShare > 0.005 ? `; ${pct(dry)} of the land is arid` : ''}` : 'Almost none');
    }
    add('gravity', 'Gravity', 'info', `${(r.size.gravity / 9.80665).toPrecision(3)} g at the surface`);
    return rows;
}

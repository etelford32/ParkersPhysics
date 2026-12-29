/**
 * ev-menu-model.js — what EarthView's one menu holds (PURE: no DOM).
 *
 * The page has ~75 layer switches. This file says where each one lives in the
 * menu and nothing else: every id below is a real checkbox in earth.html with
 * its own wiring, and the menu only sets those boxes. Adding a layer = its row
 * in earth.html + its id HERE (tests/ev-menu.mjs fails when a box on the page
 * is in no group, or in two).
 *
 *   FILLS   paint the globe's surface — ONE AT A TIME (two blended fills are a
 *           third colour that is in neither key)
 *   ROWS    drawn on top of it          PLACES  points and areas you can visit
 *   TOOLS   the Forecast tab's own      SETTINGS
 *
 * A group is either a MAIN box with modifiers (`main`, `mods`), or a set of
 * MEMBERS whose switch turns `start` on and all of them off.
 */

export const FILLS = [
    { id: 'lyr-weather',             name: 'Temperature', key: 'wx-temp-legend' },
    { id: 'lyr-tempvol',             name: 'Temperature in 3D', key: 'wx-temp-legend' },
    { id: 'lyr-precip-rate',         name: 'Rain', key: 'wx-rain-legend' },
    { id: 'lyr-obs-precip-rate',     name: 'Rain, satellite', key: 'wx-rain-legend' },
    { id: 'lyr-humidity',            name: 'Humidity' },
    { id: 'lyr-mist',                name: 'Mist and fog' },
    { id: 'lyr-convergence',         name: 'Uplift', key: 'wx-convergence-legend' },
    { id: 'lyr-cape',                name: 'Storm energy', key: 'wx-cape-legend' },
    { id: 'lyr-vorticity',           name: 'Spin', key: 'wx-vorticity-legend' },
    { id: 'lyr-obs-sst',             name: 'Sea temperature', key: 'wx-sst-legend' },
    { id: 'lyr-aqi-heatmap',         name: 'Air quality' },
    { id: 'lyr-obs-aod',             name: 'Smoke and haze' },
    { id: 'lyr-obs-cloud-thickness', name: 'Cloud thickness' },
    { id: 'lyr-obs-snow',            name: 'Snow' },
    { id: 'lyr-obs-topo-relief',     name: 'Terrain' },
];

export const ROWS = [
    { id: 'clouds',   name: 'Clouds',      main: 'lyr-clouds', mods: ['lyr-shafts', 'lyr-research-mode'] },
    { id: 'wind',     name: 'Wind',        members: ['lyr-wind', 'lyr-wind-850', 'lyr-wind-500', 'lyr-jet', 'lyr-ocean-currents'], start: ['lyr-wind'] },
    { id: 'pressure', name: 'Pressure',    members: ['lyr-isobars', 'lyr-fronts'], start: ['lyr-isobars'] },
    { id: 'storms',   name: 'Storms',      members: ['lyr-alerts', 'lyr-storm-tracks', 'lyr-tsunami-alerts'], start: ['lyr-alerts', 'lyr-storm-tracks'] },
    { id: 'aurora',   name: 'Aurora',      main: 'lyr-aurora', mods: ['lyr-aurora-iso'] },
    { id: 'lights',   name: 'City lights', main: 'lyr-lights', mods: [] },
    { id: 'near',     name: 'Near space',  members: ['lyr-magnetopause', 'lyr-bowshock', 'lyr-magnetosheath', 'lyr-reconnection', 'lyr-cusps', 'lyr-belts', 'lyr-plasma', 'lyr-exosphere', 'lyr-geocorona', 'lyr-chex', 'lyr-cme'],
      start: ['lyr-magnetopause', 'lyr-bowshock', 'lyr-belts'] },
];

export const PLACES = [
    { id: 'cities',     name: 'Cities',     main: 'lyr-cities', mods: [] },
    { id: 'quakes',     name: 'Quakes',     main: 'lyr-earthquakes', mods: [] },
    { id: 'volcanoes',  name: 'Volcanoes',  main: 'lyr-volcanoes', mods: ['lyr-volcanoes-active', 'lyr-volcanoes-dormant', 'lyr-volcanoes-inactive'] },
    { id: 'ice',        name: 'Ice',        members: ['lyr-glaciers', 'lyr-glacier-catalog', 'lyr-ice-sheets'], mods: ['lyr-glacier-flow'], start: ['lyr-glaciers'] },
    { id: 'fires',      name: 'Fires',      members: ['lyr-obs-fires', 'lyr-wildfires'], start: ['lyr-obs-fires'] },
    { id: 'sea',        name: 'Sea',        members: ['lyr-ocean-buoys', 'lyr-tide-gauges', 'lyr-dart', 'lyr-ocean-model'], start: ['lyr-ocean-buoys'] },
    { id: 'air',        name: 'Air sites',  members: ['lyr-air-quality', 'lyr-intl-stations', 'lyr-pollution-centers', 'lyr-aq-residuals'], start: ['lyr-pollution-centers'] },
    { id: 'satellites', name: 'Satellites', members: ['lyr-sat-stations', 'lyr-iss', 'lyr-sat-weather', 'lyr-sat-gps', 'lyr-sat-starlink'], start: ['lyr-sat-stations'] },
];

/** On the Forecast tab: what the forecast tools draw on the globe. */
export const TOOLS = ['lyr-rain', 'lyr-verify', 'lyr-probe'];
export const SETTINGS = ['lyr-rotate', 'lyr-atm', 'lyr-grid', 'lyr-tropic', 'lyr-subsolar'];

/** A look sets the colour and every group; it never touches a setting, a modifier or a tool. */
export const LOOKS = {
    space:   { name: 'Space',   fill: null,              on: ['lyr-clouds', 'lyr-lights'] },
    weather: { name: 'Weather', fill: null,              on: ['lyr-clouds', 'lyr-lights', 'lyr-wind', 'lyr-isobars', 'lyr-alerts', 'lyr-storm-tracks', 'lyr-cities'] },
    air:     { name: 'Air',     fill: 'lyr-aqi-heatmap', on: ['lyr-lights', 'lyr-wind', 'lyr-obs-fires'] },
    ocean:   { name: 'Ocean',   fill: 'lyr-obs-sst',     on: ['lyr-lights', 'lyr-ocean-currents', 'lyr-ocean-buoys'] },
};

export const FILL_IDS = FILLS.map((f) => f.id);
export const GROUPS = [...ROWS, ...PLACES];
export const drawn = (g) => (g.main ? [g.main] : g.members);
/** Every layer a look decides about. */
export const LOOK_IDS = [...FILL_IDS, ...GROUPS.flatMap(drawn)];
/** Every box in the menu. */
export const ALL_IDS = [...LOOK_IDS, ...GROUPS.flatMap((g) => g.mods ?? []), ...TOOLS, ...SETTINGS];

/** @returns {Record<string, boolean>} id → wanted state, for every layer a look decides about */
export function lookPatch(name) {
    const L = LOOKS[name];
    return Object.fromEntries(LOOK_IDS.map((id) => [id, id === L.fill || L.on.includes(id)]));
}
/** Which look the current boxes ARE, or null once anything was changed by hand. */
export function activeLook(isOn) {
    return Object.keys(LOOKS).find((n) => Object.entries(lookPatch(n)).every(([id, on]) => !!isOn(id) === on)) ?? null;
}

export const groupOn = (g, isOn) => drawn(g).some((id) => isOn(id));
/**
 * The group's own switch. Off → every drawn layer off. On → what was on when it
 * was last switched off, else its starting set.
 */
export function groupPatch(g, isOn, remembered = null) {
    const ids = drawn(g);
    if (groupOn(g, isOn)) return Object.fromEntries(ids.map((id) => [id, false]));
    const want = g.main ? [g.main] : remembered?.length ? remembered : g.start;
    return Object.fromEntries(ids.map((id) => [id, want.includes(id)]));
}
/** The other fills to switch off once `id` is on. */
export const fillsToClear = (id, isOn) => (FILL_IDS.includes(id) ? FILL_IDS.filter((f) => f !== id && isOn(f)) : []);

/** One line for the row's "options" button. */
export function groupSummary(g, isOn, nameOf) {
    const pick = g.main ? g.mods ?? [] : g.members;
    if (!pick.length) return '';
    if (!groupOn(g, isOn)) return 'options';
    const on = pick.filter(isOn);
    return on.length === 1 ? nameOf(on[0]) : on.length ? `${on.length} of ${pick.length}` : 'options';
}

const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const words = (s) => norm(s).split(/[^\p{L}\p{N}]+/u);
/**
 * What the one search box offers, best first. Return takes the first row.
 * Layers and places whose NAME starts with the query (or has a word that does)
 * come before layers that only mention it; the last row always hands the text
 * to the geocoder — so typing never asks it (its usage policy forbids
 * per-keystroke lookups).
 * @param {string} query
 * @param {{kind:string, name:string, where?:string, text?:string}[]} items
 */
export function searchMenu(query, items, { limit = 7 } = {}) {
    const q = norm(query);
    if (!q) return [];
    const scored = [];
    for (const it of items) {
        const n = norm(it.name);
        const s = n === q ? 0 : n.startsWith(q) ? 1 : words(it.name).some((w) => w.startsWith(q)) ? 2
            : q.length >= 3 && it.text && words(it.text).some((w) => w.startsWith(q)) ? 4 : -1;
        if (s >= 0) scored.push({ it, s });
    }
    scored.sort((a, b) => a.s - b.s);
    const strong = scored.filter((x) => x.s < 3).map((x) => x.it), weak = scored.filter((x) => x.s >= 3).map((x) => x.it);
    const geo = { kind: 'geocode', name: `Go to “${query.trim()}”`, query: query.trim() };
    return [...strong.slice(0, limit), geo, ...weak.slice(0, Math.max(0, limit - strong.length))];
}

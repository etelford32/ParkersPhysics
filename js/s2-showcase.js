/**
 * The SHOWCASE places of our 10 m Sentinel-2 mosaic — PURE.
 *
 * A 10 m tile is built the first time anyone looks at it (~15 s cold, measured
 * over Denver), so a first visitor to a new place waits. These places are
 * baked AHEAD of time, at the start of every two-week period, by
 * scripts/build-s2-showcase.mjs (workflow s2-showcase.yml) through the SAME
 * build the route runs (api/_lib/s2-tile.js) — a baked tile is byte-for-byte
 * what the route would have made, only already in R2.
 *
 * The rings are DERIVED from how the client asks, never typed per place
 * (`showcaseTiles`, sampled against the client's own planner by the gate).
 * Each place carries an EarthView deep link (`?at=lat,lon,altKm`) that lands
 * inside the baked area at the finest level.
 *
 * Places are chosen for ground that reads at 10 m and is clear in most
 * seasons somewhere in the 75-day window; a place under cloud for a whole
 * window simply bakes empty tiles (the client draws the 30 m tier there).
 */
import { S2_ZOOMS, validTile } from './s2-mosaic.js';
import { S2_MAX_TILES_ACROSS } from './earth-fine-inset.js';

export const SHOWCASE_PLACES = Object.freeze([
    { id: 'denver',        name: 'Downtown Denver',           lat: 39.7480, lon: -104.9970 },
    { id: 'grand-canyon',  name: 'Grand Canyon, South Rim',    lat: 36.0600, lon: -112.1100 },
    { id: 'manhattan',     name: 'Manhattan',                  lat: 40.7650, lon: -73.9800 },
    { id: 'giza',          name: 'The Giza pyramids',          lat: 29.9790, lon: 31.1340 },
    { id: 'palm-jumeirah', name: 'Palm Jumeirah, Dubai',       lat: 25.1120, lon: 55.1390 },
    { id: 'venice',        name: 'Venice',                     lat: 45.4380, lon: 12.3330 },
    { id: 'cape-town',     name: 'Cape Town & Table Mountain', lat: -33.9400, lon: 18.4200 },
    { id: 'uluru',         name: 'Uluru',                      lat: -25.3450, lon: 131.0360 },
].map(Object.freeze));

/** How far (degrees of latitude) a visitor may wander from the place and still find every tile baked. */
export const SHOWCASE_WANDER_DEG = 0.03;
/** Where the deep link lands: low enough to be at the finest level. */
export const SHOWCASE_ALT_KM = 6;

const DEG = Math.PI / 180;

/** The tiles of level z within latitude ±rLat and longitude ±rLon of (lat, lon); the date line wraps. */
export function tilesAround(lat, lon, z, rLat, rLon = rLat) {
    const span = 288 / 2 ** z;
    const r0 = Math.floor((90 - (lat + rLat)) / span), r1 = Math.floor((90 - (lat - rLat)) / span);
    const nCol = Math.round(360 / span);
    const c0 = Math.floor((lon - rLon + 180) / span), c1 = Math.floor((lon + rLon + 180) / span);
    const out = [];
    for (let row = r0; row <= r1; row++) {
        for (let c = c0; c <= c1; c++) {
            const col = ((c % nCol) + nCol) % nCol;
            if (validTile(z, row, col)) out.push({ z, row, col });
        }
    }
    return out;
}

/**
 * Every tile a showcase place needs. At level z (tile span s) the client asks
 * for at most S2_MAX_TILES_ACROSS tiles across a footprint CENTRED on the
 * camera and snapped outward to the grid (planInset), and it picks z from the
 * WIDER of the two spans — so the footprint is under 3 s across in both
 * axes, and every tile it touches lies within 1.5 s + one snapped tile of the
 * camera: 2 s. A camera within `wanderDeg` (ground; longitude ÷ cos φ) of the
 * place therefore needs the tiles within wander + 2 s. tests/s2-showcase.mjs
 * samples the client's own planInset against this.
 */
export function showcaseTiles(place, { wanderDeg = SHOWCASE_WANDER_DEG, reachTiles = S2_MAX_TILES_ACROSS / 2 + 0.5 } = {}) {
    const out = [];
    const cos = Math.max(0.05, Math.cos(place.lat * DEG));
    for (const z of S2_ZOOMS) {
        const s = 288 / 2 ** z;
        out.push(...tilesAround(place.lat, place.lon, z, wanderDeg + reachTiles * s, wanderDeg / cos + reachTiles * s));
    }
    return out;
}

/**
 * The EarthView link that lands on the place, inside its baked area, in the
 * MAP camera (`&cam=map`): the orbit camera's floor is ~89 km up, far above
 * the 10 m tier, while the ground camera lands at the height asked for.
 */
export function showcaseLink(place, altKm = SHOWCASE_ALT_KM) {
    return `earth.html?at=${place.lat.toFixed(4)},${place.lon.toFixed(4)},${altKm}&cam=map`;
}

/** Places by id; unknown ids THROW (a typo must not silently bake nothing). */
export function pickPlaces(ids) {
    if (!ids || !ids.length) return SHOWCASE_PLACES.slice();
    return ids.map((id) => {
        const p = SHOWCASE_PLACES.find((q) => q.id === id);
        if (!p) throw new Error(`unknown showcase place "${id}" (known: ${SHOWCASE_PLACES.map((q) => q.id).join(', ')})`);
        return p;
    });
}

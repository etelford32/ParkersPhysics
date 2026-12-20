#!/usr/bin/env node
/**
 * build-chicxulub-paleo-map.mjs — the planet's continents at 66 Ma, as the
 * Chicxulub stage draws them, from the plate model.
 *
 *     node scripts/build-chicxulub-paleo-map.mjs [--check]
 *
 * It computes nothing of its own: every position is js/paleo/rotations.js
 * run on data/paleo/ (Müller et al. 2019, CC BY-SA 4.0 — the derived file
 * carries that licence), exactly as scripts/build-chicxulub-paleo.mjs does
 * for the sites. Two layers:
 *   continents  the model's CONTINENTAL-CRUST polygons that exist at 66 Ma,
 *               each vertex carried back on its own plate. Continental crust
 *               is NOT land: at 66 Ma seas covered much of it (the crater
 *               itself was cut into a flooded platform).
 *   coast       TODAY'S coastlines carried back on their plates — never a
 *               palaeo-shoreline; the stage says so.
 * Every point is written as (angular distance, bearing) from the crater at
 * 66 Ma, in degrees, bearing measured from 66 Ma north — the frame the
 * stage already places the 66 Ma sites in (paleo-sites.js `bearing66Deg`).
 * A polygon that WRAPS the antipode (its bearing winds round the crater while
 * the crater is not inside it) or touches it (a vertex past `ANTIPODE_CUT_DEG`)
 * cannot be drawn as one azimuthal shape and is left out and counted — at
 * 165° that rule cut Australia, whose north-west reaches 166°; as is any
 * polygon or line point the model does not cover at 66 Ma (never
 * extrapolated).
 * --check fails if data/chicxulub/paleo-map-66.json is not what this writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PR from '../js/paleo/rotations.js';
import * as PL from '../js/paleo/plates.js';
import { PALEO_SITES, PALEO_AGE_MA } from '../js/chicxulub/paleo-sites.js';
import * as PM from '../js/chicxulub/paleo-map.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'data/chicxulub/paleo-map-66.json');
export const ANTIPODE_CUT_DEG = 179;
const AGE = PALEO_AGE_MA;

const rot = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/paleo/muller2019-rotations.json'), 'utf8'));
const coastData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/paleo/muller2019-coastlines.json'), 'utf8'));
const plates = PL.decodePlates(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/paleo/muller2019-plates.json'), 'utf8')));
const model = PR.createModel(rot);
const c66 = PALEO_SITES.chicxulub.at66;

/** (distance°, bearing°) of a 66 Ma point from the crater at 66 Ma — the ONE copy, js/chicxulub/paleo-map.js. */
const azimuthal = (lat, lon) => PM.azimuthal(lat, lon, c66.latDeg, c66.lonDeg);
const r2 = (x) => Math.round(x * 100) / 100;

const counts = { continentsExisting: 0, continentsDrawn: 0, continentsNearAntipode: 0, continentsUncovered: 0, coastLines: 0, coastPoints: 0, coastUncovered: 0 };
const continents = [];
for (const poly of plates.continents) {
    if (!PL.existsAt(poly, AGE)) continue;
    counts.continentsExisting++;
    const ring = [];
    let bad = false, far = false;
    for (const [lon, lat] of poly.rings[0]) {
        const p = model.reconstruct(lat, lon, poly.plate, AGE);
        if (!p) { bad = true; break; }
        const [d, b] = azimuthal(p.lat, p.lon);
        if (d > ANTIPODE_CUT_DEG) far = true;
        ring.push(r2(d), r2(b));
    }
    if (bad) { counts.continentsUncovered++; continue; }
    // winding of the bearing about the crater: ±1 with the crater far away = the ring wraps the antipode
    let wind = 0, minD = 999;
    for (let i = 0; i < ring.length; i += 2) {
        minD = Math.min(minD, ring[i]);
        const j = (i + 2) % ring.length;
        wind += ((ring[j + 1] - ring[i + 1] + 540) % 360) - 180;
    }
    if (Math.abs(wind) > 180 && minD > 90) far = true;
    if (far) { counts.continentsNearAntipode++; continue; }
    // drop the closing repeat and consecutive duplicates left by the rounding
    const flat = [];
    for (let i = 0; i < ring.length; i += 2) {
        const n = flat.length;
        if (n && flat[n - 2] === ring[i] && flat[n - 1] === ring[i + 1]) continue;
        flat.push(ring[i], ring[i + 1]);
    }
    if (flat.length > 2 && flat[0] === flat[flat.length - 2] && flat[1] === flat[flat.length - 1]) flat.length -= 2;
    if (flat.length < 6) continue;
    continents.push([poly.plate, flat]);
    counts.continentsDrawn++;
}
const coast = [];
for (const [plate, fromAge, pts] of coastData.lines) {
    if (fromAge < AGE - 1e-9) continue;
    let run = [];
    const flush = () => { if (run.length >= 4) { coast.push(run); counts.coastLines++; counts.coastPoints += run.length / 2; } run = []; };
    for (const [lon, lat] of pts) {
        const p = model.reconstruct(lat, lon, plate, AGE);
        if (!p) { counts.coastUncovered++; flush(); continue; }
        const [d, b] = azimuthal(p.lat, p.lon);
        run.push(r2(d), r2(b));
    }
    flush();
}

const out = {
    meta: {
        ageMa: AGE, model: rot.meta.model, licence: rot.meta.licence, credit: 'Müller et al. 2019 (EarthByte), carried back with js/paleo/rotations.js',
        frame: 'mantle (optimised absolute reference frame); not palaeomagnetic',
        coords: '[distance deg, bearing deg] from the crater at 66 Ma, bearing from 66 Ma north; 0.01 deg',
        crater66: c66, antipodeCutDeg: ANTIPODE_CUT_DEG,
        note: 'continents are continental CRUST (land or shallow sea), coast is TODAY\'s coastline carried back — neither is a 66 Ma shoreline',
        counts,
    },
    continents, coast,
};
const text = JSON.stringify(out) + '\n';
if (process.argv.includes('--check')) {
    const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (have !== text) { console.error('data/chicxulub/paleo-map-66.json is stale — re-run node scripts/build-chicxulub-paleo-map.mjs'); process.exit(1); }
    console.log('paleo-map-66.json up to date', counts);
} else if (import.meta.url === `file://${process.argv[1]}`) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, text);
    console.log('wrote', path.relative(ROOT, OUT), (text.length / 1024).toFixed(0), 'KB', counts);
}

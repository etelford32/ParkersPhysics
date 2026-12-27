#!/usr/bin/env node
/**
 * build-cosmic-web-measured.mjs — every number cosmic-web.html quotes, and the
 * landmarks it labels → data/cosmic-web/measured.json. DERIVED: never hand-edit.
 *
 *     node scripts/build-cosmic-web-measured.mjs [--check]
 *
 * The numbers are js/cosmic-web.js run on the baked galaxies; the landmarks are
 * the galaxy map's own catalogue (data/skyview/sky-catalog.json), so a place is
 * typed in one file on this site. Re-run after either changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as W from '../js/cosmic-web.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data/cosmic-web');
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const r2 = (x) => Math.round(x * 100) / 100;

/** Which catalogue objects are labelled in which view. */
export const LANDMARKS = {
    sheet: ['sloan_great_wall', 'saraswati', '3c273'],
    volume: ['coma_cluster', 'stephans_quintet', 'bootes_void', 'ic1101', 'sloan_great_wall'],
    deep: ['saraswati', '3c273', 'oj287', 'cosmic_horseshoe', 'porphyrion', 'rbh1', 'infinity_galaxy', 'huge_lqg', 'ton618'],
    edge: ['3c273', 'porphyrion', 'ton618', 'earendel', 'dun_aonghasa', 'gn_z11', 'mom_z14'],
};
/** The cluster whose 'finger' the bake found: 2′ from the bake's direction. */
const FINGER_NAME = 'Abell 1650';

export async function load(file, index = json('data/cosmic-web/index.json')) {
    return W.decodeGalaxies(await W.gunzip(fs.readFileSync(path.join(DATA, file))), index.files[file]);
}
export async function loadVoids(index = json('data/cosmic-web/index.json')) {
    return W.decodeVoids(await W.gunzip(fs.readFileSync(path.join(DATA, index.voids.file))), index.voids);
}

/** Galaxies per 10,000 cubic Mly inside spheres; `shift` moves every sphere. */
export function insideSpheres(list, voids, shift = (a) => a) {
    let count = 0, volume = 0, n = 0;
    for (let i = 0; i < voids.n; i++) {
        const [ra, dec, r] = shift([voids.ra[i], voids.dec[i], voids.r[i]]), R = voids.radius[i];
        if (r + R > 1400 || r < 400 || R > 60) continue;      // inside the volume sample
        count += list.within(...W.place(ra, dec, r), R);
        volume += 4 / 3 * Math.PI * R ** 3;
        n++;
    }
    return { n, density: count / volume * 1e4 };
}

/** Galaxies per 50 Mly of distance between two right ascensions. */
export function shells(g, dist, raFrom, raTo, bins = 40) {
    const h = new Array(bins).fill(0);
    for (let i = 0; i < g.n; i++) {
        const b = Math.floor(dist(i) / 50);
        if (g.ra[i] > raFrom && g.ra[i] < raTo && b < bins) h[b]++;
    }
    return h;
}
/** The fullest shell against the median of its neighbourhood (±500 Mly). */
export function wallContrast(h) {
    const k = h.reduce((m, x, i) => (x > h[m] ? i : m), 0);
    const near = h.slice(Math.max(0, k - 10), k + 11).sort((a, b) => a - b);
    return { mly: 50 * k + 25, contrast: h[k] / near[near.length >> 1] };
}

export async function measure() {
    const index = json('data/cosmic-web/index.json');
    const sheet = await load('sheet.bin.gz', index), volume = await load('volume.bin.gz', index), voids = await loadVoids(index);
    const col = W.drawColumns(sheet, W.scramble(sheet));
    const P = [0, 1].map((m) => W.positions(sheet, col, m)), R = 10, L = P.map((p) => W.cellList(p, R));
    const [from, to] = [500, 2000];
    const red = (i) => W.isRed(sheet.colour[i], index.colour);
    const nb = (m, test = () => true) => r2(W.meanNeighbours(P[m], R, (i) => col[4 * i + 2 + m] > from && col[4 * i + 2 + m] < to && test(i), L[m]));
    let reds = 0;
    for (let i = 0; i < sheet.n; i++) reds += red(i);

    const wall = [0, 1].map((m) => wallContrast(shells(sheet, (i) => col[4 * i + 2 + m], 160, 215)));
    // Where the wall is densest: the median place of its most crowded galaxies.
    const thick = [...Array(sheet.n).keys()].filter((i) => sheet.crowd[i] >= 230 && sheet.ra[i] > 160 && sheet.ra[i] < 215 && Math.abs(sheet.r[i] - wall[0].mly) < 75);
    const median = (a) => a.sort((p, q) => p - q)[a.length >> 1];
    const spot = { ra: r2(median(thick.map((i) => sheet.ra[i]))), dec: r2(median(thick.map((i) => sheet.dec[i]))), mly: Math.round(median(thick.map((i) => sheet.r[i]))) };
    const list = W.cellList(W.positions(volume, W.drawColumns(volume, volume.r)), 60);
    const inVoids = insideSpheres(list, voids), moved = insideSpheres(list, voids, ([a, d, r]) => [a + 3, d, r]);

    const sky = json('data/skyview/sky-catalog.json').galactic;
    const marks = [...new Set(Object.values(LANDMARKS).flat())].map((id) => {
        const o = sky.find((s) => s.id === id);
        if (!o) throw new Error(`landmark ${id} is not in the galaxy map's catalogue`);
        return { id, name: o.name.replace(/ \(.*\)$/, ''), type: o.type, ra: o.ra, dec: o.dec, mly: Math.round(o.distLy / 1e6), ...(id === 'sloan_great_wall' ? spot : {}), views: Object.keys(LANDMARKS).filter((v) => LANDMARKS[v].includes(id)) };
    });
    // The sheet and the 3-D volume share galaxies: each is counted once.
    const drawn = new Set();
    for (const g of [sheet, volume, await load('deep.bin.gz', index)]) for (let i = 0; i < g.n; i++) drawn.add(`${g.ra[i].toFixed(5)} ${g.dec[i].toFixed(5)}`);
    const f = index.finger;
    return {
        note: 'Derived by scripts/build-cosmic-web-measured.mjs. Do not edit.',
        neighbours: {
            radiusMly: R, fromMly: from, toMly: to, real: nb(0), scrambled: nb(1),
            red: nb(0, red), blue: nb(0, (i) => !red(i)), redScrambled: nb(1, red), blueScrambled: nb(1, (i) => !red(i)),
        },
        drawn: drawn.size,
        redShare: r2(reds / sheet.n),
        wall: { raDeg: [160, 215], mly: wall[0].mly, z: Number(W.redshiftAt(wall[0].mly).toFixed(3)), contrast: r2(wall[0].contrast), contrastScrambled: r2(wall[1].contrast) },
        voids: { listed: voids.n, tested: inVoids.n, inside: r2(inVoids.density), movedByThreeDegrees: r2(moved.density) },
        finger: { name: FINGER_NAME, ...f, ratio: r2(f.alongMly / f.acrossMly) },
        landmarks: marks,
    };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const text = JSON.stringify(await measure(), null, 1) + '\n', out = path.join(DATA, 'measured.json');
    if (process.argv.includes('--check')) {
        const same = fs.existsSync(out) && fs.readFileSync(out, 'utf8') === text;
        console.log(same ? 'measured.json is current' : 'measured.json is STALE: run node scripts/build-cosmic-web-measured.mjs');
        process.exit(same ? 0 : 1);
    }
    fs.writeFileSync(out, text);
    console.log(text);
}

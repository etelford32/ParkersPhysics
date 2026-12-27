/**
 * cosmic-web.mjs — gate for js/cosmic-web.js and data/cosmic-web/ (real DESI
 * galaxies; no network). Run: node tests/cosmic-web.mjs
 *
 * What could go wrong silently: a mirrored or turned sky, a distance in the
 * wrong units, a scramble that is not one. Each still draws a handsome web, so
 * each is held to something the data file did not come with: published places,
 * another team's void list, and controls that must FAIL.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as W from '../js/cosmic-web.js';
import { COSMOLOGY, comovingGly, EVENT_HORIZON_GLY } from '../js/cosmology.js';
import { angularSeparationDeg, raDecToVec } from '../js/skyview/galactic-frame.js';
import { raToDeg, decToDeg } from '../js/galaxy-far.js';
import { load, loadVoids, insideSpheres, shells, wallContrast, measure } from '../scripts/build-cosmic-web-measured.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const index = JSON.parse(read('data/cosmic-web/index.json')), measured = JSON.parse(read('data/cosmic-web/measured.json'));
let n = 0;
const ok = (name, fn) => Promise.resolve(fn()).then((s) => console.log(`  ✓ ${++n}. ${name}${s ? ` — ${s}` : ''}`));

const sheet = await load('sheet.bin.gz', index), volume = await load('volume.bin.gz', index);
const deep = await load('deep.bin.gz', index), map = await load('map.bin.gz', index), voids = await loadVoids(index);
const col = W.drawColumns(sheet, W.scramble(sheet));
const vlist = W.cellList(W.positions(volume, W.drawColumns(volume, volume.r)), 60);
const count = (ra, dec, mly, R) => vlist.within(...W.place(ra, dec, mly), R);

await ok('the files hold what the index says, and only that', () => {
    assert.equal(sheet.n, 424999); assert.equal(volume.n, 388807); assert.equal(map.n, 6000);
    const o = index.objects;
    assert.equal(o.BGS + o.LRG + o.ELG + o.QSO, o.total);
    assert.equal(index.sources.length, 10);
    for (const s of index.sources) assert.match(s.sha256, /^[0-9a-f]{64}$/);
    assert.equal(index.licence, 'CC BY 4.0');
    for (let i = 0; i < sheet.n; i++) assert.ok(Math.abs(col[4 * i + 1]) < 50.1, 'outside the sheet');
    for (let i = 0; i < volume.n; i++) assert.ok(volume.r[i] < 1450.1);
    for (let i = 0; i < deep.n; i++) assert.ok(Math.abs(Math.sin(deep.dec[i] * Math.PI / 180) * deep.r[i]) < 100.5);
    assert.throws(() => W.decodeGalaxies(new Uint8Array(10), index.files['map.bin.gz']), /bytes/);
    return `${(o.total / 1e6).toFixed(2)} million objects in the source`;
});

await ok('distances are js/cosmology.js, and the bake used the same universe', () => {
    let worst = 0;
    for (const z of [0.0101, 0.0333, 0.07, 0.21, 0.4999, 0.83, 1.6, 2.7, 3.5]) worst = Math.max(worst, Math.abs(W.distanceMly(z) / (comovingGly(z) * 1000) - 1));
    assert.ok(worst < 2e-6, `table off by ${worst}`);
    assert.deepEqual([index.cosmology.H0, index.cosmology.omegaM, index.cosmology.omegaL], [COSMOLOGY.H0_kms_Mpc, COSMOLOGY.omegaM, COSMOLOGY.omegaLambda]);
    for (const d of [200, 1037, 9000, 30000]) assert.ok(Math.abs(W.distanceMly(Math.min(4, W.redshiftAt(d))) - Math.min(d, W.distanceMly(4))) < 0.5);
    assert.equal(W.redshiftAt(50000), null);
});

await ok('the frame is a rotation of the sky, not a mirror', () => {
    const [a, b, c] = [[0, 0], [90, 0], [0, 90]].map(([ra, dec]) => W.place(ra, dec, 1));
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    assert.ok(Math.abs(det - 1) < 1e-12, `determinant ${det}`);
    const v = raDecToVec(201, -1.7), p = W.place(201, -1.7, 1);
    for (const [x, y] of [[p[0], v[0]], [p[1], v[2]], [p[2], -v[1]]]) assert.ok(Math.abs(x - y) < 1e-12);
});

await ok('a rich cluster stands where the galaxy map’s own catalogue puts IC 1101', () => {
    const o = JSON.parse(read('data/skyview/sky-catalog.json')).galactic.find((s) => s.id === 'ic1101'), d = o.distLy / 1e6;
    const here = count(o.ra, o.dec, d, 30), elsewhere = [];
    for (let k = 0; k < 24; k++) { const c = count(130 + 4.5 * k, o.dec, d, 30); if (Math.abs(130 + 4.5 * k - o.ra) > 5) elsewhere.push(c); }
    const mean = elsewhere.reduce((a, b) => a + b) / elsewhere.length;
    assert.ok(here > 5 * mean, `${here} against ${mean}`);
    const mirrored = count(360 - o.ra, o.dec, d, 30), wrongH = count(o.ra, o.dec, d * COSMOLOGY.h, 30);
    assert.ok(mirrored < here / 4 && wrongH < here / 4, `controls: mirrored ${mirrored}, h forgotten ${wrongH}`);
    return `${here} galaxies within 30 Mly, ${mean.toFixed(0)} on average elsewhere; mirrored sky ${mirrored}, h forgotten ${wrongH}`;
});

await ok('the finger of God is Abell 1650, found blind at its published place', () => {
    const f = index.finger, ra = raToDeg('12:58:41.48'), dec = decToDeg('-01:45:41.27'), z = 0.084565;   // Abell 1650's central galaxy
    const off = angularSeparationDeg(f.raDeg, f.decDeg, ra, dec) * 60;
    assert.ok(off < 4, `${off.toFixed(1)}′ away`);
    assert.ok(Math.abs(f.rMly / W.distanceMly(z) - 1) < 0.005);
    // re-derived here from the sheet: long along the sightline, thin across it
    const u = W.place(f.raDeg, f.decDeg, 1), along = [], across = [];
    for (let i = 0; i < sheet.n; i++) {
        if (Math.abs(sheet.r[i] - f.rMly) > 62) continue;
        const p = W.place(sheet.ra[i], sheet.dec[i], sheet.r[i]), a = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
        const c = Math.sqrt(Math.max(0, sheet.r[i] ** 2 - a * a));
        if (c < 5 && Math.abs(a - f.rMly) < 60) { along.push(a); across.push(c); }
    }
    const m = along.reduce((a, b) => a + b) / along.length, sd = Math.sqrt(along.reduce((s, a) => s + (a - m) ** 2, 0) / along.length);
    const rms = Math.sqrt(across.reduce((s, c) => s + c * c, 0) / across.length / 2);
    assert.ok(Math.abs(along.length - f.galaxies) <= 3 && sd / rms > 8, `${along.length} galaxies, ${sd / rms}`);
    return `${off.toFixed(1)}′ from it; ${along.length} galaxies, ${(sd / rms).toFixed(0)} times longer than wide`;
});

await ok('the Sloan Great Wall stands at its published redshift, and only as measured', () => {
    const real = wallContrast(shells(sheet, (i) => sheet.r[i], 160, 215)), fake = wallContrast(shells(sheet, (i) => col[4 * i + 3], 160, 215));
    const z = W.redshiftAt(real.mly);
    assert.ok(z > 0.07 && z < 0.09, `z ${z}`);
    assert.ok(real.contrast > 2.2 && fake.contrast < 1.6, `${real.contrast} vs ${fake.contrast}`);
    return `z ${z.toFixed(3)}, ${real.contrast.toFixed(1)}× its surroundings; scrambled ${fake.contrast.toFixed(1)}×`;
});

await ok('a scramble moves distances only: same set, same directions, same heights', () => {
    const a = Float32Array.from(sheet.r).sort(), swapped = new Float32Array(sheet.n), again = W.scramble(sheet);
    let moved = 0;
    for (let i = 0; i < sheet.n; i++) { swapped[i] = col[4 * i + 3]; moved += swapped[i] !== sheet.r[i]; assert.equal(again[i], swapped[i]); }
    assert.deepEqual(swapped.slice().sort(), a);
    assert.ok(moved > 0.99 * sheet.n);
    for (let i = 0; i < sheet.n; i += 997) {
        const p = W.pointAt(col, i, 0, true), q = W.place(sheet.ra[i], sheet.dec[i], sheet.r[i]), s = W.pointAt(col, i, 1, true);
        for (let k = 0; k < 3; k++) assert.ok(Math.abs(p[k] - q[k]) < 0.01);
        assert.ok(Math.abs(s[1] - q[1]) < 0.01, 'height changed');
        assert.ok(Math.abs(Math.hypot(...s) - swapped[i]) < 0.01);
        assert.ok(Math.abs(Math.atan2(-s[2], s[0]) - Math.atan2(-q[2], q[0])) < 1e-5, 'direction changed');
    }
    // among far samples a quasar only ever trades with a quasar
    const d = W.scramble(deep), rank = (s) => { const x = [], y = []; for (let i = 0; i < deep.n; i++) if (deep.sample[i] === s) { x.push(deep.r[i]); y.push(d[i]); } return [Math.max(...x.slice(0, 9e4)), Math.max(...y.slice(0, 9e4))]; };
    assert.ok(rank(1)[1] < 13000 && rank(3)[1] > 20000);
});

const P = [0, 1].map((m) => W.positions(sheet, col, m)), L = P.map((p) => W.cellList(p, 10));
await ok('neighbour counts agree with counting every galaxy', () => {
    for (let k = 0; k < 40; k++) {
        const j = 3 * (k * 10007 % sheet.n);
        let direct = 0;
        for (let i = 0; i < P[0].length; i += 3) direct += (P[0][i] - P[0][j]) ** 2 + (P[0][i + 1] - P[0][j + 1]) ** 2 + (P[0][i + 2] - P[0][j + 2]) ** 2 < 100;
        assert.equal(L[0].within(P[0][j], P[0][j + 1], P[0][j + 2], 10), direct);
    }
    assert.throws(() => L[0].within(0, 0, 0, 11), /radius/);
});

await ok('the web is real: neighbours vanish when distances are scrambled', () => {
    const N = measured.neighbours;
    assert.ok(N.real > 5 * N.scrambled, `${N.real} vs ${N.scrambled}`);
    assert.ok(N.red > 1.4 * N.blue, 'red galaxies crowd');
    assert.ok(Math.abs(N.redScrambled / N.blueScrambled - 1) < 0.06, 'control: colour alone must not make neighbours');
    return `${N.real} → ${N.scrambled}; red ${N.red}, blue ${N.blue}, scrambled ${N.redScrambled} / ${N.blueScrambled}`;
});

await ok('DESI’s own void list is empty here too, and not if anything is shifted', () => {
    const d = (f) => insideSpheres(vlist, voids, f).density;
    const here = d(), turned = d(([a, b, r]) => [a + 3, b, r]), mirrored = d(([a, b, r]) => [360 - a, b, r]), out = d(([a, b, r]) => [a, b, r + 50]);
    assert.ok(here < 0.5 * turned && here < 0.5 * out, `${here} / ${turned} / ${out}`);
    assert.ok(mirrored > 1.4 * here || Number.isNaN(mirrored) || mirrored < 0.2, `mirrored ${mirrored}`);
    assert.equal(voids.n, 3765);
    return `${here.toFixed(2)} galaxies per 10⁴ cubic Mly; 3° away ${turned.toFixed(2)}, 50 Mly farther ${out.toFixed(2)}`;
});

await ok('dark wedges are named for their cause', () => {
    const g = W.unseen(index), mw = g.filter((x) => x.milkyWay);
    assert.equal(mw.length, 2);
    // the Milky Way's mid-line crosses the celestial equator at RA 102.9° and 282.9°
    for (const [k, ra] of [[0, 102.9], [1, 282.9]]) assert.ok(ra > mw[k].fromRa && ra < mw[k].fromRa + mw[k].widthDeg);
    for (const x of g) if (!x.milkyWay) assert.match(x.label, /Not observed/);
    // Near us the sheet reaches ±20° of declination, past the ends of a wedge drawn for
    // its mid-plane; from 1.5 Gly out, where the gaps are measured, a wedge is empty.
    let far = 0, near = 0;
    for (let i = 0; i < sheet.n; i++) for (const x of mw) {
        const into = (sheet.ra[i] - x.fromRa + 360) % 360;
        if (into > 1 && into < x.widthDeg - 1) { if (sheet.r[i] > 1500) far++; else near++; }
    }
    assert.ok(far < 5e-4 * sheet.n && near < 5e-3 * sheet.n, `${far} far and ${near} near galaxies in the hidden wedges`);
    return `${far} galaxies past 1.5 Gly inside the hidden wedges, ${near} nearer`;
});

await ok('edges, rings and the card say what the cosmology says', () => {
    assert.ok(Math.abs(W.EDGES[0].mly - EVENT_HORIZON_GLY * 1000) < 1e-6);
    assert.ok(W.EDGES[1].mly > 45000 && W.EDGES[1].mly < 45600);
    const r = W.rings(6000);
    assert.ok(r.length === 6 && r[0].mly === 1000 && /1\.0 billion years ago/.test(r[0].sub));
    const i = sheet.crowd.findIndex((c) => c > 250), d = W.describe(sheet, i, index);
    assert.match(Object.fromEntries(d.rows).Surroundings, /More crowded than 9\d%/);
    assert.ok(d.photo.img.startsWith('https://www.legacysurvey.org/viewer/cutout.jpg?ra='));
    const near = W.photoOf(150, 2, 0.02), far = W.photoOf(150, 2, 0.4);
    assert.ok(near.widthLy > 390000 && near.widthLy < 410000 && far.widthLy >= 390000);
    // a distant galaxy must fill enough of the frame to be found: 100,000 ly ≥ 1/8 of it out to z 1.6
    for (const z of [0.4, 0.8, 1.1, 1.6]) assert.ok(W.photoOf(150, 2, z).widthLy < 8e5, `${z}: ${W.photoOf(150, 2, z).widthLy} ly`);
});

await ok('picking takes the nearest dot on screen and never one behind you', () => {
    const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0];     // w = −z
    const pos = Float32Array.from([0, 0, -10, 0.5, 0, -10, 0, 0, 10]);
    assert.equal(W.pick(pos, m, 200, 200, 101, 100, 8), 0);
    assert.equal(W.pick(pos, m, 200, 200, 105, 100, 8), 1);
    assert.equal(W.pick(pos, m, 200, 200, 150, 100, 8), -1);
    assert.equal(W.pick(pos, m, 200, 200, 101, 100, 8, (i) => i !== 0), 1);
});

await ok('measured.json is what the kernel measures today', async () => {
    assert.equal(JSON.stringify(await measure()), JSON.stringify(measured), 'run node scripts/build-cosmic-web-measured.mjs');
});

await ok('the page and the renderer compute no physics, and DESI is credited in full', () => {
    const stage = read('js/cosmic-web-stage.js'), page = read('js/cosmic-web-page.js'), html = read('cosmic-web.html');
    for (const [f, s] of [['stage', stage], ['page', page]]) assert.ok(!/cosmology\.js|comovingGly|lookbackGyr|67\.66|299792/.test(s), `${f} does cosmology`);
    // the shader's place is pointAt's place
    for (const line of ['float r = mix(aPlace.z, aPlace.w, uMix);', 'float y = uSheet > 0.5 ? aPlace.y : aPlace.y * r;', 'float rho = sqrt(max(r * r - y * y, 0.0));', 'vec3(rho * cos(aPlace.x), y, -rho * sin(aPlace.x))']) assert.ok(stage.includes(line), line);
    for (const s of ['This material is based upon work supported by the U.S. Department of Energy', 'I’oligam Du’ag', 'arxiv.org/abs/2503.14745', 'arxiv.org/abs/2411.00148', 'creativecommons.org/licenses/by/4.0']) assert.ok(html.includes(s), `missing: ${s}`);
    const asked = [...html.matchAll(/data-n="(\w+)"/g)].map((m) => m[1]);
    for (const k of new Set(asked)) assert.ok(new RegExp(`\\b${k}\\b`).test(page), `nothing fills ${k}`);
});

console.log(`\n${n} checks passed`);

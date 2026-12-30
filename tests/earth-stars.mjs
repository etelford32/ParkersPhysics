// tests/earth-stars.mjs — EarthView's stars are the real ones (js/earth-star-field.js):
// right place, right order of brightness, right colour. Places are checked against
// SkyView's own unit vectors turned into this page's axes, and against the Sun's.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starDirection, starField, starTemperature, starColour, starLook, STAR } from '../js/earth-star-field.js';
import { raDecToVec } from '../js/skyview/sky-engine.js';

const cat = JSON.parse(fs.readFileSync(new URL('../data/skyview/sky-catalog.json', import.meta.url))).stars;
const f = starField(cat), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (i) => [...f.position.slice(i * 3, i * 3 + 3)], hip = (h) => cat.hip.indexOf(h);
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

ok(f.n === cat.hip.length && f.n > 5000, `${f.n} stars`);
let worst = 0, mirrored = 0;
for (let i = 0; i < f.n; i += 7) {
    const [x, y, z] = raDecToVec(cat.ra[i], cat.dec[i]), world = [x, z, -y];      // SkyView: z north, y RA 6 h
    worst = Math.max(worst, Math.hypot(...world.map((v, k) => v - at(i)[k])));
    mirrored = Math.max(mirrored, Math.hypot(...[x, z, y].map((v, k) => v - at(i)[k])));
}
ok(worst < 1e-6, `the same directions as SkyView's (${worst})`);
ok(mirrored > 1.5, 'control: with right ascension mirrored they are not');
// The Sun's own axes on this page: at the June solstice it stands at RA 6 h, declination +23.4°.
const june = starDirection(90, 23.44);
ok(Math.abs(june[0]) < 1e-12 && june[1] > 0.39 && june[2] < -0.9, 'RA 6 h is −Z, north is +Y, as sunDirectionEquatorial has it');
// Angles between stars anyone can check: Orion's belt end to end 2.7°, Dubhe–Merak 5.4°.
const deg = (a, b) => Math.acos(dot(at(hip(a)), at(hip(b)))) * 180 / Math.PI;
ok(Math.abs(deg(25930, 26727) - 2.74) < 0.1, `Mintaka to Alnitak ${deg(25930, 26727).toFixed(2)}°`);
ok(Math.abs(deg(54061, 53910) - 5.37) < 0.1, `Dubhe to Merak ${deg(54061, 53910).toFixed(2)}°`);

const lum = (i) => Math.max(...f.colour.slice(i * 3, i * 3 + 3));
const sirius = hip(32349);
ok(lum(sirius) === Math.max(...f.colour) && f.size[sirius] === Math.max(...f.size), 'Sirius is the brightest and largest');
let prev = Infinity;
for (let m = -1.5; m <= 6; m += 0.25) { const l = starLook(m); ok(l.light <= prev && l.light >= STAR.floor, `mag ${m}`); prev = l.light; }
const [r, , b] = f.colour.slice(hip(27989) * 3, hip(27989) * 3 + 3), rigel = f.colour.slice(hip(24436) * 3, hip(24436) * 3 + 3);
ok(r > 1.5 * b, 'Betelgeuse is orange'); ok(rigel[2] > rigel[0], 'Rigel is blue-white');
ok(Math.abs(starTemperature(0.65) - 5772) < 150, `a B−V of 0.65 is the Sun's temperature (${starTemperature(0.65).toFixed(0)} K)`);
ok(starColour(5772).every((c) => Math.abs(c - 1) < 1e-9), 'and white');
for (const p of ['earth-star-field', 'earth-stars']) ok(!/Math\.random/.test(fs.readFileSync(new URL(`../js/${p}.js`, import.meta.url), 'utf8')), 'no star is invented');
console.log(`earth-stars: ${n} checks passed`);

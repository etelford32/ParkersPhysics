/**
 * One light for every view of the first minutes (js/chicxulub/light.js): what the fire, the Sun, the glowing sky and the melt put on
 * the ground, checked against closed forms, an integration and the ground view's own numbers; what a camera makes of it; and that the
 * light on a place does not depend on where the reader stands, with the rule it replaced as the control.
 * `node tests/chicxulub-light.mjs`
 */
import fs from 'node:fs';
import * as LT from '../js/chicxulub/light.js';
import * as W from '../js/chicxulub/witness.js';
import * as GL from '../js/chicxulub/glow.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as SA from '../js/chicxulub/sea-air.js';
import * as AT from '../js/chicxulub/atmosphere.js';
import * as IM from '../js/chicxulub/impact-model.js';
import * as RC from '../js/chicxulub/reconstruct.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) failed++; console.log(`${c ? '  ✓' : '  ✗ FAIL'} ${m}`); };
const section = (t) => console.log(`\n${t}`);
const near = (a, b, r) => Math.abs(a - b) <= r * Math.max(Math.abs(a), Math.abs(b), 1e-300);
const src = (p) => fs.readFileSync(new URL(`../js/chicxulub/${p}`, import.meta.url), 'utf8');
// (the impact the page opens on)
const b = RC.reconstructImpactor({ scenario: 'asteroid' }), fwd = IM.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med }), tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), dust = AT.dustModel();
const R = IM.R_EARTH / 1000, rad = Math.PI / 180, lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

section('1. a ball of light on a leaning surface');
{
    // ∫ over the part of the ball above the surface of cosθ dω / π, on a fine grid about the ball's direction
    const brute = (cosT, s) => {
        const N = 700, half = Math.asin(s), st = Math.sqrt(1 - cosT * cosT); let e = 0;
        for (let i = 0; i < N; i++) { const a = (i + 0.5) / N * half, da = half / N; for (let j = 0; j < 180; j++) { const b = (j + 0.5) * 2 * Math.PI / 180, c = Math.cos(a) * cosT + Math.sin(a) * Math.cos(b) * st; if (c > 0) e += c * Math.sin(a) * da * 2 * Math.PI / 180; } }
        return e / Math.PI;
    };
    let worst = 0, at = null;
    for (const s of [0.05, 0.2, 0.4, 0.6, 0.8, 0.95, 0.9999]) for (let c = -1; c <= 1.0001; c += 0.1) { const d = Math.abs(LT.ballShare(c, s) - brute(Math.min(1, c), s)); if (d > worst) { worst = d; at = [c.toFixed(1), s]; } }
    ok(worst < 0.002, `the closed form agrees with an integration to ${worst.toFixed(4)} of the ball's brightness at every lean and size (worst at cos ${at[0]}, size ${at[1]})`);
    let edge = 0; for (let c = -1; c <= 1; c += 0.1) edge = Math.max(edge, Math.abs(LT.ballShare(c, 0.9999) - brute(Math.min(1, c), 0.9999)));
    ok(edge < 0.012, `touching the surface it is exact: half a sky of light, (1 + cos)/2 (${edge.toFixed(4)})`); { let s2 = 0; for (const s of [0.4, 0.6, 0.8, 0.95]) for (let c = -1; c <= 1.0001; c += 0.1) s2 = Math.max(s2, Math.abs(s * s * Math.max(0, c + s) / (1 + s) - brute(Math.min(1, c), s))); ok(s2 > 0.1, `control: the usual wrapped-light shortcut is up to ${s2.toFixed(2)} off`); }
    ok(near(LT.ballShare(0.5, 0.001) / LT.ballShare(0.5, 0.002), 0.25, 0.01) && near(LT.ballShare(1, 0.01), 1e-4, 1e-3), 'far away it is the inverse square law');
    ok(Math.abs(Math.max(0, 0.3) * 0.95 ** 2 - brute(0.3, 0.95)) > 0.12, `control: treated as a point, a ball that fills the sky is ${Math.abs(0.3 * 0.95 ** 2 - brute(0.3, 0.95)).toFixed(2)} off on a surface that leans away`);
}

section('2. the fire');
{
    for (const t of [20, 90, 170, 300]) { const f = LT.fireAt(tl, t), w = W.fireballSeen(tl, W.PLACES.find((p) => p.key === 'gulf') ?? W.PLACES[0], t); if (w.unit > 0) ok(near(f.unit, w.unit, 1e-9) && f.temperatureK === w.temperatureK, `T+${t} s: the same brightness the view from the ground has (${f.unit.toPrecision(3)} × a white sheet under the overhead Sun, ${Math.round(f.temperatureK)} K)`); }
    ok(near(LT.hotUnit(3000), IM.SIGMA_SB * 3000 ** 4 * W.lumensPerWatt(3000) / W.LUX_PER_UNIT, 1e-12) && near(lum(LT.hotColour(1600)), 1, 1e-9), 'brightness is Stefan–Boltzmann times the eye\'s share; colours carry none of it (luminance 1)');
    ok(LT.hotUnit(3000) / LT.hotUnit(1500) > 100 * 16, `halving 3,000 K takes ${Math.round(LT.hotUnit(3000) / LT.hotUnit(1500)).toLocaleString('en-US')} times the light away; the old fourth power said 16 (the control)`);
    const lut = LT.hotLut(256), [a, b] = GL.LUT_RANGE_K, i = 100, T = a + (b - a) * i / 255; ok(near(10 ** lut[4 * i + 3], LT.hotUnit(T), 1e-4) && near(lut[4 * i], LT.hotColour(T)[0], 1e-6), 'the shaders\' ramp holds the same numbers, brightness as a power of ten');
    // line of sight: in front of the horizon, behind it, and half set
    const c = [0, R + 40, 0], from = (km, h) => { const q = km / R; return [0, (R + h) * Math.cos(q), (R + h) * Math.sin(q)]; };
    ok(LT.ballClear(from(760, 560), c, 50) === 1 && LT.ballClear(from(200, 0), c, 50) === 1 && LT.ballClear(from(3000, 0), c, 50) === 0, 'seen from high up a fire in front of the horizon is in full view; from the ground 3,000 km away it has set');
    const edge = [700, 800, 900, 1000, 1100, 1200, 1300].map((km) => LT.ballClear(from(km, 0), c, 50)); ok(edge.every((x, k) => k === 0 || x <= edge[k - 1]) && edge[0] > 0.9 && edge.at(-1) < 0.1 && edge.some((x) => x > 0.1 && x < 0.9), `it sets by degrees between: ${edge.map((x) => x.toFixed(2)).join(' ')} from 700 to 1,300 km`);
}

section('3. the light on the ground has no camera in it');
{
    const g = LT.groundLight(tl, 300, { dust });
    ok(!/camera|cam\b/i.test(LT.groundLight.toString()), 'groundLight reads no camera');
    let e = 0, eg = 0, top = 0; const fr = SM.frontsAt(300).debris.km;
    for (let i = 0; i < g.n; i += 5) e = Math.max(e, Math.abs(g.sun[i] - SM.skyAt(300).light * SA.underVeil(dust, 300, fr, LT.nodeKm(i)).light));
    ok(e < 1e-6, 'the Sun left at each place is the dust overhead there (sea-air.js) and the planet\'s own darkening');
    for (const t of [300, 900, 2400]) { const q = LT.groundLight(tl, t, { dust }); for (const r of [150, 400, 1000, 2500, 5000, 9000]) { const w = W.glowLux({ rKm: r, arcDeg: r / R / rad }, t) / W.LUX_PER_UNIT, m = LT.lightAtKm(q, r).glow; top = Math.max(top, w); eg = Math.max(eg, Math.abs(m - w)); } }
    ok(eg < 0.05 * top, `the glowing sky lights the ground as the view from the ground has it, within ${(100 * eg / top).toFixed(1)} % of its brightest, at 18 places and times`);
    ok(LT.GLOW_UNIT.up + LT.GLOW_UNIT.down < LT.GLOW_UNIT.whole && LT.SHELL_SHARE[0] === LT.LIGHT.upShare, 'what leaves for space and what reaches the ground are less than the whole');
    // the control: the rule until 2026-12 took the dust's shadow at the camera, so one piece of ground had several lights at once
    const t = 200, front = SM.frontsAt(t).debris.km, old = [105, 151, 430, 773].map((km) => SA.underVeil(dust, t, front, km).light), now = LT.lightAtKm(LT.groundLight(tl, t, { dust }), 60).sun;
    ok(Math.max(...old) > 0.99 && Math.min(...old) < 1e-6 && now < 1e-6, `T+200 s, ground 60 km from the centre: ${now < 1e-6 ? 'no Sun' : now.toFixed(3)}, seen from anywhere; the old rule gave ${old.map((x) => (x < 1e-6 ? '0' : x.toFixed(2))).join(', ')} of it to cameras at 105, 151, 430 and 773 km`);
    let up = 0; for (let i = 0; i < 256; i++) up = Math.max(up, Math.abs(LT.nodeOf(LT.nodeKm(i)) - i)); ok(up < 1e-6 && LT.nodeKm(20) < 150, `the table's rows bunch near the crater: ${Array.from({ length: 256 }, (_, i) => LT.nodeKm(i)).filter((k) => k < 500).length} of 256 within 500 km`);
}

section('4. what the camera makes of it (display)');
{
    const Ls = Array.from({ length: 200 }, (_, i) => 10 ** (-5 + 11 * i / 199)); let mono = true, prev = null;
    for (const L of Ls) { const e = LT.exposure(L); if (prev != null && e > prev + 1e-12) mono = false; prev = e; }
    ok(mono && LT.exposure(1) === 1 && LT.exposure(0.01) === 1 && near(LT.exposure(1.0001), 1, 1e-3), 'it only closes, without a step, and in daylight it is 1');
    ok(near(LT.exposure(1e5) * 1e5, LT.LIGHT.flame, 0.01) && Ls.filter((L) => L < 1 && L > LT.FLOOR).every((L) => near(LT.opened(L) * L, SM.shadeDim(L), 1e-9)), `what a hundred thousand days of light falls on is drawn at ${LT.LIGHT.flame} of daylight; in the dark each place is drawn as before (shadeDim)`);
    ok(Ls.every((L) => LT.heldBack(L, 1) * L <= LT.LIGHT.burn) && [0, 0.3, 1].every((L) => LT.heldBack(L, 1) === 1) && near(LT.heldBack(1.001, 1) * 1.001, 1.001, 1e-6) && Ls.every((L, i) => i === 0 || LT.heldBack(L, 1) * L >= LT.heldBack(Ls[i - 1], 1) * Ls[i - 1]), `no place is drawn brighter than ${LT.LIGHT.burn} days of light, a brighter place is never drawn darker, and up to a day of light nothing is held back`);
    ok(1 / (1 + 1 / LT.LIGHT.burn) < 0.9, `control: the plain curve it replaced took ${Math.round(100 * (1 - 1 / (1 + 1 / LT.LIGHT.burn)))} % off ordinary daylight`);
    const wb = LT.whiteBalance(LT.hotColour(1800)), c = LT.hotColour(1800).map((x, i) => x * wb[i]), sat = (q) => (Math.max(...q) - Math.min(...q)) / Math.max(...q);
    ok(near(lum(c), 1, 1e-9) && c[0] / c[1] < LT.hotColour(1800)[0] / LT.hotColour(1800)[1] && c[0] > c[1] && c[1] > c[2] && LT.whiteBalance([1, 1, 1]).every((x) => near(x, 1, 1e-12)), `the white balance keeps a grey thing's brightness and part of the fire's orange (red over green ${(LT.hotColour(1800)[0] / LT.hotColour(1800)[1]).toFixed(1)} → ${(c[0] / c[1]).toFixed(1)}), and does nothing in daylight`);
    ok(sat(LT.softened(LT.hotColour(1600))) < sat(LT.hotColour(1600)), 'the glow is softened on the ground it lights');
    const f = [0.01, 0.1, 0.3, 1, 3].map((t) => LT.flashExposure(1e-3, t)); ok(f.every((x, i) => i === 0 || x < f[i - 1]) && f[0] > 0.8 && near(f[4], 1e-3, 0.03) && LT.flashExposure(1e-3, 0.01, true) === 1e-3, `the camera needs a moment to close (${f.map((x) => x.toPrecision(2)).join(' → ')} at 0.01, 0.1, 0.3, 1, 3 s); with reduced motion it is closed at once`);
    // turning the camera changes nothing: position only
    ok(LT.cameraLight.length <= 3 && LT.cameraLight(tl, -1, [0, 50, 100]).L === 1 && LT.cameraLight(tl, 5000, [0, 50, 100]).L < 1.001, 'it follows the light where the camera stands, not where it looks, and is a day\'s before the impact and long after');
    const at = (d) => LT.cameraLight(tl, 20, [0, d * 0.6, d * 0.8]).fire; ok(near(at(4000) / at(8000), 4, 0.06), 'from far off, twice the distance is a quarter of the fire');
}

section('5. what the page says');
{
    const m = [100, 300, 600].map((r) => LT.outshinesUntil(tl, r)); ok(m[0] > m[1] && m[1] > m[2] && m[2] > 10, `on level ground the fire outshines the Sun for ${m.map((x) => (x / 60).toFixed(1)).join(', ')} minutes at 100, 300 and 600 km`);
    ok(LT.outshinesUntil(tl, 6000) === null, 'and never where it has set');
    const p = LT.cameraLight(tl, 10, [-5000, 15000, 15000]).L; ok(p > 2, `at T+10 s it is ${p.toFixed(1)} times daylight even from ${Math.round(Math.hypot(5000, 15000 + R, 15000) / 1000)},000 km out`);
    ok(LT.LIGHT.verified === false && Object.isFrozen(LT.LIGHT), 'every choice here is flagged');
}

section('6. the shaders run the same arithmetic');
{
    const g = LT.LIGHT_GLSL, consts = [...g.matchAll(/const float (\w+) = ([-\d.e+]+);/g)].map(([, n, v]) => `const ${n} = ${v};`).join('');
    const body = g.replace(/const float [^;]+;/g, '').replace(/float ltClear[\s\S]*?\n}\n/, '').replace(/float (lt\w+)\(([^)]*)\)/g, (_, n, a) => `function ${n}(${a.replace(/float /g, '')})`).replace(/float /g, 'let ');
    const J = new Function(`const {sqrt, max, acos, atan} = Math, clamp = (x, a, b) => Math.max(a, Math.min(b, x));${consts}${body}; return { ltBall, ltApparent, ltOpened, ltHeld, ltRow };`)();
    let w = 0; for (const s of [0.01, 0.3, 0.9, 1.7]) for (let c = -1; c <= 1; c += 0.2) w = Math.max(w, Math.abs(J.ltBall(c, s) - LT.ballShare(c, s)));
    for (const L of [1e-7, 1e-4, 0.02, 0.7, 1, 1.5, 80, 1e5]) w = Math.max(w, Math.abs(J.ltApparent(L) - LT.apparent(L)), Math.abs(J.ltOpened(L) / LT.opened(L) - 1), Math.abs(J.ltHeld(L, 0.02) - LT.heldBack(L, 0.02)));
    for (const km of [10, 300, 9000]) w = Math.max(w, Math.abs(J.ltRow(Math.cos(km / R)) * 256 - 0.5 - LT.nodeOf(km)) / 256);
    ok(w < 1e-6, `run back as JavaScript, they agree (${w.toExponential(1)})`);
    ok(/u <= 0\.0 \? 1\.0 : smoothstep\(-b \* u, 0\.0, length\(p \+ u \* d\) - 6371/.test(g) && /clamp\(-dot\(p, d\) \/ max\(dot\(d, d\), 1e-6\), 0\.0, 1\.0\)/.test(g), 'and the line of sight is written the same way');
    const air = src('stage-air.js'), st = src('stage.js');
    ok(/\$\{LIGHT_GLSL\}/.test(air) && !/float lt(Ball|Opened|Held|Clear|Row)\(/.test(air) && !/reReent|uReTex|uReLight/.test(air), 'stage-air.js interpolates them and has no light law of its own');
    ok(/LT\.groundLight\(tl, t, \{ dust: DM/.test(st) && /LT\.cameraLight\(tl, S\.t, camP\)/.test(st) && !/irisGain/.test(st), 'the stage lights the ground from the table and sets the exposure from the camera\'s place');
}

const mm = (x) => (x / 60).toFixed(1);
console.log(`MEASURE fire_outshines_sun_min_300km ${mm(LT.outshinesUntil(tl, 300))}`);
console.log(`\n${failed ? `${failed} of ${checks} FAILED` : `all ${checks} checks passed`}`);
process.exit(failed ? 1 : 0);

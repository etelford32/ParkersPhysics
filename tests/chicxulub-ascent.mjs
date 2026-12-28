/**
 * tests/chicxulub-ascent.mjs — "Rise to orbit" (js/chicxulub/ascent.js): one climb from 1.7 m to the whole planet at one moment.
 * Plain node, a few seconds. Each claim that could be wrong while looking right carries a negative control.
 */
import fs from 'node:fs';
import * as A from '../js/chicxulub/ascent.js';
import * as W from '../js/chicxulub/witness.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as Q from '../js/chicxulub/seismic.js';
import * as AT from '../js/chicxulub/atmosphere.js';
import * as LT from '../js/chicxulub/light.js';
import { PALEO_SITES } from '../js/chicxulub/paleo-sites.js';
import { gainsFor } from '../js/chicxulub/stage-sound.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, rel = (a, b) => Math.abs(a / b - 1), section = (s) => console.log(`\n${s}`);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const RAD = Math.PI / 180, RE = M.R_EARTH / 1000, dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0), len = (a) => Math.hypot(...a), ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / len(a) / len(b)))) / RAD;
let seed = 66; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const top = A.topKm(), AT_ = { tanis: { dDeg: 27.07, bDeg: 349.2 }, gulf: { dDeg: 9.06, bDeg: 294.8 }, deccan: { dDeg: 132.5, bDeg: 99.6 } }, look = { yaw: 12, pitch: 9 };
const cloud = W.debrisCloud(), noon = 12;

section('1. the height');
{
    ok(A.heightM(0, top) === 1.7 && rel(A.heightM(1, top), top * 1000) < 1e-12 && near(A.uOf(A.heightM(0.37, top), top), 0.37, 1e-12), 'u runs from the eye to the top and back again');
    const f = A.flight(0, 1), dt = 1 / 60; let worst = 0, back = 0, prev = f.at(0), first = 0;
    for (let s = dt; s <= f.durS; s += dt) { const u = f.at(s), k = A.heightM(u, top) / A.heightM(prev, top); worst = Math.max(worst, k); if (u < prev) back++; prev = u; }
    ok(worst < 1.016 && back === 0 && near(f.at(f.durS), 1, 1e-12) && f.at(0) === 0, `no frame of the climb changes the height by more than ${((worst - 1) * 100).toFixed(1)} %`);
    first = 1.7 + top * 1000 * A.ease(dt / f.durS); ok(first / 1.7 > 5, `negative control: evenly in height instead of its logarithm, the first frame alone would multiply it by ${Math.round(first / 1.7)}`);
    let n = 0; const N = 4000; for (let i = 0; i < N; i++) n += (A.ease((i + 1) / N) - A.ease(i / N)) * N > 0 ? 1 : 0; ok(n === N && near(A.ease(1), 1, 1e-12), 'the easing only ever goes forward');
    ok(A.flight(1, 0).durS < f.durS && A.flight(0.5, 0.5).durS === A.CLIMB.minS, 'down is quicker than up; a short hop is short');
}

section('2. the pose');
for (const [key, at] of Object.entries(AT_)) for (const aspect of [16 / 9, 0.66]) {
    const T = A.topKm({ aspect }), P = (hM) => A.climbPose(hM, { at, top: T, aspect, look }), p0 = P(1.7), B = A.basisAt(at.dDeg, at.bDeg), name = `${key}, aspect ${aspect.toFixed(2)}`;
    const own = A.toStage(B, [Math.cos(9 * RAD) * Math.cos(12 * RAD), Math.cos(9 * RAD) * Math.sin(12 * RAD), Math.sin(9 * RAD)]);
    ok(ang(p0.fwd, own) < 1e-5 && near(len(p0.pos), RE + 0.0017, 1e-9) && ang(p0.pos, B.up) < 1e-5 && near(p0.fovDeg, 62, 1e-9), `${name}: it starts as the reader's own eyes, where they stood and looked`);
    const normal = B.right; let off = 0, roll = 0, turn = 0, hz = 0, low = Infinity, last = null;
    const f = A.flight(0, 1); for (let s = 0; s <= f.durS; s += 1 / 60) {
        const h = A.heightM(f.at(s), T), q = P(h); if (h > 200) { off = Math.max(off, Math.abs(dot(q.pos, normal)) / len(q.pos)); roll = Math.max(roll, Math.abs(dot(q.up, normal)), Math.abs(dot(q.fwd, normal))); }
        low = Math.min(low, len(q.pos) - RE); if (last) turn = Math.max(turn, ang(q.fwd, last)); last = q.fwd;
        // where the horizon stands above the middle of the picture, as a share of the half height
        if (h > 200) hz = Math.max(hz, (-q.dipDeg - q.tilt.pitch) / (q.fovDeg / 2));
    }
    ok(off < 1e-9 && roll < 1e-9, `${name}: past the first metres it moves in one plane and never rolls`);
    ok(turn < 0.6, `${name}: the view never turns faster than ${(turn * 60).toFixed(0)}° a second`);
    ok(low > 0.0016, `${name}: never below the eye it started from`);
    ok(hz < 0.95, `${name}: the horizon, and then the planet's upper edge, stays in the picture all the way (at most ${(hz * 100).toFixed(0)} % of the way to its top)`);
    // at the top: the whole disc fits, the crater is up, and both places face the camera
    const e = P(T * 1000), half = e.fovDeg / 2, narrow = Math.atan(Math.tan(half * RAD) * Math.min(1, aspect)) / RAD, disc = Math.asin(RE / len(e.pos)) / RAD, c = e.pos.map((x) => -x), mid = ang(e.fwd, c);
    ok(disc + mid < half && disc < narrow && disc / narrow > 0.7, `${name}: at the top the planet fits (its radius ${disc.toFixed(1)}° in ${narrow.toFixed(1)}°)`);
    const seen = (d) => dot(A.basisAt(d, at.bDeg).up, e.pos) > RE; ok(seen(0) && seen(at.dDeg) && dot(e.up, [0, 1, 0]) > 0, `${name}: the place and the crater are both on the side one sees, the crater uppermost`);
}
{
    // a level gaze is the control for the horizon rule
    const h = 3e6, q = A.climbPose(h, { at: AT_.tanis, top, look }); ok(q.dipDeg - 9 > q.fovDeg / 2, `negative control: still looking 9° up from ${h / 1e6 * 1000} km, the planet would be ${(q.dipDeg + 9 - q.fovDeg / 2).toFixed(0)}° out of the picture`);
}

section('3. looking out');
{
    let m = 0; const n = 20000; for (let i = 0; i < n; i++) m += Math.exp(-(i + 0.5) / n * 11000 / AT.AIR.scaleHeightM) / n * 11000 / AT.AIR.scaleHeightM; ok(near(A.airBelow(11), m, 1e-6) && A.airBelow(0) === 0, `${(100 * A.airBelow(11)).toFixed(0)} % of the air is below 11 km (summed up)`);
    for (const h of [0.0017, 11, 400, 17000]) { const d = A.dipDeg(h) * RAD, cam = [0, RE + h], hor = [RE * Math.sin(d), RE * Math.cos(d)], s = [hor[0] - cam[0], hor[1] - cam[1]]; ok(Math.abs(dot(s, hor)) < 1e-3 * RE, `from ${h} km the sight-line to the horizon touches the sphere`); }
    let c = 0; const N = 40000, h = 5000, X = RE / (RE + h); for (let i = 0; i < N; i++) if (2 * rnd() - 1 > X) c++; ok(near(c / N, A.planetInSight(h), 0.006), `from ${h} km ${(100 * A.planetInSight(h)).toFixed(0)} % of the planet is in sight (counted: ${(100 * c / N).toFixed(0)} %)`);
    // the crater comes over the horizon when a straight line to it clears the sphere
    for (const [key, at] of Object.entries(AT_)) {
        const hM = A.craterInSightM(at, top), clear = (x) => { const q = A.climbPose(x, { at, top, look }), a = q.pos, b = [0, RE, 0], d = b.map((v, k) => v - a[k]), u = Math.max(0, Math.min(1, -dot(a, d) / dot(d, d))); return len(a.map((v, k) => v + u * d[k])) >= RE - 1e-6; };
        ok(clear(hM * 1.01) && !clear(hM * 0.98), `${key}: the crater comes into a straight line of sight at ${W.round2(hM / 1000)} km`);
    }
    ok(rel(A.craterInSightM(AT_.gulf, top) / 1000, W.hiddenBelowKm(AT_.gulf.dDeg * RAD * RE)) < 0.01, 'straight up from the Gulf shore that is witness.js\'s own closed form');
}

section('4. the reader\'s hand');
{
    const q = A.qMul(A.qAbout([1, 2, -1], 0.7), A.qAbout([0, 1, 0.3], -1.1)), v = [3, -4, 5]; ok(near(len(A.qTurn(q, v)), len(v), 1e-9) && ang(A.qTurn(A.qPart(q, 1), v), A.qTurn(q, v)) < 1e-5 && ang(A.qTurn(A.qPart(q, 0), v), v) < 1e-6 && ang(A.qTurn(A.qPart(q, 0.5), A.qTurn(A.qPart(q, 0.5), v)), A.qTurn(q, v)) < 1e-5, 'turns keep lengths, and half a turn twice is the turn');
    const at = AT_.tanis, spot = (pose) => { const s = -dot(pose.pos, pose.fwd) - Math.sqrt(dot(pose.pos, pose.fwd) ** 2 - dot(pose.pos, pose.pos) + RE * RE); return pose.pos.map((x, k) => x + s * pose.fwd[k]); };
    for (const hM of [2e6, top * 1000]) {
        const a = A.climbPose(hM, { at, top, look }), g = spot(a), t = A.dragPlanet(A.NO_TURN, a, 4, 0), b = A.climbPose(hM, { at, top, look, turn: t }), d = g.map((x, k) => x - b.pos[k]), x = Math.atan2(dot(d, b.right), dot(d, b.fwd)) / RAD, y = Math.atan2(dot(d, b.up), dot(d, b.fwd)) / RAD;
        ok(near(x, 4, 0.5) && Math.abs(y) < 0.4, `from ${W.round2(hM / 1000)} km the ground follows the finger: dragged 4° right it is ${x.toFixed(2)}° right`);
        const raw = A.climbPose(hM, { at, top, look, turn: A.qAbout(a.up, -4 * RAD) }), e = g.map((v2, k) => v2 - raw.pos[k]); ok(!near(Math.atan2(dot(e, raw.right), dot(e, raw.fwd)) / RAD, 4, 0.5), 'negative control: turning the planet by the same angle as the finger does not');
    }
    const lowT = A.climbPose(50, { at, top, look, turn: A.qAbout([0, 1, 0], 1) }), low0 = A.climbPose(50, { at, top, look }); ok(ang(lowT.pos, low0.pos) < 1e-6, 'near the ground a turned planet is not turned: one always comes back to the place');
}

section('5. one Sun');
{
    const CR = PALEO_SITES.chicxulub.at66, crater = { key: 'crater', latDeg: CR.latDeg, lonDeg: CR.lonDeg, toCraterDeg: 0 };
    for (const p of W.PLACES.slice(0, 2)) for (const h of W.HOURS) {
        const own = { dDeg: p.arcDeg, bDeg: p.bearingDeg }, s = A.sunInStage(p, h.hour, 0, own), L = W.sunAt(p, h.hour), d = W.dirOf(p, L.azDeg, L.altDeg);
        ok(ang(A.fromStage(A.basisAt(own.dDeg, own.bDeg), s), d) < 1e-5, `${p.key}, ${h.key}: the stage's Sun is where the place has it`);
        const c = W.sunAt(crater, h.hour), a = c.azDeg * RAD, e = c.altDeg * RAD, at0 = [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
        ok(ang(s, at0) < 0.3, `… and it is the same Sun the crater has (${ang(s, at0).toFixed(2)}° apart, worked out from the other's latitude and longitude)`);
    }
    const p = W.placeOf('tanis'), bad = A.sunInStage(p, 9, 0, { dDeg: p.arcDeg, bDeg: -p.bearingDeg }), good = A.sunInStage(p, 9, 0, { dDeg: p.arcDeg, bDeg: p.bearingDeg }); ok(ang(bad, good) > 5, 'negative control: a mirrored bearing puts it somewhere else');
}

section('6. the light of the hour');
{
    const mu0 = LT.STAGE_SUN[1] / len(LT.STAGE_SUN), one = A.hourLight(mu0); ok(near(one.days, 1, 0.01) && one.sun.every((x) => near(x, 1, 0.02)) && one.sky.every((x) => near(x, 1, 0.02)), 'under the stage\'s own Sun it is 1');
    const noonL = A.hourLight(1), dusk = A.hourLight(0.05), night = A.hourLight(-0.3); ok(noonL.days > 3 && noonL.days < 5 && dusk.sun[0] / dusk.sun[2] > 2 && night.days < 1e-3 && night.sun.every((x) => x === 0), `an overhead Sun gives ${noonL.days.toFixed(1)} times as much, a setting one is red, at night there is none`);
    let mono = true; for (let m = -0.3; m < 0.99; m += 0.01) if (A.hourLight(m + 0.01).days < A.hourLight(m).days - 1e-9) mono = false; ok(mono, 'higher is never darker');
    const t = A.hourTable(96), at = (mu, row, k) => { const x = Math.max(0, Math.min(95, (mu + 0.32) / 1.32 * 96 - 0.5)), i = Math.min(94, Math.floor(x)), f = x - i, q = (j) => t.data[4 * (row * 96 + j) + k]; return q(i) + f * (q(i + 1) - q(i)); };
    let w = 0; for (const mu of [0.1, 0.3, 0.55, 0.9]) w = Math.max(w, rel(at(mu, 0, 3), A.hourLight(mu).days), rel(at(mu, 0, 0), A.hourLight(mu).sun[0])); ok(w < 0.03 && A.MU0 === 0.32, `the table the shader reads gives it back to ${(w * 100).toFixed(1)} %`);
    const src = read('js/chicxulub/stage-air.js'); ok(src.includes('(dot(n, uHourSun) + 0.32) / 1.32'), 'and the shader addresses it so');
    for (const d of [1.5, 3.9]) ok(rel(A.dayExposure(d, 0), W.eyeGain(d * 3e4) / W.eyeGain(3e4)) < 1e-12, 'by day the camera closes as the eye on the ground does');
    ok(A.dayExposure(0.3, 0) === 1 && A.dayExposure(3.9, 17000) > A.dayExposure(3.9, 0) && A.nightOpen(0.1) === 1 && A.nightOpen(2000) === 0 && A.meetShare(0.5) === 1 && A.meetShare(100) === 0 && A.shares(50).ground === 1 && !A.shares(50).planet && A.shares(800).ground === 0, 'the hand-over\'s shares begin and end where they should');
}

section('7. the rock in flight, from anywhere');
{
    const p = W.placeOf('tanis'), at = { dDeg: p.arcDeg, bDeg: p.bearingDeg }, g = cloud.grid;
    cloud.at(600); const F = A.rockField(cloud);
    // read as the shader does: a bilinear texture, distance along x, asinh(height) along y
    const tex = (th, h) => { const x = th / Math.PI * g.NT - 0.5, y = Math.asinh(h / g.H0) / g.AH * g.NH - 0.5, i = Math.max(0, Math.min(g.NT - 2, Math.floor(x))), j = Math.max(0, Math.min(g.NH - 2, Math.floor(y))), f = x - i, q = y - j, v = (a, b) => F[b * g.NT + a]; return (1 - f) * ((1 - q) * v(i, j) + q * v(i, j + 1)) + f * ((1 - q) * v(i + 1, j) + q * v(i + 1, j + 1)); };
    let w = 0, s = 0; for (let k = 0; k < 300; k++) { const th = 0.1 + 1.1 * rnd(), h = 200 + 4200 * rnd(), r = RE + h, a = tex(th, h), b = cloud.density(r * Math.sin(th), 0, r * Math.cos(th)) * cloud.kap; w = Math.max(w, Math.abs(a - b)); s = Math.max(s, b); }
    ok(w < 1e-5 * s, 'the texture gives back witness.js\'s own cloud at any point'); ok(Math.abs(tex(0.35, 1500) - tex(1.2, 300)) > 1e-3 * s, '(and it is not flat)');
    // the shadow it throws, against the direct sum at the place, and the moment the Sun goes
    const map = (t) => { cloud.at(t); return A.rockShadow(cloud, A.sunInStage(p, noon, t, at)); }, up = A.basisAt(at.dDeg, at.bDeg).up, direct = (t) => { const S = W.sunAt(p, noon, t); return W.sunThrough(cloud.at(t), p, W.dirOf(p, S.azDeg, S.altDeg)); };
    for (const t of [120, 600, 3000]) ok(near(A.shadowAt(map(t), up), direct(t), 0.06), `at ${t} s Tanis has ${(100 * direct(t)).toFixed(0)} % of the Sun, and the map says so`);
    const goes = (f) => { for (let t = 200; t < 700; t += 5) if (f(t) < 0.1) return t; return null; }, a = goes((t) => A.shadowAt(map(t), up)), b = goes(direct); ok(near(a, b, 25), `the shadow reaches Tanis ${a} s after impact on the map, ${b} s by the direct sum`);
    const flip = (t) => { cloud.at(t); const v = A.sunInStage(p, 9, t, at); return A.rockShadow(cloud, [-v[0], v[1], -v[2]]); }, right = (t) => { cloud.at(t); return A.rockShadow(cloud, A.sunInStage(p, 9, t, at)); }; { const m1 = right(300), m2 = flip(300); let d = 0; for (let k = 0; k < m1.length; k++) d = Math.max(d, Math.abs(m1[k] - m2[k])); ok(d > 0.5, 'negative control: with the Sun on the other side the shadow falls elsewhere'); }
    // the Sun inside the cloud
    cloud.at(600); const sun = A.sunInStage(p, noon, 600, at), T = 6000, G = { nD: 48, nB: 36, nH: 20 }, In = A.rockSun(cloud, sun, T, G); let worst = 0;
    for (let k = 0; k < 200; k++) {
        const i = Math.floor(rnd() * G.nD), j = Math.floor(rnd() * G.nB), l = Math.floor(rnd() * G.nH), u = A.toCloud(A.basisAt((i + 0.5) / G.nD * 180, (j + 0.5) / G.nB * 360).up), r = RE + g.H0 * Math.sinh((l + 0.5) / G.nH * Math.asinh(T / g.H0)), q = u.map((x) => x * r), L = A.toCloud(sun), bq = dot(q, L), miss = Math.sqrt(Math.max(0, r * r - bq * bq)) - RE;
        if (bq < 0 && Math.abs(miss) < 150) continue; worst = Math.max(worst, Math.abs(In[(l * G.nB + j) * G.nD + i] - (bq < 0 && miss < 0 ? 0 : Math.exp(-cloud.tau(q, L, { n: 60, far: 14000 })))));
    }
    ok(worst < 0.12, `the light inside the cloud is the direct sum's to ${(worst * 100).toFixed(0)} %, and none in the Earth's shadow`);
    // what one sees from orbit: an umbrella with a hole in the middle, gone within the hour
    const T0 = A.climbPose(top * 1000, { at, top, look }).pos, over = (d) => A.rockBetween(cloud, T0, A.basisAt(d, at.bDeg).up.map((x) => x * (RE + 75)), 160);
    ok(over(0) < 0.2 && over(20) > 10 && over(80) < 0.2, `ten minutes in, the rock is opaque over Tanis's side (${over(20).toFixed(0)}) and clear over the crater (${over(0).toFixed(2)})`);
    cloud.at(3600); ok([0, 10, 27, 40, 60].every((d) => over(d) < 0.5), 'an hour in, one sees through it');
    for (const t of [600, 1800]) { const h = A.rockHeights(cloud, t); let above = 0, all = 0; for (const q of cloud.paths) { const o = cloud.where(q, t); if (o) { all += q.kg; if (o.hKm > h.halfKm) above += q.kg; } } ok(near(above / all, 0.5, 0.01) && rel(h.aloft, cloud.at(t).aloftKg / cloud.totalKg) < 1e-9, `at ${t} s half of the rock in flight is above ${W.round2(h.halfKm)} km`); }
}

section('8. what can be counted from outside');
{
    const p = W.placeOf('tanis'), at = { dDeg: p.arcDeg, bDeg: p.bearingDeg }; cloud.at(1140); const sun = A.sunInStage(p, noon, 1140, at), m = A.rockShadow(cloud, sun), f = A.fromOutside(1140, { shadow: m, sun }); let hot = 0, day = 0, dark = 0; const N = 30000;
    for (let i = 0; i < N; i++) { const z = 2 * rnd() - 1, b = 2 * Math.PI * rnd(), s = Math.sqrt(1 - z * z), n = [s * Math.sin(b), z, -s * Math.cos(b)]; if (W.groundHeat(Math.acos(z) * RE, 1140).midWm2 > 1000) hot++; if (dot(n, sun) > 0) { day++; if (A.shadowAt(m, n) < 0.1) dark++; } }
    ok(near(f.hot, hot / N, 0.01) && near(f.dark, dark / day, 0.02) && near(f.night, 0.5, 0.01), `19 minutes in: burning sky over ${(100 * f.hot).toFixed(0)} % of the planet, the Sun hidden from ${(100 * f.dark).toFixed(0)} % of its day side (counted: ${(100 * hot / N).toFixed(0)} and ${(100 * dark / day).toFixed(0)})`);
    const q = A.fromOutside(-5, { sun }); ok(q.hot === 0 && q.dark === 0, 'before the impact, nothing');
}

section('9. the words at each height');
{
    const b = R.reconstructImpactor({ scenario: 'asteroid' }), fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med }), tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), quake = Q.impactQuake(fwd, { sourceDurationS: tl.formS }), dust = AT.dustModel(); let bad = 0, n = 0; const ids = new Set();
    for (const p of W.PLACES) { const wit = W.witness(p.key, { hour: 12, tl, quake, dust, cloud }); for (const t of [-5, 60, 600, wit.pulse.peakS, 9000]) { cloud.at(Math.max(0, t)); const ms = A.milestones(wit, t, { at: AT_[p.key], top }); ms.forEach((m, i) => { n++; ids.add(m.id); if (/NaN|undefined|Infinity|null/.test(`${m.title} ${m.text} ${m.label}`) || (i && m.hM < ms[i - 1].hM) || !m.title) bad++; }); ok(A.milestoneAt(ms, 1.7).id === 'stand' && A.milestoneAt(ms, top * 1000).id === 'whole', `${p.key}, ${t.toFixed(0)} s: from standing to the whole planet`); } 
        const burn = (t) => { cloud.at(Math.max(0, t)); return A.milestones(wit, t, { at: AT_[p.key], top }).find((m) => m.id === 'burn').title; }, hot = wit.pulse.peakWm2 > 5e4;
        ok(burn(wit.pulse.peakS) === (hot ? 'You are in the fire' : 'You are in the glow') && burn(-5) === `This is where the sky will ${hot ? 'burn' : 'glow'}` && burn(wit.pulse.endS + 60) === `This is where the sky ${hot ? 'burned' : 'glowed'}`, `${p.key}: at 70 km the words know whether, and when, the sky ${hot ? 'burns' : 'only glows'}`); }
    ok(bad === 0 && ['stand', 'land', 'air', 'burn', 'space', 'sight', 'rock', 'whole'].every((k) => ids.has(k)), `${n} captions, in order of height, none with a hole in it`);
}

section('10. sound, and what the drawing may not do');
{
    const s = { rumble: 0.8, beads: 0.5, blast: 0.4, wind: 0.5, water: 0.2 }, a = gainsFor(s, 'river'), g = gainsFor(s, 'river', { upM: 0 }), h = gainsFor(s, 'river', { upM: 1500 }), z = gainsFor(s, 'river', { upM: 60000 });
    ok(JSON.stringify(a) === JSON.stringify(g) && h.rumble < 0.001 * a.rumble && h.river < 0.001 * a.river && h.wind > 0.8 * a.wind && Object.values(z).every((x) => x < 1e-3), 'the river and the shaking stay behind; the wind thins out with the air; space is silent');
    for (const f of ['js/chicxulub/rise.js', 'js/chicxulub/stage-climb.js']) ok(!/from '\.\/(impact-model|seismic|atmosphere|tsunami)\.js'/.test(read(f)), `${f} takes its numbers from ascent.js and witness.js`);
    const c = read('js/chicxulub/stage-climb.js'); ok(c.includes('${F(CLOUD.h0Km)}') && c.includes('${F(GLOW.shellKm)}') && !/uThin|\* 0\.0\d+ \/\* thinner/.test(c), 'the rock\'s grid and floor are the kernels\' own numbers');
    ok(/float pgLocalH = 0\.0; float pgLocalW = 0\.0;/.test(read('js/chicxulub/paleo-globe.js')), 'the planet\'s own look is unchanged where nothing finer is laid on it');
    ok(A.CLIMB.verified === false, 'how it is flown is a display choice, and says so');
}

console.log(`\n${checks - failed}/${checks} checks passed`);
if (failed) process.exit(1);

/**
 * tests/chicxulub-wave.mjs — the opening shot (js/chicxulub/opening.js) and the tsunami on the sea round the crater
 * (js/chicxulub/sea-wave.js). Plain node, a few seconds. Each claim that could be wrong while looking right carries a
 * negative control: the fixed view the page opened on until 2026-12-29, the plain blend between two of the solver's
 * lines, and the rule that whitened the whole slope of the wave.
 */
import fs from 'node:fs';
import * as OP from '../js/chicxulub/opening.js';
import * as SW from '../js/chicxulub/sea-wave.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as TS from '../js/chicxulub/tsunami.js';
import * as PG from '../js/chicxulub/paleo-globe.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import { azimuthal } from '../js/chicxulub/paleo-map.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, section = (s) => console.log(`\n${s}`), read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const RAD = Math.PI / 180, len = (a) => Math.hypot(...a), sub = (a, b) => a.map((x, i) => x - b[i]);
let seed = 66; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const b = R.reconstructImpactor({ scenario: 'asteroid' }), fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med }), tl = SM.timeline(fwd, { fromAzimuthDeg: 45 });

/** An independent projection: the picture of a camera at `pos` that looks at `target` with the stage's vertical up — what OrbitControls does. */
function picture(pos, target, p, { fovDeg, aspect }) {
    const f = sub(target, pos), L = len(f); f.forEach((x, i) => { f[i] = x / L; });
    const r = [-f[2], 0, f[0]], k = Math.hypot(r[0], r[2]); r[0] /= k; r[2] /= k;                          // f × up
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], d = sub(p, pos), dot = (a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2], t = Math.tan(fovDeg * RAD / 2);
    return { x: dot(r) / dot(f) / (t * aspect), y: dot(u) / dot(f) / t, ahead: dot(f) };
}
const SHAPES = { wide: 1.78, tablet: 1.3, ultra: 2.2, phone: 0.84, tall: 0.56 }, times = []; for (let t = -SM.APPROACH_S; t <= 1e-9; t += 0.25) times.push(Math.min(0, t));

section('1. the opening: the asteroid is in the picture');
{
    let worst = 0; for (let i = 0; i < 400; i++) { const v = { fovDeg: 30 + 30 * rnd(), aspect: 0.5 + 2 * rnd() }, pos = [400 * rnd() - 200, 300 * rnd(), 400 * rnd() - 200], q = [400 * rnd() - 200, 300 * rnd() - 200, 400 * rnd() - 200], at = [1.4 * rnd() - 0.7, 1.4 * rnd() - 0.7]; if (Math.abs(q[1] - pos[1]) > 0.6 * Math.hypot(q[0] - pos[0], q[2] - pos[2])) continue; const a = OP.aimAt(pos, q, at, v), f = OP.viewAxes(a.yaw, a.pitch).f, s = picture(pos, pos.map((x, k) => x + 50 * f[k]), q, v); worst = Math.max(worst, Math.abs(s.x - at[0]), Math.abs(s.y - at[1])); }
    ok(worst < 1e-9, `the aim puts a point where it was asked to, by a second projection (${worst.toExponential(1)})`);
    for (const [name, aspect] of Object.entries(SHAPES)) {
        const v = { fovDeg: 38, aspect }; let out = 0, jump = 0, turn = 0, low = 90, up = -90, close = 1e9, prev = null;
        for (const t of times) {
            const o = OP.openingShot(tl, t, v), body = OP.bodyAt(tl, t), p = picture(o.pos, o.target, body, v), rr = tl.diameterKm / 2 / Math.sqrt(len(sub(body, o.pos)) ** 2 - (tl.diameterKm / 2) ** 2) / Math.tan(19 * RAD);
            if (!(p.ahead > 0) || Math.abs(p.x) + rr / aspect > 0.99 || Math.abs(p.y) + rr > 0.99) out++;
            low = Math.min(low, o.pitch / RAD); up = Math.max(up, o.pitch / RAD); close = Math.min(close, len(sub(body, o.pos)) / tl.diameterKm);
            if (prev) { jump = Math.max(jump, len(sub(o.pos, prev.pos)) / 0.25); turn = Math.max(turn, Math.hypot(Math.sin(o.yaw - prev.yaw), o.pitch - prev.pitch) / 0.25 / RAD); } prev = o;
        }
        ok(out === 0, `${name}: the whole body is in the picture at every quarter second from T−20 s to contact`);
        ok(up < -0.6 && low > -30, `${name}: always looking a little down, as the page's drag control needs (${low.toFixed(1)}° to ${up.toFixed(1)}°)`);
        ok(jump < 2.5 * tl.speedKms && turn < 12 && close > 2.5, `${name}: a smooth fall: at most ${jump.toFixed(0)} km/s, ${turn.toFixed(1)}° a second, never nearer than ${close.toFixed(1)} of its widths`);
        // control: the view the page used to open on
        const old = picture([300, 85, 300], [45, 75, -45], OP.bodyAt(tl, -20), v); ok(Math.abs(old.x) > 1 || Math.abs(old.y) > 1, `${name}: control: in the old fixed view it is outside at T−20 s (${old.x.toFixed(2)}, ${old.y.toFixed(2)})`);
        const h = OP.heroPose(tl, v), hb = OP.bodyAt(tl, -20), hp = picture(h.pos, h.target, hb, v), share = 2 * Math.tan(Math.asin(tl.diameterKm / 2 / len(sub(hb, h.pos)))) / (2 * Math.tan(19 * RAD) * Math.min(1, aspect)), L = OP.layoutFor(aspect);
        ok(near(share, OP.OPENING.rockShare, 1e-6) && near(hp.x, L.rockAt[0], 1e-9) && near(hp.y, L.rockAt[1], 1e-9), `${name}: at T−20 s it is ${(100 * share).toFixed(0)} % of the narrower side wide, where the layout puts it`);
        const alt = Math.hypot(h.pos[0], h.pos[1] + 6371, h.pos[2]) - 6371, yh = Math.tan(-Math.acos(6371 / (6371 + alt)) - h.pitch) / Math.tan(19 * RAD); ok(near(yh, L.horizonAt, 0.05), `${name}: the Earth's edge lies under it (${yh.toFixed(2)})`);
        const w = OP.pathView(tl, v), a = picture(w.pos, w.target, OP.bodyAt(tl, -20), v), z = picture(w.pos, w.target, OP.bodyAt(tl, 0), v); ok([a, z].every((q) => q.ahead > 0 && Math.abs(q.x) < 0.9 && Math.abs(q.y) < 0.9), `${name}: the still view holds the whole path, both ends`);
    }
    // the phone's small globe lies over the top right corner: x > 0.38, y > 0.46 of the half picture
    const v = { fovDeg: 38, aspect: 0.84 }, p = OP.heroPose(tl, v), c = picture(p.pos, p.target, OP.bodyAt(tl, -20), v), rr = OP.OPENING.rockShare; ok(!(c.x + rr > 0.38 && c.y + rr * 0.84 > 0.46), 'phone: clear of the small globe in the corner');
    const e1 = OP.openingShot(tl, -0.1, v).pos, e0 = OP.openingShot(tl, 0, v).pos; ok(len(sub(e1, e0)) / 0.1 < 0.1 * tl.speedKms, 'the camera has come to rest when it hits');
    let same = 0; for (const t of times) { const s = SM.impactorState(tl, t); same = Math.max(same, len(sub(OP.bodyAt(tl, t), [s.east, s.up, -s.north]))); } ok(same === 0, 'the flight itself is scene-model.js\'s, untouched');
    ok(OP.openingPose(tl, -20, v, { calm: true }).pos.join() === OP.heroPose(tl, v).pos.join() && OP.openingPose(tl, -9, v, { calm: true }).pos.join() === OP.openingPose(tl, -2, v, { calm: true }).pos.join() && OP.openingPose(tl, -9, v).pos.join() !== OP.openingPose(tl, -2, v).pos.join(), 'asked for less motion: one still beside it, then one of the path; nothing moves');
    ok(OP.OPENING.verified === false, 'the camera work is marked as display');
}

section('2. the wave: one front, the solver\'s own heights');
const N = SM.LOCAL_WAVE.azimuths, TAU = 2 * Math.PI, runs = SM.localTsunami().runs;
{
    let d = 0; for (const t of [300, 610, 900, 1510, 4000]) for (let i = 0; i < N; i++) for (let r = 120; r < 460; r += 7) d = Math.max(d, Math.abs(SW.surfaceKm(t, r, i * TAU / N) - SM.tsunamiSurfaceKm(t, r, i * TAU / N)));
    ok(d < 1e-9, `on each of the ${N} lines the surface is the run itself (${d.toExponential(1)} km)`);
    const width = (f, t, az) => { const h = SW.frontAt(t, az).heightKm; let a = null; for (let r = 470; r > 150; r -= 0.25) { const e = f(t, r, az); if (a === null && e > 0.2 * h) a = r; if (e > 0.8 * h) return a - r; } return 999; };
    let one = 0, two = 0; for (const t of [900, 1200, 1500]) for (const az of [135, 165, 195, 285]) { one = Math.max(one, width(SW.surfaceKm, t, az * RAD)); two = Math.max(two, width(SM.tsunamiSurfaceKm, t, az * RAD)); }
    ok(one < 4.5 && two > 2 * one, `between two lines there is one front, ${one.toFixed(1)} km from foot to top at most; control: blended where they stand, ${two.toFixed(1)}`);
    let back = 0, gap = 0, off = 0; for (let j = 0; j < 48; j++) { const az = j / 48 * TAU; let p = 0; for (let t = 60; t < 1500; t += 30) { const f = SW.frontAt(t, az); if (f.km < p) back++; p = f.km; if (t > 660 && j % (48 / N) === 0) { const c = SM.tsunamiCrest(t, az); if (f.km < c.km - 1) off++; } } for (let t = 599; t < 601; t += 0.5) gap = Math.max(gap, Math.abs(SW.frontAt(t + 0.5, az).km - SW.frontAt(t, az).km)); }
    ok(back === 0 && off === 0, 'the front only ever moves outward, and never stands behind the crest'); ok(gap < 0.6, `no jump where the sketch hands over to the run at ten minutes (${gap.toFixed(2)} km in half a second)`);
    const f9 = SW.frontNow(900); ok(f9.heightM[1] > 1000 && f9.heightM[1] < 1600 && f9.kmh[0] > 500 && f9.kmh[1] < 1000, `fifteen minutes in: ${f9.heightM.map(Math.round).join('–')} m high, ${f9.km.map(Math.round).join('–')} km out, ${f9.kmh.map(Math.round).join('–')} km/h`);
    // a front that breaks as it runs keeps mass and momentum but not energy: its speed over water h₁ deep, standing h₂ deep behind it, is exactly √(g h₂ (h₁ + h₂) / 2h₁)
    let lo = 9, hi = 0, slow = 9; for (const t of [1100, 1300, 1500]) for (let i = 0; i < 24; i++) { const az = i / 24 * TAU, f = SW.frontAt(t, az), v = (SW.frontAt(t + 60, az).km - SW.frontAt(t - 60, az).km) / 0.12, h1 = 1000 * SM.waterDepthKm(f.km + 3, az), h2 = h1 + 1000 * f.heightKm, q = v / Math.sqrt(9.81 * h2 * (h1 + h2) / (2 * h1)); lo = Math.min(lo, q); hi = Math.max(hi, q); slow = Math.min(slow, v / Math.sqrt(9.81 * h1)); }
    ok(lo > 0.95 && hi < 1.08 && slow > 1.1, `the front runs at the speed of a breaking wave of its own height (${lo.toFixed(2)}–${hi.toFixed(2)} of the exact law); control: a low wave's √(gh) is at least ${((slow - 1) * 100).toFixed(0)} % too slow`);
    ok(SW.frontAt(-1, 0) === null && SW.surfaceKm(-1, 200, 0) === 0 && SW.frontAt(SM.LOCAL_WAVE.untilS + 1, 0) === null, 'no wave before the impact, none after the run ends');
}

section('3. where the water is white');
{
    const g = 9.81, d = 2, e = 0.002; ok(near(SW.waterSpeedMs(e, d) / (e * 1000 * Math.sqrt(g / (d * 1000))), 1, 1e-3) && SW.waterSpeedMs(-0.1, 2) < 0 && SW.waterSpeedMs(1, 0) === 0, 'under a low wave the water moves at η√(g/d), the linear law; under a trough it comes back');
    let order = 0, ahead = 0, moved = 1e9, slower = 0; for (let i = 0; i < N; i++) { const ps = SW.foamLine(i); for (let k = 1; k < ps.length; k++) { const a = ps[k - 1], c = ps[k], lag = Math.round((c.bornS - a.bornS) / SW.FOAM.everyS); for (let q = 0; q < c.at.length && q + lag < a.at.length; q++) if (a.at[q + lag] > c.at[q] + 0.3) order++; } for (const p of ps) for (let q = 1; q < Math.min(p.at.length, 60); q++) { const f = SW.frontAt(p.bornS + q * SW.FOAM.everyS, i * TAU / N); if (f && p.at[q] > f.km + 1.5) ahead++; } const p6 = ps.find((p) => p.bornS >= 615); moved = Math.min(moved, p6.at[20] - p6.label); if (p6.at[20] - p6.label < SW.frontAt(915, i * TAU / N).km - p6.label) slower++; }
    ok(order === 0 && ahead === 0, 'foam made later stays farther out, and none of it runs ahead of the wave'); ok(moved > 10 && slower === N, `foam made at ten minutes has been carried ${moved.toFixed(0)} km or more five minutes later, and the front has left it behind`);
    const F = SW.waveField(900), { fromKm, stepKm, nR, nAz } = SW.WAVE_GRID; let freshFar = 0, tops = 0, cells = 0, white = 0, fresh = 0, oldRule = 0;
    for (let j = 0; j < nAz; j++) for (let k = 0; k < nR; k++) { const r = fromKm + k * stepKm, q = 4 * (j * nR + k); if (r < 120 || r > 440) continue; cells++; if (F.data[q + 1] > 0.5) white++; if (F.data[q + 3] > 0.5) { fresh++; if (Math.abs(r - F.front[2 * j]) > 9) freshFar++; } if (F.data[q + 1] > 1 || F.data[q + 1] < 0) tops++; if (SM.tsunamiFoam(F.data[q], SM.waterDepthKm(r, j / nAz * TAU)) > 0.5) oldRule++; }
    ok(freshFar === 0 && fresh > nAz, `water breaks only at the front (${(100 * fresh / cells).toFixed(1)} % of the sea); control: the old rule whitened ${(100 * oldRule / cells).toFixed(1)} % of it`); ok(oldRule > 4 * fresh, 'the old rule painted the whole slope'); ok(tops === 0, 'whiteness stays between 0 and 1');
    const row = (az, w) => [4, 40, 80, 120].map((x) => SW.readField(F, SW.frontAt(900, az * RAD).km - x, az * RAD, w)); const c225 = row(225, 3); ok(c225[0] > 3 * c225[1] && c225[1] >= c225[2], 'behind the front the breaking dies out');
    let lab = 0; for (const az of [30, 120, 240]) { const f = SW.frontAt(900, az * RAD).km; for (const x of [20, 60, 100]) { const v = SW.readField(F, f - x, az * RAD, 2); if (!(v < 0)) lab++; } } ok(lab === 0, 'foam behind the front was made nearer the crater than where it is now');
    const o = SW.waveField(900); let e2 = 0; for (let j = 0; j < nAz; j += 5) for (let k = 0; k < nR; k += 9) e2 = Math.max(e2, Math.abs(o.data[4 * (j * nR + k)] - SW.surfaceKm(900, fromKm + k * stepKm, j / nAz * TAU))); ok(e2 < 0.04, `the grid the stage draws from is the surface, to ${(1000 * e2).toFixed(0)} m`);
    ok(near(SW.foamLifeS(1000), 1000 * SW.FOAM.depthShare / SW.FOAM.riseMs, 1e-9) && SW.FOAM.verified === false, 'how long foam lasts is one stated rule, marked unverified'); ok(SW.waveField(-1).on === false && SW.waveField(-1).data.every((x) => x === 0), 'before the impact the field is empty');
}

section('4. the words, and the join with the planet\'s own run');
{
    ok(SW.wavePhase(SM.WAVE_CHAPTER.fromS) === null && SW.wavePhase(SM.WAVE_CHAPTER.toS + 1) === null && /1,300 m high/.test(SW.wavePhase(900).text), `the caption: "${SW.wavePhase(900).text}"`);
    ok(SM.chapterAt(SM.WAVE_CHAPTER.fromS + 1) === 'region' && SM.chapterAt(SM.WAVE_CHAPTER.fromS - 1) === 'crater' && SM.chapterAt(SM.WAVE_CHAPTER.toS + 1) === 'planet', 'the story steps back to the sea for the wave, then to the planet');
    const run = TS.decodeRun(JSON.parse(read('data/chicxulub/tsunami-66.json'))), k = run.meta.crater66, lead = [];
    const when = (r, az) => { let lo = 600, hi = 5000; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (SW.frontAt(m, az).km < r) lo = m; else hi = m; } return lo; };
    for (let c = 0; c < run.nx * run.ny; c++) { const [dg, bg] = azimuthal(run.latS + Math.floor(c / run.nx) + 0.5, run.lon0 + (c % run.nx) + 0.5, k.latDeg, k.lonDeg), r = dg * 111.19; if (r > 330 && r < 520 && run.arriveS[c] > 0 && Number.isFinite(run.arriveS[c])) lead.push(when(r, bg * RAD) - run.arriveS[c]); }
    lead.sort((a, c) => a - c); const med = lead[lead.length >> 1]; ok(lead.length > 20 && near(med, PG.DISPLAY.nearLagS, 90), `near the crater the planet's one-degree run is early by ${med.toFixed(0)} s (median of ${lead.length} cells): what the globe's paint takes off is ${PG.DISPLAY.nearLagS}`);
}

section('5. what draws it');
{
    const st = read('js/chicxulub/stage.js'), wv = read('js/chicxulub/stage-wave.js'), pg = read('js/chicxulub-page.js'), air = read('js/chicxulub/stage-air.js'), op = read('js/chicxulub/opening.js'), sw = read('js/chicxulub/sea-wave.js');
    ok(!/from 'three'|document\.|window\./.test(op + sw), 'both kernels are plain arithmetic: no three.js, no page');
    ok(/SW\.waveField\(/.test(wv) && !/9\.81|waterDepthKm|tsunamiFoam|runLine/.test(wv) && !/from '\.\/tsunami\.js'/.test(wv + st), 'the renderer draws the kernel\'s grid and holds no wave law');
    ok(/OP\.openingPose\(/.test(st) && /createWave\(/.test(st) && /SW\.wavePhase\(/.test(pg), 'the stage takes the camera and the wave from them, the page its words');
    ok(/THE STARS ARE INVENTED/.test(air) && /stars[^<]{0,80}invented/i.test(read('chicxulub.html')), 'the stars are invented, and the page says so');
    ok(/controls\.addEventListener\('start', \(\) => \{ tween = null; S\.riding = S\.afloat = false;/.test(st), 'a drag ends the ride and the float');
}

console.log(`\n${checks - failed}/${checks} checks passed`); if (failed) process.exit(1);

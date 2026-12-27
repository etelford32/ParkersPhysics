/**
 * The planet of 66 Ma the Chicxulub stage draws (js/chicxulub/paleo-globe.js): that its frame is the map's, that the wave
 * and the land are one map, that places stand where the map puts them, and that nothing on the far side is labelled.
 * Each claim with the bug it replaced as the control. `node tests/chicxulub-globe.mjs`
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as PG from '../js/chicxulub/paleo-globe.js';
import * as TS from '../js/chicxulub/tsunami.js';
import * as PM from '../js/chicxulub/paleo-map.js';
import * as SM from '../js/chicxulub/scene-model.js';
import { PALEO_SITES, PALEO_BEARING_SHIFT_DEG } from '../js/chicxulub/paleo-sites.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) failed++; console.log(`${c ? '  ✓' : '  ✗ FAIL'} ${m}`); };
const section = (t) => console.log(`\n${t}`);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url));
const dem = JSON.parse(zlib.gunzipSync(read('data/chicxulub/paleodem-66.json.gz')));
const run = TS.decodeRun(JSON.parse(read('data/chicxulub/tsunami-66.json')));
const frame = PG.frameFor(dem, PALEO_SITES.chicxulub.today, PALEO_BEARING_SHIFT_DEG);
const kmBetween = (a, b) => PM.azimuthal(a[0], a[1], b[0], b[1])[0] * TS.DEG_M / 1000;

section('1. the frame');
{
    const c = run.meta.crater66;
    ok(Math.abs(frame.crater.latDeg - c.latDeg) < 1e-3 && Math.abs(frame.crater.lonDeg - c.lonDeg) < 1e-3 && Math.abs(frame.turnDeg - (PALEO_BEARING_SHIFT_DEG - run.meta.bearingShiftDeg)) < 1e-3, `the crater and the compass are the tsunami run's own (turn ${frame.turnDeg.toFixed(3)}°)`);
    const m = frame.m, det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    ok(Math.abs(det - 1) < 1e-12, 'it is a rotation, not a mirror (determinant +1)');
    let worst = 0, back = 0, wrong = Infinity;
    for (let d = 5; d < 178; d += 13) for (let b = 0; b < 360; b += 37) {
        const p = PG.toMap(frame, d, b), q = TS.destination(frame.crater.latDeg, frame.crater.lonDeg, d, b - frame.turnDeg);
        worst = Math.max(worst, kmBetween(p, q));
        const [d2, b2] = PG.fromMap(frame, ...p); back = Math.max(back, Math.abs(d2 - d), Math.abs(((b2 - b + 540) % 360) - 180) * Math.sin(d * Math.PI / 180));
        if (d > 40 && d < 140) wrong = Math.min(wrong, kmBetween(p, TS.destination(frame.crater.latDeg, frame.crater.lonDeg, d, b + frame.turnDeg)));
    }
    ok(worst < 0.01 && back < 1e-6, `a distance and bearing land where the great circle says (worst ${(worst * 1000).toFixed(1)} m), and come back`);
    ok(wrong > 80, `control: with the turn the other way every far point is at least ${wrong.toFixed(0)} km off`);
}

section('2. the field');
const local = (d, b) => 1000 * SM.waterDepthKm(d * TS.DEG_M / 1000, b * Math.PI / 180);
const field = PG.buildField(dem, frame, { localDepthM: local });
{
    const raw = PG.buildField(dem, frame, { smooth: false }), G = dem.meta.grid;
    let w = 0; for (let j = 0; j < G.nLat; j++) for (let i = 0; i < G.nLon - 1; i++) w = Math.max(w, Math.abs(raw.h[j * 4 * raw.nx + i * 4] - dem.z[j * G.nLon + i]));
    ok(w < 0.01, 'Catmull–Rom passes through every node of the map (so the grid, its rows and its first longitude are read right)');
    let s = 0, n = 0, f = 0; const k = 0.5;
    for (let la = -70; la <= 70; la += 3.7) for (let lo = -179; lo < 180; lo += 7.3) { s += (PG.fieldHeight(field, la, lo) - PG.heightAt(dem, la, lo)) ** 2; f += (PG.fieldHeight(field, -la, lo) - PG.heightAt(dem, la, lo)) ** 2; n++; }
    const rms = Math.sqrt(s / n), flip = Math.sqrt(f / n);
    ok(rms < 260 && flip > 5 * rms, `smoothed for the picture it stays ${rms.toFixed(0)} m rms from the map the wave was run over (upside down: ${flip.toFixed(0)} m — the control)`);
    const q = PG.toMap(frame, 60, 140), e = (PG.fieldHeight(field, q[0], q[1] + k) - PG.fieldHeight(field, q[0], q[1] - k)) / (2 * k * TS.DEG_M * Math.cos(q[0] * Math.PI / 180)), jj = Math.round((90 - q[0]) * 4), ii = Math.round((q[1] + 180) * 4) % field.nx;
    ok(Math.abs(field.gE[jj * field.nx + ii] - e) < 0.35 * Math.abs(e) + 2e-3, 'its slope is the slope of its heights');
    const near = PG.fieldHeight(field, ...PG.toMap(frame, 1.2, 45)), far = PG.toMap(frame, 5.6, 200);
    ok(Math.abs(near + local(1.2, 45)) < 120 && dem.z.length > 0 && Math.abs(PG.fieldHeight(field, ...far) - PG.fieldHeight(PG.buildField(dem, frame), ...far)) < 1e-3, `beside the crater the sea is the page's own (${(-near).toFixed(0)} m deep); from 5° out it is the map's`);
    ok(PG.heightAt(dem, frame.crater.latDeg, frame.crater.lonDeg) > 0, `the map alone has dry land at the crater (${PG.heightAt(dem, frame.crater.latDeg, frame.crater.lonDeg).toFixed(0)} m) — why the join is there, and what the page says`);
}

section('3. one map: the wave keeps to the sea');
{
    const old = PM.decodeMap(JSON.parse(read('data/chicxulub/paleo-map-66.json'))).rings, turn = frame.turnDeg;
    let n = 0, wet = 0, crust = 0, land = 0, dry = 0;
    for (let c = 0; c < run.nx * run.ny; c += 7) {
        const lat = run.latS + (Math.floor(c / run.nx) + 0.5) * run.stepDeg, lon = run.lon0 + (c % run.nx + 0.5) * run.stepDeg, a = Math.cos(lat * Math.PI / 180), [d, b] = PG.fromMap(frame, lat, lon);
        if (d < 5) continue;
        const h = PG.fieldHeight(field, lat, lon);
        if (run.depthM[c] > 0) { n += a; if (h <= 0) wet += a; if (old.some((r) => PM.contains(r.pts, d, b))) crust += a; } else { land += a; if (h > 0) dry += a; }
    }
    ok(wet / n > 0.97 && dry / land > 0.93, `${(100 * wet / n).toFixed(1)} % of the sea the wave ran over is drawn as sea, ${(100 * dry / land).toFixed(1)} % of its land as land (turn ${turn.toFixed(2)}° included)`);
    ok(crust / n > 4 * (1 - wet / n), `control: on the crust drawn until 2026-12, ${(100 * crust / n).toFixed(1)} % of that sea was under a continent`);
    console.log(`MEASURE globe_sea_agrees_pct ${(100 * wet / n).toFixed(1)}`);
}

section('4. places stand where the map puts them');
{
    const P = PG.placesOn(dem, frame), by = Object.fromEntries(P.map((p) => [p.key, p]));
    ok(P.length === PG.PLACES.length && P.every((p) => p.heightM > 0), `all ${P.length} are on the map's dry land (lowest: ${Math.min(...P.map((p) => p.heightM)).toFixed(0)} m)`);
    const other = (k) => PG.toMap(frame, PALEO_SITES[k].distance66Km / (TS.DEG_M / 1000), PALEO_SITES[k].bearing66Deg), off = (k) => kmBetween(other(k), [by[k].latDeg, by[k].lonDeg]);
    ok(PG.heightAt(dem, ...other('deccan')) < -500, `control: the Deccan where the page's other plate model has it is under ${(-PG.heightAt(dem, ...other('deccan'))).toFixed(0)} m of this map's sea`);
    ok(off('deccan') > 300 && off('deccan') < 500 && off('tanis') < 120, `the two models are ${off('deccan').toFixed(0)} km apart at the Deccan and ${off('tanis').toFixed(0)} km at Tanis (the page says so)`);
    console.log(`MEASURE globe_deccan_models_apart_km ${off('deccan').toFixed(0)}`);
}

section('5. the wave as it is painted');
{
    const w1 = PG.waveField(run, { per: 1 }), w = PG.waveField(run);
    let kept = true, filled = 0; for (let c = 0; c < run.nx * run.ny; c++) { if (run.depthM[c] > 0) { if (run.arriveS[c] < Infinity && Math.abs(w1.hours[c] - run.arriveS[c] / 3600) > 1e-4) kept = false; } else if (w1.hours[c] < PG.NEVER_H) filled++; }
    ok(kept && filled > 1000, `every sea cell keeps its own arrival time; ${filled} cells of land beside it borrow their neighbours'`);
    const at = (f, lat, lon) => { const x = (((lon - f.lon0) % 360 + 360) % 360) / f.stepDeg - 0.5, y = (lat - f.latS) / f.stepDeg - 0.5, i = Math.floor(x), j = Math.max(0, Math.min(f.ny - 2, Math.floor(y))), u = x - i, v = y - j, q = (a, b) => f.hours[b * f.nx + ((a % f.nx) + f.nx) % f.nx]; return (1 - v) * ((1 - u) * q(i, j) + u * q(i + 1, j)) + v * ((1 - u) * q(i, j + 1) + u * q(i + 1, j + 1)); };
    const bare = PG.waveField(run, { passes: 0 }); const errs = []; let leak = 0, n = 0;
    for (let c = 0; c < run.nx * run.ny; c++) {
        if (!(run.depthM[c] > 0) || run.arriveS[c] === Infinity) continue; const j = Math.floor(c / run.nx), i = c % run.nx; if (j < 2 || j > run.ny - 3) continue;
        let ring = true, clean = true; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const q = (j + a) * run.nx + (i + b + run.nx) % run.nx; if (run.depthM[q] > 0 && run.arriveS[q] === Infinity) clean = false; if (!(run.depthM[q] > 0)) ring = false; }
        if (!clean) continue; const lat = run.latS + (j + 0.5) * run.stepDeg, lon = run.lon0 + (i + 0.5) * run.stepDeg, t = run.arriveS[c] / 3600; n++;
        errs.push(Math.abs(at(w, lat, lon) - t)); if (!ring && Math.abs(at(bare, lat, lon) - t) > 20) leak++;
    }
    errs.sort((a, b) => a - b); const pc = (q) => errs[Math.floor(q * (n - 1))];
    ok(pc(0.5) < 0.02 && pc(0.99) < 0.5 && n > 10000, `read back between cells the arrival times hold: half within ${(60 * pc(0.5)).toFixed(1)} min, 99 % within ${(60 * pc(0.99)).toFixed(0)} min (worst ${pc(1).toFixed(1)} h, across a strip of land with a different sea on each side; ${n} cells)`);
    ok(leak > 500, `control: with the land left empty ${leak} coastal cells of sea would read "never" by more than 20 h`);
    ok(PG.waveInk(-0.01, 1)[0] === 0 && PG.waveInk(0.001, 0.2)[0] > PG.waveInk(3, 0.2)[0] && PG.waveInk(9, 1)[0] > PG.waveInk(9, 0)[0], 'nothing is painted before the wave arrives; its front is brightest; higher water is tinted more');
}

section('6. the flooded land');
{
    const n = 720, F = PG.floodByBearing(run.runup.sites, frame.turnDeg, { n }), L = run.runup.sites.filter((s) => s.direct && s.arriveS !== null && s.inlandKm > 0);
    let worst = 0; for (const s of L) { const b = ((s.b0 + frame.turnDeg) % 360 + 360) % 360, k = Math.floor(b / 360 * n) % n, near = [k, (k + 1) % n, (k + n - 1) % n].map((q) => Math.abs(F[4 * q + 1] - s.d1)); worst = Math.max(worst, Math.min(...near)); }
    ok(L.length > 40 && worst < 0.35, `along each of the ${L.length} lines from the source the painted ground ends where the line did (worst ${worst.toFixed(2)}°)`);
    const holes = Array.from({ length: n }, (_, k) => k).filter((k) => !L.some((s) => Math.abs((((k + 0.5) * 360 / n - s.b0 - frame.turnDeg + 540) % 360 + 360) % 360 - 180) <= 1.51));
    ok(holes.length > 0 && holes.every((k) => F[4 * k + 1] === 0), `bearings no line went down are left dry (${holes.length} of ${n})`);
    ok(PG.floodInk(PG.DISPLAY.floodHoldH) === 1 && PG.floodInk(PG.DISPLAY.floodHoldH + PG.DISPLAY.floodFadeH) === 0 && PG.floodInk(24 * 3650, PG.DISPLAY.farHoldH) === 0, 'the marks stand until the run\'s last hour and are gone a day later — they used to stand for ever');
}

section('7. labels');
{
    const R = 6371, dir = (d, b) => { const [e, n, u] = PM.toVec(d, b); return [e, u, -n]; };
    let bad = 0, seen = 0; for (let el = 5; el < 90; el += 7) for (let az = 0; az < 360; az += 40) { const D = 21000, e = el * Math.PI / 180, a = az * Math.PI / 180, cam = [D * Math.cos(e) * Math.sin(a), D * Math.sin(e), D * Math.cos(e) * Math.cos(a)]; if (PG.inSight(dir(0, 0), cam, R)) { seen++; if (PG.inSight(dir(180, 0), cam, R)) bad++; } }
    ok(seen > 20 && bad === 0, `from ${seen} places that see the crater the antipode is never in sight (it was printed in the middle of the Pacific)`);
    ok(PG.inSight(dir(20, 10), [0, 21000, 0], R) && !PG.inSight(dir(80, 10), [0, 21000, 0], R), 'the horizon is where the sphere puts it');
    const b = (x, y, rank) => ({ x, y, w: 60, h: 12, rank }), k = PG.declutter([b(0, 0, 3), b(20, 4, 1), b(200, 0, 3), b(30, 40, 2)]);
    ok(!k[0] && k[1] && k[2] && k[3], 'of two labels that would overlap the more important is printed');
}

section('8. the shader is the kernel');
{
    const g = PG.PLANET_GLSL, js = (name) => { const m = g.match(new RegExp(`(?:vec3|float) ${name}\\(float (\\w+)\\) \\{([^\\n]*)\\}`)); return new Function('x', `const vec3=(a,b,c)=>[a,b,c],clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t),{abs,max}=Math;${m[2].replace(/\b(vec3|float) (\w+) =/g, 'let $2 =')}`.replace(/\blat\b/g, 'x')); };
    const sea = js('pgSea'), wet = js('pgWet'), dry = js('pgDry'); let worst = 0;
    for (const h of [-7000, -4200, -900, -140, -3]) sea(-h).forEach((v, i) => { worst = Math.max(worst, Math.abs(v - PG.planetRgb(h, 0)[i])); });
    for (const h of [5, 260, 900, 2100, 5000]) for (const la of [0, 25, 60]) { const a = wet(h), b = dry(h), d = PG.dryness(la); PG.planetRgb(h, la).forEach((v, i) => { worst = Math.max(worst, Math.abs(v - (a[i] + (b[i] - a[i]) * d))); }); }
    ok(worst < 1e-9, 'its colours by height and latitude are the kernel\'s, number for number');
    ok(g.includes(`exp(-age / ${PG.DISPLAY.frontHours})`) && g.includes('if (age <= 0.0) return vec3(0.0, 0.0, t.g);') && /if \(o\.sea > 0\.5\) \{ vec3 w = pgWaveAt/.test(g), 'it paints the wave only on the map\'s sea, and only after it has arrived');
    const st = String(read('js/chicxulub/stage.js')), pg = String(read('js/chicxulub-page.js'));
    ok(/PG\.PLANET_GLSL/.test(st) && !/buildField[^\n]*function|Math\.asin\(clamp/.test(st) && /PG\.planetRgb\(/.test(st), 'the stage holds no second copy: the local sea is coloured by the same ramp');
    ok(/Scotese & Wright 2018/.test(pg) && /M&uuml;ller et al\. 2019\), which has the Deccan about 400 km/.test(String(read('chicxulub.html'))), 'the page names the map, and says the two plate models differ');
    ok(PG.DISPLAY.verified === false, 'every colour is marked as drawn, not known');
}

console.log(`\n${checks - failed}/${checks} checks passed`);
if (failed) process.exit(1);

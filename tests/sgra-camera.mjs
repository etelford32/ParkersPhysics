/**
 * sgra-camera.mjs — the free camera round Sagittarius A*: Earth's view is the old
 * view, turning is a rotation, the hole's frame is the tracer's, light from any
 * side is the same light, and the films move smoothly.   node tests/sgra-camera.mjs
 */
import assert from 'node:assert/strict';
import * as C from '../js/sgra/camera.js';
import * as F from '../js/sgra/flow.js';
import * as L from '../js/sgra/lens-map.js';
import * as M from '../js/sgra/march.js';
import { FITS } from '../js/sgra/fit-data.js';
import { INC, SPIN_PA } from '../js/sgra/model.js';
import { FILMS } from '../js/sgra/films.js';

let n = 0; const ok = (m) => { n++; console.log('  ✓', m); }, D = Math.PI / 180, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} ± ${tol}`), same = (a, b, tol, m) => a.forEach((v, k) => near(v, b[k], tol, m));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], q1 = C.unit([0.3, -0.5, 0.2, 0.7]);

{ // Earth's view: north up, east left, no perspective
    same(C.project(3, 4, 50, C.HOME, 0), [-3, 4, -50, 1], 1e-12, 'home projection'); assert.equal(C.nearness(C.HOME, 135), 0); assert.ok(C.isHome(C.HOME) && !C.isHome(C.drag(C.HOME, 4, 0)));
    // and the hole's frame is the one the tracer works in: right and up of the screen, turned by the spin's direction on the sky
    const [R, U, T] = C.cameraIn(C.HOME, INC, SPIN_PA), i = INC * D, c = Math.cos(SPIN_PA * D), s = Math.sin(SPIN_PA * D), al = [0, 1, 0], be = [-Math.cos(i), 0, Math.sin(i)];
    same(T, [Math.sin(i), 0, Math.cos(i)], 1e-12, 'toward Earth'); near(dot(R, al), c, 1e-12, 'right·α'); near(dot(R, be), -s, 1e-12, 'right·β'); near(dot(U, al), s, 1e-12, 'up·α'); near(dot(U, be), c, 1e-12, 'up·β');
    for (const q of [C.HOME, q1, C.lookFrom(70, 200, INC, SPIN_PA)]) { const [r, u, t] = C.cameraIn(q, INC, SPIN_PA); same(cross(r, u), t, 1e-12, 'right × up = toward (a mirrored camera fails here)'); }
    ok('from Earth nothing has changed: north up, east left, flat, and the hole’s frame is the tracer’s');
}
{ // rotations
    same(C.turn(C.about([0, 0, 1], Math.PI / 2), [1, 0, 0]), [0, 1, 0], 1e-12, 'quarter turn'); same(C.turn(C.inverse(q1), C.turn(q1, [1, 2, 3])), [1, 2, 3], 1e-12, 'there and back');
    const X = C.turn(q1, [1, 0, 0]), Y = C.turn(q1, [0, 1, 0]), Z = C.turn(q1, [0, 0, 1]); near(C.angleBetween(C.fromColumns(X, Y, Z), q1), 0, 1e-6, 'matrix to quaternion'); for (let k = 0; k < 200; k++) { const p = C.unit([Math.sin(k), Math.cos(2.1 * k), Math.sin(3.7 * k), Math.cos(0.3 * k)]); near(C.angleBetween(C.fromColumns(C.turn(p, [1, 0, 0]), C.turn(p, [0, 1, 0]), C.turn(p, [0, 0, 1])), p), 0, 3e-6, `quaternion ${k}`); }
    near(C.angleBetween(C.HOME, C.slerp(C.HOME, q1, 0.25)) / C.angleBetween(C.HOME, q1), 0.25, 1e-9, 'slerp'); 
    // the near side follows the finger
    const a = C.turn(C.drag(C.HOME, 40, 0), [0, 0, 1]), b = C.turn(C.drag(C.HOME, 0, 40), [0, 0, 1]); assert.ok(a[0] > 0.2 && Math.abs(a[1]) < 1e-9 && b[1] < -0.2 && Math.abs(b[0]) < 1e-9); ok('dragging carries the near side with the finger; turning back is exact');
}
{ // viewpoints and circling
    for (const [t, az] of [[88, 0], [112, 40], [30, 300], [170, 90]]) { const q = C.lookFrom(t, az, INC, SPIN_PA), [R, U, T] = C.cameraIn(q, INC, SPIN_PA); near(C.tiltOf(q, INC, SPIN_PA), t, 1e-6, 'tilt'); near(((Math.atan2(T[1], T[0]) / D) % 360 + 360) % 360, az, 1e-6, 'side'); near(R[2], 0, 1e-9, 'spin axis upright'); assert.ok(U[2] > 0);
        const c = C.circle(q, 0.7, INC, SPIN_PA), V = C.cameraIn(c, INC, SPIN_PA); near(C.tiltOf(c, INC, SPIN_PA), t, 1e-6, 'circling keeps the tilt'); near(((Math.atan2(V[2][1], V[2][0]) - Math.atan2(T[1], T[0])) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI), 0.7, 1e-6, 'circling goes round'); near(V[0][2], 0, 1e-9, 'and stays upright'); }
    // perspective: nothing at Earth, whole beyond 15°, the hole's own distance is never enlarged
    let last = 0; for (let a = 0; a <= 40; a++) { const u = C.nearness(C.about([0, 1, 0], a * D), 100); assert.ok(u >= last - 1e-15 && u - last < 0.0006, `${a}° ${u - last}`); last = u; } near(last, Math.tan(15 * D) / 50, 1e-12, 'lens'); same(C.project(-5, 3, 0, C.HOME, last), [5, 3, 0, 1], 1e-12, 'plane of the hole');
    assert.ok(C.project(0, 0, -20, C.HOME, last)[3] > 1.1 && C.project(0, 0, 20, C.HOME, last)[3] < 0.92); assert.equal(C.project(0, 0, -400, C.HOME, last), null); ok('viewpoints stand where they say, circling keeps its tilt, and near things look nearer');
}
{ // light from another side: going round the spin axis changes nothing but the azimuth
    const o = { a: 0.94, inc: INC, mix: 0.7 }, tr = F.makeTracer(o), u = 0.02, ray = (q, X, Y) => { const [R, U, T] = C.cameraIn(q, INC, SPIN_PA), p = [0, 1, 2].map((k) => X * R[k] + Y * U[k]), w = Math.sqrt(1 + (X * X + Y * Y) * u * u), d = [0, 1, 2].map((k) => (u * p[k] - T[k]) / w), l = w / u; return tr.from(p.map((v, k) => v - d[k] * l), d, -l); };
    const q = C.lookFrom(75, 20, INC, SPIN_PA), m = FITS[2].m; let w = 0; for (const [X, Y] of [[6, 1], [-7, 3], [2, -9], [0.5, 0.5]]) { const A = ray(q, X, Y), B = ray(C.circle(q, 1.1, INC, SPIN_PA), X, Y); assert.equal(A.captured, B.captured); near(F.rayIntensity(A, m, 230e9) / F.rayIntensity(B, m, 230e9), 1, 1e-6, 'same light'); const k = Math.min(A.n, B.n) >> 1, d = B.path[k * F.STRIDE + 4] - A.path[k * F.STRIDE + 4]; w = Math.max(w, Math.abs(Math.atan2(Math.sin(d - 1.1), Math.cos(d - 1.1)))); } assert.ok(w < 1e-5, `${w}`);
    // the old entry point is the same ray
    const i = INC * D, e = tr(5, -4), f = tr.from([Math.sin(i) * 1000 + Math.cos(i) * 4, 5, Math.cos(i) * 1000 - Math.sin(i) * 4], [-Math.sin(i), 0, -Math.cos(i)], -1000); assert.equal(e.n, f.n); near(F.rayIntensity(e, m, 230e9) / F.rayIntensity(f, m, 230e9), 1, 1e-9, 'entry points');
    ok('seen from anywhere round the spin axis the hole is the same, turned');
}
{ // exposure and the tables the shader reads
    const e = [1, 2, 3, 4, 5, 6, 7]; L.TILTS.forEach((t, k) => { near(L.brightAt(e, t), e[k], 1e-9, 'table'); near(L.brightAt(e, 180 - t), e[k], 1e-9, 'other side'); });
    const top = (inc) => { const I = [...F.raster(F.traceRaster({ a: 0.94, inc, mix: 0.7 }, 24, 40), FITS[2].m, 230e9).I].sort((a, b) => b - a); return I[4]; }; near(top(60) / top(120), 1, 1e-3, 'the average gas is the same from above and below');
    const t = M.synchTable(); let w = 0; for (let k = 0; k < 400; k++) { const l = M.SYN.x0 + (M.SYN.x1 - M.SYN.x0) * 0.75 * (k + 0.37) / 400, x = (l - M.SYN.x0) / (M.SYN.x1 - M.SYN.x0) * (M.SYN.n - 1), j = Math.floor(x); w = Math.max(w, Math.abs(Math.exp(t[j] + (t[j + 1] - t[j]) * (x - j)) / F.synchMean(Math.exp(l)) - 1)); } assert.ok(w < 0.004, `${w}`);
    const r = M.rateTable(0.94, 0.7), g = F.gasFlow(0.94, 0.7).rate; for (const q of [2, 3.3, 9, 40]) { const x = (Math.log(q) - r.l0) / (r.l1 - r.l0) * (M.RATE.n - 1), j = Math.floor(x); near((r.t[j] + (r.t[j + 1] - r.t[j]) * (x - j)) / g(q), 1, 3e-4, `rate at ${q}`); }
    ok(`exposure and lookup tables follow the kernel (synchrotron table within ${(100 * w).toFixed(2)} %)`);
}
{ // the film of everything: one unbroken way in, never faster than ×2 in a third of a second, time only forward
    const f = FILMS.together, N = f.seconds * f.fps; let a = f.scene(0), top = 0, jerk = 0, last = 0, fast = 0; for (let k = 1; k < N; k++) { const b = f.scene(k), d = C.angleBetween(a.q, b.q) / D; top = Math.max(top, d); jerk = Math.max(jerk, Math.abs(d - last)); last = d; fast = Math.max(fast, Math.log(a.span / b.span)); assert.ok(b.span <= a.span * (1 + 1e-12) && b.ms >= a.ms, `frame ${k}`); a = b; }
    assert.ok(top < 1 && jerk < 0.05 && fast < 0.07, `${top} ${jerk} ${fast}`); assert.ok(f.scene(0).span / a.span > 1e5 && f.poster < N); ok(`film “${f.title}”: ${N} frames, ends ${Math.round(f.scene(0).span / a.span / 1000)},000 times closer, at most ${top.toFixed(2)}° a frame`);
}
for (const [name, f] of Object.entries(FILMS)) { if (name === 'together') continue; // the others: smooth, and they begin and end at Earth's view
    const N = f.seconds * f.fps; let a = f.scene(0), top = 0, jerk = 0, last = 0, turned = 0; assert.ok(C.isHome(a.q), name); for (let k = 1; k < N; k++) { const b = f.scene(k), d = C.angleBetween(a.q, b.q) / D; turned = Math.max(turned, C.offEarth(b.q) / D); top = Math.max(top, d); jerk = Math.max(jerk, Math.abs(d - last)); last = d; assert.ok(b.ms > a.ms && Math.abs(Math.log(b.span / a.span)) < 0.02); a = b; }
    assert.ok(C.angleBetween(a.q, C.HOME) < 0.02, `${name} ends ${C.angleBetween(a.q, C.HOME) / D}° from home`); assert.ok(top < 3 && jerk < 0.12, `${name}: ${top.toFixed(2)}° a frame, change ${jerk.toFixed(3)}°`); assert.ok(f.poster < N); assert.ok(name === 'earth' ? turned === 0 : turned > 80);
    ok(`film “${f.title}”: ${N} frames, at most ${top.toFixed(1)}° a frame, starts and ends at Earth’s view`);
}
{ // the lens on the hole: its number is true, it stands clear, its lead-in lines touch
    const G = await import('../js/sgra/magnifier.js'), span = 1.5e6, H = 620, d = 280, len = 10; near(len * d / G.LENS_RG / (len * F.RG_MUAS * H / span), G.enlargement(span, H, d), 1e-9, 'the same length, in the lens and beside it'); near(G.enlargement(2 * span, H, d) / G.enlargement(span, H, d), 2, 1e-12, 'twice as far out, twice the number');
    assert.equal(G.timesText(5175.09), '5,200'); assert.equal(G.timesText(79351), '79,000'); assert.equal(G.timesText(8.83), '9'); assert.equal(G.rateText(180), '3 min'); near(G.LENS_AU, 1.11, 0.02, 'width in AU');
    for (const r of [60, 600]) assert.equal(G.lensRate(r), r); for (const r of [0, 1, 2629800, 31557600]) assert.equal(G.lensRate(r), G.LENS_RATE.own, 'too slow or too fast to watch: its own pace'); assert.equal(G.lensShown(135), 0); assert.equal(G.lensShown(3.2e5), 1);
    const off = ([a, b, c, e], x, y) => Math.abs((c - a) * (y - b) - (e - b) * (x - a)) / Math.hypot(c - a, e - b); for (const [A, B] of [[[560, 310, 12], [960, 156, 142]], [[200, 200, 40], [420, 330, 40]], [[195, 214, 12], [310, 144, 70]]]) { const T = G.tangents(A, B); assert.equal(T.length, 2); for (const t of T) for (const [x, y, r] of [A, B]) near(off(t, x, y), r, 1e-9, 'touches'); } assert.equal(G.tangents([10, 10, 5], [12, 12, 60]).length, 0);
    for (const [W, h, note] of [[1120, 620, [434, 41]], [670, 400, [434, 41]], [374, 429, [364, 63]], [330, 363, [320, 63]], [2100, 1000, [434, 41]], [900, 480, [600, 41]]]) { const p = G.placeLens(W, h, note), rr = p.d / 2; assert.ok(p.x + rr <= W && p.y - rr >= 0 && p.y + rr + G.CAPTION_H <= h - 70, `inside, clear of the compass ${W}×${h}`); assert.ok(Math.hypot(W / 2 - p.x, h / 2 - p.y) > rr + 12, `the hole’s place stays in sight ${W}×${h}`); assert.ok(p.x - rr > note[0] || p.y - rr >= note[1], `clear of the note ${W}×${h}`); }
    // what goes round the hole with its spin goes clockwise as seen from Earth, as the flares did
    const [R, U] = C.cameraIn(C.HOME, INC, SPIN_PA), at = (ph) => [R, U].map((v) => v[0] * Math.cos(ph) + v[1] * Math.sin(ph)); let sum = 0; for (let k = 0; k < 36; k++) { const a = at(k / 36 * 2 * Math.PI), b = at((k + 1) / 36 * 2 * Math.PI); sum += a[0] * b[1] - a[1] * b[0]; } assert.ok(sum < -5, `clockwise ${sum}`);
    ok('the lens: true enlargement, clear of the hole, the note and the compass at six sizes, lead-in lines tangent, gas clockwise from Earth');
}
console.log(`sgra-camera: ${n} checks passed`);

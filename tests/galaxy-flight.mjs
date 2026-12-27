// Gate for js/galaxy-flight.js — the Galaxy Map's camera path (PURE).
// Run: node tests/galaxy-flight.mjs
import assert from 'node:assert/strict';
import { planFlight, linearFlight, flightRoughness, smootherstep, toSpherical, fromSpherical, TUNING }
    from '../js/galaxy-flight.js';

const SUN = [26673, 65, 0];
const VIEW = {
    local:    { p: [SUN[0] - 15, 80, SUN[2] + 20], t: SUN },
    hood:     { p: [SUN[0] - 400, 1500, SUN[2] + 600], t: SUN },
    arm:      { p: [SUN[0] - 4000, 14000, SUN[2] + 5000], t: SUN },
    galaxy:   { p: [8000, 90000, 15000], t: [0, 0, 0] },
    universe: { p: [66000, 1200000, 175000], t: [0, 0, 0] },
    edge:     { p: [78000, 700, 28000], t: [0, 0, 0] },
    star:     { p: [SUN[0] - 5, 80, SUN[2] + 12], t: [SUN[0] - 3, 67, SUN[2] + 7] },   // 14 ly from its target
    centre:   { p: [1500, 2400, 1000], t: [0, 0, 0] },                               // 3 kly from Sgr A*
};
const q = (a, b, extra = {}) => ({ p0: VIEW[a].p, t0: VIEW[a].t, p1: VIEW[b].p, t1: VIEW[b].t, ...extra });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
let n = 0;
const ok = (name) => { n++; console.log('ok', n, name); };

// 1. smootherstep: ends, symmetry, zero slope and curvature at both ends, peak speed 1.875
{
    assert.equal(smootherstep(0), 0); assert.equal(smootherstep(1), 1); assert.equal(smootherstep(-3), 0); assert.equal(smootherstep(9), 1);
    for (const x of [0.1, 0.33, 0.5]) near(smootherstep(x) + smootherstep(1 - x), 1, 1e-12, 'symmetry');
    const h = 1e-3;
    near(smootherstep(h) / h, 0, 1e-4, 'slope at 0');
    near((smootherstep(2 * h) - 2 * smootherstep(h)) / (h * h), 0, 0.1, 'curvature at 0 (smoothstep has 6 here)');
    near((smootherstep(0.5 + h) - smootherstep(0.5 - h)) / (2 * h), 1.875, 1e-4, 'peak speed');
    ok('smootherstep');
}

// 2. spherical round trip, +Y up
{
    for (const v of [[1, 2, 3], [-4, 0.5, 9], [0, 5, 0], [3, -2, -7]]) {
        const s = toSpherical(v), w = fromSpherical(s.r, s.polar, s.azimuth);
        assert.ok(dist(v, w) < 1e-9 * (1 + s.r), 'round trip ' + v);
    }
    near(toSpherical([0, 7, 0]).polar, 0, 1e-12, '+Y is polar 0');
    ok('spherical');
}

// 3. every flight starts and ends EXACTLY on its two views
{
    for (const [a, b] of [['universe', 'local'], ['local', 'galaxy'], ['star', 'centre'], ['galaxy', 'edge']]) {
        const f = planFlight(q(a, b));
        assert.deepEqual(f.sample(0).pos, VIEW[a].p); assert.deepEqual(f.sample(0).target, VIEW[a].t);
        assert.deepEqual(f.sample(1).pos, VIEW[b].p); assert.deepEqual(f.sample(1).target, VIEW[b].t);
        // and is continuous into them
        assert.ok(dist(f.sample(1e-6).pos, VIEW[a].p) < 1e-3 * dist(VIEW[a].p, VIEW[a].t) + 1e-6, 'continuous at start');
        assert.ok(dist(f.sample(1 - 1e-6).pos, VIEW[b].p) < 1e-3 * dist(VIEW[b].p, VIEW[b].t) + 1e-6, 'continuous at end');
    }
    ok('endpoints exact');
}

// 4. THE POINT: scale and view change steadily. The straight-line path is the
//    negative control and must fail the same bounds.
{
    const worst = { zoom: 1, turn: 0 };
    for (const [a, b] of [['universe', 'local'], ['local', 'universe'], ['local', 'galaxy'], ['galaxy', 'local'],
        ['local', 'hood'], ['hood', 'arm'], ['arm', 'galaxy'], ['galaxy', 'universe'], ['local', 'edge'],
        ['galaxy', 'edge'], ['star', 'centre'], ['centre', 'star'], ['star', 'universe']]) {
        const r = flightRoughness(planFlight(q(a, b)));
        assert.ok(r.maxZoom < 1.13, `${a}→${b} zoom ×${r.maxZoom.toFixed(3)} per frame`);
        assert.ok(r.maxTurnDeg < 1.5, `${a}→${b} turn ${r.maxTurnDeg.toFixed(2)}° per frame`);
        assert.ok(r.reversals <= 1, `${a}→${b} distance reverses ${r.reversals} times`);
        worst.zoom = Math.max(worst.zoom, r.maxZoom); worst.turn = Math.max(worst.turn, r.maxTurnDeg);
    }
    const old1 = flightRoughness(linearFlight(q('universe', 'local')));
    const old2 = flightRoughness(linearFlight(q('local', 'edge')));
    assert.ok(old1.maxZoom > 2 && old1.maxTurnDeg > 15, 'control: straight line universe→local is rough');
    assert.ok(old2.maxTurnDeg > 15, 'control: straight line local→edge-on is rough');
    console.log(`MEASURE worst_zoom_per_frame ${worst.zoom.toFixed(3)}`);
    console.log(`MEASURE worst_turn_deg_per_frame ${worst.turn.toFixed(2)}`);
    console.log(`MEASURE control_zoom_per_frame ${old1.maxZoom.toFixed(2)}`);
    console.log(`MEASURE control_turn_deg_per_frame ${old1.maxTurnDeg.toFixed(2)}`);
    ok('steady zoom and swing (control fails)');
}

// 5. with no hump, ln D is a straight line in eased progress
{
    const f = planFlight(q('local', 'galaxy'));
    assert.equal(f.hump, 0);
    const D0 = f.sample(0).dist, D1 = f.sample(1).dist;
    for (const x of [0.2, 0.5, 0.8]) {
        near(Math.log(f.sample(x).dist), Math.log(D0) + (Math.log(D1) - Math.log(D0)) * smootherstep(x), 1e-9, 'ln D linear');
    }
    ok('log-distance interpolation');
}

// 6. the target moves at constant ON-SCREEN speed: d(target)/du ∝ D
{
    const f = planFlight(q('local', 'galaxy'));
    const speedOverD = (x) => {
        const h = 1e-4, a = f.sample(x - h), b = f.sample(x + h);
        const du = smootherstep(x + h) - smootherstep(x - h);
        return dist(a.target, b.target) / du / f.sample(x).dist;
    };
    const ref = speedOverD(0.5);
    for (const x of [0.25, 0.4, 0.6, 0.75]) near(speedOverD(x) / ref, 1, 0.02, 'pan ÷ D constant at ' + x);
    near(ref, f.screens, 0.02 * f.screens, 'and equals the reported screens of pan');
    ok('target speed proportional to distance');
}

// 7. far-apart targets: the camera pulls out ONCE to about HUMP × separation
{
    const f = planFlight(q('star', 'centre'));
    assert.ok(f.hump > 0, 'hump used');
    let peak = 0;
    for (let i = 0; i <= 2000; i++) peak = Math.max(peak, f.sample(i / 2000).dist);
    const sep = dist(VIEW.star.t, VIEW.centre.t);
    near(peak / (TUNING.HUMP * sep), 1, 0.01, 'peak distance');
    assert.equal(flightRoughness(f).reversals, 1, 'one reversal');
    assert.equal(planFlight(q('hood', 'arm')).hump, 0, 'no hump for a same-target zoom');
    ok('single hump');
}

// 8. azimuth goes the short way round, and a pole view borrows the other end's
{
    const R = 100, t = [0, 0, 0];
    const at = (deg) => fromSpherical(R, 1.0, deg * Math.PI / 180);
    const f = planFlight({ p0: at(170), t0: t, p1: at(-170), t1: t });
    near(f.swingRad, 20 * Math.PI / 180 * Math.sin(1.0), 1e-9, 'swing is 20°, not 340°');
    const mid = toSpherical(f.sample(0.5).pos).azimuth * 180 / Math.PI;
    near(Math.abs(mid), 180, 1e-6, 'passes through ±180°');
    const g = planFlight({ p0: [0, R, 0], t0: t, p1: at(40), t1: t });
    for (const x of [0.3, 0.6, 0.9]) near(toSpherical(g.sample(x).pos).azimuth, 40 * Math.PI / 180, 1e-9, 'no azimuth spin leaving the pole');
    ok('azimuth');
}

// 9. duration: never below the caller's minimum, never above the cap, exact when asked
{
    assert.equal(planFlight(q('hood', 'arm')).durationMs, 1400);
    assert.equal(planFlight(q('universe', 'local')).durationMs, TUNING.MAX_MS);
    assert.equal(planFlight(q('universe', 'local', { minMs: 5000 })).durationMs, 5000);
    assert.equal(planFlight(q('universe', 'local', { exactMs: 320 })).durationMs, 320);
    const a = planFlight(q('local', 'hood')).durationMs, b = planFlight(q('local', 'arm')).durationMs;
    assert.ok(b > a, 'a longer zoom takes longer');
    ok('duration');
}

// 10. a flight that goes nowhere is a no-op, not NaN
{
    const f = planFlight({ p0: VIEW.local.p, t0: VIEW.local.t, p1: VIEW.local.p, t1: VIEW.local.t });
    const s = f.sample(0.5);
    assert.ok(s.pos.every(Number.isFinite) && s.target.every(Number.isFinite));
    assert.ok(dist(s.pos, VIEW.local.p) < 1e-6);
    ok('degenerate flight');
}
console.log(`galaxy-flight: ${n} checks passed`);

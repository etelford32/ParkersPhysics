// tests/exoplanet-trajectory.mjs — gates for js/exoplanet/trajectory.js (F5: what the stage draws).
//   node tests/exoplanet-trajectory.mjs

import assert from 'node:assert/strict';
import * as T from '../js/exoplanet/trajectory.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

ok('the incoming conic arrives at the contact radius with the impact\'s speed and angle', () => {
    for (const [vInf, vImp, ang] of [[1, 9.3, 40], [20, 22.9, 45], [5, 12, 10], [3, 11.6, 80], [1, 9, 89.5]]) {
        const c = T.incomingConic({ vInfKms: vInf, vImpKms: vImp, angleDeg: ang });
        const last = c.points[c.points.length - 1];
        near(last.r, 1, 1e-12, 'contact radius');
        near(T.conicSpeed(c, vInf, 1), vImp, 1e-12, 'vis-viva at contact');
        // flight-path angle γ from the orbit equation: tan γ = e sin f / (1 + e cos f); incoming ⇒ γ = −θ
        const f = c.fContact, g = Math.atan2(c.e * Math.sin(f), 1 + c.e * Math.cos(f));
        near(g, -ang * Math.PI / 180, 1e-9, 'flight angle');
        // every drawn point lies on the conic, and r falls toward contact (incoming)
        for (let i = 1; i < c.points.length; i++) assert.ok(c.points[i].r <= c.points[i - 1].r + 1e-12);
        near(c.points[0].r, 25, 1e-6, 'drawn out to the reach');
        assert.ok(c.e > 1, 'a hyperbola when v∞ > 0');
    }
    // v∞ = 0: a parabola (the negative control for e > 1)
    near(T.incomingConic({ vInfKms: 0, vImpKms: 11.2, angleDeg: 30 }).e, 1, 1e-12, 'parabola');
    // a vertical impact degenerates to a straight radial fall (the conic formula would be 0/0 there)
    const v = T.incomingConic({ vInfKms: 2, vImpKms: 11, angleDeg: 90 });
    assert.ok(v.radial && v.points.every(q => q.y === 0) && v.points[v.points.length - 1].r === 1);
});

ok('the migration spiral starts where it formed and ends on today\'s orbit; the radii are the kernel\'s', () => {
    const samples = [{ tMyr: 0.1, aAU: 3 }, { tMyr: 1, aAU: 2 }, { tMyr: 3, aAU: 1 }];
    const sp = T.migrationSpiral(samples, 1);
    near(sp[0].r, 3, 1e-12, 'start'); near(sp[sp.length - 1].r, 1, 1e-12, 'end');
    for (let i = 1; i < sp.length; i++) assert.ok(sp[i].r <= sp[i - 1].r + 1e-12);
    // at the sample times (log-time interpolation) the radius is the sample's
    const mid = sp[Math.round((Math.log(1) - Math.log(0.1)) / (Math.log(3) - Math.log(0.1)) * 240)];
    near(mid.r, 2, 0.02, 'radius at 1 Myr');
    assert.deepEqual(T.migrationSpiral([], 1), []);
});

ok('the epoch orbit is the drawn one when nothing moved', () => {
    assert.deepEqual(T.epochOrbit(1, 0.1, 1, 0.1), { k: 1, e: 0.1 });
    near(T.epochOrbit(2, 0, 1).k, 2, 0, 'twice as far');
    assert.deepEqual(T.epochOrbit(null, null, 1, 0.2), { k: 1, e: 0.2 });
});

console.log(`exoplanet-trajectory: ${n} checks passed`);

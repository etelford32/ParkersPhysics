// flux-rope-axis.mjs — spec §23, the rope axis with an angular half-width,
// on the COMMITTED WASM and its JS mirrors.
//
//   1. the wrapper sets the half-angle per rope and the default is the §3
//      circle (so every older preset flies what it always flew);
//   2. js/flux-rope/axis.js (the one JS copy) equals the kernel's axis and
//      length factor;
//   3. the surface grid every renderer draws (stage/model.js) lies ON the
//      kernel's boundary: just inside is inside, just outside is outside;
//   4. what the shape changes: a far-flank observer the circle reaches is
//      missed by a narrow rope (the circle is the negative control), and
//      the nose is crossed by both;
//   5. the live page's opt-in mapping, and that the SHARED provider's
//      presets do not carry it (the scored ledger still flies the circle).
//
// Run: node tests/flux-rope-axis.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadFluxRopeKernel, ROPE_DEFAULTS, L1_OBSERVER } from '../js/flux-rope-kernel.js';
import { axisK, axisLengthFactor, axisCurve } from '../js/flux-rope/axis.js';
import { ropeFrame } from '../js/flux-rope/view.js';
import { ropeSurfacePoint, ropeSpecAt } from '../js/stage/model.js';
import { donkiToPreset, donkiToTrainPreset, axisHalfFromWidth, AXIS_FROM_WIDTH } from '../js/flux-rope-live.js';
import { assessRope } from '../js/flux-rope-stability.js';

const AU = 1.495978707e8;
const kernel = await loadFluxRopeKernel(readFileSync(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url)));
let n = 0;
const check = (name, ok, detail = '') => { n++; assert.ok(ok, `${name} ${detail}`); };

// 1 ── wrapper + default
check('default is the circle', ROPE_DEFAULTS.axisHalfDeg === 90);
kernel.setRopes([{ v0Kms: 900 }, { v0Kms: 700, launchOffsetS: 3600, axisHalfDeg: 35 }]);
check('unset rope is the circle', kernel.axisHalfDeg(0) === 90);
check('half-angle reaches the kernel', kernel.axisHalfDeg(1) === 35);
kernel.setRopes([{ axisHalfDeg: 3 }]);
check('clamped at 10°', kernel.axisHalfDeg(0) === 10);

// 2 ── JS mirrors ≡ kernel
check('length factor: circle', axisLengthFactor(90) === 1 && axisLengthFactor(undefined) === 1 && axisK(undefined) === 1);
for (const a of [15, 25, 35, 50, 70, 89]) {
    const k = kernel.axisLengthFactor(a), j = axisLengthFactor(a);
    check(`length factor ${a}°`, Math.abs(k - j) < 1e-12, `${k} vs ${j}`);
}
for (const rope of [{ lonDeg: 14, latDeg: -9, tiltDeg: 37, axisHalfDeg: 32 }, { lonDeg: -40, latDeg: 12, tiltDeg: -60 }]) {
    kernel.setRopes([{ ...rope, v0Kms: 1000 }]);
    const tS = 1.5 * 86400;
    const dKm = kernel.apexKmAt(0, tS);
    const frame = ropeFrame(rope.lonDeg, rope.latDeg, rope.tiltDeg);
    let worst = 0, worstT = 0;
    for (let i = 1; i < 40; i++) {
        const psi = i / 40 * 2 * Math.PI;
        const kq = kernel.axisAt(0, tS, psi), jq = axisCurve(frame, dKm, rope.axisHalfDeg, psi);
        worst = Math.max(worst, Math.hypot(...kq.p.map((v, j) => v - jq.p[j])) / dKm);
        worstT = Math.max(worstT, Math.hypot(...kq.t.map((v, j) => v - jq.t[j])));
    }
    check(`axis mirror (α ${rope.axisHalfDeg ?? 90}°)`, worst < 1e-9 && worstT < 1e-9, `${worst} ${worstT}`);
}

// 3 ── the drawn surface is the kernel's boundary
{
    const rope = { ...ROPE_DEFAULTS, lonDeg: 8, latDeg: 5, tiltDeg: 25, v0Kms: 900, axisHalfDeg: 38 };
    kernel.setRopes([rope]);
    const tS = 2 * 86400;
    const spec = ropeSpecAt(rope, rope.wKms, tS);
    check('spec carries the half-angle', spec.axisHalfDeg === 38);
    check('spec apex ≡ kernel', Math.abs(spec.dAu * AU - kernel.apexKmAt(0, tS)) < 1e-3 * AU);
    let bad = 0, tot = 0;
    for (let i = 3; i <= 37; i += 2) for (let j = 0; j < 8; j++) {
        const psi = i / 40 * 2 * Math.PI, th = j / 8 * 2 * Math.PI;
        const ax = axisCurve(spec.frame, spec.dAu, 38, psi).p;
        const sf = ropeSurfacePoint(spec, psi, th);
        const at = (f) => ax.map((a, k) => (a + f * (sf[k] - a)) * AU);
        const inside = kernel.fieldAt(tS, ...at(0.9)).count >= 1;
        const outside = kernel.fieldAt(tS, ...at(1.1)).count === 0;
        tot++; if (!(inside && outside)) bad++;
    }
    check('surface grid on the kernel boundary', bad === 0, `${bad}/${tot} off`);
    // NEGATIVE CONTROL: the circle's surface is NOT this rope's boundary.
    const circ = { ...spec, axisHalfDeg: 90 };
    let off = 0;
    for (let i = 3; i <= 37; i += 2) {
        const psi = i / 40 * 2 * Math.PI;
        const ax = axisCurve(circ.frame, circ.dAu, 90, psi).p, sf = ropeSurfacePoint(circ, psi, 0);
        const p = ax.map((a, k) => (a + 0.9 * (sf[k] - a)) * AU);
        if (kernel.fieldAt(tS, ...p).count === 0) off++;
    }
    check('control: the circle grid misses it', off > 8, `${off}`);
}

// 4 ── what it changes at an observer
{
    const run = (axisHalfDeg, obsLon) => {
        kernel.setRopes([{ ...ROPE_DEFAULTS, v0Kms: 900, tiltDeg: 0, ...(axisHalfDeg ? { axisHalfDeg } : {}) }]);
        const s = kernel.series(0, 1800, 480, { rAu: 0.99, lonDeg: obsLon, latDeg: 0 });
        let inside = 0;
        for (let i = 0; i < 480; i++) if (s.inside[i] >= 1) inside++;
        return inside;
    };
    const noseC = run(null, 0), noseN = run(30, 0);
    check('nose: both crossed', noseC > 10 && noseN > 10, `${noseC} ${noseN}`);
    const flankC = run(null, 55), flankN = run(30, 55);
    check('55° flank: narrow rope misses', flankN === 0, `${flankN}`);
    check('control: the circle reaches the 55° flank', flankC > 0, `${flankC}`);
    console.log(`MEASURE flank55_steps_circle ${flankC}`);
    console.log(`MEASURE nose_steps_circle ${noseC}`);
    console.log(`MEASURE nose_steps_30deg ${noseN}`);
}

// 5 ── the live page's mapping is opt-in
{
    const cme = { id: 'x', timeIso: '2026-12-24T00:00:00Z', speedKms: 900, latDeg: 0, lonDeg: 5, halfAngleDeg: 34, earthDirected: true };
    check('provider preset: the circle', donkiToPreset(cme).rope.axisHalfDeg === 90);
    check('provider train preset: the circle', donkiToTrainPreset([cme]).ropes.every((r) => r.axisHalfDeg === 90));
    check('page preset carries it', donkiToTrainPreset([cme], { axisFromWidth: true }).ropes[0].axisHalfDeg === 34);
    check('mapping clamps', axisHalfFromWidth(5) === AXIS_FROM_WIDTH.minDeg && axisHalfFromWidth(120) === AXIS_FROM_WIDTH.maxDeg
        && axisHalfFromWidth(NaN) === 30 && AXIS_FROM_WIDTH.verified === false);
    // The stability layer winds the same turns on the shorter axis.
    const base = { ...ROPE_DEFAULTS, v0Kms: 900 };
    const a = assessRope(base), b = assessRope({ ...base, axisHalfDeg: 90 }), c = assessRope({ ...base, axisHalfDeg: 30 });
    check('stability: circle unchanged', JSON.stringify(a) === JSON.stringify(b));
    check('stability: more twist per length when narrow', c.efolds > a.efolds, `${c.efolds} vs ${a.efolds}`);
}

// 6 ── the field lines drawn on the rope's skin follow the kernel's field
{
    const { axisArc, skinLineCoord } = await import('../js/flux-rope/axis.js');
    // Simpson-8 arc length (the shader's rule) against fine quadrature.
    for (const a of [20, 35, 60]) {
        const k = 90 / a, m = 1 - 1 / (k * k);
        for (const psi of [0.7, Math.PI, 5.1]) {
            let q = 0; const N = 4000;
            for (let i = 0; i < N; i++) { const x = (i + 0.5) * 0.5 * psi / N; q += Math.sqrt(1 - m * Math.sin(x) ** 2) * 0.5 * psi / N; }
            check(`arc length α=${a} ψ=${psi.toFixed(1)}`, Math.abs(axisArc(1, a, psi) - q) < 4e-3 * q, `${axisArc(1, a, psi)} vs ${q}`);
        }
    }
    check('arc length: whole axis = π·d·ℓ', Math.abs(axisArc(1, 35, 2 * Math.PI) - Math.PI * axisLengthFactor(35)) < 4e-3);
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const src = readFileSync(new URL('../js/flux-rope/view.js', import.meta.url), 'utf8');
    check('shader: χ = φ − hand·T·l', /float chi = nl \* \(phi - u_hand\[r\] \* u_tPerAu\[r\] \* l\);/.test(src));
    check('shader: φ from e1 = n̂ × t̂ toward n̂', /vec3 e1 = cross\(e2, tHat\);\s*float phi = atan\(dot\(rHat, e2\), dot\(rHat, e1\)\);/.test(src));
    let worst = 0, worstFlip = Infinity;
    for (const rope of [{ lonDeg: 10, latDeg: -6, tiltDeg: 25, handedness: 1 }, { lonDeg: -20, latDeg: 8, tiltDeg: -50, handedness: -1, axisHalfDeg: 35 }]) {
        kernel.setRopes([{ ...rope, v0Kms: 900, twistTurns: 6 }]);
        const tS = 2.0 * 86400, half = rope.axisHalfDeg ?? 90;
        const d = kernel.apexKmAt(0, tS), sigA = kernel.sigmaApexKmAt(0, tS);
        const frame = ropeFrame(rope.lonDeg, rope.latDeg, rope.tiltDeg);
        const T = 2 * 6 / (d * axisLengthFactor(half));
        // nearest axis parameter of a point (dense scan + refinement; independent of the shader's solve)
        const nearest = (p, guess) => {
            let lo = guess - 0.2, hi = guess + 0.2;
            for (let it = 0; it < 60; it++) {
                const a1 = lo + (hi - lo) * 0.382, a2 = lo + (hi - lo) * 0.618;
                const f = (q) => { const c = axisCurve(frame, d, half, q).p; return (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; };
                if (f(a1) < f(a2)) hi = a2; else lo = a1;
            }
            return 0.5 * (lo + hi);
        };
        for (const psi of [Math.PI - 0.5, Math.PI, Math.PI + 0.4]) for (const phi of [0.3, 1.9, -2.2]) {
            const ax = axisCurve(frame, d, half, psi);
            const sig = sigA * Math.sin(psi / 2) ** 2, s = 0.6 * sig;
            const e1 = ax.n1.map((v) => -v), e2 = frame.nHat;
            const p = [0, 1, 2].map((j) => ax.p[j] + s * (Math.cos(phi) * e1[j] + Math.sin(phi) * e2[j]));
            const B = kernel.fieldAt(tS, ...p);
            check('probe is inside the rope', B.inside);
            const bn = Math.hypot(B.bx, B.by, B.bz), bh = [B.bx / bn, B.by / bn, B.bz / bn];
            const del = 0.02 * s;
            const along = (hand) => {
                const pp = p.map((v, j) => v + del * bh[j]), pm = p.map((v, j) => v - del * bh[j]);
                const cp = skinLineCoord(frame, d, half, T, hand, pp, nearest(pp, psi)).chi;
                const cm = skinLineCoord(frame, d, half, T, hand, pm, nearest(pm, psi)).chi;
                let dc = cp - cm; dc -= 2 * Math.PI * Math.round(dc / (2 * Math.PI));
                return Math.abs(dc) / (2 * del / s);           // ÷ the change a step straight round the tube makes
            };
            // The coordinate is the kernel's field in its STRAIGHT-tube form: on a
            // bent axis a line at radius s slips by about s ÷ the bend radius
            // (nose radius d/2 on the circle, d/(1 + k²) on a §23 axis).
            const kk = 90 / half, bend = half < 90 ? d / (1 + kk * kk) : d / 2;
            const slip = along(rope.handedness);
            check('slip is bounded by the bend term', slip < 1.0 * s / bend + 0.03, `${slip} vs s/R ${s / bend}`);
            worst = Math.max(worst, slip);
            worstFlip = Math.min(worstFlip, along(-rope.handedness));
            check('B is tangent to the tube', Math.abs(dot(bh, [0, 1, 2].map((j) => (p[j] - ax.p[j]) / s))) < 0.05);
        }
    }
    check('skin lines follow the kernel field', worst < 0.4, `${worst}`);
    check('control: the other handedness crosses the field', worstFlip > 0.5, `${worstFlip}`);
    console.log(`MEASURE skin_line_slip ${worst.toFixed(4)}`);
}

console.log(`flux-rope-axis: all ${n} checks passed`);

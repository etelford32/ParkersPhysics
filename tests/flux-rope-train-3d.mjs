// flux-rope-train-3d.mjs — gate for the 3-D train view (spec §16, §19.3,
// §22; js/flux-rope/train-3d-model.js + the kernel's fr_rope_field_at /
// fr_rope_frame probes). Every check is an identity against the committed
// kernel, with a negative control where the identity could pass by luck.
//
//   node tests/flux-rope-train-3d.mjs

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadFluxRopeKernel, ROPE_DEFAULTS } from '../js/flux-rope-kernel.js';
import { ropeFrame } from '../js/flux-rope/view.js';
import * as P from '../js/flux-rope-presets.js';
import * as M from '../js/flux-rope/train-3d-model.js';
import { toScene } from '../js/flux-rope/train-3d.js';

let failures = 0;
function check(label, ok, detail = '') {
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const k = await loadFluxRopeKernel(await readFile(fileURLToPath(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url))));
const AU = 1.495978707e8;
const probe = {
    ropeField: (i, t, p) => { const r = k.ropeFieldAt(i, t, p[0], p[1], p[2]); return { b: [r.bx, r.by, r.bz], inside: r.inside }; },
    field: (t, p) => { const r = k.fieldAt(t, p[0], p[1], p[2]); return { b: [r.bx, r.by, r.bz], count: r.count, envelope: r.envelope }; },
};
const fly = (ropes, { inter = {}, merge = false, M: m = 0, stretch = true, envelope = true, body = true } = {}) => {
    k.setRopes(ropes.map((r) => ({ ...ROPE_DEFAULTS, launchOffsetS: 0, ...r })));
    k.setInteraction({ enabled: true, ...inter });
    k.setMomentum({ enabled: merge, restitution: 0 });
    k.setWakeRefresh(merge ? 3 : 0);
    k.setMergeContact(merge); k.setMergeStretch(merge && stretch);
    k.setMergeEnvelope(merge && envelope); k.setMergeBody(merge && body);
    k.setReconnection({ enabled: m > 0, rate: m });
};
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const MP = P.SCENARIOS.find((s) => s.id === 'merge-pair');
const C5 = P.SCENARIOS.find((s) => s.id === 'cascade-5');

// ── 1. The per-rope probe is the train's field, split by rope ─────────────
{
    fly(C5.interactionRopes, { inter: C5.interaction });
    const t = 40 * 3600;
    let n = 0, bad = 0, hit = 0, maxErr = 0;
    for (let s = 0; s < 6000; s++) {
        const p = [(0.2 + 1.1 * rnd()) * AU, (rnd() - 0.5) * 0.6 * AU, (rnd() - 0.5) * 0.6 * AU];
        const all = probe.field(t, p);
        let sum = [0, 0, 0], count = 0;
        for (let i = 0; i < C5.interactionRopes.length; i++) {
            const r = probe.ropeField(i, t, p);
            if (r.inside) { count++; sum = sum.map((v, c) => v + r.b[c]); }
        }
        n++;
        if (count) hit++;
        const err = Math.hypot(...sum.map((v, c) => v - all.b[c]));
        maxErr = Math.max(maxErr, err / Math.max(1, Math.hypot(...all.b)));
        if (count !== all.count || err > 1e-3 * Math.max(1, Math.hypot(...all.b))) bad++;
    }
    check('Σ over ropes of fr_rope_field_at IS fr_field_at (cascade, §16 on) — count and vector', bad === 0 && hit > 300, `${n - bad}/${n} agree, ${hit} inside a rope, worst ${maxErr.toExponential(1)}`);
    const f = k.ropeFrameOf(2), g = ropeFrame(C5.interactionRopes[2].lonDeg ?? 0, C5.interactionRopes[2].latDeg ?? 0, C5.interactionRopes[2].tiltDeg ?? 0);
    const df = Math.max(...['eDir', 'eP', 'nHat'].flatMap((key) => f[key].map((v, c) => Math.abs(v - g[key][c]))));
    check('fr_rope_frame is view.js ropeFrame when nothing deflects (§21 off)', df < 1e-12, `max |Δ| ${df.toExponential(1)}`);
    check('fr_rope_frame out of range → null', k.ropeFrameOf(9) === null);
}

// ── 2. Shells are the kernel's boundary, squeezes included ────────────────
{
    fly(MP.interactionRopes, { inter: MP.interaction, merge: true, M: 0.05 });
    const t = 60 * 3600;
    let bad = 0, n = 0, minFrac = 1, ctrlOut = 0;
    for (const i of [0, 1]) {
        const fr = k.ropeFrameOf(i), d = k.apexKmAt(i, t), s = k.sigmaApexKmAt(i, t);
        const sh = M.ropeShell(probe, i, t, fr, d, s, { nPsi: 18, nTheta: 16 });
        for (let ii = 0; ii <= sh.nPsi; ii++) {
            const psi = 0.2 + ((2 * Math.PI - 0.4) * ii) / sh.nPsi;
            const ax = M.axisAt(fr, d, psi), sig = M.freeSigma(s, psi);
            for (let j = 0; j < sh.nTheta; j++) {
                const v = ii * (sh.nTheta + 1) + j, rr = sh.radius[v];
                const th = (2 * Math.PI * j) / sh.nTheta;
                const dir = [0, 1, 2].map((c) => ax.rIn[c] * Math.cos(th) + ax.n[c] * Math.sin(th));
                const at = (f) => ax.a.map((x, c) => x + dir[c] * f * rr * sig);
                n++;
                if (!probe.ropeField(i, t, at(0.995)).inside || probe.ropeField(i, t, at(1.005)).inside) bad++;
                minFrac = Math.min(minFrac, rr);
                // Control: the free tube (radius 1) is NOT the boundary where pressed.
                if (rr < 0.97 && !probe.ropeField(i, t, ax.a.map((x, c) => x + dir[c] * 0.985 * sig)).inside) ctrlOut++;
            }
        }
    }
    check('every shell vertex sits on the kernel boundary (0.995 inside, 1.005 outside) — merge-pair, squeezed + peeled', bad === 0, `${n - bad}/${n}, smallest ${(100 * minFrac).toFixed(1)} % of the free radius`);
    check('…control: the free analytic tube is outside the rope where the kernel pressed it', minFrac < 0.9 && ctrlOut > 5, `${ctrlOut} vertices`);
    fly([P.ST_PATRICK_FIT.rope], {});
    const fr = k.ropeFrameOf(0), d = k.apexKmAt(0, 40 * 3600), s = k.sigmaApexKmAt(0, 40 * 3600);
    const sh = M.ropeShell(probe, 0, 40 * 3600, fr, d, s, { nPsi: 12, nTheta: 12 });
    const dev = Math.max(...Array.from(sh.radius, (x) => Math.abs(x - 1)));
    check('a lone rope with no distortion: the shell is the free tube σ(ψ) = σ·sin²(ψ/2)', dev < 2e-4 && sh.capped === 0 && sh.empty === 0, `max |r − 1| ${dev.toExponential(1)}`);
}

// ── 3. Field lines are the kernel's field: Gold–Hoyle winds τ uniformly ───
{
    // Gold–Hoyle twist is uniform: B_φ/(s B_axial) = T = 2τ/d, so every line
    // winds the same τ turns over the full axis (ψ 0 → 2π) whatever its radius.
    const rope = { ...P.ST_PATRICK_FIT.rope, profile: 'gold-hoyle', frontC: 0, pancakeA: 1 };
    fly([rope], {});
    const t = 40 * 3600, fr = k.ropeFrameOf(0), d = k.apexKmAt(0, t), s = k.sigmaApexKmAt(0, t);
    const lines = M.ropeLines(probe, 0, t, fr, d, s, { stepKm: 0.01 * s, maxSteps: 6000 });
    const perTurn = lines.slice(1).map((l) => M.windingRate(l.points, fr, d));
    // Per-line rates are read from each line's own ψ span; the two outer
    // lines that leave early through the tapering wall carry a partial-turn
    // error (measured 7 %), so the rule is the median within 2 %, every line
    // within 10 %.
    const tau = rope.twistTurns * (rope.handedness ?? 1);
    const rel = perTurn.map((x) => x / tau).sort((a, b) => a - b);
    const med = rel[Math.floor(rel.length / 2)];
    check('Gold–Hoyle: traced lines wind τ turns per full axis at every radius (uniform twist)',
        Math.abs(med - 1) < 0.02 && rel.every((x) => Math.abs(x - 1) < 0.1), `τ = ${tau}, lines ${perTurn.map((x) => x.toFixed(2)).join(' ')}`);
    let inside = 0, tot = 0;
    for (const l of lines) for (const p of l.points) { tot++; inside += probe.ropeField(0, t, p).inside; }
    check('…every traced point is inside the rope', inside === tot, `${inside}/${tot}`);
    // Control: Lundquist's twist is NOT uniform — the inner lines wind less.
    fly([{ ...rope, profile: 'lundquist' }], {});
    const L2 = M.ropeLines(probe, 0, t, fr, d, s, { stepKm: 0.01 * s, maxSteps: 6000, fracs: [0.3, 0.9], nTheta: 2 });
    const w = L2.slice(1).map((l) => Math.abs(M.lineWinding(l.points, fr, d)));
    check('…control: Lundquist (non-uniform twist) — the lines do NOT wind τ, and the outer winds more than the inner', w[1] > 1.3 * w[0] && w[3] > 1.3 * w[2] && w.every((x) => Math.abs(x / Math.abs(tau) - 1) > 0.1), w.map((x) => x.toFixed(2)).join(' '));
    // Handedness: a left-handed rope's lines wind the other way.
    fly([{ ...rope, handedness: -(rope.handedness ?? 1) }], {});
    const L3 = M.ropeLines(probe, 0, t, fr, d, s, { stepKm: 0.01 * s, maxSteps: 6000, fracs: [0.6], nTheta: 2 });
    check('…the opposite handedness winds the opposite way', L3.slice(1).every((l) => Math.sign(M.lineWinding(l.points, fr, d)) === -Math.sign(tau)));
}

// ── 4. The shared envelope's lines are closed rings round both ropes ──────
{
    fly(MP.interactionRopes, { inter: MP.interaction, merge: true, M: 0.05 });
    const t = 60 * 3600, fr = k.ropeFrameOf(0), d = k.apexKmAt(0, t), s = k.sigmaApexKmAt(0, t);
    const env = k.envelopeAt(1, t);
    const ls = M.sleeveLines(probe, t, fr, d, s, { deltaKm: env.delta });
    const closed = ls.filter((l) => l.closed);
    let inEnv = 0, tot = 0;
    for (const l of ls) for (const p of l.points) { tot++; inEnv += probe.field(t, p).envelope; }
    check('merge-pair: every traced sleeve line closes on itself (the cone fix — 0 did before)', ls.length >= 10 && closed.length === ls.length, `${closed.length}/${ls.length}`);
    check('…and never leaves the sleeve', inEnv === tot, `${inEnv}/${tot}`);
    // A ring encloses BOTH ropes: its winding number round each rope's axis
    // point in the ring's own cross-section is ±1.
    const encl = closed.filter((l) => {
        const c = l.points.reduce((a, p) => a.map((v, j) => v + p[j] / l.points.length), [0, 0, 0]);
        const u = c[0] * fr.eDir[0] + c[1] * fr.eDir[1] + c[2] * fr.eDir[2], w = c[0] * fr.eP[0] + c[1] * fr.eP[1] + c[2] * fr.eP[2];
        let psi = Math.atan2(w, -(u - d / 2)); if (psi < 0) psi += 2 * Math.PI;
        return [0, 1].every((i) => {
            const ax = M.axisAt(fr, k.apexKmAt(i, t), psi);
            let tot2 = 0, prev = null;
            for (const p of l.points) {
                const q = p.map((v, j) => v - ax.a[j]);
                const a = Math.atan2(q[0] * ax.n[0] + q[1] * ax.n[1] + q[2] * ax.n[2], q[0] * ax.rIn[0] + q[1] * ax.rIn[1] + q[2] * ax.rIn[2]);
                if (prev !== null) { let dA = a - prev; if (dA > Math.PI) dA -= 2 * Math.PI; if (dA < -Math.PI) dA += 2 * Math.PI; tot2 += dA; }
                prev = a;
            }
            return Math.abs(Math.abs(tot2) / (2 * Math.PI) - 1) < 0.05;
        });
    });
    check('…each ring goes once round BOTH ropes (winding number 1 about each axis)', encl.length === closed.length, `${encl.length}/${closed.length}`);
    fly(MP.interactionRopes, { inter: MP.interaction, merge: true, M: 0.05, envelope: false });
    check('…control: envelope off — no sleeve to seed', M.sleeveSeeds(probe, t, fr, d, s).length === 0);
}

// ── 5. The kink overlay and the frame join ────────────────────────────────
{
    const fr = ropeFrame(10, 5, 30), d = 0.8 * AU, s = 0.09 * AU;
    const g = M.kinkGeometry(fr, d, s, { m: 1, eps: 0.2, kTilde: -1.3 });
    let worst = 0;
    g.lines[0].forEach((p, i, a) => {
        const psi = (i / (a.length - 1)) * 2 * Math.PI;
        const off = Math.hypot(...p.map((v, c) => v - M.axisAt(fr, d, psi).a[c]));
        worst = Math.max(worst, Math.abs(off - 0.2 * M.freeSigma(s, psi)) / s);
    });
    check('kinked axis: displaced ε σ(ψ) from the axis (the kernel taper), |k̃|d/2σ turns', worst < 1e-9 && Math.abs(g.turns - 1.3 * d / (2 * s)) < 1e-12, `${g.turns.toFixed(2)} turns`);
    const g2 = M.kinkGeometry(fr, d, s, { m: 2, eps: 0.1, kTilde: -2, rPeak: 0.44 });
    check('m = 2: rings on the r = rPeak σ surface (the axis stays put)', g2.kind === 'rings' && g2.lines.length === 12);
    // toScene is a ROTATION (det +1): a mirror would flip every rope's handedness.
    const e = [[AU, 0, 0], [0, AU, 0], [0, 0, AU]].map(toScene);
    const det = e[0][0] * (e[1][1] * e[2][2] - e[1][2] * e[2][1]) - e[0][1] * (e[1][0] * e[2][2] - e[1][2] * e[2][0]) + e[0][2] * (e[1][0] * e[2][1] - e[1][1] * e[2][0]);
    check('heliocentric → three.js is a rotation (det +1), so handedness is drawn as it is', Math.abs(det - 1) < 1e-12, `det ${det}`);
}

if (failures) { console.error(`\n${failures} FAILED`); process.exit(1); }
console.log('\nall flux-rope 3-D train checks passed');

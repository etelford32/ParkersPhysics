// flux-rope-train-health.mjs — gate for "many ropes" (spec §16 + §19,
// 2026-12-13): where a CME train stays inside the model, and the two kernel
// fixes that measuring it found.
//
//   node tests/flux-rope-train-health.mjs
//
// Measured on synthetic cascades of 2–6 Earth-directed ropes before the
// fixes: (1) with §16 as fitted, a follower passed clean through its leader
// and the leader's rear stayed squeezed at the cap AFTER the follower was in
// front (rear_c 0.71 for the rest of the run); (2) with §19 momentum on, a
// strike on a rope that had already merged moved that rope alone, so it
// flew through the rope it had merged with (3 pass-throughs on a 5-rope
// cascade). The Rust gates carry the negative controls for both kernel
// fixes (cargo test: rear_compression_ends_when_the_follower_passes_through,
// a_pile_up_moves_as_one_body); this gate holds the COMMITTED binary to
// them and pins the health module's numbers.

import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { ropeFrame, envelopeSdf, envelopeChainSdf } from '../js/flux-rope/view.js';
import { fileURLToPath } from 'node:url';
import { loadFluxRopeKernel, ROPE_DEFAULTS } from '../js/flux-rope-kernel.js';
import * as H from '../js/flux-rope-train-health.js';
import * as S from '../js/flux-rope-stability.js';
import * as P from '../js/flux-rope-presets.js';

let failures = 0;
function check(label, ok, detail = '') {
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const k = await loadFluxRopeKernel(await readFile(fileURLToPath(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url))));
const C5 = P.SCENARIOS.find((s) => s.id === 'cascade-5');
const fly = (ropes, { inter = {}, pile = false, restitution = 0, enabled = true, merge = false, M = 0, stretch = false, envelope = false, body = false } = {}) => {
    k.setRopes(ropes);
    k.setInteraction({ enabled, ...inter });
    k.setMomentum({ enabled: pile || merge, restitution });
    k.setWakeRefresh(pile || merge ? 3 : 0);
    k.setMergeContact(merge);
    k.setMergeStretch(stretch);
    k.setMergeEnvelope(envelope);
    k.setMergeBody(body);
    k.setReconnection({ enabled: M > 0, rate: M });
    return H.trainHealth(k, { requested: ropes.length, frozenWake: !(pile || merge), restitution, reconM: M, stretch, envelope });
};

// ── 1. A fitted two-rope train stays inside the model ────────────────────
{
    const G = P.GANNON_FIT;
    const h = fly(G.interactionRopes, { inter: G.interaction });
    const p = h.pairs[0];
    check('Gannon: rope 2 reaches rope 1’s rear and stays behind it (no pass before 1.1 AU)',
        h.pairs.length === 1 && p.contactS != null && p.passS == null && h.ropes.every((r) => r.validUntilS == null),
        `contact +${(p.contactS / 3600).toFixed(1)} h`);
    check('Gannon: no two ropes are ever summed at L1', h.l1.overlapSteps === 0);
    check('Gannon: the frozen wake runs ahead of the leader (measured 144 km/s) and is flagged',
        Math.abs(p.staleWakeKms - 144) < 5 && h.flags.some((f) => f.kind === 'stale'), `${p.staleWakeKms.toFixed(0)} km/s`);
    check('Gannon: the leader’s squeeze reaches the cap (measured 14 h at ≥ 90 %)',
        p.squeezeMax > 0.675 && Math.abs(p.saturatedS / 3600 - 14) < 2, `${(p.saturatedS / 3600).toFixed(1)} h`);
}

// ── 2. The cascade, as fitted: followers pass through ────────────────────
{
    const h = fly(C5.interactionRopes);
    const passes = h.pairs.filter((p) => p.passS != null);
    check('cascade as fitted: three followers pass through the rope ahead before 1.15 AU',
        passes.length === 3 && passes.map((p) => p.follower).join() === '1,2,3',
        passes.map((p) => `${p.follower + 1}→${p.leader + 1} +${(p.passS / 3600).toFixed(0)} h`).join(', '));
    check('cascade as fitted: pass times pinned (33 / 49 / 58 h)',
        passes.every((p, j) => Math.abs(p.passS / 3600 - [33, 49, 58][j]) < 1.5));
    // At the pass the two apexes are level (interpolated crossing).
    const { tS, ropes } = h.sample;
    const lvl = Math.max(...passes.map((p) => {
        const f = (t) => k.apexKmAt(p.follower, t) - k.apexKmAt(p.leader, t);
        return Math.abs(f(p.passS)) / H.AU_KM;
    }));
    check('the pass is where the apexes are level (≤ 0.002 AU)', lvl < 2e-3, `${lvl.toExponential(1)} AU`);
    // THE KERNEL FIX: no squeeze on a leader once its follower is ahead.
    let after = 0;
    for (const p of passes) {
        const L = ropes[p.leader];
        for (let j = 0; j < tS.length; j++) if (tS[j] > p.passS + 900) after = Math.max(after, L.rc[j]);
    }
    check('no rear squeeze survives a pass-through (the leader’s rear_c is 0 once the follower is ahead)',
        after === 0, `max after the pass ${after}`);
    check('a rope’s trust horizon is its first pass', h.ropes[0].validUntilS === passes[0].passS
        && h.ropes[1].validUntilS === passes[0].passS && h.ropes[4].validUntilS == null);
    check('cascade as fitted: a third of L1’s in-rope time is two ropes summed (measured 33 %)',
        Math.abs(h.l1.overlapFrac - 0.33) < 0.03, `${(100 * h.l1.overlapFrac).toFixed(1)} %`);
    const T = S.assessTrain(k, C5.interactionRopes);
    const g0 = H.growthBeyond(T[0].train.track, h.ropes[0].validUntilS);
    check('rope 1: a quarter of its kink growth comes after the pass (measured 26 %)',
        Math.abs(g0.share - 0.26) < 0.03 && Math.abs(g0.before + g0.after - T[0].train.efolds) < 1e-12,
        `${(100 * g0.share).toFixed(1)} %`);
}

// ── 3. The cascade with pile-ups: one body, nobody passes ────────────────
{
    const h = fly(C5.interactionRopes, { pile: true });
    check('with §19 momentum (ε = 0): every follower merges and none passes',
        h.pairs.every((p) => p.mergedS != null && p.passS == null) && h.flags.every((f) => f.kind !== 'pass'),
        h.pairs.map((p) => `+${(p.mergedS / 3600).toFixed(0)} h`).join(', '));
    // Order is kept to the end of the sample for every rope in the plot.
    const { tS, ropes } = h.sample;
    let swaps = 0;
    for (let j = 0; j < tS.length; j++) {
        for (let i = 1; i < ropes.length; i++) {
            const a = ropes[i - 1].d[j], b = ropes[i].d[j];
            if (Number.isFinite(a) && Number.isFinite(b) && a < 1.5 && b > a) swaps++;
        }
    }
    check('…and the train keeps its order (no rope ahead of the one launched before it)', swaps === 0, `${swaps} swaps`);
    // After the last strike the whole cascade moves at one speed.
    const t = Math.max(...h.pairs.map((p) => p.mergedS)) + 3 * 3600;
    const v = ropes.map((_, i) => k.apexVKmsAt(i, t));
    check('after the last strike the five fly at one speed (a single body)',
        Math.max(...v) - Math.min(...v) < 1e-6, v.map((x) => x.toFixed(1)).join(' '));
    // NEGATIVE CONTROL: with ε > 0 nothing merges, so ropes can pass again.
    const he = fly(C5.interactionRopes, { pile: true, restitution: 0.6 });
    check('NEGATIVE CONTROL: with ε = 0.6 the ropes bounce, nothing merges, and a follower can pass again',
        he.pairs.every((p) => p.mergedS == null) && he.pairs.some((p) => p.struckS != null)
        && he.pairs.some((p) => p.passS != null),
        he.pairs.map((p) => `${p.follower + 1}: struck ${p.struckS && (p.struckS / 3600).toFixed(0)} pass ${p.passS && (p.passS / 3600).toFixed(0)}`).join(', '));
}

// ── 4. More ropes than the engine flies, and interaction off ─────────────
{
    const casc = Array.from({ length: 8 }, (_, i) => ({ ...ROPE_DEFAULTS, v0Kms: 700 + 200 * i, launchOffsetS: i * 6 * 3600 }));
    const h = fly(casc);
    const T = S.assessTrain(k, casc);
    check('8 ropes asked: the engine flies its cap and the health says how many were dropped',
        h.flown === k.maxRopes && h.dropped === 8 - k.maxRopes && h.flags[0].kind === 'dropped', `${h.flown} flown, ${h.dropped} dropped`);
    check('assessTrain returns only the flown ropes (no NaN trajectories for the dropped ones)',
        T.length === k.maxRopes && T.every((x) => Number.isFinite(x.train.efolds)));
    const off = fly(C5.interactionRopes, { enabled: false });
    check('interaction off: no pairs, nothing to flag but the L1 sum', off.pairs.length === 0
        && off.flags.every((f) => f.kind === 'overlap'));
}

// ── 5. growthBeyond identities ───────────────────────────────────────────
{
    const a = S.assessRope(C5.interactionRopes[0]);
    const tr = a.track.map((e) => ({ ...e, tTrain: e.t }));
    const none = H.growthBeyond(tr, null), all = H.growthBeyond(tr, 0);
    const mid = tr[Math.floor(tr.length / 2)];
    const atMid = H.growthBeyond(tr, mid.tTrain);
    check('growthBeyond: no horizon → nothing after; horizon at 0 → everything after',
        none.share === 0 && Math.abs(all.share - 1) < 1e-12);
    check('growthBeyond at a track point returns that point’s N exactly', Math.abs(atMid.before - mid.N) < 1e-12);
}

// ── 6. Merging (§19.3): contact squeeze + interface reconnection ─────────
// The Rust gates hold the physics (cargo test: the_shear_at_the_interface_…,
// the_sheet_takes_the_same_flux_…, merged_ropes_touch_…, pressing_merged_…,
// each with a negative control); this holds the COMMITTED binary and the
// health/flags to them, on the page's own scenario.
{
    const MP = P.SCENARIOS.find((s) => s.id === 'merge-pair');
    check('the interface Alfvén speed uses the stability layer’s density law (one law, two copies pinned)',
        k.reconDensity().n1AuCm3 === S.DENSITY.n1AuCm3 && k.reconDensity().exponent === S.DENSITY.exponent,
        JSON.stringify(k.reconDensity()));
    const sum = fly(MP.interactionRopes, { pile: true });
    check('pile-ups alone: the merged pair overlaps at L1 and is summed (the negative control)',
        sum.pairs[0].mergedS != null && sum.pairs[0].recon == null && sum.l1.overlapFrac > 0.3,
        `overlap ${sum.l1.overlapFrac.toFixed(2)}`);
    const pressed = fly(MP.interactionRopes, { merge: true });
    check('merging, M = 0: pressed until they touch — no L1 overlap, nothing reconnected',
        pressed.l1.overlapFrac === 0 && pressed.pairs[0].recon.leaderPress > 0
        && pressed.pairs[0].recon.leaderRear === 0 && !Number.isFinite(pressed.pairs[0].recon.shearDeg),
        `squeeze ${pressed.pairs[0].recon.leaderPress.toFixed(2)} / ${pressed.pairs[0].recon.followerPress.toFixed(2)}`);
    check('the weaker field gives way more (leader 20 nT vs follower 24 nT at 1 AU)',
        pressed.pairs[0].recon.leaderPress > pressed.pairs[0].recon.followerPress);
    const m = fly(MP.interactionRopes, { merge: true, M: 0.05 });
    const r = m.pairs[0].recon;
    check('turned-over axis + opposite chirality: the fields meet almost head-on', r.shearDeg > 170, `${r.shearDeg.toFixed(1)}°`);
    check('…and the interface reconnects, the weaker leader losing more', r.leaderRear > r.followerFront && r.followerFront > 0.1,
        `${(100 * r.leaderRear).toFixed(0)} % / ${(100 * r.followerFront).toFixed(0)} %`);
    check('the flag says so', m.flags.some((f) => f.kind === 'reconnect' && /reconnects \(M = 0\.05\)/.test(f.text)));
    const fast = fly(MP.interactionRopes, { merge: true, M: 0.1 });
    check('a faster rate reconnects more', fast.pairs[0].recon.leaderRear > r.leaderRear);
    // Turn the follower's axis back (tilt 0) keeping its opposite chirality:
    // same axis, opposite chirality ⇒ the poloidal fields at the interface
    // run PARALLEL (and at the Gold–Hoyle edge so do the axial ones).
    const par = fly(MP.interactionRopes.map((x, i) => (i ? { ...x, tiltDeg: 0 } : x)), { merge: true, M: 0.05 });
    check('turn the follower’s axis back: the fields meet nearly parallel and it reconnects only weakly',
        par.pairs[0].recon.shearDeg < H.LOW_SHEAR_DEG && par.pairs[0].recon.leaderRear < 0.25 * r.leaderRear
        && par.flags.some((f) => /only weakly/.test(f.text)), `${par.pairs[0].recon.shearDeg.toFixed(1)}°`);
    // L1 consequence: the sum CANCELS opposite fields in the overlap; pressed
    // ropes keep (and compress) them.
    const peak = () => {
        const s = k.series(0, 600, 1440);
        let bt = 0;
        for (let i = 0; i < s.inside.length; i++) if (s.inside[i] >= 1) bt = Math.max(bt, Math.hypot(s.bx[i], s.by[i], s.bz[i]));
        return bt;
    };
    fly(MP.interactionRopes, { pile: true });
    const btSum = peak();
    fly(MP.interactionRopes, { merge: true });
    const btPressed = peak();
    fly(MP.interactionRopes, { merge: true, M: 0.1 });
    const btRecon = peak();
    check('L1 |B| peak: summed (opposite fields cancel) < reconnected < pressed',
        btSum < btRecon && btRecon < btPressed, `${btSum.toFixed(1)} < ${btRecon.toFixed(1)} < ${btPressed.toFixed(1)} nT`);
    // Fitted physics is untouched by the new switches being OFF.
    const fitted = fly(C5.interactionRopes);
    check('merging off (as fitted): no erosion, no squeeze anywhere',
        [0, 1, 2, 3, 4].every((i) => k.erosionAt(i, 3 * 86400).rear === 0 && k.pressAt(i, 3 * 86400).rear === 0)
        && fitted.pairs.every((p) => p.recon == null));
}

// ── 7. The merged body stretches as it expands (spec §19.3) ───────────────
// Co-moving members (the old law, the negative control) are pressed to the
// cap and overlap again on the cascade; a homologously stretching body is
// never capped, spreads in time at L1, and conserves momentum at each merge.
{
    const co = fly(C5.interactionRopes, { merge: true });
    const coCapped = [1, 2, 3, 4].filter((i) => Number.isFinite(k.pairPressCappedS(i))).length;
    check('co-moving cascade (the control): every merged interface hits the squeeze cap (past 1.1 AU)', coCapped === 4, `${coCapped} capped`);
    const span = (h) => { const s = k.series(0, 600, 1440); let a = null, b = null;
        for (let i = 0; i < s.inside.length; i++) if (s.inside[i] >= 1) { if (a == null) a = i; b = i; }
        return (b - a) / 6; };
    const spanCo = span(co);
    const st = fly(C5.interactionRopes, { merge: true, stretch: true });
    const spanSt = span(st);
    check('stretched cascade: no interface is ever capped (20-day track)', [1, 2, 3, 4].every((i) => !Number.isFinite(k.pairPressCappedS(i)))
        && !st.flags.some((f) => f.kind === 'press-cap'));
    const lam = [0, 1, 2, 3, 4].map((i) => k.stretchOf(i));
    check('members ride at fixed, ordered shares of the body (front > 1 > back)',
        lam.every((x, i) => i === 0 || x < lam[i - 1]) && lam[0] > 1 && lam[4] < 1, lam.map((x) => x.toFixed(3)).join(', '));
    // Homologous: d_i/d_j is constant after the last merge.
    const tl = Math.max(...[1, 2, 3, 4].map((i) => k.pairContactS(i))) + 60;
    const ratio = (t) => k.apexKmAt(0, t) / k.apexKmAt(4, t);
    check('…held exactly after the last merge (homologous expansion)',
        Math.abs(ratio(tl + 86400) / ratio(tl) - 1) < 1e-9 && Math.abs(ratio(tl + 4 * 86400) / ratio(tl) - 1) < 1e-9);
    check('the body takes longer to cross L1 than the co-moving one', spanSt > spanCo + 12, `${spanSt.toFixed(1)} h vs ${spanCo.toFixed(1)} h`);
    // Momentum (σ₁AU² masses) is exact across every merge.
    const R = C5.interactionRopes;
    let worst = 0;
    for (const j of [1, 2, 3, 4]) {
        const tc = k.pairContactS(j);
        let p0 = 0, p1 = 0;
        for (let i = 0; i < R.length; i++) {
            const a = k.apexVKmsAt(i, tc - 1e-3), b = k.apexVKmsAt(i, tc + 1e-3);
            if (!(a > 0)) continue;
            p0 += R[i].sigma1AuAu ** 2 * a; p1 += R[i].sigma1AuAu ** 2 * b;
        }
        worst = Math.max(worst, Math.abs(p1 / p0 - 1));
    }
    check('momentum is conserved at every merge', worst < 1e-6, `worst ${worst.toExponential(1)}`);
    check('the flag says the body expands as a whole', st.flags.some((f) => /expands as a whole/.test(f.text)));
    fly(C5.interactionRopes, { merge: true });
    check('stretch off: every member’s stretch is 1 (bit-identical to the co-moving law)',
        [0, 1, 2, 3, 4].every((i) => k.stretchOf(i) === 1));
}

// ── 8. The reconnected flux becomes a shared envelope (spec §19.3.2) ──────
// The Rust gates hold the physics (flux across the sleeve = ψ, the sense
// round both ropes, the expansion law — each with a negative control); this
// holds the COMMITTED binary, the probes and the flags to them.
{
    const MP = P.SCENARIOS.find((s) => s.id === 'merge-pair');
    const AU = 1.495978707e8;
    const on = fly(MP.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: true });
    const pair = on.pairs.find((p) => p.recon);
    const tc = k.pairContactS(1), t = tc + 30 * 3600;
    const e = k.envelopeAt(1, t);
    check('a reconnecting merged pair holds a shared envelope', e.psi > 0 && e.b > 0 && e.delta > 0,
        `ψ ${e.psi.toExponential(2)} nT·km, B ${e.b.toFixed(1)} nT, δ ${(e.delta / AU).toFixed(4)} AU`);
    check('B·δ = ψ (flux per unit length)', Math.abs(e.b * e.delta / e.psi - 1) < 1e-9);
    check('the health record and the flag carry it', !!pair?.recon?.envelope && on.flags.some((f) => f.kind === 'envelope' && /shared envelope/.test(f.text)),
        pair?.recon?.envelope ? `${(100 * pair.recon.envelope.frac).toFixed(1)} % of the radius at 1.1 AU` : 'none');
    // Sample a line out of the leader's front pole along its launch direction.
    const lon = (MP.interactionRopes[0].lonDeg ?? 0) * Math.PI / 180, lat = (MP.interactionRopes[0].latDeg ?? 0) * Math.PI / 180;
    const dir = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
    const d0 = k.apexKmAt(0, t), s0 = k.sigmaApexKmAt(0, t);
    let flux = 0, hits = 0, inRope = 0;
    const N = 4000, L = s0, ds = L / N;
    for (let q = 0; q < N; q++) {
        const r = d0 + 0.5 * s0 + (q + 0.5) * ds;
        const f = k.fieldAt(t, dir[0] * r, dir[1] * r, dir[2] * r);
        if (f.envelope) { hits++; flux += Math.hypot(f.bx, f.by, f.bz) * ds; if (f.count) inRope++; }
    }
    check('fieldAt: the sleeve outside the leader carries ψ (± f32)', hits > 20 && inRope === 0 && Math.abs(flux / e.psi - 1) < 0.02,
        `${hits} samples, ∫B ds / ψ = ${(flux / e.psi).toFixed(4)}`);
    fly(MP.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: false });
    const off = k.envelopeAt(1, t);
    let offField = 0;
    for (let q = 0; q < N; q += 7) {
        const r = d0 + 0.5 * s0 + (q + 0.5) * ds;
        const f = k.fieldAt(t, dir[0] * r, dir[1] * r, dir[2] * r);
        if (!f.count && (f.envelope || Math.hypot(f.bx, f.by, f.bz) > 0)) offField++;
    }
    const offH = fly(MP.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: false });
    check('envelope off (the control): no sleeve, no field outside the ropes', off.psi === 0 && offField === 0);
    check('…and the flag says the reconnected flux leaves', offH.flags.some((f) => f.kind === 'envelope' && f.level === 'info'));
    fly(MP.interactionRopes, { merge: true, stretch: true, M: 0, envelope: true });
    check('nothing reconnected (M = 0): no envelope even with it on', k.envelopeAt(1, t).psi === 0);
}

// ── 9. The 3-D view draws the sleeve where the kernel has it ──────────────
// view.js's shader envSdf has a line-for-line JS twin (envelopeSdf); the
// GLSL is held to the twin by source text and the twin to the kernel's own
// fieldAt().envelope at random points round the merged pair. Control: the
// two ropes' radii swapped disagrees.
{
    const MP = P.SCENARIOS.find((s) => s.id === 'merge-pair');
    fly(MP.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: true });
    const t = k.pairContactS(1) + 30 * 3600;
    const e = k.envelopeAt(1, t);
    const lead = k.ropeLeader(1);
    const R0 = MP.interactionRopes[lead];
    const frame = ropeFrame(R0.lonDeg, R0.latDeg, R0.tiltDeg);
    const dI = k.apexKmAt(lead, t), sI = k.sigmaApexKmAt(lead, t);
    const dJ = k.apexKmAt(1, t), sJ = k.sigmaApexKmAt(1, t);
    const sMax = Math.max(sI, sJ);
    // Deterministic sampler (mulberry32).
    let seed = 20261213;
    const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed);
        x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
    let n = 0, agree = 0, inside = 0, ctlAgree = 0;
    for (let q = 0; q < 6000; q++) {
        const psi = 0.3 + rnd() * (2 * Math.PI - 0.6);
        const half = dI / 2, taper = Math.sin(psi / 2) ** 2;
        const c = [0, 1, 2].map((i) => half * (1 - Math.cos(psi)) * frame.eDir[i] + half * Math.sin(psi) * frame.eP[i]);
        const tHat = [0, 1, 2].map((i) => Math.sin(psi) * frame.eDir[i] + Math.cos(psi) * frame.eP[i]);
        const out = [0, 1, 2].map((i) => c[i] / Math.max(Math.hypot(...c), 1e-9));
        const ang = rnd() * 2 * Math.PI;
        const rr = (0.6 + 1.0 * rnd()) * sMax * taper + (dI - dJ) * taper * (rnd() < 0.5 ? 0 : -0.5);
        const o = [0, 1, 2].map((i) => Math.cos(ang) * out[i] + Math.sin(ang) * frame.nHat[i]);
        const ot = o[0] * tHat[0] + o[1] * tHat[1] + o[2] * tHat[2];
        const p = [0, 1, 2].map((i) => c[i] + rr * (o[i] - ot * tHat[i]));
        const f = k.fieldAt(t, p[0], p[1], p[2]);
        if (f.count) continue;
        n++;
        const mine = envelopeSdf(frame, dI, sI, dJ, sJ, e.delta, p) < 0;
        if (mine === f.envelope) agree++;
        if (f.envelope) inside++;
        // Control: the two ropes' radii swapped (each circle drawn at the other's σ).
        const ctl = envelopeSdf(frame, dI, sJ, dJ, sI, e.delta, p) < 0;
        if (ctl === f.envelope) ctlAgree++;
    }
    check('the 3-D view\'s sleeve test agrees with the kernel point by point', inside > 40 && agree / n > 0.995,
        `${agree}/${n} agree, ${inside} inside the sleeve`);
    check('…control: the two ropes\' radii swapped disagrees', ctlAgree / n < agree / n - 0.01,
        `${ctlAgree}/${n}`);
    const src = readFileSync(new URL('../js/flux-rope/view.js', import.meta.url), 'utf8');
    const glsl = src.slice(src.indexOf('float envSdf('), src.indexOf('// Distance from the ray to a point'));
    const lines = ['float tt = l2 > 1e-12 ? clamp(dot(p - nJ, seg) / l2, 0.0, 1.0) : 0.5;',
        'float rIn = rJ + tt * (rI - rJ);', 'float taper = tapJ + tt * (tapI - tapJ);',
        'float delta = u_envDelta[j] * taper;',
        'if (dist < rIn) return rIn - dist;',
        'if (dist - rIn < bestGap) { bestGap = dist - rIn; best = max(rIn - dist, dist - (rIn + delta)); bOff = off; bT = tI + tJ; bSeg = seg; bTt = tt; bDr = rI - rJ; }',
        'bodyCircle(i, u_dAu[nI_], u_sigApexAu[nI_], p, nI, rI, tI, tapI, okI, psiI);',
        'bodyCircle(i, u_dAu[c], u_sigApexAu[c], p, nJ, rJ, tJ, tapJ, okJ, psiJ);'];
    const missing = lines.filter((l) => !glsl.includes(l));
    check('the GLSL envSdf carries the twin\'s lines (front member\'s frame for every circle, walked rear → front)', missing.length === 0, missing.join(' | '));
}

// ── 10. Three or more merged ropes are ONE structure (spec §19.3.3) ─────
// With the envelope on and "one structure" on, ropes linked by reconnected
// interfaces into a body of ≥ 3 share ONE sleeve round the whole chain,
// carrying the SIGNED sum of the pairs' reconnected flux. A two-rope body is
// the pair sleeve bit for bit (the cargo gate carries the field identity;
// here the committed binary's series).
{
    const MP = P.SCENARIOS.find((s) => s.id === 'merge-pair');
    fly(MP.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: true, body: false });
    const a = k.series(0, 600, 1440);
    fly(MP.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: true, body: true });
    const b = k.series(0, 600, 1440);
    const same = ['bx', 'by', 'bz'].every((c) => a[c].every((v, q) => Object.is(v, b[c][q])));
    check('a two-rope train: one structure on changes nothing at L1 (bit for bit)', same);
    const off = fly(C5.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: true, body: false });
    const on = fly(C5.interactionRopes, { merge: true, stretch: true, M: 0.05, envelope: true, body: true });
    check('cascade, one structure off: no body, one envelope line per reconnected pair',
        off.bodies.length === 0 && off.flags.filter((f) => f.kind === 'envelope' && f.level === 'ok').length >= 3);
    const B = on.bodies[0];
    check('cascade, one structure on: all five ropes are one body, its sleeve on the rear-most member',
        on.bodies.length === 1 && B.members.join() === '0,1,2,3,4' && B.tail === B.members[B.members.length - 1]
            && on.flags.some((f) => f.kind === 'body') && !on.flags.some((f) => f.kind === 'envelope' && f.level === 'ok'),
        B ? `formed +${(B.formedS / 3600).toFixed(0)} h` : 'no body');
    // Chirality alternates down the cascade (+ − + − +), so each pair sleeve
    // circulates opposite to the next: the body keeps the NET, a fraction.
    check('cascade: alternating chirality — the one sleeve carries a fraction of the pairs’ flux (measured < 25 %)',
        B && B.netShare < 0.25 && B.netShare > 0, B ? `${(100 * B.netShare).toFixed(1)} %` : '');
    // Reconstruct ψ_net from the pair tracks the body was summed from.
    const tB = B.atS;
    const H = C5.interactionRopes.map((r) => r.handedness);
    k.setMergeBody(false);
    let net = 0;
    for (const j of B.members) {
        const L = k.ropeLeader(j);
        if (L >= 0 && B.members.includes(L)) net += k.envelopeAt(j, tB).psi * H[L] * H[B.members[0]];
    }
    k.setMergeBody(true);
    check('ψ_net is the signed sum of the pairs’ own reconnected flux (in the front rope’s sense)',
        Math.abs(B.psi / net - 1) < 1e-4, `${B.psi.toExponential(3)} vs ${net.toExponential(3)}`);
    // The 3-D view: envelopeChainSdf (the twin of the GLSL chain walk) agrees
    // with the kernel's fieldAt().envelope round the body; control = only the
    // front pair's capsule. Sampled on the co-moving body at +96 h, where
    // its sleeve is thick enough to sample (measured 0.0018 AU).
    fly(C5.interactionRopes, { merge: true, stretch: false, M: 0.05, envelope: true, body: true });
    const tG = 96 * 3600;
    let tail = -1;
    for (let r = 0; r < 5; r++) if (k.bodyAt(r, tG).n >= 3) tail = r;
    const order = k.bodyMembers(tail, tG);
    const R0 = C5.interactionRopes[order[0]];
    const frame = ropeFrame(R0.lonDeg, R0.latDeg, R0.tiltDeg);
    const mem = order.map((m) => [k.apexKmAt(m, tG), k.sigmaApexKmAt(m, tG)]);
    const bd = k.bodyAt(tail, tG);
    let seed = 7;
    const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed);
        x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
    const dMin = Math.min(...mem.map((m) => m[0] - m[1])), dMax = Math.max(...mem.map((m) => m[0] + m[1]));
    const sMax = Math.max(...mem.map((m) => m[1]));
    let n = 0, agree = 0, inside = 0, ctl = 0, hitIn = 0, ctlIn = 0;
    for (let q = 0; q < 20000; q++) {
        // Near the apex, along the whole chain, within ~1.5 σ of the axis line.
        const u = dMin - 0.2 * sMax + rnd() * (dMax - dMin + 0.4 * sMax);
        const ang = rnd() * 2 * Math.PI, rr = (0.3 + 1.0 * rnd()) * sMax;
        const p = [0, 1, 2].map((c) => frame.eDir[c] * u + (Math.cos(ang) * frame.nHat[c] + Math.sin(ang) * frame.eP[c] * 0.25) * rr);
        const f = k.fieldAt(tG, p[0], p[1], p[2]);
        if (f.count) continue;
        n++;
        if (f.envelope) inside++;
        const mine = envelopeChainSdf(frame, mem, bd.delta, p) < 0, pairOnly = envelopeChainSdf(frame, mem.slice(0, 2), bd.delta, p) < 0;
        if (mine === f.envelope) agree++;
        if (pairOnly === f.envelope) ctl++;
        if (f.envelope && mine) hitIn++;
        if (f.envelope && pairOnly) ctlIn++;
    }
    check('the 3-D view\'s chain sleeve agrees with the kernel point by point round the body',
        inside > 30 && agree / n > 0.995, `${agree}/${n} agree, ${inside} in the sleeve`);
    check('…control: the front pair\'s capsule alone misses most of the body\'s sleeve',
        ctl < agree && ctlIn / inside < 0.8 && hitIn === inside, `${ctlIn}/${inside} of the sleeve points (twin ${hitIn}/${inside})`);
}

console.log(failures ? `\n${failures} failure(s)` : '\nall flux-rope train-health checks passed');
process.exit(failures ? 1 : 0);

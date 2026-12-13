/**
 * flux-rope-train-health.js — how far a CME train stays inside the model
 * (spec §16, "Many ropes: where the train model holds and where it ends",
 * 2026-12-13). PURE: reads the kernel's own per-rope probes, computes no
 * physics of its own, touches no DOM.
 *
 * WHY THIS EXISTS. §16 couples ropes pairwise (follower → leader) through a
 * wake and a rear squeeze, and states what it does NOT model: momentum
 * exchange (off by default), merging, erosion. With two ropes far apart
 * that is a small omission. With many ropes it is not — measured on
 * synthetic cascades of 2–6 Earth-directed ropes (6–12 h apart, 600–2100
 * km/s), a follower's apex PASSED ITS LEADER'S APEX before 1.1 AU in most
 * runs, i.e. two flux ropes occupied the same space and flew on through
 * each other. The kernel now ends the squeeze where its geometry does (the
 * pass-through taper in rope.rs `rear_c_at`); this module says, per rope
 * and per pair, WHEN each assumption stops holding, so a page can draw the
 * train up to that point as model and after it as "outside the model".
 *
 * WHAT IS MEASURED, per pair (follower j, its §16 leader i), on the
 * kernel's own apex d(t) and apex minor radius σ̂(t) in train time:
 *   · contact   — the nose-to-tail gap (d_i − σ̂_i) − (d_j + σ̂_j) first
 *                  reaches 0: the follower's front touches the leader's rear.
 *                  Inside the model (the squeeze saturates there).
 *   · pass      — d_j ≥ d_i: the follower's apex is level with the
 *                  leader's. OUTSIDE the model: real ropes would merge,
 *                  push or deflect (§19–§21 are off by default); here they
 *                  superpose. This is the trust horizon of BOTH ropes.
 *   · squeeze   — the peak live rear_c on the leader and how long it sits
 *                  at ≥ 90 % of the 0.75 cap (a saturated squeeze no longer
 *                  discriminates how hard the follower is pushing).
 *   · stale wake — the follower's §16 wind is FROZEN at the leader's speed
 *                  at the follower's launch. The leader keeps
 *                  decelerating; the largest excess of that frozen wind
 *                  over the leader's LIVE apex speed, while the follower is
 *                  still behind and before the follower reaches `untilAu`,
 *                  says how wrong the freeze has become. Only meaningful
 *                  for the frozen wake (`frozenWake: true`, the default —
 *                  §20 refresh off); with refresh on it is not reported.
 * and for the train:
 *   · dropped   — ropes asked for beyond the kernel's MAX_ROPES (silently
 *                  ignored by the kernel's push; said here).
 *   · L1 overlap — the share of the in-rope steps at the observer where ≥ 2
 *                  ropes are superposed (§10's containment count): field
 *                  that is the SUM of two ropes, not a measured state.
 *
 *   · reconnection (§19.3, 2026-12-13) — with pile-ups AND interface
 *                  reconnection on, a merged pair's interface peels both
 *                  ropes: the shear the fields meet at (kernel
 *                  fr_pair_shear_deg) and the share of each side's poloidal
 *                  flux reconnected by the time the leader reaches
 *                  `untilAu` (kernel fr_eroded_flux_at).
 *
 * Every number is derived from kernel probes, so a kernel change (a v1.6
 * knob switched on) is followed for free. Thresholds are stated constants.
 */

export const AU_KM = 1.495978707e8;
export const REAR_C_CAP = 0.75;          // spec §16 rear_c ceiling (X ≤ 4)
export const SATURATED_FRACTION = 0.9;   // "at the cap" = ≥ 90 % of it
export const STALE_WAKE_KMS = 100;       // a frozen wind this far above the leader's live speed is flagged
export const SATURATED_MIN_S = 2 * 3600; // a squeeze at the cap for less than this is not flagged
export const LOW_SHEAR_DEG = 30;         // fields this close to parallel barely reconnect

/**
 * Sample every flown rope on one train-time grid.
 * → { tS: Float64Array, ropes: [{ i, launchS, leader, wEff, d, sigma, v, rc }] }
 * where d/sigma are AU, v km/s, rc the live rear_c on THAT rope; NaN
 * before the rope launches.
 */
export function sampleTrain(kernel, { horizonS = 6 * 86400, stepS = 900 } = {}) {
    const n = kernel.ropeCount();
    const nT = Math.floor(horizonS / stepS) + 1;
    const tS = new Float64Array(nT);
    for (let k = 0; k < nT; k++) tS[k] = k * stepS;
    const ropes = [];
    for (let i = 0; i < n; i++) {
        const launchS = kernel.ropeLaunchS(i);
        const d = new Float64Array(nT), sigma = new Float64Array(nT),
            v = new Float64Array(nT), rc = new Float64Array(nT),
            ef = new Float64Array(nT), er = new Float64Array(nT);
        for (let k = 0; k < nT; k++) {
            const t = tS[k];
            if (t <= launchS) { d[k] = sigma[k] = v[k] = rc[k] = ef[k] = er[k] = NaN; continue; }
            d[k] = kernel.apexKmAt(i, t) / AU_KM;
            sigma[k] = kernel.sigmaApexKmAt(i, t) / AU_KM;
            v[k] = kernel.apexVKmsAt(i, t);
            rc[k] = kernel.rearCAt ? kernel.rearCAt(i, t) : 0;
            const e = kernel.erosionAt ? kernel.erosionAt(i, t) : null;
            ef[k] = e ? e.front : 0;
            er[k] = e ? e.rear : 0;
        }
        const leader = kernel.ropeLeader ? kernel.ropeLeader(i) : -1;
        ropes.push({
            i, launchS, leader: Number.isFinite(leader) ? leader : -1,
            wEff: kernel.ropeWEffKms ? kernel.ropeWEffKms(i) : NaN,
            d, sigma, v, rc, ef, er,
        });
    }
    return { tS, ropes };
}

/** First crossing of f(k) ≤ 0 → linearly interpolated time; null if none. */
function firstCross(tS, f, k0 = 0) {
    let prev = null;
    for (let k = k0; k < tS.length; k++) {
        const y = f(k);
        if (!Number.isFinite(y)) { prev = null; continue; }
        if (y <= 0) {
            if (prev == null) return { tS: tS[k], k };
            const a = prev.y / (prev.y - y);
            return { tS: tS[prev.k] + a * (tS[k] - tS[prev.k]), k };
        }
        prev = { y, k };
    }
    return null;
}

/**
 * The health of a flown train.
 * @param kernel   a loaded flux-rope kernel with the train already set
 * @param opts.requested  how many ropes the caller asked for (for `dropped`)
 * @param opts.untilAu    where the forecast question ends (default 1.1 AU)
 * @param opts.frozenWake whether the §16 wake is the launch-frozen one
 * @param opts.observer   for the L1 overlap count (default kernel L1)
 * @param opts.restitution the §19 ε the kernel was set with (0 = contacts merge)
 * @param opts.stretch    whether the kernel stretches merged bodies (§19.3)
 * @param opts.envelope   whether the reconnected flux is kept as a shared
 *                        envelope round the merged pair (§19.3.2)
 */
export function trainHealth(kernel, {
    requested = null, untilAu = 1.1, frozenWake = true, restitution = 0, reconM = 0, stretch = false,
    envelope = false, horizonS = 6 * 86400, stepS = 900, observer, sample,
} = {}) {
    const S = sample ?? sampleTrain(kernel, { horizonS, stepS });
    const { tS, ropes } = S;
    const flown = ropes.length;
    const pairs = [];
    for (const f of ropes) {
        if (f.leader < 0 || f.leader >= flown) continue;
        const L = ropes[f.leader];
        const inReach = (k) => Number.isFinite(f.d[k]) && L.d[k] <= untilAu + L.sigma[k];
        const gap = (k) => inReach(k) ? (L.d[k] - L.sigma[k]) - (f.d[k] + f.sigma[k]) : NaN;
        const ahead = (k) => inReach(k) ? L.d[k] - f.d[k] : NaN;
        const contact = firstCross(tS, gap);
        const pass = firstCross(tS, ahead);
        // With §19 momentum on, a contacted follower has adopted its
        // leader's flow (and its launch-frozen wind no longer applies).
        const kc = kernel.pairContactS ? kernel.pairContactS(f.i) : NaN;
        const wakeEndS = Number.isFinite(kc) ? kc : Infinity;
        let squeezeMax = 0, satS = 0, staleKms = 0, satFrom = null;
        for (let k = 0; k < tS.length; k++) {
            const rc = L.rc[k];
            if (!Number.isFinite(rc)) continue;
            if (rc > squeezeMax) squeezeMax = rc;
            if (rc >= SATURATED_FRACTION * REAR_C_CAP) {
                satS += stepS;
                if (satFrom == null) satFrom = tS[k];
            }
            if (frozenWake && tS[k] < wakeEndS && Number.isFinite(f.d[k]) && f.d[k] < L.d[k] && f.d[k] <= untilAu) {
                staleKms = Math.max(staleKms, f.wEff - L.v[k]);
            }
        }
        const at = (r, hit) => hit ? r.d[Math.min(hit.k, tS.length - 1)] : null;
        // §19.3: the reconnected share of each side, read when the leader's
        // apex reaches untilAu (else at the end of the sample).
        let recon = null;
        const shear = kernel.pairShearDeg ? kernel.pairShearDeg(f.i) : NaN;
        const kU = L.d.findIndex((x) => Number.isFinite(x) && x >= untilAu);
        const tU = kU < 0 ? tS[tS.length - 1] : tS[kU];
        const press = kernel.pressAt && Number.isFinite(kc) ? { l: kernel.pressAt(L.i, tU).rear, f: kernel.pressAt(f.i, tU).front } : null;
        const pressed = press && (press.l > 0 || press.f > 0);
        if ((Number.isFinite(shear) || pressed) && kernel.erodedFluxAt) {
            const capS = kernel.pairPressCappedS ? kernel.pairPressCappedS(f.i) : NaN;
            recon = {
                shearDeg: shear, atS: tU,
                leaderRear: kernel.erodedFluxAt(L.i, tU).rear,
                followerFront: kernel.erodedFluxAt(f.i, tU).front,
                leaderPeel: kernel.erosionAt(L.i, tU).rear,
                followerPeel: kernel.erosionAt(f.i, tU).front,
                leaderPress: press ? press.l : 0,
                followerPress: press ? press.f : 0,
                // Only inside the forecast question (before the leader reaches untilAu).
                pressCappedS: Number.isFinite(capS) && capS <= tU ? capS : null,
                // §19.3.2 the shared envelope at untilAu: thickness as a share
                // of the larger tube radius there, and its field.
                envelope: null,
            };
            if (envelope && kernel.envelopeAt) {
                const e = kernel.envelopeAt(f.i, tU);
                const sMax = Math.max(kernel.sigmaApexKmAt(L.i, tU), kernel.sigmaApexKmAt(f.i, tU));
                if (e.psi > 0) recon.envelope = { psi: e.psi, bNt: e.b, deltaKm: e.delta, frac: e.delta / sMax };
            }
        }
        // §19.3 homologous stretch: each member's fixed share of the body's
        // centre distance, and when (if ever) the interface came apart.
        const lamOf = (i) => (kernel.stretchOf ? kernel.stretchOf(i) : 1);
        const apart = kernel.pairApartS ? kernel.pairApartS(f.i) : NaN;
        const stretched = stretch && Number.isFinite(kc) && restitution === 0
            ? { leader: lamOf(L.i), follower: lamOf(f.i),
                apartS: Number.isFinite(apart) && apart <= tU ? apart : null } : null;
        pairs.push({
            follower: f.i, leader: L.i,
            contactS: contact?.tS ?? null, contactAu: at(L, contact),
            passS: pass?.tS ?? null, passAu: at(L, pass),
            squeezeMax, saturatedS: satS, saturatedFromS: satFrom,
            wakeFrozenKms: f.wEff,
            // ε = 0 contacts MERGE (one body); ε > 0 contacts bounce.
            mergedS: Number.isFinite(kc) && restitution === 0 ? kc : null,
            struckS: Number.isFinite(kc) ? kc : null,
            staleWakeKms: frozenWake ? Math.max(0, staleKms) : null,
            recon, stretched,
        });
    }
    // Per rope: the trust horizon is the earliest pass it takes part in.
    const perRope = ropes.map((r) => {
        const mine = pairs.filter((p) => p.follower === r.i || p.leader === r.i);
        const passed = mine.filter((p) => p.passS != null).sort((a, b) => a.passS - b.passS)[0];
        const k = passed ? Math.min(tS.length - 1, Math.round(passed.passS / stepS)) : -1;
        return {
            i: r.i,
            validUntilS: passed ? passed.passS : null,
            validUntilAu: passed ? r.d[k] : null,
            partner: passed ? (passed.follower === r.i ? passed.leader : passed.follower) : null,
        };
    });
    // L1 superposition share (kernel §10 containment count).
    let l1 = null;
    if (kernel.series) {
        const nSteps = Math.min(kernel.maxSteps ?? 2000, Math.floor(horizonS / 600));
        const ser = observer ? kernel.series(0, 600, nSteps, observer) : kernel.series(0, 600, nSteps);
        let inside = 0, overlap = 0, firstOverlapS = null;
        for (let k = 0; k < ser.inside.length; k++) {
            if (ser.inside[k] >= 1) inside++;
            if (ser.inside[k] >= 2) {
                overlap++;
                if (firstOverlapS == null) firstOverlapS = k * 600;
            }
        }
        l1 = { insideSteps: inside, overlapSteps: overlap,
            overlapFrac: inside ? overlap / inside : 0, firstOverlapS };
    }
    // §19.3.3 bodies of three or more sharing ONE sleeve: when the first
    // forms (hourly scan) and what it carries when the front rope reaches
    // untilAu (else the sample's end).
    const bodies = [];
    if (envelope && kernel.bodyAt) {
        const scan = (t) => {
            for (let r = 0; r < flown; r++) {
                const b = kernel.bodyAt(r, t);
                if (b.n >= 3 && b.delta > 0) return { r, b };
            }
            return null;
        };
        let formedS = null;
        for (let t = 0; t <= horizonS; t += 3600) if (scan(t)) { formedS = t; break; }
        if (formedS != null) {
            const front = ropes.reduce((a, r) => (Number.isFinite(r.d[0]) && r.i === 0 ? r : a), ropes[0]);
            const kU = front.d.findIndex((x) => Number.isFinite(x) && x >= untilAu);
            const tU = Math.max(formedS, kU < 0 ? tS[tS.length - 1] : tS[kU]);
            for (let r = 0; r < flown; r++) {
                const b = kernel.bodyAt(r, tU);
                if (!(b.n >= 3 && b.delta > 0)) continue;
                const members = kernel.bodyMembers(r, tU);
                const pairSum = kernel.bodyPairFluxAt ? kernel.bodyPairFluxAt(r, tU) : NaN;
                const sMax = Math.max(...members.map((k) => kernel.sigmaApexKmAt(k, tU)));
                bodies.push({ members, tail: r, formedS, atS: tU, psi: b.psi, pairSum, bNt: b.b,
                    deltaKm: b.delta, frac: b.delta / sMax, netShare: Math.abs(b.psi) / pairSum });
            }
        }
    }
    const dropped = requested != null ? Math.max(0, requested - flown) : 0;
    return { flown, requested: requested ?? flown, dropped, maxRopes: kernel.maxRopes ?? null,
        untilAu, frozenWake, reconM, stretch, pairs, ropes: perRope, l1, sample: S, bodies,
        flags: flagsOf(pairs, perRope, l1, dropped, frozenWake, { reconM, untilAu, stretch, envelope, bodies }) };
}

/** Plain-language flags, most serious first. */
export function flagsOf(pairs, perRope, l1, dropped, frozenWake, { reconM = 0, untilAu = 1.1, stretch = false, envelope = false, bodies = [] } = {}) {
    const out = [];
    // §19.3.3 a body of three or more: one sleeve, the members' pair
    // sleeves absorbed into it (so they get no 'envelope' line of their own).
    for (const b of bodies) {
        const names = b.members.map((k) => k + 1).join(' · ');
        out.push({ kind: 'body', level: 'ok', ropes: b.members, tS: b.formedS,
            text: `ropes ${names} are ONE structure from +${(b.formedS / 3600).toFixed(0)} h: one sleeve round the whole chain carries ${(100 * b.netShare).toFixed(0)} % of the flux its ${b.members.length - 1} interfaces reconnected`
                + (b.netShare < 0.97 ? ' — pair sleeves winding opposite ways cancel' : '')
                + ` (by ${untilAu} AU ${Math.round(b.deltaKm / 1e3).toLocaleString('en-US')} thousand km thick — ${b.frac < 0.001 ? '< 0.1' : (100 * b.frac).toFixed(1)} % of the largest radius — at ${b.bNt.toFixed(1)} nT)` });
    }
    const h = (s) => `+${(s / 3600).toFixed(0)} h`;
    const n = (i) => `rope ${i + 1}`;
    if (dropped > 0) out.push({ kind: 'dropped', level: 'out',
        text: `${dropped} rope${dropped > 1 ? 's' : ''} beyond the engine’s cap were not flown` });
    for (const p of pairs) {
        if (p.passS != null) out.push({ kind: 'pass', level: 'out', ropes: [p.follower, p.leader], tS: p.passS,
            text: `${n(p.follower)} passes through ${n(p.leader)} at ${h(p.passS)} (${p.passAu.toFixed(2)} AU) — the two are superposed from there; merging is not modelled` });
    }
    if (l1 && l1.overlapSteps > 0) out.push({ kind: 'overlap', level: 'out', tS: l1.firstOverlapS,
        text: `at L1, ${(100 * l1.overlapFrac).toFixed(0)} % of the in-rope time is two ropes summed (from ${h(l1.firstOverlapS)})`
            + (reconM > 0 ? ' — what reconnection has peeled is no longer in either rope; what overlaps is still a sum' : '') });
    for (const p of pairs) {
        if (p.saturatedS >= SATURATED_MIN_S) out.push({ kind: 'saturated', level: 'warn', ropes: [p.leader], tS: p.saturatedFromS,
            text: `${n(p.leader)}’s rear squeeze sits at the cap for ${(p.saturatedS / 3600).toFixed(0)} h — the model no longer tells a hard push from a harder one` });
        if (frozenWake && p.staleWakeKms != null && p.staleWakeKms >= STALE_WAKE_KMS) out.push({ kind: 'stale', level: 'warn', ropes: [p.follower],
            text: `${n(p.follower)} rides a wake frozen ${p.staleWakeKms.toFixed(0)} km/s faster than ${n(p.leader)} is by then moving` });
        const st = p.stretched;
        const body = st
            ? `they fly on as one body that expands as a whole (homologous stretch: ${n(p.leader)} rides at ${st.leader.toFixed(2)}× and ${n(p.follower)} at ${st.follower.toFixed(2)}× the body’s centre distance)`
            : 'they fly on as one body';
        if (st && st.apartS != null) out.push({ kind: 'apart', level: 'ok', ropes: [p.follower, p.leader], tS: st.apartS,
            text: `from ${h(st.apartS)} the stretching body pulls ${n(p.follower)} away from ${n(p.leader)}: their radii grow slower than the body, the interface opens and stops reconnecting` });
        if (p.mergedS != null && p.passS == null && p.recon) {
            const r = p.recon;
            const pc = (x) => `${(100 * x).toFixed(0)} %`;
            const pressTxt = (r.leaderPress > 0 || r.followerPress > 0)
                ? `; pressed together, the boundaries touch (squeezed ${pc(r.leaderPress)} / ${pc(r.followerPress)} at the interface by ${untilAu} AU)` : '';
            const recTxt = !Number.isFinite(r.shearDeg) ? ''
                : r.shearDeg < LOW_SHEAR_DEG
                    ? `; their fields meet nearly parallel (${r.shearDeg.toFixed(0)}°), so the interface reconnects only weakly (${pc(r.leaderRear)} / ${pc(r.followerFront)} of the flux there by ${untilAu} AU)`
                    : `; their fields meet at ${r.shearDeg.toFixed(0)}° and the interface reconnects (M = ${reconM}): by ${untilAu} AU ${pc(r.leaderRear)} of ${n(p.leader)}’s rear flux and ${pc(r.followerFront)} of ${n(p.follower)}’s front have been peeled away`;
            out.push({ kind: 'reconnect', level: 'ok', ropes: [p.follower, p.leader], tS: p.mergedS,
                text: `${n(p.follower)} strikes ${n(p.leader)} at ${h(p.mergedS)} and ${body}${pressTxt}${recTxt}` });
            if (r.envelope) out.push({ kind: 'envelope', level: 'ok', ropes: [p.follower, p.leader], tS: p.mergedS,
                text: `the flux reconnected between ${n(p.leader)} and ${n(p.follower)} is not lost: it wraps BOTH as a shared envelope, by ${untilAu} AU a sleeve ${pc(r.envelope.frac)} of the larger radius thick carrying ${r.envelope.bNt.toFixed(1)} nT round the pair` });
            else if (Number.isFinite(r.shearDeg) && r.shearDeg >= LOW_SHEAR_DEG && reconM > 0 && !envelope) out.push({ kind: 'envelope', level: 'info', ropes: [p.follower, p.leader], tS: p.mergedS,
                text: `the flux reconnected between ${n(p.leader)} and ${n(p.follower)} leaves the model (switch the shared envelope on to keep it as a sleeve round both)` });
            if (r.pressCappedS != null) out.push({ kind: 'press-cap', level: 'warn', ropes: [p.follower, p.leader], tS: r.pressCappedS,
                text: `from ${h(r.pressCappedS)} the squeeze between ${n(p.leader)} and ${n(p.follower)} is at its cap and they overlap again — ${st ? 'the radii outgrow even the stretching body' : 'the pair co-moves while both keep expanding (switch the body’s stretch on to let it expand as one)'}; the overlap is summed` });
        } else if (p.mergedS != null && p.passS == null) out.push({ kind: 'merged', level: 'ok', ropes: [p.follower, p.leader], tS: p.mergedS,
            text: `${n(p.follower)} strikes ${n(p.leader)} at ${h(p.mergedS)} and ${body.replace('they', 'the two')} (§19 momentum) — inside the model, the merged field is still a sum` });
        else if (p.contactS != null && p.passS == null) out.push({ kind: 'contact', level: 'ok', ropes: [p.follower, p.leader], tS: p.contactS,
            text: `${n(p.follower)} reaches ${n(p.leader)}’s rear at ${h(p.contactS)} and stays behind it — inside the model` });
    }
    // Several leaders saturated at once read as one line, not a wall.
    const sat = out.filter((f) => f.kind === 'saturated');
    if (sat.length > 2) {
        const hrs = sat.map((f) => Math.round(pairs.find((p) => p.leader === f.ropes[0]).saturatedS / 3600));
        const merged = { kind: 'saturated', level: 'warn', ropes: sat.map((f) => f.ropes[0]), tS: Math.min(...sat.map((f) => f.tS)),
            text: `the rear squeezes of ropes ${sat.map((f) => f.ropes[0] + 1).join(', ')} each sit at the cap for ${Math.min(...hrs)}–${Math.max(...hrs)} h — the model no longer tells a hard push from a harder one` };
        out.splice(0, out.length, ...out.filter((f) => f.kind !== 'saturated'), merged);
    }
    const order = { out: 0, warn: 1, ok: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level] || (a.tS ?? 0) - (b.tS ?? 0));
}

/**
 * How much of a rope's instability growth (e-folds of its fastest mode)
 * accrued AFTER its trust horizon. `track` is assessTrainRope's (entries
 * carry tTrain and N / N2 / N3). Returns { before, after, share }.
 */
export function growthBeyond(track, validUntilS) {
    if (!track?.length) return { before: 0, after: 0, share: 0 };
    const last = track[track.length - 1];
    const key = ['N', 'N2', 'N3'].reduce((a, b) => ((last[b] ?? -1) > (last[a] ?? -1) ? b : a), 'N');
    const total = last[key] ?? 0;
    if (validUntilS == null || !(total > 0)) return { before: total, after: 0, share: 0 };
    let before = total;
    for (let k = 1; k < track.length; k++) {
        const a = track[k - 1], b = track[k];
        if (b.tTrain >= validUntilS) {
            const f = (validUntilS - a.tTrain) / Math.max(1e-9, b.tTrain - a.tTrain);
            before = (a[key] ?? 0) + Math.max(0, Math.min(1, f)) * ((b[key] ?? 0) - (a[key] ?? 0));
            break;
        }
    }
    if (track[0].tTrain >= validUntilS) before = 0;
    return { before, after: total - before, share: (total - before) / total };
}

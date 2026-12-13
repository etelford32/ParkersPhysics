/**
 * flux-rope/interface-view.js — the merged interface of two ropes (spec
 * §19.3, 2026-12-13): a cut through BOTH ropes at their apexes, drawn from
 * the kernel's own field, and the reconnected share of each side over time.
 *
 * It computes no field: `interfaceSlice` samples `kernel.fieldAt` (the
 * train's superposed, §16-squeezed, §19.3-peeled field — the oracle) on a
 * grid in the plane spanned by the LEADER's launch direction (drawn up,
 * away from the Sun) and its apex normal n̂ (drawn right). At the apex the
 * leader's axis points along −ê_p, i.e. out of that plane, so the plane IS
 * the leader's cross-section. The follower is cut on the same plane; its
 * frame may differ by a few degrees (launch direction, tilt) — its circle
 * is drawn where its apex projects.
 *
 * What the picture shows, all kernel numbers:
 *   · shading — |B| in the cut;
 *   · white streaks — the in-plane (poloidal) field direction, so the two
 *     ropes' rotation senses at the interface can be seen;
 *   · each rope's FREE boundary dashed in its colour, its ACTUAL boundary
 *     solid — squeezed where the two press together (kernel fr_press_at)
 *     and peeled by reconnection (fr_erosion_at), on the kernel's own lobe
 *     shapes; the pink band is the flux reconnection has taken;
 *   · amber tint — where the two ropes still overlap and the kernel SUMS
 *     them (§10 containment count ≥ 2): not modelled as a merged state.
 * Boundaries are drawn round at the apex σ̂ (§15/§16/§18 distortions are
 * in the field shading but not in the circles — disclosed in the caption).
 */
import { ropeFrame } from './view.js';

const AU_KM = 1.495978707e8;
export const RECON_COLOR = '#ff73cc';
/** §19.3.2 the shared envelope's edge. */
export const ENVELOPE_COLOR = '#b88cff';
const INK = '#cdd5e4', INK_DIM = '#68718a';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Sample the cut through a merged pair at train time tS.
 * @param kernel  loaded kernel with the train set
 * @param ropes   the rope objects (lonDeg, latDeg, tiltDeg, launchOffsetS)
 * @param pair    { leader, follower } indices
 * → { n, u0, u1, v0, v1, bMag: Float32Array, bu, bv, count: Uint8Array,
 *     circles: [{ idx, cu, cv, sigma, front, rear }], bMax } in AU
 *   (u along the leader's launch direction, v along its n̂), or null
 *   before the follower launches.
 */
export function interfaceSlice(kernel, ropes, pair, tS, { n = 72 } = {}) {
    let { leader: i, follower: j } = pair;
    if (!(tS > (ropes[j].launchOffsetS || 0))) return null;
    // §19.3.3 a body of three or more that this pair belongs to: cut through
    // EVERY member, in the FRONT member's frame, with the body's one sleeve.
    const body = bodyOf(kernel, ropes.length, [i, j], tS);
    const members = body ? body.members : [i, j];
    if (body) { i = members[0]; j = body.tail; }
    const F = ropeFrame(ropes[i].lonDeg ?? 0, ropes[i].latDeg ?? 0, ropes[i].tiltDeg ?? 0);
    const circ = members.map((k) => {
        const fk = ropeFrame(ropes[k].lonDeg ?? 0, ropes[k].latDeg ?? 0, ropes[k].tiltDeg ?? 0);
        const d = kernel.apexKmAt(k, tS) / AU_KM;
        const apex = fk.eDir.map((x) => x * d);
        const e = kernel.erosionAt ? kernel.erosionAt(k, tS) : { front: 0, rear: 0 };
        const q = kernel.pressAt ? kernel.pressAt(k, tS) : { front: 0, rear: 0 };
        return { idx: k, cu: dot(apex, F.eDir), cv: dot(apex, F.nHat),
            sigma: kernel.sigmaApexKmAt(k, tS) / AU_KM, front: e.front || 0, rear: e.rear || 0,
            pressFront: q.front || 0, pressRear: q.rear || 0 };
    });
    const sMax = Math.max(...circ.map((c) => c.sigma));
    let u0 = Math.min(...circ.map((c) => c.cu - c.sigma)) - 0.25 * sMax;
    let u1 = Math.max(...circ.map((c) => c.cu + c.sigma)) + 0.25 * sMax;
    const vc = 0.5 * (Math.min(...circ.map((c) => c.cv)) + Math.max(...circ.map((c) => c.cv)));
    // Square cells: the cut is as wide as it is tall.
    const half = 0.5 * (u1 - u0);
    const v0 = vc - half, v1 = vc + half;
    const N = n * n;
    const bMag = new Float32Array(N), bu = new Float32Array(N), bv = new Float32Array(N);
    const count = new Uint8Array(N);
    // §19.3.2 cells in the shared envelope (no rope there; the field is the sleeve's).
    const env = new Uint8Array(N);
    let bMax = 0, envCells = 0;
    for (let a = 0; a < n; a++) {           // rows: u (top = far from the Sun)
        const u = u1 - (a + 0.5) / n * (u1 - u0);
        for (let b = 0; b < n; b++) {       // cols: v
            const v = v0 + (b + 0.5) / n * (v1 - v0);
            const p = [0, 1, 2].map((c) => (F.eDir[c] * u + F.nHat[c] * v) * AU_KM);
            const s = kernel.fieldAt(tS, p[0], p[1], p[2]);
            const k = a * n + b;
            count[k] = s.count;
            env[k] = s.envelope && s.count === 0 ? 1 : 0;
            envCells += env[k];
            if (s.count >= 1 || env[k]) {
                const B = [s.bx, s.by, s.bz];
                bMag[k] = Math.hypot(s.bx, s.by, s.bz);
                bu[k] = dot(B, F.eDir);
                bv[k] = dot(B, F.nHat);
                if (bMag[k] > bMax) bMax = bMag[k];
            }
        }
    }
    // How far the follower's apex axis (−ê_p) is from crossing this cut
    // square-on: past ~20° its section here is an ellipse, not the circle drawn.
    const axisOffDeg = Math.max(...members.slice(1).map((k) => {
        const Fk = ropeFrame(ropes[k].lonDeg ?? 0, ropes[k].latDeg ?? 0, ropes[k].tiltDeg ?? 0);
        return Math.acos(Math.min(1, Math.abs(dot(Fk.eP, F.eP)))) * 180 / Math.PI;
    }));
    const envelope = body
        ? { psi: Math.abs(body.psi), b: body.b, delta: body.delta, signed: body.psi, pairSum: body.pairSum }
        : (kernel.envelopeAt ? kernel.envelopeAt(j, tS) : null);
    // The sleeve's field direction, read from the kernel at the middle of
    // the sleeve at a dozen points round the hull.
    const chevrons = [];
    if (envelope && envelope.psi > 0) {
        const mid = hullRing(circ, 0.5 * envelope.delta / AU_KM);
        let per = 0;
        for (let q = 0; q < mid.length; q++) per += Math.hypot(mid[(q + 1) % mid.length][0] - mid[q][0], mid[(q + 1) % mid.length][1] - mid[q][1]);
        let acc = 0, next = 0;
        for (let q = 0; q < mid.length && chevrons.length < 14; q++) {
            const a = mid[q], b = mid[(q + 1) % mid.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            while (next <= acc + L && chevrons.length < 14) {
                const f = (next - acc) / Math.max(L, 1e-12), v = a[0] + f * (b[0] - a[0]), u = a[1] + f * (b[1] - a[1]);
                const p = [0, 1, 2].map((c) => (F.eDir[c] * u + F.nHat[c] * v) * AU_KM);
                const s = kernel.fieldAt(tS, p[0], p[1], p[2]);
                if (s.envelope && !s.count) {
                    const B = [s.bx, s.by, s.bz];
                    chevrons.push({ u, v, bu: dot(B, F.eDir), bv: dot(B, F.nHat) });
                }
                next += per / 14;
            }
            acc += L;
        }
    }
    return { chevrons, n, u0, u1, v0, v1, bMag, bu, bv, count, env, envCells, circles: circ, bMax, axisOffDeg, members,
        body: body ? { members, tail: body.tail, psi: body.psi, pairSum: body.pairSum } : null,
        envelope: envelope && envelope.psi > 0 ? { ...envelope, deltaAu: envelope.delta / AU_KM } : null };
}

/**
 * §19.3.3 the body of three or more merged ropes (kernel bodyAt /
 * bodyMembers) that contains any of `ropesOf` at tS: { members (front
 * first), tail, psi (signed net), b, delta, pairSum (Σ|ψ| of its pairs) }
 * or null. pairSum is read with the one-structure flag as set — the pair
 * tracks (kernel `link`) are what the body summed.
 */
export function bodyOf(kernel, nRopes, ropesOf, tS) {
    if (!kernel.bodyAt) return null;
    for (let r = 0; r < nRopes; r++) {
        const b = kernel.bodyAt(r, tS);
        if (!(b.n >= 3 && b.delta > 0)) continue;
        const members = kernel.bodyMembers(r, tS);
        if (members.length >= 3 && ropesOf.some((k) => members.includes(k))) {
            return { members, tail: r, psi: b.psi, b: b.b, delta: b.delta, pairSum: kernel.bodyPairFluxAt ? kernel.bodyPairFluxAt(r, tS) : NaN };
        }
    }
    return null;
}

/**
 * The convex hull of the cut circles (two for a pair, every member for a
 * §19.3.3 body — at the apex they lie nearly along one line, so the hull is
 * the chain of capsules), each grown by `grow` [AU] — the
 * sleeve's inner (grow 0) and outer (grow δ) edges at the apex. Points are
 * [v, u] in AU, counter-clockwise.
 */
export function hullRing(circles, grow) {
    const pts = [];
    for (const c of circles) {
        for (let q = 0; q < 96; q++) {
            const t = q / 96 * 2 * Math.PI, r = c.sigma + grow;
            pts.push([c.cv + r * Math.sin(t), c.cu + r * Math.cos(t)]);
        }
    }
    pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const cr = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
    const lo = [], hi = [];
    for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let k = pts.length - 1; k >= 0; k--) { const p = pts[k]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
    return lo.slice(0, -1).concat(hi.slice(0, -1));
}

function setup(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.scale(dpr, dpr);
    return { ctx, w: w / dpr, h: h / dpr };
}

/** Pink diagonal hatch for the reconnected shell. */
function reconPattern(ctx) {
    const c = document.createElement('canvas');
    c.width = c.height = 6;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(255,115,204,0.30)'; g.fillRect(0, 0, 6, 6);
    g.strokeStyle = RECON_COLOR; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, 6); g.lineTo(6, 0); g.stroke();
    return ctx.createPattern(c, 'repeat');
}

/**
 * Draw the cut. opts: { colors: [leader, follower], labels, note }.
 * The Sun is DOWN (u increases upward).
 */
export function drawInterface(canvas, slice, { colors = ['#e76624', '#00a888'], labels = ['rope 1', 'rope 2'], note = '' } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!slice) {
        ctx.fillStyle = INK_DIM; ctx.font = '11px system-ui, sans-serif';
        ctx.fillText(note || 'no merged pair at this time', 12, h / 2);
        return;
    }
    const side = Math.min(h - 8, w * 0.52);
    const ox = 6, oy = (h - side) / 2;
    const { n, u0, u1, v0, v1 } = slice;
    const X = (v) => ox + (v - v0) / (v1 - v0) * side;
    const Y = (u) => oy + (u1 - u) / (u1 - u0) * side;
    const cell = side / n;
    // |B| shading, overlap tint.
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
        const k = a * n + b;
        if (!slice.count[k]) continue;
        const m = Math.sqrt(slice.bMag[k] / Math.max(slice.bMax, 1e-9));
        const l = Math.round(26 + 90 * m);
        ctx.fillStyle = slice.count[k] >= 2 ? `rgb(${l + 40},${l + 18},${Math.max(0, l - 20)})` : `rgb(${l - 6},${l + 6},${l + 30})`;
        ctx.fillRect(ox + b * cell, oy + a * cell, cell + 0.6, cell + 0.6);
    }
    // In-plane field streaks every 4th cell.
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1;
    const step = Math.max(3, Math.round(n / 14));
    for (let a = step >> 1; a < n; a += step) for (let b = step >> 1; b < n; b += step) {
        const k = a * n + b;
        if (!slice.count[k]) continue;
        const bu = slice.bu[k], bv = slice.bv[k], m = Math.hypot(bu, bv);
        if (m < 1e-6) continue;
        const L = 0.42 * step * cell * Math.min(1, 0.35 + m / Math.max(slice.bMax, 1e-9));
        const cx = ox + (b + 0.5) * cell, cy = oy + (a + 0.5) * cell;
        const dx = bv / m * L, dy = -bu / m * L;
        ctx.beginPath(); ctx.moveTo(cx - dx, cy - dy); ctx.lineTo(cx + dx, cy + dy); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 1.2, 0, 2 * Math.PI); ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fill();
    }
    // Boundaries: original dashed, peeled solid, reconnected shell hatched.
    const pat = reconPattern(ctx);
    slice.circles.forEach((c, q) => {
        // 0 free boundary · 1 squeezed (§19.3 contact) · 2 squeezed and peeled.
        const lobe = (th, f, r) => 1 - f * (1 + Math.cos(th)) / 2 - r * (1 - Math.cos(th)) / 2;
        const R = (th, mode) => c.sigma
            * (mode >= 1 ? lobe(th, c.pressFront, c.pressRear) : 1)
            * (mode >= 2 ? lobe(th, c.front, c.rear) : 1);
        const pt = (th, r) => [X(c.cv + r * Math.sin(th)), Y(c.cu + r * Math.cos(th))];
        const ring = (mode) => {
            for (let s = 0; s <= 96; s++) {
                const th = (s / 96) * 2 * Math.PI, [x, y] = pt(th, R(th, mode));
                s ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
            }
        };
        if (c.front > 0 || c.rear > 0) {
            ctx.beginPath(); ring(1); ring(2);
            ctx.fillStyle = pat; ctx.fill('evenodd');
        }
        ctx.strokeStyle = colors[q]; ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]); ctx.beginPath(); ring(0); ctx.stroke(); ctx.setLineDash([]);
        ctx.lineWidth = 2; ctx.beginPath(); ring(2); ctx.stroke();
        const [lx, ly] = pt(Math.PI / 2, 0);
        ctx.fillStyle = colors[q]; ctx.font = '600 11px system-ui, sans-serif';
        ctx.fillText(labels[q], Math.min(lx + 4, ox + side - 44), ly + 4);
    });
    // §19.3.2 the shared envelope: the band between the hull of the two
    // free circles and that hull grown by δ (the kernel's sleeve at the apex),
    // with its field direction as the kernel gives it.
    if (slice.envelope) {
        const path = (ring) => ring.forEach(([v, u], q) => (q ? ctx.lineTo : ctx.moveTo).call(ctx, X(v), Y(u)));
        const inner = hullRing(slice.circles, 0), outer = hullRing(slice.circles, slice.envelope.deltaAu);
        ctx.beginPath(); path(outer); ctx.closePath(); path(inner.slice().reverse()); ctx.closePath();
        ctx.fillStyle = 'rgba(160,110,255,0.55)'; ctx.fill('evenodd');
        ctx.strokeStyle = ENVELOPE_COLOR; ctx.lineWidth = 1.4;
        ctx.beginPath(); path(outer); ctx.closePath(); ctx.stroke();
        ctx.fillStyle = ENVELOPE_COLOR;
        for (const c of slice.chevrons ?? []) {
            const m = Math.hypot(c.bu, c.bv);
            if (m < 1e-9) continue;
            const x = X(c.v), y = Y(c.u), dx = c.bv / m, dy = -c.bu / m, s2 = 5;
            ctx.beginPath();
            ctx.moveTo(x + dx * s2, y + dy * s2);
            ctx.lineTo(x - dx * s2 - dy * s2 * 0.8, y - dy * s2 + dx * s2 * 0.8);
            ctx.lineTo(x - dx * s2 + dy * s2 * 0.8, y - dy * s2 - dx * s2 * 0.8);
            ctx.closePath(); ctx.fill();
        }
    }
    // Legend to the right.
    const lx = ox + side + 12;
    let ly = oy + 14;
    ctx.font = '11px system-ui, sans-serif';
    const maxW = Math.max(60, w - lx - 6);
    // Word-wrap to the space right of the cut (long notes ran off the canvas).
    const wrap = (text, width) => {
        const out = [];
        let line = '';
        for (const word of text.split(' ')) {
            const tryL = line ? `${line} ${word}` : word;
            if (line && ctx.measureText(tryL).width > width) { out.push(line); line = word; } else line = tryL;
        }
        if (line) out.push(line);
        return out;
    };
    const row = (sw, text) => {
        sw(lx, ly - 8); ctx.fillStyle = INK;
        for (const l of wrap(text, maxW - 22)) { ctx.fillText(l, lx + 22, ly); ly += 15; }
        ly += 2;
    };
    row((x, y) => { ctx.strokeStyle = INK; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x + 16, y + 4); ctx.stroke(); ctx.setLineDash([]); }, 'boundary if it were free');
    row((x, y) => { ctx.fillStyle = pat; ctx.fillRect(x, y - 1, 16, 10); }, 'flux reconnected away');
    if (slice.envelope) row((x, y) => { ctx.fillStyle = 'rgba(160,110,255,0.55)'; ctx.fillRect(x, y - 1, 16, 10); ctx.fillStyle = ENVELOPE_COLOR; ctx.beginPath(); ctx.moveTo(x + 13, y + 4); ctx.lineTo(x + 5, y); ctx.lineTo(x + 5, y + 8); ctx.fill(); }, 'shared envelope: that flux, round both');
    row((x, y) => { ctx.fillStyle = 'rgb(150,120,70)'; ctx.fillRect(x, y - 1, 16, 10); }, 'overlap: the kernel sums the two');
    row((x, y) => { ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x + 14, y + 4); ctx.stroke(); }, 'in-plane field direction');
    ctx.fillStyle = INK_DIM;
    ctx.fillText('↑ away from the Sun', lx, ly + 4);
    if (note) { ly += 18; ctx.font = '10.5px system-ui, sans-serif'; for (const para of note.split('\n')) for (const line of wrap(para, maxW)) { ctx.fillStyle = INK; ctx.fillText(line, lx, ly); ly += 13.5; } }
}

/**
 * The reconnected share over time for one merged pair: the leader's rear
 * and the follower's front, % of the poloidal flux each side carried.
 * opts: { tH, leaderRear, followerFront, colors, labels, cursorH, mergedH }
 */
export function drawReconTrack(canvas, o) {
    const { ctx, w, h } = setup(canvas);
    const padL = 34, padR = 8, padT = 10, padB = 18;
    if (!o?.tH?.length) return;
    const t0 = o.tH[0], t1 = o.tH[o.tH.length - 1];
    let yMax = 0.05;
    for (const a of [o.leaderRear, o.followerFront]) for (const v of a) if (Number.isFinite(v)) yMax = Math.max(yMax, v);
    yMax = Math.min(1, Math.ceil(yMax * 20 * 1.1) / 20);
    const X = (t) => padL + (t - t0) / Math.max(1e-9, t1 - t0) * (w - padL - padR);
    const Y = (v) => h - padB - v / yMax * (h - padT - padB);
    ctx.font = '10px system-ui, sans-serif';
    ctx.strokeStyle = 'rgba(139,148,173,0.18)'; ctx.fillStyle = INK_DIM;
    const ys = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25].find((x) => yMax / x <= 4) ?? 0.25;
    for (let v = 0; v <= yMax + 1e-9; v += ys) {
        ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(w - padR, Y(v)); ctx.stroke();
        ctx.fillText(`${Math.round(v * 100)} %`, 2, Y(v) + 3);
    }
    for (let t = Math.ceil(t0 / 24) * 24; t <= t1; t += 24) ctx.fillText(`${t} h`, X(t) - 8, h - 4);
    const line = (arr, col, dash) => {
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash(dash);
        ctx.beginPath();
        let pen = false;
        arr.forEach((v, k) => {
            if (!Number.isFinite(v)) { pen = false; return; }
            (pen ? ctx.lineTo : ctx.moveTo).call(ctx, X(o.tH[k]), Y(v)); pen = true;
        });
        ctx.stroke(); ctx.setLineDash([]);
    };
    line(o.leaderRear, o.colors[0], []);
    line(o.followerFront, o.colors[1], [5, 3]);
    if (Number.isFinite(o.mergedH)) {
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(X(o.mergedH), Y(0), 3.5, 0, 2 * Math.PI); ctx.fill();
    }
    if (Number.isFinite(o.cursorH) && o.cursorH >= t0 && o.cursorH <= t1) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.beginPath(); ctx.moveTo(X(o.cursorH), padT); ctx.lineTo(X(o.cursorH), h - padB); ctx.stroke();
    }
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillStyle = o.colors[0]; ctx.fillText(`${o.labels[0]} rear —`, padL + 6, padT + 10);
    ctx.fillStyle = o.colors[1]; ctx.fillText(`${o.labels[1]} front - -`, padL + 6, padT + 23);
}

/** Pick the merged pair to show: the one the active rope is in, else the first. */
export function pickPair(health, active) {
    const merged = (health?.pairs ?? []).filter((p) => p.mergedS != null && p.recon);
    return merged.find((p) => p.follower === active || p.leader === active) ?? merged[0] ?? null;
}

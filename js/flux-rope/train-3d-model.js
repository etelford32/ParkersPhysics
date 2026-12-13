/**
 * flux-rope/train-3d-model.js — the 3-D train view's geometry (spec §22,
 * §19.3). PURE: no DOM, no THREE, no fetch. Node gate:
 * tests/flux-rope-train-3d.mjs.
 *
 * Nothing here is a second rope model. Every number is READ from the
 * kernel through a probe object:
 *   probe.ropeField(i, tS, p)  → { b:[x,y,z], inside }  rope i ALONE, with its
 *                                live squeeze + erosion (fr_rope_field_at)
 *   probe.field(tS, p)         → { b, count, envelope } the whole train
 *                                (fr_field_at — ropes summed, sleeves added)
 * and the rope's own frame / apex distance / σ from the kernel's probes.
 *
 *   · SHELL. Each rope's surface is found by MARCHING out from its axis in
 *     every direction of its cross-section and bisecting the first point
 *     the kernel says is no longer inside THIS rope. So a squeezed, peeled
 *     or pancaked boundary is drawn where the kernel puts it — there is no
 *     analytic tube to disagree with it. `radius` is the boundary as a
 *     fraction of the free σ(ψ) = σ_apex·sin²(ψ/2).
 *   · FIELD LINES. Streamlines of the kernel's own field (midpoint RK2 on
 *     the unit field). A rope line uses that rope's field alone and stops
 *     where the rope ends; a sleeve line uses the train's field and stops
 *     where the sleeve ends or the line closes. The sleeve's field circles
 *     the merged pair (it has no axial part — spec §19.3.2), so its lines
 *     are CLOSED rings round both ropes: that is the shared envelope.
 *   · KINKED AXIS / MODE SURFACE: the same construction view.js draws in
 *     its overlay (the page's eigenmode numbers; display only).
 *
 * Frame: heliocentric km, +x Sun→Earth, z ecliptic north (view.js).
 */

const TAU = Math.PI * 2;

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const nrm = (a) => Math.hypot(a[0], a[1], a[2]);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Axis point at ψ and the cross-section basis (r̂_in outward from the axis
 *  circle's centre, n̂) — ψ = 0 at the Sun, π at the apex. */
export function axisAt(frame, dKm, psi) {
    const h = 0.5 * dKm, c = Math.cos(psi), s = Math.sin(psi);
    const a = add(sc(frame.eDir, h * (1 - c)), sc(frame.eP, h * s));
    const rIn = add(sc(frame.eDir, -c), sc(frame.eP, s));
    const tan = add(sc(frame.eDir, s), sc(frame.eP, c));
    return { a, rIn, n: frame.nHat, tan };
}

/** Free radius σ(ψ) = σ_apex·sin²(ψ/2) (the kernel's taper, spec §3). */
export const freeSigma = (sigKm, psi) => sigKm * Math.sin(0.5 * psi) ** 2;

/**
 * The kernel's boundary of rope i along one ray of its cross-section at ψ:
 * march out to reach·σ(ψ), then bisect the first inside→outside change.
 * → { s [km], frac (of σ(ψ)), capped (still inside at reach), empty (never inside) }
 */
export function boundaryRay(probe, i, tS, ax, sigma, theta, { reach = 1.7, march = 17, bisect = 16 } = {}) {
    const dir = add(sc(ax.rIn, Math.cos(theta)), sc(ax.n, Math.sin(theta)));
    const at = (s) => add(ax.a, sc(dir, s));
    const inside = (s) => probe.ropeField(i, tS, at(s)).inside;
    let lo = 0.02 * sigma;
    if (!inside(lo)) return { s: 0, frac: 0, capped: false, empty: true, dir };
    let hi = null;
    for (let k = 1; k <= march; k++) {
        const s = (reach * sigma * k) / march;
        if (inside(s)) lo = s; else { hi = s; break; }
    }
    if (hi === null) return { s: lo, frac: lo / sigma, capped: true, empty: false, dir };
    for (let k = 0; k < bisect; k++) {
        const mid = 0.5 * (lo + hi);
        if (inside(mid)) lo = mid; else hi = mid;
    }
    const s = 0.5 * (lo + hi);
    return { s, frac: s / sigma, capped: false, empty: false, dir };
}

/**
 * Rope i's shell on an (nPsi+1)×(nTheta+1) lattice (θ seam duplicated) +
 * triangle indices. bz: the GSE Bz just inside each vertex (GSE z =
 * heliocentric z, spec §2 to_gse), for the Bz colouring.
 */
export function ropeShell(probe, i, tS, frame, dKm, sigKm, { nPsi = 36, nTheta = 24, psiMin = 0.2, ...ray } = {}) {
    const nv = (nPsi + 1) * (nTheta + 1);
    const positions = new Float64Array(nv * 3), radius = new Float32Array(nv), bz = new Float32Array(nv);
    let capped = 0, empty = 0;
    for (let ii = 0; ii <= nPsi; ii++) {
        const psi = psiMin + ((TAU - 2 * psiMin) * ii) / nPsi;
        const ax = axisAt(frame, dKm, psi), sig = freeSigma(sigKm, psi);
        let first = null;
        for (let j = 0; j <= nTheta; j++) {
            const v = ii * (nTheta + 1) + j;
            const r = j === nTheta ? null : boundaryRay(probe, i, tS, ax, sig, (TAU * j) / nTheta, ray);
            const rr = r ?? first;   // the θ seam repeats the first ray
            if (j === 0) first = r;
            if (r) { capped += r.capped; empty += r.empty; }
            const p = add(ax.a, sc(rr.dir, rr.s));
            positions.set(p, 3 * v);
            radius[v] = rr.frac;
            const inner = probe.ropeField(i, tS, add(ax.a, sc(rr.dir, 0.9 * rr.s)));
            bz[v] = inner.inside ? inner.b[2] : 0;
        }
    }
    const indices = [];
    for (let ii = 0; ii < nPsi; ii++) {
        for (let j = 0; j < nTheta; j++) {
            const a = ii * (nTheta + 1) + j, b = a + nTheta + 1;
            indices.push(a, b, a + 1, b, b + 1, a + 1);
        }
    }
    return { positions, radius, bz, indices: new Uint32Array(indices), nPsi, nTheta, capped, empty };
}

/**
 * A streamline of `fieldFn(p) → { b, keep }` from `seed`, both directions,
 * midpoint RK2 on the unit field at step `stepKm`. Stops where `keep` is
 * false, the field vanishes, after maxSteps, or — for a closed line — when
 * it comes back within one step of the seed after `minLoop` steps.
 * → { points: [[x,y,z]…] (one direction reversed then the other), closed }
 */
export function traceLine(fieldFn, seed, { stepKm, maxSteps = 900, minLoop = 24, bothWays = true } = {}) {
    // A step is kept only if it LANDS where `keep` holds: a line ends on
    // the last point inside, never one step past the boundary.
    const run = (sgn) => {
        const pts = [];
        let p = seed, f0 = fieldFn(p);
        for (let k = 0; k < maxSteps; k++) {
            const m0 = f0 && f0.keep ? nrm(f0.b) : 0;
            if (!(m0 > 0)) return { pts, closed: false };
            const mid = add(p, sc(f0.b, (0.5 * sgn * stepKm) / m0));
            const f1 = fieldFn(mid);
            const m1 = f1 && f1.keep ? nrm(f1.b) : 0;
            if (!(m1 > 0)) return { pts, closed: false };
            const next = add(p, sc(f1.b, (sgn * stepKm) / m1));
            const f2 = fieldFn(next);
            if (!(f2 && f2.keep)) return { pts, closed: false };
            p = next; f0 = f2;
            pts.push(p);
            if (k >= minLoop && dist(p, seed) < stepKm) return { pts, closed: true };
        }
        return { pts, closed: false };
    };
    const fwd = run(+1);
    if (fwd.closed || !bothWays) return { points: [seed, ...fwd.pts], closed: fwd.closed };
    const back = run(-1);
    return { points: [...back.pts.reverse(), seed, ...fwd.pts], closed: false };
}

/** Seeds for rope i's lines on its apex cross-section, at fractions of its
 *  own (kernel) boundary radius along nTheta rays. */
export function ropeSeeds(probe, i, tS, frame, dKm, sigKm, { fracs = [0.45, 0.9], nTheta = 4, psi = Math.PI } = {}) {
    const ax = axisAt(frame, dKm, psi), sig = freeSigma(sigKm, psi), out = [];
    out.push(ax.a);
    for (let j = 0; j < nTheta; j++) {
        const th = (TAU * (j + 0.5)) / nTheta;
        const r = boundaryRay(probe, i, tS, ax, sig, th);
        if (r.empty) continue;
        for (const f of fracs) out.push(add(ax.a, sc(r.dir, f * r.s)));
    }
    return out;
}

/** Rope i's field lines (its own field; stop at its own boundary). */
export function ropeLines(probe, i, tS, frame, dKm, sigKm, opts = {}) {
    const stepKm = opts.stepKm ?? 0.035 * sigKm;
    const f = (p) => { const r = probe.ropeField(i, tS, p); return { b: r.b, keep: r.inside }; };
    return ropeSeeds(probe, i, tS, frame, dKm, sigKm, opts).map((s) => traceLine(f, s, { stepKm, maxSteps: opts.maxSteps ?? 1400 }));
}

/**
 * Seeds in a shared sleeve: along the FRONT member's apex cross-section
 * outward (r̂_in, the front pole) and at stations along its axis, the
 * middle of the first run of points the train's field marks `envelope`.
 */
export function sleeveSeeds(probe, tS, frame, dKm, sigKm, { psis = [0.62, 0.8, 1, 1.2, 1.38].map((x) => x * Math.PI), thetas = [0, Math.PI / 2, -Math.PI / 2], reach = 2.2, n = 80, deltaKm = null } = {}) {
    const out = [];
    for (const psi of psis) {
        const ax = axisAt(frame, dKm, psi), sig = freeSigma(sigKm, psi);
        // The search must out-resolve the sleeve: ≥ 3 samples across its
        // (tapered) thickness when the kernel's δ is given.
        const taper = Math.sin(0.5 * psi) ** 2;
        const nn = deltaKm > 0 ? Math.max(n, Math.min(20000, Math.ceil((3 * reach * sig) / (deltaKm * taper)))) : n;
        for (const th of thetas) {
            const dir = add(sc(ax.rIn, Math.cos(th)), sc(ax.n, Math.sin(th)));
            let a = null, b = null;
            for (let k = 1; k <= nn; k++) {
                const s = (reach * sig * k) / nn;
                const env = probe.field(tS, add(ax.a, sc(dir, s))).envelope;
                if (env && a === null) a = s;
                if (!env && a !== null) { b = s; break; }
            }
            if (a !== null) out.push(add(ax.a, sc(dir, 0.5 * (a + (b ?? a)))));
        }
    }
    return out;
}

/** Sleeve lines: the train's field, kept while the point is in a sleeve. */
export function sleeveLines(probe, tS, frame, dKm, sigKm, opts = {}) {
    const f = (p) => { const r = probe.field(tS, p); return { b: r.b, keep: r.envelope }; };
    // A step a quarter of the sleeve's apex thickness (never coarser than
    // 2 % of σ): a ring round the body is ~12 σ long.
    const d = opts.deltaKm > 0 ? opts.deltaKm : Infinity;
    const stepKm = opts.stepKm ?? Math.min(0.02 * sigKm, 0.25 * d);
    const maxSteps = opts.maxSteps ?? Math.min(20000, Math.ceil((16 * sigKm) / stepKm));
    return sleeveSeeds(probe, tS, frame, dKm, sigKm, opts).map((s) => traceLine(f, s, { stepKm, maxSteps, minLoop: 30 }));
}

/**
 * Winding of a rope line about its own axis (turns, signed by the axis
 * tangent: + right-handed). Accumulates the change of the polar angle of
 * the line's position in each cross-section's (r̂_in, n̂) basis.
 */
export function lineWinding(points, frame, dKm) {
    let turns = 0, prev = null;
    for (const p of points) {
        const u = p[0] * frame.eDir[0] + p[1] * frame.eDir[1] + p[2] * frame.eDir[2];
        const w = p[0] * frame.eP[0] + p[1] * frame.eP[1] + p[2] * frame.eP[2];
        const h = p[0] * frame.nHat[0] + p[1] * frame.nHat[1] + p[2] * frame.nHat[2];
        const qu = u - 0.5 * dKm, rho = Math.hypot(qu, w);
        let psi = Math.atan2(w, -qu); if (psi < 0) psi += TAU;
        const ang = Math.atan2(h, rho - 0.5 * dKm);
        if (prev) {
            let d = ang - prev.ang;
            if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
            const dpsi = psi - prev.psi;
            turns += Math.sign(dpsi || 1) * d;
        }
        prev = { ang, psi };
    }
    return turns / TAU;
}

/** ψ of a heliocentric point in rope frame `frame` at apex distance dKm. */
export function psiOf(p, frame, dKm) {
    const u = p[0] * frame.eDir[0] + p[1] * frame.eDir[1] + p[2] * frame.eDir[2];
    const w = p[0] * frame.eP[0] + p[1] * frame.eP[1] + p[2] * frame.eP[2];
    const q = Math.atan2(w, -(u - 0.5 * dKm));
    return q < 0 ? q + TAU : q;
}

/** A line's winding RATE: turns per full axis (ψ 0 → 2π), from its own ψ
 *  span — what a Gold–Hoyle rope's τ means (uniform twist). null if the
 *  line spans < 5 % of the axis. */
export function windingRate(points, frame, dKm) {
    if (!points || points.length < 3) return null;
    const span = Math.abs(psiOf(points[points.length - 1], frame, dKm) - psiOf(points[0], frame, dKm)) / TAU;
    return span > 0.05 ? lineWinding(points, frame, dKm) / span : null;
}

/**
 * The kink overlay in 3-D (the construction view.js draws on its overlay):
 * m = 1 → the kinked AXIS, displaced ε σ(ψ) rotating −sign(k̃)·|k̃|d/(2σ_apex)
 * turns along the rope; m ≥ 2 → rings of the flux surface r = σ(ψ)(rPeak +
 * ε cos(mθ + φ)) at stations along the rope.
 * → { kind: 'axis' | 'rings', lines: [[p…]…] }
 */
export function kinkGeometry(frame, dKm, sigKm, { m = 1, eps, kTilde, rPeak = 1, n = 360, stations = 13, ringN = 72 }) {
    const nTurns = (Math.abs(kTilde) * dKm) / (2 * sigKm);
    const sense = -Math.sign(kTilde || 1);
    if (m === 1) {
        const NS = Math.max(n, Math.round(nTurns * 48));
        const pts = [];
        for (let i = 0; i <= NS; i++) {
            const psi = (i / NS) * TAU;
            const ax = axisAt(frame, dKm, psi);
            const phi = sense * TAU * nTurns * (i / NS);
            const a = eps * freeSigma(sigKm, psi);
            const off = add(sc(ax.rIn, -Math.cos(phi) * a), sc(ax.n, Math.sin(phi) * a));
            pts.push(add(ax.a, off));
        }
        return { kind: 'axis', lines: [pts], turns: nTurns };
    }
    const lines = [];
    for (let st = 1; st < stations; st++) {
        const psi = (st / stations) * TAU;
        const ax = axisAt(frame, dKm, psi), sig = freeSigma(sigKm, psi);
        const phi = sense * TAU * nTurns * (st / stations);
        const ring = [];
        for (let k = 0; k <= ringN; k++) {
            const th = (k / ringN) * TAU;
            const rr = sig * (rPeak + eps * Math.cos(m * th + phi));
            ring.push(add(ax.a, add(sc(ax.rIn, -Math.cos(th) * rr), sc(ax.n, Math.sin(th) * rr))));
        }
        lines.push(ring);
    }
    return { kind: 'rings', lines, turns: nTurns };
}

/** Where the 3-D view should look: the centre and size of what is drawn
 *  (rope shells' bounding box), for a one-shot framing. */
export function framingOf(shells) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const s of shells) {
        for (let k = 0; k < s.positions.length; k += 3) {
            for (let c = 0; c < 3; c++) {
                const v = s.positions[k + c];
                if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v;
            }
        }
    }
    if (!Number.isFinite(lo[0])) return null;
    return { centre: [0, 1, 2].map((c) => 0.5 * (lo[c] + hi[c])), size: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

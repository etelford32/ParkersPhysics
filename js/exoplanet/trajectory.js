// js/exoplanet/trajectory.js — F5: the geometry the stage draws for the planet's dynamics (PURE).
//
// The stage computes nothing; it draws these:
//
//   * `incomingConic` — the path an impactor followed in its last hours: the
//     two-body hyperbola about the target (or the pair's centre of mass, for a
//     giant impact) that arrives at the contact radius with the impact's own
//     speed and angle. Fixed by ε = v∞²/2 and h = R_c·v_imp·cos θ; the gate
//     checks vis-viva along the drawn curve and the speed and flight angle at
//     contact. Its ORIENTATION in space is not modelled (illustrative,
//     disclosed) — only its shape is.
//   * `migrationSpiral` — the drift from where the planet formed to today's
//     orbit, as a spiral whose radius follows the migration kernel's a(t) in
//     log time. The real track is thousands of orbits; the spiral's few turns
//     are a DISPLAY choice (disclosed), the radii are the kernel's.
//   * `epochOrbit` — how big and how stretched the orbit is at that moment,
//     relative to the orbit the stage is drawing (migration in the gas era,
//     tidal circularisation after it).

/**
 * The incoming hyperbola (or parabola) of an impact.
 *   vInfKms, vImpKms: speeds at infinity and at contact; angleDeg from the horizontal
 *   contactRadius: any unit — the points come back in units of it
 *   reach: how far out to draw, in contact radii
 * Returns { e, p, fContact, points: [{ x, y, r }] } with the contact point last,
 * at (r = 1, angle fContact) in the conic's perifocal frame.
 */
export function incomingConic({ vInfKms, vImpKms, angleDeg, reach = 25, n = 160 }) {
    // work in units: contact radius = 1, μ fixed by v_esc² = v_imp² − v∞² = 2μ/R
    const vEsc2 = Math.max(vImpKms * vImpKms - vInfKms * vInfKms, 1e-12);
    const mu = vEsc2 / 2;                                      // (km/s)² · R_c
    const eps = vInfKms * vInfKms / 2;                         // specific energy
    const th = angleDeg * Math.PI / 180;
    const h = vImpKms * Math.cos(th);                          // R_c = 1
    if (Math.abs(h) < 1e-6 * vImpKms) {
        // a head-on (vertical) impact: the conic degenerates to a straight radial fall
        const points = [];
        for (let i = 0; i <= n; i++) { const r = reach + (1 - reach) * (i / n); points.push({ x: r, y: 0, r }); }
        return { e: 1, p: 0, mu, fContact: 0, fInf: Math.PI, points, radial: true };
    }
    const e = Math.sqrt(Math.max(0, 1 + 2 * eps * h * h / (mu * mu)));
    const p = h * h / mu;
    // contact: r = 1 on the INCOMING branch (f < 0, moving toward periapsis), cos f = (p − 1)/e
    const cosC = e > 0 ? Math.max(-1, Math.min(1, (p - 1) / e)) : 1;
    const fContact = -Math.acos(cosC);
    // the far end: where r = reach (or just inside the asymptote)
    const fInf = e > 1 ? Math.acos(-1 / e) : Math.PI;
    const cosFar = e > 0 ? (p / reach - 1) / e : -1;
    const fFar = -(cosFar >= -1 ? Math.min(Math.acos(Math.max(-1, Math.min(1, cosFar))), fInf - 1e-6) : fInf - 1e-6);
    const points = [];
    for (let i = 0; i <= n; i++) {
        const f = fFar + (fContact - fFar) * (i / n);
        const r = p / (1 + e * Math.cos(f));
        points.push({ x: r * Math.cos(f), y: r * Math.sin(f), r });
    }
    return { e, p, mu, fContact, fInf, points };
}

/** Speed (in the same units) on the conic at radius r: vis-viva v² = 2(ε + μ/r). */
export function conicSpeed(c, vInfKms, r) { return Math.sqrt(vInfKms * vInfKms + 2 * c.mu / r); }

/**
 * The drift from where it formed to today's orbit, as a spiral in units of
 * `aRefAU`: radius from the kernel's samples (log time), `turns` display turns.
 */
export function migrationSpiral(samples, aRefAU, { turns = 4, n = 240 } = {}) {
    if (!samples?.length) return [];
    const ts = samples.map(s => Math.log(Math.max(s.tMyr, 1e-3)));
    const t0 = ts[0], t1 = ts[ts.length - 1];
    const radiusAt = u => {
        let i = 0; while (i + 1 < ts.length && ts[i + 1] <= u) i++;
        const j = Math.min(i + 1, ts.length - 1);
        const w = ts[j] > ts[i] ? (u - ts[i]) / (ts[j] - ts[i]) : 0;
        return Math.exp(Math.log(samples[i].aAU) + (Math.log(samples[j].aAU) - Math.log(samples[i].aAU)) * Math.min(1, Math.max(0, w)));
    };
    const out = [];
    for (let k = 0; k <= n; k++) {
        const s = k / n, u = t0 + (t1 - t0) * s;
        const r = radiusAt(u) / aRefAU, ang = 2 * Math.PI * turns * s;
        out.push({ x: r * Math.cos(ang), y: r * Math.sin(ang), r });
    }
    return out;
}

/** The orbit at an epoch relative to the drawn one: { k = a(t)/a_drawn, e }. */
export function epochOrbit(aAU, e, aDrawnAU, eDrawn = 0) {
    if (!(aAU > 0) || !(aDrawnAU > 0)) return { k: 1, e: eDrawn };
    return { k: aAU / aDrawnAU, e: e ?? eDrawn };
}

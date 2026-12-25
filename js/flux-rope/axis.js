/**
 * js/flux-rope/axis.js — the rope AXIS curve (spec §3 circle, §23
 * half-angle axis) in JS. PURE. A mirror of rope.rs `axis_k`,
 * `axis_length_factor` and `axis_curve`: the kernel is the oracle and
 * tests/flux-rope-axis.mjs holds these to the committed WASM. Everything
 * in JS that needs the axis (the view's overlay, the surface grids, the
 * stability layer's twist per length) imports this one copy.
 */

/** k = 90°/α; 1 for the §3 circle (`halfDeg` ≥ 90, absent or not a number). */
export function axisK(halfDeg) {
    return Number.isFinite(halfDeg) && halfDeg > 0 && halfDeg < 90 ? 90 / Math.max(halfDeg, 10) : 1;
}
/** Axis length ÷ (π · apex distance): (2/π)·E(1 − 1/k²). 1 for the circle. */
export function axisLengthFactor(halfDeg) {
    const k = axisK(halfDeg);
    if (k === 1) return 1;
    const m = 1 - 1 / (k * k);
    let a = 1, b = Math.sqrt(1 - m), c = Math.sqrt(m), sum = 0.5 * c * c, pw = 0.5;
    for (let i = 0; i < 12 && Math.abs(c) > 1e-15; i++) {
        const an = 0.5 * (a + b);
        c = 0.5 * (a - b); b = Math.sqrt(a * b); a = an;
        pw *= 2; sum += pw * c * c;
    }
    return (Math.PI / 2 / a) * (1 - sum) * 2 / Math.PI;
}
/** Axis point, unit tangent and in-plane normal (t̂ × n̂) at ψ, in the
 *  units of `d`. */
export function axisCurve(frame, d, halfDeg, psi) {
    const k = axisK(halfDeg);
    let au, aw, du, dw;
    if (k === 1) {
        au = 0.5 * d * (1 - Math.cos(psi)); aw = 0.5 * d * Math.sin(psi);
        du = Math.sin(psi); dw = Math.cos(psi);
    } else {
        const sh = Math.sin(0.5 * psi), ch = Math.cos(0.5 * psi);
        const th = (Math.PI - psi) / (2 * k), st = Math.sin(th), ct = Math.cos(th);
        const r = d * sh, dr = 0.5 * d * ch, dth = -1 / (2 * k);
        au = r * ct; aw = r * st;
        du = dr * ct - r * st * dth; dw = dr * st + r * ct * dth;
        const tn = Math.hypot(du, dw) || 1;
        du /= tn; dw /= tn;
    }
    const pt = [0, 1, 2].map((j) => frame.eDir[j] * au + frame.eP[j] * aw);
    const t = [0, 1, 2].map((j) => frame.eDir[j] * du + frame.eP[j] * dw);
    // t̂ × n̂ with n̂ = ê_dir × ê_P: (du, dw) → (dw, −du) in the plane.
    const n1 = [0, 1, 2].map((j) => frame.eDir[j] * dw - frame.eP[j] * du);
    return { p: pt, t, n1 };
}

/** Axis arc length from the Sun-side foot (ψ = 0) to ψ, in the units of
 *  `d`: (d/2)·ψ on the circle, d·E(ψ/2 | 1 − 1/k²) on a §23 axis — by the
 *  SAME 8-interval Simpson rule the view's shader uses (`axisArc` in
 *  view.js), so the drawn field lines and this twin are one function. */
export function axisArc(d, halfDeg, psi) {
    const k = axisK(halfDeg);
    if (k === 1) return 0.5 * d * psi;
    const m = 1 - 1 / (k * k);
    const hx = 0.5 * psi / 8;
    const f = (x) => Math.sqrt(Math.max(1 - m * Math.sin(x) ** 2, 0));
    let acc = f(0) + f(0.5 * psi);
    for (let i = 1; i < 8; i++) acc += (i % 2 ? 4 : 2) * f(hx * i);
    return d * acc * hx / 3;
}

/**
 * The view's field-line coordinate on a Gold–Hoyle rope's skin (twin of
 * `ropeSkin` in view.js): χ = φ − hand·T·l, constant along the model's own
 * field in its local-cylinder form. φ is the poloidal angle of p about the
 * axis point at ψ, from e1 = n̂ × t̂ toward n̂; l the axis arc length;
 * T = `twistPerLen` [rad per unit of d]. → { chi, phi, l }
 */
export function skinLineCoord(frame, d, halfDeg, twistPerLen, hand, p, psi) {
    const ax = axisCurve(frame, d, halfDeg, psi);
    const r = [0, 1, 2].map((j) => p[j] - ax.p[j]);
    const e2 = frame.nHat, e1 = ax.n1.map((v) => -v);   // n̂ × t̂ = −(t̂ × n̂)
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const phi = Math.atan2(dot(r, e2), dot(r, e1));
    const l = axisArc(d, halfDeg, psi);
    return { chi: phi - hand * twistPerLen * l, phi, l };
}

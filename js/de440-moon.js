// JPL DE440's OWN MOON, 2025–2036: position, orientation, nutation. PURE.
//
// Reads data/moon/de440-moon.f64 + .json (scripts/bake-de440-moon.py): the
// ephemeris's Chebyshev records COPIED VERBATIM from JPL's ASCII files, items
// 10 (the geocentric Moon, km, ICRF), 12 (Earth's nutation in longitude and
// obliquity, the IAU 1980 series DE440 was fitted with) and 13 (the Euler
// angles φ, θ, ψ of the lunar mantle's PRINCIPAL-AXIS frame). This is the
// orientation the lab's approximate IAU 2009 model stood in for: the IAU
// axes miss DE440's mean-Earth frame by ~150 m at the surface, these do not
// miss it at all — they ARE the ephemeris.
//
// Gated by tests/de440-moon.mjs against JPL's own testpo.440 points and
// against the lab's independent decoding of the binary de440s.bsp
// (data/orbit-precision/live.f64).
//
// Frames. ICRF ≈ the lab's "J2000" to ~20 mas. The libration angles rotate
// the ICRF into the PA frame as frame rotations R = R3(ψ)·R1(θ)·R3(φ):
// v_PA = R·v_ICRF. The rows of R are the PA axes written in the ICRF.

const ROW_HEAD = 2;
const ARCSEC = Math.PI / 648000;

// Lunar PRINCIPAL-AXIS → MEAN-EARTH frame (selenographic coordinates, maps,
// landmarks are mean-Earth). DE430's angles: x 0.285″ and y 78.580″ are quoted
// in Pavlov, Williams & Suvorkin 2016 §5.2.1; z 67.573″ is FROM MEMORY. At the
// Moon's radius 1″ is 8.4 m; for a map or a sub-Earth point the whole rotation
// (~2′) is a few hundredths of a degree.
export const PA_TO_ME = Object.freeze({ x: 0.285, y: 78.580, z: 67.573, verifiedXY: true, verifiedZ: false });

/** PA → ME: active rotations about z, then y, then x (`dz` arcsec adds to the z angle). */
export function paToMe(v, dz = 0) {
    const r = (a, i, j) => { const c = Math.cos(a), s = Math.sin(a), o = v.slice(); o[i] = c * v[i] - s * v[j]; o[j] = s * v[i] + c * v[j]; return o; };
    v = r((PA_TO_ME.z + dz) * ARCSEC, 0, 1);
    v = r(PA_TO_ME.y * ARCSEC, 2, 0);
    v = r(PA_TO_ME.x * ARCSEC, 1, 2);
    return v;
}

/** Decode the baked records. Returns an evaluator; every method answers null outside the window. */
export function decodeDe440Moon(meta, buffer) {
    const all = new Float64Array(buffer);
    const W = meta.width, N = meta.records;
    if (all.length !== W * N) throw new Error('de440-moon: ' + all.length + ' numbers, expected ' + W * N);
    // Offsets of each item inside a record row (after the two dates), in meta.order.
    const off = {};
    let o = ROW_HEAD;
    for (const k of meta.order) { const L = meta.layout[k]; off[k] = o; o += L.ncoef * L.nsub * L.ncomp; }
    if (o !== W) throw new Error('de440-moon: layout does not fill the record');
    const span = meta.intervalDays, jd0 = meta.jdFrom, jd1 = meta.jdTo;

    // Chebyshev value and derivative (per day) of one component.
    function cheb(item, comp, jd, out) {
        let r = Math.floor((jd - jd0) / span);
        if (r === N) r = N - 1;
        const base = r * W, start = all[base];
        const L = meta.layout[item], sub = span / L.nsub;
        let k = Math.floor((jd - start) / sub);
        if (k >= L.nsub) k = L.nsub - 1;
        const tau = 2 * (jd - start - k * sub) / sub - 1;
        const c = base + off[item] + (k * L.ncomp + comp) * L.ncoef;
        // Clenshaw-free direct recurrence for T_n and T'_n (n ≤ 13).
        let t0 = 1, t1 = tau, d0 = 0, d1 = 1;
        let v = all[c] + all[c + 1] * tau, dv = all[c + 1];
        for (let n = 2; n < L.ncoef; n++) {
            const t2 = 2 * tau * t1 - t0, d2 = 2 * t1 + 2 * tau * d1 - d0;
            v += all[c + n] * t2; dv += all[c + n] * d2;
            t0 = t1; t1 = t2; d0 = d1; d1 = d2;
        }
        out[0] = v; out[1] = dv * 2 / sub;
    }
    const covers = jd => Number.isFinite(jd) && jd >= jd0 && jd <= jd1;
    const tmp = [0, 0];
    const vec = (item, n, jd) => {
        const p = [], d = [];
        for (let i = 0; i < n; i++) { cheb(item, i, jd, tmp); p.push(tmp[0]); d.push(tmp[1]); }
        return [p, d];
    };
    return {
        jdFrom: jd0, jdTo: jd1, covers,
        /** Geocentric Moon, ICRF: position (km) and velocity (km/day). */
        moon(jd) { if (!covers(jd)) return null; const [pos, vel] = vec('moon', 3, jd); return { pos, vel }; },
        /** Earth's nutation (rad) and its rates (rad/day): Δψ, Δε. */
        nutation(jd) { if (!covers(jd)) return null; const [a, d] = vec('nutation', 2, jd); return { dPsi: a[0], dEps: a[1], dPsiDot: d[0], dEpsDot: d[1] }; },
        /** Lunar mantle Euler angles φ, θ, ψ (rad) and rates (rad/day). */
        libration(jd) { if (!covers(jd)) return null; const [a, d] = vec('libration', 3, jd); return { phi: a[0], theta: a[1], psi: a[2], rates: d }; },
        /** ICRF → PA rotation R (rows = the PA axes in the ICRF), at TDB Julian date. */
        paMatrix(jd) { const l = this.libration(jd); return l ? eulerMatrix(l.phi, l.theta, l.psi) : null; },
    };
}

/** R = R3(ψ)·R1(θ)·R3(φ), frame rotations (v' = R v). */
export function eulerMatrix(phi, theta, psi) {
    const cf = Math.cos(phi), sf = Math.sin(phi), ct = Math.cos(theta), st = Math.sin(theta), cp = Math.cos(psi), sp = Math.sin(psi);
    // R3(φ) = [[cf, sf, 0], [-sf, cf, 0], [0, 0, 1]]; R1(θ) = [[1,0,0],[0,ct,st],[0,-st,ct]]
    return [
        [cp * cf - sp * ct * sf, cp * sf + sp * ct * cf, sp * st],
        [-sp * cf - cp * ct * sf, -sp * sf + cp * ct * cf, cp * st],
        [st * sf, -st * cf, ct],
    ];
}

/** PA-frame vector → ICRF (Rᵀ·v). */
export function paToIcrf(R, v) {
    return [0, 1, 2].map(k => R[0][k] * v[0] + R[1][k] * v[1] + R[2][k] * v[2]);
}
/** ICRF vector → PA frame (R·v). */
export function icrfToPa(R, v) {
    return R.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
}

/** Load both files (browser). `base` is a URL ending in data/moon/. */
export async function loadDe440Moon(base) {
    const [meta, buf] = await Promise.all([
        fetch(new URL('de440-moon.json', base)).then(r => { if (!r.ok) throw new Error('de440-moon.json ' + r.status); return r.json(); }),
        fetch(new URL('de440-moon.f64', base)).then(r => { if (!r.ok) throw new Error('de440-moon.f64 ' + r.status); return r.arrayBuffer(); }),
    ]);
    return decodeDe440Moon(meta, buf);
}

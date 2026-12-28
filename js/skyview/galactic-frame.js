/**
 * galactic-frame.js — sky directions: RA/Dec, unit vectors, galactic (l, b)
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE and import-light on purpose. These functions lived in sky-engine.js,
 * which also pulls in the whole ephemeris; the galaxy map needs only the
 * rotation, so they moved here (2026-12) and sky-engine.js re-exports them.
 * ONE copy: never write a second equatorial ↔ galactic matrix.
 */
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp1 = (x) => Math.max(-1, Math.min(1, x));

/** RA/Dec (degrees) → unit vector, equatorial axes (x → equinox, z → pole). */
export function raDecToVec(raDeg, decDeg) {
    const a = raDeg * D2R, d = decDeg * D2R, cd = Math.cos(d);
    return [cd * Math.cos(a), cd * Math.sin(a), Math.sin(d)];
}
/** Unit (or any) vector → RA [0,360) / Dec (degrees). */
export function vecToRaDec(v) {
    const r = Math.hypot(v[0], v[1], v[2]) || 1;
    let ra = Math.atan2(v[1], v[0]) * R2D;
    if (ra < 0) ra += 360;
    return { raDeg: ra, decDeg: Math.asin(clamp1(v[2] / r)) * R2D };
}
/** Great-circle separation (degrees). Haversine form: exact near 0°. */
export function angularSeparationDeg(ra1, dec1, ra2, dec2) {
    const p1 = dec1 * D2R, p2 = dec2 * D2R;
    const dp = p2 - p1, dl = (ra2 - ra1) * D2R;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(h))) * R2D;
}
// The IAU/Hipparcos rotation (ESA 1997 vol.1 §1.5.3) from ICRS equatorial to
// galactic; its TRANSPOSE goes back. Pinned by tests/skyview-engine.mjs
// against the galactic centre and the north galactic pole.
const GAL = [
    -0.0548755604162154, -0.8734370902348850, -0.4838350155487132,
     0.4941094278755837, -0.4448296299600112,  0.7469822444972189,
    -0.8676661490190047, -0.1980763734312015,  0.4559837761750669,
];

export function equatorialToGalactic(raDeg, decDeg) {
    const v = raDecToVec(raDeg, decDeg);
    const g = [
        GAL[0] * v[0] + GAL[1] * v[1] + GAL[2] * v[2],
        GAL[3] * v[0] + GAL[4] * v[1] + GAL[5] * v[2],
        GAL[6] * v[0] + GAL[7] * v[1] + GAL[8] * v[2],
    ];
    let l = Math.atan2(g[1], g[0]) * R2D;
    if (l < 0) l += 360;
    return { lDeg: l, bDeg: Math.asin(clamp1(g[2])) * R2D };
}

export function galacticToEquatorial(lDeg, bDeg) {
    const l = lDeg * D2R, b = bDeg * D2R, cb = Math.cos(b);
    const g = [cb * Math.cos(l), cb * Math.sin(l), Math.sin(b)];
    // Transpose: equatorial = GALᵀ · galactic.
    return vecToRaDec([
        GAL[0] * g[0] + GAL[3] * g[1] + GAL[6] * g[2],
        GAL[1] * g[0] + GAL[4] * g[1] + GAL[7] * g[2],
        GAL[2] * g[0] + GAL[5] * g[1] + GAL[8] * g[2],
    ]);
}

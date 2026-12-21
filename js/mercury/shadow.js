/**
 * shadow.js — where MESSENGER's terrain blocks the Sun on Mercury (PURE).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * MERCURY_MESSENGER_PLAN.md M3. One geometry, used three ways:
 *
 *   horizonToward     the terrain's elevation angle seen from a ground point, looking along
 *                     one azimuth: a march along the GREAT CIRCLE over the baked DEM
 *                     (surface.js), exact on the sphere — the ground's curvature is not an
 *                     approximation here (at 100 km it has fallen 2 km below the horizontal)
 *   shadowHorizonGrid that horizon toward the SUN for every node of the DEM at once — what the
 *                     globe's shader reads to draw cast shadows
 *   siteSunDay        one place over a whole 176-day solar day: the Sun's path against the
 *                     place's own horizon, terrain sunrises and sunsets, hours of sunlight,
 *                     the longest night, and the sunlight on level ground
 *
 * The Sun is a DISC (0.6–0.9° in radius from Mercury): what a ridge takes away is the share of the
 * disc below its crest (thermal.js discVisibleFraction — the same law the terminator uses), so a
 * shadow has a penumbra rather than an edge.
 *
 * Frames: body-fixed, x → 0° E, y → 90° E, z → north (surface.js); the Sun stands over the
 * subsolar longitude λ☉ on the equator (Mercury's obliquity, 2′, is ignored) and at infinite
 * distance (its parallax across the planet is 0.003°).
 *
 * LIMITS, each said where the result is shown:
 *   · terrain is the DEM's 5.3 km cells: a crater narrower than ~20 km casts no shadow it can
 *     resolve, and a lander's own few-hundred-metre surroundings are not in it;
 *   · the grid stores the horizon only where it can matter (see `FLOOR`): it is recomputed when
 *     the Sun has moved by half the margin — `shadowGridStale` is that rule;
 *   · the shader multiplies the cast shadow onto the slope's own lighting, so on a slope already
 *     turning from the Sun the penumbra is counted twice over one cell — at most 0.9° of Sun.
 *
 * Node gate: tests/mercury-shadow.mjs (a smooth sphere's horizon is −Δθ/2 exactly; a planted
 * wall's horizon and shadow length against closed form; the flat-ground march as the negative
 * control; the GLSL transliterated back; real basins shadowed on their sunward side; the local
 * bound skips only samples that cannot matter — the grid equals a march without it).
 */

import { R_SURFACE_KM } from './surface.js';
import { sunAtMeanAnomaly, discVisibleFraction, discInsolation, ORBIT_MEAN, SOLAR_DAY_DAYS } from './thermal.js';
import { SOLAR_CONSTANT_1AU } from './orbit.js';

const DEG = Math.PI / 180;
export const R_M = R_SURFACE_KM * 1000;

/**
 * The stored horizon is max(true horizon, e − A_MAX − MARGIN): below that floor it cannot touch
 * the Sun's disc while the Sun is within MARGIN of where the grid was computed, so the march stops
 * there (most of the planet costs one or two steps). A_MAX is the largest solar radius seen from
 * Mercury (0.87° at perihelion), rounded up.
 */
export const FLOOR = Object.freeze({ aMaxDeg: 0.9, marginDeg: 0.5 });

/** The grid is stale once the subsolar longitude has moved by more than half the margin. */
export function shadowGridStale(lonSSAtGridDeg, lonSSNowDeg) {
    if (lonSSAtGridDeg == null) return true;
    const d = Math.abs((((lonSSNowDeg - lonSSAtGridDeg) % 360) + 540) % 360 - 180);
    return d > FLOOR.marginDeg / 2;
}

// ── Sampling ─────────────────────────────────────────────────────────────────

/** Bilinear height (m) at a body-frame unit vector — surface.js elevationAt's rule, inlined. */
function heightAtDir(g, x, y, z) {
    const lat = Math.asin(Math.max(-1, Math.min(1, z))), lon = Math.atan2(y, x);
    const fj = Math.min(Math.max((Math.PI / 2 - lat) * g.ny / Math.PI - 0.5, 0), g.ny - 1);
    let fi = (lon + Math.PI) * g.nx / (2 * Math.PI) - 0.5;
    fi -= g.nx * Math.floor(fi / g.nx);
    const j0 = Math.min(Math.floor(fj), g.ny - 2), v = fj - j0;
    const i0 = Math.floor(fi), i1 = i0 + 1 === g.nx ? 0 : i0 + 1, u = fi - i0;
    const Z = g.z, w = g.nx, a = j0 * w, b = a + w;
    return (Z[a + i0] * (1 - u) + Z[a + i1] * u) * (1 - v) + (Z[b + i0] * (1 - u) + Z[b + i1] * u) * v;
}

function gridMax(g) {
    if (g._zMax != null) return g._zMax;
    let m = -Infinity; for (let k = 0; k < g.z.length; k++) if (g.z[k] > m) m = g.z[k];
    Object.defineProperty(g, '_zMax', { value: m, enumerable: false });
    return m;
}

const MAX_STEPS = 4000;
let _tab = null;
function trigTable(dTheta) {
    if (_tab && _tab.d === dTheta) return _tab;
    const c = new Float64Array(MAX_STEPS), s = new Float64Array(MAX_STEPS);
    for (let k = 0; k < MAX_STEPS; k++) { c[k] = Math.cos(k * dTheta); s[k] = Math.sin(k * dTheta); }
    return (_tab = { d: dTheta, c, s });
}

/**
 * The march. From the ground point P (unit vector, height h0 m) along the unit tangent T, the
 * terrain at arc θ stands at Q = (R + h)(P cos θ + T sin θ); its elevation angle from P is
 * atan2((R+h) cos θ − (R+h0), (R+h) sin θ) — exact. The highest ground anywhere (zMax) gives an
 * upper bound that FALLS with θ, so once it is below the horizon found so far nothing further can
 * raise it. Returns the horizon elevation (rad) and the steps taken.
 */
function march(g, Px, Py, Pz, Tx, Ty, Tz, h0, floor, dTheta, Rmax, out, RnearMax = Rmax, nearTheta = 0,
    sample = heightAtDir, ceil = Infinity) {
    const Rp = R_M + h0;
    // Compared through tan H (both run lengths are positive): atan2 only when the horizon rises.
    let H = floor, tH = Math.tan(H), k = 0, n = 0;
    const tab = trigTable(dTheta);
    for (k = 1; k < MAX_STEPS; k++) {
        const th = k * dTheta, c = tab.c[k], s = tab.s[k];
        const Rb = th <= nearTheta ? RnearMax : Rmax;
        // (at k = 1 the slope term below is bounded too: rise ≤ Rb − Rp over Rp·θ)
        if (Rb * c - Rp <= Rb * s * tH && (k > 1 || Rb - Rp <= Rp * th * tH)) {
            if (th <= nearTheta && Rmax > RnearMax) { k = Math.ceil(nearTheta / dTheta); continue; }
            break;
        }
        const qx = Px * c + Tx * s, qy = Py * c + Ty * s, qz = Pz * c + Tz * s;
        const hq = sample(g, qx, qy, qz), Rq = R_M + hq; n++;
        if (k === 1) {
            // Between the point and the first sample the ground is the DEM's bilinear surface; its
            // elevation as θ → 0 is the slope toward the azimuth (on a smooth sphere exactly 0 —
            // without this term the march would see a sphere's 5 km sample at −Δθ/2 and call that dip).
            const sl = Math.atan2(hq - h0, Rp * th);
            if (sl > H) { H = sl; tH = Math.tan(H); }
        }
        if (Rq * c - Rp > Rq * s * tH) { H = Math.atan2(Rq * c - Rp, Rq * s); tH = Math.tan(H); }
        if (H >= ceil) break;
    }
    if (out) out.steps += n;
    return H;
}

/**
 * A LOCAL upper bound on the ground, so the march can stop sooner than the planet's highest point
 * would let it: the highest node in the 5×5 blocks (of NEAR_BLOCK cells) around each block, and
 * the arc within which that bound is guaranteed — the distance to the neighbourhood's edge (two
 * blocks of latitude, and the great-circle distance asin(cos φ sin Δλ) to its bounding meridian).
 * Past that arc the global maximum takes over. A neighbourhood that reaches a pole has no
 * guaranteed arc (the meridians meet there).
 */
const NEAR_BLOCK = 32;
function nearBounds(g) {
    if (g._near) return g._near;
    const B = NEAR_BLOCK, nbx = Math.ceil(g.nx / B), nby = Math.ceil(g.ny / B);
    const bm = new Float64Array(nbx * nby).fill(-Infinity);
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
        const b = ((j / B) | 0) * nbx + ((i / B) | 0), z = g.z[j * g.nx + i];
        if (z > bm[b]) bm[b] = z;
    }
    const nm = new Float64Array(nbx * nby), th = new Float64Array(nby);
    const dθ = Math.PI / g.ny, dλ = 2 * Math.PI / g.nx;
    for (let by = 0; by < nby; by++) {
        const pole = by - 2 < 0 || by + 2 >= nby;
        // the most poleward latitude in the neighbourhood sets the shortest meridian distance
        const φfar = Math.max(Math.abs(Math.PI / 2 - (by - 2) * B * dθ), Math.abs(Math.PI / 2 - (by + 3) * B * dθ));
        th[by] = pole ? 0 : Math.min(2 * B * dθ, Math.asin(Math.cos(Math.min(φfar, Math.PI / 2)) * Math.sin(2 * B * dλ)));
        for (let bx = 0; bx < nbx; bx++) {
            let m = -Infinity;
            for (let dy = -2; dy <= 2; dy++) {
                const yy = by + dy; if (yy < 0 || yy >= nby) continue;
                for (let dx = -2; dx <= 2; dx++) m = Math.max(m, bm[yy * nbx + (((bx + dx) % nbx) + nbx) % nbx]);
            }
            nm[by * nbx + bx] = m;
        }
    }
    const near = { B, nbx, nm, th };
    Object.defineProperty(g, '_near', { value: near, enumerable: false });
    return near;
}

/** One cell of the grid, as an arc (rad): the march's step. */
export const marchStep = (g) => Math.PI / g.ny;

/** The local east / north unit vectors at (lat, lon) in the body frame. */
function enu(latDeg, lonDeg) {
    const φ = latDeg * DEG, λ = lonDeg * DEG, cφ = Math.cos(φ), sφ = Math.sin(φ), cλ = Math.cos(λ), sλ = Math.sin(λ);
    return { P: [cφ * cλ, cφ * sλ, sφ], E: [-sλ, cλ, 0], N: [-sφ * cλ, -sφ * sλ, cφ] };
}

/**
 * The terrain's elevation angle (rad) seen from the ground at (lat, lon), looking toward the
 * compass azimuth `azDeg` (0 = north, 90 = east). `floor` (rad) stops the march early (−π/2: the
 * full horizon).
 */
export function horizonToward(g, latDeg, lonDeg, azDeg, { floor = -Math.PI / 2, stats = null } = {}) {
    const { P, E, N } = enu(latDeg, lonDeg), a = azDeg * DEG, ca = Math.cos(a), sa = Math.sin(a);
    const h0 = heightAtDir(g, P[0], P[1], P[2]);
    return march(g, P[0], P[1], P[2], ca * N[0] + sa * E[0], ca * N[1] + sa * E[1], ca * N[2] + sa * E[2],
        h0, floor, marchStep(g), R_M + gridMax(g), stats);
}

/** The full horizon around a place: elevation (rad) every `azStepDeg` from north through east. */
export function horizonProfile(g, latDeg, lonDeg, { azStepDeg = 1 } = {}) {
    const n = Math.round(360 / azStepDeg), el = new Float32Array(n);
    for (let k = 0; k < n; k++) el[k] = horizonToward(g, latDeg, lonDeg, k * azStepDeg);
    return { azStepDeg, el };
}
/** The profile read at an azimuth (deg), linear between its samples. */
export function horizonAt(profile, azDeg) {
    const n = profile.el.length, f = ((((azDeg / profile.azStepDeg) % n) + n) % n);
    const k0 = Math.floor(f), k1 = (k0 + 1) % n, t = f - k0;
    return profile.el[k0] * (1 - t) + profile.el[k1] * t;
}

/**
 * The same march over ANY height field (the polar stereographic caps, polar.js): `sample(grid, x,
 * y, z)` returns metres at a body-frame unit vector, `zMax` bounds the field, `RnearMax` /
 * `nearTheta` are an optional local bound, and `ceil` (rad) stops once the horizon reaches it —
 * a caller that only needs to know whether a Sun at elevation e with radius ≤ a is hidden stores
 * clamp(H, e − a, e + a), which decides the same visibility. Defaults leave the global march as it was.
 */
export function marchWith(sample, grid, P, T, h0, { floor = -Math.PI / 2, ceil = Infinity, dTheta, zMax,
    RnearMax = null, nearTheta = 0, stats = null } = {}) {
    const Rmax = R_M + zMax;
    return march(grid, P[0], P[1], P[2], T[0], T[1], T[2], h0, floor, dTheta, Rmax, stats,
        RnearMax == null ? Rmax : RnearMax, nearTheta, sample, ceil);
}

/** The local east / north / up frame (exported for polar.js). */
export { enu };

/** The Sun's elevation and compass azimuth (rad) at (lat, lon) with the Sun over λ☉ on the equator. */
export function sunAt(latDeg, lonDeg, lonSSDeg) {
    const φ = latDeg * DEG, d = (lonSSDeg - lonDeg) * DEG;
    const e = Math.asin(Math.max(-1, Math.min(1, Math.cos(φ) * Math.cos(d))));
    const az = Math.atan2(Math.sin(d), -Math.sin(φ) * Math.cos(d));
    return { e, az: az < 0 ? az + 2 * Math.PI : az };
}

/**
 * The cast shadow: the share of the Sun's disc that the terrain leaves, RELATIVE to what the
 * sphere's own horizon leaves (the slope and terminator terms already count that one). A horizon
 * below the sphere's (H ≤ 0) shades nothing. e, H, a in radians.
 */
export function terrainShadow(e, H, a) {
    const v0 = discVisibleFraction(e, a);
    if (v0 <= 1e-6) return 1;
    return Math.min(1, Math.max(0, discVisibleFraction(e - Math.max(H, 0), a) / v0));
}

/** The same in GLSL — the globe's shader interpolates this text; the gate transliterates it back. */
export const SHADOW_GLSL = /* glsl */`
    float discVisible(float e, float a) {
        if (e >= a) return 1.0;
        if (e <= -a) return 0.0;
        float h = e / a;
        return (acos(-h) + h * sqrt(1.0 - h * h)) / 3.14159265;
    }
    float terrainShadow(float e, float H, float a) {
        float v0 = discVisible(e, a);
        if (v0 <= 1e-6) return 1.0;
        return clamp(discVisible(e - max(H, 0.0), a) / v0, 0.0, 1.0);
    }
`;

/**
 * The horizon toward the Sun at every DEM node (radians, same layout as the DEM: rows north →
 * south, columns from 180° W). Where the march stops at the floor the stored value is the floor.
 * Night nodes (the Sun's disc wholly below the sphere's horizon by more than the margin) and the
 * subsolar node store the floor without marching.
 */
export function shadowHorizonGrid(g, lonSSDeg, { out = null, useNear = true } = {}) {
    const { nx, ny } = g, H = out || new Float32Array(nx * ny);
    const lim = (FLOOR.aMaxDeg + FLOOR.marginDeg) * DEG;
    const dT = marchStep(g), Rmax = R_M + gridMax(g), near = nearBounds(g);
    const Sx = Math.cos(lonSSDeg * DEG), Sy = Math.sin(lonSSDeg * DEG);
    const cosL = new Float64Array(nx), sinL = new Float64Array(nx);
    for (let i = 0; i < nx; i++) { const λ = -Math.PI + (i + 0.5) * 2 * Math.PI / nx; cosL[i] = Math.cos(λ); sinL[i] = Math.sin(λ); }
    const stats = { marched: 0, steps: 0 };
    for (let j = 0; j < ny; j++) {
        const φ = Math.PI / 2 - (j + 0.5) * Math.PI / ny, cφ = Math.cos(φ), sφ = Math.sin(φ);
        for (let i = 0; i < nx; i++) {
            const k = j * nx + i;
            const Px = cφ * cosL[i], Py = cφ * sinL[i], Pz = sφ;
            const s = Px * Sx + Py * Sy;                  // sin(e)
            const e = Math.asin(Math.max(-1, Math.min(1, s)));
            const floor = e - lim;
            H[k] = floor;
            if (e < -lim) continue;                       // night beyond the margin
            let Tx = Sx - s * Px, Ty = Sy - s * Py, Tz = -s * Pz;
            const tl = Math.hypot(Tx, Ty, Tz);
            if (tl < 1e-9) continue;                      // the Sun overhead: no azimuth, no shadow
            Tx /= tl; Ty /= tl; Tz /= tl;
            stats.marched++;
            const by = (j / near.B) | 0, nb = by * near.nbx + ((i / near.B) | 0);
            H[k] = useNear ? march(g, Px, Py, Pz, Tx, Ty, Tz, g.z[k], floor, dT, Rmax, stats, R_M + near.nm[nb], near.th[by])
                : march(g, Px, Py, Pz, Tx, Ty, Tz, g.z[k], floor, dT, Rmax, stats);
        }
    }
    return { H, lonSSDeg, stats };
}

// ── The close-up window (plan M2) ───────────────────────────────────────────────
/**
 * A close-up window's finer heights (tiles.js): `win` = { west, east, north, south (deg, west may
 * pass −180 / east pass 180), ppd, w, h, z: Float32Array metres, rows north → south } — texel
 * centres at lon west + (i + ½)/ppd, lat north − (j + ½)/ppd, the GPU's own convention.
 * Outside it the global grid answers.
 */
function windowHeight(win, g, x, y, z, flag) {
    const lat = Math.asin(Math.max(-1, Math.min(1, z))) / DEG, lon = Math.atan2(y, x) / DEG;
    let d = lon - win.west; d -= 360 * Math.floor(d / 360);
    const u = d / (win.east - win.west), v = (win.north - lat) / (win.north - win.south);
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) { if (flag) flag.out = true; return heightAtDir(g, x, y, z); }
    const fx = Math.min(Math.max(u * win.w - 0.5, 0), win.w - 1), fy = Math.min(Math.max(v * win.h - 0.5, 0), win.h - 1);
    const i0 = Math.min(Math.floor(fx), win.w - 2), j0 = Math.min(Math.floor(fy), win.h - 2);
    const a = fx - i0, b = fy - j0, Z = win.z, W = win.w, r0 = j0 * W, r1 = r0 + W;
    return (Z[r0 + i0] * (1 - a) + Z[r0 + i0 + 1] * a) * (1 - b) + (Z[r1 + i0] * (1 - a) + Z[r1 + i0 + 1] * a) * b;
}
function windowMax(win) {
    if (win._zMax != null) return win._zMax;
    let m = -Infinity; for (let k = 0; k < win.z.length; k++) if (win.z[k] > m) m = win.z[k];
    Object.defineProperty(win, '_zMax', { value: m, enumerable: false });
    return m;
}

/**
 * The march of `march` over a window: at the window's own pixel (1/ppd of a degree of arc) while
 * the samples lie in it, then at the global grid's step over the global grid. Same exact
 * great-circle geometry, same falling upper bound, same first-sample slope term.
 */
function marchWindow(win, g, Px, Py, Pz, Tx, Ty, Tz, h0, floor, Rmax, out) {
    const Rp = R_M + h0, flag = { out: false };
    let H = floor, tH = Math.tan(H), th = 0, c = 1, s = 0, n = 0;
    let step = DEG / win.ppd, cd = Math.cos(step), sd = Math.sin(step);
    const coarse = marchStep(g);
    for (let k = 1; k < 20000; k++) {
        const c1 = c * cd - s * sd; s = s * cd + c * sd; c = c1; th += step;
        if (Rmax * c - Rp <= Rmax * s * tH && (k > 1 || Rmax - Rp <= Rp * th * tH)) break;
        const qx = Px * c + Tx * s, qy = Py * c + Ty * s, qz = Pz * c + Tz * s;
        const hq = windowHeight(win, g, qx, qy, qz, flag), Rq = R_M + hq; n++;
        if (k === 1) { const sl = Math.atan2(hq - h0, Rp * th); if (sl > H) { H = sl; tH = Math.tan(H); } }
        if (Rq * c - Rp > Rq * s * tH) { H = Math.atan2(Rq * c - Rp, Rq * s); tH = Math.tan(H); }
        if (flag.out && step < coarse) { step = coarse; cd = Math.cos(step); sd = Math.sin(step); }
    }
    if (out) out.steps += n;
    return H;
}

/** horizonToward over a close-up window (the readout's "terrain toward the Sun" inside it). */
export function horizonTowardWindow(win, g, latDeg, lonDeg, azDeg, { floor = -Math.PI / 2 } = {}) {
    const { P, E, N } = enu(latDeg, lonDeg), a = azDeg * DEG, ca = Math.cos(a), sa = Math.sin(a);
    const h0 = windowHeight(win, g, P[0], P[1], P[2], null);
    return marchWindow(win, g, P[0], P[1], P[2], ca * N[0] + sa * E[0], ca * N[1] + sa * E[1], ca * N[2] + sa * E[2],
        h0, floor, R_M + Math.max(gridMax(g), windowMax(win)), null);
}

/**
 * The horizon toward the Sun over a close-up window, every `stride` window pixels: Float32 rad,
 * nx × ny (rows north → south), node (a, b) at the CENTRE of its texel of an nx × ny texture
 * spanning the window. Floors and night as shadowHorizonGrid.
 */
export function windowHorizonGrid(win, g, lonSSDeg, { stride = 1 } = {}) {
    const nx = Math.ceil(win.w / stride), ny = Math.ceil(win.h / stride), H = new Float32Array(nx * ny);
    const lim = (FLOOR.aMaxDeg + FLOOR.marginDeg) * DEG, Rmax = R_M + Math.max(gridMax(g), windowMax(win));
    const Sx = Math.cos(lonSSDeg * DEG), Sy = Math.sin(lonSSDeg * DEG);
    const W = win.east - win.west, Hd = win.north - win.south;
    const stats = { marched: 0, steps: 0 };
    for (let b = 0; b < ny; b++) {
        const φ = (win.north - (b + 0.5) * Hd / ny) * DEG, cφ = Math.cos(φ), sφ = Math.sin(φ);
        for (let a = 0; a < nx; a++) {
            const λ = (win.west + (a + 0.5) * W / nx) * DEG;
            const Px = cφ * Math.cos(λ), Py = cφ * Math.sin(λ), Pz = sφ, k = b * nx + a;
            const sE = Px * Sx + Py * Sy, e = Math.asin(Math.max(-1, Math.min(1, sE))), floor = e - lim;
            H[k] = floor;
            if (e < -lim) continue;
            let Tx = Sx - sE * Px, Ty = Sy - sE * Py, Tz = -sE * Pz;
            const tl = Math.hypot(Tx, Ty, Tz);
            if (tl < 1e-9) continue;
            Tx /= tl; Ty /= tl; Tz /= tl;
            stats.marched++;
            H[k] = marchWindow(win, g, Px, Py, Pz, Tx, Ty, Tz, windowHeight(win, g, Px, Py, Pz, null), floor, Rmax, stats);
        }
    }
    return { H, nx, ny, lonSSDeg, stats };
}

/** The grid in half floats (radians) for the GPU, same layout. */
export function horizonHalfFloats(H, toHalf) {
    const out = new Uint16Array(H.length);
    for (let k = 0; k < H.length; k++) out[k] = toHalf(H[k]);
    return out;
}

// ── One place over a solar day ───────────────────────────────────────────────

/**
 * The Sun at one place for one 176-day solar day, starting at a perihelion where λ☉ = 0° E,
 * judged against the place's own horizon. Samples are uniform in mean anomaly, i.e. in TIME.
 * Events are crossings of the disc's CENTRE over the horizon (terrain) or over the sphere's
 * horizon (level, no terrain), interpolated between samples.
 */
export function siteSunDay(g, latDeg, lonDeg, { steps = 2880, azStepDeg = 1, profile = null } = {}) {
    const prof = profile || horizonProfile(g, latDeg, lonDeg, { azStepDeg });
    const days = new Float64Array(steps), eDeg = new Float64Array(steps), azDeg = new Float64Array(steps);
    const hDeg = new Float64Array(steps), fluxT = new Float64Array(steps), fluxF = new Float64Array(steps);
    const visT = new Float64Array(steps), lonSS = new Float64Array(steps);
    for (let s = 0; s < steps; s++) {
        const M2 = 4 * Math.PI * s / steps;
        const row = sunAtMeanAnomaly(M2 % (2 * Math.PI));
        const lss = (((row.nuDeg - 1.5 * M2 / DEG) % 360) + 360) % 360;
        const { e, az } = sunAt(latDeg, lonDeg, lss);
        const H = horizonAt(prof, az / DEG);
        const S = SOLAR_CONSTANT_1AU / (row.rAU * row.rAU), a = row.angRadius;
        days[s] = s / steps * SOLAR_DAY_DAYS; lonSS[s] = lss;
        eDeg[s] = e / DEG; azDeg[s] = az / DEG; hDeg[s] = H / DEG;
        visT[s] = discVisibleFraction(e - H, a);
        fluxF[s] = S * discInsolation(e, a);
        fluxT[s] = fluxF[s] * terrainShadow(e, H, a);
    }
    const dt = SOLAR_DAY_DAYS / steps;
    const crossings = (f) => {
        const ev = [];
        for (let s = 0; s < steps; s++) {
            const a = f(s), b = f((s + 1) % steps);
            if ((a <= 0) === (b <= 0)) continue;
            const t = (s + a / (a - b)) * dt;
            ev.push({ kind: b > 0 ? 'rise' : 'set', days: t % SOLAR_DAY_DAYS });
        }
        return ev.sort((x, y) => x.days - y.days);
    };
    const evT = crossings((s) => eDeg[s] - hDeg[s]), evF = crossings((s) => eDeg[s]);
    const litDays = (f) => { let n = 0; for (let s = 0; s < steps; s++) if (f(s) > 0) n++; return n * dt; };
    const longestDark = (f) => {
        let best = 0, run = 0, first = -1, allDark = true;
        for (let s = 0; s < 2 * steps; s++) {
            if (f(s % steps) > 0) { allDark = false; run = 0; if (first < 0) first = s; }
            else { run++; if (run > best) best = run; }
        }
        return allDark ? SOLAR_DAY_DAYS : Math.min(best, steps) * dt;
    };
    let maxE = -Infinity, meanT = 0, meanF = 0;
    for (let s = 0; s < steps; s++) { maxE = Math.max(maxE, eDeg[s]); meanT += fluxT[s]; meanF += fluxF[s]; }
    const fT = (s) => eDeg[s] - hDeg[s], fF = (s) => eDeg[s];
    return {
        latDeg, lonDeg, steps, dayDays: SOLAR_DAY_DAYS, profile: prof,
        days, eDeg, azDeg, hDeg, visT, fluxT, fluxF, lonSS,
        events: { terrain: evT, level: evF },
        litDays: { terrain: litDays(fT), level: litDays(fF) },
        longestDarkDays: { terrain: longestDark(fT), level: longestDark(fF) },
        maxElevationDeg: maxE,
        meanFlux: { terrain: meanT / steps, level: meanF / steps },
        elevationM: heightAtDir(g, ...enu(latDeg, lonDeg).P),
    };
}

/**
 * Where in the solar day (Earth days after the perihelion with λ☉ = 0° E) the Sun now stands:
 * a mean anomaly M (0..2π) is one of two moments of the solar day, half a day apart, whose λ☉
 * differ by 180°; the one matching the drawn subsolar longitude is it.
 */
export function solarDayNow(M, lonSSNowDeg) {
    const row = sunAtMeanAnomaly(((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
    const l0 = (((row.nuDeg - 1.5 * row.M / DEG) % 360) + 360) % 360;
    const dist = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
    const second = dist(l0 + 180, lonSSNowDeg) < dist(l0, lonSSNowDeg);
    return ((row.M + (second ? 2 * Math.PI : 0)) / (4 * Math.PI)) * SOLAR_DAY_DAYS;
}

export { ORBIT_MEAN };

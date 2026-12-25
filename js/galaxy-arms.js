/**
 * galaxy-arms.js — the Milky Way's spiral arms as MEASURED, for the Galaxy Map.
 * PURE (no DOM, no three.js): node-gated by tests/galaxy-arms.mjs.
 *
 * WHAT IS MEASURED
 *   Reid et al. 2019 (ApJ 885, 131) fitted log-periodic spirals with one
 *   "kink" each to ~200 trigonometric parallaxes of high-mass star-forming
 *   regions. js/galaxy-arms-data.js is their Table 2 and Table 1, read from
 *   the paper's own source by scripts/build-galaxy-arms.py — nothing here is
 *   typed from it. Their form:
 *
 *       ln(R / R_kink) = −(β − β_kink) · tan ψ
 *
 *   β = galactocentric azimuth, 0 toward the Sun, increasing in the direction
 *   of Galactic rotation; ψ = one pitch angle for β ≤ β_kink, another beyond.
 *   Arms TRAIL: R falls as β grows. (Until 2026-12-25 the map drew four
 *   identical 13° spirals whose radius GREW with β — leading arms, i.e. the
 *   Galaxy mirrored.)
 *
 * THE FRAME
 *   The map's disc plane is (x, z) with the Sun on +x and l = 90° toward +z,
 *   which is the direction of rotation: so β = atan2(z, x) exactly.
 *   Lengths are scaled by SUN_R / R0 (26,673 ly per 8.15 kpc — the map's own
 *   solar radius; 0.3 % off the true ly/kpc), so the Sun sits at β = 0, R0.
 *
 * WHAT IS NOT MEASURED, and is said so on every segment (`kind`, `basis`)
 *   The parallaxes cover roughly the near third of the disc. Each segment is
 *     'measured'    — inside the azimuth range the parallax sources cover;
 *     'constrained' — the same fitted spiral between that range and the arm's
 *                  OBSERVED fourth-quadrant tangency (CO / HI), which the
 *                  paper's fit used as a prior;
 *     'extended' — beyond any of the paper's data: the paper's own stated
 *                  continuation where it gives one (Sagittarius–Carina: ~10°
 *                  pitch past its tangency, and inward to the bar "invoking
 *                  symmetry with the Norma arm"; Outer: near-zero pitch into
 *                  the third quadrant; Perseus: ~9° inward, and "appears to
 *                  weaken and possibly die out in the third quadrant"), else
 *                  the fitted spiral carried on. EXTRAPOLATION — drawn fainter;
 *                  where each one stops is a display choice in RULES;
 *     'joined'   — one log spiral between two MEASURED ends that the
 *                  literature treats as one arm: Outer → Norma round the far
 *                  side (the fitted Outer spiral, wound on one turn, lands
 *                  within a few % of Norma's kink radius by itself — gated),
 *                  and Scutum–Centaurus → the one measured source of the
 *                  Outer Scutum–Centaurus arm.
 *   Arm WIDTH is the paper's: Gaussian σ at the kink, growing 42 pc per kpc.
 *   How bright an arm is drawn is a display choice (galaxy-disc.js).
 */
import { REID2019 } from './galaxy-arms-data.js';

export const SUN_R = 26673;                       // ly, the map's solar radius
export const LY_PER_KPC = SUN_R / REID2019.r0Kpc; // the map's scale
const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** Display / extrapolation choices — none of these is a measurement. */
export const RULES = Object.freeze({
    edgeKpc: 15.5,          // an outward extrapolation stops at this radius
    perseusInnerKpc: 5.5,   // Perseus inward stops here: carried further at its 8.7° it runs into the Norma–Outer arm,
                            // which the paper argues it does NOT join
    fadeDeg: 40,            // an arm's free end fades over this much azimuth
    outerBackDeg: 44,       // Outer arm: extended this far past its data (further out it would cross Perseus)
    // Reid et al. 2019 §4.3 (read from the paper's text, not a table):
    sgrOuterPitchDeg: 10,   // "we decrease the pitch angle to 10°" beyond the 4th-quadrant tangency
    sgrBarXY: Object.freeze([-3, -3]),   // "extend the Sagittarius arm inward to the Galactic bar near (−3,−3) kpc" (their X = toward l = 90°, Y = toward the Sun)
    perseusOutFadeAll: true,             // "appears to weaken and possibly die out in the 3rd quadrant"
    dWdRPcPerKpc: 42,       // Reid et al.: width growth, adopted from Reid 2014
    minWidthLy: 250,
    amp: Object.freeze({ measured: 1.0, constrained: 1.0, joined: 0.8, extended: 0.55 }),
    localAmp: 0.6,          // the Local arm is a segment, not a major arm
    maserMaxFracErr: 0.2,   // sources drawn: parallax known to 20 %
});

const ARM = Object.fromEntries(REID2019.arms.map(a => [a.name, a]));

/** Radius (kpc) of a published arm at azimuth β (deg) — the paper's form, on
 *  either side of the kink, with no limit on β. */
export function publishedRadiusKpc(name, betaDeg) {
    const a = ARM[name];
    const psi = betaDeg <= a.betaKinkDeg ? a.pitchBelowDeg : a.pitchAboveDeg;
    return a.rKinkKpc * Math.exp(-(betaDeg - a.betaKinkDeg) * RAD * Math.tan(psi * RAD));
}
/** Azimuth (deg) at which a published arm's branch reaches radius rKpc. */
function betaAtRadius(name, rKpc, below) {
    const a = ARM[name];
    const t = Math.tan((below ? a.pitchBelowDeg : a.pitchAboveDeg) * RAD);
    return a.betaKinkDeg - Math.log(rKpc / a.rKinkKpc) / t / RAD;
}

/** Where a parallax source is in the disc plane (ly) — d = 1/π. */
export function maserPosition(m) {
    const [name, l, b, par, err, arm] = m;
    const d = (1 / par) * LY_PER_KPC;
    const x = SUN_R - d * Math.cos(b * RAD) * Math.cos(l * RAD);
    const z = d * Math.cos(b * RAD) * Math.sin(l * RAD);
    return { name, arm, x, z, y: d * Math.sin(b * RAD), fracErr: err / par,
             betaDeg: Math.atan2(z, x) / RAD, rKpc: Math.hypot(x, z) / LY_PER_KPC };
}
export const MASERS = Object.freeze(REID2019.masers.map(maserPosition));

/** Azimuth (deg, negative) of a published arm's fourth-quadrant tangency. */
export function tangencyBeta(name) {
    let best = 360, at = 0;
    for (let b = -1; b >= -170; b -= 0.02) {
        const R = publishedRadiusKpc(name, b), x = R * Math.cos(b * RAD), z = R * Math.sin(b * RAD);
        let l = Math.atan2(z, REID2019.r0Kpc - x) / RAD; if (l < 0) l += 360;
        if (l < best) { best = l; at = b; }
    }
    return at;
}

// ── the chains ──────────────────────────────────────────────────────────────
// A piece is [armName, fromDeg, toDeg, kind] on that arm's published spiral,
// or ['join', fromDeg, toDeg, rFromKpc, rToKpc] — a single log spiral between
// two radii. Chain azimuth runs on past 360°, so a chain never has to wrap.
function pieces() {
    const osc = MASERS.find(m => m.arm === 'OSC');
    const N = ARM.Norma, O = ARM.Outer, S = ARM['Sct-Cen'], G = ARM['Sgr-Car'], P = ARM.Perseus, L = ARM.Local;
    const oscBeta = osc.betaDeg - 360;          // one turn behind Sct–Cen's data
    const tN = tangencyBeta('Norma'), tS = tangencyBeta('Sct-Cen'), tG = tangencyBeta('Sgr-Car');
    // Sagittarius–Carina past its tangency: the paper's 10° pitch, out to the edge
    const rG = publishedRadiusKpc('Sgr-Car', tG);
    const gOut = tG - Math.log(RULES.edgeKpc / rG) / Math.tan(RULES.sgrOuterPitchDeg * RAD) / RAD;
    // … and inward to the bar: (X, Y) = (−3, −3) kpc is azimuth 225°, radius 4.24 kpc
    const [bx, by] = RULES.sgrBarXY;
    const gInBeta = ((Math.atan2(bx, by) / RAD) + 360) % 360, gInR = Math.hypot(bx, by);
    return [
        { name: 'Norma–Outer', label: 'Norma–Outer Arm', amp: 1, parts: [
            ['Outer', O.betaRangeDeg[0] - RULES.outerBackDeg, O.betaRangeDeg[0], 'extended'],
            ['Outer', O.betaRangeDeg[0], O.betaKinkDeg, 'measured'],
            ['Outer', O.betaKinkDeg, O.betaRangeDeg[1], 'measured'],
            ['join', O.betaRangeDeg[1], tN + 360,
                publishedRadiusKpc('Outer', O.betaRangeDeg[1]), publishedRadiusKpc('Norma', tN), 'joined'],
            ['Norma', tN + 360, N.betaRangeDeg[0] + 360, 'constrained', 360],
            ['Norma', N.betaRangeDeg[0] + 360, N.betaKinkDeg + 360, 'measured', 360],
            ['Norma', N.betaKinkDeg + 360, N.betaRangeDeg[1] + 360, 'measured', 360],
        ] },
        { name: 'Scutum–Centaurus', label: 'Scutum–Centaurus Arm', amp: 1, parts: [
            ['join', oscBeta, tS, osc.rKpc, publishedRadiusKpc('Sct-Cen', tS), 'joined'],
            ['Sct-Cen', tS, S.betaRangeDeg[0], 'constrained'],
            ['Sct-Cen', S.betaRangeDeg[0], S.betaKinkDeg, 'measured'],
            ['Sct-Cen', S.betaKinkDeg, S.betaRangeDeg[1], 'measured'],
        ] },
        { name: 'Sagittarius–Carina', label: 'Sagittarius–Carina Arm', amp: 1, parts: [
            ['join', gOut, tG, RULES.edgeKpc, rG, 'extended'],
            ['Sgr-Car', tG, G.betaRangeDeg[0], 'constrained'],
            ['Sgr-Car', G.betaRangeDeg[0], G.betaKinkDeg, 'measured'],
            ['Sgr-Car', G.betaKinkDeg, G.betaRangeDeg[1], 'measured'],
            ['join', G.betaRangeDeg[1], gInBeta, publishedRadiusKpc('Sgr-Car', G.betaRangeDeg[1]), gInR, 'extended'],
        ] },
        { name: 'Perseus', label: 'Perseus Arm', amp: 1, parts: [
            ['Perseus', betaAtRadius('Perseus', RULES.edgeKpc, true), P.betaRangeDeg[0], 'extended'],
            ['Perseus', P.betaRangeDeg[0], P.betaKinkDeg, 'measured'],
            ['Perseus', P.betaKinkDeg, P.betaRangeDeg[1], 'measured'],
            ['Perseus', P.betaRangeDeg[1], betaAtRadius('Perseus', RULES.perseusInnerKpc, false), 'extended'],
        ] },
        { name: 'Local', label: 'Local Arm (Orion Spur)', amp: RULES.localAmp, parts: [
            ['Local', L.betaRangeDeg[0], L.betaRangeDeg[1], 'measured'],
        ] },
    ];
}

function buildSegments() {
    const out = [];
    pieces().forEach((ch, ci) => {
        const first = out.length;
        for (const p of ch.parts) {
            let b0, b1, r0, r1, kind, arm, w0;
            if (p[0] === 'join') {
                [, b0, b1, r0, r1, kind] = p; arm = null;
            } else {
                let shift;
                [arm, b0, b1, kind, shift = 0] = p;
                r0 = publishedRadiusKpc(arm, b0 - shift); r1 = publishedRadiusKpc(arm, b1 - shift);
            }
            if (!(b1 > b0)) throw new Error(`${ch.name}: empty piece ${p}`);
            const t = -Math.log(r1 / r0) / ((b1 - b0) * RAD);       // tan ψ
            out.push({ chain: ci, chainName: ch.name, arm, kind,
                       b0: b0 * RAD, b1: b1 * RAD, lnR0: Math.log(r0 * LY_PER_KPC), t,
                       cosPsi: 1 / Math.hypot(1, t), amp: ch.amp * RULES.amp[kind], fade0: 0, fade1: 0, c0: 0 });
        }
        // width: σ(R) = σ_kink + dW/dR·(R − R_kink) for the arm a piece is on;
        // a join carries the width law of the measured piece next to it.
        const segs = out.slice(first);
        const law = (name) => (ARM[name].widthKpc - RULES.dWdRPcPerKpc / 1000 * ARM[name].rKinkKpc) * LY_PER_KPC;
        segs.forEach((s, i) => {
            const src = s.arm || (segs[i + 1] && segs[i + 1].arm) || (segs[i - 1] && segs[i - 1].arm);
            s.c0 = Math.SQRT2 * law(src);
        });
        // free ends fade; an 'extended' end piece fades over its whole length if shorter
        const a = segs[0], z = segs[segs.length - 1];
        a.fade0 = Math.min(RULES.fadeDeg * RAD, a.b1 - a.b0);
        z.fade1 = Math.min((z.kind === 'measured' ? 12 : RULES.fadeDeg) * RAD, z.b1 - z.b0);
        if (a.kind === 'measured') a.fade0 = Math.min(12 * RAD, a.b1 - a.b0);
        if (ch.name === 'Perseus' && RULES.perseusOutFadeAll) a.fade0 = a.b1 - a.b0;
    });
    for (const s of out) if (s.b1 - s.b0 >= TAU) throw new Error('a segment spans a full turn: ' + s.chainName);
    return Object.freeze(out.map(Object.freeze));
}

export const ARM_SEGMENTS = buildSegments();
export const ARM_CHAINS = Object.freeze(pieces().map((c, i) => Object.freeze({ index: i, name: c.name, label: c.label })));
/** √2·(dσ/dR): the arm e-fold width's growth with radius (ly per ly). */
export const WIDTH_SLOPE = Math.SQRT2 * RULES.dWdRPcPerKpc / 1000;

const smooth01 = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/** Ridge radius (ly) of a segment at chain azimuth β (rad). */
export const segmentRadius = (s, beta) => Math.exp(s.lnR0 - (beta - s.b0) * s.t);
/** e-fold width w = √2·σ (ly) of a segment at radius r (ly). */
export const segmentWidth = (s, r) => Math.max(RULES.minWidthLy, s.c0 + WIDTH_SLOPE * r);
/** Amplitude of a segment at chain azimuth β: its weight × the end fades. */
export function segmentAmp(s, beta) {
    let a = s.amp;
    if (s.fade0 > 0) a *= smooth01((beta - s.b0) / s.fade0);
    if (s.fade1 > 0) a *= smooth01((s.b1 - beta) / s.fade1);
    return a;
}

/**
 * Every arm's contribution at (x, z) ly. Mirrors GALAXY_ARMS_GLSL exactly.
 * d > 0 is OUTSIDE a ridge. Returns the three sums the disc light reads and
 * the nearest ridge.
 */
export function armsAt(x, z) {
    const r = Math.max(1, Math.hypot(x, z)), lnr = Math.log(r), th = Math.atan2(z, x);
    let arm = 0, lane = 0, ridge = 0, near = null;
    for (const s of ARM_SEGMENTS) {
        const beta = s.b0 + (((th - s.b0) % TAU) + TAU) % TAU;
        if (beta > s.b1) continue;
        const d = (lnr - s.lnR0 + (beta - s.b0) * s.t) * r * s.cosPsi;
        const w = segmentWidth(s, r), a = segmentAmp(s, beta);
        if (!near || Math.abs(d) < Math.abs(near.d)) near = { d, w, amp: a, chain: s.chain, chainName: s.chainName, kind: s.kind };
        if (Math.abs(d) > 6 * w) continue;
        const ww = d > 0 ? w * 2.2 : w;
        arm += a * Math.exp(-((d / ww) ** 2));
        lane += a * Math.exp(-(((d + 1.2 * w) / (0.6 * w)) ** 2));
        ridge += a * Math.exp(-((d / (0.7 * w)) ** 2));
    }
    return { arm, lane, ridge, near };
}

/**
 * A random point on the arms' ridges (for the page's particles): a segment
 * chosen by azimuth span × weight, azimuth uniform in it (so, like the old
 * law, more stars per light-year of arm toward the centre), thinned by the
 * end fades. `rand` is a () => [0, 1) source. Returns the ridge point, the
 * arm's width there and the unit vector across the arm (outward).
 */
const SPAN = ARM_SEGMENTS.map(s => (s.b1 - s.b0) * s.amp);
const SPAN_SUM = SPAN.reduce((a, b) => a + b, 0);
export function sampleArm(rand = Math.random) {
    for (let guard = 0; guard < 200; guard++) {
        let u = rand() * SPAN_SUM, i = 0;
        while (i < SPAN.length - 1 && u > SPAN[i]) { u -= SPAN[i]; i++; }
        const s = ARM_SEGMENTS[i];
        const beta = s.b0 + rand() * (s.b1 - s.b0);
        if (rand() > segmentAmp(s, beta) / s.amp) continue;
        const r = segmentRadius(s, beta);
        const c = Math.cos(beta), sn = Math.sin(beta);
        // across the arm, outward: the radial direction turned by the pitch
        // (the gradient of ln r + t·β: r̂ + t·θ̂)
        const nx = (c - s.t * sn) * s.cosPsi, nz = (sn + s.t * c) * s.cosPsi;
        return { x: r * c, z: r * sn, r, beta, w: segmentWidth(s, r), nx, nz, chain: s.chain, kind: s.kind };
    }
    throw new Error('sampleArm: no sample');
}

/** Where to put a chain's name: on its ridge at azimuth betaDeg (chain azimuth). */
export function ridgePoint(chainIndex, betaDeg) {
    const b = betaDeg * RAD;
    const s = ARM_SEGMENTS.find(q => q.chain === chainIndex && b >= q.b0 && b <= q.b1);
    if (!s) return null;
    const r = segmentRadius(s, b);
    return { x: r * Math.cos(b), z: r * Math.sin(b), r };
}

/**
 * Galactic longitude (deg, 0–360) at which the line of sight from the Sun is
 * tangent to a published arm in the fourth quadrant — the check against the
 * paper's own column 3. Uses the paper's form only.
 */
export function tangencyLongitude(name) {
    let best = 360;
    for (let b = -1; b >= -170; b -= 0.02) {
        const R = publishedRadiusKpc(name, b), x = R * Math.cos(b * RAD), z = R * Math.sin(b * RAD);
        let l = Math.atan2(z, REID2019.r0Kpc - x) / RAD; if (l < 0) l += 360;
        if (l < best) best = l;
    }
    return best;
}

// ── GLSL ────────────────────────────────────────────────────────────────────
const f = (v) => { const s = String(+v.toPrecision(9)); return /[.e]/.test(s) ? s : s + '.0'; };
const fadeGlsl = (s) => {
    let g = f(s.amp);
    const sm = (e) => `gaSm(${e})`;
    if (s.fade0 > 0) g += ` * ${sm(`(b - ${f(s.b0)}) / ${f(s.fade0)}`)}`;
    if (s.fade1 > 0) g += ` * ${sm(`(${f(s.b1)} - b) / ${f(s.fade1)}`)}`;
    return g;
};
/**
 * GLSL: void gdArms(float r, float th, out float arm, out float lane, out float ridge)
 * — r (ly) and th = atan(z, x) of a point in the disc plane. GENERATED from
 * ARM_SEGMENTS, one straight-line block per segment; scalar only, so the node
 * gate can transliterate it back and run it against armsAt().
 */
export const GALAXY_ARMS_GLSL = /* glsl */`
float gaSm(float t) { float c = clamp(t, 0.0, 1.0); return c * c * (3.0 - 2.0 * c); }
void gaSeg(float d, float w, float a, inout float arm, inout float lane, inout float ridge) {
    if (abs(d) > 6.0 * w) return;
    float ww = d > 0.0 ? w * 2.2 : w;
    float q = d / ww;
    arm += a * exp(-q * q);
    float l = (d + 1.2 * w) / (0.6 * w);
    lane += a * exp(-l * l);
    float g = d / (0.7 * w);
    ridge += a * exp(-g * g);
}
void gdArms(float r, float th, out float arm, out float lane, out float ridge) {
    arm = 0.0; lane = 0.0; ridge = 0.0;
    float lnr = log(r);
    float ws = ${f(WIDTH_SLOPE)} * r;
    float b;
${ARM_SEGMENTS.map(s => `    b = ${f(s.b0)} + mod(th - ${f(s.b0)}, 6.28318531);
    if (b <= ${f(s.b1)}) gaSeg((lnr - ${f(s.lnR0)} + (b - ${f(s.b0)}) * ${f(s.t)}) * r * ${f(s.cosPsi)}, max(${f(RULES.minWidthLy)}, ${f(s.c0)} + ws), ${fadeGlsl(s)}, arm, lane, ridge);`).join('\n')}
}
`;

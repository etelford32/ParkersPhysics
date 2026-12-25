/**
 * flux-rope/view.js — the 3D heliosphere view of the Flux Rope Simulator.
 *
 * GLSL/WASM stack (decision on record in FLUX_ROPE_SIMULATOR_PLAN.md §2):
 * a WebGL fragment shader RAYMARCHES the rope train in true 3D — the same
 * tapered-torus + Gold-Hoyle/Lundquist math as the kernel
 * (FLUX_ROPE_PHYSICS_SPEC.md §3–§4, §10 superposition), evaluated along
 * camera rays as a signed distance to the axis circle minus σ(ψ). The
 * kernel's fr_field_at is the ORACLE for this shader: change the field
 * math in rust-flux-rope/src/rope.rs first, re-run the gates, then mirror
 * here. Up to MAX_VIEW_ROPES = 6 ropes (kernel cap — moves in lockstep
 * with rust-flux-rope MAX_ROPES), rendered as layered translucent shells
 * colored by local Bz (red south / blue north).
 *
 * Camera: orbit (drag) + zoom (wheel) + double-click reset, z = ecliptic
 * north. The SAME camera projects the 2D overlay (ensemble member axis
 * circles — faded by particle-filter weight when assimilation is active —
 * body labels, hints), so shader and annotations never disagree about
 * where things are.
 *
 * Pure rendering: no fetch, no kernel calls — the page feeds it the rope
 * train, member params (+ optional weights), per-rope kinematic probes,
 * and the scrub time.
 *
 * COMPOUNDING IS RENDERED (2026-07-30): the shader mirrors the kernel's
 * §15/§16 two-lobe boundary distortion f(θ) + §18 pancaking g(θ) (rope.rs
 * boundary_distortion — compressed boundary σ_eff = σ·g·f, reference
 * mapping ŝ = s/(g·f), flux-conservation boost 1/f), and the §14/§17
 * front-side sheath shell (fixed-k or Farris–Russell standoff, shaded by
 * the Rankine–Hugoniot X(M)). The LIVE inputs ride the probes argument of
 * draw(): per-rope rearC comes from the kernel's fr_rear_c_at each frame
 * (oracle-direct — the follower's squeeze on its leader is never
 * re-derived here), apexVKms/upstreamKms feed the wake-conditioned shock
 * Mach. X(M)/FR(M)/V_MS are pure mirrors below, pinned against the
 * kernel's fr_compression_x / fr_standoff_fr / fr_v_ms_kms probes by
 * tests/flux-rope-kernel-smoke.mjs — if the kernel formulas move, that
 * gate fails until this file is re-synced.
 *
 * Remaining display-only omissions: per-member lobes in the overlay
 * spaghetti (axis circles only), and the sheath's OU Bz texture (the
 * shell is drawn as compressed-pileup glow, not a field realization).
 * §16 wake KINEMATICS are honored — the page passes each
 * rope's EFFECTIVE w/Γ from the kernel getters (fr_rope_w_eff_kms /
 * fr_rope_gamma_eff), so follower positions match the kernel; member
 * spaghetti uses the fit-level effective w with each member's own v0/Γ —
 * an approximation (a member's true wake depends on its leader's draw).
 */

const AU_KM = 1.495978707e8;
const RSUN_KM = 6.957e5;
import { axisK, axisLengthFactor, axisCurve } from './axis.js';
import { cameraBasis, projectPoint, easePose, poseClose, POSE_LIMITS } from './camera-shots.js';

export const MAX_VIEW_ROPES = 6;
/** Active regions the shader's Sun can carry (setSun). */
export const MAX_SUN_REGIONS = 8;

/** Per-rope accent for the overlay median axes
 *  (cyan, violet, amber, green, rose, periwinkle). */
const ROPE_STROKES = [
    'rgba(170, 235, 255, 0.55)',
    'rgba(199, 146, 234, 0.55)',
    'rgba(255, 180, 84, 0.55)',
    'rgba(127, 230, 195, 0.55)',
    'rgba(255, 138, 168, 0.55)',
    'rgba(158, 186, 255, 0.55)',
];

/** Mirror of rust rope::Frame::new (local east/north at the launch dir). */
export function ropeFrame(lonDeg, latDeg, tiltDeg) {
    const phi = lonDeg * Math.PI / 180, theta = latDeg * Math.PI / 180, gam = tiltDeg * Math.PI / 180;
    const eDir = [Math.cos(theta) * Math.cos(phi), Math.cos(theta) * Math.sin(phi), Math.sin(theta)];
    let eE = [-eDir[1], eDir[0], 0]; // ê_N × ê_dir with ê_N = ẑ
    const n = Math.hypot(eE[0], eE[1]);
    eE = n < 1e-9 ? [0, 1, 0] : [eE[0] / n, eE[1] / n, 0];
    const eN = [
        eDir[1] * eE[2] - eDir[2] * eE[1],
        eDir[2] * eE[0] - eDir[0] * eE[2],
        eDir[0] * eE[1] - eDir[1] * eE[0],
    ];
    const eP = [
        Math.cos(gam) * eE[0] + Math.sin(gam) * eN[0],
        Math.cos(gam) * eE[1] + Math.sin(gam) * eN[1],
        Math.cos(gam) * eE[2] + Math.sin(gam) * eN[2],
    ];
    const nHat = [
        eDir[1] * eP[2] - eDir[2] * eP[1],
        eDir[2] * eP[0] - eDir[0] * eP[2],
        eDir[0] * eP[1] - eDir[1] * eP[0],
    ];
    return { eDir, eP, nHat };
}

/**
 * JS twin of the shader's envSdf (spec §19.3.2), line for line, so a node
 * gate can hold the GLSL's geometry to the kernel's own `fieldAt().envelope`
 * (tests/flux-rope-train-health.mjs §9): signed distance from p to the
 * shared sleeve of a merged pair (negative inside it). `frame` is the
 * LEADER's; dI/sI and dJ/sJ the two ropes' apex distance and apex σ;
 * deltaFlat the kernel's flat sleeve thickness (fr_envelope_at which 2).
 * Any consistent length unit.
 */
export function envelopeSdf(frame, dI, sI, dJ, sJ, deltaFlat, p) {
    return envelopeChainSdf(frame, [[dI, sI], [dJ, sJ]], deltaFlat, p);
}

/**
 * §19.3.3 the chain form (a body of ≥ 3, and a pair as its two-member case):
 * `members` = [[d, σ], …] FRONT first, every circle in the FRONT member's
 * `frame`; the hull is the union of the tapered capsules between neighbours
 * and the sleeve wraps the NEAREST capsule (rope.rs body_envelope_field).
 */
export function envelopeChainSdf(frame, members, deltaFlat, p) {
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const circle = (dAu, sigAu) => {
        const halfD = 0.5 * dAu;
        const u = dot(p, frame.eDir), w = dot(p, frame.eP);
        const qu = u - halfD;
        const rho = Math.hypot(qu, w);
        let psi = Math.atan2(w, -qu);
        if (psi < 0) psi += 6.28318530718;
        const sh = Math.sin(0.5 * psi), taper = sh * sh;
        const a = halfD + halfD * qu / Math.max(rho, 1e-9), b = halfD * w / Math.max(rho, 1e-9);
        const nPt = [0, 1, 2].map((c) => frame.eDir[c] * a + frame.eP[c] * b);
        return { ok: rho >= 1e-6, nPt, r: sigAu * taper, taper };
    };
    const C = members.map(([d, s]) => circle(d, s));
    if (C.length < 2 || C.some((c) => !c.ok) || !(deltaFlat > 0)) return 1e9;
    let best = 1e9, bestGap = Infinity;
    for (let s = 0; s + 1 < C.length; s++) {
        const I = C[s], J = C[s + 1];
        const seg = [0, 1, 2].map((c) => I.nPt[c] - J.nPt[c]);
        const l2 = dot(seg, seg);
        const tt = l2 > 1e-12 ? Math.min(Math.max(dot([0, 1, 2].map((c) => p[c] - J.nPt[c]), seg) / l2, 0), 1) : 0.5;
        const q = [0, 1, 2].map((c) => J.nPt[c] + seg[c] * tt);
        const rIn = J.r + tt * (I.r - J.r);
        const taper = J.taper + tt * (I.taper - J.taper);
        const delta = deltaFlat * taper;
        const dist = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (dist < rIn) return rIn - dist;             // inside the hull
        if (dist - rIn < bestGap) { bestGap = dist - rIn; best = Math.max(rIn - dist, dist - (rIn + delta)); }
    }
    return best;
}

/**
 * The envelope fields of rope r's probe for `draw()`, read from the kernel:
 * a §19.3.3 body sleeve this rope carries as the body's REAR-MOST member
 * (bodyAt / bodyMembers — the chain, front first, B signed by ψ_net), else
 * the §19.3.2 pair sleeve it carries as a follower. {} = none.
 */
export function envelopeProbe(kernel, r, tS) {
    if (kernel.bodyAt) {
        const b = kernel.bodyAt(r, tS);
        if (b.n >= 3 && b.delta > 0) {
            const chain = kernel.bodyMembers(r, tS);
            if (chain.length >= 3) return { envLead: chain[0], envDeltaKm: b.delta, envBNt: Math.sign(b.psi) * b.b, envChain: chain };
        }
    }
    if (!kernel.envelopeAt) return {};
    const { b, delta } = kernel.envelopeAt(r, tS);
    return delta > 0 ? { envLead: kernel.ropeLeader(r), envDeltaKm: delta, envBNt: b } : {};
}

/** Mirror of rust kinematics::Dbm::apex_km (closed-form DBM). */
// §23 axis mirrors live in ./axis.js (pure — the stability layer imports them too).
export { axisK, axisLengthFactor, axisCurve };

export function dbmApexKm(d0Km, v0Kms, wKms, gammaPerKm, tS) {
    const dv0 = v0Kms - wKms;
    if (Math.abs(gammaPerKm) < 1e-30 || dv0 === 0) return d0Km + v0Kms * tS;
    const sgn = Math.sign(dv0);
    return d0Km + wKms * tS + sgn * Math.log(1 + gammaPerKm * Math.abs(dv0) * tS) / gammaPerKm;
}

/** σ_apex(d) mirror. */
export function sigmaApexKm(sigma1AuAu, dKm, nSigma) {
    return sigma1AuAu * AU_KM * Math.pow(dKm / AU_KM, nSigma);
}

// ── Shock mirrors (spec §14/§17 — pinned against fr_compression_x /
//    fr_standoff_fr / fr_v_ms_kms by tests/flux-rope-kernel-smoke.mjs) ────────

/** Fast-magnetosonic speed [km/s] (kinematics::V_MS_KMS mirror). */
export const V_MS_KMS = 70;

/** Rankine–Hugoniot compression X(M), γ = 5/3, → 1 at M ≤ 1, capped at 4. */
export function compressionX(mach) {
    if (!(mach > 1)) return 1;
    const m2 = mach * mach;
    return Math.min((8 / 3) * m2 / ((2 / 3) * m2 + 2), 4);
}

/** Farris–Russell standoff ratio FR(M), γ = 5/3, capped at 3 toward M → 1⁺. */
export function standoffFr(mach) {
    if (!(mach > 1)) return 3;
    const m2 = mach * mach;
    return Math.min(((2 / 3) * m2 + 2) / ((8 / 3) * (m2 - 1)), 3);
}

const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

// True-3D raymarch of the train. World units: AU, z = ecliptic north.
// Rope SDF and field math are verbatim ports of rope.rs (kernel = oracle).
const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2  u_res;
uniform vec3  u_camPos;
uniform vec3  u_camRight;
uniform vec3  u_camUp;
uniform vec3  u_camFwd;
uniform float u_tanHalfFov;
uniform int   u_ropeCount;
uniform vec3  u_eDir[${MAX_VIEW_ROPES}];
uniform vec3  u_eP[${MAX_VIEW_ROPES}];
uniform vec3  u_nHat[${MAX_VIEW_ROPES}];
uniform float u_dAu[${MAX_VIEW_ROPES}];
uniform float u_sigApexAu[${MAX_VIEW_ROPES}];
uniform float u_tPerAu[${MAX_VIEW_ROPES}];
uniform float u_bAxis[${MAX_VIEW_ROPES}];
uniform float u_hand[${MAX_VIEW_ROPES}];
uniform float u_profile[${MAX_VIEW_ROPES}];
uniform float u_bScale;
uniform float u_stepPx;      // march step floor in pixels (crossings are bisected)
// §15/§16/§18 boundary distortion + §14/§17 sheath, per rope (JS-cooked
// per frame from kernel probes; all zeros/ones = the legacy circular view).
uniform float u_frontC[${MAX_VIEW_ROPES}];   // static §15 lobe [0, 0.6]
uniform float u_rearC[${MAX_VIEW_ROPES}];    // LIVE §16 squeeze via fr_rear_c_at [0, 0.75]
uniform float u_pancakeA[${MAX_VIEW_ROPES}]; // §18 aspect (1 = circular)
uniform float u_axisK[${MAX_VIEW_ROPES}];   // §23 k = 90°/α (1 = the §3 circle)
uniform vec4  u_style[${MAX_VIEW_ROPES}];  // DISPLAY: rgb = the rope's identity tint (0 = none), a = ghost (a PREDICTED rope)
// The Sun as a body (setSun): DISPLAY radius [AU] (0 = the legacy point
// glow), Carrington longitude of the central meridian, and up to
// ${MAX_SUN_REGIONS} active regions as unit directions in this frame (leading and
// following spot), angular size, heat (CME odds) and launch flash.
uniform float u_sunR;
uniform float u_sunL0;
uniform int   u_arCount;
uniform vec3  u_arLead[${MAX_SUN_REGIONS}];
uniform vec3  u_arFoll[${MAX_SUN_REGIONS}];
uniform float u_arSize[${MAX_SUN_REGIONS}];
uniform float u_arHeat[${MAX_SUN_REGIONS}];
uniform float u_arFlash[${MAX_SUN_REGIONS}];
uniform float u_erodeF[${MAX_VIEW_ROPES}];   // §19.3 peeled depth, leading pole (fr_erosion_at)
uniform float u_erodeR[${MAX_VIEW_ROPES}];   // §19.3 peeled depth, trailing pole
uniform float u_shK[${MAX_VIEW_ROPES}];      // §14 fixed-k thickness (0 = off/η mode)
uniform float u_shEta[${MAX_VIEW_ROPES}];    // §17 η·FR(M), precooked (0 = off/k mode)
uniform float u_shX[${MAX_VIEW_ROPES}];      // §14 X(M) compression — sheath brightness
uniform float u_envLead[${MAX_VIEW_ROPES}];  // §19.3.2 envelope on follower j: its leader index (−1 = none)
uniform float u_envDelta[${MAX_VIEW_ROPES}]; // §19.3.2 flat sleeve thickness δ [AU] (fr_envelope_at which 2)
uniform float u_envB[${MAX_VIEW_ROPES}];     // §19.3.2 sleeve field ψ/δ [nT], SIGNED for a §19.3.3 body (sign of ψ_net)
uniform float u_envNext[${MAX_VIEW_ROPES}];  // §19.3.3 the next member toward the body's front (−1 = the front)

float j0poly(float x) {
    float y = (x / 3.0) * (x / 3.0);
    return 1.0 + y*(-2.2499997 + y*(1.2656208 + y*(-0.3163866 + y*(0.0444479 + y*(-0.0039444 + y*0.0002100)))));
}
float j1poly(float x) {
    float y = (x / 3.0) * (x / 3.0);
    return x * (0.5 + y*(-0.56249985 + y*(0.21093573 + y*(-0.03954289 + y*(0.00443319 + y*(-0.00031761 + y*0.00001109))))));
}

// §23 axis r(θ) = d·cos(kθ) in the §3 parameter ψ: in-plane point a and
// derivative da (rope.rs petal_at).
void petalAt(float d, float k, float psi, out vec2 a, out vec2 da) {
    float sh = sin(0.5 * psi), ch = cos(0.5 * psi);
    float th = (3.14159265359 - psi) / (2.0 * k);
    float st = sin(th), ct = cos(th);
    float r = d * sh, dr = 0.5 * d * ch, dth = -1.0 / (2.0 * k);
    a = vec2(r * ct, r * st);
    da = vec2(dr * ct - r * st * dth, dr * st + r * ct * dth);
}

// Locate p against rope r's axis (rope.rs axis_point): ψ, distance s, the
// nearest axis point and the unit tangent. The circle is the closed form;
// a §23 axis is solved by Newton steps from the nearer of two starts.
bool ropeAxis(int r, vec3 p, out float psi, out float s, out vec3 tHat, out vec3 nPt) {
    float dAu = u_dAu[r];
    float u = dot(p, u_eDir[r]);
    float w = dot(p, u_eP[r]);
    float h = dot(p, u_nHat[r]);
    float k = u_axisK[r];
    psi = 0.0; s = 1e9; tHat = vec3(0.0); nPt = vec3(0.0);
    if (k <= 1.0005) {
        float halfD = 0.5 * dAu;
        float qu = u - halfD;
        float rho = length(vec2(qu, w));
        if (rho < 1e-6) return false;
        psi = atan(w, -qu);
        if (psi < 0.0) psi += 6.28318530718;
        s = length(vec2(rho - halfD, h));
        tHat = sin(psi) * u_eDir[r] + cos(psi) * u_eP[r];
        nPt = u_eDir[r] * (halfD + halfD * qu / rho) + u_eP[r] * (halfD * w / rho);
        return true;
    }
    // Cheap bound first (display only, the result is the same): the axis
    // r = d·cos kθ lies inside the §3 circle's disc (cos kθ ≤ cos θ) in the
    // plane h = 0, so a point well outside that flat disc is at least that
    // far from the rope — no nearest-point solve for empty space.
    float pad = 3.2 * u_sigApexAu[r] + 0.01;
    float far = max(abs(h), length(vec2(u - 0.5 * dAu, w)) - 0.5 * dAu) - pad;
    if (far > 0.0) { s = far + pad; psi = 3.14159265359; tHat = u_eP[r]; nPt = p - u_nHat[r] * s; return true; }
    float alpha = 1.57079632679 / k;
    float thRaw = atan(w, u);
    float rIp = length(vec2(u, w));
    // Second bound: outside the wedge |θ| ≤ α the nearest the axis can be
    // is the wedge's edge ray.
    float over = abs(thRaw) - alpha;
    if (over > 0.0) {
        float edge = (over < 1.57079632679 ? rIp * sin(over) : rIp) - pad;
        if (edge > 0.0) { s = edge + pad; psi = 3.14159265359; tHat = u_eP[r]; nPt = p - u_nHat[r] * s; return true; }
    }
    float thP = clamp(thRaw, -alpha, alpha);
    float psiR = 2.0 * asin(min(rIp / dAu, 1.0));
    // The kernel refines BOTH starts by 5 Newton steps; the view keeps the
    // nearer start and refines it by 3 (display — a third of the cost on a
    // software renderer; the kernel stays the oracle for every number).
    float qa = clamp(3.14159265359 - 2.0 * k * thP, 0.0, 6.28318530718);
    float qb = clamp(w >= 0.0 ? psiR : 6.28318530718 - psiR, 0.0, 6.28318530718);
    vec2 a; vec2 da;
    petalAt(dAu, k, qa, a, da);
    vec2 ea = vec2(u, w) - a;
    petalAt(dAu, k, qb, a, da);
    vec2 eb = vec2(u, w) - a;
    float q = dot(ea, ea) <= dot(eb, eb) ? qa : qb;
    float dth = -1.0 / (2.0 * k);
    for (int i = 0; i < 3; i++) {
        float sh = sin(0.5 * q), ch = cos(0.5 * q);
        float th = (3.14159265359 - q) / (2.0 * k);
        float st = sin(th), ct = cos(th);
        float rr = dAu * sh, dr = 0.5 * dAu * ch, ddr = -0.25 * dAu * sh;
        a = vec2(rr * ct, rr * st);
        da = vec2(dr * ct - rr * st * dth, dr * st + rr * ct * dth);
        vec2 dda = vec2((ddr - rr * dth * dth) * ct - 2.0 * dr * dth * st,
                        (ddr - rr * dth * dth) * st + 2.0 * dr * dth * ct);
        vec2 e = vec2(u, w) - a;
        float gg = dot(da, da);
        if (gg < 1e-30) break;
        float h2 = gg - dot(e, dda);
        q = clamp(q + dot(e, da) / (h2 > 0.25 * gg ? h2 : gg), 0.0, 6.28318530718);
    }
    petalAt(dAu, k, q, a, da);
    vec2 e = vec2(u, w) - a;
    float best = dot(e, e);
    psi = q;
    vec2 bA = a; vec2 bD = da;
    float tn = length(bD);
    if (tn <= 0.0) return false;
    s = sqrt(best + h * h);
    nPt = u_eDir[r] * bA.x + u_eP[r] * bA.y;
    tHat = (u_eDir[r] * bD.x + u_eP[r] * bD.y) / tn;
    return true;
}

// Signed distance to rope r's outermost renderable boundary at world point
// p (negative = inside it), plus the local (psi, s, sig) for the field
// sample and the distortion/sheath state. Mirrors rope.rs
// boundary_distortion + sheath_at_dyn (kernel = oracle):
//   f(θ) = 1 − frontC·(1+cosθ)/2 − rearC·(1−cosθ)/2   (odd lobes)
//   g(θ) = 1/√(A·cos²θ + sin²θ/A)                      (§18, even)
//   σ_eff = σ·g·f, field maps via ŝ = s/(g·f), boost 1/f
//   shell: σ_eff ≤ s < outer, FRONT side only (|p| > |axis point|), where
//   outer = σ_eff·(1+k)  or  σ_eff + η·FR(M)·√(σ_eff·d/2).
// shape/boost feed the field sample; shellFrac ∈ (0,1] is the fractional
// depth into the sheath (1 = at the shock front), 0 = not in the shell.
// §19.3 reconnection peel (rope.rs field_at_eroded): the boundary at θ
// moves in to σ·shape·cut, cut = 1 − e_f(1+cosθ)/2 − e_r(1−cosθ)/2, with
// the field inside UNCHANGED (no boost, ŝ = s/shape as before). A peeled
// rope is a merged one, and a merged follower has no shock (it co-moves
// with its leader), so the peel and the sheath never share a side.
float ropeSdf(int r, vec3 p, out float psi, out float s, out float sig,
              out float shape, out float boost, out float shellFrac, out float cut) {
    float dAu = u_dAu[r];
    psi = 0.0; s = 1e9; sig = 0.0; shape = 1.0; boost = 1.0; shellFrac = 0.0; cut = 1.0;
    if (dAu <= 0.0) return 1e9;
    // Nose radius of curvature: d/2 (circle) or d/(1 + k²) (§23).
    float halfD = u_axisK[r] > 1.0005 ? dAu / (1.0 + u_axisK[r] * u_axisK[r]) : 0.5 * dAu;
    vec3 tHat; vec3 nPt;
    if (!ropeAxis(r, p, psi, s, tHat, nPt)) { s = 1e9; return 1e9; }
    float sinHalf = sin(0.5 * psi);
    sig = u_sigApexAu[r] * sinHalf * sinHalf;

    if ((u_frontC[r] > 0.0 || u_rearC[r] > 0.0 || u_pancakeA[r] > 1.0
         || u_erodeF[r] > 0.0 || u_erodeR[r] > 0.0) && s > 1e-6) {
        float nn = length(nPt);
        if (nn > 1e-6) {
            vec3 uHat = nPt / nn;
            vec3 o = uHat - dot(uHat, tHat) * tHat;
            float on = length(o);
            if (on > 1e-6) {
                float cosTh = dot((p - nPt) / s, o / on);
                float f = 1.0 - u_frontC[r] * (1.0 + cosTh) * 0.5
                              - u_rearC[r] * (1.0 - cosTh) * 0.5;
                f = max(f, 0.05);
                float g = 1.0;
                if (u_pancakeA[r] > 1.0) {
                    float c2 = cosTh * cosTh;
                    g = inversesqrt(u_pancakeA[r] * c2 + (1.0 - c2) / u_pancakeA[r]);
                }
                shape = g * f;
                boost = 1.0 / f;
                cut = 1.0 - min(u_erodeF[r], 0.9) * (1.0 + cosTh) * 0.5
                          - min(u_erodeR[r], 0.9) * (1.0 - cosTh) * 0.5;
            }
        }
    }
    float sigEff = sig * shape * cut;

    // Sheath shell (shock on: k or η·FR precooked non-zero), front side only.
    float outer = sigEff;
    if (u_shK[r] > 0.0) {
        outer = sigEff * (1.0 + u_shK[r]);
    } else if (u_shEta[r] > 0.0) {
        outer = sigEff + u_shEta[r] * sqrt(max(sigEff, 0.0) * halfD);
    }
    if (outer > sigEff && dot(p, p) > dot(nPt, nPt)) {
        if (s >= sigEff && s < outer) {
            shellFrac = (s - sigEff) / max(outer - sigEff, 1e-9);
        }
        return s - outer;
    }
    return s - sigEff;
}

// Local Bz (world-z component of the rope field) at p for rope r — the
// color driver. Mirrors rope.rs field_at_dyn: the distorted boundary maps
// onto the reference profile via ŝ = s/shape with a 1/f flux-conservation
// boost (a §16-squeezed rear visibly strengthens — compression is field).
float ropeBz(int r, vec3 p, float psi, float s, float sig,
             float shape, float boost) {
    float dAu = u_dAu[r];
    vec3 tHat; vec3 nPt;
    if (u_axisK[r] > 1.0005) {
        // §23: ψ is already the nearest axis parameter (ropeSdf found it).
        vec2 a; vec2 da;
        petalAt(dAu, u_axisK[r], psi, a, da);
        nPt = u_eDir[r] * a.x + u_eP[r] * a.y;
        tHat = normalize(u_eDir[r] * da.x + u_eP[r] * da.y);
    } else {
        float halfD = 0.5 * dAu;
        float u = dot(p, u_eDir[r]);
        float w = dot(p, u_eP[r]);
        float qu = u - halfD;
        float rho = length(vec2(qu, w));
        tHat = sin(psi) * u_eDir[r] + cos(psi) * u_eP[r];
        nPt = u_eDir[r] * (halfD + halfD * qu / rho) + u_eP[r] * (halfD * w / rho);
    }
    vec3 rHat = (p - nPt) / max(s, 1e-9);
    vec3 phiHat = cross(tHat, rHat);
    float sRef = s / max(shape, 1e-6);
    float bAx = u_bAxis[r] * boost;
    float bAxial; float bPol;
    if (u_profile[r] < 0.5) {
        float ts = u_tPerAu[r] * sRef;
        float denom = 1.0 + ts * ts;
        bAxial = bAx / denom;
        bPol = u_hand[r] * bAx * ts / denom;
    } else {
        float alpha = 2.4048255 / max(sig, 1e-6);
        bAxial = bAx * j0poly(alpha * sRef);
        bPol = u_hand[r] * bAx * j1poly(alpha * sRef);
    }
    return bAxial * tHat.z + bPol * phiHat.z;
}

// Arc length of the axis from the Sun-side foot (ψ = 0) to ψ, in AU. The
// §3 circle is (d/2)·ψ; a §23 axis is d·E(ψ/2 | 1 − 1/k²), integrated here
// by Simpson's rule (8 intervals — the integrand is smooth; display only).
float axisArc(int r, float psi) {
    float d = u_dAu[r], k = u_axisK[r];
    if (k <= 1.0005) return 0.5 * d * psi;
    float m = 1.0 - 1.0 / (k * k);
    float hx = 0.5 * psi / 8.0;
    float acc = 1.0 + sqrt(max(1.0 - m * sin(0.5 * psi) * sin(0.5 * psi), 0.0));
    for (int i = 1; i < 8; i++) {
        float sx = sin(hx * float(i));
        acc += (mod(float(i), 2.0) > 0.5 ? 4.0 : 2.0) * sqrt(max(1.0 - m * sx * sx, 0.0));
    }
    return d * acc * hx / 3.0;
}

// What the rope's SKIN looks like at surface point p (display, built only
// from the kernel-mirrored quantities above): the outward tube normal, the
// local Bz, and a FIELD-LINE coordinate χ that is constant along the
// model's own field on that surface. In the local-cylinder field the kernel
// uses, a line at radius s advances dφ/dl = B_pol/(s·B_ax) round the axis
// per unit axis length l — Gold–Hoyle: hand·T (uniform twist), so
// χ = φ − hand·T·l; Lundquist: the boundary is the first zero of J0, the
// surface field is purely poloidal and the lines are rings (χ = l).
// lines = 1 on a drawn field line.
void ropeSkin(int r, vec3 p, float psi, float s, float sig, float shape, float boost,
              float foot, out vec3 nrm, out float bz, out float lines) {
    float dAu = u_dAu[r];
    vec3 tHat; vec3 nPt;
    if (u_axisK[r] > 1.0005) {
        vec2 a; vec2 da;
        petalAt(dAu, u_axisK[r], psi, a, da);
        nPt = u_eDir[r] * a.x + u_eP[r] * a.y;
        tHat = normalize(u_eDir[r] * da.x + u_eP[r] * da.y);
    } else {
        float halfD = 0.5 * dAu;
        float u = dot(p, u_eDir[r]);
        float w = dot(p, u_eP[r]);
        float qu = u - halfD;
        float rho = max(length(vec2(qu, w)), 1e-9);
        tHat = sin(psi) * u_eDir[r] + cos(psi) * u_eP[r];
        nPt = u_eDir[r] * (halfD + halfD * qu / rho) + u_eP[r] * (halfD * w / rho);
    }
    vec3 rHat = (p - nPt) / max(s, 1e-9);
    nrm = rHat;
    bz = ropeBz(r, p, psi, s, sig, shape, boost);
    // Poloidal angle about the axis, measured from the in-plane normal
    // e1 = n̂ × t̂ toward the plane normal n̂ (e1 × n̂ = t̂, so φ grows along
    // φ̂ = t̂ × r̂ — the direction B_pol is written in).
    vec3 e2 = u_nHat[r];
    vec3 e1 = cross(e2, tHat);
    float phi = atan(dot(rHat, e2), dot(rHat, e1));
    float l = axisArc(r, psi);
    // Line width is anti-aliased from the pixel's footprint on the surface
    // (foot, AU) times |∇χ| there — no screen derivatives (they are per
    // 2×2 block and wrong across the atan cut).
    if (u_profile[r] < 0.5) {
        float nl = 7.0;                                            // lines round the tube
        float chi = nl * (phi - u_hand[r] * u_tPerAu[r] * l);
        float w_ = nl * foot * sqrt(1.0 / max(s * s, 1e-12) + u_tPerAu[r] * u_tPerAu[r]);
        float c = abs(fract(chi / 6.28318530718 + 0.5) - 0.5) * 6.28318530718;
        lines = smoothstep(0.16 + w_, 0.16 - 0.25 * w_, c) * smoothstep(2.4, 0.8, w_);
    } else {
        float sp = max(0.6 * u_sigApexAu[r], 1e-4);
        float chi = l / sp;
        float w_ = foot / sp;
        float c = abs(fract(chi + 0.5) - 0.5);
        lines = smoothstep(0.05 + w_, 0.05 - 0.25 * w_, c) * smoothstep(0.4, 0.12, w_);
    }
}

// §19.3.2 shared envelope of follower j's merged interface. Mirrors rope.rs
// body_circle + envelope_field (kernel = oracle): both ropes' FREE circles
// taken in the LEADER's frame at the point's own ψ, the sleeve a shell of
// thickness δ·taper round the capsule between them (radius interpolated
// along the segment), field B·(t̂ × n̂) in the leader's handedness. Returns
// the signed distance to that shell (negative inside it) and the sleeve's
// world-z field (bz) for the colour.
void bodyCircle(int i, float dAu, float sigAu, vec3 p, out vec3 nPt, out float r, out vec3 tHat, out float taper, out bool ok, out float psiOut) {
    float halfD = 0.5 * dAu;
    float u = dot(p, u_eDir[i]);
    float w = dot(p, u_eP[i]);
    float qu = u - halfD;
    float rho = length(vec2(qu, w));
    ok = rho >= 1e-6;
    float psi = atan(w, -qu);
    if (psi < 0.0) psi += 6.28318530718;
    psiOut = psi;
    float sh = sin(0.5 * psi);
    taper = sh * sh;
    nPt = u_eDir[i] * (halfD + halfD * qu / max(rho, 1e-9)) + u_eP[i] * (halfD * w / max(rho, 1e-9));
    tHat = sin(psi) * u_eDir[i] + cos(psi) * u_eP[i];
    r = sigAu * taper;
}
float envSdf(int j, vec3 p, out float bz, out float psiOut) {
    bz = 0.0; psiOut = 0.0;
    int i = int(u_envLead[j] + 0.5);
    if (u_envLead[j] < -0.5 || u_envDelta[j] <= 0.0 || u_dAu[i] <= 0.0 || u_dAu[j] <= 0.0) return 1e9;
    // §19.3.3: walk the chain rear → front (a pair is one segment). Every
    // circle in the FRONT member's frame (i); the sleeve wraps the nearest
    // capsule; inside any capsule is inside the hull.
    float best = 1e9; float bestGap = 1e9; vec3 bOff = vec3(0.0); vec3 bT = vec3(0.0); vec3 bSeg = vec3(0.0); float bTt = 0.0; float bDr = 0.0;
    int c = j;
    for (int s = 0; s < ${MAX_VIEW_ROPES - 1}; s++) {
        int nI_ = int(u_envNext[c] + 0.5);
        if (u_envNext[c] < -0.5 || u_dAu[nI_] <= 0.0) break;
        vec3 nI; float rI; vec3 tI; float tapI; bool okI; float psiI;
        vec3 nJ; float rJ; vec3 tJ; float tapJ; bool okJ; float psiJ;
        bodyCircle(i, u_dAu[nI_], u_sigApexAu[nI_], p, nI, rI, tI, tapI, okI, psiI);
        bodyCircle(i, u_dAu[c], u_sigApexAu[c], p, nJ, rJ, tJ, tapJ, okJ, psiJ);
        psiOut = psiI;
        if (!okI || !okJ) return 1e9;
        vec3 seg = nI - nJ;
        float l2 = dot(seg, seg);
        float tt = l2 > 1e-12 ? clamp(dot(p - nJ, seg) / l2, 0.0, 1.0) : 0.5;
        vec3 q = nJ + seg * tt;
        float rIn = rJ + tt * (rI - rJ);
        float taper = tapJ + tt * (tapI - tapJ);
        float delta = u_envDelta[j] * taper;
        vec3 off = p - q;
        float dist = length(off);
        if (dist < rIn) return rIn - dist;
        if (dist - rIn < bestGap) { bestGap = dist - rIn; best = max(rIn - dist, dist - (rIn + delta)); bOff = off; bT = tI + tJ; bSeg = seg; bTt = tt; bDr = rI - rJ; }
        c = nI_;
    }
    float dist = length(bOff);
    if (dist > 1e-6 && length(bT) > 1e-9) {
        vec3 tHat = normalize(bT);
        vec3 nHat = bOff / dist;
        // On the hull's CONE the sleeve's surface (and field) is tilted by
        // atan(Δr/L) — the kernel's sleeve_normal (rope.rs), mirrored.
        float sl = length(bSeg);
        if (bTt > 0.0 && bTt < 1.0 && sl > 1e-9) nHat = normalize(nHat - (bDr / sl) * (bSeg / sl));
        nHat -= dot(nHat, tHat) * tHat;
        if (length(nHat) > 1e-9) bz = (cross(tHat, normalize(nHat)) * u_hand[i] * u_envB[j]).z;
    }
    return best;
}

// Distance from the ray to a point (for Sun/Earth glows), clamped behind.
float sunHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float sunNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(sunHash(i), sunHash(i + vec3(1,0,0)), f.x),
                   mix(sunHash(i + vec3(0,1,0)), sunHash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(sunHash(i + vec3(0,0,1)), sunHash(i + vec3(1,0,1)), f.x),
                   mix(sunHash(i + vec3(0,1,1)), sunHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// One sunspot at unit direction c on the unit normal n: returns
// (umbra, penumbra) coverage for an angular radius a.
vec2 sunSpot(vec3 n, vec3 c, float a, float aa) {
    float ang = acos(clamp(dot(n, c), -1.0, 1.0));
    return vec2(smoothstep(0.45 * a + aa, 0.45 * a - aa, ang), smoothstep(a + aa, a - aa, ang));
}
// The photosphere at surface normal n seen along rd. Limb darkening is the
// linear law (u = 0.62); the mottle and the grid are in the CARRINGTON frame
// (they turn with the Sun), the regions are where the page's rotation model
// puts them. The mottle is a texture, not data.
vec3 sunSurface(vec3 n, vec3 rd, float aa) {
    float mu = clamp(dot(n, -rd), 0.0, 1.0);
    float I = 1.0 - 0.62 * (1.0 - mu);
    vec3 col = mix(vec3(1.0, 0.50, 0.14), vec3(1.0, 0.90, 0.66), I) * (0.35 + 0.9 * I);
    float cl = cos(u_sunL0), sl = sin(u_sunL0);
    vec3 b = vec3(cl * n.x - sl * n.y, sl * n.x + cl * n.y, n.z);   // Carrington-fixed
    float gran = sunNoise(b * 46.0) * 0.6 + sunNoise(b * 110.0) * 0.4;
    col *= 0.93 + 0.14 * gran * smoothstep(0.08, 0.004, aa);
    // Carrington graticule every 30°, the prime meridian stronger.
    float lon = atan(b.y, b.x), lat = asin(clamp(b.z, -1.0, 1.0));
    float cosLat = max(cos(lat), 0.05);
    float gl = abs(fract(lon / 0.5235988 + 0.5) - 0.5) * 0.5235988 * cosLat;
    float gt = abs(fract(lat / 0.5235988 + 0.5) - 0.5) * 0.5235988;
    float line = max(smoothstep(1.6 * aa, 0.4 * aa, gl), smoothstep(1.6 * aa, 0.4 * aa, gt));
    float prime = smoothstep(2.4 * aa, 0.8 * aa, abs(lon) * cosLat);
    col *= 1.0 - 0.22 * line * smoothstep(0.06, 0.01, aa) - 0.45 * prime;
    // Active regions: plage, leading + following spot, launch flash.
    for (int i = 0; i < ${MAX_SUN_REGIONS}; i++) {
        if (i >= u_arCount) break;
        float a = u_arSize[i];
        vec3 mid = normalize(u_arLead[i] + u_arFoll[i]);
        float am = acos(clamp(dot(n, mid), -1.0, 1.0));
        float plage = exp(-am * am / (6.0 * a * a));
        col += vec3(1.0, 0.86, 0.55) * plage * (0.10 + 0.32 * u_arHeat[i]) * (0.4 + 0.6 * sunNoise(b * 150.0));
        vec2 s1 = sunSpot(n, u_arLead[i], a, aa);
        vec2 s2 = sunSpot(n, u_arFoll[i], 0.72 * a, aa);
        float pen = max(s1.y, s2.y), umb = max(s1.x, s2.x);
        col = mix(col, col * vec3(0.52, 0.36, 0.24), pen);
        col = mix(col, vec3(0.05, 0.02, 0.01), umb);
        col += vec3(1.0, 0.98, 0.92) * u_arFlash[i] * exp(-am * am / (10.0 * a * a)) * 1.6;
    }
    return col;
}

float rayPointDist(vec3 ro, vec3 rd, vec3 c, out float along) {
    along = max(dot(c - ro, rd), 0.0);
    return length(ro + rd * along - c);
}

void main() {
    vec2 ndc = (gl_FragCoord.xy - 0.5 * u_res) / (0.5 * u_res.y);
    vec3 rd = normalize(u_camFwd + u_tanHalfFov * (ndc.x * u_camRight + ndc.y * u_camUp));
    vec3 ro = u_camPos;

    // Background vignette.
    vec3 col = vec3(0.008, 0.004, 0.035) * (1.0 - 0.25 * length(ndc));
    // A faint star field fixed to the sky (display only: hashed, not a catalogue).
    {
        vec3 sd = rd * 190.0;
        vec3 cell = floor(sd);
        float hsh = sunHash(cell);
        vec3 off = vec3(sunHash(cell + 3.1), sunHash(cell + 7.7), sunHash(cell + 11.3)) - 0.5;
        float dd = length(fract(sd) - 0.5 - 0.6 * off);
        col += vec3(0.75, 0.82, 1.0) * step(0.985, hsh) * smoothstep(0.09, 0.0, dd) * (0.25 + 0.75 * sunHash(cell + 1.7)) * 0.55;
    }

    // Ecliptic reference plane (z = 0): AU rings + 1 AU orbit, distance-faded.
    float tPlane = -1.0;
    vec3 gridCol = vec3(0.0);
    if (abs(rd.z) > 1e-5) {
        float tp = -ro.z / rd.z;
        if (tp > 0.0) {
            tPlane = tp;
            vec2 pp = ro.xy + rd.xy * tp;
            float rAu = length(pp);
            if (rAu < 2.2) {
                float ring = abs(fract(rAu / 0.25 + 0.5) - 0.5) * 0.25;
                float fade = exp(-0.35 * tp) * smoothstep(2.2, 1.8, rAu);
                gridCol += vec3(0.05, 0.08, 0.12) * smoothstep(0.004, 0.0, ring) * 0.5 * fade;
                gridCol += vec3(0.10, 0.22, 0.30) * smoothstep(0.005, 0.0, abs(rAu - 1.0)) * 0.8 * fade;
            }
        }
    }

    // Raymarch the train as SURFACES. Each rope has up to two: the shock
    // front (sheath outer edge, front side only) and the rope's own
    // boundary. The ray sphere-traces against the nearest of them from
    // either side; a sign change of a surface's distance between two steps
    // is a crossing, located by bisection (so silhouettes and shading do
    // not depend on the step) and shaded where it is — entering faces
    // fully, leaving (far) faces fainter, so a tube reads as a tube.
    float t = 0.02;
    float alpha = 0.0;
    vec3 acc = vec3(0.0);
    int hits = 0;
    float firstHitT = 1e9;
    bool inEnv = false;
    float prevRope[${MAX_VIEW_ROPES}];
    float prevShock[${MAX_VIEW_ROPES}];
    // Per rope: the last t it was evaluated at, and the t before which it
    // cannot be reached (distance lower bound) — a rope that is far away is
    // not re-evaluated every step.
    float tLast[${MAX_VIEW_ROPES}];
    float safeT[${MAX_VIEW_ROPES}];
    for (int r = 0; r < ${MAX_VIEW_ROPES}; r++) { prevRope[r] = 1e9; prevShock[r] = 1e9; tLast[r] = t; safeT[r] = 0.0; }
    float pxAng = 2.0 * u_tanHalfFov / u_res.y;                    // one pixel, radians
    float tPrev = t;
    // Nothing is drawn beyond 2.6 AU (ropes fade out by there): stop at the
    // ray's exit from that sphere.
    float tEnd = 6.0;
    {
        float bq = dot(ro, rd), cq = dot(ro, ro) - 6.76;
        float dq = bq * bq - cq;
        tEnd = dq > 0.0 ? min(6.0, -bq + sqrt(dq)) : 0.0;
    }
    for (int i = 0; i < 160; i++) {
        if (t > tEnd || hits >= 14 || alpha > 0.93) break;
        vec3 p = ro + rd * t;
        float dMin = 1e9;
        float stepD = 1e9;
        float skipD = 1e9;      // exact distance to the next rope wake-up
        for (int r = 0; r < ${MAX_VIEW_ROPES}; r++) {
            if (r >= u_ropeCount) break;
            if (t < safeT[r]) { float lb = safeT[r] - t; dMin = min(dMin, lb); skipD = min(skipD, lb); continue; }
            float psi_; float s_; float sig_; float shp_; float bst_; float shl_; float cut_;
            float d = ropeSdf(r, p, psi_, s_, sig_, shp_, bst_, shl_, cut_);
            dMin = min(dMin, d);
            float sigEff = max(sig_ * shp_ * cut_, 1e-6);
            float dRope = s_ - sigEff;
            // A shock exists where the outer boundary stands off the rope.
            float dShock = (d < dRope - 1e-7) ? d : 1e9;
            stepD = min(stepD, min(abs(dRope), abs(dShock)));
            // Far from both of this rope's surfaces (either side): skip it until
            // the ray could have reached one.
            { float clr = min(abs(dRope), abs(dShock)); if (clr > 0.02) safeT[r] = t + 0.8 * clr; }
            // --- rope boundary crossing ---
            if (prevRope[r] < 1e8 && (prevRope[r] > 0.0) != (dRope > 0.0) && s_ < 1e8) {
                bool entering = prevRope[r] > 0.0;
                float ta = tLast[r], tb = t;
                float ps = psi_, ss = s_, sg = sig_, sh = shp_, bs = bst_, ct = cut_;
                for (int b = 0; b < 4; b++) {
                    float tm = 0.5 * (ta + tb);
                    float q1; float q2; float q3; float q4; float q5; float q6; float q7;
                    ropeSdf(r, ro + rd * tm, q1, q2, q3, q4, q5, q6, q7);
                    float dm = q2 - max(q3 * q4 * q7, 1e-6);
                    if ((dm > 0.0) == entering) ta = tm; else tb = tm;
                    ps = q1; ss = q2; sg = q3; sh = q4; bs = q5; ct = q7;
                }
                float th = 0.5 * (ta + tb);
                vec3 ph = ro + rd * th;
                vec3 nrm; float bz; float lines;
                float sgE = max(sg * sh * ct, 1e-6);
                float foot0 = pxAng * th;
                ropeSkin(r, ph, ps, ss, max(sg, 1e-6), sh, bs, foot0, nrm, bz, lines);
                firstHitT = min(firstHitT, th);
                float mag = clamp(abs(bz) / max(u_bScale, 1e-6), 0.0, 1.2);
                vec3 south = vec3(0.95, 0.30, 0.18);
                vec3 north = vec3(0.15, 0.65, 0.95);
                // The polarity edge is blended over a narrow band of Bz (display:
                // a hard sign switch aliased into speckle along every neutral line).
                float pol = smoothstep(-0.05, 0.05, bz / max(u_bScale, 1e-6));
                vec3 base = mix(south, north, pol) * (0.34 + 0.66 * mag);
                // Tube shading (display): sunlight from the origin wrapped
                // round the tube, and a grazing-angle rim. The colour is the
                // field's; the light only gives the surface its shape.
                float facing = abs(dot(nrm, rd));
                float sunLit = 0.5 + 0.5 * dot(nrm, -normalize(ph));
                float fres = pow(1.0 - facing, 2.5);
                // Identity (display): the rim and the field lines lean toward
                // the rope's own colour — the one its chip and charts wear —
                // so six nested ropes can be told apart. The SKIN stays Bz.
                vec3 idc = u_style[r].rgb;
                float hasId = step(0.01, idc.r + idc.g + idc.b);
                float ghost = u_style[r].a;
                vec3 rimCol = mix(vec3(0.55, 0.72, 0.95), idc * 1.25, 0.7 * hasId);
                vec3 c = base * (0.55 + 0.55 * sunLit) + rimCol * fres * 0.6;
                // §19.3: the reconnection front — where the peel has moved
                // the boundary in, its new edge glows pink.
                c += vec3(1.0, 0.45, 0.8) * clamp((1.0 - ct) * 6.0, 0.0, 1.0) * 0.5;
                // §16: a warm glow where a lobe is being compressed.
                c += vec3(1.0, 0.62, 0.25) * clamp(bs - 1.0, 0.0, 1.5) * 0.30;
                // Field lines on the skin, in the rope's own polarity tint.
                vec3 lineCol = mix(vec3(1.0, 0.86, 0.72), vec3(0.80, 0.95, 1.0), pol);
                lineCol = mix(lineCol, mix(idc, vec3(1.0), 0.35), 0.6 * hasId);
                // A PREDICTED rope has not erupted: its lines are broken
                // into dashes along the axis and the whole tube is fainter.
                lines *= mix(1.0, step(0.5, fract(ps * 11.0)), ghost);
                c = mix(c, lineCol, 0.75 * lines);
                float a = entering ? (0.30 + 0.34 * fres + 0.26 * lines)
                                   : (0.07 + 0.16 * fres + 0.20 * lines);
                // Near the Sun-side feet the tube is a thread: fade it in.
                a *= smoothstep(0.0, 0.006, sgE);
                // Soft silhouette: the chord through the tube shrinks to
                // nothing at the limb; fade over about a pixel of it.
                a *= smoothstep(0.0, 1.5 * foot0, 2.0 * sgE * facing);
                // Ropes far beyond Earth's orbit leave the picture (display).
                a *= smoothstep(2.6, 1.5, length(ph));
                a = min(a, 0.9) * mix(1.0, 0.5, ghost) * (1.0 - alpha);
                acc += c * a;
                alpha += a;
                hits++;
            }
            // --- shock front crossing (only where a shell stood at both ends) ---
            if (prevShock[r] < 1e8 && dShock < 1e8 && (prevShock[r] > 0.0) != (dShock > 0.0)) {
                bool entering = prevShock[r] > 0.0;
                float ta = tLast[r], tb = t;
                float ps = psi_, ss = s_;
                for (int b = 0; b < 3; b++) {
                    float tm = 0.5 * (ta + tb);
                    float q1; float q2; float q3; float q4; float q5; float q6; float q7;
                    float dm = ropeSdf(r, ro + rd * tm, q1, q2, q3, q4, q5, q6, q7);
                    if ((dm > 0.0) == entering) ta = tm; else tb = tm;
                    ps = q1; ss = q2;
                }
                float th = 0.5 * (ta + tb);
                vec3 ph = ro + rd * th;
                vec3 tH; vec3 nP; float pq; float sq;
                ropeAxis(r, ph, pq, sq, tH, nP);
                vec3 nrm = (ph - nP) / max(sq, 1e-9);
                firstHitT = min(firstHitT, th);
                // §14/§17 SHEATH: a thin glassy shell whose brightness is the
                // compression X(M); it shows mostly at grazing angles so the
                // rope's field colours read through it.
                float xn = clamp((u_shX[r] - 1.0) / 3.0, 0.0, 1.0);
                float fres = pow(1.0 - abs(dot(nrm, rd)), 2.0);
                vec3 shCol = mix(vec3(0.80, 0.52, 0.30), vec3(1.0, 0.93, 0.78), fres) * (0.35 + 0.65 * xn);
                float a = (entering ? 1.0 : 0.5) * (0.035 + 0.05 * xn + (0.16 + 0.22 * xn) * fres)
                    * smoothstep(0.0, 1.5 * pxAng * th, 2.0 * sq * abs(dot(nrm, rd))) * smoothstep(2.6, 1.5, length(ph)) * (1.0 - alpha);
                acc += shCol * a;
                alpha += a;
                hits++;
            }
            prevRope[r] = s_ < 1e8 ? dRope : 1e9;
            prevShock[r] = dShock;
            tLast[r] = t;
        }
        // §19.3.2 shared envelopes (a sleeve is not a rope: a rope surface
        // closer along the ray wins, exactly as the kernel's field does).
        float eMin = 1e9; float eBz = 0.0; float ePsi = 0.0; int eJ = -1;
        for (int j = 0; j < ${MAX_VIEW_ROPES}; j++) {
            if (j >= u_ropeCount) break;
            if (u_envLead[j] < -0.5) continue;
            float bz_; float ps_;
            float e = envSdf(j, p, bz_, ps_);
            if (e < eMin) { eMin = e; eBz = bz_; ePsi = ps_; eJ = j; }
        }
        // A sleeve has thickness: once the ray is inside it, march through
        // without re-hitting (inEnv) until it comes out again.
        if (eMin >= 0.002) inEnv = false;
        if (eMin < 0.002 && eMin < dMin && !inEnv) {
            inEnv = true;
            firstHitT = min(firstHitT, t);
            // Violet (the 2D cut's envelope colour), tinted by the sleeve's
            // own Bz sign and brightened by |B| against the ropes' scale.
            float mag = clamp(abs(eBz) / max(u_bScale, 1e-6), 0.0, 1.2);
            vec3 tint = eBz < 0.0 ? vec3(0.95, 0.30, 0.18) : vec3(0.15, 0.65, 0.95);
            // Grazing-angle rim from the shell's own gradient (display only):
            // a sleeve seen edge-on is where it reads as a sleeve.
            float h = 0.003; float b_; float p_;
            vec3 gN = vec3(
                envSdf(eJ, p + vec3(h, 0, 0), b_, p_) - envSdf(eJ, p - vec3(h, 0, 0), b_, p_),
                envSdf(eJ, p + vec3(0, h, 0), b_, p_) - envSdf(eJ, p - vec3(0, h, 0), b_, p_),
                envSdf(eJ, p + vec3(0, 0, h), b_, p_) - envSdf(eJ, p - vec3(0, 0, h), b_, p_));
            float rimE = length(gN) > 1e-9 ? 1.0 - abs(dot(normalize(gN), rd)) : 0.0;
            // Faint rings at fixed steps of ψ: the sleeve's field runs ROUND
            // the pair (poloidal), so its field lines are these rings.
            float ring = smoothstep(0.80, 0.98, abs(fract(ePsi * 9.0 / 6.28318530718) - 0.5) * 2.0);
            vec3 envCol = mix(vec3(0.72, 0.52, 1.0), tint, 0.18)
                * (0.35 + 0.55 * mag + 1.1 * rimE * rimE + 0.45 * ring);
            float a = (0.16 + 0.30 * rimE * rimE + 0.10 * ring) * (1.0 - alpha);
            acc += envCol * a;
            alpha += a;
            hits++;
            tPrev = t;
            t += 0.004;
            continue;
        }
        if (!inEnv) stepD = min(stepD, abs(eMin));
        tPrev = t;
        // Crossings are bisected, so the floor can be about a pixel.
        float step = max(min(stepD * 0.85, skipD + 1e-4), max(0.004, u_stepPx * pxAng * t));
        t += inEnv ? min(step, 0.01) : step;
    }

    // Composite: grid behind ropes, glows on top.
    if (tPlane > 0.0 && tPlane < firstHitT) col += gridCol;
    col = col * (1.0 - alpha) + acc;
    if (tPlane > 0.0 && tPlane >= firstHitT) col += gridCol * 0.25;

    float along;
    float dSun = rayPointDist(ro, rd, vec3(0.0), along);
    if (u_sunR > 0.0) {
        // The Sun as a sphere of DISPLAY radius u_sunR (disclosed on the
        // page), with a corona that falls with the sight line's distance
        // from the centre. In front of the first rope surface it is opaque;
        // behind one it shows through what the ropes leave.
        float b = dSun / u_sunR;
        float vis = along < firstHitT ? 1.0 : (1.0 - alpha);
        if (along > 0.0) {
            float cor = pow(max(b, 1.0), -3.2);
            // Faint streamers: brighter over active regions near the limb.
            vec3 pc = normalize(ro + rd * along);
            float ar = 0.0;
            for (int i = 0; i < ${MAX_SUN_REGIONS}; i++) {
                if (i >= u_arCount) break;
                float c = max(dot(pc, normalize(u_arLead[i] + u_arFoll[i])), 0.0);
                ar += (0.25 + u_arHeat[i]) * pow(c, 24.0) + 3.0 * u_arFlash[i] * pow(c, 10.0);
            }
            col += vec3(1.0, 0.78, 0.46) * cor * (0.55 + 0.9 * min(ar, 2.5)) * vis * smoothstep(0.98, 1.02, b + 0.02);
        }
        float disc = u_sunR * u_sunR - dSun * dSun;
        if (disc > 0.0 && along > 0.0) {
            float tS = along - sqrt(disc);
            vec3 n = normalize(ro + rd * tS);
            float aa = max(pxAng * tS / u_sunR, 1e-4);            // pixel footprint on the unit sphere
            float edge = smoothstep(1.0, 1.0 - 2.5 * aa, b);
            vec3 sc = sunSurface(n, rd, aa);
            // A rope surface in front of the disc veils it, but never by more
            // than a third (display: the Sun stays readable from inside a rope).
            float front = tS < firstHitT ? 1.0 : max(1.0 - alpha, 0.68);
            col = mix(col, sc, edge * front);
        }
    } else if (along < firstHitT + 0.05) {
        col += vec3(1.0, 0.85, 0.45) * exp(-dSun * dSun / 0.0016);
        col += vec3(1.0, 0.97, 0.88) * exp(-dSun * dSun / 0.00012);
    }
    float dEarth = rayPointDist(ro, rd, vec3(1.0, 0.0, 0.0), along);
    if (along < firstHitT + 0.05) {
        col += vec3(0.25, 0.55, 1.0) * exp(-dEarth * dEarth / 0.00025);
        col += vec3(0.8, 0.92, 1.0) * exp(-dEarth * dEarth / 0.000018);
    }

    outColor = vec4(col, 1.0);
}
`;

/** ROPE_STROKES as linear rgb triples: a rope's identity tint (setRopes `tint`). */
export const ROPE_TINTS = ROPE_STROKES.map((c) => c.match(/\d+/g).slice(0, 3).map((v) => Number(v) / 255));

export class HeliosphereView {
    /**
     * @param {HTMLCanvasElement} glCanvas   shader layer (receives pointer input)
     * @param {HTMLCanvasElement} overlay    2D annotation layer (pointer-events:none)
     */
    constructor(glCanvas, overlay) {
        this.glCanvas = glCanvas;
        this.overlay = overlay;
        this.ropes = [];
        this.frames = [];
        this.ensemble = null;
        this.weights = null;    // particle-filter weights (fade spaghetti)
        // Orbit camera: z = ecliptic north. Start tilted so depth reads
        // immediately; users orbit freely from here.
        this.cam = { yaw: -0.35, pitch: 0.95, dist: 2.1, target: [0.5, 0, 0.02] };
        this._defaultCam = { ...this.cam, target: [...this.cam.target] };
        this.fovDeg = 42;
        // WebGL2 (GLSL ES 3.00): required for dynamic uniform-array indexing
        // inside the raymarch helpers. No WebGL1 fallback — without it the
        // shader layer stays dark and the 2D overlay still annotates.
        this.gl = glCanvas.getContext('webgl2', { antialias: true, alpha: false });
        this.glScale = 1;
        try {
            const forced = Number(new URLSearchParams(globalThis.location?.search ?? '').get('glscale'));
            const ext = this.gl?.getExtension('WEBGL_debug_renderer_info');
            const name = ext ? String(this.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
            this.softwareGL = /swiftshader|llvmpipe|software/i.test(name);
            this.glScale = forced > 0 && forced <= 1 ? forced : (this.softwareGL ? 0.5 : 1);
            // March step floor in pixels: coarser on a software renderer (a
            // forced ?glscale= keeps the GPU quality, for captures).
            this.stepPx = (forced > 0 && forced <= 1) || !this.softwareGL ? 1.25 : 2.5;
        } catch { /* keep 1 */ }
        if (this.gl) this._initGl();
        this._wireInput();
    }

    _initGl() {
        const gl = this.gl;
        const compile = (type, src) => {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                throw new Error(`flux-rope shader: ${gl.getShaderInfoLog(sh)}`);
            }
            return sh;
        };
        const prog = gl.createProgram();
        gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
        gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            throw new Error(`flux-rope link: ${gl.getProgramInfoLog(prog)}`);
        }
        gl.useProgram(prog);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        this.u = {};
        for (const name of ['u_res', 'u_camPos', 'u_camRight', 'u_camUp', 'u_camFwd',
            'u_tanHalfFov', 'u_ropeCount', 'u_bScale', 'u_stepPx',
            'u_eDir', 'u_eP', 'u_nHat', 'u_dAu', 'u_sigApexAu', 'u_tPerAu',
            'u_bAxis', 'u_hand', 'u_profile',
            'u_frontC', 'u_rearC', 'u_pancakeA', 'u_axisK', 'u_style', 'u_sunR', 'u_sunL0', 'u_arCount', 'u_arLead', 'u_arFoll', 'u_arSize', 'u_arHeat', 'u_arFlash', 'u_erodeF', 'u_erodeR', 'u_shK', 'u_shEta', 'u_shX', 'u_envLead', 'u_envDelta', 'u_envB', 'u_envNext']) {
            this.u[name] = gl.getUniformLocation(prog, name);
        }
    }

    _wireInput() {
        const c = this.glCanvas;
        // Every pointer on the canvas, by id: one drags (orbit), two pinch
        // (zoom). Any of them RELEASES a flight or a follow shot at once —
        // the page may start a flight, the reader's hand always wins.
        const pts = new Map();
        let pinch = 0;
        c.style.cursor = 'grab';
        c.style.touchAction = 'none';
        const spread = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
        c.addEventListener('pointerdown', (e) => {
            pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            try { c.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
            c.style.cursor = 'grabbing';
            this._releaseCamera('drag');
            if (pts.size === 2) pinch = spread();
        });
        c.addEventListener('pointermove', (e) => {
            const p = pts.get(e.pointerId);
            if (!p) return;
            if (pts.size === 1) {
                this.cam.yaw -= (e.clientX - p.x) * 0.006;
                this.cam.pitch = Math.min(POSE_LIMITS.maxPitch, Math.max(-POSE_LIMITS.maxPitch, this.cam.pitch + (e.clientY - p.y) * 0.006));
            }
            p.x = e.clientX; p.y = e.clientY;
            if (pts.size === 2 && pinch > 0) {
                const now = spread();
                if (now > 0) this._zoomBy(pinch / now);
                pinch = now;
            }
        });
        const end = (e) => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) c.style.cursor = 'grab'; };
        c.addEventListener('pointerup', end);
        c.addEventListener('pointercancel', end);
        c.addEventListener('wheel', (e) => {
            e.preventDefault();
            this._releaseCamera('wheel');
            this._zoomBy(Math.exp(e.deltaY * 0.001));
        }, { passive: false });
        c.addEventListener('dblclick', () => {
            if (typeof this.onResetCamera === 'function') { this.onResetCamera(); return; }
            this._goal = null;
            this.cam = { ...this._defaultCam, target: [...this._defaultCam.target] };
        });
    }

    _zoomBy(f) {
        this.cam.dist = Math.min(POSE_LIMITS.maxDist, Math.max(this.minDist ?? 0.5, this.cam.dist * f));
    }

    /** A hand on the canvas: drop whatever was steering the camera. */
    _releaseCamera(why) {
        if (!this._goal) return;
        const was = this._goal;
        this._goal = null;
        if (typeof this.onCameraRelease === 'function') this.onCameraRelease({ why, shot: was.id ?? null });
    }

    /**
     * ONE-SHOT flight to a pose (eased on wall time). It ends when it
     * arrives; a drag, wheel or pinch ends it sooner.
     */
    flyTo(pose, { id = null } = {}) {
        this._goal = { id, pose: { ...pose, target: [...pose.target] }, hold: false };
        this._goalT = null;
    }

    /**
     * FOLLOW shot: `poseFn()` is asked every frame where the camera should
     * stand (null = keep still) and the camera eases toward it — held until
     * the reader touches the canvas (onCameraRelease then says so).
     */
    follow(poseFn, { id = null } = {}) {
        this._goal = { id, fn: poseFn, hold: true };
        this._goalT = null;
    }

    /** What is steering the camera now: a shot id, or null (the reader). */
    cameraShot() { return this._goal ? (this._goal.id ?? 'flight') : null; }

    /** Advance a flight/follow by the wall time since the last frame. */
    _stepCamera(nowMs) {
        const g = this._goal;
        if (!g) { this._goalT = null; return; }
        const dt = this._goalT == null ? 0 : Math.min(1.5, (nowMs - this._goalT) / 1000);
        this._goalT = nowMs;
        const want = g.hold ? g.fn() : g.pose;
        if (!want) return;
        const lim = { ...want, dist: Math.min(POSE_LIMITS.maxDist, Math.max(this.minDist ?? 0.5, want.dist)) };
        this.cam = this.snapCamera ? { ...lim, target: [...lim.target] } : easePose(this.cam, lim, dt);
        if (!g.hold && poseClose(this.cam, lim)) {
            this.cam = { ...lim, target: [...lim.target] };
            this._goal = null;
            if (typeof this.onCameraArrive === 'function') this.onCameraArrive({ shot: g.id ?? null });
        }
    }

    /** Camera basis (right-handed, z-up world) — camera-shots.js, the one copy. */
    _camera() {
        return cameraBasis(this.cam, this.fovDeg);
    }

    /** World (AU) → overlay pixel through the SAME camera. null = behind. */
    _project(p, cam) {
        return projectPoint(p, cam, this.overlay.width, this.overlay.height);
    }

    setRopes(ropes) {
        this.ropes = ropes.slice(0, MAX_VIEW_ROPES);
        this.frames = this.ropes.map((r) => ropeFrame(r.lonDeg, r.latDeg, r.tiltDeg));
    }

    setRope(rope) {
        this.setRopes([{ launchOffsetS: 0, ...rope }]);
    }

    setEnsemble(ens) {
        this.ensemble = ens;
        this.weights = null;
    }

    /** Particle-filter weights (Float32Array, per member) — fades spaghetti. */
    setWeights(w) {
        this.weights = w;
    }

    /**
     * The kink overlay (spec §22, display only): the active rope's kinked
     * AXIS, drawn inside the raymarched tube. `k` is {rope, eps, kTilde,
     * q, tau, sigmaAu} from js/flux-rope-stability.js kinkShape/kinkAmplitude
     * (the page's numbers — nothing is derived here), or null to hide.
     * Only the axis is drawn because a free-boundary kink is INTERNAL: the
     * eigenfunction's edge value is a few per cent of its axis value, so the
     * raymarched boundary correctly stays where it is. With `m` ≥ 2 the
     * axis stays put and the mode lives on an inner flux surface (`rPeak`,
     * a fraction of σ): the overlay draws that surface as deformed rings
     * along the rope (`eps` then the amplitude there).
     */
    setKink(k) {
        this.kink = k;
    }

    /**
     * Extra overlay annotations drawn through the SAME camera, after the
     * body labels: fn(ctx, { project, dpr, w, h }) with project(world AU) →
     * [x, y] px or null. Additive; null = none (the default).
     */
    setOverlayPainter(fn) {
        this.overlayPainter = fn;
    }

    /** Auxiliary-observer marker (STEREO-A): world [x,y,z] AU, or null. */
    setStaMarker(p) {
        this.staPos = p;
    }

    /**
     * Change the raymarch's resolution and step floor at run time (display
     * only — the kernel's numbers do not depend on either). scripts/
     * capture-flux-rope.mjs --hq uses it to draw what a GPU draws on a
     * software renderer AFTER the page has booted at the cheap setting.
     */
    setQuality({ scale, stepPx } = {}) {
        if (scale > 0 && scale <= 1) this.glScale = scale;
        if (stepPx > 0) this.stepPx = stepPx;
        this.resize();
    }

    resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        for (const c of [this.glCanvas, this.overlay]) {
            // The raymarch is the cost: on a SOFTWARE renderer it is drawn
            // at 0.6 of the display resolution (CSS stretches it); labels
            // and lines (the overlay) stay sharp. A GPU draws it 1:1.
            const k = c === this.glCanvas ? dpr * this.glScale : dpr;
            const w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k);
            if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        }
    }

    /**
     * Render at t seconds after the reference epoch. `probes` carries kernel
     * truth PER ROPE, aligned with setRopes order:
     *   { apexKm, sigmaApexKm,          — position + size (required)
     *     rearC?,                       — LIVE §16 squeeze (fr_rear_c_at)
     *     erodeFront?, erodeRear?,      — §19.3 reconnection peel (fr_erosion_at)
     *     pressFront?, pressRear?,      — §19.3 contact squeeze (fr_press_at)
     *     apexVKms?, upstreamKms?,      — wake-conditioned shock Mach inputs
     *     envLead?, envDeltaKm?, envBNt?, envNext? } — §19.3.2 shared envelope this
     *                                    rope carries (fr_rope_leader + fr_envelope_at);
     *                                    a §19.3.3 body: envLead = its FRONT member,
     *                                    envNext[k] the chain (front first), envBNt signed
     * The optional fields default to the legacy circular, sheathless view.
     */
    draw(tS, probes) {
        this.resize();
        this._stepCamera(performance.now());
        const gl = this.gl;
        const cam = this._camera();
        if (gl && this.ropes.length) {
            gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height);
            const N = MAX_VIEW_ROPES;
            const eDir = new Float32Array(3 * N), eP = new Float32Array(3 * N), nHat = new Float32Array(3 * N);
            const dAu = new Float32Array(N), sig = new Float32Array(N), tPer = new Float32Array(N);
            const bAx = new Float32Array(N), hand = new Float32Array(N), prof = new Float32Array(N);
            const frontC = new Float32Array(N), rearC = new Float32Array(N);
            const erodeF = new Float32Array(N), erodeR = new Float32Array(N);
            const pancake = new Float32Array(N).fill(1), shX = new Float32Array(N).fill(1);
            const axK = new Float32Array(N).fill(1);
            const shK = new Float32Array(N), shEta = new Float32Array(N);
            const envLead = new Float32Array(N).fill(-1), envDelta = new Float32Array(N), envB = new Float32Array(N), envNext = new Float32Array(N).fill(-1);
            let bScale = 1;
            this.ropes.forEach((rope, r) => {
                const pr = probes[r] || { apexKm: 0, sigmaApexKm: 0 };
                const launched = tS > (rope.launchOffsetS || 0);
                const d = launched ? pr.apexKm / AU_KM : 0;
                eDir.set(this.frames[r].eDir, 3 * r);
                eP.set(this.frames[r].eP, 3 * r);
                nHat.set(this.frames[r].nHat, 3 * r);
                dAu[r] = d;
                sig[r] = pr.sigmaApexKm / AU_KM;
                axK[r] = axisK(rope.axisHalfDeg);
                tPer[r] = d > 0 ? 2 * rope.twistTurns / (d * axisLengthFactor(rope.axisHalfDeg)) : 0;
                bAx[r] = d > 0 ? rope.b1AuNt * Math.pow(d, -rope.nB) : 0;
                hand[r] = rope.handedness;
                prof[r] = rope.profile === 'lundquist' ? 1 : 0;
                if (d > 0) bScale = Math.max(bScale, bAx[r]);
                // §15/§16/§18 boundary distortion (clamps mirror the kernel's).
                frontC[r] = Math.min(Math.max(rope.frontC ?? 0, 0), 0.6);
                rearC[r] = launched ? Math.min(Math.max(pr.rearC ?? 0, 0), 0.75) : 0;
                // §19.3 contact squeeze composes multiplicatively with the
                // lobes (rope.rs field_at_eroded): 1 − c = (1 − c_lobe)(1 − c_press).
                if (launched && ((pr.pressFront ?? 0) > 0 || (pr.pressRear ?? 0) > 0)) {
                    const cap = (x) => Math.min(Math.max(x ?? 0, 0), 0.75);
                    frontC[r] = 1 - (1 - frontC[r]) * (1 - cap(pr.pressFront));
                    rearC[r] = 1 - (1 - rearC[r]) * (1 - cap(pr.pressRear));
                }
                pancake[r] = Math.max(rope.pancakeA ?? 1, 1);
                // §19.3 reconnection peel (kernel fr_erosion_at), clamp mirrors ERO_MAX.
                erodeF[r] = launched ? Math.min(Math.max(pr.erodeFront ?? 0, 0), 0.9) : 0;
                erodeR[r] = launched ? Math.min(Math.max(pr.erodeRear ?? 0, 0), 0.9) : 0;
                // §19.3.2 shared envelope (kernel fr_envelope_at + fr_rope_leader):
                // drawn on the follower that carries it, in its leader's frame.
                const lead = pr.envLead ?? -1;
                if (launched && lead >= 0 && lead < this.ropes.length && (pr.envDeltaKm ?? 0) > 0) {
                    envLead[r] = lead;
                    envDelta[r] = pr.envDeltaKm / AU_KM;
                    envB[r] = pr.envBNt ?? 0;
                    // The chain rear → front: a pair is [lead, r]; a body
                    // lists its members front first (envNext).
                    const chain = pr.envChain?.length >= 2 ? pr.envChain : [lead, r];
                    for (let c = chain.length - 1; c > 0; c--) if (chain[c] < N) envNext[chain[c]] = chain[c - 1];
                }
                // §14/§17 sheath: exists only with δ > 0, a thickness model,
                // and a super-magnetosonic apex against its (wake) upstream.
                const deltaNt = rope.sheathDeltaNt ?? 0;
                const mach = launched && Number.isFinite(pr.apexVKms) && Number.isFinite(pr.upstreamKms)
                    ? (pr.apexVKms - pr.upstreamKms) / V_MS_KMS : 0;
                if (deltaNt > 0 && mach > 1) {
                    if ((rope.sheathEta ?? 0) > 0) shEta[r] = rope.sheathEta * standoffFr(mach);
                    else if ((rope.sheathK ?? 0) > 0) shK[r] = rope.sheathK;
                    if (shEta[r] > 0 || shK[r] > 0) shX[r] = compressionX(mach);
                }
            });
            gl.uniform2f(this.u.u_res, this.glCanvas.width, this.glCanvas.height);
            gl.uniform3fv(this.u.u_camPos, cam.pos);
            gl.uniform3fv(this.u.u_camRight, cam.right);
            gl.uniform3fv(this.u.u_camUp, cam.up);
            gl.uniform3fv(this.u.u_camFwd, cam.fwd);
            gl.uniform1f(this.u.u_tanHalfFov, cam.tanHalfFov);
            gl.uniform1i(this.u.u_ropeCount, this.ropes.length);
            gl.uniform1f(this.u.u_bScale, bScale);
            gl.uniform1f(this.u.u_stepPx, this.stepPx || 1.25);
            gl.uniform3fv(this.u.u_eDir, eDir);
            gl.uniform3fv(this.u.u_eP, eP);
            gl.uniform3fv(this.u.u_nHat, nHat);
            gl.uniform1fv(this.u.u_dAu, dAu);
            gl.uniform1fv(this.u.u_sigApexAu, sig);
            gl.uniform1fv(this.u.u_tPerAu, tPer);
            gl.uniform1fv(this.u.u_bAxis, bAx);
            gl.uniform1fv(this.u.u_hand, hand);
            gl.uniform1fv(this.u.u_profile, prof);
            gl.uniform1fv(this.u.u_frontC, frontC);
            gl.uniform1fv(this.u.u_rearC, rearC);
            gl.uniform1fv(this.u.u_pancakeA, pancake);
            gl.uniform1fv(this.u.u_axisK, axK);
            // Display only: each rope's identity colour and whether it is a
            // predicted (not yet erupted) rope, drawn fainter with broken lines.
            const style = new Float32Array(4 * N);
            this.ropes.forEach((r, i) => {
                const c = r.tint;
                if (Array.isArray(c)) { style[4 * i] = c[0]; style[4 * i + 1] = c[1]; style[4 * i + 2] = c[2]; }
                style[4 * i + 3] = r.ghost ? 1 : 0;
            });
            gl.uniform4fv(this.u.u_style, style);
            this._uploadSun(gl);
            gl.uniform1fv(this.u.u_erodeF, erodeF);
            gl.uniform1fv(this.u.u_erodeR, erodeR);
            gl.uniform1fv(this.u.u_shK, shK);
            gl.uniform1fv(this.u.u_shEta, shEta);
            gl.uniform1fv(this.u.u_shX, shX);
            gl.uniform1fv(this.u.u_envLead, envLead);
            gl.uniform1fv(this.u.u_envDelta, envDelta);
            gl.uniform1fv(this.u.u_envB, envB);
            gl.uniform1fv(this.u.u_envNext, envNext);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        this._drawOverlay(tS, cam);
    }

    /**
     * Draw the Sun as a rotating body instead of a point glow. Additive:
     * a view that never calls this keeps the legacy glow.
     * @param {object|null} sun { radiusAu (DISPLAY radius), l0Rad (Carrington
     *   longitude of the Earth-facing meridian), regions: [{ lead: [x,y,z],
     *   foll: [x,y,z] (unit, this frame), sizeRad, heat 0..1, flash 0..1 }] }
     */
    setSun(sun) { this.sun = sun || null; }

    /** Move the camera (one shot — the user's next drag owns it again). */
    setCamera({ target, dist, yaw, pitch } = {}) {
        this._goal = null;
        if (target) this.cam.target = [...target];
        if (Number.isFinite(dist)) this.cam.dist = Math.min(4.5, Math.max(this.minDist ?? 0.5, dist));
        if (Number.isFinite(yaw)) this.cam.yaw = yaw;
        if (Number.isFinite(pitch)) this.cam.pitch = pitch;
    }

    _uploadSun(gl) {
        const N = MAX_SUN_REGIONS, sun = this.sun;
        const lead = new Float32Array(3 * N), foll = new Float32Array(3 * N);
        const size = new Float32Array(N), heat = new Float32Array(N), flash = new Float32Array(N);
        const regs = (sun?.regions ?? []).slice(0, N);
        regs.forEach((r, i) => {
            lead.set(r.lead, 3 * i); foll.set(r.foll, 3 * i);
            size[i] = r.sizeRad; heat[i] = r.heat ?? 0; flash[i] = r.flash ?? 0;
        });
        gl.uniform1f(this.u.u_sunR, sun?.radiusAu > 0 ? sun.radiusAu : 0);
        gl.uniform1f(this.u.u_sunL0, sun?.l0Rad ?? 0);
        gl.uniform1i(this.u.u_arCount, regs.length);
        gl.uniform3fv(this.u.u_arLead, lead);
        gl.uniform3fv(this.u.u_arFoll, foll);
        gl.uniform1fv(this.u.u_arSize, size);
        gl.uniform1fv(this.u.u_arHeat, heat);
        gl.uniform1fv(this.u.u_arFlash, flash);
    }

    _axisPath(ctx, frame, dAu, cam, halfDeg = 90) {
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i <= 72; i++) {
            const psi = i / 72 * 2 * Math.PI;
            const p = axisCurve(frame, dAu, halfDeg, psi).p;
            const s = this._project(p, cam);
            if (!s) { pen = false; continue; }
            if (!pen) { ctx.moveTo(s[0], s[1]); pen = true; } else ctx.lineTo(s[0], s[1]);
        }
    }

    _drawOverlay(tS, cam) {
        const ctx = this.overlay.getContext('2d');
        const { width: w, height: h } = this.overlay;
        ctx.clearRect(0, 0, w, h);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        // Ensemble envelope: member axis circles through the 3D camera,
        // alpha ∝ particle-filter weight when assimilation is active.
        const ens = this.ensemble;
        if (ens && this.ropes.length && ens.members > 0) {
            const stride = ens.memberStride;
            const R = ens.ropesPerMember || 1;
            const maxDraw = 48;
            const skip = Math.max(1, Math.floor(ens.members / maxDraw));
            ctx.lineWidth = dpr;
            const wSum = this.weights ? this.weights.reduce((a, b) => a + b, 0) : 0;
            for (let m = 0; m < ens.members; m += skip) {
                // Uniform prior alpha 0.05; weighted: scale by w·members
                // (equal-weight → same 0.05; upweighted members brighten,
                // killed members vanish — the filter made visible).
                let a = 0.05;
                if (this.weights && wSum > 0) {
                    a = Math.min(0.5, 0.05 * this.weights[m] * ens.members);
                }
                if (a < 0.004) continue;
                ctx.strokeStyle = `rgba(120, 210, 255, ${a.toFixed(3)})`;
                for (let r = 0; r < Math.min(R, this.ropes.length); r++) {
                    const rope = this.ropes[r];
                    const dt = tS - (rope.launchOffsetS || 0);
                    if (dt <= 0) continue;
                    const o = (m * R + r) * stride;
                    const [lon, lat, tilt, v0, gam] = ens.memberParams.slice(o, o + 5);
                    const fr = ropeFrame(lon, lat, tilt);
                    const dAuM = dbmApexKm(rope.d0Rsun * RSUN_KM, v0, rope.wKms, gam, dt) / AU_KM;
                    if (!(dAuM > 0)) continue;
                    this._axisPath(ctx, fr, dAuM, cam, rope.axisHalfDeg);
                    ctx.stroke();
                }
            }
        }

        // Median rope axes, brighter, one accent per rope of the train.
        this.ropes.forEach((rope, r) => {
            const dt = tS - (rope.launchOffsetS || 0);
            if (dt <= 0) return;
            const dAu = dbmApexKm(rope.d0Rsun * RSUN_KM, rope.v0Kms, rope.wKms, rope.gammaPerKm, dt) / AU_KM;
            this._axisPath(ctx, this.frames[r], dAu, cam, rope.axisHalfDeg);
            ctx.strokeStyle = ROPE_STROKES[r % ROPE_STROKES.length];
            ctx.lineWidth = 1.5 * dpr;
            ctx.stroke();
        });

        // The kinked axis of the active rope (spec §22). Along the axis
        // circle (radius d/2, arc s = ψ d/2) the axis is displaced by
        // ε σ(ψ) in the local normal plane, rotating as −(k̃/σ_apex) s: the
        // apex mode's wavelength carried along the whole rope (uniform twist
        // T = 2τ/d is the same everywhere on a Gold–Hoyle rope), so the rope
        // carries |k̃|·d/(2σ_apex) = |k̃|τ/q helix turns — never fewer than
        // one (the finite-length cut). σ(ψ) = σ_apex sin²(ψ/2) is the
        // kernel's own taper (spec §3), which also pins the kink at the
        // Sun-anchored feet.
        const K = this.kink;
        if (K && (K.m ?? 1) >= 2 && this.ropes[K.rope] && K.eps > 0 && K.sigmaAu > 0) {
            // m ≥ 2 (spec §22): the axis stays put and the mode is INTERNAL —
            // it lives on one flux surface, r = rPeak·σ (rPeak from the
            // page's eigenfunction). The overlay draws that surface as rings
            // at stations along the rope, r = σ(ψ)(rPeak + ε cos(mθ + φ(ψ))),
            // φ advancing at the mode's wavenumber like the kink's helix.
            // Rings, not a warped surface: the raymarch stays the kernel's.
            const rope = this.ropes[K.rope], fr = this.frames[K.rope], m = K.m;
            const dt = tS - (rope.launchOffsetS || 0);
            if (dt > 0) {
                const dAu = dbmApexKm(rope.d0Rsun * RSUN_KM, rope.v0Kms, rope.wKms, rope.gammaPerKm, dt) / AU_KM;
                const half = dAu / 2;
                const nTurns = Math.abs(K.kTilde) * dAu / (2 * K.sigmaAu);
                ctx.strokeStyle = 'rgba(242, 166, 0, 0.85)';
                ctx.lineWidth = 1.3 * dpr;
                const NST = 13;
                for (let st = 1; st < NST; st++) {
                    const psi = st / NST * 2 * Math.PI;
                    const { p: ax, n1 } = axisCurve(fr, dAu, rope.axisHalfDeg, psi);
                    const sh = Math.sin(psi / 2), sig = K.sigmaAu * sh * sh;
                    const phi = -Math.sign(K.kTilde || 1) * 2 * Math.PI * nTurns * st / NST;
                    ctx.beginPath();
                    let pen = false;
                    for (let i = 0; i <= 72; i++) {
                        const th = i / 72 * 2 * Math.PI;
                        const rr = sig * ((K.rPeak ?? 1) + K.eps * Math.cos(m * th + phi));
                        const p = [0, 1, 2].map((j) => ax[j] + rr * (Math.cos(th) * n1[j] + Math.sin(th) * fr.nHat[j]));
                        const sp = this._project(p, cam);
                        if (!sp) { pen = false; continue; }
                        if (!pen) { ctx.moveTo(sp[0], sp[1]); pen = true; } else ctx.lineTo(sp[0], sp[1]);
                    }
                    ctx.stroke();
                }
                const top = this._project([0, 1, 2].map((j) => dAu * fr.eDir[j]), cam);
                if (top && K.label) {
                    ctx.font = `${10 * dpr}px system-ui, sans-serif`;
                    ctx.fillStyle = 'rgba(242, 166, 0, 0.9)';
                    ctx.fillText(K.label, top[0] + 10 * dpr, top[1] + 14 * dpr);
                }
            }
        } else if (K && this.ropes[K.rope] && K.eps > 0 && K.sigmaAu > 0) {
            const rope = this.ropes[K.rope], fr = this.frames[K.rope];
            const dt = tS - (rope.launchOffsetS || 0);
            if (dt > 0) {
                const dAu = dbmApexKm(rope.d0Rsun * RSUN_KM, rope.v0Kms, rope.wKms, rope.gammaPerKm, dt) / AU_KM;
                const half = dAu / 2;
                const nTurns = Math.abs(K.kTilde) * dAu / (2 * K.sigmaAu);
                ctx.beginPath();
                let pen = false;
                const NS = Math.max(240, Math.round(nTurns * 48));
                for (let i = 0; i <= NS; i++) {
                    const psi = i / NS * 2 * Math.PI;
                    // Axis point and its in-plane normal (toward the inside of the loop).
                    const { p: ax, n1 } = axisCurve(fr, dAu, rope.axisHalfDeg, psi);
                    const phi = -Math.sign(K.kTilde || 1) * 2 * Math.PI * nTurns * i / NS;
                    const sh = Math.sin(psi / 2);
                    const a = K.eps * K.sigmaAu * sh * sh;
                    const p = [0, 1, 2].map((j) => ax[j] + a * (Math.cos(phi) * n1[j] + Math.sin(phi) * fr.nHat[j]));
                    const sp = this._project(p, cam);
                    if (!sp) { pen = false; continue; }
                    if (!pen) { ctx.moveTo(sp[0], sp[1]); pen = true; } else ctx.lineTo(sp[0], sp[1]);
                }
                ctx.strokeStyle = 'rgba(242, 166, 0, 0.9)';
                ctx.lineWidth = 1.6 * dpr;
                ctx.stroke();
                const top = this._project([0, 1, 2].map((j) => dAu * fr.eDir[j]), cam);
                if (top && K.label) {
                    ctx.font = `${10 * dpr}px system-ui, sans-serif`;
                    ctx.fillStyle = 'rgba(242, 166, 0, 0.9)';
                    ctx.fillText(K.label, top[0] + 10 * dpr, top[1] + 14 * dpr);
                }
            }
        }

        // Labels through the same camera.
        ctx.font = `${11 * dpr}px system-ui, sans-serif`;
        const label = (p, text, color = 'rgba(180, 195, 220, 0.85)') => {
            const s = this._project(p, cam);
            if (!s) return;
            ctx.fillStyle = color;
            ctx.fillText(text, s[0] + 8 * dpr, s[1] - 8 * dpr);
        };
        // A drawn Sun (setSun) hides the lines that converge on its centre;
        // its name sits off the limb.
        const sunPx = this.sun?.radiusAu > 0 ? (() => {
            const c = this._project([0, 0, 0], cam);
            const dist = Math.hypot(...cam.pos);
            return c ? { c, r: this.sun.radiusAu / Math.max(dist, 1e-6) / cam.tanHalfFov * 0.5 * h } : null;
        })() : null;
        if (sunPx) {
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.beginPath(); ctx.arc(sunPx.c[0], sunPx.c[1], sunPx.r * 1.02, 0, 2 * Math.PI); ctx.fill();
            ctx.restore();
            ctx.fillStyle = 'rgba(180, 195, 220, 0.85)';
            ctx.fillText('Sun', sunPx.c[0] + sunPx.r * 0.75 + 6 * dpr, sunPx.c[1] - sunPx.r * 0.75 - 4 * dpr);
        } else label([0, 0, 0], 'Sun');
        label([1, 0, 0], 'Earth · L1');
        label([0.5, 0, 0], '0.5 AU', 'rgba(140, 155, 185, 0.5)');
        if (this.staPos) {
            const s = this._project(this.staPos, cam);
            if (s) {
                // Diamond marker — the off-Sun–Earth-line constraint.
                ctx.save();
                ctx.translate(s[0], s[1]);
                ctx.rotate(Math.PI / 4);
                ctx.fillStyle = 'rgba(127, 230, 195, 0.9)';
                ctx.fillRect(-3.5 * dpr, -3.5 * dpr, 7 * dpr, 7 * dpr);
                ctx.restore();
                ctx.fillStyle = 'rgba(127, 230, 195, 0.85)';
                ctx.fillText('STEREO-A', s[0] + 8 * dpr, s[1] - 8 * dpr);
            }
        }
        if (this.overlayPainter) {
            ctx.save();
            try { this.overlayPainter(ctx, { project: (p) => this._project(p, cam), dpr, w, h }); }
            catch { /* annotations never take the view down */ }
            ctx.restore();
            ctx.font = `${11 * dpr}px system-ui, sans-serif`;
        }
        ctx.fillStyle = 'rgba(120, 132, 160, 0.55)';
        ctx.fillText(this.hintText ?? 'drag to orbit · scroll to zoom · double-click to reset',
            10 * dpr, h - 10 * dpr);
    }
}

// js/exoplanet/ebm.js — a one-dimensional energy-balance climate (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-ebm.mjs` checks it.
//
// The page's simple temperature pattern (model.js `localTemperature`) moves
// heat by an assumed efficiency ε and knows nothing about ice. This module
// is the next rung: a diffusive energy-balance model in the Budyko–Sellers /
// North (1975) tradition, solved to steady state —
//
//     0 = S(x)·(1 − α(T)) + F_int − OLR(T) + d/dx[ D (1 − x²) dT/dx ]
//
// on equal-area cells of x ∈ [−1, 1]. ONE solver, TWO geometries:
//   rotating  x = sin(latitude), S(x) the ANNUAL-MEAN daily insolation for
//             an obliquity β (averaged numerically over the orbit, circular);
//   locked    x = cos(angle from the substellar point), S(x) = 4·max(x, 0)
//             — the same sphere with its axis through the star. A tidally
//             locked planet's climate is symmetric about that axis, not
//             about its spin axis.
// Both S(x) have a global mean of exactly 1 (in units of S/4); gated.
//
// THREE THINGS KEEP IT HONEST WITH THE REST OF THE PAGE:
//   * the outgoing longwave is the page's grey greenhouse, OLR = σT⁴/(1+¾τ),
//     so with no transport and no ice the EBM IS `localTemperature(…, ε = 0)`
//     cell by cell, and with infinite transport it IS the global-mean
//     `greyGreenhouse` — both gated as identities;
//   * internal heat enters as σT_int⁴/(1+¾τ), which is what makes those
//     identities exact with model.js's T_int;
//   * at steady state, absorbed + internal = emitted, integrated over the
//     sphere, to the solver's tolerance (gated): nothing is lost in transport.
//
// WHAT IS NEW, AND MODELLED: ice. Where the surface is below freezing and
// water is assumed, the albedo rises toward an ice albedo α_ice (0.60, an
// ASSUMPTION) over a few kelvin (a smooth step so the solver converges).
// That feedback is what makes TWO climates possible on one planet: started
// warm the ice stays at the poles; started frozen the planet can stay a
// SNOWBALL under the same starlight. The page solves from both starts and
// says when they disagree — that disagreement is the physics, not noise.
//
// CALIBRATION (`EBM_CALIBRATION`, baked by `calibrateEarth`, re-checked by
// the gate): the open-surface albedo and the transport coefficient are the
// two free numbers, and they are SOLVED so the Earth configuration (S = 1,
// the page's Earth greenhouse, obliquity 23.44°, water) gives a global mean
// of 288 K and an equator-to-pole contrast of 44 K (the northern annual-mean
// contrast, ~299 K to ~255 K — FROM MEMORY, `verified: false`). Transport on
// other planets scales as D = D₀ · p · (29/μ)² (more and lighter air carries
// more heat — Williams & Kasting 1997's scaling without its unknowable
// rotation factor), a disclosed ASSUMPTION.
//
// THE STEP WIDTH IS LOAD-BEARING (measured 2026-11-30, calibrated Earth):
// at 4 K the tanh tail reaches the snowball's equator (259 K against the
// 263 K midpoint) and melts it, so the model showed ONE Earth climate; at
// 2 K, 1 K and 0.5 K the frozen start stays frozen (mean ≈ 250.7 K) while
// the warm start keeps a 70° ice edge — the classic North (1975) result.
// 2 K is the widest that does not smooth the physics away; below ~1 K the
// calibration's bisection stops being smooth. Do not widen it.
// THE LOOP, MEASURED on the calibrated Earth (gated): a warm planet keeps
// open water down to S = 0.80 (ice edge 24°, the last stable cap before the
// small-ice-cap jump) and freezes over by 0.79; a snowball stays frozen at
// S = 1.00 and melts by 1.02. So Earth sits AT the melting edge of its own
// hysteresis in this model — a fixed grey τ has no carbonate–silicate
// thermostat (real snowball exits need volcanic CO₂ to build up), so the
// melting point is the model's, not a claim about the real planet.

export const SIGMA = 5.670374419e-8;
export const S0 = 1361;                       // W m⁻², Earth's instellation
export const T_FREEZE = 273.15;

export const ICE = {
    albedo: 0.60,       // assumed ice/snow Bond albedo
    centreK: 263.15,    // the step's midpoint: sea ice forms a little below 0 °C at the annual mean
    widthK: 2,          // smoothing width of the step (numerical, not physical) — see below
    verified: false,
};

/** Baked by `calibrateEarth()` — the gate recomputes it and fails on drift. */
export const EBM_CALIBRATION = {
    openAlbedo: 0.28838,
    D0: 0.28142,          // W m⁻² K⁻¹, in the x-coordinate form of the operator
    targets: { meanK: 288, contrastK: 44, obliquityDeg: 23.44, verified: false },
};

export const N_CELLS = 90;

/** Cell centres and edges, equal-area in x. */
export function grid(n = N_CELLS) {
    const xe = Array.from({ length: n + 1 }, (_, i) => -1 + (2 * i) / n);
    const x = Array.from({ length: n }, (_, i) => (xe[i] + xe[i + 1]) / 2);
    return { n, x, xe, dx: 2 / n };
}

/**
 * Daily-mean insolation at latitude φ with the star at declination δ, in
 * units of S (so ×4 gives units of the global mean S/4):
 * (h₀ sinφ sinδ + cosφ cosδ sin h₀)/π, h₀ the sunset hour angle (0 in polar
 * night, π in polar day). The ONE copy: the annual mean below and the
 * seasonal harmonics (seasons.js) both sum it.
 */
export function dailyInsolation(latRad, decRad) {
    const c = -Math.tan(latRad) * Math.tan(decRad);
    const h0 = c >= 1 ? 0 : c <= -1 ? Math.PI : Math.acos(c);
    return (h0 * Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.sin(h0)) / Math.PI;
}

/**
 * Annual-mean daily insolation at latitude φ for obliquity β, in units of the
 * global mean (S/4) — circular orbit, averaged over 360 solar longitudes.
 * Daily mean: (S/π)(h₀ sinφ sinδ + cosφ cosδ sin h₀).
 */
export function annualInsolation(latRad, obliquityDeg, nSteps = 360) {
    const beta = obliquityDeg * Math.PI / 180;
    let s = 0;
    for (let k = 0; k < nSteps; k++) {
        const lam = 2 * Math.PI * (k + 0.5) / nSteps;
        const dec = Math.asin(Math.sin(beta) * Math.sin(lam));
        s += dailyInsolation(latRad, dec);
    }
    return 4 * s / nSteps;           // ×4: in units of S/4
}

/** The insolation weight per cell (global mean 1) for either geometry. */
export function insolationProfile({ locked, obliquityDeg = 0, n = N_CELLS }) {
    const { x } = grid(n);
    return x.map(xi => locked ? 4 * Math.max(xi, 0) : annualInsolation(Math.asin(xi), obliquityDeg));
}

export function iceAlbedo(T, openAlbedo, water) {
    if (!water) return openAlbedo;
    const f = 0.5 * (1 + Math.tanh((T - ICE.centreK) / ICE.widthK));   // 1 = open
    return ICE.albedo + (openAlbedo - ICE.albedo) * f;
}

/** Transport coefficient for an atmosphere (W m⁻² K⁻¹): D₀ · p · (29/μ)². */
export function transportFor(pressureBar, muAmu, D0 = EBM_CALIBRATION.D0) {
    if (!(pressureBar > 0) || !(muAmu > 0)) return 0;
    return D0 * pressureBar * (29 / muAmu) ** 2;
}

// Tridiagonal solve (Thomas), in place on copies.
function thomas(a, b, c, d) {
    const n = b.length, cp = new Float64Array(n), dp = new Float64Array(n), x = new Float64Array(n);
    cp[0] = c[0] / b[0]; dp[0] = d[0] / b[0];
    for (let i = 1; i < n; i++) {
        const m = b[i] - a[i] * cp[i - 1];
        cp[i] = c[i] / m; dp[i] = (d[i] - a[i] * dp[i - 1]) / m;
    }
    x[n - 1] = dp[n - 1];
    for (let i = n - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
    return x;
}

/**
 * Solve to steady state. Returns the temperature per cell plus diagnostics.
 *
 *   S        instellation in Earth units
 *   tau      grey greenhouse optical depth (model.js presets)
 *   openAlbedo, water (ice on/off), D (W m⁻² K⁻¹), locked, obliquityDeg
 *   start    'warm' | 'cold' | number (initial uniform K)
 *   internalK  T_int (model.js T_INTERNAL_K), 0 to switch off
 *
 * Pseudo-time Newton: each iteration solves the transport implicitly with
 * the longwave linearised about the current state; the iteration's fixed
 * point is the steady state whatever the damping, so damping only buys
 * robustness (gated: two dampings, one answer).
 */
export function solveEbm({
    S, tau = 0, openAlbedo = EBM_CALIBRATION.openAlbedo, water = true, D = EBM_CALIBRATION.D0,
    locked = false, obliquityDeg = 0, start = 'warm', internalK = 0, n = N_CELLS,
    damping = 2, maxIter = 20000, tol = 1e-7,
}) {
    const g = grid(n);
    const s = insolationProfile({ locked, obliquityDeg, n });
    const gh = 1 + 0.75 * tau;
    const Fint = SIGMA * internalK ** 4 / gh;
    const Q = S * S0 / 4;
    let T = new Float64Array(n).fill(start === 'warm' ? 320 : start === 'cold' ? 150 : start);
    // transport coefficients at the cell edges: D (1 − x_e²) / dx²
    const kE = g.xe.map(xe => D * (1 - xe * xe) / (g.dx * g.dx));
    const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), rhs = new Float64Array(n);
    let iter = 0, delta = Infinity;
    // The damping is relaxed as the iteration settles: on a cold night side
    // dOLR/dT is ~0.01 W m⁻² K⁻¹, so a fixed damping of 2 shrinks each step
    // ~200× below the remaining error and a step-size test stops early
    // (measured: 2.7e-5 K off the closed form at 35 K).
    for (; iter < maxIter && delta > tol; iter++) {
        const damp = delta > 0.1 ? damping : damping * 1e-3;
        for (let i = 0; i < n; i++) {
            const Ti = T[i];
            const olr = SIGMA * Ti ** 4 / gh;
            const B = 4 * SIGMA * Ti ** 3 / gh;               // d OLR / dT
            const absorbed = Q * s[i] * (1 - iceAlbedo(Ti, openAlbedo, water));
            const kw = kE[i], ke = kE[i + 1];
            a[i] = -kw; c[i] = -ke;
            b[i] = kw + ke + B + damp;
            rhs[i] = absorbed + Fint - olr + B * Ti + damp * Ti;
        }
        const Tn = thomas(a, b, c, rhs);
        delta = 0;
        for (let i = 0; i < n; i++) { delta = Math.max(delta, Math.abs(Tn[i] - T[i])); T[i] = Math.max(Tn[i], 3); }
    }
    // diagnostics: global means (equal-area cells ⇒ plain means), balance, ice
    let absorbed = 0, emitted = 0, meanT = 0, iceFrac = 0;
    for (let i = 0; i < n; i++) {
        absorbed += Q * s[i] * (1 - iceAlbedo(T[i], openAlbedo, water)) / n;
        emitted += (SIGMA * T[i] ** 4 / gh - Fint) / n;
        meanT += T[i] / n;
        if (water && T[i] < ICE.centreK) iceFrac += 1 / n;
    }
    // the ice line: the |x| where the profile crosses the step's centre (rotating case)
    let iceEdgeDeg = null;
    if (water && !locked) {
        for (let i = n / 2; i < n - 1; i++) {
            if ((T[i] - ICE.centreK) * (T[i + 1] - ICE.centreK) <= 0 && T[i] !== T[i + 1]) {
                const f = (ICE.centreK - T[i]) / (T[i + 1] - T[i]);
                iceEdgeDeg = Math.asin(g.x[i] + f * (g.x[i + 1] - g.x[i])) * 180 / Math.PI;
                break;
            }
        }
    }
    return {
        x: g.x, T: Array.from(T), meanK: meanT,
        converged: delta <= tol, iterations: iter,
        balance: { absorbed, emitted, residual: absorbed - emitted },
        iceFraction: iceFrac, iceEdgeDeg,
        snowball: water && iceFrac > 0.999, iceFree: !water || iceFrac < 0.001,
        geometry: locked ? 'locked' : 'rotating',
        equatorK: locked ? null : interp(g.x, T, 0),
        poleK: locked ? null : T[n - 1],
        substellarK: locked ? T[n - 1] : null,
        antistellarK: locked ? T[0] : null,
    };
}

function interp(x, y, xq) {
    for (let i = 0; i < x.length - 1; i++) {
        if (xq >= x[i] && xq <= x[i + 1]) {
            const f = (xq - x[i]) / (x[i + 1] - x[i]);
            return y[i] + f * (y[i + 1] - y[i]);
        }
    }
    return xq < x[0] ? y[0] : y[y.length - 1];
}

/**
 * Both starts. `bistable` when they settle into different climates (their
 * global means differ by more than 1 K) — the ice-albedo hysteresis.
 */
export function solveBothStarts(params) {
    const warm = solveEbm({ ...params, start: 'warm' });
    const cold = solveEbm({ ...params, start: 'cold' });
    return { warm, cold, bistable: Math.abs(warm.meanK - cold.meanK) > 1 };
}

/** Temperature at any point of the planet from a solved profile (lat/lon in the planet frame; substellar at 0,0). */
export function temperatureAt(sol, latRad, lonRad) {
    const xq = sol.geometry === 'locked' ? Math.cos(latRad) * Math.cos(lonRad) : Math.sin(latRad);
    return interp(sol.x, sol.T, xq);
}

/**
 * Re-derive the calibration (used by the gate, never at page load): solve the
 * open albedo for a 288 K mean at fixed D, and D for a 44 K contrast, by
 * nested bisection.
 */
export function calibrateEarth({ tau, obliquityDeg = 23.44, targets = EBM_CALIBRATION.targets } = {}) {
    const run = (aw, D) => solveEbm({ S: 1, tau, openAlbedo: aw, water: true, D, obliquityDeg, start: 'warm' });
    const albedoFor = (D) => {
        let lo = 0.15, hi = 0.45;
        for (let k = 0; k < 40; k++) {
            const mid = (lo + hi) / 2;
            if (run(mid, D).meanK > targets.meanK) lo = mid; else hi = mid;
        }
        return (lo + hi) / 2;
    };
    let lo = 0.05, hi = 3;
    for (let k = 0; k < 30; k++) {
        const D = (lo + hi) / 2;
        const sol = run(albedoFor(D), D);
        if (sol.equatorK - sol.poleK > targets.contrastK) lo = D; else hi = D;
    }
    const D0 = (lo + hi) / 2;
    return { openAlbedo: albedoFor(D0), D0 };
}

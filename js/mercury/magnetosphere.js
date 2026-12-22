/**
 * mercury/magnetosphere.js — where the solar wind can reach Mercury's ground.
 * PURE: no DOM, no three.js, no ambient time. Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Mercury has a magnetic field, but a feeble one — about 1 % of Earth's
 * dipole moment — set against a solar wind 5–10× denser than at Earth. Its
 * magnetosphere stands only ~0.4 planetary radii above the dayside surface,
 * and the solar wind reaches the ground three ways, all of which this
 * kernel computes:
 *   1. through the CUSPS — field lines that open onto the dayside
 *      magnetosheath, funnelling sheath ions down to high latitudes;
 *   2. along the LOBES — open field lines that leave through the tail, which
 *      carry far less plasma;
 *   3. DIRECTLY, when the wind's pressure pushes the magnetopause below the
 *      surface (a CME can) and the dayside is bare.
 *
 * ── THE FIELD MODEL (frame: x → Sun, z → north, y = z × x; units R_M, nT) ──
 *   B = B_dipole(p − d·ẑ) + B_image(p − d·ẑ − 2R_ss·x̂) + k·B_IMF
 *   • An internal dipole of strength B₀ at one radius, pointing SOUTH like
 *     Earth's, OFFSET NORTH by d ≈ 0.2 R_M (MESSENGER: Anderson et al. 2011,
 *     2012). The offset is what makes the southern cusp larger and the
 *     northern one smaller — EMERGENT here, not typed (the gate's control
 *     sets d = 0 and the asymmetry vanishes).
 *   • The CHAPMAN–FERRARO image dipole: the magnetopause current sheet,
 *     modelled as a planar perfect conductor at the nose, is equivalent to a
 *     parallel image dipole at twice the standoff. It doubles the field at
 *     the nose — an identity the gate checks — and that factor 2 is the
 *     SAME one used in the pressure balance below, so the standoff and the
 *     field are one model.
 *   • A uniform fraction k of the interplanetary field "penetrates"
 *     (vacuum-superposition models, Luhmann et al. 1998 class). It is what
 *     lets a southward IMF open more flux than a northward one. k is a
 *     disclosed model parameter, not a measurement.
 *
 * ── THE STANDOFF IS DERIVED ───────────────────────────────────────────────
 * Pressure balance at the nose, with the doubled field:
 *   (2B₀/R³)²/(2μ₀) = κ·ρv²   ⇒   R_ss = (2B₀²/(μ₀κρv²))^(1/6) R_M
 * (κ = 0.88, the gas-dynamic stagnation factor). The magnetopause is a Shue
 * surface r = R_ss·(2/(1 + cos θ))^α about the dipole centre with the
 * MESSENGER flaring α = 0.5 (Winslow et al. 2013). NOT MODELLED, and it
 * matters: induction in Mercury's large conducting core stiffens the
 * dayside against compression (Glassmeier et al. 2007; Jia et al. 2015), so
 * real standoffs under strong driving are somewhat larger than this; and
 * dayside reconnection erodes it the other way. Winslow's statistical mean
 * of ~1.45 R_M is printed beside the derived number.
 *
 * ── OPEN OR CLOSED IS DECIDED BY TRACING ──────────────────────────────────
 * Every surface cell launches a field line (RK4 along B̂, step ∝ distance
 * from the dipole). It is CLOSED if it returns to the surface, OPEN if it
 * crosses the magnetopause — a CUSP line if it leaves on the dayside
 * (x ≥ 0), a LOBE line if it leaves downtail — and the crossing point is
 * kept. Nothing about the cusp's latitude, width or N/S asymmetry is typed.
 *
 * ── HOW MANY IONS COME DOWN ───────────────────────────────────────────────
 * The total entering through the cusps is a fraction η of the wind that
 * meets the magnetosphere's cross-section, Ṅ = η·n·v·πR_ss²; it is shared
 * among the cusp cells in proportion to the MAGNETIC FLUX through each
 * (|B_r|·A — a flux tube conserves particles), so Σ F·A = Ṅ exactly (gated).
 * The lobes get η_lobe the same way. A bare dayside gets the wind itself,
 * F = n·v·cos z. η and η_lobe are disclosed parameters (MESSENGER-era
 * estimates put the cusp input at ~10²⁵ ions/s; `PRECIP.verified` false).
 * The ions arrive with the wind's flow energy — sheath heating is not
 * modelled.
 */

import { DEG } from './orbit.js';
import { MU0 } from './solar-wind.js';

export const DIPOLE = Object.freeze({
    B0nT: 190, offsetRM: 0.196,
    verified: false,
    source: 'Anderson et al. 2011/2012 (MESSENGER): ~190 nT·R_M³, offset 0.196 R_M (479 km) north — from memory',
});
export const MAGNETOPAUSE = Object.freeze({
    kappa: 0.88, alpha: 0.5, measuredMeanRss: 1.45,
    verified: false,
    source: 'Winslow et al. 2013: Shue flaring α = 0.5, mean subsolar standoff ~1.45 R_M — from memory',
});
export const BOW_SHOCK = Object.freeze({
    focusX: 0.5, p: 2.75, eps: 1.04, gamma: 5 / 3,
    verified: false,
    source: 'Winslow et al. 2013 conic (X₀ 0.5 R_M, p 2.75, ε 1.04); standoff scaled by Farris & Russell 1994 — from memory',
});
export const PRECIP = Object.freeze({
    etaCusp: 0.05, etaLobe: 0.004, kPenetration: 0.2,
    verified: false,
    source: 'Cusp input ~10²⁵ ions/s at average driving (MESSENGER FIPS-era estimates) — order of magnitude, from memory',
});

const R_M_M = 2439.4e3;

// ── Standoff + boundaries ────────────────────────────────────────────────────
/** Subsolar magnetopause distance from the dipole centre (R_M). */
export function standoffRM(pdynNPa, B0nT = DIPOLE.B0nT, kappa = MAGNETOPAUSE.kappa) {
    const B0 = B0nT * 1e-9, P = pdynNPa * 1e-9;
    return Math.pow(2 * B0 * B0 / (MU0 * kappa * P), 1 / 6);
}
/** Pressure the doubled dipole field holds off at distance R (nPa). */
export function magnetopausePressureNPa(R, B0nT = DIPOLE.B0nT) {
    const b = 2 * B0nT * 1e-9 / (R * R * R);
    return b * b / (2 * MU0) * 1e9;
}
export function magnetopauseR(theta, Rss, alpha = MAGNETOPAUSE.alpha) {
    return Rss * Math.pow(2 / (1 + Math.cos(theta)), alpha);
}
/** Is a point (MSO, R_M) outside the magnetopause? */
export function outsideMagnetopause(p, model) {
    const qx = p[0], qy = p[1], qz = p[2] - model.offset;
    const r = Math.hypot(qx, qy, qz);
    if (r < 1e-9) return false;
    const c = qx / r;
    if (c <= -0.9999) return false;
    return r > model.Rss * Math.pow(2 / (1 + c), model.alpha);
}
/** Bow-shock standoff (R_M from dipole centre), Farris & Russell 1994. */
export function bowShockStandoff(Rss, Mms, gamma = BOW_SHOCK.gamma) {
    const M2 = Math.max(Mms * Mms, 1.21);
    return Rss * (1 + 1.1 * ((gamma - 1) * M2 + 2) / ((gamma + 1) * (M2 - 1)));
}
/** The Winslow conic, scaled so its nose sits at `bsNose`. r(θ) about its focus. */
export function bowShockGeometry(bsNose) {
    const { focusX, p, eps } = BOW_SHOCK;
    const nose0 = focusX + p / (1 + eps);
    const s = bsNose / nose0;
    return { focusX: focusX * s, p: p * s, eps, r: (th) => (p * s) / (1 + eps * Math.cos(th)) };
}

// ── Field ────────────────────────────────────────────────────────────────────
/**
 * Build a model. imf: {Bx, By, Bz} in MSO nT. Returns { field(p) → [Bx,By,Bz] nT }.
 */
export function buildModel({ pdynNPa, imf = { Bx: 0, By: 0, Bz: 0 }, B0nT = DIPOLE.B0nT,
    offset = DIPOLE.offsetRM, kPen = PRECIP.kPenetration, alpha = MAGNETOPAUSE.alpha,
    image = true, RssOverride = null } = {}) {
    const Rss = RssOverride ?? standoffRM(pdynNPa, B0nT);
    const ix = 2 * Rss;
    const ex = kPen * imf.Bx, ey = kPen * imf.By, ez = kPen * imf.Bz;
    function dip(qx, qy, qz) {
        const r2 = qx * qx + qy * qy + qz * qz;
        const r = Math.sqrt(r2), r5 = r2 * r2 * r;
        // m̂ = −ẑ: B = B0 (3(m̂·q)q/r⁵ − m̂/r³)
        const mdq = -qz;
        return [B0nT * 3 * mdq * qx / r5, B0nT * 3 * mdq * qy / r5, B0nT * (3 * mdq * qz / r5 + 1 / (r2 * r))];
    }
    function field(p) {
        const qz = p[2] - offset;
        const a = dip(p[0], p[1], qz);
        if (image) {
            const b = dip(p[0] - ix, p[1], qz);
            a[0] += b[0]; a[1] += b[1]; a[2] += b[2];
        }
        a[0] += ex; a[1] += ey; a[2] += ez;
        return a;
    }
    return { Rss, alpha, offset, B0nT, kPen, imf, image, field, dip };
}

// ── Field-line tracing ───────────────────────────────────────────────────────
const MAX_STEPS = 4000, TAIL_LIMIT = 14;
/**
 * Trace one field line from a surface point (unit vector) outward.
 * @returns { kind: 'closed'|'cusp'|'lobe', cross:[x,y,z]|null, pts?:[] }
 */
export function traceFromSurface(model, u, { keep = false, maxSteps = MAX_STEPS } = {}) {
    const p = [u[0] * 1.0005, u[1] * 1.0005, u[2] * 1.0005];
    const B0 = model.field(p);
    const sgn = (B0[0] * u[0] + B0[1] * u[1] + B0[2] * u[2]) >= 0 ? 1 : -1;
    const pts = keep ? [[p[0], p[1], p[2]]] : null;
    const dirAt = (q) => {
        const b = model.field(q);
        const m = Math.hypot(b[0], b[1], b[2]) || 1;
        return [sgn * b[0] / m, sgn * b[1] / m, sgn * b[2] / m];
    };
    for (let i = 0; i < maxSteps; i++) {
        const rd = Math.hypot(p[0], p[1], p[2] - model.offset);
        const h = Math.min(0.08, Math.max(0.004, 0.02 * rd));
        const k1 = dirAt(p);
        const k2 = dirAt([p[0] + 0.5 * h * k1[0], p[1] + 0.5 * h * k1[1], p[2] + 0.5 * h * k1[2]]);
        const k3 = dirAt([p[0] + 0.5 * h * k2[0], p[1] + 0.5 * h * k2[1], p[2] + 0.5 * h * k2[2]]);
        const k4 = dirAt([p[0] + h * k3[0], p[1] + h * k3[1], p[2] + h * k3[2]]);
        p[0] += h * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) / 6;
        p[1] += h * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) / 6;
        p[2] += h * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]) / 6;
        if (keep && (i % 2 === 0)) pts.push([p[0], p[1], p[2]]);
        const r = Math.hypot(p[0], p[1], p[2]);
        if (r < 1 && i > 2) return { kind: 'closed', cross: null, pts };
        if (outsideMagnetopause(p, model)) {
            if (keep) pts.push([p[0], p[1], p[2]]);
            return { kind: p[0] >= 0 ? 'cusp' : 'lobe', cross: [p[0], p[1], p[2]], pts };
        }
        if (r > TAIL_LIMIT) return { kind: 'lobe', cross: [p[0], p[1], p[2]], pts };
    }
    return { kind: 'closed', cross: null, pts };
}

// ── The surface grid ─────────────────────────────────────────────────────────
/**
 * A lat/local-time grid on the planet in the MSO frame. lon here is the
 * angle from the subsolar meridian (0 = noon, 90° = dusk, 180° = midnight).
 */
export function surfaceGrid(nLat = 90, nLon = 72) {
    const cells = [];
    for (let i = 0; i < nLat; i++) {
        const la0 = -90 + 180 * i / nLat, la1 = -90 + 180 * (i + 1) / nLat;
        const lat = (la0 + la1) / 2;
        const areaRM2 = (2 * Math.PI / nLon) * (Math.sin(la1 * DEG) - Math.sin(la0 * DEG));
        for (let j = 0; j < nLon; j++) {
            const lon = -180 + 360 * (j + 0.5) / nLon;
            const cl = Math.cos(lat * DEG);
            cells.push({ i, j, lat, lon, areaRM2, u: [cl * Math.cos(lon * DEG), cl * Math.sin(lon * DEG), Math.sin(lat * DEG)] });
        }
    }
    return { nLat, nLon, cells };
}

/**
 * Classify every cell and compute the ion flux reaching it.
 * @param model  buildModel()
 * @param wind   windAt() result (n cm⁻³, v km/s, alphaFraction)
 * @returns per-cell kind, protonFlux (cm⁻² s⁻¹), plus totals and summaries.
 */
export function precipitationMap(model, wind, { grid = surfaceGrid(), etaCusp = PRECIP.etaCusp,
    etaLobe = PRECIP.etaLobe } = {}) {
    const R2cm = (R_M_M * 100) ** 2;
    const nv = wind.n * wind.v * 1e5;                         // cm⁻² s⁻¹
    const crossSectionCm2 = Math.PI * (model.Rss * R_M_M * 100) ** 2;
    const nCusp = etaCusp * nv * crossSectionCm2;           // protons / s
    const nLobe = etaLobe * nv * crossSectionCm2;
    const n = grid.cells.length;
    const kind = new Array(n), flux = new Float64Array(n), brAbs = new Float64Array(n);
    const crossX = new Float64Array(n).fill(NaN);
    let wCusp = 0, wLobe = 0;
    for (let c = 0; c < n; c++) {
        const cell = grid.cells[c];
        const u = cell.u;
        if (u[0] > 0 && outsideMagnetopause(u, model)) {
            kind[c] = 'exposed';
            flux[c] = nv * u[0];
            continue;
        }
        const b = model.field([u[0] * 1.0005, u[1] * 1.0005, u[2] * 1.0005]);
        brAbs[c] = Math.abs(b[0] * u[0] + b[1] * u[1] + b[2] * u[2]);
        const t = traceFromSurface(model, u);
        kind[c] = t.kind;
        if (t.cross) crossX[c] = t.cross[0];
        if (t.kind === 'cusp') wCusp += brAbs[c] * cell.areaRM2;
        else if (t.kind === 'lobe') wLobe += brAbs[c] * cell.areaRM2;
    }
    for (let c = 0; c < n; c++) {
        const A = grid.cells[c].areaRM2 * R2cm;
        if (kind[c] === 'cusp' && wCusp > 0) flux[c] = nCusp * brAbs[c] / (wCusp * R2cm);
        else if (kind[c] === 'lobe' && wLobe > 0) flux[c] = nLobe * brAbs[c] / (wLobe * R2cm);
        void A;
    }
    return summarise(grid, kind, flux, crossX, { nCusp: wCusp > 0 ? nCusp : 0, nLobe: wLobe > 0 ? nLobe : 0, nv });
}

function summarise(grid, kind, flux, crossX, totals) {
    const R2cm = (R_M_M * 100) ** 2;
    const out = { N: { cusp: 0, lobe: 0, exposed: 0, closed: 0 }, S: { cusp: 0, lobe: 0, exposed: 0, closed: 0 } };
    const areaKm2 = (cell) => cell.areaRM2 * (R_M_M / 1e3) ** 2;
    let rateCusp = 0, rateLobe = 0, rateExposed = 0, peak = 0;
    const cuspLat = { N: [0, 0, 90, -90], S: [0, 0, 90, -90] };      // Σw·lat, Σw, min, max
    grid.cells.forEach((cell, c) => {
        const h = cell.lat >= 0 ? 'N' : 'S';
        out[h][kind[c]] += areaKm2(cell);
        const rate = flux[c] * cell.areaRM2 * R2cm;
        if (kind[c] === 'cusp') {
            rateCusp += rate;
            const w = flux[c] * cell.areaRM2;
            cuspLat[h][0] += w * cell.lat; cuspLat[h][1] += w;
            cuspLat[h][2] = Math.min(cuspLat[h][2], cell.lat); cuspLat[h][3] = Math.max(cuspLat[h][3], cell.lat);
        } else if (kind[c] === 'lobe') rateLobe += rate;
        else if (kind[c] === 'exposed') rateExposed += rate;
        if (flux[c] > peak) peak = flux[c];
    });
    const lat = (h) => cuspLat[h][1] > 0 ? {
        mean: cuspLat[h][0] / cuspLat[h][1], min: cuspLat[h][2], max: cuspLat[h][3] } : null;
    return {
        grid, kind, flux, crossX, totals,
        areaKm2: out,
        rates: { cusp: rateCusp, lobe: rateLobe, exposed: rateExposed, total: rateCusp + rateLobe + rateExposed },
        peakFlux: peak,
        cusp: { N: lat('N'), S: lat('S') },
        openFluxCusp: totals.nCusp,
    };
}

/** Field lines for drawing: seeds in the noon–midnight and dawn–dusk planes. */
export function fieldLinesForView(model, { latStepDeg = 7.5, planes = [0, 180, 90, -90] } = {}) {
    const lines = [];
    for (const lonDeg of planes) {
        for (let lat = -82.5; lat <= 82.5 + 1e-9; lat += latStepDeg) {
            const cl = Math.cos(lat * DEG);
            const u = [cl * Math.cos(lonDeg * DEG), cl * Math.sin(lonDeg * DEG), Math.sin(lat * DEG)];
            if (u[0] > 0 && outsideMagnetopause(u, model)) continue;
            const t = traceFromSurface(model, u, { keep: true, maxSteps: 1800 });
            lines.push({ lat, lonDeg, kind: t.kind, pts: t.pts });
        }
    }
    return lines;
}

/** IMF in MSO from the spiral components (sector +1 = away from the Sun). */
export function imfMSO(wind, sector = 1) {
    return { Bx: -sector * wind.Br, By: sector * wind.Bphi, Bz: wind.Bz };
}

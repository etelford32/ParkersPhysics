/**
 * THE DUST ACROSS LATITUDES (2026-12-15, plan §O). PURE — no DOM, no
 * three.js, no ambient time.
 *
 * dust-column.js follows the dust in ONE column of air, the global mean.
 * Here the planet is cut into J latitude bands of EQUAL AREA, each band one
 * of those columns (`columnKit`, imported — the same settling, mixing, rain,
 * absorption and cooling, one copy), and the bands exchange air and dust:
 *
 *   1. THE SUN BY LATITUDE AND SEASON — each band gets its own daily-mean
 *      sunlight Q(φ, δ) = (S₀/π)(h₀ sin φ sin δ + cos φ cos δ sin h₀) and its
 *      own insolation-weighted mean slant μ (closed form, gated against
 *      quadrature), for a circular orbit at today's obliquity; the year starts
 *      at the northern spring equinox (the impact is thought to have struck in
 *      boreal spring — From the fish of Tanis, During et al. 2022, quoted from
 *      memory). Over a year the area-mean is exactly S₀/4 (gated). Polar night
 *      gets no sunlight: nothing heats there and the light is not defined.
 *   2. THE TROPOPAUSE BY LATITUDE — high in the tropics, low at the poles
 *      (`TROPOPAUSE`, recalled, verified false): rain washes out the dust
 *      below the LOCAL tropopause, and the mixing there is tropospheric.
 *   3. EDDIES MIX ALONG LATITUDE — diffusion of the mixing ratio on the
 *      sphere (the band boundaries shrink as cos φ toward the poles — on a
 *      flat strip they would not, the gate's negative control: the slowest
 *      pattern, north-minus-south, must decay at the sphere's rate 2K/a²).
 *      K_yy is recalled (`MERIDIONAL`, verified false).
 *   4. THE STRATOSPHERE'S OWN OVERTURNING — the Brewer–Dobson circulation:
 *      air rises in the tropics, drifts poleward and sinks over the poles
 *      (`BREWER_DOBSON`, a recalled SKETCH of its strength and depth). It is
 *      built from one pattern with zero area-mean at every height, and the
 *      poleward flow is DERIVED from the vertical one by mass continuity, so
 *      the air is neither made nor lost — an evenly mixed tracer stays exactly
 *      even (gated; a vertical flow with no matching poleward flow is the
 *      negative control).
 *   5. SELF-LOFTING WITH CONTINUITY — the column could only treat the dust's
 *      own heating as a dial (`loft`), because a global-mean column cannot
 *      hold net ascent. Here the same share `loft` of the heating drives
 *      ascent ONLY WHERE A BAND IS HEATED MORE THAN THE GLOBAL MEAN AT THAT
 *      HEIGHT (w = loft·(Q − Q̄)/S, the diabatic circulation), with sinking
 *      where it is heated less and the poleward flow from continuity. The
 *      even part of the heating warms the air, as in the column. This is
 *      what the column could not answer: how much of the lift survives once
 *      the air that rises must come down somewhere.
 *
 * Numerics: per step, (a) sunlight absorbed per band (column kit), (b) the
 * circulation from the heating, (c) per bin the circulation by explicit
 * flux-form upwind of the mixing ratio in latitude and height (sub-stepped to
 * Courant ≤ ½ — mass is conserved to rounding and an even mixing ratio stays
 * even), (d) latitude mixing, implicit per level, (e) each band's own column
 * step (settling by remap, vertical mixing + rain implicit). First-order
 * upwind adds a numerical spread of ~v·Δy/2; it is measured in the gate
 * against K_yy and reported, not hidden.
 *
 * NOT modelled: the circulation's response to the cooling of the ground and
 * the troposphere, the polar vortex as a barrier, longitude (zonal mean),
 * the young Sun (S₀ is today's), and the scattered sunlight's further path.
 */
import { DUST, VEIL_SHOW } from './atmosphere.js';
import { DARK_THRESHOLD, A_EARTH } from './impact-model.js';
import { columnKit, stability, S0, CP, RAIN, YEAR, DAY, indexOf } from './dust-column.js';
import { TRAJECTORY_SITE } from './reconstruct.js';

const R = 6.371e6;
const DEG = Math.PI / 180;

/** Obliquity: today's (it oscillates 22–24.5° over 41 kyr; 66 Ma is not knowable). */
export const OBLIQUITY_DEG = 23.44;
/** Tropopause height by latitude, z = eq − (eq − pole)·sin²φ — RECALLED. */
export const TROPOPAUSE = Object.freeze({ equatorKm: 17, poleKm: 9, verified: false });
/** Eddy mixing along latitude (m²/s) — RECALLED typical values of 2-D stratospheric models. */
export const MERIDIONAL = Object.freeze({ troposphere: 1e6, stratosphere: 3e5, verified: false });
/** Brewer–Dobson overturning: tropical upwelling at its strongest, and where it runs — a recalled SKETCH. */
export const BREWER_DOBSON = Object.freeze({ wTropicsMmS: 0.3, rampKm: [12, 18], topKm: [35, 55], verified: false });
/** The dust's starting spread for the 'cap' experiment: within this angle of the crater (a SKETCH; the default start is global). */
export const START_CAP = Object.freeze({ radiusDeg: 60, verified: false });

export function tropopauseKm(latRad) { const s = Math.sin(latRad); return TROPOPAUSE.equatorKm - (TROPOPAUSE.equatorKm - TROPOPAUSE.poleKm) * s * s; }

/** Solar declination (rad) at time t after the northern spring equinox, circular orbit. */
export function declination(tS, obliquityDeg = OBLIQUITY_DEG) {
    return Math.asin(Math.sin(obliquityDeg * DEG) * Math.sin(2 * Math.PI * tS / YEAR));
}

/**
 * Daily-mean top-of-atmosphere sunlight (W/m²) at latitude φ and declination
 * δ, and the insolation-weighted mean cosine of the zenith angle over the
 * sunlit day, μ = ∫cos²z dh / ∫cos z dh (closed form, gated). μ is null in
 * polar night.
 */
export function dailySun(lat, decl, s0 = S0) {
    const a = Math.sin(lat) * Math.sin(decl), b = Math.cos(lat) * Math.cos(decl);
    const ch = b === 0 ? (a > 0 ? -1 : 1) : -a / b;
    const h0 = ch <= -1 ? Math.PI : ch >= 1 ? 0 : Math.acos(ch);
    const I1 = 2 * (a * h0 + b * Math.sin(h0));                     // ∫ cos z dh over the day
    if (!(I1 > 0)) return { Q: 0, mu: null, h0 };
    const I2 = 2 * a * a * h0 + 4 * a * b * Math.sin(h0) + b * b * (h0 + Math.sin(h0) * Math.cos(h0));
    return { Q: s0 / (2 * Math.PI) * I1, mu: I2 / I1, h0 };
}

/** Equal-area latitude bands: edges and centres (rad), area of each (m², of a sphere of radius R). */
export function bands(J) {
    const edges = [], centres = [];
    for (let j = 0; j <= J; j++) edges.push(Math.asin(Math.max(-1, Math.min(1, -1 + 2 * j / J))));
    for (let j = 0; j < J; j++) centres.push(Math.asin(-1 + (2 * j + 1) / J));
    return { edges, centres, area: 4 * Math.PI * R * R / J };
}

/** Share of a band's area within angle θ of a point at latitude φc (the 'cap' start). */
export function capShare(lat0, lat1, phiC, thetaRad, n = 96) {
    const x0 = Math.sin(lat0), x1 = Math.sin(lat1);
    let s = 0;
    for (let i = 0; i < n; i++) {
        const x = x0 + (x1 - x0) * (i + 0.5) / n, phi = Math.asin(x);
        const den = Math.cos(phi) * Math.cos(phiC);
        const c = den > 0 ? (Math.cos(thetaRad) - Math.sin(phi) * Math.sin(phiC)) / den : (Math.sin(phi) * Math.sin(phiC) >= Math.cos(thetaRad) ? -1 : 1);
        s += c <= -1 ? 1 : c >= 1 ? 0 : Math.acos(c) / Math.PI;
    }
    return s / n;
}

/** Mean of P₂(x) = (3x² − 1)/2 over [x0, x1] (exact). Its area-mean over the sphere is 0. */
function p2mean(x0, x1) { return ((x1 ** 3 - x0 ** 3) / 2 - (x1 - x0) / 2) / (x1 - x0); }
function ramp(z, a, b) { if (z <= a) return 0; if (z >= b) return 1; return 0.5 - 0.5 * Math.cos(Math.PI * (z - a) / (b - a)); }

/**
 * Run the zonal model. Options (besides every columnKit option):
 *   J (bands, default 18), years, dtDays, sample (days between stored band series),
 *   fieldSample (days between stored latitude × height fields),
 *   sun: 'seasons' | 'mean' (the global-mean Sun in every band — the column's),
 *   tropopause: 'latitude' | 'flat',
 *   meridional (latitude mixing on/off), Kyy (constant override), metric: 'sphere' | 'flat' (the control),
 *   brewerDobson (on/off), wTropicsMmS, loft ∈ [0,1], continuity: true | false (the control: vertical flow only),
 *   heating, start: 'global' | 'cap' | Float64Array of J band weights (mean 1),
 *   seasonPhase (fraction of a year after the equinox at impact), obliquityDeg,
 *   fields (store the latitude × height fields; false keeps only t = 0).
 */
export function runZonal(opts = {}) {
    const {
        J = 18, years = 20, dtDays = 1, sample = 5, fieldSample = 30,
        sun = 'seasons', tropopause = 'latitude', meridional = true, Kyy = null, metric = 'sphere',
        brewerDobson = true, wTropicsMmS = BREWER_DOBSON.wTropicsMmS, loft = 0, continuity = true, heating = true,
        start = 'global', seasonPhase = 0, obliquityDeg = OBLIQUITY_DEG, fields = true,
    } = opts;
    const kit = columnKit(opts), { N, dz, dt, zc, rho, rhoF } = kit, BB = kit.bins, NB = BB.length;
    const bd = bands(J), A = bd.area;
    // start: band weights with mean 1 (equal-area bands, so mean 1 keeps the global mass)
    let wts = new Float64Array(J).fill(1);
    if (start === 'cap') {
        const phiC = TRAJECTORY_SITE.latDeg * DEG;
        for (let j = 0; j < J; j++) wts[j] = capShare(bd.edges[j], bd.edges[j + 1], phiC, START_CAP.radiusDeg * DEG);
        const m = wts.reduce((s, x) => s + x, 0) / J; for (let j = 0; j < J; j++) wts[j] /= m;
    } else if (start && typeof start !== 'string' && start.length === J) wts = Float64Array.from(start);
    // each band's sunlight-weighted mean slant over a year (the veil's display law reads it)
    const bandMuYear = bd.centres.map((phi) => { let q = 0, qm = 0; for (let i = 0; i < 365; i++) { const s = dailySun(phi, declination((i + 0.5) / 365 * YEAR, obliquityDeg)); if (s.Q > 0) { q += s.Q; qm += s.Q * s.mu; } } return sun === 'mean' ? 0.5 : qm / q; });
    const cols = [];
    for (let j = 0; j < J; j++) cols.push(kit.newColumn({ tropopauseKm: tropopause === 'flat' ? RAIN.tropopauseKm : tropopauseKm(bd.centres[j]), scale: wts[j] }));
    const m0 = cols.reduce((s, c) => s + c.B.reduce((a, b) => a + b.c.reduce((x, y) => x + y, 0), 0), 0) / J;   // global-mean kg/m²

    // ── geometry for latitude exchange ──
    const cosF = new Float64Array(J + 1), dyF = new Float64Array(J + 1);
    for (let f = 1; f < J; f++) { cosF[f] = metric === 'flat' ? 1 : Math.cos(bd.edges[f]); dyF[f] = R * (bd.centres[f] - bd.centres[f - 1]); }
    const circF = (f) => 2 * Math.PI * R * cosF[f];                // length of the boundary between bands f−1 and f (m)

    // ── the Brewer–Dobson pattern: −P₂ by band, normalised to the strongest tropical band ──
    const bdPat = new Float64Array(J);
    { let mx = 0; for (let j = 0; j < J; j++) { const x0 = -1 + 2 * j / J, x1 = -1 + 2 * (j + 1) / J; bdPat[j] = -p2mean(x0, x1); mx = Math.max(mx, bdPat[j]); } for (let j = 0; j < J; j++) bdPat[j] /= mx; }
    const bdShape = new Float64Array(N + 1);
    for (let f = 0; f <= N; f++) { const z = f * dz / 1000; bdShape[f] = f === 0 || f === N ? 0 : ramp(z, ...BREWER_DOBSON.rampKm) * (1 - ramp(z, ...BREWER_DOBSON.topKm)); }

    // circulation: F[j][f] air mass flux up through face f of band j (kg m⁻² s⁻¹), M[f][k] air mass flux north across band boundary f at level k (kg s⁻¹)
    const F = Array.from({ length: J }, () => new Float64Array(N + 1));
    const M = Array.from({ length: J + 1 }, () => new Float64Array(N));
    let circ = false;
    const Hf = new Float64Array(N + 1), meanH = new Float64Array(N);
    const sunState = new Array(J);

    const setSun = (t) => {
        const decl = declination(t + seasonPhase * YEAR, obliquityDeg);
        for (let j = 0; j < J; j++) sunState[j] = sun === 'mean' ? { Q: S0 / 4, mu: 0.5 } : dailySun(bd.centres[j], decl);
    };
    const physics = () => {
        // (a) sunlight absorbed per band → heating
        for (let j = 0; j < J; j++) {
            const c = cols[j];
            c.Hs.fill(0);
            if (!heating && !(loft > 0)) continue;
            kit.absorb(c, sunState[j].Q, sunState[j].mu ?? 1);
        }
        meanH.fill(0);
        for (let j = 0; j < J; j++) for (let k = 0; k < N; k++) meanH[k] += cols[j].Hs[k] / J;
        if (heating || loft > 0) for (let j = 0; j < J; j++) {
            const H = cols[j].Hs;
            kit.warm(cols[j], (k) => heating ? H[k] - loft * (H[k] - meanH[k]) : 0);
        }
        // (b) circulation: vertical mass flux, then the poleward flux from continuity
        circ = false;
        for (let j = 0; j < J; j++) {
            const Fj = F[j]; Fj.fill(0);
            const H = cols[j].Hs;
            for (let f = 1; f < N; f++) {
                let fl = 0;
                if (brewerDobson && wTropicsMmS) fl += rhoF[f] * wTropicsMmS * 1e-3 * bdShape[f] * bdPat[j];
                if (loft > 0) {
                    const hj = 0.5 * (H[f - 1] + H[f]), hm = 0.5 * (meanH[f - 1] + meanH[f]);
                    fl += rhoF[f] * loft * (hj - hm) / stability(f * dz / 1000);
                }
                Fj[f] = fl; if (fl !== 0) circ = true;
            }
        }
        for (let k = 0; k < N; k++) {
            M[0][k] = 0;
            for (let j = 0; j < J; j++) M[j + 1][k] = continuity ? M[j][k] - A * (F[j][k + 1] - F[j][k]) : 0;
            M[J][k] = 0;                                               // ≡ 0 already, to rounding, when continuity holds
        }
    };

    // (c) circulation transport of one bin: explicit upwind of the mixing ratio q = c/(ρ dz), sub-stepped
    const air = new Float64Array(N);                               // air mass per m² of each cell
    for (let k = 0; k < N; k++) air[k] = rho[k] * dz;
    let cour = 0;
    const courant = () => {
        let mx = 0;
        for (let j = 0; j < J; j++) for (let k = 0; k < N; k++) {
            const out = Math.max(F[j][k + 1], 0) + Math.max(-F[j][k], 0) + (Math.max(M[j + 1][k], 0) + Math.max(-M[j][k], 0)) / A;
            mx = Math.max(mx, out * dt / air[k]);
        }
        return mx;
    };
    const dc = Array.from({ length: J }, () => new Float64Array(N));
    const advect = (i, nSub) => {
        const h = dt / nSub;
        for (let s = 0; s < nSub; s++) {
            for (let j = 0; j < J; j++) dc[j].fill(0);
            for (let j = 0; j < J; j++) {
                const c = cols[j].B[i].c, Fj = F[j];
                for (let f = 1; f < N; f++) {
                    const fl = Fj[f]; if (fl === 0) continue;
                    const tr = fl > 0 ? fl * c[f - 1] / air[f - 1] : fl * c[f] / air[f];   // tracer kg m⁻² s⁻¹ upward
                    dc[j][f - 1] -= h * tr; dc[j][f] += h * tr;
                }
            }
            for (let f = 1; f < J; f++) {
                const Mf = M[f], cs = cols[f - 1].B[i].c, cn = cols[f].B[i].c;
                for (let k = 0; k < N; k++) {
                    const fl = Mf[k]; if (fl === 0) continue;
                    const tr = (fl > 0 ? fl * cs[k] : fl * cn[k]) / air[k];             // tracer kg s⁻¹ northward
                    dc[f - 1][k] -= h * tr / A; dc[f][k] += h * tr / A;
                }
            }
            for (let j = 0; j < J; j++) { const c = cols[j].B[i].c; for (let k = 0; k < N; k++) c[k] += dc[j][k]; }
        }
    };
    // (d) latitude mixing of one bin at every level, implicit (Thomas along j)
    const ta = new Float64Array(J), tb = new Float64Array(J), tc = new Float64Array(J), tr = new Float64Array(J), tcp = new Float64Array(J), tdp = new Float64Array(J);
    const G = Array.from({ length: N }, () => new Float64Array(J + 1));     // exchange coefficient across boundary f at level k (s⁻¹)
    for (let k = 0; k < N; k++) for (let f = 1; f < J; f++) {
        const tp = 0.5 * (cols[f - 1].tropopauseKm + cols[f].tropopauseKm);
        const K = Kyy ?? (zc[k] < tp ? MERIDIONAL.troposphere : MERIDIONAL.stratosphere);
        G[k][f] = meridional ? K * circF(f) / (dyF[f] * A) : 0;
    }
    const mixLat = (i) => {
        for (let k = 0; k < N; k++) {
            const g = G[k];
            for (let j = 0; j < J; j++) { ta[j] = -dt * g[j]; tc[j] = -dt * g[j + 1]; tb[j] = 1 + dt * (g[j] + g[j + 1]); tr[j] = cols[j].B[i].c[k]; }
            tcp[0] = tc[0] / tb[0]; tdp[0] = tr[0] / tb[0];
            for (let j = 1; j < J; j++) { const m = tb[j] - ta[j] * tcp[j - 1]; tcp[j] = tc[j] / m; tdp[j] = (tr[j] - ta[j] * tdp[j - 1]) / m; }
            let x = tdp[J - 1]; cols[J - 1].B[i].c[k] = x;
            for (let j = J - 2; j >= 0; j--) { x = tdp[j] - tcp[j] * x; cols[j].B[i].c[k] = x; }
        }
    };

    // ── storage ──
    const steps = Math.round(years * YEAR / dt), every = Math.max(1, Math.round(sample / dtDays)), everyF = Math.max(1, Math.round(fieldSample / dtDays));
    const out = { t: [], light: [], tau: [], aloft: [], rained: [], fallen: [], centroidKm: [], north: [], bandTau: [], bandLight: [], bandQ: [], fieldT: [], dust: [], dT: [], wMms: [], vMs: [], courant: [] };
    const store = (t) => {
        let m = 0, mz = 0, rr = 0, ff = 0, mN = 0, num = 0, den = 0, tauM = 0;
        const bt = new Float32Array(J), bl = new Float32Array(J), bq = new Float32Array(J);
        for (let j = 0; j < J; j++) {
            let tau = 0, mj = 0;
            for (let i = 0; i < NB; i++) { const b = cols[j].B[i]; rr += b.rained; ff += b.fallen; for (let k = 0; k < N; k++) { tau += BB[i].kappa * b.c[k]; mj += b.c[k]; mz += b.c[k] * zc[k]; } }
            m += mj; if (bd.centres[j] > 0) mN += mj;
            const s = sunState[j], L = s.mu ? Math.exp(-tau / s.mu) : NaN;
            bt[j] = tau; bl[j] = L; bq[j] = s.Q; tauM += tau / J;
            if (s.Q > 0) { num += s.Q * L; den += s.Q; }
        }
        out.t.push(t); out.light.push(den > 0 ? num / den : 0); out.tau.push(tauM);
        out.aloft.push(m / J / m0); out.rained.push(rr / J / m0); out.fallen.push(ff / J / m0);
        out.centroidKm.push(m > 0 ? mz / m : 0); out.north.push(m > 0 ? mN / m : 0.5);
        out.bandTau.push(bt); out.bandLight.push(bl); out.bandQ.push(bq); out.courant.push(cour);
    };
    const storeField = (t) => {
        const du = new Float32Array(J * N), te = new Float32Array(J * N), ww = new Float32Array(J * (N + 1)), vv = new Float32Array((J + 1) * N);
        for (let j = 0; j < J; j++) for (let k = 0; k < N; k++) {
            let s = 0; for (let i = 0; i < NB; i++) s += cols[j].B[i].c[k];
            du[j * N + k] = s; te[j * N + k] = cols[j].dT[k];
        }
        for (let j = 0; j < J; j++) for (let f = 0; f <= N; f++) ww[j * (N + 1) + f] = F[j][f] / rhoF[f] * 1000;
        for (let f = 1; f < J; f++) for (let k = 0; k < N; k++) vv[f * N + k] = M[f][k] / (circF(f) * rho[k] * dz);
        out.fieldT.push(t); out.dust.push(du); out.dT.push(te); out.wMms.push(ww); out.vMs.push(vv);
    };

    setSun(0); store(0); storeField(0);
    for (let s = 1; s <= steps; s++) {
        const t0 = (s - 1) * dt;
        setSun(t0 + dt / 2);
        physics();
        cour = circ ? courant() : 0;
        const nSub = circ ? Math.max(1, Math.ceil(cour / 0.5)) : 0;
        for (let i = 0; i < NB; i++) {
            if (cols.every((c) => c.B[i].done)) continue;
            if (nSub) advect(i, nSub);
            if (meridional) mixLat(i);
            for (let j = 0; j < J; j++) kit.transportBin(cols[j], i, null);
        }
        if (s % every === 0) { setSun(s * dt); store(s * dt); }
        if (fields && s % everyF === 0) storeField(s * dt);
    }

    // ── summaries ──
    const lastDark = (series) => {                                 // the last sunlit sample darker than the threshold
        let last = null;
        for (let i = 1; i < out.t.length; i++) { const L = series(i); if (Number.isFinite(L) && L < DARK_THRESHOLD) last = out.t[i]; }
        return last;
    };
    const darkEndS = lastDark((i) => out.light[i]);
    const bandDarkEndS = [];
    for (let j = 0; j < J; j++) bandDarkEndS.push(lastDark((i) => out.bandLight[i][j]));
    const firstAfter = (arr, test) => { for (let i = 1; i < arr.length; i++) if (test(arr[i])) return out.t[i]; return null; };
    const clearS = firstAfter(out.tau, (x) => x <= 0.1);
    const halfMassS = firstAfter(out.aloft, (m) => m <= 0.5);
    const evenS = firstAfter(out.north, (x) => Math.abs(x - 0.5) < 0.05);
    let massErr = 0;
    { let a = 0, rr = 0, ff = 0; for (const c of cols) for (const b of c.B) { a += b.c.reduce((x, y) => x + y, 0); rr += b.rained; ff += b.fallen; } massErr = Math.abs((a + rr + ff) / J - m0) / m0; }
    return zonalAccessors({
        ...out, J, N, zc: Array.from(zc), latDeg: bd.centres.map((x) => x / DEG), edgesDeg: bd.edges.map((x) => x / DEG),
        tropopauseKm: cols.map((c) => c.tropopauseKm), bandMuYear, startWeights: Array.from(wts), m0, massErr,
        darkEndS, bandDarkEndS, clearS, halfMassS, evenS,
        options: { J, years, dtDays, sun, tropopause, meridional, metric, brewerDobson, wTropicsMmS, loft, continuity, heating, start: typeof start === 'string' ? start : 'custom', seasonPhase, dzKm: kit.dz / 1000, bins: NB },
    });
}
/**
 * Attach the read-out functions to a run's plain data (a Worker posts the
 * data; the page calls this to read it): tauAt / lightAt / centroidAt
 * (global), bandTauAt(t) → per band, veilAlphaAt(t) → per band (the stage's
 * veil law, atmosphere.js VEIL_SHOW, at each band's year-mean slant), indexAt /
 * fieldIndexAt.
 */
export function zonalAccessors(d) {
    const tauAt = (t) => interpS(d.t, d.tau, t), lightAt = (t) => interpS(d.t, d.light, t), centroidAt = (t) => interpS(d.t, d.centroidKm, t);
    const bandTauAt = (t) => {
        const i = indexOf(d.t, t), i2 = Math.min(d.t.length - 1, i + 1);
        const f = d.t[i2] > d.t[i] ? Math.max(0, Math.min(1, (t - d.t[i]) / (d.t[i2] - d.t[i]))) : 0;
        return Array.from(d.bandTau[i], (x, j) => x + f * (d.bandTau[i2][j] - x));
    };
    // the stage's veil law (VEIL_SHOW: drawn for a slant of 0.5) with each band's own year-mean slant, so a low-sun band reads darker
    const veilAlphaAt = (t) => bandTauAt(t).map((tau, j) => t > 0 ? VEIL_SHOW.maxAlpha * (1 - Math.exp(-tau / (VEIL_SHOW.tauShow * (d.bandMuYear?.[j] ?? 0.5) / 0.5))) : 0);
    return { ...d, tauAt, lightAt, centroidAt, bandTauAt, veilAlphaAt, indexAt: (t) => indexOf(d.t, t), fieldIndexAt: (t) => indexOf(d.fieldT, t) };
}
/** The plain data of a run (no functions) — what a Worker can post. */
export function zonalData(r) { const o = {}; for (const [k, v] of Object.entries(r)) if (typeof v !== 'function') o[k] = v; return o; }
function interpS(xs, ys, x) {
    if (!(x > xs[0])) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    const i = indexOf(xs, x), f = (x - xs[i]) / (xs[i + 1] - xs[i]);
    return ys[i] + f * (ys[i + 1] - ys[i]);
}
/** The crater's latitude at 66 Ma (the stage draws the veil's bands about the matching pole). */
export const IMPACT_LAT_DEG = TRAJECTORY_SITE.latDeg;
export { R as EARTH_RADIUS_M, DAY, YEAR, CP, DUST, A_EARTH };

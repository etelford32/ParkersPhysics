/**
 * THE DUST AND THE AIR OVER TIME (2026-12-15, plan §N). PURE — no DOM, no
 * three.js, no ambient time.
 *
 * atmosphere.js `dustModel` lets each grain fall on its own through still
 * air. Here the same grains live in a COLUMN of air (the global mean, 0–100
 * km in 1 km cells) and the air acts on them, and they on it:
 *
 *   1. SETTLING — atmosphere.js `settlingSpeed` (Stokes + Cunningham slip),
 *      imported, never copied.
 *   2. MIXING — eddy diffusion acts on the MIXING RATIO q = c/ρ, never on the
 *      concentration: the flux is −Kρ ∂q/∂z = −K(∂c/∂z + c/H). Mixing a
 *      tracer evens out its share of the air, so with nothing else acting the
 *      column relaxes to c ∝ ρ (gated, closed form); diffusing c instead —
 *      which would drive dust UP into thin air — is the gate's negative
 *      control. K(z) is a recalled profile (`MIXING`, verified false).
 *   3. RAIN — below the tropopause the grains are washed out on a few days'
 *      e-folding (`RAIN`, verified false). The model's own darkness cools the
 *      ground, which may weaken the rain; that is NOT modelled.
 *   4. SUNLIGHT HEATS THE DUST, THE DUST HEATS THE AIR — the beam (global
 *      mean S₀/4 at the mean slant μ = 0.5, the soot box's) is extinguished
 *      cell by cell from the top; a share (1 − ω) of what each cell removes
 *      is absorbed there (the scattered share is not followed — disclosed).
 *      Each cell's temperature rise obeys dΔT/dt = H − ΔT/τ_cool, where the
 *      cooling is the background (CO₂) Newtonian time AND the dust's own
 *      infrared emission, linearised: 1/τ_cool = 1/τ_rad + 2·4εσT³/(ρΔz c_p),
 *      ε = 1 − e^(−r·Δτ) for the cell. Solved implicitly, so a cell holding
 *      τ ≈ 50 (the first year) cannot run away — it radiates the sunlight
 *      straight back, which is why the young, thick layer barely warms.
 *   5. LOFTING — a heated parcel rises across the isentropes at
 *      w = Q/S (S = g/c_p + dT₀/dz, the static stability of the standard
 *      atmosphere). In a GLOBAL-MEAN column mass continuity forbids any net
 *      ascent: the heat warms the air instead. Real self-lofting happens
 *      where heated air rises while clear air sinks elsewhere, which a column
 *      cannot hold. So the share of the absorbed heat that goes into ascent
 *      is a PARAMETER, `loft` ∈ [0, 1]: 0 is the column's own answer (all
 *      warming), 1 is the local-plume limit (all ascent, no warming). The
 *      page shows what each does and asks what share it would take to match
 *      the published lifetime — never fits it.
 *
 * Numerics: finite volumes, per bin per step one implicit (backward Euler)
 * tridiagonal solve of upwind advection + diffusion + rain sink — mass is
 * conserved to rounding (gated: aloft + rained + fallen = injected). Heating,
 * temperature and lofting are updated from the dust at the start of each
 * step (operator splitting). The top is closed; the ground takes whatever
 * reaches it.
 */
import { AIR, DUST, airDensity, settlingSpeed, extinctionPerKg } from './atmosphere.js';
import { G0, A_EARTH, MEAN_COS_ZENITH, DARK_THRESHOLD } from './impact-model.js';

const DAY = 86400, YEAR = 365.25 * DAY;
export const SIGMA = 5.670374419e-8;
export const CP = 1004;                     // J kg⁻¹ K⁻¹, dry air
export const S0 = 1361;                     // W m⁻², total solar irradiance today (the young Sun is not modelled)

export const GRID = Object.freeze({ topKm: 100, dzKm: 1 });
/** Eddy diffusivity (m² s⁻¹): RECALLED profile — ~10 in the troposphere, ~0.2 at 20 km, rising e-fold per 12 km into the mesosphere. */
export const MIXING = Object.freeze({ troposphere: 10, k20: 0.2, scaleKm: 12, max: 200, verified: false });
export const RAIN = Object.freeze({ tropopauseKm: DUST.removedBelowKm, days: 5, verified: false });
/** Optics + infrared: single-scattering albedo of silicate dust in sunlight, IR-to-visible extinction ratio — RECALLED. */
export const OPTICS = Object.freeze({ omega: 0.92, irRatio: 0.5, verified: false });
/** Background (CO₂) radiative relaxation time: ~30 days at 20 km, shorter above — RECALLED. */
export const RELAX = Object.freeze({ days20: 30, scaleKm: 17, minDays: 2, maxDays: 60, verified: false });

/**
 * What the column's recalled numbers rest on, ONE ROW PER NUMBER (2026-12-20).
 * Checked against search results that quote the sources — the papers' own
 * pages were not read. 'search' = a search result quoting a source supports
 * the number (or the range it sits in); false = nothing found, still from
 * memory. A table's own `verified` stays false while any of its rows is.
 * `table`/`key` name the constant the row is about (the gate reads it back).
 */
export const COLUMN_RECORD = Object.freeze([
    { id: 'kzz-strat', table: 'MIXING', key: 'k20', label: 'Vertical mixing at 20 km', value: '0.2 m²/s', verified: 'search',
      evidence: 'quoted: Kzz "near 0.1 m²/s during quiet periods" and ~0.3–1.4 m²/s during a major warming (wintertime stratosphere, Lagrangian parcels); "about 0.3 m²/s", "consistent with radioactive-fallout estimates of 0.1 to 1.0 m²/s". How fast it grows with height (12 km e-fold, 200 m²/s cap) was not checked.' },
    { id: 'kzz-trop', table: 'MIXING', key: 'troposphere', label: 'Vertical mixing in the troposphere', value: '10 m²/s', verified: false,
      evidence: 'not found: no search result gave a tropospheric value for Earth. It only has to be fast against the 5-day rain-out, which any plausible value is.' },
    { id: 'rain', table: 'RAIN', key: 'days', label: 'Rain-out below the tropopause', value: '5 days (e-folding)', verified: 'search',
      evidence: 'quoted: "The lifetime of sulfate aerosols in the troposphere is on the order of days to weeks (Boucher, 2015)"; wet scavenging "the dominant atmospheric aerosol sink". 5 days is one choice inside that range, not a quoted number.' },
    { id: 'omega', table: 'OPTICS', key: 'omega', label: 'Single-scattering albedo of the dust', value: '0.92', verified: 'search',
      evidence: 'quoted (IPCC AR4 WG1 2.4.4.6): pure dust at 0.67 µm "predominantly in the range 0.90 to 0.99, with a central global estimate of 0.96"; Johnson & Osborne 2011: 0.92–0.99 at 0.55 µm. So 0.92 is inside the measured range but at its absorbing end — and those are desert dusts, not impact ejecta. MEASURED here: at 0.96 the stratosphere warms half as much (+8 °C instead of +16) and the darkness does not change.' },
    { id: 'ir', table: 'OPTICS', key: 'irRatio', label: 'Infrared opacity ÷ visible', value: '0.5', verified: false,
      evidence: 'not checked.' },
    { id: 'relax', table: 'RELAX', key: 'days20', label: 'Radiative relaxation (30 d at 20 km, e-fold 17 km)', value: '38 d at 16 km · 17 d at 30 km · 6 d at 48 km', verified: 'search',
      evidence: 'quoted: damping times "range from an annual global average of 28 days (100 hPa) to 4 days (1 hPa)"; "about 25 days in the lower tropical stratosphere"; an idealised profile "from 25 days in the lower stratosphere to 5 days in the upper"; ~14.5 days in the middle and ~6 days in the upper stratosphere (McGill 2021). The profile is within ~35 % of these; 70–80 days are quoted for the lower Arctic stratosphere in winter, which one profile for every latitude does not carry.' },
]);

export function mixingK(zKm, tropopauseKm = RAIN.tropopauseKm) {
    if (zKm < tropopauseKm) return MIXING.troposphere;
    return Math.min(MIXING.max, MIXING.k20 * Math.exp((zKm - 20) / MIXING.scaleKm));
}
export function relaxS(zKm) {
    const d = RELAX.days20 * Math.exp(-(zKm - 20) / RELAX.scaleKm);
    return Math.min(RELAX.maxDays, Math.max(RELAX.minDays, d)) * DAY;
}
/** US Standard Atmosphere 1976 temperature (K) and its lapse (K/m), to 86 km, held above. */
const STD = [[0, 288.15, -6.5], [11, 216.65, 0], [20, 216.65, 1], [32, 228.65, 2.8], [47, 270.65, 0], [51, 270.65, -2.8], [71, 214.65, -2], [86, 184.65, 0]];
export function stdTemp(zKm) {
    let s = STD[0];
    for (const r of STD) if (zKm >= r[0]) s = r;
    return { T: s[1] + s[2] * (zKm - s[0]), dTdz: s[2] / 1000 };
}
/** Static stability S = g/c_p + dT₀/dz (K/m). */
export function stability(zKm) { return G0 / CP + stdTemp(zKm).dTdz; }

/**
 * The column's machinery, shared by `runColumn` and the latitude model
 * (dust-zonal.js), which runs one of these columns per latitude band. One
 * copy: a band of the zonal model with the global-mean Sun, the column's
 * tropopause and no exchange between bands IS this column (gated).
 *
 * columnKit(options) → { N, dz, zc, rho, rhoF, bins, m0PerArea, newColumn, absorb, warm, transportBin }
 *   newColumn({ tropopauseKm, scale })   a column's state (bins' mass per cell, ΔT, heating)
 *   absorb(col, F0, mu)                  sunlight absorbed per cell → col.Hs (K/s); col.dtau per cell
 *   warm(col, warmK)                     dΔT/dt = warm − ΔT/τ_cool, implicit; warmK(k) the heating that warms (K/s)
 *   transportBin(col, i, w)              settling (+ face velocity w, or null) by remap, then mixing + rain implicit
 */
export function columnKit({
    mixing = true, rain = true, dtDays = 1, bins = 12, diffuse = 'mixing-ratio',
    K = null, v = null, bottom = 'open', initial = 'layer',
    massKg = DUST.massKg, layerKm = DUST.layerKm,
    omega = OPTICS.omega, irRatio = OPTICS.irRatio, dzKm = GRID.dzKm, advect = 'remap',
} = {}) {
    const N = Math.round(GRID.topKm / dzKm), dz = dzKm * 1000;
    const zc = new Float64Array(N), rho = new Float64Array(N), rhoF = new Float64Array(N + 1);
    for (let k = 0; k < N; k++) { zc[k] = (k + 0.5) * dzKm; rho[k] = airDensity(zc[k] * 1000); }
    for (let k = 0; k <= N; k++) rhoF[k] = airDensity(k * dzKm * 1000);
    const [d0, d1] = DUST.diameterUm;
    const BB = [];
    for (let i = 0; i < bins; i++) {
        const d = d0 * (d1 / d0) ** ((i + 0.5) / bins), r = d / 2 * 1e-6;
        const vf = new Float64Array(N + 1);                       // settling speed at each face (m/s, positive down)
        for (let k = 0; k <= N; k++) vf[k] = v ?? settlingSpeed(r, k * dz);
        BB.push({ diameterUm: d, radiusM: r, kappa: extinctionPerKg(r), vf, Z: null });
    }
    const dt = dtDays * DAY;
    const newColumn = ({ tropopauseKm = RAIN.tropopauseKm, scale = 1 } = {}) => {
        const Kf = new Float64Array(N + 1), lam = new Float64Array(N);
        for (let k = 0; k <= N; k++) Kf[k] = K ?? mixingK(k * dzKm, tropopauseKm);
        for (let k = 0; k < N; k++) lam[k] = rain && zc[k] < tropopauseKm ? 1 / (RAIN.days * DAY) : 0;
        const B = BB.map(() => {
            const c = new Float64Array(N);                        // column mass per cell, kg m⁻² of this column's area
            if (initial === 'layer') {
                for (let k = 0; k < N; k++) {
                    const lo = Math.max(k * dzKm, layerKm[0]), hi = Math.min((k + 1) * dzKm, layerKm[1]);
                    if (hi > lo) c[k] = massKg / bins / A_EARTH * (hi - lo) / (layerKm[1] - layerKm[0]) * scale;
                }
            } else for (let k = 0; k < N; k++) c[k] = initial[k] / bins * scale;
            return { c, rained: 0, fallen: 0, done: false };
        });
        return { B, Kf, lam, tropopauseKm, dT: new Float64Array(N), Hs: new Float64Array(N), dtau: new Float64Array(N) };
    };
    const absorb = (col, F0, mu) => {
        // per-cell extinction optical depth, then beam attenuation from the top
        let tauAbove = 0;
        for (let k = N - 1; k >= 0; k--) {
            let dtau = 0; for (let i = 0; i < BB.length; i++) dtau += BB[i].kappa * col.B[i].c[k];
            col.dtau[k] = dtau;
            if (!(F0 > 0)) { col.Hs[k] = 0; tauAbove += dtau; continue; }
            const e0 = Math.exp(-tauAbove / mu), e1 = Math.exp(-(tauAbove + dtau) / mu);
            const q = F0 * (1 - omega) * (e0 - e1);                 // W m⁻² absorbed in the cell
            col.Hs[k] = q / (rho[k] * dz * CP);                     // K s⁻¹
            tauAbove += dtau;
        }
    };
    const warm = (col, warmK) => {
        for (let k = N - 1; k >= 0; k--) {
            // cooling: background CO₂ + the dust's own infrared, linearised about the standard temperature
            const eps = 1 - Math.exp(-irRatio * col.dtau[k]), T0 = stdTemp(zc[k]).T;
            const inv = 1 / relaxS(zc[k]) + 8 * eps * SIGMA * T0 ** 3 / (rho[k] * dz * CP);
            col.dT[k] = (col.dT[k] + dt * warmK(k)) / (1 + dt * inv);   // implicit: cannot run away
        }
    };

    const Z = new Float64Array(N + 1), uf = new Float64Array(N + 1), nc = new Float64Array(N), sl = new Float64Array(N);
    const uAt = (z) => {                                            // piecewise-linear face velocity, held outside the column
        if (z <= 0) return uf[0];
        if (z >= N * dz) return uf[N];
        const x = z / dz, f = Math.floor(x), g = x - f;
        return uf[f] + g * (uf[f + 1] - uf[f]);
    };
    // Move every cell face along dz/dt = u(z) for dt (RK4, sub-stepped so no step crosses half a cell),
    // then lay each cell's mass — with its limited linear slope — back on the fixed grid.
    // Faces cannot cross (one velocity field), so the map is monotone, conservative and positive at any Courant number.
    const remap = (bb, c, w) => {
        if (bb.Z && !w) { Z.set(bb.Z); return lay(c); }           // settling alone: the face map is the same every step
        for (let f = 0; f < N; f++) uf[f] = (w ? w[f] : 0) - bb.vf[f];
        uf[N] = 0;                                                  // closed top
        if (bottom === 'closed') uf[0] = 0;
        for (let f = 0; f <= N; f++) {
            let z = f * dz, left = dt;
            while (left > 0) {
                const sp = Math.abs(uAt(z));
                if (sp === 0) break;
                const h = Math.min(left, 0.5 * dz / sp);
                const k1 = uAt(z), k2 = uAt(z + h / 2 * k1), k3 = uAt(z + h / 2 * k2), k4 = uAt(z + h * k3);
                z += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4); left -= h;
            }
            z = Math.min(z, N * dz);                                // the top is closed: nothing passes it
            Z[f] = f > 0 ? Math.max(z, Z[f - 1]) : z;
        }
        if (!w) bb.Z = Float64Array.from(Z);
        return lay(c);
    };
    const lay = (c) => {
        // monotonised-central slopes (relative, per cell): edge values stay between neighbours ⇒ never negative
        for (let k = 0; k < N; k++) {
            const l = k > 0 ? c[k - 1] : c[k], r = k < N - 1 ? c[k + 1] : c[k];
            const d1 = c[k] - l, d2 = r - c[k];
            let d = 0;
            if (d1 * d2 > 0) d = Math.sign(d1) * Math.min(Math.abs(d1 + d2) / 2, 2 * Math.abs(d1), 2 * Math.abs(d2));
            sl[k] = c[k] > 0 ? Math.max(-2, Math.min(2, d / c[k])) : 0;
        }
        nc.fill(0);
        let fell = 0;
        const part = (m, s, x1, x2) => m * ((x2 - x1) + s / 2 * ((x2 - 0.5) ** 2 - (x1 - 0.5) ** 2));
        for (let k = 0; k < N; k++) {
            const m = c[k];
            if (!(m > 0)) continue;
            const z0 = Z[k], z1 = Z[k + 1], wdt = z1 - z0;
            if (!(wdt > 0)) { if (z0 < 0) fell += m; else nc[Math.min(N - 1, Math.floor(z0 / dz))] += m; continue; }
            if (z0 < 0) { const x2 = Math.min(1, -z0 / wdt); fell += part(m, sl[k], 0, x2); }
            let j = Math.max(0, Math.floor(z0 / dz));
            for (; j < N && j * dz < z1; j++) {
                const lo = Math.max(z0, j * dz, 0), hi = Math.min(z1, (j + 1) * dz);
                if (hi > lo) nc[j] += part(m, sl[k], (lo - z0) / wdt, (hi - z0) / wdt);
            }
        }
        for (let k = 0; k < N; k++) c[k] = nc[k];
        return fell;
    };
    const sum = (c) => { let x = 0; for (let k = 0; k < c.length; k++) x += c[k]; return x; };
    const a = new Float64Array(N), bd = new Float64Array(N), cu = new Float64Array(N), rhs = new Float64Array(N), cp = new Float64Array(N), dp = new Float64Array(N);
    let m0PerArea = 0;
    { const probe = newColumn(); for (const b of probe.B) m0PerArea += sum(b.c); }
    const transportBin = (col, i, w) => {
        const bb = BB[i], b = col.B[i], lam = col.lam, Kf = col.Kf;
        if (b.done) return;
        const before = sum(b.c);
        if (before <= 1e-12 * m0PerArea / BB.length) { b.done = true; return; }      // the bin has left the sky
        let fellNow = 0;
        // ── advection: settling (and lofting) by remap, or the upwind control ──
        if (advect === 'remap') fellNow = remap(bb, b.c, w);
        // ── diffusion (on the mixing ratio) + rain, implicit; upwind advection rides here as the control ──
        for (let k = 0; k < N; k++) { a[k] = 0; bd[k] = 1 + dt * lam[k]; cu[k] = 0; rhs[k] = b.c[k]; }
        for (let f = 0; f < N; f++) {
            if (f === 0) {                                             // ground
                if (advect === 'upwind' && bottom !== 'closed') { const u = (w ? w[0] : 0) - bb.vf[0]; if (u < 0) bd[0] += dt * -u / dz; }
                continue;
            }
            const lo = f - 1, hi = f;
            if (advect === 'upwind') {
                const u = (w ? w[f] : 0) - bb.vf[f];
                if (u > 0) { bd[lo] += dt * u / dz; a[hi] -= dt * u / dz; }
                else { bd[hi] += dt * -u / dz; cu[lo] -= dt * -u / dz; }
            }
            const kd = mixing ? Kf[f] : 0;
            if (kd > 0) {
                const D = kd / (dz * dz);
                if (diffuse === 'concentration') {
                    bd[lo] += dt * D; cu[lo] -= dt * D; bd[hi] += dt * D; a[hi] -= dt * D;
                } else {
                    // F_up = −K ρ_f (q_hi − q_lo)/dz, q = c/ρ — conservative in c
                    const gl = D * rhoF[f] / rho[lo], gh = D * rhoF[f] / rho[hi];
                    bd[lo] += dt * gl; cu[lo] -= dt * gh;
                    bd[hi] += dt * gh; a[hi] -= dt * gl;
                }
            }
        }
        // Thomas: a[k] multiplies c[k−1], cu[k] multiplies c[k+1]
        const mid = sum(b.c);
        cp[0] = cu[0] / bd[0]; dp[0] = rhs[0] / bd[0];
        for (let k = 1; k < N; k++) { const m = bd[k] - a[k] * cp[k - 1]; cp[k] = cu[k] / m; dp[k] = (rhs[k] - a[k] * dp[k - 1]) / m; }
        b.c[N - 1] = dp[N - 1];
        for (let k = N - 2; k >= 0; k--) b.c[k] = dp[k] - cp[k] * b.c[k + 1];
        let rainNow = 0; for (let k = 0; k < N; k++) rainNow += dt * lam[k] * b.c[k];
        const after = sum(b.c);
        b.rained += rainNow; b.fallen += fellNow + (mid - after - rainNow);   // through the ground (remap) + the implicit step's outflow (upwind)
    };
    return { N, dz, dt, zc, rho, rhoF, bins: BB, m0PerArea, newColumn, absorb, warm, transportBin };
}

/**
 * Run the column. Options:
 *   mixing / rain / heating (booleans), loft ∈ [0,1], years, dtDays, bins,
 *   diffuse: 'mixing-ratio' | 'concentration' (the negative control),
 *   K, v (constants overriding the profiles — for the closed-form gates),
 *   bottom: 'open' | 'closed', initial: 'layer' | Float64Array per cell (kg/m²) shared by bins,
 *   omega, irRatio, sample (days between stored snapshots).
 */
export function runColumn(opts = {}) {
    const { heating = true, loft = 0, years = 20, dtDays = 1, sample = 5 } = opts;
    const kit = columnKit(opts), { N, dz, dt, zc, rho } = kit;
    const col = kit.newColumn();
    const B = col.B, BB = kit.bins, dT = col.dT, Hs = col.Hs;
    const m0 = B.reduce((s, b) => s + b.c.reduce((a, x) => a + x, 0), 0);
    const w = new Float64Array(N + 1);
    const F0 = S0 / 4, mu = MEAN_COS_ZENITH;

    const steps = Math.round(years * YEAR / dt), every = Math.max(1, Math.round(sample / dtDays));
    const out = { t: [], tau: [], light: [], aloft: [], rained: [], fallen: [], centroidKm: [], topKm: [], peakDT: [], peakDTKm: [], absorbed: [], dust: [], dT: [], wMax: [] };

    const store = (t) => {
        let tau = 0, m = 0, mz = 0, rr = 0, ff = 0, top = 0;
        const cs = new Float32Array(N);
        for (let i = 0; i < B.length; i++) { const b = B[i]; rr += b.rained; ff += b.fallen; for (let k = 0; k < N; k++) { tau += BB[i].kappa * b.c[k]; m += b.c[k]; mz += b.c[k] * zc[k]; cs[k] += b.c[k]; } }
        // top of the layer: where 99 % of the dust lies below
        let acc = 0; for (let k = 0; k < N; k++) { acc += cs[k]; if (acc >= 0.99 * m) { top = zc[k]; break; } }
        let pk = 0, pkz = 0, absd = 0; for (let k = 0; k < N; k++) { if (dT[k] > pk) { pk = dT[k]; pkz = zc[k]; } absd += Hs[k] * rho[k] * dz * CP; }
        let wm = 0; for (let k = 0; k <= N; k++) wm = Math.max(wm, w[k]);
        out.t.push(t); out.tau.push(tau); out.light.push(Math.exp(-tau / mu)); out.aloft.push(m / m0); out.rained.push(rr / m0); out.fallen.push(ff / m0);
        out.centroidKm.push(m > 0 ? mz / m : 0); out.topKm.push(top); out.peakDT.push(pk); out.peakDTKm.push(pkz); out.absorbed.push(absd); out.wMax.push(wm);
        out.dust.push(cs); out.dT.push(Float32Array.from(dT));
    };

    const heat = () => {
        Hs.fill(0);
        if (!heating && !(loft > 0)) return;
        kit.absorb(col, F0, mu);
        kit.warm(col, (k) => heating ? (1 - loft) * Hs[k] : 0);
        // lofting at faces: share `loft` of the heating goes into ascent, w = Q/S (mean of the two cells)
        w.fill(0);
        if (loft > 0) for (let k = 1; k < N; k++) w[k] = loft * 0.5 * (Hs[k - 1] / stability(zc[k - 1]) + Hs[k] / stability(zc[k]));
    };

    store(0);
    for (let s = 1; s <= steps; s++) {
        heat();
        for (let i = 0; i < B.length; i++) kit.transportBin(col, i, loft > 0 ? w : null);
        if (s % every === 0) store(s * dt);
    }
    const lightAt = (t) => interp(out.t, out.light, t), tauAt = (t) => interp(out.t, out.tau, t), centroidAt = (t) => interp(out.t, out.centroidKm, t);
    /** The stored snapshot at or just before t (index into dust / dT). */
    const indexAt = (t) => indexOf(out.t, t);
    const firstAfter = (arr, test) => { for (let i = 1; i < arr.length; i++) if (test(arr[i])) return out.t[i]; return null; };
    const darkEndS = firstAfter(out.light, (L) => L >= DARK_THRESHOLD);
    const halfMassS = firstAfter(out.aloft, (m) => m <= 0.5);
    const clearS = firstAfter(out.tau, (x) => x <= 0.1);
    return { ...out, N, zc: Array.from(zc), bins: BB.map((b) => ({ diameterUm: b.diameterUm, kappa: b.kappa })), m0, darkEndS, halfMassS, clearS, lightAt, tauAt, centroidAt, indexAt,
        options: { mixing: opts.mixing ?? true, rain: opts.rain ?? true, heating, loft, years, dtDays, bins: B.length, diffuse: opts.diffuse ?? 'mixing-ratio',
            omega: opts.omega ?? OPTICS.omega, irRatio: opts.irRatio ?? OPTICS.irRatio, advect: opts.advect ?? 'remap', dzKm: opts.dzKm ?? GRID.dzKm } };
}
export function indexOf(ts, t) { if (!(t > 0)) return 0; let lo = 0, hi = ts.length - 1; if (t >= ts[hi]) return hi; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; } return lo; }
export function interp(xs, ys, x) {
    if (!(x > xs[0])) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    const f = (x - xs[lo]) / (xs[hi] - xs[lo]);
    return ys[lo] + f * (ys[hi] - ys[lo]);
}
export { YEAR, DAY };

/** The stage draws the dust this many times higher than it is (display; disclosed on the stage). */
export const VEIL_HEIGHT_X = 20;

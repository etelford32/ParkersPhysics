/**
 * js/dst-outlook.js — the 1–7 day Dst outlook (PURE: no DOM, no fetch, no clock).
 *
 * WHAT IT IS. A statistical forecast of hourly Dst from what has ALREADY
 * been measured — Dst's own history and the L1 solar wind that has already
 * passed the spacecraft — fitted and scored on our archive
 * (`data/bz/l1-dst-archive.json.gz`, real production `sw_geomag_dataset`).
 * It never assumes a future wind: the archive hindcast showed that holding
 * the last wind and running O'Brien–McPherron is BEHIND persistence from 6 h
 * (data/bz/hindcast-dst.json, driver 'frozen'), and the same frozen run used
 * as a regressor here added nothing over the wind terms below (measured
 * 2026-12-21, not shipped).
 *
 * THREE MODELS, ONE PER LEAD (chosen by the bake, never here):
 *   'relax' — D(a+L) = c0 + c1·D(a) + c2·mean24(a)   (decay toward the mean)
 *   'recur' — relax + c3·R(a+L−P), R a ±12 h mean    (27-day recurrence)
 *   'wind'  — RIDGE regression on relax + R + the measured wind before the
 *             anchor (VBs in each of the last 3 hours, over 4–6 h and 7–24 h;
 *             √Pdyn over 1 h, 2–4 h and 24 h; speed over 6 h and 48 h) + the
 *             wind one rotation before the target (VBs and speed). Ridge
 *             strength is chosen by an INNER purged cross-validation on the
 *             training folds only, so its score stays out of sample. The
 *             coefficients are stored back on the RAW scale (a dot product).
 * 'recur' replaces 'relax', and 'wind' replaces the result, ONLY where the
 * gain was resolved out of sample (bootstrap interval clear of zero). Live,
 * a lead whose features are missing (short history, a wind gap) falls back
 * to the next model down and says so; each model carries its own band.
 *
 * THE WIND STOPS AT THE START OF THE ANCHOR HOUR. Whether a quicklook Dst
 * stamped hh is the mean over hh:00–hh:59 or the hour ending at hh is not
 * settled here, so only wind from hours BEFORE the anchor hour is used —
 * causal under either convention. (Including the anchor hour's own wind did
 * not help at 1 h; measured.) Nonlinear terms (D², D·VBs, D·V) were measured
 * and added nothing.
 *
 * TWO REFERENCES, BOTH REPORTED. Persistence (Dst stays put) is easy to beat
 * past a day; climatology (Dst = the archive mean) is the hard reference at
 * long leads. A lead whose forecast is BEHIND either reference is WITHHELD.
 *
 * THE BAND is the out-of-sample residual distribution at that lead (10th /
 * 90th percentile), so its coverage is what it was measured to be — the bake
 * reports that coverage. P(Dst ≤ −50) comes from the same residuals.
 *
 * NOT A STORM FORECAST. It cannot see a CME or stream that has not arrived;
 * storm onsets are its largest misses (reported as the 'disturbed' score).
 * The CME-driven flux-rope track (js/ring-current-outlook.js) is drawn
 * beside it, unscored here, and the two are never blended.
 */

import { couplingVBs, dynamicPressure } from './ring-current-model.js';

export const HOUR = 3600e3;

export const OUTLOOK_DEFAULTS = Object.freeze({
    leadsH: [1, 2, 3, 4, 6, 9, 12, 18, 24, 36, 48, 60, 72, 96, 120, 144, 168],
    periodH: 655,            // 27.27 d synodic rotation, rounded to the hour
    recurHalfH: 12,          // R = mean of D over ±12 h about a+L−P (±6 h measured 2–3 % worse at 2–7 d)
    controlPeriodsH: [504, 600, 720, 816], // 21, 25, 30, 34 d — the negative control
    folds: 4,                // interleaved 7-day blocks
    blockDays: 7,
    bootstrapN: 1000,
    seed: 20261221,
    disturbedNt: -30,        // a target at or below this is a 'disturbed' hour
    stormNt: -50,
    minM24: 18,              // of 24 hours must be present for mean24
    minR: 13,                // of 25 hours must be present for R
    lambdas: [0, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3, 10], // ridge strength grid (standardized features)
    innerFolds: 3,           // the ridge strength is chosen inside the training folds
    minWindMin: 30,          // of 60 minutes must be present for an hourly wind value
});

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** Mulberry32, same generator as js/bz/hindcast.js. */
export function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Hourly Dst series from [tMs, value] pairs (any order, duplicates: last wins).
 * Times are floored to the hour. Gaps are NaN, never 0.
 * @returns {{ t0:number, d:Float64Array }}
 */
export function hourlySeries(pairs) {
    const ok = pairs.filter(([t, v]) => fin(t) && fin(v));
    if (!ok.length) return { t0: NaN, d: new Float64Array(0) };
    let lo = Infinity, hi = -Infinity;
    for (const [t] of ok) { const h = Math.floor(t / HOUR); if (h < lo) lo = h; if (h > hi) hi = h; }
    const d = new Float64Array(hi - lo + 1).fill(NaN);
    for (const [t, v] of ok) d[Math.floor(t / HOUR) - lo] = v;
    return { t0: lo * HOUR, d };
}

/**
 * Minute rows of sw_geomag_dataset → hourly pairs. Each row carries the
 * native sample time of its Dst (`dst_t`); only rows whose Dst is a real
 * sample (flag 'ok' or 'held', value present) count, keyed by THAT time, so
 * the 60 minutes repeating one hourly value collapse to one point.
 */
export function hourlyFromRows(rows) {
    const byHour = new Map();
    for (const r of rows) {
        const v = typeof r.dst_nt === 'string' ? Number(r.dst_nt) : r.dst_nt;
        if (!fin(v) || r.dst_flag === 'gap') continue;
        const t = Date.parse(r.dst_t ?? r.t);
        if (!fin(t)) continue;
        byHour.set(Math.floor(t / HOUR) * HOUR, v);
    }
    return [...byHour.entries()].sort((a, b) => a[0] - b[0]);
}

/**
 * Minute L1 samples → hourly wind, ONE rule for the bake and the live route:
 * per minute VBs = couplingVBs(v, Bz) (needs v and Bz), √Pdyn (needs n and
 * v) and v; each hour averages its minutes and is present only with
 * ≥ minWindMin of them. `samples` is any iterable of {t, v, n, bz} (ms, km/s,
 * cm⁻³, nT GSM), missing values null. Hours are stamped at their start.
 * @returns {Array<[number, number, number, number]>} [hourMs, vbs, sqrtP, v], NaN when short
 */
export function hourlyWind(samples, o = OUTLOOK_DEFAULTS) {
    const acc = new Map();
    for (const s of samples) {
        if (!fin(s.t)) continue;
        const h = Math.floor(s.t / HOUR) * HOUR;
        let a = acc.get(h); if (!a) acc.set(h, a = [0, 0, 0, 0, 0, 0]);
        const vbs = fin(s.v) && fin(s.bz) ? couplingVBs(s.v, s.bz) : null;
        const p = fin(s.v) && fin(s.n) ? dynamicPressure(s.n, s.v) : null;
        if (fin(vbs)) { a[0] += vbs; a[1]++; }
        if (fin(p)) { a[2] += Math.sqrt(p); a[3]++; }
        if (fin(s.v) && s.v > 0) { a[4] += s.v; a[5]++; }
    }
    const m = o.minWindMin, mean = (sum, n) => (n >= m ? sum / n : NaN);
    return [...acc.entries()].sort((x, y) => x[0] - y[0]).map(([h, a]) => [h, mean(a[0], a[1]), mean(a[2], a[3]), mean(a[4], a[5])]);
}

/**
 * sw_geomag_dataset minute rows → the samples hourlyWind takes, with the
 * archive's own column rule: speed and density only where sw_flag = 'ok',
 * Bz where sw_flag is 'ok' or 'mag_only'.
 */
export function windSamplesFromRows(rows) {
    const num = (x) => (x == null || x === '' ? null : Number(x));
    return rows.map((r) => {
        const plasma = r.sw_flag === 'ok', mag = plasma || r.sw_flag === 'mag_only';
        return { t: Date.parse(r.t), v: plasma ? num(r.sw_v_km_s) : null, n: plasma ? num(r.sw_n_cc) : null, bz: mag ? num(r.sw_bz_nt) : null };
    });
}

/** Put hourly wind ([hourMs, vbs, sqrtP, v]) on a Dst series' hour index. Returns a new series. */
export function attachWind(series, windHours) {
    const n = series.d.length, w = { vbs: new Float64Array(n).fill(NaN), sqp: new Float64Array(n).fill(NaN), v: new Float64Array(n).fill(NaN) };
    for (const [t, vbs, sqp, v] of windHours) {
        const i = Math.round((t - series.t0) / HOUR);
        if (i < 0 || i >= n) continue;
        w.vbs[i] = vbs; w.sqp[i] = sqp; w.v[i] = v;
    }
    return { ...series, w };
}

function meanWindow(d, from, to, minN) {
    let s = 0, n = 0;
    for (let i = from; i <= to; i++) if (i >= 0 && i < d.length && fin(d[i])) { s += d[i]; n++; }
    return n >= minN ? s / n : NaN;
}

/** The features at anchor index a for lead L. NaN where history is missing. */
export function features(d, a, L, o = OUTLOOK_DEFAULTS, periodH = o.periodH, w = null) {
    const d0 = a >= 0 && a < d.length ? d[a] : NaN;
    const m24 = meanWindow(d, a - 23, a, o.minM24);
    const c = a + L - periodH;
    const r = c + o.recurHalfH <= a ? meanWindow(d, c - o.recurHalfH, c + o.recurHalfH, o.minR) : NaN;
    const f = { d0, m24, r };
    if (!w) return f;
    // Measured wind strictly BEFORE the anchor hour (see the header).
    const W = (x, from, to, minN) => meanWindow(x, from, to, minN);
    f.b1 = W(w.vbs, a - 1, a - 1, 1); f.b2 = W(w.vbs, a - 2, a - 2, 1); f.b3 = W(w.vbs, a - 3, a - 3, 1);
    f.b46 = W(w.vbs, a - 6, a - 4, 2); f.b24 = W(w.vbs, a - 24, a - 7, 9);
    f.p1 = W(w.sqp, a - 1, a - 1, 1); f.p4 = W(w.sqp, a - 4, a - 2, 2); f.p24 = W(w.sqp, a - 24, a - 1, 12);
    f.vv = W(w.v, a - 6, a - 1, 3); f.v48 = W(w.v, a - 48, a - 1, 24);
    // The wind one rotation before the target — only where that window is in the past.
    f.rbz = c + 12 <= a ? W(w.vbs, c - 24, c + 12, 18) : NaN;
    f.rvbs = c + 12 <= a ? W(w.vbs, c - 12, c + 12, 12) : NaN;
    f.rv = c + 6 <= a ? W(w.v, c - 6, c + 6, 7) : NaN;
    return f;
}

/** The wind model's regressors, in order (the bake stores coefficients in this order, after the intercept). */
export const WIND_KEYS = Object.freeze(['d0', 'm24', 'b1', 'b2', 'b3', 'b46', 'b24', 'p1', 'p4', 'p24', 'vv', 'v48', 'r', 'rbz', 'rvbs', 'rv']);

export const MODELS = Object.freeze({
    clim: () => [1],
    relax: (f) => [1, f.d0, f.m24],
    recur: (f) => [1, f.d0, f.m24, f.r],
    wind: (f) => [1, ...WIND_KEYS.map((k) => f[k])],
});
const needs = { clim: [], relax: ['d0', 'm24'], recur: ['d0', 'm24', 'r'], wind: WIND_KEYS };
export const usable = (model, f) => needs[model].every((k) => fin(f[k]));

/** Ordinary least squares by normal equations (tiny ridge for conditioning). */
export function ols(X, y) {
    const p = X[0].length, A = Array.from({ length: p }, () => new Float64Array(p + 1));
    for (let i = 0; i < X.length; i++) {
        const x = X[i];
        for (let j = 0; j < p; j++) { A[j][p] += x[j] * y[i]; for (let k = 0; k < p; k++) A[j][k] += x[j] * x[k]; }
    }
    for (let j = 1; j < p; j++) A[j][j] += 1e-6 * X.length; // never on the intercept
    for (let c = 0; c < p; c++) {
        let piv = c;
        for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
        [A[c], A[piv]] = [A[piv], A[c]];
        for (let r = 0; r < p; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((row, i) => row[p] / row[i]);
}
const dot = (x, c) => x.reduce((s, v, i) => s + v * c[i], 0);

/**
 * Ridge regression on STANDARDIZED regressors (column 0 is the intercept,
 * never penalised), penalty lam·n. Returns coefficients on the RAW scale, so
 * a prediction is the same dot product as an OLS model. lam = 0 is OLS.
 */
export function ridge(X, y, lam) {
    const p = X[0].length, n = X.length, mu = new Float64Array(p), sd = new Float64Array(p).fill(1);
    for (let j = 1; j < p; j++) {
        let s = 0; for (const x of X) s += x[j]; mu[j] = s / n;
        let v = 0; for (const x of X) v += (x[j] - mu[j]) ** 2; sd[j] = Math.sqrt(v / n) || 1;
    }
    const A = Array.from({ length: p }, () => new Float64Array(p + 1));
    for (let i = 0; i < n; i++) {
        const z = X[i].map((v, j) => (j ? (v - mu[j]) / sd[j] : 1));
        for (let j = 0; j < p; j++) { A[j][p] += z[j] * y[i]; for (let k = 0; k < p; k++) A[j][k] += z[j] * z[k]; }
    }
    for (let j = 1; j < p; j++) A[j][j] += lam * n + 1e-9 * n;
    for (let c = 0; c < p; c++) {
        let piv = c;
        for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
        [A[c], A[piv]] = [A[piv], A[c]];
        for (let r = 0; r < p; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]; }
    }
    const b = A.map((row, i) => row[p] / row[i]);
    const raw = new Array(p).fill(0);
    raw[0] = b[0];
    for (let j = 1; j < p; j++) { raw[j] = b[j] / sd[j]; raw[0] -= b[j] * mu[j] / sd[j]; }
    return raw;
}

function quantile(sorted, q) {
    if (!sorted.length) return NaN;
    const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Every usable anchor for lead L: target, features, the UTC day and the block.
 * `absH` is the anchor's absolute hour (hours since 1970).
 * An anchor counts only if the target and every model's features exist, so
 * all models are scored on the SAME rows.
 */
export function anchorRows(series, L, o = OUTLOOK_DEFAULTS, periodH = o.periodH) {
    const { d, t0 } = series, rows = [];
    for (let a = 0; a + L < d.length; a++) {
        const y = d[a + L];
        if (!fin(y)) continue;
        const f = features(d, a, L, o, periodH, series.w ?? null);
        if (!usable('recur', f)) continue;
        const absH = Math.floor(t0 / HOUR) + a;
        rows.push({ a, absH, y, f, day: Math.floor(absH / 24) });
    }
    return rows;
}

/**
 * Purged train/test split for fold k of `foldOf` (a function of the absolute
 * hour): a training row is dropped if any hour of its window [a−24, a+L]
 * lies in the test fold, so a held-out target is never also a training
 * target or feature. (The recurrence lookback reaches only the PAST, which a
 * forecast is allowed to know, so it is not purged.)
 */
export function purgedSplit(rows, L, foldOf, k, subset = null) {
    const train = [], test = [];
    for (const i of subset ?? rows.keys()) {
        const r = rows[i];
        if (foldOf(r.absH) === k) { test.push(i); continue; }
        let hit = foldOf(r.absH + L) === k;
        for (let h = r.absH - 24; !hit && h <= r.absH + L; h += 24) hit = foldOf(h) === k;
        if (!hit) train.push(i);
    }
    return { train, test };
}

/**
 * Fit a model on training rows `idx`. OLS for clim/relax/recur; for 'wind',
 * ridge with its strength chosen by an INNER purged cross-validation over
 * `idx` alone (folds = 7-day block index mod innerFolds), so nothing outside
 * `idx` touches the choice. Returns { coef, lambda? }.
 */
export function fitModel(rows, idx, m, L, o = OUTLOOK_DEFAULTS) {
    const X = (ii) => ii.map((i) => MODELS[m](rows[i].f)), Y = (ii) => ii.map((i) => rows[i].y);
    if (m !== 'wind') return { coef: ols(X(idx), Y(idx)) };
    const blockH = o.blockDays * 24, inner = (h) => ((Math.floor(h / blockH) % o.innerFolds) + o.innerFolds) % o.innerFolds;
    const splits = [];
    for (let q = 0; q < o.innerFolds; q++) {
        const sp = purgedSplit(rows, L, inner, q, idx);
        if (sp.train.length > 50 && sp.test.length) splits.push(sp);
    }
    let best = { lambda: o.lambdas[o.lambdas.length - 1], sse: Infinity };
    for (const lam of o.lambdas) {
        let sse = 0;
        for (const sp of splits) {
            const c = ridge(X(sp.train), Y(sp.train), lam);
            for (const i of sp.test) sse += (dot(MODELS.wind(rows[i].f), c) - rows[i].y) ** 2;
        }
        if (sse < best.sse) best = { lambda: lam, sse };
    }
    return { coef: ridge(X(idx), Y(idx), best.lambda), lambda: best.lambda };
}

/**
 * Out-of-sample predictions by blocked cross-validation (interleaved 7-day
 * blocks, purged — see purgedSplit). Rows must carry `absH` (absolute hour
 * of the anchor). `subset` restricts to rows a model can use (all models
 * compared on one subset must be predicted on it).
 */
export function crossValidate(rows, L, o = OUTLOOK_DEFAULTS, models = ['clim', 'relax', 'recur'], subset = null) {
    const blockH = o.blockDays * 24;
    const fold = (h) => ((Math.floor(h / blockH) % o.folds) + o.folds) % o.folds;
    const pred = Object.fromEntries(models.map((m) => [m, new Float64Array(rows.length).fill(NaN)]));
    const lambdas = [];
    for (let k = 0; k < o.folds; k++) {
        const { train, test } = purgedSplit(rows, L, fold, k, subset);
        if (!train.length || !test.length) continue;
        for (const m of models) {
            const fit = fitModel(rows, train, m, L, o);
            if (fit.lambda != null) lambdas.push(fit.lambda);
            for (const i of test) pred[m][i] = dot(MODELS[m](rows[i].f), fit.coef);
        }
    }
    pred.lambdas = lambdas;
    return pred;
}

/**
 * Pooled skill of model errors e against reference errors r, with a
 * day-block bootstrap interval. Skill = 1 − Σe²/Σr².
 */
export function pooledSkill(rows, e, r, o = OUTLOOK_DEFAULTS, seedOffset = 0) {
    const byDay = new Map();
    rows.forEach((row, i) => {
        if (!fin(e[i]) || !fin(r[i])) return;
        let s = byDay.get(row.day); if (!s) byDay.set(row.day, s = [0, 0, 0]);
        s[0] += e[i] * e[i]; s[1] += r[i] * r[i]; s[2]++;
    });
    const days = [...byDay.values()];
    let se = 0, sr = 0, n = 0;
    for (const s of days) { se += s[0]; sr += s[1]; n += s[2]; }
    const skill = sr > 0 ? 1 - se / sr : NaN;
    const rand = rng(o.seed + seedOffset), boots = [];
    for (let b = 0; b < o.bootstrapN; b++) {
        let a = 0, c = 0;
        for (let j = 0; j < days.length; j++) { const s = days[Math.floor(rand() * days.length)]; a += s[0]; c += s[1]; }
        if (c > 0) boots.push(1 - a / c);
    }
    boots.sort((x, y) => x - y);
    const ci = [quantile(boots, 0.025), quantile(boots, 0.975)];
    const verdict = ci[0] > 0 ? 'ahead' : ci[1] < 0 ? 'behind' : 'level';
    return { n, days: days.length, skill, ci95: ci, verdict, rmse: Math.sqrt(se / n), rmseRef: Math.sqrt(sr / n) };
}

/**
 * Score one candidate model's out-of-sample errors e on rows (the subset
 * where e is finite): skill against persistence and climatology, overall and
 * on disturbed hours, its band and the HELD-OUT coverage of that band.
 */
function scoreCandidate(rows, e, eClim, o, seedBase) {
    const ePers = rows.map((r) => r.f.d0 - r.y);
    const on = rows.map((_, i) => fin(e[i]) && fin(eClim[i]));
    const sub = (mask, off) => {
        const ii = rows.map((_, i) => i).filter((i) => on[i] && mask[i]);
        const rs = ii.map((i) => rows[i]), pick = (x) => ii.map((i) => x[i]);
        return {
            vs_persistence: pooledSkill(rs, pick(e), pick(ePers), o, seedBase + off),
            vs_climatology: pooledSkill(rs, pick(e), pick(eClim), o, seedBase + off + 1),
        };
    };
    const disturbed = rows.map((r) => r.y <= o.disturbedNt);
    const all = sub(rows.map(() => true), 0);
    const dist = sub(disturbed, 2);
    const res = rows.map((_, i) => (on[i] ? -e[i] : NaN)).filter(fin).sort((a, b) => a - b); // truth − forecast
    // Coverage is measured HELD OUT: each fold's hours against a band built from the
    // other folds' residuals (on all residuals it would be 80 % by construction).
    const blockH = o.blockDays * 24, foldOf = (h) => ((Math.floor(h / blockH) % o.folds) + o.folds) % o.folds;
    let inBand = 0, nBand = 0;
    for (let k = 0; k < o.folds; k++) {
        const other = rows.map((r, i) => (on[i] && foldOf(r.absH) !== k ? -e[i] : NaN)).filter(fin).sort((x, y) => x - y);
        const lo = quantile(other, 0.1), hi = quantile(other, 0.9);
        rows.forEach((r, i) => { if (on[i] && foldOf(r.absH) === k) { nBand++; if (-e[i] >= lo && -e[i] <= hi) inBand++; } });
    }
    return {
        n: on.filter(Boolean).length,
        all,
        disturbed: { n: rows.filter((_, i) => on[i] && disturbed[i]).length, ...dist },
        band: { p10: quantile(res, 0.1), p90: quantile(res, 0.9), coverage_held_out: inBand / nBand },
        residuals_sorted_sample: thin(res, 41),
        shown: all.vs_persistence.verdict !== 'behind' && all.vs_climatology.verdict !== 'behind',
    };
}

/**
 * Fit and score one lead. The shipped model climbs a ladder — relax, then
 * recur only if its gain over relax is resolved, then wind only if its gain
 * over that is resolved — and every rung carries its own coefficients
 * (fitted on ALL its rows), band and scores, so a live lead whose features
 * are missing falls back one rung with an honest band. The lead's top-level
 * all / disturbed / band / shown mirror the shipped rung.
 */
export function fitLead(series, L, o = OUTLOOK_DEFAULTS) {
    const rows = anchorRows(series, L, o);
    const pred = crossValidate(rows, L, o);
    const err = (p) => rows.map((r, i) => p[i] - r.y);
    const eClim = err(pred.clim), eRelax = err(pred.relax), eRecur = err(pred.recur);
    const recurGain = pooledSkill(rows, eRecur, eRelax, o, L * 7 + 1);
    const base = recurGain.verdict === 'ahead' ? 'recur' : 'relax';
    const all = rows.map((_, i) => i);
    const candidates = {
        relax: { coef: fitModel(rows, all, 'relax', L, o).coef, ...scoreCandidate(rows, eRelax, eClim, o, L * 7 + 10) },
        recur: { coef: fitModel(rows, all, 'recur', L, o).coef, ...scoreCandidate(rows, eRecur, eClim, o, L * 7 + 20) },
    };
    let model = base, windGain = null;
    const wIdx = series.w ? all.filter((i) => usable('wind', rows[i].f)) : [];
    if (wIdx.length > 200) {
        const pw = crossValidate(rows, L, o, ['wind'], wIdx);
        const eWind = err(pw.wind);
        const eBase = base === 'recur' ? eRecur : eRelax;
        const onW = wIdx.map((i) => rows[i]);
        const g = pooledSkill(onW, wIdx.map((i) => eWind[i]), wIdx.map((i) => eBase[i]), o, L * 7 + 4);
        windGain = { against: base, n: g.n, skill: g.skill, ci95: g.ci95, verdict: g.verdict, lambdas_by_fold: pw.lambdas };
        const fit = fitModel(rows, wIdx, 'wind', L, o);
        candidates.wind = { coef: fit.coef, lambda: fit.lambda, ...scoreCandidate(rows, eWind, eClim, o, L * 7 + 30) };
        if (g.verdict === 'ahead') model = 'wind';
    }
    // Period negative control: the recurrence gain at periods that are NOT a rotation.
    const control = o.controlPeriodsH.map((P) => {
        const rc = anchorRows({ t0: series.t0, d: series.d }, L, o, P);
        const pc = crossValidate(rc, L, o, ['relax', 'recur']);
        const g = pooledSkill(rc, rc.map((r, i) => pc.recur[i] - r.y), rc.map((r, i) => pc.relax[i] - r.y), o, L * 7 + P);
        return { period_h: P, gain: g.skill, ci95: g.ci95 };
    });
    const ship = candidates[model];
    return {
        lead_h: L,
        n: ship.n,
        days: recurGain.days,
        model,
        fallback: model === 'wind' ? base : model === 'recur' ? 'relax' : null,
        coef: Object.fromEntries(Object.entries(candidates).map(([k, c]) => [k, c.coef])),
        recurrence_gain: { skill: recurGain.skill, ci95: recurGain.ci95, verdict: recurGain.verdict },
        recurrence_control: control,
        wind_gain: windGain,
        all: ship.all,
        disturbed: ship.disturbed,
        band: ship.band,
        residuals_sorted_sample: ship.residuals_sorted_sample,
        shown: ship.shown,
        candidates: Object.fromEntries(Object.entries(candidates).map(([k, c]) => {
            const { coef, ...rest } = c;
            return [k, rest];
        })),
    };
}

/** Evenly spaced quantiles of a sorted array (for P(Dst ≤ x) at run time). */
export function thin(sorted, k) {
    if (!sorted.length) return [];
    return Array.from({ length: k }, (_, i) => quantile(sorted, i / (k - 1)));
}

/** Fraction of an evenly spaced quantile list at or below x (linear between knots). */
export function cdfFromQuantiles(q, x) {
    const k = q.length;
    if (!k) return NaN;
    if (x < q[0]) return 0;
    if (x >= q[k - 1]) return 1;
    for (let i = 0; i < k - 1; i++) {
        if (x >= q[i] && x < q[i + 1]) {
            const w = q[i + 1] > q[i] ? (x - q[i]) / (q[i + 1] - q[i]) : 0;
            return (i + w) / (k - 1);
        }
    }
    return 1;
}

/**
 * The live forecast. `bake` is data/ring-current/dst-outlook.json; `series`
 * an hourlySeries of observed Dst whose LAST present value is the anchor.
 * Returns one point per hour 1..168 with the median, band and P(storm), each
 * marked shown/withheld per the bake's verdict at the bracketing grid leads.
 */
export function forecast(bake, series, o = OUTLOOK_DEFAULTS) {
    const { d, t0 } = series;
    let a = d.length - 1;
    while (a >= 0 && !fin(d[a])) a--;
    if (a < 0) return { ok: false, why: 'no_dst' };
    const leads = bake.leads;
    const w = series.w ?? null;
    const f0 = features(d, a, 1, o, bake.settings.period_h);
    if (!usable('relax', f0)) return { ok: false, why: 'short_history', anchorMs: t0 + a * HOUR };
    const at = (L) => {
        let j = leads.findIndex((x) => x.lead_h >= L);
        if (j < 0) j = leads.length - 1;
        const hi = leads[j], lo = leads[Math.max(0, j - (hi.lead_h === L ? 0 : 1))];
        const w = hi.lead_h === lo.lead_h ? 1 : (L - lo.lead_h) / (hi.lead_h - lo.lead_h);
        return { lo, hi, w };
    };
    const one = (row, L) => {
        const f = features(d, a, L, o, bake.settings.period_h, w);
        let model = row.model;
        if (model === 'wind' && !usable('wind', f)) model = row.fallback;
        if (model === 'recur' && !usable('recur', f)) model = 'relax';
        const c = model === row.model ? row : row.candidates[model];
        return { v: dot(MODELS[model](f), row.coef[model]), model, fellBack: model !== row.model,
            band: c.band, res: c.residuals_sorted_sample, shown: c.shown };
    };
    const points = [];
    for (let L = 1; L <= leads[leads.length - 1].lead_h; L++) {
        const { lo, hi, w } = at(L);
        const p = one(lo, L), q = one(hi, L);
        const mix = (x, y) => x + (y - x) * w;
        const median = mix(p.v, q.v);
        const p10 = median + mix(p.band.p10, q.band.p10);
        const p90 = median + mix(p.band.p90, q.band.p90);
        const pStorm = mix(cdfFromQuantiles(p.res, o.stormNt - p.v), cdfFromQuantiles(q.res, o.stormNt - q.v));
        points.push({
            t: t0 + (a + L) * HOUR, lead_h: L, median, p10, p90, p_storm: pStorm,
            model: w < 0.5 ? p.model : q.model, fell_back: p.fellBack || q.fellBack,
            shown: p.shown && q.shown,
        });
    }
    return { ok: true, anchorMs: t0 + a * HOUR, dst0: d[a], points, climatology: bake.climatology_nt };
}

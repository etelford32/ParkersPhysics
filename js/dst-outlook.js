/**
 * js/dst-outlook.js — the 1–7 day Dst outlook (PURE: no DOM, no fetch, no clock).
 *
 * WHAT IT IS. A statistical forecast of hourly Dst from Dst's OWN recent
 * history, fitted and scored on our archive (`data/bz/l1-dst-archive.json.gz`,
 * real production `sw_geomag_dataset`). Past the L1 horizon (~1 h) no
 * measured wind exists, and the archive hindcast showed that holding the
 * last wind and running O'Brien–McPherron is BEHIND persistence from 6 h
 * (data/bz/hindcast-dst.json, driver 'frozen'). So this outlook does not
 * pretend to know the wind; it forecasts what the ring current's own history
 * says it will do: decay toward its typical level, plus (where it was MEASURED
 * to help) the value one solar rotation earlier.
 *
 * TWO MODELS, ONE PER LEAD (chosen by the bake, never here):
 *   'relax' — D(a+L) = c0 + c1·D(a) + c2·mean24(a)   (decay toward the mean)
 *   'recur' — relax + c3·R(a+L−P), R a ±6 h mean     (27-day recurrence)
 * The recurrence term is used at a lead ONLY when its gain over 'relax' was
 * resolved out of sample (bootstrap interval clear of zero). When live
 * history is too short for R, the lead falls back to 'relax' and says so.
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

export const HOUR = 3600e3;

export const OUTLOOK_DEFAULTS = Object.freeze({
    leadsH: [1, 2, 3, 4, 6, 9, 12, 18, 24, 36, 48, 60, 72, 96, 120, 144, 168],
    periodH: 655,            // 27.27 d synodic rotation, rounded to the hour
    recurHalfH: 6,           // R = mean of D over ±6 h about a+L−P
    controlPeriodsH: [504, 600, 720, 816], // 21, 25, 30, 34 d — the negative control
    folds: 4,                // interleaved 7-day blocks
    blockDays: 7,
    bootstrapN: 1000,
    seed: 20261221,
    disturbedNt: -30,        // a target at or below this is a 'disturbed' hour
    stormNt: -50,
    minM24: 18,              // of 24 hours must be present for mean24
    minR: 7,                 // of 13 hours must be present for R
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

function meanWindow(d, from, to, minN) {
    let s = 0, n = 0;
    for (let i = from; i <= to; i++) if (i >= 0 && i < d.length && fin(d[i])) { s += d[i]; n++; }
    return n >= minN ? s / n : NaN;
}

/** The features at anchor index a for lead L. NaN where history is missing. */
export function features(d, a, L, o = OUTLOOK_DEFAULTS, periodH = o.periodH) {
    const d0 = a >= 0 && a < d.length ? d[a] : NaN;
    const m24 = meanWindow(d, a - 23, a, o.minM24);
    const c = a + L - periodH;
    const r = c + o.recurHalfH <= a ? meanWindow(d, c - o.recurHalfH, c + o.recurHalfH, o.minR) : NaN;
    return { d0, m24, r };
}

export const MODELS = Object.freeze({
    clim: () => [1],
    relax: (f) => [1, f.d0, f.m24],
    recur: (f) => [1, f.d0, f.m24, f.r],
});
const needs = { clim: [], relax: ['d0', 'm24'], recur: ['d0', 'm24', 'r'] };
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
        const f = features(d, a, L, o, periodH);
        if (!usable('recur', f)) continue;
        const absH = Math.floor(t0 / HOUR) + a;
        rows.push({ a, absH, y, f, day: Math.floor(absH / 24) });
    }
    return rows;
}

/**
 * Out-of-sample predictions by blocked cross-validation (interleaved 7-day
 * blocks) with a PURGE: a training row is dropped if any hour of its window
 * [a−24, a+L] lies in the test fold, so a held-out target is never also a
 * training target or feature. (The recurrence lookback reaches only the
 * PAST, which a forecast is allowed to know, so it is not purged.)
 * Rows must carry `absH` (absolute hour of the anchor).
 */
export function crossValidate(rows, L, o = OUTLOOK_DEFAULTS, models = ['clim', 'relax', 'recur']) {
    const blockH = o.blockDays * 24;
    const fold = (h) => ((Math.floor(h / blockH) % o.folds) + o.folds) % o.folds;
    const pred = Object.fromEntries(models.map((m) => [m, new Float64Array(rows.length).fill(NaN)]));
    for (let k = 0; k < o.folds; k++) {
        const train = [], test = [];
        rows.forEach((r, i) => {
            if (fold(r.absH) === k) { test.push(i); return; }
            for (let h = r.absH - 24; h <= r.absH + L; h += 24) if (fold(h) === k) return;
            if (fold(r.absH + L) === k) return;
            train.push(i);
        });
        if (!train.length || !test.length) continue;
        for (const m of models) {
            const fit = ols(train.map((i) => MODELS[m](rows[i].f)), train.map((i) => rows[i].y));
            for (const i of test) pred[m][i] = dot(MODELS[m](rows[i].f), fit);
        }
    }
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
 * Fit and score one lead. Returns the shipped model, its coefficients
 * (fitted on ALL rows), both models' coefficients (for the live fallback),
 * the out-of-sample scores and the residual quantiles that make the band.
 */
export function fitLead(series, L, o = OUTLOOK_DEFAULTS) {
    const rows = anchorRows(series, L, o);
    const pred = crossValidate(rows, L, o);
    const err = (m) => rows.map((r, i) => pred[m][i] - r.y);
    const eClim = err('clim'), eRelax = err('relax'), eRecur = err('recur');
    const ePers = rows.map((r) => r.f.d0 - r.y);
    const recurGain = pooledSkill(rows, eRecur, eRelax, o, L * 7 + 1);
    const model = recurGain.verdict === 'ahead' ? 'recur' : 'relax';
    const eShip = model === 'recur' ? eRecur : eRelax;
    const disturbed = rows.map((r) => r.y <= o.disturbedNt);
    const sub = (mask) => {
        const rs = rows.filter((_, i) => mask[i]), pick = (e) => e.filter((_, i) => mask[i]);
        return {
            vs_persistence: pooledSkill(rs, pick(eShip), pick(ePers), o, L * 7 + 2),
            vs_climatology: pooledSkill(rs, pick(eShip), pick(eClim), o, L * 7 + 3),
        };
    };
    const all = sub(rows.map(() => true));
    const dist = sub(disturbed);
    const res = eShip.filter(fin).map((e) => -e).sort((a, b) => a - b); // truth − forecast
    const p10 = quantile(res, 0.1), p90 = quantile(res, 0.9);
    // Coverage is measured HELD OUT: each fold's hours against a band built from the
    // other folds' residuals (on all residuals it would be 80 % by construction).
    const blockH = o.blockDays * 24, foldOf = (h) => ((Math.floor(h / blockH) % o.folds) + o.folds) % o.folds;
    let inBand = 0, nBand = 0;
    for (let k = 0; k < o.folds; k++) {
        const other = rows.map((r, i) => (foldOf(r.absH) !== k && fin(eShip[i]) ? -eShip[i] : NaN)).filter(fin).sort((x, y) => x - y);
        const lo = quantile(other, 0.1), hi = quantile(other, 0.9);
        rows.forEach((r, i) => { if (foldOf(r.absH) === k && fin(eShip[i])) { nBand++; if (-eShip[i] >= lo && -eShip[i] <= hi) inBand++; } });
    }
    // Period negative control: the recurrence gain at periods that are NOT a rotation.
    const control = o.controlPeriodsH.map((P) => {
        const rc = anchorRows(series, L, o, P);
        const pc = crossValidate(rc, L, o, ['relax', 'recur']);
        const g = pooledSkill(rc, rc.map((r, i) => pc.recur[i] - r.y), rc.map((r, i) => pc.relax[i] - r.y), o, L * 7 + P);
        return { period_h: P, gain: g.skill, ci95: g.ci95 };
    });
    const fitAll = (m) => ols(rows.map((r) => MODELS[m](r.f)), rows.map((r) => r.y));
    return {
        lead_h: L,
        n: rows.length,
        days: recurGain.days,
        model,
        coef: { relax: fitAll('relax'), recur: fitAll('recur'), clim: fitAll('clim') },
        recurrence_gain: { skill: recurGain.skill, ci95: recurGain.ci95, verdict: recurGain.verdict },
        recurrence_control: control,
        all,
        disturbed: { n: disturbed.filter(Boolean).length, ...dist },
        band: { p10, p90, coverage_held_out: inBand / nBand },
        residuals_sorted_sample: thin(res, 41),
        shown: all.vs_persistence.verdict !== 'behind' && all.vs_climatology.verdict !== 'behind',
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
        const f = features(d, a, L, o, bake.settings.period_h);
        let model = row.model;
        if (model === 'recur' && !usable('recur', f)) model = 'relax';
        return { v: dot(MODELS[model](f), row.coef[model]), model, fellBack: model !== row.model };
    };
    const points = [];
    for (let L = 1; L <= leads[leads.length - 1].lead_h; L++) {
        const { lo, hi, w } = at(L);
        const p = one(lo, L), q = one(hi, L);
        const mix = (x, y) => x + (y - x) * w;
        const median = mix(p.v, q.v);
        const p10 = median + mix(lo.band.p10, hi.band.p10);
        const p90 = median + mix(lo.band.p90, hi.band.p90);
        const pStorm = mix(cdfFromQuantiles(lo.residuals_sorted_sample, o.stormNt - p.v),
            cdfFromQuantiles(hi.residuals_sorted_sample, o.stormNt - q.v));
        points.push({
            t: t0 + (a + L) * HOUR, lead_h: L, median, p10, p90, p_storm: pStorm,
            model: w < 0.5 ? p.model : q.model, fell_back: p.fellBack || q.fellBack,
            shown: lo.shown && hi.shown,
        });
    }
    return { ok: true, anchorMs: t0 + a * HOUR, dst0: d[a], points, climatology: bake.climatology_nt };
}

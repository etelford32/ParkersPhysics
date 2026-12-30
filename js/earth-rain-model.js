/**
 * earth-rain-model.js — EarthView's "Rain odds" globe layer, the PURE half.
 * No DOM, no three.js, no fetch. Node-gated by tests/earth-rain-model.mjs.
 *
 * WHAT IS DRAWN: one dot per rain gauge (the 11,659 of data/precip/normals), coloured by
 * the CALIBRATED week-N tercile odds — js/precip-outlook.js `weeklyOutlook`, the one
 * kernel the Rain odds card and Climalytix use — evaluated on the gauge's own GEFS weekly
 * total and weekly normal. Those two numbers come from /api/climalytix/rain-gauges, the
 * ingest's `gauge-weeks` product (scripts/climalytix_ingest/gauge_weeks.py), which
 * reproduces the site path for each gauge EXACTLY (the node gate re-derives every number
 * through /api/climalytix/nwp's reader and js/climalytix/precip-site.js).
 *
 * WHY GAUGES AND NOT A MAP: the calibration's normal is a GAUGE's normal, so the
 * calibrated odds exist only where a gauge does. Between gauges nothing is filled in —
 * an interpolated odds field would be a claim the calibration never measured.
 *
 * THE RULES
 *   - A refusal (no forecast for that week, no normal) is NOT drawn as a colour: the dot
 *     is not drawn at all (`cls` 0) and the counts say how many.
 *   - A week with no measured headline (weeks 3–4 today, tilt_min null) draws every
 *     gauge as "no call" — the odds are still in the tooltip, as measured — and so does a
 *     gauge whose top tercile is below that week's threshold. Colour means a CALL.
 *   - The week the layer shows follows the time slider by default (`weekAt`): lead day
 *     k = floor((t − run 00 UT) / 1 d), week = ceil(k / 7). Before day 1 and after day 28
 *     the layer says so and draws nothing; it never stretches a week to cover them. The
 *     week boundaries are UTC days from the run date — each gauge's own week is its LOCAL
 *     days (the product's rule), at most 12 h apart; disclosed.
 *   - The GEFS run is ~1 day old when published and does not move with the cloud nowcast:
 *     the clouds show the hour on the slider, the dots show the WEEK it falls in.
 *   - THE NUMBERS ARE GEFS'S, SO THE COEFFICIENTS ARE TOO (calibration v3): where a week's
 *     shipped row was fitted on ECMWF (week 1 since the 2026-12-21 bake-off), the dots use
 *     that row's GEFS `fallback` — its own coefficients, threshold and skill — never the
 *     ECMWF coefficients on a GEFS total (`gefsModel`). A week with neither is refused.
 */
import { weeklyOutlook, forecastFor, WEEKS_MAX } from './precip-outlook.js';

/** The outlook-kernel `model` that evaluates a GEFS weekly total for `week`, or null. */
export function gefsModel(cal, week) {
    const f = forecastFor(cal, { week });
    if (!f) return null;
    return f.primary === 'gefs' ? 'primary' : f.fallback === 'gefs' ? 'fallback' : null;
}

export const SCHEMA = 'climalytix.gauge-weeks.v1';
export const DAY_MS = 86_400_000;

/** Dot classes. 0 = not drawn (refused). */
export const CLS = Object.freeze({ NONE: 0, DRIER: 1, NEAR: 2, WETTER: 3, NOCALL: 4 });
export const CLS_LABEL = Object.freeze(['refused', 'drier', 'near normal', 'wetter', 'no call']);
const COUNT_KEY = ['refused', 'drier', 'near', 'wetter', 'nocall'];

/**
 * Colours in linear-ish 0..1 RGB for the shader, from the SAME picks as the time-strip lane
 * (js/verdict-rain-model.js laneColor) — the wetter blue is (80,155,235), not a full-255 blue,
 * because ACES cannot PRODUCE a 255 blue beside a red of 80 (see sceneColorFor): wetter (80,155,235), drier (230,160,60), no call
 * (150,160,175). Near-normal is the lane's neutral at full strength: a call, but a quiet one.
 */
export const DOT_RGB = Object.freeze({
    [CLS.DRIER]: Object.freeze([230 / 255, 160 / 255, 60 / 255]),
    [CLS.NEAR]: Object.freeze([190 / 255, 200 / 255, 212 / 255]),
    [CLS.WETTER]: Object.freeze([80 / 255, 155 / 255, 235 / 255]),
    [CLS.NOCALL]: Object.freeze([150 / 255, 160 / 255, 175 / 255]),
});
/** CSS for the panel key — the same picks. */
export const DOT_CSS = Object.freeze({
    wetter: 'rgb(80,155,235)', drier: 'rgb(230,160,60)', near: 'rgb(190,200,212)', nocall: 'rgba(150,160,175,0.55)',
});

/**
 * THE DOT COLOUR ON SCREEN IS THE KEY'S COLOUR. EarthView draws its scene in LINEAR light
 * into a half-float target and applies three's ACES curve and the sRGB encode once at the
 * end (OutputPass, earth.html's HDR pipeline). A raw shader that writes an sRGB pick there is
 * encoded a second time and tone-mapped — the first render of this layer drew drier amber as
 * pale cream (seen). `sceneColorFor` returns the scene-linear colour that comes OUT of that
 * pipeline as the pick: the sRGB decode, then the exact inverse of three r160's
 * ACESFilmicToneMapping (Newton on the 3-vector — the curve mixes channels, so a per-channel
 * inverse is not exact). With `exposure` null (the page's ?hdr=0 path: no OutputPass, a raw
 * shader's output reaches the screen as written) the pick is returned unchanged.
 */
const ACES_IN = [[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]];
const ACES_OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
const mul = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const rrt = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
/** three r160 ACESFilmicToneMapping (rows = the GLSL's column-major mat3 transposed). */
export function acesFilmic(c, exposure) {
    const x = mul(ACES_IN, c.map((v) => v * exposure / 0.6)).map(rrt);
    return mul(ACES_OUT, x).map((v) => Math.min(1, Math.max(0, v)));
}
export const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const srgbEncode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export function sceneColorFor(srgb, exposure) {
    if (exposure == null) return [...srgb];
    const target = srgb.map(srgbDecode);
    let x = target.map((v) => v / exposure);
    for (let it = 0; it < 40; it++) {
        const f = acesFilmic(x, exposure).map((v, i) => v - target[i]);
        if (Math.max(...f.map(Math.abs)) < 1e-9) break;
        const J = [0, 1, 2].map((j) => {
            const h = 1e-6 * Math.max(1e-3, x[j]);
            const xp = x.slice(); xp[j] += h;
            return acesFilmic(xp, exposure).map((v, i) => (v - target[i] - f[i]) / h);
        });   // J[j][i] = ∂f_i/∂x_j
        const A = [0, 1, 2].map((i) => [J[0][i], J[1][i], J[2][i]]);
        const d = solve3(A, f.map((v) => -v));
        x = x.map((v, i) => Math.max(0, v + d[i]));
    }
    return x;
}
/** sceneColorFor, for a table that must have an answer everywhere: a colour the curve cannot make (a deep
 *  crimson, 198 28 74, sends the solver to 1e10 and draws black) is eased toward its own grey until it can. */
export function sceneColorSoft(srgb, exposure) {
    let c = [...srgb];
    for (let i = 0; exposure != null && i < 20; i++) {
        const x = sceneColorFor(c, exposure), e = Math.max(...acesFilmic(x, exposure).map((v, k) => Math.abs(v - srgbDecode(c[k]))));
        if (e < 0.05) return x;
        const m = (c[0] + c[1] + c[2]) / 3; c = c.map((v) => v + (m - v) * 0.12);
    }
    return sceneColorFor(c, exposure);
}
function solve3(A, b) {
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(A) || 1e-12;
    return [0, 1, 2].map((k) => det(A.map((r, i) => r.map((v, j) => (j === k ? b[i] : v)))) / D);
}

/**
 * The route's body → columnar arrays (mm, NaN for a gap). Throws on a body that is not
 * the product, so a schema change cannot be drawn as 11,659 refusals.
 */
export function decodeGaugeWeeks(body) {
    if (body?.gauges === null) throw new Error(`rain gauges unavailable: ${(body.reasons || []).join(', ') || 'unknown'}`);
    if (!body || body.schema !== SCHEMA) throw new Error(`not a gauge-weeks body (${body?.schema ?? 'none'})`);
    const n = body.n;
    if (!Number.isInteger(n) || n <= 0) throw new Error('gauge-weeks body has no gauges');
    for (const k of ['ids', 'lat', 'lon']) if (!Array.isArray(body[k]) || body[k].length !== n) throw new Error(`gauge-weeks ${k} length`);
    const col = (rows) => rows.map((row) => {
        if (!Array.isArray(row) || row.length !== n) throw new Error('gauge-weeks week row length');
        return Float64Array.from(row, (x) => (x == null ? NaN : x / 100));
    });
    return {
        n, ids: body.ids, lat: Float64Array.from(body.lat), lon: Float64Array.from(body.lon),
        fc: col(body.fc), clim: col(body.clim), weeks: body.weeks,
        run: body.run ?? null, runMs: body.runMs ?? null, freshness: body.freshness ?? null,
        age_seconds: body.age_seconds ?? null,
    };
}

/** The route's degraded answer (200 + expired + reasons, no gauges). One copy, so the
 *  route and the browser mocks cannot disagree on its shape. */
export function degradedRainGauges(reason, nowMs) {
    return {
        schema: SCHEMA, source: 'climalytix-gefs', role: 'archive', freshness: 'expired', reasons: [reason],
        generated_at: new Date(nowMs).toISOString(), n: 0, gauges: null,
        note: 'Our own GEFS archive has no rain-gauge product to serve; nothing is substituted.',
    };
}

/** Which week a sim time falls in: { state: 'in'|'before'|'beyond', week|null, day }. */
export function weekAt(runMs, tMs) {
    if (!Number.isFinite(runMs) || !Number.isFinite(tMs)) return { state: 'unknown', week: null, day: null };
    const day0 = Math.floor(runMs / DAY_MS) * DAY_MS;
    const k = Math.floor((tMs - day0) / DAY_MS);
    if (k < 1) return { state: 'before', week: null, day: k };
    const w = Math.ceil(k / 7);
    if (w > WEEKS_MAX) return { state: 'beyond', week: null, day: k };
    return { state: 'in', week: w, day: k };
}

/** The week to draw: a fixed choice 1..4, or 'follow' → weekAt. */
export function resolveWeek(mode, runMs, tMs) {
    if (Number.isInteger(mode) && mode >= 1 && mode <= WEEKS_MAX) return { state: 'in', week: mode, fixed: true };
    return { ...weekAt(runMs, tMs), fixed: false };
}

/** One gauge's class from its outlook. */
export function classOf(o) {
    if (!o?.ok) return CLS.NONE;
    if (!o.headline || !o.tilt) return CLS.NOCALL;
    return o.tilt === 'wetter' ? CLS.WETTER : o.tilt === 'drier' ? CLS.DRIER : CLS.NEAR;
}

/**
 * Every gauge's call for one week: { cls: Uint8Array, top: Float32Array (the largest
 * tercile, 0 where refused), counts, week, headlineWeek }. `cal` = calibration.json.
 */
export function gaugeCalls(data, cal, week) {
    const n = data.n, cls = new Uint8Array(n), top = new Float32Array(n);
    const counts = { wetter: 0, drier: 0, near: 0, nocall: 0, refused: 0 };
    const f = data.fc[week - 1], c = data.clim[week - 1];
    if (!f || !c) return { cls, top, counts: { ...counts, refused: n }, week, headlineWeek: false };
    let headlineWeek = false;
    const model = gefsModel(cal, week);
    for (let i = 0; i < n; i++) {
        const o = weeklyOutlook(cal, { week, ensWeekMm: Number.isNaN(f[i]) || !model ? null : f[i], climWeekMm: Number.isNaN(c[i]) ? null : c[i], model });
        const k = classOf(o);
        cls[i] = k;
        if (o.ok) { top[i] = Math.max(o.below, o.near, o.above); if (o.tiltMin != null) headlineWeek = true; }
        counts[COUNT_KEY[k]] += 1;
    }
    return { cls, top, counts, week, headlineWeek };
}

/** Dot size in CSS px at the reference zoom (the layer scales it with the camera, ×0.55–1.7): a call reads larger the stronger it is; no call is a small grey dot. */
export function dotPx(cls, top) {
    if (cls === CLS.NONE) return 0;
    if (cls === CLS.NOCALL) return 2.6;
    return 3.4 + 5 * Math.max(0, Math.min(1, (top - 1 / 3) / (2 / 3)));
}

/** Everything the tooltip prints for gauge i in `week`. */
export function describeGauge(data, cal, week, i) {
    const f = data.fc[week - 1]?.[i], c = data.clim[week - 1]?.[i];
    const model = gefsModel(cal, week);
    const o = weeklyOutlook(cal, { week, ensWeekMm: Number.isFinite(f) && model ? f : null, climWeekMm: Number.isFinite(c) ? c : null, model });
    const w = data.weeks?.[week - 1] ?? null;
    return {
        index: i, id: data.ids[i], lat: data.lat[i], lon: data.lon[i], week,
        from: w?.from ?? null, to: w?.to ?? null,
        ensWeekMm: Number.isFinite(f) ? f : null, normalMm: Number.isFinite(c) ? c : null,
        outlook: o, cls: classOf(o), run: data.run,
    };
}

/** The one-line status the panel prints for the drawn week. */
export function statusLine(data, calls, wk) {
    if (!data) return '';
    const run = data.run ? `GEFS ${data.run.slice(0, 10)}` : 'GEFS';
    if (wk.state === 'before') return `${run}: the slider is before this run's week 1 (${data.weeks?.[0]?.from ?? '—'}) — nothing drawn`;
    if (wk.state === 'beyond') return `${run}: the slider is past week 4 (${data.weeks?.[WEEKS_MAX - 1]?.to ?? '—'}) — no calibrated odds that far out`;
    if (wk.state !== 'in' || !calls) return run;
    const w = data.weeks?.[wk.week - 1];
    const c = calls.counts;
    const span = w ? ` (${w.from} → ${w.to})` : '';
    if (!calls.headlineWeek) return `${run} · week ${wk.week}${span}: no call this far out — odds in the tooltip · ${fmt(c.nocall)} gauges`;
    return `${run} · week ${wk.week}${span}: ${fmt(c.wetter)} wetter · ${fmt(c.drier)} drier · ${fmt(c.near)} near · ${fmt(c.nocall)} no call`
        + (c.refused ? ` · ${fmt(c.refused)} without a forecast` : '');
}
const fmt = (x) => x.toLocaleString('en-US');

/** Unit vectors for picking (canonical frame: +X Greenwich, +Y north, −Z 90°E). */
export function unitVectors(lat, lon) {
    const n = lat.length, out = new Float64Array(3 * n);
    for (let i = 0; i < n; i++) {
        const p = lat[i] * Math.PI / 180, l = lon[i] * Math.PI / 180;
        out[3 * i] = Math.cos(p) * Math.cos(l); out[3 * i + 1] = Math.sin(p); out[3 * i + 2] = -Math.cos(p) * Math.sin(l);
    }
    return out;
}

/** The nearest DRAWN gauge to unit vector (x, y, z) within `maxRad` radians, or -1. */
export function nearestDrawn(units, cls, x, y, z, maxRad) {
    const cosMax = Math.cos(maxRad);
    let best = -1, bestDot = cosMax;
    for (let i = 0; i < cls.length; i++) {
        if (cls[i] === CLS.NONE) continue;
        const d = units[3 * i] * x + units[3 * i + 1] * y + units[3 * i + 2] * z;
        if (d > bestDot) { bestDot = d; best = i; }
    }
    return best;
}

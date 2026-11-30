/**
 * survey.js — the plan to measure the rest of the sea floor: a survey simulator (SEA_FLOOR_EARTH_PLAN.md S5). PURE.
 *
 * Inputs are MEASUREMENTS, assumptions are SLIDERS, and every assumption is returned with the result
 * so the page prints it:
 *  - what is left: data/seafloor/survey-inputs.json (scripts/build-seafloor-survey.mjs) — ocean and
 *    measured area in 250 m depth bands from S2's coverage grid; the 0.125° grid's depths are 0.25°
 *    means, so its bands are reported beside the 15″ bake's and do not match them exactly.
 *  - how wide a ship sees: the SWATH LAW measured on S4's real cruises (swath width ÷ depth below the
 *    ship, per 500 m depth bin and sonar frequency). Outside the depths those cruises sailed the nearest
 *    measured bin is HELD and flagged (`held`) — never extrapolated by a model (S4 measured that the
 *    physical range model does not predict real swaths).
 *  - how ships survey: LAWNMOWER lines spaced (1 − overlap) × swath apart, so a band of area A takes
 *    A / spacing km of line; time = line ÷ speed, divided by availability (weather, maintenance, port
 *    calls) and inflated by a transit share. All of those are assumptions with defaults printed.
 *
 * Three answers: `oceanPlan` (ship-days per depth band and fleet-years for the whole ocean),
 * `surveyLine` (one drawn line: swath, days, NEW measured area against the coverage grid) and
 * `fleetTimeline` (measured share against years for a fleet and an order of work). `priorityIndex`
 * ranks where a ship would help most: unmeasured × the satellite gravity's own error × depth — a
 * RANKING, not an error in metres, and the page says so.
 *
 * Published fleet estimates are COMPARISONS, never fitted (`PUBLISHED`, `verified: false`).
 */
import { worldElevationAt, distanceKm, R_EARTH_KM } from './bathy.js';
import { coverageAt } from './coverage.js';

const D2R = Math.PI / 180;
export const KNOT_KMH = 1.852;

/** The defaults, each a slider on the page; values are assumptions, stated as such. */
export const DEFAULTS = Object.freeze({
    overlap: 0.1,          // share of each swath re-covered by the next line
    speedKn: 10,           // survey speed of a research vessel
    surveyDaysPerYear: 200,// days a ship is actually surveying in a year
    transitShare: 0.25,    // extra time spent getting to and between survey areas, as a share of line time
    kHz: '12kHz',          // which measured swath law
});

/** Platforms for the fleet timeline — ASSUMPTIONS (speed, days, sonar), printed beside the result. */
export const PLATFORMS = Object.freeze({
    ship: Object.freeze({ label: 'Research vessel, deep-water multibeam', speedKn: 10, surveyDaysPerYear: 200, law: '12kHz', note: 'a typical ocean-class ship with a 12 kHz multibeam' }),
    usv: Object.freeze({ label: 'Uncrewed surface vessel', speedKn: 3.5, surveyDaysPerYear: 300, law: '12kHz', note: 'a long-endurance robotic boat carrying a deep 12 kHz multibeam; slower, but out longer' }),
});
/** Deep Argo floats measure the water, not the floor: they are deliberately not a platform. */
export const NOT_PLATFORMS = Object.freeze([{ id: 'argo', label: 'Deep Argo floats', why: 'they profile temperature and salinity; they carry no sonar and map no sea floor' }]);

/** Published comparisons — FROM MEMORY, unchecked; quoted beside ours, never fitted. */
export const PUBLISHED = Object.freeze([
    Object.freeze({ id: 'mayer2018', cite: 'Mayer et al. 2018, Geosciences (the Seabed 2030 roadmap)', claim: 'about 350 ship-years to map the deep ocean (> 200 m) with modern multibeam, at a cost of roughly US$3–5 billion', verified: false }),
]);

// ── the swath law ───────────────────────────────────────────────────────────────────────────────────
/** Swath width ÷ depth at `depthM` from a measured law table: { ratio, lo, hi, held, bin }. */
export function swathRatio(table, depthM) {
    if (!table || !table.length) return null;
    let b = table.find((x) => depthM >= x.fromM && depthM < x.toM);
    let held = false;
    if (!b) { held = true; b = depthM < table[0].fromM ? table[0] : table[table.length - 1]; }
    return { ratio: b.ratio, lo: b.p25, hi: b.p75, held, fromM: b.fromM, toM: b.toM };
}
export const swathWidthM = (table, depthM) => { const r = swathRatio(table, depthM); return r ? r.ratio * depthM : null; };

/** Lawnmower lines over area `areaKm2` at depth `depthM`: spacing, line length and ship-days. */
export function lawnmower({ areaKm2, swathM, overlap = DEFAULTS.overlap, speedKn = DEFAULTS.speedKn, transitShare = DEFAULTS.transitShare }) {
    if (!(swathM > 0) || !(overlap < 1)) return null;
    const spacingKm = swathM * (1 - overlap) / 1000;
    const lineKm = areaKm2 / spacingKm;
    const lineHours = lineKm / (speedKn * KNOT_KMH);
    const days = lineHours * (1 + transitShare) / 24;
    return { spacingKm, lineKm, lineHours, days };
}

// ── the whole ocean ─────────────────────────────────────────────────────────────────────────────────
/**
 * Ship-days for every unmeasured depth band, and fleet-years for the ocean. `minDepthM` excludes the
 * shelf (Seabed 2030 counts it separately; deep-water ships cannot survey it efficiently).
 */
export function oceanPlan(inputs, opts = {}) {
    const o = { ...DEFAULTS, minDepthM: 200, ...opts };
    const table = inputs.swathLaw.law[o.kHz];
    const rows = [];
    let days = 0, area = 0, heldArea = 0, heldDays = 0;
    for (const b of inputs.bands) {
        if (b.toM <= o.minDepthM) continue;
        const left = Math.max(0, b.oceanKm2 - b.measuredKm2), mid = (b.fromM + b.toM) / 2;
        const sr = swathRatio(table, mid), sw = sr.ratio * mid;
        const lm = lawnmower({ areaKm2: left, swathM: sw, overlap: o.overlap, speedKn: o.speedKn, transitShare: o.transitShare });
        rows.push({ fromM: b.fromM, toM: b.toM, unmeasuredKm2: left, swathM: sw, held: sr.held, ...lm });
        days += lm.days; area += left; if (sr.held) { heldArea += left; heldDays += lm.days; }
    }
    const shipYears = days / o.surveyDaysPerYear;
    return { assumptions: o, rows, unmeasuredKm2: area, heldShare: area > 0 ? heldArea / area : 0, shipDays: days, shipYears,
        heldShipYears: heldDays / o.surveyDaysPerYear, heldTimeShare: days > 0 ? heldDays / days : 0 };
}

// ── one line drawn on the globe ─────────────────────────────────────────────────────────────────────
function slerp(a, b, t) {
    const toV = (p) => [Math.cos(p.lat * D2R) * Math.cos(p.lon * D2R), Math.cos(p.lat * D2R) * Math.sin(p.lon * D2R), Math.sin(p.lat * D2R)];
    const A = toV(a), B = toV(b), dot = Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])), w = Math.acos(dot);
    if (w < 1e-12) return { lat: a.lat, lon: a.lon };
    const s = Math.sin(w), fa = Math.sin((1 - t) * w) / s, fb = Math.sin(t * w) / s;
    const v = [fa * A[0] + fb * B[0], fa * A[1] + fb * B[1], fa * A[2] + fb * B[2]];
    return { lat: Math.asin(v[2] / Math.hypot(...v)) / D2R, lon: Math.atan2(v[1], v[0]) / D2R };
}

/**
 * A survey line from a to b on the great circle: per ~stepKm segment the depth (world grid), the
 * swath (measured law), the area it sweeps and how much of it is NEW (the coverage grid's unmeasured
 * share where it passes). Land segments sweep nothing. Days at `speedKn`, no transit (it is one line).
 */
export function surveyLine(world, cov, a, b, { law, stepKm = 2, speedKn = DEFAULTS.speedKn } = {}) {
    const total = distanceKm(a.lat, a.lon, b.lat, b.lon), n = Math.max(1, Math.ceil(total / stepKm)), ds = total / n;
    const pts = [];
    let swept = 0, fresh = 0, oceanKm = 0, held = 0;
    for (let i = 0; i <= n; i++) {
        const p = slerp(a, b, i / n), depth = -worldElevationAt(world, p.lat, p.lon);
        const ocean = depth > 0, sr = ocean ? swathRatio(law, depth) : null, w = sr ? sr.ratio * depth : 0;
        const c = cov ? coverageAt(cov, p.lat, p.lon) : null, unmeasured = c && c.measured != null ? 1 - c.measured : (ocean ? 1 : 0);
        pts.push({ lat: p.lat, lon: p.lon, depth: ocean ? depth : null, swathM: w, unmeasured });
        if (i < n && ocean) {
            const wk = w / 1000;
            swept += wk * ds; fresh += wk * ds * unmeasured; oceanKm += ds; if (sr.held) held += ds;
        }
    }
    const hours = oceanKm / (speedKn * KNOT_KMH);
    return { lengthKm: total, oceanKm, sweptKm2: swept, newKm2: fresh, hours, days: hours / 24, heldKm: held, pts };
}

// ── a fleet over the years ──────────────────────────────────────────────────────────────────────────
/**
 * Measured share of the ocean against years for `fleet` = [{ platform, count }], working the bands
 * in `order` ('deep-first' — most area per day first, since swath grows with depth — or 'shallow-first').
 * Each year's ship-days go to the current band; area done = days × (km²/day of that band).
 */
export function fleetTimeline(inputs, fleet, { order = 'deep-first', overlap = DEFAULTS.overlap, transitShare = DEFAULTS.transitShare, minDepthM = 200, years = 60 } = {}) {
    const total = inputs.ocean.oceanKm2;
    let measured = inputs.ocean.measuredKm2;
    const bands = inputs.bands.map((b, idx) => ({ ...b, idx, left0: Math.max(0, b.oceanKm2 - b.measuredKm2), left: Math.max(0, b.oceanKm2 - b.measuredKm2) })).filter((b) => b.toM > minDepthM);
    if (order === 'deep-first') bands.sort((x, y) => y.fromM - x.fromM); else bands.sort((x, y) => x.fromM - y.fromM);
    // km² per survey-day for each platform type in each band
    const rate = (pl, b) => {
        const mid = (b.fromM + b.toM) / 2, sw = swathRatio(inputs.swathLaw.law[pl.law], mid).ratio * mid;
        return sw * (1 - overlap) / 1000 * pl.speedKn * KNOT_KMH * 24 / (1 + transitShare);
    };
    const doneShare = () => { const d = new Float64Array(inputs.bands.length); for (const b of bands) d[b.idx] = b.left0 > 0 ? 1 - b.left / b.left0 : 1; return d; };
    const series = [{ year: 0, fraction: measured / total, bandDone: doneShare() }];
    let bi = 0, doneYear = null;
    for (let y = 1; y <= years; y++) {
        // each platform type spends its days on the current band, carrying leftovers to the next
        for (const f of fleet) {
            const pl = PLATFORMS[f.platform]; if (!pl || !(f.count > 0)) continue;
            let days = f.count * pl.surveyDaysPerYear;
            while (days > 1e-9 && bi < bands.length) {
                const b = bands[bi], r = rate(pl, b), need = b.left / r;
                if (need <= days) { days -= need; measured += b.left; b.left = 0; bi++; }
                else { b.left -= days * r; measured += days * r; days = 0; }
            }
        }
        series.push({ year: y, fraction: Math.min(1, measured / total), bandDone: doneShare() });
        if (bi >= bands.length && doneYear == null) doneYear = y;
    }
    return { series, doneYear, order, minDepthM, fleet: fleet.map((f) => ({ ...f, ...PLATFORMS[f.platform] })) };
}

/**
 * Which coverage-grid cells a plan has surveyed by a year: every ocean cell deeper than `minDepthM`
 * gets its depth band (the same 250 m bands as the inputs) and, within the band, a rank by PRIORITY
 * (highest first). A cell counts as surveyed once its band's done share passes its rank — the ORDER
 * inside a band is this assumption, and the page says so. Returns { band: Int16Array, rank: Float32Array }.
 */
export function planOrder(cov, world, pf, bandM, minDepthM = 200) {
    const n = cov.nx * cov.ny, band = new Int16Array(n).fill(-1), rank = new Float32Array(n).fill(2);
    const lists = new Map();
    for (let j = 0; j < cov.ny; j++) {
        const lat = 90 - (j + 0.5) * cov.step;
        for (let i = 0; i < cov.nx; i++) {
            const k = j * cov.nx + i;
            if (cov.frac[k] === 255 || cov.frac[k] === 250) continue;
            const d = -worldElevationAt(world, lat, -180 + (i + 0.5) * cov.step);
            if (!(d > minDepthM)) continue;
            const b = Math.floor(d / bandM); band[k] = b;
            if (!lists.has(b)) lists.set(b, []);
            lists.get(b).push(k);
        }
    }
    for (const ks of lists.values()) {
        ks.sort((a, c) => (pf.field[c] || 0) - (pf.field[a] || 0) || a - c);
        // rank = the share of the band's UNMEASURED AREA ahead of the cell (area-weighted, as the done share is)
        const w = ks.map((k) => Math.cos((90 - (Math.floor(k / cov.nx) + 0.5) * cov.step) * D2R) * cov.share[k] / 250 * (1 - cov.frac[k] / 250));
        const tot = w.reduce((a, x) => a + x, 0) || 1;
        let acc = 0;
        for (let r = 0; r < ks.length; r++) { rank[ks[r]] = (acc + w[r] / 2) / tot; acc += w[r]; }
    }
    return { band, rank };
}

// ── where a ship would help most ────────────────────────────────────────────────────────────────────
/**
 * Priority of a cell: unmeasured share × gravity error (mGal) × depth (km). Deep water hides relief
 * from the satellites (continuation loses short wavelengths as e^{−kd}) and a noisy gravity field
 * hides more, so the predicted depth is least certain where both are large. A RANKING INDEX.
 */
export const priorityIndex = (unmeasured, gravErrMgal, depthKm) => (unmeasured > 0 && gravErrMgal > 0 && depthKm > 0) ? unmeasured * gravErrMgal * depthKm : 0;

/** Decode the 0.25° gravity-error grid (build-seafloor-survey-grav.py): mGal or null. */
export function decodeGravError(u8, nx = 1440, ny = 720) {
    if (u8.byteLength !== nx * ny) throw new Error(`gravity error grid: ${u8.byteLength} bytes for ${nx}×${ny}`);
    return { nx, ny, step: 180 / ny, q: u8, at(lat, lon) {
        const j = Math.min(ny - 1, Math.max(0, Math.floor((90 - lat) / this.step))), i = ((Math.floor((lon + 180) / this.step) % nx) + nx) % nx, v = u8[j * nx + i];
        return v === 255 ? null : v / 10;
    } };
}

/** The priority field on the coverage grid's cells (Float32, NaN = no ocean) and its 99th percentile for colouring. */
export function priorityField(cov, world, gerr) {
    const out = new Float32Array(cov.nx * cov.ny).fill(NaN), vals = [];
    for (let j = 0; j < cov.ny; j++) {
        const lat = 90 - (j + 0.5) * cov.step;
        for (let i = 0; i < cov.nx; i++) {
            const k = j * cov.nx + i, f = cov.frac[k];
            if (f === 255) continue;
            const lon = -180 + (i + 0.5) * cov.step, d = -worldElevationAt(world, lat, lon) / 1000, g = gerr.at(lat, lon);
            const v = g == null ? 0 : priorityIndex(1 - f / 250, g, d);
            out[k] = v; if (v > 0 && (k % 7 === 0)) vals.push(v);
        }
    }
    vals.sort((a, b) => a - b);
    return { field: out, p99: vals.length ? vals[Math.floor(0.99 * (vals.length - 1))] : 1 };
}

// colour ramp for the priority layer: one hue (warm), dark → bright, LINEAR to the 99th percentile (a √ stretch
// turned almost every unmeasured deep cell the same bright orange and hid the ranking)
const PRIO_LO = [24, 26, 38], PRIO_HI = [255, 196, 92];
export const PRIORITY_COLORS = Object.freeze({ lo: PRIO_LO, hi: PRIO_HI, land: [58, 60, 56] });
export function priorityTexture(cov, pf) {
    const out = new Uint8ClampedArray(cov.nx * cov.ny * 4);
    for (let k = 0; k < cov.nx * cov.ny; k++) {
        const v = pf.field[k], o = 4 * k;
        let c;
        if (Number.isNaN(v)) c = PRIORITY_COLORS.land;
        else { const t = Math.min(1, v / pf.p99); c = [0, 1, 2].map((q) => PRIO_LO[q] + (PRIO_HI[q] - PRIO_LO[q]) * t); }
        out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
    }
    return out;
}

export { R_EARTH_KM };

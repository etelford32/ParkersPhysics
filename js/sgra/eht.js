/**
 * eht.js — the model against the Event Horizon Telescope's own data (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * data/sgra/eht-2017.json (scripts/build-sgra-eht.py) holds 10-minute averages
 * of the calibrated 2017 visibilities. NOTHING here was used to fit the model.
 *
 * score.amp   rms of log10(|V| data / |V| model) over all baselines longer than
 *             MIN_BL, both sides floored at FLOOR_JY (noise + scattering
 *             speckle). Lower is better; 0.2 is a factor 1.6.
 * score.clo   rms difference of closure phases, degrees. 104° is what a random
 *             guess scores, and what a blank prediction scores on random data.
 *
 * The model is scored at ITS OWN brightness, with nothing left to adjust. The
 * CONTROLS get their best brightness and size, chosen on the very data they are
 * scored on, so they start ahead. They carry no black-hole physics: a Gaussian blob, a uniform disc and a
 * plain ring with a Gaussian blur. The page quotes them beside the model.
 */
import { MUAS_RAD } from './flow.js';
import { visibility, scatterFactor } from './observables.js';

export const FLOOR_JY = 0.03, MIN_BL = 0.1;
const G = (w) => (u, v) => Math.exp(-((Math.PI * w * MUAS_RAD * Math.hypot(u, v) * 1e9) ** 2) / (4 * Math.LN2));
const bess = (n, x) => { let y = 0; for (let k = 0; k < 60; k++) { const a = Math.PI * (k + 0.5) / 60; y += Math.cos(n * a - x * Math.sin(a)); } return y / 60; };
export const CONTROLS = Object.freeze({
    blob: { name: 'Fuzzy blob', make: ([w]) => G(w), grid: [[40, 45, 50, 55, 60, 65, 70, 75, 80]] },
    disc: { name: 'Flat disc', make: ([d]) => (u, v) => { const x = Math.PI * d * MUAS_RAD * Math.hypot(u, v) * 1e9; return x < 1e-6 ? 1 : 2 * bess(1, x) / x; }, grid: [[50, 55, 60, 65, 70, 75, 80, 85]] },
    ring: { name: 'Plain blurred ring', make: ([d, w]) => (u, v) => bess(0, Math.PI * d * MUAS_RAD * Math.hypot(u, v) * 1e9) * G(w)(u, v), grid: [[48, 50, 52, 54, 56, 58, 60, 62], [10, 14, 18, 22, 26]] },
});

export const rowsFor = (data, day) => ({ amp: data.amp.filter((r) => r[0] === day && Math.hypot(r[4], r[5]) > MIN_BL), clo: data.clo.filter((r) => r[0] === day) });
const FLUX = Array.from({ length: 121 }, (_, k) => 1 + 0.05 * k);

/** f(u, v) → visibility with unit total flux, real or [re, im], before scattering. */
export function scoreAmp(rows, f, fluxes = FLUX) {
    const m = rows.map((r) => { const q = f(r[4], r[5]); return (Array.isArray(q) ? Math.hypot(...q) : Math.abs(q)) * scatterFactor(r[4], r[5]); });
    let best = { rms: 9 }; for (const F of fluxes) { let s = 0; rows.forEach((r, i) => { s += Math.log10(Math.hypot(r[6], FLOOR_JY) / Math.hypot(F * m[i], FLOOR_JY)) ** 2; }); s = Math.sqrt(s / rows.length); if (s < best.rms) best = { rms: s, flux: F }; } return best;
}
export function scoreClo(rows, f) {
    let s = 0; const ph = (q) => (Array.isArray(q) ? Math.atan2(q[1], q[0]) : q < 0 ? Math.PI : 0);
    for (const r of rows) { const d = r[9] * Math.PI / 180 - ph(f(r[5], r[6])) - ph(f(r[7], r[8])) + ph(f(r[5] + r[7], r[6] + r[8])); s += Math.atan2(Math.sin(d), Math.cos(d)) ** 2; } return Math.sqrt(s / rows.length) * 180 / Math.PI;
}
export function bestControl(rows, key) {
    const c = CONTROLS[key]; let best = { rms: 9 }; const go = (i, p) => { if (i === c.grid.length) { const s = scoreAmp(rows.amp, c.make(p)); if (s.rms < best.rms) best = { ...s, p: [...p] }; return; } for (const x of c.grid[i]) go(i + 1, [...p, x]); }; go(0, []); return { ...best, clo: scoreClo(rows.clo, c.make(best.p)) };
}
/** A picture's visibility as a fast lookup: tabulated on a grid of (u, v) out to 9.5 Gλ. */
export function visTable(im, umax = 9.5, n = 77) {
    const T = new Float64Array(n * n * 2); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = visibility(im, (i / (n - 1) * 2 - 1) * umax, (j / (n - 1) * 2 - 1) * umax); T[(j * n + i) * 2] = q[0]; T[(j * n + i) * 2 + 1] = q[1]; }
    return (u, v) => { const x = (u / umax + 1) / 2 * (n - 1), y = (v / umax + 1) / 2 * (n - 1), i = Math.min(n - 2, Math.max(0, Math.floor(x))), j = Math.min(n - 2, Math.max(0, Math.floor(y))), a = x - i, b = y - j, o = (j * n + i) * 2, g = (k) => (T[o + k] * (1 - a) + T[o + 2 + k] * a) * (1 - b) + (T[o + 2 * n + k] * (1 - a) + T[o + 2 * n + 2 + k] * a) * b; return [g(0), g(1)]; };
}
/** The same picture turned so its up points at position angle pa (degrees east of north). */
export const turned = (f, pa) => { const c = Math.cos(pa * Math.PI / 180), s = Math.sin(pa * Math.PI / 180); return (u, v) => f(u * c - v * s, u * s + v * c); };

/** Model picture against one day: at a given direction, and at every other one. */
export function scoreModel(rows, im, pa, flux) {
    const T = visTable(im), at = (p) => { const f = turned(T, p); return { ...scoreAmp(rows.amp, f, [flux]), clo: scoreClo(rows.clo, f), pa: p }; }, all = []; for (let p = 0; p < 360; p += 15) all.push(at(p));
    const by = [...all].sort((a, b) => a.rms - b.rms), cl = all.map((q) => q.clo).sort((a, b) => a - b);
    return { here: at(pa), best: by[0], worst: by.at(-1), cloBest: cl[0], cloMedian: cl[12] };
}
/** Amplitude against baseline length for the chart: middle, lowest and highest over all directions, times flux, scattered. */
export function curve(f, flux, us) {
    return us.map((u) => { const a = []; for (let p = 0; p < 180; p += 10) { const x = u * Math.sin(p * Math.PI / 180), y = u * Math.cos(p * Math.PI / 180), q = f(x, y); a.push((Array.isArray(q) ? Math.hypot(...q) : Math.abs(q)) * scatterFactor(x, y) * flux); } a.sort((p, q) => p - q); return { u, lo: a[0], mid: (a[8] + a[9]) / 2, hi: a[17] }; });
}

/**
 * rain-scale.js — ONE colour scale for rain, forecast and observed, and NASA's rain picture read back
 * into mm/h. PURE. EARTHVIEW_VISUALS_PLAN.md Step 6.4.
 *
 * The scale is the radar convention (green, yellow, red, magenta) on a logarithmic axis: each doubling
 * of the rate is the same distance along the key. The forecast (our GFS run) and the satellites (NASA
 * IMERG, about 5½ hours old) go through this one table, so the two can be compared by eye.
 *
 * NASA publishes IMERG as a colour picture with its colour table; every colour stands for a rate
 * interval, for rain and for snow, so a pixel is turned back into mm/h exactly (js/ir-palette-data.js
 * IMERG_MMH, GENERATED). A transparent pixel is "under 0.1 mm/h OR not seen" — the picture does not say
 * which, and the page says so.
 */
import { IMERG_MMH } from './ir-palette-data.js';

export const MIN_MMH = 0.1, MAX_MMH = 64;
//            mm/h   colour (sRGB)     opacity
export const RAIN_STOPS = Object.freeze([
    [0.1, [126, 196, 168], 0.00], [0.2, [98, 188, 140], 0.42], [0.5, [46, 164, 96], 0.66], [1, [104, 190, 62], 0.78], [2, [232, 214, 62], 0.86],
    [4, [246, 160, 44], 0.90], [8, [232, 82, 40], 0.93], [16, [198, 28, 74], 0.95], [32, [188, 48, 172], 0.96], [64, [238, 176, 242], 0.97],
]);
const SPAN = Math.log2(MAX_MMH / MIN_MMH);
/** Place on the key, 0 … 1. */
export const rainPos = (mmh) => (mmh > 0 ? Math.min(1, Math.max(0, Math.log2(mmh / MIN_MMH) / SPAN)) : 0);
export const rainAt = (x) => MIN_MMH * 2 ** (x * SPAN);
/** [r, g, b (0–255), opacity] for a rate. */
export function rainColor(mmh) {
    const S = RAIN_STOPS; if (!(mmh > S[0][0])) return [...S[0][1], 0];
    let i = 0; while (i < S.length - 2 && mmh > S[i + 1][0]) i++;
    const [a, ca, oa] = S[i], [b, cb, ob] = S[i + 1], t = Math.min(1, Math.log2(mmh / a) / Math.log2(b / a));
    return [...ca.map((c, k) => c + (cb[k] - c) * t), oa + (ob - oa) * t];
}
/** The scale as `n` RGBA rows for a texture; `toScene` maps an sRGB triple (0–1) to what the shader must write. */
export function rainTable(n = 256, toScene = (c) => c) {
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { const [r, g, b, a] = rainColor(rainAt(i / (n - 1))); out.set([...toScene([r / 255, g / 255, b / 255]), a], i * 4); }
    return out;
}

// ── NASA IMERG ──────────────────────────────────────────────────────────────
export const IMERG = Object.freeze({ layer: 'IMERG_Precipitation_Rate_30min', stepMs: 30 * 60_000, firstTryMs: 4.5 * 3_600_000, tries: 12, w: 2048, h: 1024 });
export const imergUrl = (t, { w, h } = IMERG) => 'https://wvs.earthdata.nasa.gov/api/v1/snapshot?' + new URLSearchParams({
    REQUEST: 'GetSnapshot', LAYERS: IMERG.layer, CRS: 'EPSG:4326', TIME: new Date(t).toISOString().slice(0, 19) + 'Z', BBOX: '-90,-180,90,180', FORMAT: 'image/png', WIDTH: w, HEIGHT: h });
/** The half-hours to ask for, newest first: the one under the clock, or the newest that may exist. Empty for a future clock. */
export function imergTimes(t, now) {
    if (t > now + 3_600_000) return [];
    const at = Math.floor(Math.min(t, now - IMERG.firstTryMs) / IMERG.stepMs) * IMERG.stepMs;
    return Array.from({ length: t < now - IMERG.firstTryMs - IMERG.tries * IMERG.stepMs ? 1 : IMERG.tries }, (_, i) => at - i * IMERG.stepMs);
}
let table = null;
function lookup() {
    if (table) return table;
    table = new Map();
    for (let o = 0; o < IMERG_MMH.length; o += 4) table.set((IMERG_MMH[o] << 16) | (IMERG_MMH[o + 1] << 8) | IMERG_MMH[o + 2], IMERG_MMH[o + 3]);
    return table;
}
/** One pixel → mm/h, 0 under the picture's threshold; a colour not in the table (an error page, a resampled edge) → NaN. */
export function imergMmh(r, g, b, a = 255) { return a < 128 ? 0 : lookup().get((r << 16) | (g << 8) | b) ?? NaN; }
/**
 * RGBA pixels → one byte a pixel: 0 = nothing drawn, else 1 + 254 · place on the key. `wet` = share of
 * pixels with rain, `odd` = share whose colour is not in the table. A frame with no rain anywhere on
 * Earth is a time that is not published yet (the service answers 200 with a blank picture).
 */
export function decodeImerg(rgba) {
    const n = rgba.length / 4, code = new Uint8Array(n); let wet = 0, odd = 0;
    for (let k = 0; k < n; k++) {
        if (rgba[k * 4 + 3] < 128) continue;
        const v = imergMmh(rgba[k * 4], rgba[k * 4 + 1], rgba[k * 4 + 2]);
        if (Number.isNaN(v)) { odd++; continue; }
        wet++; code[k] = 1 + Math.round(254 * rainPos(v));
    }
    return { code, wet: wet / n, odd: odd / n };
}
export const usable = ({ wet, odd }) => wet > 0.002 && odd < wet * 0.05;
/** mm/h at a point from the coded picture (90° N first, 180° W first); 0 where nothing is drawn. */
export function sampleCode({ code, w, h }, lat, lon) {
    const x = Math.floor(((lon + 540) % 360) / 360 * w), y = Math.min(h - 1, Math.floor((90 - lat) / 180 * h)), c = code[y * w + Math.min(w - 1, x)];
    return c ? rainAt((c - 1) / 254) : 0;
}

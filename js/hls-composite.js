/**
 * hls-composite.js — the 30 m imagery tier: a cloud-free picture from recent
 * HLS looks (PURE: no DOM, no fetch, no ambient time).
 *
 * EARTHVIEW_TERRAIN_ZOOM_PLAN.md Phase 2. NASA's Harmonized Landsat Sentinel-2
 * product is served by GIBS as two DAILY layers at 31.25 m (matrix set
 * "31.25m", levels 0–11, 512-px PNG tiles of 288/2^z degrees — the same grid
 * js/earth-detail-inset.js draws VIIRS from):
 *
 *   HLS_S30_Nadir_BRDF_Adjusted_Reflectance   Sentinel-2A/B/C
 *   HLS_L30_Nadir_BRDF_Adjusted_Reflectance   Landsat 8/9
 *
 * Both are per-ACQUISITION swaths (read from GIBS's capabilities and from the
 * tiles themselves, 2026-12-21): a tile is fully transparent where no
 * satellite passed that day (a ~1.1 KB PNG), alpha is BINARY where one did,
 * and a look carries whatever clouds were there (a 2026-12-03 Front Range
 * look was a white sheet). One day's tile is therefore never the picture.
 *
 * What we draw is a MEDIAN over the newest looks, chosen per pixel: of the
 * valid samples, the one whose luminance is the lower median is kept WHOLE
 * (its own R, G, B — never a channel-wise median, which invents colours no
 * satellite saw). Clouds are the brightest thing in a stack and cloud shadows
 * the darkest, so the lower median drops both while ≥ half the looks are clear;
 * snow that is really there on most looks stays. A pixel with fewer than
 * MIN_LOOKS valid samples cannot reject a cloud and is left TRANSPARENT (the
 * coarser VIIRS window shows), never filled from one look.
 *
 * Measured on live tiles over the Front Range (level 10, 2026-11-11 → 12-19):
 * 26 non-empty looks in 40 days across both sensors; the 40-day median showed
 * no cloud where the newest single look was half cloud.
 */

export const HLS_MATRIX_SET = '31.25m';
export const HLS_MAX_LEVEL  = 11;
export const HLS_TILE_PX    = 512;
export const HLS_BASE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';

export const HLS_LAYERS = Object.freeze([
    Object.freeze({ id: 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance', sensor: 'Sentinel-2' }),
    Object.freeze({ id: 'HLS_L30_Nadir_BRDF_Adjusted_Reflectance', sensor: 'Landsat' }),
]);

/** How far back to look, how many looks to stack, and how many a pixel needs. */
export const HLS_LOOKBACK_DAYS = 45;
export const HLS_MAX_LOOKS     = 7;
export const HLS_MIN_LOOKS     = 3;
/** A probed look counts only if at least this share of its tile was imaged. */
export const HLS_MIN_LOOK_COVER = 0.05;

const DAY_MS = 86400e3;

function utcDay(ms) {
    return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Every (layer, date) worth probing, NEWEST FIRST. Today is skipped (a swath
 * layer's today is still being imaged — the VIIRS lesson, plan B1), and each
 * day lists Sentinel-2 before Landsat.
 *
 * @param {number} nowMs
 * @param {number} [lookbackDays]
 * @returns {{layerId:string, sensor:string, date:string}[]}
 */
export function candidateLooks(nowMs, lookbackDays = HLS_LOOKBACK_DAYS) {
    const out = [];
    for (let d = 1; d <= lookbackDays; d++) {
        const date = utcDay(nowMs - d * DAY_MS);
        for (const L of HLS_LAYERS) out.push({ layerId: L.id, sensor: L.sensor, date });
    }
    return out;
}

export function hlsTileUrl(layerId, date, z, row, col) {
    return `${HLS_BASE}/${layerId}/default/${date}/${HLS_MATRIX_SET}/${z}/${row}/${col}.png`;
}

/** Share of an RGBA buffer whose alpha marks an imaged pixel. */
export function validFraction(rgba) {
    let n = 0;
    const N = rgba.length >> 2;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 127) n++;
    return N ? n / N : 0;
}

/**
 * Per-pixel lower-median-by-luminance composite.
 *
 * @param {Uint8ClampedArray[]|Uint8Array[]} stack  RGBA buffers, same length,
 *   NOT premultiplied (canvas getImageData), newest first (ties keep the newer)
 * @param {object} [opts]
 * @param {number} [opts.minLooks=HLS_MIN_LOOKS]
 * @param {Uint8ClampedArray} [opts.out]  reused output buffer
 * @returns {{ data: Uint8ClampedArray, coverage: number, meanLooks: number }}
 *   data is RGBA with alpha 255 where composited, 0 elsewhere (rgb 0 there,
 *   so it is also valid premultiplied).
 */
export function medianComposite(stack, { minLooks = HLS_MIN_LOOKS, out = null } = {}) {
    const len = stack.length ? stack[0].length : 0;
    const data = out && out.length === len ? out : new Uint8ClampedArray(len);
    const K = stack.length;
    const lum = new Float64Array(K);
    const idx = new Int32Array(K);
    let covered = 0, looksSum = 0;
    for (let p = 0; p < len; p += 4) {
        let n = 0;
        for (let k = 0; k < K; k++) {
            const s = stack[k];
            if (s[p + 3] > 127) {
                // Rec.709 weights on the code values: only the ORDER matters.
                const y = 0.2126 * s[p] + 0.7152 * s[p + 1] + 0.0722 * s[p + 2];
                // insertion sort, stable (newer first on ties)
                let j = n;
                while (j > 0 && lum[j - 1] > y) { lum[j] = lum[j - 1]; idx[j] = idx[j - 1]; j--; }
                lum[j] = y; idx[j] = k; n++;
            }
        }
        if (n < minLooks) {
            data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0;
            continue;
        }
        const s = stack[idx[(n - 1) >> 1]];   // lower median
        data[p] = s[p]; data[p + 1] = s[p + 1]; data[p + 2] = s[p + 2]; data[p + 3] = 255;
        covered++; looksSum += n;
    }
    const N = len >> 2;
    return { data, coverage: N ? covered / N : 0, meanLooks: covered ? looksSum / covered : 0 };
}

/** The tile of a plan (js/earth-detail-inset.js planInset) holding a point. */
export function tileAt(plan, lat, lon) {
    const span = 288 / 2 ** plan.z;
    const row = Math.floor((90 - lat) / span);
    const across = Math.round(360 / span);
    let col = Math.floor((lon + 180) / span);
    col = ((col % across) + across) % across;
    return { row, col };
}

/** Text for the LOD readout: what the 30 m window is made of. */
export function describeLooks(looks) {
    if (!looks || !looks.length) return '';
    const dates = looks.map(l => l.date).sort();
    const sensors = [...new Set(looks.map(l => l.sensor))].join(' + ');
    const range = dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]} – ${dates[dates.length - 1]}`;
    return `median of ${looks.length} looks · ${range} · ${sensors} (HLS)`;
}

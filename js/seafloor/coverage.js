/**
 * coverage.js — how much of the sea floor has been MEASURED (SEA_FLOOR_EARTH_PLAN.md S2). PURE.
 *
 * Reads data/seafloor/coverage-world.bin.gz + coverage.json, both baked by
 * scripts/build-seafloor-srtm15.py from SRTM15+ V2.7's SOURCE-ID grid. A 15″ ocean cell is
 * MEASURED when SRTM15+ took its depth from a data set (a ship's multibeam swath, a single-beam
 * track, a chart, a compilation) instead of PREDICTING it from satellite gravity.
 *
 * The headline numbers are the bake's, computed on all 15″ cells with exact spherical areas.
 * This module re-derives them from the 0.125° grid (`areaStats`) — an IDENTITY the gate checks to
 * within the grid's 1/250 quantisation — and serves the globe's "What has been measured" layer.
 *
 * THE DEFINITION IS THE NUMBER: a coarser cell counts as measured if ANY sounding touched it, so the
 * same soundings give a larger share at 1′ and larger still at 5′. coverage.json carries all three;
 * the page prints all three and never quotes one without saying which.
 */

export const CLASSES = Object.freeze(['multibeam', 'single-beam track', 'charts & compilations', 'survey, type not stated', 'unlisted (added after V2.4)', 'lake']);

/** Decode the gunzipped 0.125° grid: three planes (measured share ×250, ocean share ×250, dominant class). */
export function decodeCoverage(meta, u8) {
    const n = meta.nx * meta.ny;
    if (u8.byteLength !== 3 * n) throw new Error(`coverage grid: ${u8.byteLength} bytes for ${meta.nx}×${meta.ny}×3`);
    return { nx: meta.nx, ny: meta.ny, step: meta.step_deg, frac: u8.subarray(0, n), share: u8.subarray(n, 2 * n), dom: u8.subarray(2 * n, 3 * n) };
}

/** The cell holding (lat, lon): { measured: 0..1 | null (no ocean), oceanShare: 0..1, cls: index | null }. */
export function coverageAt(cov, lat, lon) {
    const j = Math.min(cov.ny - 1, Math.max(0, Math.floor((90 - lat) / cov.step)));
    const i = ((Math.floor((lon + 180) / cov.step) % cov.nx) + cov.nx) % cov.nx;
    const k = j * cov.nx + i, f = cov.frac[k];
    return { measured: f === 255 ? null : f / 250, oceanShare: cov.share[k] / 250, cls: cov.dom[k] === 255 ? null : cov.dom[k] };
}

/** Exact spherical area of a cell row of the grid (relative: sin φ_n − sin φ_s). */
const rowWeight = (cov, j) => Math.sin((90 - j * cov.step) * Math.PI / 180) - Math.sin((90 - (j + 1) * cov.step) * Math.PI / 180);

/**
 * Area-weighted measured share of the ocean between two latitudes, from the grid:
 * Σ area · oceanShare · measured / Σ area · oceanShare. Re-derives the bake's 15″ numbers (gated).
 */
export function areaStats(cov, { latMin = -90, latMax = 90 } = {}) {
    let o = 0, m = 0;
    for (let j = 0; j < cov.ny; j++) {
        const latC = 90 - (j + 0.5) * cov.step;
        if (latC < latMin || latC > latMax) continue;
        const w = rowWeight(cov, j);
        for (let i = 0; i < cov.nx; i++) {
            const k = j * cov.nx + i, f = cov.frac[k];
            if (f === 255) continue;
            const s = cov.share[k] / 250 * w; o += s; m += s * f / 250;
        }
    }
    return { oceanWeight: o, fraction: o > 0 ? m / o : null };
}

/**
 * Colours for the globe's coverage layer: measured water lit by its source class, predicted water a
 * dark slate, land neutral. One validated categorical order (class index), never re-ordered by rank.
 */
// sea-floor.html's dataviz slots (--sf-s1 / s4 / s2 / s3, validated on #0b1120) + a neutral for 'unlisted'
export const CLASS_COLORS = Object.freeze([[57, 135, 229], [201, 133, 0], [217, 89, 38], [25, 158, 112], [170, 182, 204]]);
export const PREDICTED_COLOR = Object.freeze([20, 28, 44]);
/** Brightness of a cell with ANY measured 15″ cell in it; full colour = every ocean cell measured. */
export const MEASURED_FLOOR = 0.3;
export const LAND_COLOR = Object.freeze([58, 60, 56]);

/** RGBA texture of the grid (row 0 north): colour = class mixed with predicted by the measured share. */
export function coverageTexture(cov) {
    const out = new Uint8ClampedArray(cov.nx * cov.ny * 4);
    for (let k = 0; k < cov.nx * cov.ny; k++) {
        const f = cov.frac[k], o = k * 4;
        let c;
        if (f === 255) c = LAND_COLOR;
        else {
            const t = f / 250, cc = CLASS_COLORS[cov.dom[k]] || CLASS_COLORS[0], p = PREDICTED_COLOR;
            // LINEAR in the measured share, with a floor so a cell a single track crosses still shows
            // (a √ stretch read as 'most of the Pacific' for 13 %); disclosed in the legend
            const s = t > 0 ? MEASURED_FLOOR + (1 - MEASURED_FLOOR) * t : 0;
            c = [p[0] + (cc[0] - p[0]) * s, p[1] + (cc[1] - p[1]) * s, p[2] + (cc[2] - p[2]) * s];
        }
        out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
    }
    return out;
}

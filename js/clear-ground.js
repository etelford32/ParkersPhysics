/**
 * clear-ground.js — the ground between about 45° and 0.3° across, without
 * somebody else's clouds in it (EARTHVIEW_VISUALS_PLAN.md Step 5.3). PURE.
 *
 * It was one day's satellite photograph. Yesterday's clouds are in it, so two
 * different skies were drawn on top of each other: today's in 3-D over
 * yesterday's painted on the ground. Now it is NASA's 8-day surface
 * reflectance (VIIRS on NOAA-20, 500 m, true colour), which keeps the best look
 * of eight days, and of the last few of those the CLEAREST one per pixel.
 * It is therefore a ground of the last month or so — this winter's snow line and
 * browns, never last summer's green — and it is NOT a picture of today: smoke,
 * floods and snow of the last days are not in it, and the page says its dates.
 *
 * THE CLEAREST: the second darkest of four. The darkest is too often a cloud's
 * shadow. Where the second darkest is still white and at least CLEAR.jump times
 * the darkest, it is cloud left in (or snow that has gone since) and the darkest
 * is taken, unless that is too dark to be ground. Snow that lies in every look stays.
 *
 * OPEN SEA is not taken from here (CLEAR_GROUND_GLSL): over water the product is
 * noise and left-over cloud, and the page has a measured sea colour.
 */
export const CLEAR = Object.freeze({
    looks: 4, tryPeriods: 8,          // periods asked for, and how far back to look for them
    white: 95, jump: 1.6,             // darkest channel of a "white" pixel (0–255); how much brighter than the darkest look
    shadow: 24,                       // sum of the three channels below which a look is shadow or nothing
    noData: 6,
    sea: [0.03, 0.09], cloudOverSea: [0.05, 0.12],   // linear green / red over water: see CLEAR_GROUND_GLSL
    verified: false,
});

/** Start days (YYYY-MM-DD) of the newest 8-day periods that can be complete, newest first. Periods restart every 1 January. */
export function periodStarts(nowMs, n = CLEAR.tryPeriods) {
    const out = [], DAY = 86_400_000;
    let year = new Date(nowMs).getUTCFullYear();
    let k = Math.floor((nowMs - Date.UTC(year, 0, 1)) / DAY / 8);
    while (out.length < n) {
        if (k < 0) { year--; k = 45; }
        const start = Date.UTC(year, 0, 1) + k * 8 * DAY;
        const end = Math.min(start + 8 * DAY, Date.UTC(year + 1, 0, 1));
        if (end <= nowMs) out.push(new Date(start).toISOString().slice(0, 10));
        k--;
    }
    return out;
}

/**
 * The clearest look per pixel. @param {Array<Uint8ClampedArray>} looks RGBA, same size, newest first.
 * @returns {{ data: Uint8ClampedArray, coverage: number }} alpha 0 where no look has data.
 */
export function clearest(looks) {
    const n = looks[0].length, out = new Uint8ClampedArray(n), m = looks.length;
    const sum = new Int32Array(m), order = new Int32Array(m);
    let seen = 0;
    for (let o = 0; o < n; o += 4) {
        let c = 0;
        for (let k = 0; k < m; k++) {
            const p = looks[k], r = p[o], g = p[o + 1], b = p[o + 2];
            if (r <= CLEAR.noData && g <= CLEAR.noData && b <= CLEAR.noData) continue;
            const s = r + g + b;
            let i = c++;                                   // insertion sort, darkest first
            while (i > 0 && sum[i - 1] > s) { sum[i] = sum[i - 1]; order[i] = order[i - 1]; i--; }
            sum[i] = s; order[i] = k;
        }
        if (!c) continue;
        let i = (c - 1) >> 1;
        const p = looks[order[i]];
        if (i > 0 && Math.min(p[o], p[o + 1], p[o + 2]) > CLEAR.white && sum[i] > CLEAR.jump * sum[0]) {
            const d = looks[order[0]];
            if (sum[0] > CLEAR.shadow || (d[o + 2] > 8 && d[o + 2] > 2 * d[o])) i = 0;     // ground, or the dark blue of the sea
        }
        const q = looks[order[i]];
        out[o] = q[o]; out[o + 1] = q[o + 1]; out[o + 2] = q[o + 2]; out[o + 3] = 255;
        seen++;
    }
    return { data: out, coverage: seen / (n / 4) };
}

/** "clearest of 4 NASA pictures, 17 Nov to 18 Dec 2026": the readout's words for the periods drawn. */
export function describePeriods(starts) {
    const t = starts.map((s) => Date.parse(s)).sort((a, b) => a - b);
    const day = (ms, y) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
    const last = t[t.length - 1], end = Math.min(last + 7 * 86_400_000, Date.UTC(new Date(last).getUTCFullYear(), 11, 31));
    return `clearest of ${t.length} NASA 8-day picture${t.length > 1 ? 's' : ''}, ${day(t[0])} to ${day(end, true)}`;
}

/** GLSL: how much of this picture to leave out over water (0‥1), from its own LINEAR colour. A silty plume stays, a white pixel there is cloud. */
export const CLEAR_GROUND_GLSL = /* glsl */`
float clearSeaShare(vec3 c, float water) {
    float open  = 1.0 - smoothstep(${CLEAR.sea[0].toFixed(3)}, ${CLEAR.sea[1].toFixed(3)}, c.g);
    float cloud = smoothstep(${CLEAR.cloudOverSea[0].toFixed(3)}, ${CLEAR.cloudOverSea[1].toFixed(3)}, c.r);
    return water * max(open, cloud);
}
`;

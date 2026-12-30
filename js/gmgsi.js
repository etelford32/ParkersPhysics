/**
 * gmgsi.js — NOAA's hourly world composite (GMGSI): where it lies on the map,
 * and what its numbers mean. PURE; used by /api/imagery/gmgsi and the page.
 *
 * NOAA stitches GOES, Meteosat and Himawari into one picture an hour (public
 * bucket, ~8 km, 72.7° S–N). NASA's service, where the other clouds come from,
 * has no Meteosat, so this is the only fresh look at Africa, Europe and the
 * Indian Ocean. It fills those; it never replaces a satellite read directly.
 *
 * The codes are 0–255 and undocumented in the file ("0-255 Brightness
 * Temperature"). Infrared follows the classic weather-satellite enhancement
 * below: checked against GOES' own temperatures at the same minute
 * (2026-12-28), it agrees within about 3 K from 220 to 300 K. Visible is
 * √(reflectance × cos Sun angle), like the GOES picture beside it.
 */
export const COMPOSITE = Object.freeze({
    host: 'https://noaa-gmgsi-pds.s3.amazonaws.com',
    satLons: Object.freeze([-75.2, -137.2, 0, 45.5, 140.7]),   // GOES-19, GOES-18, Meteosat-10, Meteosat-9, Himawari-9
    missingCode: 245,       // at or above: no data (the coldest real cloud tops stay under ~235)
    edgeCells: 6,           // fades out over this many output cells beside a hole or the map's edge
    publishMin: 45,         // an hour's file is up ~40 min after the hour
    overPasses: 20,         // weight against a polar pass at the same place
    verified: false,
});

/** Infrared code → kelvin, 0 = nothing seen. */
export function compositeKelvin(code) {
    if (code <= 0 || code >= COMPOSITE.missingCode) return 0;
    return code <= 176 ? 330 - code / 2 : 418 - code;
}

/**
 * NOAA's grid: Mercator rows, even columns; the first column is the date line
 * again. Closed forms read off a file's own lat/lon tables (they agree to
 * 0.0001°), so those 2 × 60 MB are never read. A file of any other shape is refused.
 */
export const GRID = Object.freeze({
    w: 4999, h: 3000,
    lat: (row) => (Math.asin(Math.tanh(((107.941484 - 0.0720089612 * row) * Math.PI) / 180)) * 180) / Math.PI,
    lon: (col) => (col === 0 ? 180 : -180.000386 + 0.0720089572 * col),
});

/** The hours worth asking for, newest first: 'YYYY-MM-DDTHH'. An explicit instant gets only its own hour and the one before. */
export function compositeHours(baseMs, explicit = false) {
    const h = 3_600_000, first = Math.floor((baseMs - (explicit ? 0 : COMPOSITE.publishMin * 60_000)) / h);
    return (explicit ? [0, 1] : [0, 1, 2]).map((b) => new Date((first - b) * h).toISOString().slice(0, 13));
}
export const hourMs = (hour) => (/^\d{4}-\d\d-\d\dT\d\d$/.test(hour) ? Date.parse(`${hour}:00:00Z`) : NaN);
export const hourPrefix = (product, hour) => `GMGSI_${product}/${hour.replace(/[-T]/g, '/')}/`;

/**
 * NOAA's grid → a plain latitude/longitude picture, averaging what falls in
 * each cell. RGBA: R infrared code, G visible level, B how sure (0 = nothing
 * seen, fading in from holes and edges), A always 255 so no browser's canvas
 * can alter the rest.
 * @param {{lw:ArrayLike<number>, vis:ArrayLike<number>|null, lats:ArrayLike<number>, lons:ArrayLike<number>, w:number, h:number}} src
 *        `lats` one per source row, `lons` one per column
 */
export function regridComposite({ lw, vis, lats, lons, w, h }, W, H) {
    const n = W * H, sL = new Float32Array(n), sV = new Float32Array(n), c = new Uint16Array(n), bad = new Uint16Array(n);
    const col = new Int32Array(w);
    for (let i = 0; i < w; i++) col[i] = Math.min(W - 1, Math.max(0, Math.floor(((((lons[i] + 180) % 360 + 360) % 360) / 360) * W)));
    for (let j = 0; j < h; j++) {
        const row = Math.min(H - 1, Math.max(0, Math.floor(((90 - lats[j]) / 180) * H))) * W;
        for (let i = 0, p = j * w; i < w; i++, p++) {
            const o = row + col[i], v = lw[p];
            if (!(v > 0 && v < COMPOSITE.missingCode)) { bad[o]++; continue; }
            sL[o] += v; if (vis) sV[o] += Math.max(0, vis[p]); c[o]++;
        }
    }
    // Distance to the nearest cell nobody saw, in two sweeps.
    const far = COMPOSITE.edgeCells, d = new Float32Array(n);
    for (let i = 0; i < n; i++) d[i] = c[i] > bad[i] ? far : 0;
    const at = (x, y) => (y < 0 || y >= H ? 0 : d[y * W + ((x + W) % W)]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (d[i]) d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x + 1, y - 1) + 1.4, at(x - 1, y - 1) + 1.4);
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        if (d[i]) d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x - 1, y + 1) + 1.4, at(x + 1, y + 1) + 1.4);
    }
    const out = new Uint8ClampedArray(n * 4);
    let sure = 0;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
        out[o + 3] = 255;
        if (!d[i]) continue;
        out[o] = Math.round(sL[i] / c[i]); out[o + 1] = Math.round(sV[i] / c[i]); out[o + 2] = Math.round((255 * d[i]) / far);
        sure++;
    }
    return { rgba: out, coverage: sure / n };
}

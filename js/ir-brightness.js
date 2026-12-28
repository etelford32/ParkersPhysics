/**
 * ir-brightness.js — infrared picture → temperature → cloud. PURE.
 *
 * WHY IT EXISTS (2026-12-27). EarthView read cloud off the BRIGHTNESS of the
 * GIBS infrared pictures ("cold = bright"). Those pictures are colour-
 * enhanced: grey only down to −20 °C, then cyan, blue, green, yellow, red and
 * black. Read as brightness, a storm's coldest tops (blue, red, black) came
 * out as CLEAR SKY. NASA publishes the table behind the colours, so the pixel
 * is turned back into the temperature it stands for (js/ir-palette-data.js).
 *
 * A cold pixel is a cloud only if the ground under it is warmer. The
 * reference (`clearSkyGrid`) is the warm end of what the satellite itself saw
 * in each ~5.6° block, held to within REF.maxBelowK of the model's 2 m
 * temperature: that is what keeps a winter Siberia from reading as overcast
 * and a solid storm from becoming its own background.
 *
 * LIMITS. Infrared is nearly blind to cloud about as warm as the ground (low
 * stratus, fog, winter polar night). The constants in REF and CLOUD are
 * chosen by eye on real frames, not taken from a published cloud mask.
 */
import { ABI_IR, VIIRS_IR } from './ir-palette-data.js';

/** Which published table a GIBS layer is painted with (null = not infrared). */
export function irPaletteOf(layerId) {
    const id = String(layerId ?? '');
    if (/VIIRS_\w+_Brightness_Temp_BandI5/i.test(id)) return 'viirs';
    if (/Band13|Clean_Infrared/i.test(id)) return 'abi';
    return null;
}

// Colour → temperature, nearest table colour, memoised on 7 bits a channel.
// The band-13 table uses GREY twice: −20…+57 °C, and again near −75 °C inside
// the black of a storm's core. A lone grey pixel cannot say which it is, so
// grey is read as the warm one unless the pixel before it in the row was
// already colder than CORE_K — the only way into the second grey is through
// the reds and black around it. Without this rule, warm sea is speckled with
// single pixels of −75 °C cloud (seen on real frames).
const CORE_K = 212;
class PaletteLut {
    constructor(table, twoGreys) {
        this.t = table;
        this.warm = []; this.all = [];
        for (let o = 0; o < table.length; o += 4) {
            const [r, g, b, k] = table.subarray(o, o + 4);
            this.all.push(o);
            if (!(twoGreys && k < CORE_K && r === g && g === b && r > 4)) this.warm.push(o);
        }
        this.memo = [new Float32Array(1 << 21), twoGreys ? new Float32Array(1 << 21) : null];
    }
    kelvin(r, g, b, prevK) {
        const core = this.memo[1] && prevK < CORE_K ? 1 : 0;
        const key = ((r >> 1) << 14) | ((g >> 1) << 7) | (b >> 1);
        let k = this.memo[core][key];                    // 0 = not looked up yet
        if (k === 0) {
            const t = this.t;
            let best = Infinity;
            // Inside a core a warm colour needs a clearly better match to win.
            for (const o of core ? this.all : this.warm) {
                const dr = t[o] - r, dg = t[o + 1] - g, db = t[o + 2] - b;
                const d = dr * dr + dg * dg + db * db + (core && t[o + 3] > 240 ? 400 : 0);
                if (d < best) { best = d; k = t[o + 3]; }
            }
            this.memo[core][key] = k;
        }
        return k;
    }
}
const _luts = {};
/** Brightness temperature (K) of one pixel; `prevK` is its neighbour's, already decoded. */
export function brightnessTempK(palette, r, g, b, prevK = 300) {
    const lut = _luts[palette] ??= new PaletteLut(palette === 'viirs' ? VIIRS_IR : ABI_IR, palette !== 'viirs');
    return lut.kelvin(r, g, b, prevK);
}

/**
 * One picture row → kelvin, 0 where the satellite saw nothing (transparent;
 * VIIRS also paints no-data opaque black).
 */
export function decodeRow(palette, rgba, width, j, out) {
    let o = j * width * 4, k = 300;
    for (let i = 0; i < width; i++, o += 4) {
        const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
        if (rgba[o + 3] < 8 || (palette === 'viirs' && r + g + b < 6)) { out[i] = 0; k = 300; continue; }
        out[i] = k = brightnessTempK(palette, r, g, b, k);
    }
    return out;
}

/** A bad scan line: this far from BOTH the rows beside it, for this many pixels running. */
export const SCAN_LINE = Object.freeze({ jumpK: 15, run: 12, bridge: 3 });
/** A pinhole: one pixel this much warmer than all four beside it. */
const PINHOLE_K = 8;

/**
 * Mend scan lines the instrument dropped. GOES-East frames carry single rows,
 * up to ~100 pixels long, that agree with neither the row above nor the one
 * below (seen 2026-12-27: two straight white lines over Paraguay). `out` gets
 * `cur` with such runs replaced by the mean of its neighbours; a storm cell one
 * row high is shorter than `run` and is left alone.
 *
 * Also fills PINHOLES: where the picture was resampled across two table
 * colours the blend can match a much warmer one, a one-pixel clear dot inside
 * solid cloud. Only warm dots: a lone cold pixel can be a real storm.
 */
export function mendRow(above, cur, below, out) {
    out.set(cur);
    if (!above || !below) return out;
    const { jumpK, run, bridge } = SCAN_LINE, w = cur.length;
    let from = -1, last = -1, n = 0;
    for (let i = 0; i <= w; i++) {
        const a = i < w ? above[i] : 0, b = i < w ? below[i] : 0, c = i < w ? cur[i] : 0;
        const bad = a > 0 && b > 0 && c > 0
            && ((c < a - jumpK && c < b - jumpK) || (c > a + jumpK && c > b + jumpK));
        if (bad) { if (from < 0) { from = i; n = 0; } last = i; n++; }
        else if (from >= 0 && (i === w || i - last > bridge)) {
            if (n >= run) for (let q = from; q <= last; q++) if (above[q] > 0 && below[q] > 0) out[q] = (above[q] + below[q]) / 2;
            from = -1;
        }
    }
    for (let i = 1; i < w - 1; i++) {
        const l = cur[i - 1], r = cur[i + 1], a = above[i], b = below[i];
        if (l > 0 && r > 0 && a > 0 && b > 0 && cur[i] > PINHOLE_K + Math.max(l, r, a, b)) out[i] = (l + r + a + b) / 4;
    }
    return out;
}

// ── The clear-sky reference ─────────────────────────────────────────────────
export const REF = Object.freeze({
    cols: 64, rows: 32,      // 5.6° blocks
    warmShare: 0.90,         // the block's 90th-percentile temperature …
    offsetK: 2,              // … is compared with 2 m temperature less the air's own absorption
    maxBelowK: 9,            // a block colder than this under the 2 m temperature is all cloud
    maxAboveK: 6,            // sunlit ground runs hotter than the air over it
    fallbackMaxBelowK: 22,   // the band when only the climatology below is on hand
    verified: false,
});

/** Zonal clear-sky temperature (K) by latitude and season — used only with no 2 m field. */
export function climatologyK(latDeg, whenMs) {
    const day = (whenMs / 86_400_000) % 365.25;
    const sunLat = 23.4 * Math.sin((2 * Math.PI * (day - 80)) / 365.25);
    const s = Math.sin(((latDeg - 0.45 * sunLat) * Math.PI) / 180);
    return 301 - 52 * s * s - (latDeg < -65 ? 12 : 0);
}

/**
 * @param {(cb:(lat:number, lon:number, kelvin:number)=>void)=>void} forEachPixel  the observed field
 * @param {object} o
 * @param {((lat:number, lon:number)=>number|null)|null} o.surfaceK  2 m temperature, K
 * @param {number} o.whenMs
 * @returns {{cols:number, rows:number, k:Float32Array, basis:'2m'|'climatology'}}  row 0 = north
 */
export function clearSkyGrid(forEachPixel, { surfaceK = null, whenMs = 0 } = {}) {
    const { cols, rows } = REF, n = cols * rows;
    const T0 = 180, BINS = 160;                          // 1 K bins, 180–340 K
    const hist = new Uint32Array(n * BINS), count = new Uint32Array(n);
    forEachPixel((lat, lon, k) => {
        const i = Math.min(rows - 1, Math.max(0, ((90 - lat) / 180 * rows) | 0)) * cols
            + ((((lon + 180) / 360 * cols) | 0) % cols + cols) % cols;
        hist[i * BINS + Math.min(BINS - 1, Math.max(0, (k - T0) | 0))]++;
        count[i]++;
    });
    const raw = new Float32Array(n);
    for (let j = 0; j < rows; j++) for (let c = 0; c < cols; c++) {
        const i = j * cols + c, lat = 90 - (j + 0.5) * 180 / rows, lon = -180 + (c + 0.5) * 360 / cols;
        const s = surfaceK?.(lat, lon);
        const have = Number.isFinite(s);
        const base = (have ? s : climatologyK(lat, whenMs)) - REF.offsetK;
        const below = have ? REF.maxBelowK : REF.fallbackMaxBelowK;
        let warm = base;
        if (count[i] > 0) {
            let need = count[i] * (1 - REF.warmShare), b = BINS - 1;
            while (b > 0 && (need -= hist[i * BINS + b]) > 0) b--;
            warm = T0 + b + 0.5;
        }
        raw[i] = Math.min(base + REF.maxAboveK, Math.max(base - below, warm));
    }
    // One 3×3 pass: a block boundary must not show as an edge in the cloud.
    const k = new Float32Array(n);
    for (let j = 0; j < rows; j++) for (let c = 0; c < cols; c++) {
        let s = 0, w = 0;
        for (let dj = -1; dj <= 1; dj++) for (let dc = -1; dc <= 1; dc++) {
            const jj = j + dj;
            if (jj < 0 || jj >= rows) continue;
            const g = (dj ? 1 : 2) * (dc ? 1 : 2);
            s += g * raw[jj * cols + (c + dc + cols) % cols]; w += g;
        }
        k[j * cols + c] = s / w;
    }
    return { cols, rows, k, basis: surfaceK ? '2m' : 'climatology' };
}

/** The reference at a point: bilinear, longitude wraps, latitude clamps. */
export function clearSkyAt(grid, lat, lon) {
    const { cols, rows, k } = grid;
    const x = (lon + 180) / 360 * cols - 0.5, y = Math.min(rows - 1, Math.max(0, (90 - lat) / 180 * rows - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const a = ((x0 % cols) + cols) % cols, b = (a + 1) % cols, r0 = y0 * cols, r1 = Math.min(rows - 1, y0 + 1) * cols;
    return (k[r0 + a] * (1 - fx) + k[r0 + b] * fx) * (1 - fy) + (k[r1 + a] * (1 - fx) + k[r1 + b] * fx) * fy;
}

// ── Contrast → cloudiness ───────────────────────────────────────────────────
export const CLOUD = Object.freeze({ clearK: 3, scaleK: 13, verified: false });
/** 0 at the ground's own temperature, 0.5 about 12 K colder, → 1 for deep cold tops. */
export function cloudinessFromContrast(refK, btK) {
    const d = refK - btK - CLOUD.clearK;
    return d <= 0 ? 0 : 1 - Math.exp(-d / CLOUD.scaleK);
}

// ── Polar-orbiter passes ────────────────────────────────────────────────────
// GIBS publishes VIIRS as daily DAY and NIGHT composites. The orbit is Sun-
// synchronous, so when a longitude was seen follows from the composite's date
// and the equator-crossing time alone.
export const PASS_LOCAL_H = Object.freeze({ day: 13.5, night: 1.5 });
/**
 * When (UTC ms) a composite dated `isoDate` saw longitude `lon`. Near the poles
 * neighbouring orbits overlap and a longitude is seen many times a day, so a
 * LIVE composite can hold pixels this formula puts in the future. They exist,
 * so they were seen: they are dated half-way through the day so far.
 */
export function passTimeMs(isoDate, half, lon, liveMs = null) {
    let h = PASS_LOCAL_H[half] - lon / 15;
    h = ((h % 24) + 24) % 24;
    const start = Date.parse(`${isoDate}T00:00:00Z`), t = start + h * 3_600_000;
    return liveMs != null && t > liveMs ? (start + liveMs) / 2 : t;
}

/**
 * Weight of a look against the other looks at the same pixel: recent ones win
 * (e-folding 4 h, passes are ~12 h apart), and a pass fades in over its first
 * hour so the line where today's pass has got to is not an edge in the cloud.
 * A look from after `baseMs` counts only where there is nothing else.
 */
export function lookWeight(seenMs, baseMs) {
    const ageH = (baseMs - seenMs) / 3_600_000;
    if (!(ageH > 0)) return 1e-6;
    const r = Math.min(1, ageH);
    return Math.max(1e-6, r * r * (3 - 2 * r) * Math.exp(-ageH / 4));
}

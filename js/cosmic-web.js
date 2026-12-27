/**
 * cosmic-web.js — the real cosmic web (cosmic-web.html, and the real galaxies
 * in the Universe view of galactic-map.html)
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE: no DOM, no three.js, no fetch, no clock. js/cosmic-web-stage.js draws
 * what this returns and js/cosmic-web-page.js prints it; neither computes a
 * number of its own.
 *
 * THE DATA is DESI Data Release 1 (data/cosmic-web/, written only by
 * scripts/build-cosmic-web.py — its header says what each file is). Every point
 * is one galaxy or quasar whose distance was measured from its own spectrum.
 *
 * ONE LINEAR RULER. The galaxy map's scale is logarithmic near us, which
 * squeezes the web into a shell: no filament survives. Here 1 unit = 1 million
 * light-years everywhere, as things are NOW (comoving, js/cosmology.js).
 *
 * THE FRAME: J2000 equatorial, drawn +Y = north. (x, y, z) = ρcos α, height,
 * −ρ sin α: a rotation, not a mirror (the gate pins the determinant; a mirrored
 * sky looks just as good and is wrong).
 *
 * THE SCRAMBLE is the control, and a button on the page. Every galaxy trades its
 * distance with another picked at random. The number at each distance and the
 * number in each direction stay EXACTLY as measured; only the pairing is lost,
 * and the web goes with it. So the web is in the data, not in the drawing.
 */
import { comovingGly, lookbackGyr, ageGyr, EVENT_HORIZON_GLY, Z_LAST_SCATTERING } from './cosmology.js';
import { equatorialToGalactic } from './skyview/galactic-frame.js';

const D2R = Math.PI / 180;

/** Fixed order; colours validated on the page's ground (see STAGE note there). */
export const SAMPLES = Object.freeze([
    { id: 'BGS', name: 'Nearer galaxies', what: 'an ordinary bright galaxy', color: '#c98500' },
    { id: 'LRG', name: 'Big red galaxies', what: 'a massive red galaxy, its star-making mostly over', color: '#e34948' },
    { id: 'ELG', name: 'Star-forming galaxies', what: 'a young galaxy making stars fast', color: '#3987e5' },
    { id: 'QSO', name: 'Quasars', what: 'a quasar: a black hole swallowing gas in a galaxy’s heart', color: '#199e70' },
]);
const SAMPLE_INDEX = Object.fromEntries(SAMPLES.map((s, i) => [s.id, i]));

// ── distance ────────────────────────────────────────────────────────────────
const TABLE = (() => {                      // 0 … 4 in z; exact at each node
    const n = 1600, d = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) d[i] = comovingGly(4 * (i / n) ** 2) * 1000;
    return { n, d };
})();
/** Redshift → distance today, millions of light-years (0 ≤ z ≤ 4). */
export function distanceMly(z) {
    const i = Math.min(TABLE.n - 1, Math.floor(Math.sqrt(z / 4) * TABLE.n)), node = (k) => 4 * (k / TABLE.n) ** 2;
    return TABLE.d[i] + (TABLE.d[i + 1] - TABLE.d[i]) * (z - node(i)) / (node(i + 1) - node(i));
}

// ── decoding ────────────────────────────────────────────────────────────────
/** gunzip only when the bytes really are gzip: a host may have undone it already. */
export async function gunzip(u8) {
    if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

function column(u8, at, n, bytes, lo, hi) {
    const out = new Float64Array(n), k = (hi - lo) / (2 ** (8 * bytes) - 1);
    for (let b = 0; b < bytes; b++) {
        const p = at + b * n;
        for (let i = 0; i < n; i++) out[i] = out[i] * 256 + u8[p + i];
    }
    for (let i = 0; i < n; i++) out[i] = lo + out[i] * k;
    return out;
}

/**
 * One galaxy file → columns.
 * @param u8    the un-gzipped bytes
 * @param meta  its entry in index.json `files`
 * @returns {{ n, ra, dec, z, r, sample, colour, crowd, halfMly }}  r in Mly;
 *   colour and crowd are null where the bake did not measure them.
 */
export function decodeGalaxies(u8, meta) {
    const n = meta.sections.reduce((s, x) => s + x.n, 0);
    const per = 8 + (meta.measured ? 2 : 0);
    if (u8.length !== n * per) throw new Error(`cosmic-web: ${u8.length} bytes for ${n} galaxies`);
    const g = {
        n, halfMly: meta.halfMly ?? null,
        ra: new Float64Array(n), dec: new Float64Array(n), z: new Float64Array(n), r: new Float32Array(n),
        sample: new Uint8Array(n),
        colour: meta.measured ? new Uint8Array(n) : null, crowd: meta.measured ? new Uint8Array(n) : null,
    };
    let at = 0;
    for (const s of meta.sections) {
        const p = s.offset, m = s.n;
        g.ra.set(column(u8, p, m, 3, 0, 360), at);
        g.dec.set(column(u8, p + 3 * m, m, 3, -90, 90), at);
        g.z.set(column(u8, p + 6 * m, m, 2, 0, meta.zMax), at);
        g.sample.fill(SAMPLE_INDEX[s.sample] ?? 255, at, at + m);
        if (meta.measured) {
            g.colour.set(u8.subarray(p + 8 * m, p + 9 * m), at);
            g.crowd.set(u8.subarray(p + 9 * m, p + 10 * m), at);
        }
        at += m;
    }
    for (let i = 0; i < n; i++) g.r[i] = distanceMly(g.z[i]);
    return g;
}

/** DESIVAST's void spheres: { n, ra, dec, r, radius } (Mly). */
export function decodeVoids(u8, meta) {
    const n = meta.n;
    if (u8.length !== 8 * n) throw new Error('cosmic-web: void file length');
    const z = column(u8, 4 * n, n, 2, 0, meta.zMax);
    return {
        n, ra: column(u8, 0, n, 2, 0, 360), dec: column(u8, 2 * n, n, 2, -90, 90),
        r: Float64Array.from(z, distanceMly), radius: column(u8, 6 * n, n, 2, 0, meta.radiusMaxMly),
    };
}

// ── places ──────────────────────────────────────────────────────────────────
/** RA, Dec (degrees) and distance → [x, y, z] in the page's frame. */
export function place(raDeg, decDeg, r) {
    const c = Math.cos(decDeg * D2R) * r, a = raDeg * D2R;
    return [c * Math.cos(a), Math.sin(decDeg * D2R) * r, -c * Math.sin(a)];
}

/**
 * What the shader is given per galaxy: RA (radians), `keep`, distance, swapped
 * distance. `keep` is what a swap leaves alone: in the sheet the HEIGHT above
 * the plane, so nobody is thrown out of the sheet; in the 3-D volume sin(dec),
 * i.e. the direction. `pointAt` is the same rule on the CPU.
 */
export function drawColumns(g, rSwapped) {
    const out = new Float32Array(g.n * 4), sheet = g.halfMly != null;
    for (let i = 0; i < g.n; i++) {
        const s = Math.sin(g.dec[i] * D2R);
        out[4 * i] = g.ra[i] * D2R;
        out[4 * i + 1] = sheet ? s * g.r[i] : s;
        out[4 * i + 2] = g.r[i];
        out[4 * i + 3] = rSwapped[i];
    }
    return out;
}
export function pointAt(col, i, mix, sheet) {
    const a = col[4 * i], keep = col[4 * i + 1], r = col[4 * i + 2] + (col[4 * i + 3] - col[4 * i + 2]) * mix;
    const y = sheet ? keep : keep * r, rho = Math.sqrt(Math.max(0, r * r - y * y));
    return [rho * Math.cos(a), y, -rho * Math.sin(a)];
}

/** Seeded generator (mulberry32): the same scramble every visit. */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
/** Distances permuted among galaxies of the same sample. */
export function scramble(g, seed = 1) {
    const out = Float32Array.from(g.r), rand = rng(seed);
    for (let a = 0; a < g.n;) {
        let b = a;
        while (b < g.n && g.sample[b] === g.sample[a]) b++;
        for (let i = b - 1; i > a; i--) {
            const j = a + Math.floor(rand() * (i - a + 1)), t = out[i];
            out[i] = out[j]; out[j] = t;
        }
        a = b;
    }
    return out;
}

/** Every position as one flat array, true (mix 0) or scrambled (mix 1). */
export function positions(g, col, mix = 0) {
    const out = new Float32Array(g.n * 3), sheet = g.halfMly != null;
    for (let i = 0; i < g.n; i++) out.set(pointAt(col, i, mix, sheet), 3 * i);
    return out;
}

// ── measurements ────────────────────────────────────────────────────────────
/** A cell list over flat xyz positions; `within(p, R)` counts points (R ≤ cell). */
export function cellList(pos, cell) {
    const n = pos.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) { const k = i % 3; if (pos[i] < lo[k]) lo[k] = pos[i]; if (pos[i] > hi[k]) hi[k] = pos[i]; }
    const dim = lo.map((a, k) => Math.floor((hi[k] - a) / cell) + 1);
    if (dim[0] * dim[1] * dim[2] > 6e7) throw new Error('cosmic-web: cell list too large');
    const start = new Int32Array(dim[0] * dim[1] * dim[2] + 1), of = new Int32Array(n), order = new Int32Array(n);
    const ix = (v, k) => Math.floor((v - lo[k]) / cell);
    for (let i = 0; i < n; i++) {
        of[i] = (ix(pos[3 * i], 0) * dim[1] + ix(pos[3 * i + 1], 1)) * dim[2] + ix(pos[3 * i + 2], 2);
        start[of[i] + 1]++;
    }
    for (let c = 1; c < start.length; c++) start[c] += start[c - 1];
    const fill = start.slice();
    for (let i = 0; i < n; i++) order[fill[of[i]]++] = i;
    return {
        within(px, py, pz, R) {
            if (R > cell) throw new Error('cosmic-web: radius larger than the cell');
            const c = [ix(px, 0), ix(py, 1), ix(pz, 2)];
            let m = 0;
            for (let a = Math.max(0, c[0] - 1); a <= Math.min(dim[0] - 1, c[0] + 1); a++) {
                for (let b = Math.max(0, c[1] - 1); b <= Math.min(dim[1] - 1, c[1] + 1); b++) {
                    const row = (a * dim[1] + b) * dim[2];
                    const s = start[row + Math.min(dim[2], Math.max(0, c[2] - 1))], e = start[row + Math.min(dim[2], Math.max(0, c[2] + 2))];
                    for (let q = s; q < e; q++) {
                        const j = 3 * order[q], dx = pos[j] - px, dy = pos[j + 1] - py, dz = pos[j + 2] - pz;
                        if (dx * dx + dy * dy + dz * dz < R * R) m++;
                    }
                }
            }
            return m;
        },
    };
}

/** Mean number of OTHER galaxies within R of a galaxy that passes `test(i)`. */
export function meanNeighbours(pos, R, test, list = cellList(pos, R)) {
    let sum = 0, m = 0;
    for (let i = 0; i < pos.length / 3; i++) {
        if (!test(i)) continue;
        sum += list.within(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], R) - 1;
        m++;
    }
    return m ? sum / m : NaN;
}

/** Colour relative to the red sequence at the galaxy's redshift (magnitudes). */
export const colourOf = (byte, c) => c.min + c.span * byte / 255;
export const isRed = (byte, c) => colourOf(byte, c) > c.redAbove;

// ── what is NOT there ───────────────────────────────────────────────────────
/**
 * Directions round the equator with no galaxies in the sheet. Where the gap
 * holds the band of the Milky Way the reason is dust and stars in front; the
 * rest is sky DESI had not reached in its first year. Never "empty space".
 */
export function unseen(index) {
    return index.coverage.gapsRaDeg.map(([a, b]) => {
        const w = (b - a + 360) % 360;
        const s0 = Math.sign(equatorialToGalactic(a, 0).bDeg), s1 = Math.sign(equatorialToGalactic((a + w) % 360, 0).bDeg);
        const milkyWay = s0 !== s1;
        return { fromRa: a, widthDeg: w, milkyWay, label: milkyWay ? 'Hidden behind the Milky Way' : 'Not observed yet' };
    });
}

/** Distance rings for a view that reaches `maxMly`: distance, look-back, label. */
export function rings(maxMly) {
    const step = [500, 1000, 2000, 5000, 10000].find((s) => maxMly / s <= 6) ?? 10000;
    const out = [];
    for (let d = step; d <= maxMly; d += step) {
        const z = redshiftAt(d);
        out.push({ mly: d, z, label: `${d / 1000} billion light-years`, sub: z == null ? '' : `light left ${lookbackGyr(z).toFixed(1)} billion years ago` });
    }
    return out;
}
/** Inverse of the distance law, by bisection; null past z = 1100. */
export function redshiftAt(mly) {
    let a = 0, b = Z_LAST_SCATTERING;
    if (mly > comovingGly(b) * 1000) return null;
    for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (comovingGly(m) * 1000 < mly) a = m; else b = m; }
    return (a + b) / 2;
}

/** The two limits drawn in the widest view. */
export const EDGES = Object.freeze([
    {
        id: 'reach', mly: EVENT_HORIZON_GLY * 1000, name: 'Out of reach beyond here',
        text: 'Light we send today never arrives at anything farther than this. We still see what lies beyond, as it was long ago.',
    },
    {
        id: 'cmb', mly: comovingGly(Z_LAST_SCATTERING) * 1000, name: 'The oldest light',
        text: 'The cosmic microwave background, set free 370,000 years after the Big Bang. Nothing farther can be seen with light: before that, the universe was fog.',
    },
]);

// ── the card ────────────────────────────────────────────────────────────────
const big = (mly) => (mly < 1000 ? `${Math.round(mly).toLocaleString('en-US')} million light-years` : `${(mly / 1000).toFixed(2)} billion light-years`);
const years = (gyr) => (gyr < 1 ? `${Math.round(gyr * 1000).toLocaleString('en-US')} million years` : `${gyr.toFixed(2)} billion years`);
export const formatMly = big;

/** One galaxy, in words. `index` supplies the colour calibration. */
export function describe(g, i, index) {
    const s = SAMPLES[g.sample[i]], z = g.z[i], rows = [
        ['Where it is now', big(g.r[i])],
        ['Its light travelled', years(lookbackGyr(z))],
        ['Universe was then', `${ageGyr(z).toFixed(1)} billion years old`],
    ];
    if (g.colour) rows.push(['Colour', isRed(g.colour[i], index.colour) ? 'Red for its distance: mostly old stars' : 'Blue for its distance: still making stars']);
    if (g.crowd) {
        const p = Math.round(g.crowd[i] / 255 * 100);
        rows.push(['Surroundings', p >= 50 ? `More crowded than ${Math.min(99, p)}% of galaxies this far away` : `Emptier than ${Math.min(99, 100 - p)}% of galaxies this far away`]);
    }
    rows.push(['Redshift', `z = ${z.toFixed(4)}`], ['RA / Dec (J2000)', `${g.ra[i].toFixed(4)}°  ${g.dec[i] < 0 ? '−' : '+'}${Math.abs(g.dec[i]).toFixed(4)}°`]);
    return { title: s.id === 'QSO' ? 'A quasar' : 'A real galaxy', what: s.what, rows, photo: photoOf(g.ra[i], g.dec[i], z) };
}

const PHOTO_PX = 256, PHOTO_FINEST = 0.1;
/**
 * The Legacy Surveys' own picture of that spot — the images DESI chose its
 * targets from. Framed 400,000 ly wide at the galaxy's distance, but never finer
 * than 0.1″ a pixel: the camera's own pixels are 0.262″, so a distant galaxy is
 * the survey's image enlarged. (Held at 0.262″ it was a speck nobody could find.
 * Checked on 42 real cutouts, 2026-12-27: the galaxy is in the centre; past
 * z ~ 1 a few are barely above the noise.)
 */
export function photoOf(raDeg, decDeg, z) {
    const angular = 0.4 / (distanceMly(z) / (1 + z)) / D2R * 3600;   // arcsec across 0.4 Mly
    const scale = Math.max(PHOTO_FINEST, Math.min(6, angular / PHOTO_PX));
    const at = `ra=${raDeg.toFixed(5)}&dec=${decDeg.toFixed(5)}&layer=ls-dr9`;
    return {
        img: `https://www.legacysurvey.org/viewer/cutout.jpg?${at}&size=${PHOTO_PX}&pixscale=${scale.toFixed(3)}`,
        page: `https://www.legacysurvey.org/viewer?${at}&zoom=15`,
        widthLy: Math.round(scale * PHOTO_PX / 3600 * D2R * distanceMly(z) / (1 + z) * 1e6),
    };
}

// ── picking ─────────────────────────────────────────────────────────────────
/**
 * The galaxy drawn nearest a pixel, or −1. In PIXELS, because the dots are:
 * `m` is projection × view (column-major), `ok(i)` drops hidden ones.
 */
export function pick(pos, m, width, height, px, py, radius, ok = () => true) {
    let best = -1, bd = radius * radius;
    for (let i = 0; i < pos.length / 3; i++) {
        const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w <= 0) continue;
        const dx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * width / 2 - px;
        if (dx * dx > bd) continue;
        const dy = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * height / 2 - py;
        const d = dx * dx + dy * dy;
        if (d < bd && ok(i)) { bd = d; best = i; }
    }
    return best;
}

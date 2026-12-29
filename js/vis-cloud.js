/**
 * vis-cloud.js — visible-light picture → cloud, by day. PURE.
 *
 * WHY. Infrared sees cloud by its COLD. A sheet of low cloud is nearly as warm
 * as the sea under it, so infrared alone drew about 2 % cloud off South America
 * where NASA's own cloud mask has more than half. In visible light the same
 * sheet is bright over a dark sea. This module turns the red-band pictures into
 * cloud and adds it to the infrared mosaic (js/cloud-mosaic-core.js).
 *
 * BRIGHT IS NOT ALWAYS CLOUD. A pixel is cloud only by how much brighter it is
 * than the clear ground would be there and then:
 *   · the air itself, brighter toward the horizon and at a low Sun (PATH);
 *   · the ground, from NASA's daily measured albedo — desert and snow included;
 *   · the Sun's glint on the sea, from the geometry (GLINT).
 * Where the ground is as bright as cloud (desert, snow, ice), where it may be
 * freshly snowed on (2 m temperature near freezing) or its albedo is unknown,
 * and where the Sun is low, the picture stands down and infrared decides alone.
 * Where it is believed it also says how THICK the cloud is, which cold cannot:
 * a cold veil that is dark in the picture is drawn thin, never removed.
 *
 * HOW THE PICTURES ARE CODED was measured, not documented: GOES (ABI band 2)
 * and NOAA's composite store √(reflectance × cos Sun angle), Himawari stores it
 * straight. PATH and GLINT are fits to clear sea on three satellites
 * (2026-12-26); the cloud curve was set against NASA's VIIRS cloud mask
 * (tests/vis-cloud.mjs holds it there). None is a published retrieval.
 */
import { subSolarPoint } from './sun-altitude.js';
import { GROUND_ALBEDO } from './ir-palette-data.js';
import { colourTable, valueOf, gridAt, openSea } from './ir-brightness.js';
import { toneCode, CLOUD_TONE } from './cloud-tone.js';
import { discWeight, encodeUnit, PRIMARY_SATURATION } from './cloud-mosaic-core.js';

const DEG = Math.PI / 180;
export const VIS = Object.freeze({
    path: { base: 0.025, perAirMass2: 0.0036 },       // clear-air reflectance = base + k·(1/cos Sun + 1/cos view)²
    glint: { peak: 0.115, widthDeg: 16 },             // extra reflectance of clear sea near the mirror point
    ground: { linear: 0.5, square: 1.2 },             // albedo (all sunlight) → red reflectance seen through the air
    marginSea: 0.02, marginGround: 0.25,              // excess that is not yet cloud: flat, plus a share of the ground's own
    sunFrom: 0.12, sunFull: 0.30,                     // cos of the Sun angle: ~7° up, no use; ~17°, full use
    brightFrom: 0.28, brightFull: 0.42,               // ground albedo at which infrared takes over
    coldK: 268, thawK: 273,                           // 2 m temperature at which snow or sea ice may lie
    assumedAlbedo: 0.18, snowFreeK: 277,              // land with no albedo (winter north of ~47°): ordinary ground, if this mild
    verified: false,
});
const SAT_R = 42164 / 6371;                           // geostationary distance, Earth radii

/** How a layer's grey levels are coded, or null when it is not a visible-light picture. */
export function visCodingOf(layerId) {
    const id = String(layerId ?? '');
    if (/ABI_Band2_Red_Visible/i.test(id)) return 'sqrt';
    if (/AHI_Band3_Red_Visible/i.test(id)) return 'linear';
    return null;
}

/** A visible picture is grey. Colour means the service answered with something else. */
export function looksVisible(rgba, stride = 1) {
    let opaque = 0;
    for (let o = 0; o < rgba.length; o += 4 * stride) {
        if (rgba[o + 3] < 8) continue;
        if (Math.abs(rgba[o] - rgba[o + 1]) > 2 || Math.abs(rgba[o] - rgba[o + 2]) > 2) return false;
        opaque++;
    }
    return opaque > 0;
}

// ── The ground under the cloud ──────────────────────────────────────────────
export const GROUND = Object.freeze({ sea: 0, unknown: 255, scale: 250 });
const ALB = colourTable(GROUND_ALBEDO);

/**
 * Per place: 0 = sea, 1–250 = land albedo × 250, 255 = land nobody measured.
 * A sea pixel touching land takes the land's value (a coast is part beach), and
 * a small hole in the albedo map is filled from around it.
 * @param {Uint8ClampedArray|null} albedoRGBA  the daily albedo picture, null when it did not load
 * @param {Uint8ClampedArray} waterRGBA        white = water; same size, row 0 = north, whole globe
 */
export function buildGround(albedoRGBA, waterRGBA, w, h) {
    const n = w * h, raw = new Uint8Array(n);
    for (let i = 0, o = 0; i < n; i++, o += 4) {
        if (waterRGBA[o] >= 128) continue;
        const a = albedoRGBA ? valueOf(ALB, albedoRGBA, o) : undefined;
        raw[i] = a !== undefined && a <= 1 ? Math.max(1, Math.min(GROUND.scale, Math.round(a * GROUND.scale))) : GROUND.unknown;
    }
    const at = (x, y) => raw[Math.min(h - 1, Math.max(0, y)) * w + ((x % w) + w) % w];
    const filled = Uint8Array.from(raw);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (raw[y * w + x] !== GROUND.unknown) continue;
        let s = 0, k = 0;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
            const c = at(x + dx, y + dy);
            if (c > 0 && c < GROUND.unknown) { s += c; k++; }
        }
        if (k >= 4) filled[y * w + x] = Math.round(s / k);
    }
    // One odd cell among nine (a speck of old snow, a cloud the albedo product let
    // through) is not the ground: it drew as a dark square 20 km wide.
    const calm = Uint8Array.from(filled), nine = [];
    for (let y = 1; y < h - 1; y++) for (let x = 0; x < w; x++) {
        const c = filled[y * w + x];
        if (c === GROUND.sea || c === GROUND.unknown) continue;
        nine.length = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const v = filled[(y + dy) * w + (((x + dx) % w) + w) % w];
            if (v > GROUND.sea && v < GROUND.unknown) nine.push(v);
        }
        nine.sort((a, b) => a - b);
        calm[y * w + x] = nine[nine.length >> 1];
    }
    const code = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let c = calm[i];
        if (c === GROUND.sea) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            c = Math.max(c, calm[Math.min(h - 1, Math.max(0, y + dy)) * w + ((x + dx) % w + w) % w]);
        }
        code[i] = c;
    }
    return { w, h, code };
}

// ── Reflectance → cloud ─────────────────────────────────────────────────────
const step = (a, b, x) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };

/** Reflectance (0–1+) of a grey level, given the cosine of the Sun's angle from overhead. */
export function reflectanceOf(level, coding, cosSun) {
    const s = level / 255;
    return (coding === 'linear' ? s : s * s) / Math.max(cosSun, 0.05);
}

/** What clear ground would show: `albedo` 0 = sea. `cosGlint` = how near the Sun's mirror image the view is (sea only). */
export function clearReflectance(albedo, cosSun, cosView, cosGlint = -1) {
    const air = 1 / Math.max(cosSun, 0.05) + 1 / Math.max(cosView, 0.05);
    let r = VIS.path.base + VIS.path.perAirMass2 * air * air + VIS.ground.linear * albedo + VIS.ground.square * albedo * albedo;
    if (albedo === 0) {
        const w = VIS.glint.widthDeg * DEG;
        r += VIS.glint.peak * Math.exp((-2 * (1 - cosGlint)) / (w * w));
    }
    return r;
}

/** The mosaic's red channel by day: the light beyond clear ground's (js/cloud-tone.js). */
export function cloudFromReflectance(rho, clear, albedo) {
    const g = VIS.ground.linear * albedo + VIS.ground.square * albedo * albedo;
    return toneCode(rho - clear - VIS.marginSea - VIS.marginGround * g);
}

/** How far the picture may be believed over this ground, 0–1. */
export function groundTrust(groundCode, airK) {
    if (groundCode === GROUND.unknown) return Number.isFinite(airK) ? step(VIS.thawK, VIS.snowFreeK, airK) : 0;
    const bright = 1 - step(VIS.brightFrom, VIS.brightFull, groundCode / GROUND.scale);
    return bright * (Number.isFinite(airK) ? step(VIS.coldK, VIS.thawK, airK) : 1);
}
/** …and under this Sun. */
export const visTrust = (groundCode, cosSun, airK) => step(VIS.sunFrom, VIS.sunFull, cosSun) * groundTrust(groundCode, airK);

const _g = { sea: false, albedo: 0, trust: 0 };
/**
 * The ground under one point, BLENDED between the map's cells (row 0 = north). A
 * cell is 20 km; read cell by cell, the clear-ground level jumped at every edge and
 * the cloud came out in 20 km squares close up. Sea or land is still the nearest cell's.
 * @returns {{ sea:boolean, albedo:number, trust:number }} the same object every call
 */
export function groundAt(g, lat, lon, airK) {
    const y = ((90 - lat) / 180) * g.h - 0.5, x = ((lon + 180) / 360) * g.w - 0.5;
    const yf = Math.floor(y), xf = Math.floor(x), fy = y - yf, fx = x - xf;
    let trust = 0, alb = 0, land = 0, near = 0, best = -1;
    for (let k = 0; k < 4; k++) {
        const w = (k & 1 ? fx : 1 - fx) * (k & 2 ? fy : 1 - fy);
        const c = g.code[Math.min(g.h - 1, Math.max(0, yf + (k >> 1))) * g.w + (((xf + (k & 1)) % g.w) + g.w) % g.w];
        if (w > best) { best = w; near = c; }
        if (w <= 0) continue;
        trust += w * groundTrust(c, airK);
        if (c !== GROUND.sea) { alb += w * (c === GROUND.unknown ? VIS.assumedAlbedo : c / GROUND.scale); land += w; }
    }
    _g.sea = near === GROUND.sea;
    _g.albedo = _g.sea ? 0 : alb / land;
    _g.trust = trust;
    return _g;
}

/** Sun and view geometry of one satellite at one instant, evaluated point by point without trigonometry. */
export function discGeometry(subLonDeg, whenMs) {
    const sun = subSolarPoint(new Date(whenMs));
    const sd = Math.sin(sun.lat * DEG), cd = Math.cos(sun.lat * DEG);
    const satSun = cd * Math.cos((sun.lon - subLonDeg) * DEG);
    const g = {
        cosSun: 0, cosView: 0, cosGlint: 0,
        at(sinLat, cosLat, lonDeg) {
            const cs = sinLat * sd + cosLat * cd * Math.cos((lonDeg - sun.lon) * DEG);
            const c = cosLat * Math.cos((lonDeg - subLonDeg) * DEG);
            const dist = Math.sqrt(1 + SAT_R * SAT_R - 2 * SAT_R * c), cv = (SAT_R * c - 1) / dist;
            g.cosSun = cs; g.cosView = cv;
            g.cosGlint = 2 * cs * cv - (SAT_R * satSun - cs) / dist;
            return g;
        },
    };
    return g;
}

const VEIL = toneCode(CLOUD_TONE.veil);
/** What is drawn by day: the picture's own brightness. A cold cloud it barely shows stays, as a veil. */
const shown = (vis, ir) => Math.max(vis, Math.min(ir, VEIL));

// ── Adding it to the infrared mosaic ────────────────────────────────────────
/**
 * Enlarge the infrared mosaic (`ir`, bilinear) onto a grid and lay the visible
 * cloud over it, row by row (chunk it as you like).
 *
 * @param {object} o
 * @param {Uint8ClampedArray} o.out  W×H×4, the same channels as the infrared mosaic
 * @param {{data:Uint8ClampedArray, w:number, h:number}} o.ir   covers the same bounds
 * @param {{lonMin:number, latMin:number, lonSpan:number, latSpan:number}} o.bounds
 * @param {Array<{subLon:number, timeMs:number|null, coding:string|null, rows:((j0:number, j1:number)=>Uint8ClampedArray)|null}>} o.discs
 *        every satellite in the infrared mosaic; `rows` null = it has no visible picture
 * @param {{rows:(j0:number, j1:number)=>Uint8ClampedArray, timeMs:number, subLons:number[]}|null} o.fill
 *        NOAA's composite: G = visible level, B = how sure (js/gmgsi.js)
 * @param {{w:number, h:number, code:Uint8Array}} o.ground
 * @param {{w:number, h:number, code:Uint8Array}|null} o.sea   sea temperature: water it has no value for may carry ice, which is as bright as cloud
 * @param {((lat:number, lon:number)=>number|null)|null} o.surfaceK
 */
export function visibleFolder({ out, W, H, ir, bounds, discs, fill = null, ground, sea = null, surfaceK = null }) {
    const lonOf = Float64Array.from({ length: W }, (_, i) => bounds.lonMin + ((i + 0.5) * bounds.lonSpan) / W);
    const latMax = bounds.latMin + bounds.latSpan;
    const wrap = bounds.lonSpan >= 360;
    const sats = discs.map((d) => ({ ...d, geo: d.rows ? discGeometry(d.subLon, d.timeMs) : null }));
    const fillGeo = fill ? fill.subLons.map((s) => ({ lon: s, geo: discGeometry(s, fill.timeMs) })) : [];
    // The 2 m field is coarse: one look per 8 pixels a side is plenty.
    const air = new Float32Array((W >> 3) + 1);
    let airRow = -1;
    const sample = ir.w === W && ir.h === H;
    let seen = 0, area = 0;

    function rows(j0, j1) {
        const strips = sats.map((d) => (d.rows ? d.rows(j0, j1) : null));
        const fs = fill ? fill.rows(j0, j1) : null;
        for (let j = j0; j < j1; j++) {
            const lat = latMax - ((j + 0.5) * bounds.latSpan) / H;
            const sl = Math.sin(lat * DEG), cl = Math.cos(lat * DEG);
            const y = sample ? j : Math.min(ir.h - 1, Math.max(0, ((j + 0.5) * ir.h) / H - 0.5));
            const y0 = Math.floor(y), y1 = Math.min(ir.h - 1, y0 + 1), fy = y - y0;
            if (surfaceK && j >> 3 !== airRow) {
                airRow = j >> 3;
                for (let i = 0; i < air.length; i++) air[i] = surfaceK(lat, lonOf[Math.min(W - 1, i << 3)]) ?? NaN;
            }
            area += cl * W;
            for (let i = 0, o = j * W * 4; i < W; i++, o += 4) {
                // the infrared mosaic, enlarged
                if (sample) { out[o] = ir.data[o]; out[o + 1] = ir.data[o + 1]; out[o + 2] = ir.data[o + 2]; out[o + 3] = ir.data[o + 3]; }
                else {
                    const x = ((i + 0.5) * ir.w) / W - 0.5, xf = Math.floor(x), fx = x - xf;
                    const a = wrap ? (xf + ir.w) % ir.w : Math.max(0, xf), b = wrap ? (xf + 1) % ir.w : Math.min(ir.w - 1, xf + 1);
                    const p = (y0 * ir.w + a) * 4, q = (y0 * ir.w + b) * 4, r = (y1 * ir.w + a) * 4, s = (y1 * ir.w + b) * 4;
                    for (let c = 0; c < 4; c++) {
                        out[o + c] = (ir.data[p + c] * (1 - fx) + ir.data[q + c] * fx) * (1 - fy) + (ir.data[r + c] * (1 - fx) + ir.data[s + c] * fx) * fy;
                    }
                }
                const lon = lonOf[i], under = groundAt(ground, lat, lon, surfaceK ? air[i >> 3] : NaN);
                const alb = under.albedo, cIr = out[o] / 255;
                const water = under.sea && sea ? openSea(gridAt(sea, lat, lon)) : 1, held = water * under.trust;
                if (water === 0) continue;
                const src = ((j - j0) * W + i) * 4;
                let all = 0, add = 0, used = 0;
                for (let d = 0; d < sats.length; d++) {
                    const w = discWeight(cl, ((lon - sats[d].subLon + 540) % 360) - 180);
                    if (w <= 0) continue;
                    all += w;
                    const px = strips[d];
                    if (!px || px[src + 3] < 128) continue;
                    const g = sats[d].geo.at(sl, cl, lon), t = w * held * step(VIS.sunFrom, VIS.sunFull, g.cosSun);
                    if (t <= 0) continue;
                    const c = cloudFromReflectance(reflectanceOf(px[src], sats[d].coding, g.cosSun), clearReflectance(alb, g.cosSun, g.cosView, g.cosGlint), alb);
                    used += t; add += t * (shown(c, cIr) - cIr);
                }
                const share = Math.min(1, all / PRIMARY_SATURATION);
                let gain = all > 0 ? (share * add) / all : 0, vis = all > 0 ? (share * used) / all : 0;
                if (fs && share < 1 && fs[src + 2] > 0) {
                    let near = fillGeo[0], best = -2;
                    for (const f of fillGeo) { const c = Math.cos((lon - f.lon) * DEG); if (c > best) { best = c; near = f; } }
                    const g = near.geo.at(sl, cl, lon), t = (1 - share) * (fs[src + 2] / 255) * held * step(VIS.sunFrom, VIS.sunFull, g.cosSun);
                    if (t > 0) {
                        const c = cloudFromReflectance(reflectanceOf(fs[src + 1], 'sqrt', g.cosSun), clearReflectance(alb, g.cosSun, g.cosView, g.cosGlint), alb);
                        vis += t; gain += t * (shown(c, cIr) - cIr);
                    }
                }
                if (gain !== 0) out[o] = encodeUnit(cIr + gain);
                seen += vis * cl;
            }
        }
    }
    /** Share of the globe (or window) where the visible picture was believed. */
    return { rows, stats: () => ({ visibleShare: area > 0 ? seen / area : 0 }) };
}

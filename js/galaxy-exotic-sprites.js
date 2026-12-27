/**
 * galaxy-exotic-sprites.js — drawings for the galaxy map's exotic objects
 * ═══════════════════════════════════════════════════════════════════════════
 * SYMBOLS, NOT IMAGES. Each painter draws what KIND of thing an object is (a
 * bow shock and its wake, a ring with nothing in it, two rings in an ∞) on a
 * square canvas that the map shows as an additive sprite: black is transparent.
 * Orientation, proportions and colour are choices; no observation is copied and
 * the card says so. Everything must fade to nothing before the canvas edge, or
 * the sprite shows as a square (tests/galaxy-far.mjs checks the painters it can
 * run; tests/galactic-map-exotica.spec.js reads the drawn borders).
 */

const TAU = Math.PI * 2;

/** Radial glow: colour stops as [offset, 'r,g,b', alpha]. */
function glow(ctx, x, y, r, stops, sx = 1, sy = 1, rot = 0) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sx, sy);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    for (const [o, c, a] of stops) g.addColorStop(o, `rgba(${c},${a})`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.restore();
}
/** A soft ring (or arc): strokes of falling width and rising strength. */
function ring(ctx, x, y, r, w, rgb, a, { sx = 1, sy = 1, rot = 0, from = 0, to = TAU } = {}) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sx, sy);
    for (const [k, f] of [[3.2, 0.12], [1.8, 0.28], [0.8, 0.75]]) {
        ctx.beginPath(); ctx.arc(0, 0, r, from, to);
        ctx.lineCap = 'round';
        ctx.lineWidth = w * k; ctx.strokeStyle = `rgba(${rgb},${a * f})`; ctx.stroke();
    }
    ctx.restore();
}
/** A tapered beam from the centre outwards, fading along its length. */
function beam(ctx, x, y, ang, len, w0, w1, rgb, a0, a1 = 0) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, `rgba(${rgb},${a0})`);
    g.addColorStop(1, `rgba(${rgb},${a1})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -w0); ctx.lineTo(len, -w1); ctx.lineTo(len, w1); ctx.lineTo(0, w0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
}
const star = (ctx, x, y, r, rgb, a = 1) => glow(ctx, x, y, r,
    [[0, '255,255,255', a], [0.25, rgb, a * 0.8], [1, rgb, 0]]);

/** type → painter(ctx, size, 'r,g,b' of the object's own colour) */
export const EXOTIC_PAINTERS = Object.freeze({
    // A glowing gas "surface" around a black hole: a star's look, no hard edge.
    bh_star(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.96, [[0, rgb, 0.30], [0.5, rgb, 0.10], [1, rgb, 0]]);
        glow(ctx, c, c, c * 0.46, [[0, '255,214,170', 0.95], [0.55, rgb, 0.95], [0.86, rgb, 0.55], [1, rgb, 0]]);
        // The dark heart, by leaving light out around it.
        ctx.save(); ctx.globalCompositeOperation = 'destination-out';
        glow(ctx, c, c, c * 0.15, [[0, '0,0,0', 0.95], [0.55, '0,0,0', 0.75], [1, '0,0,0', 0]]);
        ctx.restore();
        ring(ctx, c, c, c * 0.15, 2, '255,240,220', 0.8);
    },
    // A point with gas circling it and no galaxy.
    naked_bh(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.55, [[0, rgb, 0.45], [1, rgb, 0]]);
        ring(ctx, c, c, c * 0.62, 3, rgb, 0.8, { sy: 0.34, rot: -0.35 });
        ring(ctx, c, c, c * 0.38, 3, '255,190,150', 0.9, { sy: 0.34, rot: -0.35 });
        star(ctx, c, c, c * 0.16, rgb);
    },
    // Little red dot: a compact red core in a faint blue host.
    red_dot(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.8, [[0, '120,160,255', 0.22], [1, '120,160,255', 0]], 1, 0.7, 0.5);
        glow(ctx, c, c, c * 0.40, [[0, '255,225,205', 1], [0.35, rgb, 0.95], [1, rgb, 0]]);
    },
    // X-ray core in a faint young galaxy.
    xray_bh(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.85, [[0, '255,120,90', 0.35], [1, '255,120,90', 0]], 1, 0.6, -0.4);
        glow(ctx, c, c, c * 0.62, [[0, rgb, 0.65], [1, rgb, 0]]);
        star(ctx, c, c, c * 0.2, rgb);
    },
    // The cluster lens, its arc, and one explosion seen five times.
    lensed_sn(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.42, [[0, '255,214,150', 0.75], [1, '255,190,120', 0]], 1, 0.8);
        ring(ctx, c, c, c * 0.62, 2.5, '130,170,255', 0.45, { from: 2.5, to: 5.4 });
        const at = (a, r) => [c + Math.cos(a) * r * c, c + Math.sin(a) * r * c];
        for (const [a, r, s, k] of [[3.55, 0.62, 0.19, 1], [3.85, 0.62, 0.19, 1],
            [0.5, 0.60, 0.10, 0.5], [1.25, 0.64, 0.10, 0.5], [5.6, 0.66, 0.08, 0.35]]) {
            star(ctx, ...at(a, r), s * c, rgb, k);
        }
    },
    // A flash and its sweep: high notes arrive first.
    frb(ctx, C, rgb) {
        const c = C / 2;
        for (let i = 0; i < 5; i++) ring(ctx, c, c, c * (0.24 + i * 0.15), 1.6, rgb, 0.55 - i * 0.09);
        beam(ctx, c, c, 0, c * 0.92, 1.6, 0.2, '255,255,255', 0.9);
        beam(ctx, c, c, Math.PI, c * 0.92, 1.6, 0.2, '255,255,255', 0.9);
        beam(ctx, c, c, Math.PI / 2, c * 0.92, 1.6, 0.2, '255,255,255', 0.9);
        beam(ctx, c, c, -Math.PI / 2, c * 0.92, 1.6, 0.2, '255,255,255', 0.9);
        star(ctx, c, c, c * 0.26, rgb);
    },
    // Debris spiralling in, and a jet that comes at the viewer.
    jetted_tde(ctx, C, rgb) {
        const c = C / 2;
        ctx.save(); ctx.translate(c, c); ctx.scale(1, 0.62);
        for (let i = 0; i < 260; i++) {
            const u = i / 259, r = c * (0.12 + 0.78 * u), a = 5.6 * Math.pow(u, 0.75);
            const al = 0.55 * (1 - u) + 0.05;
            ctx.beginPath(); ctx.arc(r * Math.cos(a), r * Math.sin(a), 1.2 + 4.2 * (1 - u) * 0.9 + 1.4, 0, TAU);
            ctx.fillStyle = `rgba(255,${Math.round(170 - 60 * u)},${Math.round(110 - 50 * u)},${al * (u > 0.9 ? (1 - u) * 10 : 1)})`;
            ctx.fill();
        }
        ctx.restore();
        glow(ctx, c, c, c * 0.6, [[0, rgb, 0.55], [1, rgb, 0]]);
        star(ctx, c, c, c * 0.3, rgb);
    },
    // Two rings, two nuclei, and a third light between them.
    infinity(ctx, C, rgb) {
        const c = C / 2, d = c * 0.36;
        for (const s of [-1, 1]) {
            ring(ctx, c + s * d, c, c * 0.40, 4, rgb, 0.75, { sy: 0.88 });
            glow(ctx, c + s * d, c, c * 0.40, [[0, rgb, 0.22], [1, rgb, 0]], 1, 0.88);
            star(ctx, c + s * d, c, c * 0.15, rgb);
        }
        glow(ctx, c, c, c * 0.26, [[0, '120,255,190', 0.55], [1, '120,255,190', 0]], 0.8, 1.3);
        star(ctx, c, c, c * 0.11, '150,255,210');
    },
    // Bow shock at the head, straight wake, the galaxy it left.
    runaway(ctx, C, rgb) {
        const c = C / 2, a = -0.5, ux = Math.cos(a), uy = Math.sin(a);
        const hx = c + ux * c * 0.62, hy = c + uy * c * 0.62;
        const gx = c - ux * c * 0.62, gy = c - uy * c * 0.62;
        beam(ctx, hx, hy, a + Math.PI, c * 1.2, 5, 1.6, rgb, 0.85, 0.10);
        for (const [f, s] of [[0.22, 5], [0.41, 7], [0.58, 5], [0.77, 6]]) {
            star(ctx, hx + (gx - hx) * f, hy + (gy - hy) * f, s, '150,190,255', 0.8);
        }
        ring(ctx, hx - ux * 14, hy - uy * 14, 18, 3, '255,255,255', 0.85, { rot: a, from: -1.2, to: 1.2 });
        star(ctx, hx, hy, c * 0.12, rgb);
        glow(ctx, gx, gy, c * 0.3, [[0, '255,225,180', 0.95], [0.4, '255,190,130', 0.4], [1, '255,170,110', 0]], 1, 0.6, 0.6);
    },
    // Two jets and their lobes; the galaxy is the dot.
    giant_jets(ctx, C, rgb) {
        const c = C / 2, a = -0.62;
        for (const s of [0, Math.PI]) {
            beam(ctx, c, c, a + s, c * 0.80, 1.4, 4, rgb, 0.95, 0.5);
            const x = c + Math.cos(a + s) * c * 0.74, y = c + Math.sin(a + s) * c * 0.74;
            glow(ctx, x, y, c * 0.23, [[0, '255,255,255', 0.75], [0.3, rgb, 0.6], [1, rgb, 0]], 1.05, 0.62, a);
        }
        star(ctx, c, c, c * 0.09, '255,220,170');
    },
    // A ring with nothing in it but an ordinary galaxy.
    orc(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.72, [[0, rgb, 0.08], [0.8, rgb, 0.14], [1, rgb, 0]]);
        ring(ctx, c, c, c * 0.68, 6, rgb, 0.8);
        ring(ctx, c - c * 0.14, c + c * 0.05, c * 0.44, 2.2, rgb, 0.35, { from: 0.7, to: 2.9 });
        ring(ctx, c + c * 0.12, c - c * 0.07, c * 0.42, 2.2, rgb, 0.35, { from: 3.6, to: 5.9 });
        star(ctx, c, c, c * 0.08, '255,220,180', 0.8);
    },
    // Heavy orange galaxy, blue ring bent round it, open at one side.
    horseshoe(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.46, [[0, '255,236,200', 1], [0.35, '255,180,100', 0.65], [1, '255,150,70', 0]]);
        ring(ctx, c, c, c * 0.66, 7, rgb, 0.95, { from: -0.35, to: 4.9 });
        for (const t of [0.4, 1.5, 2.4, 3.6, 4.6]) {
            star(ctx, c + Math.cos(t) * c * 0.66, c + Math.sin(t) * c * 0.66, c * 0.08, rgb, 0.7);
        }
    },
    // A small disc that keeps flaring: evenly spaced shells.
    qpe(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.8, [[0, '255,205,150', 0.4], [1, '255,190,140', 0]], 1, 0.5, 0.3);
        for (let i = 1; i <= 4; i++) ring(ctx, c, c, c * 0.17 * i + 8, 2.4, rgb, 0.8 - i * 0.14, { sy: 0.5, rot: 0.3 });
        star(ctx, c, c, c * 0.2, rgb);
    },
    // An edge-on galaxy with something too bright off to one side.
    off_centre(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.88, [[0, '255,226,190', 0.75], [0.35, '255,200,150', 0.28], [1, '255,190,140', 0]], 1, 0.22, 0.5);
        glow(ctx, c, c, c * 0.24, [[0, '255,240,215', 0.8], [1, '255,210,160', 0]]);
        star(ctx, c + c * 0.26, c - c * 0.34, c * 0.2, rgb);
    },
    // Blue at the poles, red round the waist, two sparks merging.
    kilonova(ctx, C, rgb) {
        const c = C / 2;
        glow(ctx, c, c, c * 0.9, [[0, '255,90,70', 0.5], [0.6, '255,70,60', 0.2], [1, '255,60,50', 0]], 1, 0.42);
        glow(ctx, c, c - c * 0.32, c * 0.5, [[0, rgb, 0.65], [1, rgb, 0]], 0.7, 1);
        glow(ctx, c, c + c * 0.32, c * 0.5, [[0, rgb, 0.65], [1, rgb, 0]], 0.7, 1);
        for (let i = 0; i < 3; i++) ring(ctx, c, c, c * (0.5 + i * 0.16), 1.4, '200,215,255', 0.28 - i * 0.07);
        star(ctx, c - 6, c, c * 0.14, '255,255,255');
        star(ctx, c + 6, c, c * 0.14, '255,255,255');
    },
});

/** Which drawing each exotic object gets ('quasar' and 'grb' are the map's own). */
export const EXOTIC_SPRITE_OF = Object.freeze({
    dun_aonghasa: 'quasar', uhz1: 'xray_bh', capers_lrd_z9: 'red_dot', mom_bh_star: 'bh_star',
    the_cliff: 'bh_star', abell2744_qso1: 'naked_bh', sn_eos: 'lensed_sn',
    frb_20240304b: 'frb', at2022cmc: 'jetted_tde', infinity_galaxy: 'infinity',
    grb_250702b: 'grb', rbh1: 'runaway', porphyrion: 'giant_jets', orc1: 'orc',
    cosmic_horseshoe: 'horseshoe', alcyoneus: 'giant_jets', frb_20180916b: 'frb',
    ansky: 'qpe', hlx1: 'off_centre', gw170817: 'kilonova', hd1: 'elliptical',
});

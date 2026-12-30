/**
 * hole-page.js — the first screen of sagittarius.html: play the black-hole simulation, compare runs,
 * and ask it four questions. Numbers come from hole-data.js (the run), flow.js and orbit-lab.js;
 * this file computes no physics.
 */
import { unpack, frameAt, motion, flowAt, denseAt, bursts, curveAt, radiusOf, level } from './hole-data.js';
import { createSeen, createCut } from './hole-view.js';
import { createFrameGovernor } from '../frame-governor.js';
import { makeTracer, isco, horizon, orbitMinutes, TG_S, RG_CM } from './flow.js';
import { C as INK } from './charts.js';
import { mountOrbitLab } from './orbit-panel.js';

const $ = (id) => document.getElementById(id), q = new URLSearchParams(location.search), still = matchMedia('(prefers-reduced-motion: reduce)').matches, D = Math.PI / 180;
export const AU_PER_RG = RG_CM / 1.495978707e13, BASE = new URL('../../data/sgra/hole/', import.meta.url);
const H = { name: 'fast', t: 0, rate: 180, playing: !still, top: false, guides: true, inc: 52, az: 0, span: 24, cut: 30, fly: null, dirty: true, wait: false };
let INDEX = null, seen = null, cut = null, gov = null, last = 0, drew = 0, visible = true;
/** Sharpness of the bent-light picture, stepped by the shared frame governor. */
const SHARP = [0.4, 0.55, 0.7, 0.85, 1];
const runs = new Map();

// ── the runs ─────────────────────────────────────────────────────────
async function gunzip(res) { const b = new Uint8Array(await res.arrayBuffer()); if (b[0] !== 0x1f || b[1] !== 0x8b) return b; return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
function openRun(name) {
    if (runs.has(name)) return runs.get(name); const m = INDEX.runs[name], fr = new Array(m.frames), asked = new Map(); const run = { ...m, name, v: Float64Array.from(m.v), turn: Float64Array.from(m.turn), get: (k) => fr[k], bursts: bursts(m.curve.field), loaded: 0, failed: false,
        want(k) { const n = Math.floor(k / m.piece); if (!asked.has(n)) asked.set(n, fetch(new URL(m.files[n], BASE)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return gunzip(r); }).then((raw) => { unpack(raw, m.spec).forEach((f, i) => { fr[n * m.piece + i] = f; run.loaded++; }); H.dirty = true; }).catch(() => { run.failed = true; asked.delete(n); })); return asked.get(n); } };
    runs.set(name, run); return run;
}
const run = () => runs.get(H.name);
/** Keep the piece being played and the next two on their way. */
function feed() { const r = run(); if (!r) return; const k = frameAt(r, H.t).k; for (let n = 0; n < 3; n++) r.want((k + n * r.piece) % r.frames); }

// ── the camera of the first picture ──────────────────────────────────
function axes() { const i = Math.min(178, Math.max(2, H.inc)) * D, a = H.az * D, T = [Math.sin(i) * Math.cos(a), Math.sin(i) * Math.sin(a), Math.cos(i)], R = [-Math.sin(a), Math.cos(a), 0]; return [R, [T[1] * R[2] - T[2] * R[1], T[2] * R[0] - T[0] * R[2], T[0] * R[1] - T[1] * R[0]], T]; }
export const EYE = 1 / 70; // the camera stands 70 GM/c² away
const edges = new Map();
/** Outline of the dark patch for a tilt, GM/c² right and up of the middle (exact rays, every 4° of tilt, turned smoothly between). */
function outline(a, inc) {
    const one = (i) => { const key = `${a}:${i}`; if (edges.has(key)) return edges.get(key); const tr = makeTracer({ a, inc: i, mix: 1, rmax: 8, dist: 300 }), cut = (x0, c, s) => { let lo = 0, hi = 9; for (let k = 0; k < 9; k++) { const m = (lo + hi) / 2; if (tr(x0 + m * c, m * s).captured) lo = m; else hi = m; } return lo; }; const x0 = (cut(0, 1, 0) - cut(0, -1, 0)) / 2, r = Array.from({ length: 24 }, (_, k) => cut(x0, Math.cos(k * Math.PI / 12), Math.sin(k * Math.PI / 12))), e = { x0, r }; edges.set(key, e); return e; };
    const i0 = Math.min(172, Math.max(4, Math.floor(inc / 4) * 4)), u = Math.min(1, Math.max(0, (inc - i0) / 4)), A = one(i0), B = one(i0 + 4); return { x0: A.x0 + (B.x0 - A.x0) * u, r: A.r.map((v, k) => v + (B.r[k] - v) * u) };
}
const smooth = (x) => x * x * x * (x * (6 * x - 15) + 10);
function flyTo(to, ms = 1400) { if (still) { Object.assign(H, to); H.dirty = true; return; } H.fly = { from: { inc: H.inc, az: H.az, span: H.span, cut: H.cut }, to: { inc: H.inc, az: H.az, span: H.span, cut: H.cut, ...to }, t0: performance.now(), ms }; }

// ── labels ───────────────────────────────────────────────────────────
function call(c, x, y, tx, ty, lines, W) { // a dot on the thing, a line, the words
    c.strokeStyle = 'rgba(230,238,255,.65)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y); c.lineTo(tx, ty); c.stroke(); c.fillStyle = '#eaf2ff'; c.beginPath(); c.arc(x, y, 2.6, 0, 7); c.fill();
    c.font = '600 13px "Segoe UI", system-ui, sans-serif'; const w = Math.max(...lines.map((l, i) => { c.font = `${i ? 400 : 600} 13px "Segoe UI", system-ui, sans-serif`; return c.measureText(l).width; })), left = tx + w + 14 > W ? tx - w - 12 : tx, up = ty < y ? ty - lines.length * 17 - 4 : ty;
    c.fillStyle = 'rgba(5,7,16,.8)'; c.fillRect(left - 6, up - 1, w + 12, lines.length * 17 + 5); lines.forEach((l, i) => { c.font = `${i ? 400 : 600} 13px "Segoe UI", system-ui, sans-serif`; c.fillStyle = i ? '#c3cde4' : '#fff'; c.fillText(l, left, up + 14 + i * 17); });
}
function overSeen(c, W, Ht) {
    if (!magnetised(run())) { c.font = '500 15px "Segoe UI", system-ui, sans-serif'; c.textAlign = 'center'; c.fillStyle = '#cfd6ea'; c.fillText('No magnetic field, no radio glow: the gas is there, but dark', W / 2, Ht * 0.17, W - 20); c.textAlign = 'left'; }
    if (!H.guides) return; const r = run(), px = Ht / H.span, small = W < 520, e = outline(r.a, H.inc), X = (x) => W / 2 + x * px, Y = (y) => Ht / 2 - y * px, mid = e.x0, rad = e.r[0];
    c.strokeStyle = 'rgba(140,220,255,.85)'; c.lineWidth = 1.4; c.setLineDash([5, 5]); c.beginPath(); for (let k = 0; k <= 24; k++) { const q = e.r[k % 24], t = k * Math.PI / 12; c[k ? 'lineTo' : 'moveTo'](X(mid + q * Math.cos(t)), Y(q * Math.sin(t))); } c.stroke(); c.setLineDash([]);
    const cy = 0.42 * rad * Math.sin(2 * H.inc * D); // the part of it that no gas crosses in front of
    call(c, X(mid), Y(cy), X(mid) + (small ? 40 : 90), Ht * 0.86, small ? ['The black hole'] : ['The black hole', 'No light can come from in here'], W);
    if (small || !magnetised(r)) return; call(c, X(mid + rad * 0.72), Y(rad * 0.72), X(mid + rad) + 46, Ht * 0.2, ['Ring of light', 'bent round the hole from behind it'], W);
    if (r.a > 0.01 && Math.sin(H.inc * D) > 0.35) call(c, X(mid - rad * 1.25), Y(-rad * 0.2), Math.max(24, X(mid - rad) - 190), Ht * 0.76, ['This side comes toward you', 'so it looks brighter'], W);
}
// Bits of gas carried by the run's own averaged motion.
const bits = []; let inCount = 0;
function seedBit(b) { const big = H.cut * 0.9; b.r = Math.exp(Math.log(1.4) + Math.random() * Math.log(big / 1.4)); b.th = H.top ? Math.PI / 2 : Math.acos(2 * Math.random() - 1); b.ph = Math.random() * 2 * Math.PI; b.side = Math.random() < 0.5 ? -1 : 1; b.age = 0; b.life = 12 + Math.random() * 50; b.tail = []; return b; }
const V3 = [0, 0, 0], V2 = [0, 0];
const TAIL = 2.6, GRAIN = 0.2; // a tail is the last 2.6 GM/c³ of the path, a point every 0.2 at most, whatever the frame rate
let topWas = null;
const spot = (b, a) => { const R = Math.hypot(b.r, a), p = b.ph + Math.atan2(a, b.r); return H.top ? [R * Math.cos(p), R * Math.sin(p), b.age] : [b.side * R * Math.sin(b.th), b.r * Math.cos(b.th), b.age]; };
function moveBits(dt) {
    const r = run(), A = r.get(frameAt(r, H.t).k); if (!A) return; if (topWas !== H.top) { topWas = H.top; bits.length = 0; } const rh = horizon(r.a), thin = !magnetised(r); while (bits.length < 420) bits.push(seedBit({})); const n = Math.max(1, Math.ceil(dt / 0.4)), h = dt / n;
    for (const b of bits) {
        for (let k = 0; k < n; k++) {
            if (H.top) { motion(r, b.r, Math.PI / 2, V3); b.r += V3[0] * h; b.ph += V3[2] * h; b.v = V3[0]; } else { flowAt(A, r.spec, b.r, b.th, V2); b.r += V2[0] * h; b.th = Math.min(Math.PI - 1e-3, Math.max(1e-3, b.th + V2[1] / b.r * h)); b.v = V2[0]; }
            b.age += h; if (b.r < rh) { inCount++; break; } const T = b.tail; if (T.length > 1 && T.at(-1)[2] - T.at(-2)[2] < GRAIN) T.pop(); T.push(spot(b, r.a)); while (T.length > 2 && b.age - T[1][2] > TAIL) T.shift();
        }
        if (b.r < rh || b.age > b.life || b.r > H.cut * 1.2) { seedBit(b); continue; } if (!H.top) b.hide = thin && denseAt(A, r.spec, b.r, b.th, b.side) < 1e-3;
    }
}
/** The emptiest place 7 to 13 GM/c² out in the disc, once it is five times thinner than the rest there. Follows the one it had. */
let gapAt = null; function gap(r) {
    const A = r.get(frameAt(r, H.t).k), s = r.spec, N = s.np, v = new Float64Array(N); if (!A) return null; let n = 0; for (let i = 0; i < s.ns; i++) { const R = radiusOf(i, { r0: s.r0, r1: s.rs1 }, s.ns); if (R < 7 || R > 13) continue; n++; for (let p = 0; p < N; p++) v[p] += level(A.top[2 * (i * N + p)], s.rho); } const mean = [...v].sort((a, b) => a - b)[N >> 1] / n;
    const best = (from, wide) => { let b = -1; for (let q = -wide; q <= wide; q++) { const p = ((from + q) % N + N) % N; if (b < 0 || v[p] < v[b]) b = p; } return b; }; let p = gapAt === null ? best(0, N >> 1) : best(Math.floor(gapAt / 2 / Math.PI * N), 4); if (v[p] / n > mean - 1.6) p = best(0, N >> 1); if (v[p] / n > mean - 1.6) { gapAt = null; return null; }
    const to = (p + 0.5) / N * 2 * Math.PI; if (gapAt === null) gapAt = to; const d = Math.atan2(Math.sin(to - gapAt), Math.cos(to - gapAt)); gapAt += Math.abs(d) > 0.8 ? d : d * 0.12; return [10, gapAt];
}
function overCut(c, W, Ht) {
    const px = Ht / H.cut, X = (x) => W / 2 + x * px, Y = (y) => Ht / 2 - y * px, r = run(), rh = horizon(r.a), small = W < 420;
    c.lineCap = 'round'; for (const b of bits) { if (b.tail.length < 2 || b.hide) continue; const a = Math.min(1, b.age / 5, (b.life - b.age) / 5); c.strokeStyle = b.v > 0.02 ? `rgba(140,205,255,${0.75 * a})` : `rgba(255,236,205,${0.62 * a})`; c.lineWidth = 1.3; c.beginPath(); b.tail.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)))); c.stroke(); }
    if (!H.guides) return; 
    call(c, X(0), Y(0), X(0) + W * 0.1, Ht * 0.85, small ? ['The black hole'] : ['The black hole', 'Its edge: nothing returns from inside'], W);
    if (r.a > 0.01 && !small) call(c, X(H.top ? 0 : Math.hypot(1 + 1, r.a)), H.top ? Y(Math.hypot(2, r.a)) : Y(0), W * 0.62, Math.max(94, Ht * 0.17), ['Dragged space', 'here everything must turn with the hole'], W);
    const g = H.top && magnetised(r) ? gap(r) : null; if (g && !small && H.cut > 28) { const x = g[0] * Math.cos(g[1]), y = g[0] * Math.sin(g[1]); call(c, X(x), Y(y), W * 0.62, Ht * 0.6, ['A gap', 'magnetic field has pushed the gas out'], W); }
    if (H.top && !small) call(c, X(-Math.hypot(isco(r.a), r.a) * 0.7), Y(-Math.hypot(isco(r.a), r.a) * 0.7), W * 0.06, Ht * 0.74, ['Last stable orbit', 'inside it, gas must fall'], W);
    if (!H.top && !small && magnetised(r)) call(c, X(-1.4), Y(-H.cut * 0.3), W * 0.04, Ht * 0.74, r.a > 0.01 ? ['Magnetic field, wound up by the spin', 'it carries power out along the axis'] : ['Magnetic field', 'held on the hole by the falling gas'], W);
}

// ── the words and the curves ─────────────────────────────────────────
const fmt = (x, n = 2) => Number(x).toLocaleString('en-US', { maximumSignificantDigits: n });
export const clockText = (s) => { const m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
const mean = (c) => c.reduce((a, b) => a + b, 0) / c.length, magnetised = (r) => r.curve.field.some((x) => x > 1);
function now() {
    const r = run(); if (!r) return ''; if (!magnetised(r)) return `The same ring of gas, without a magnetic field: it keeps circling. ${Number((mean(INDEX.runs.fast.curve.mdot) / mean(r.curve.mdot)).toPrecision(1)).toLocaleString('en-US')} times less gas falls in.`; const k = frameAt(r, H.t).k, b = r.bursts.find((x) => k >= x.peak && k <= x.low + 1), m = r.curve.mdot, avg = mean(m), rel = Math.round(100 * curveAt(m, r, H.t) / avg);
    if (b && r.curve.field[k] > 0.95 * r.curve.field[b.peak]) return `The magnetic field on the hole is at its strongest. Gas is falling in at ${rel}% of the average rate.`;
    if (b) return `Magnetic field is breaking out from the hole and shoving gas aside. Gas is falling in at ${rel}% of the average rate.`;
    const next = r.bursts.find((x) => x.peak > k); return `Gas falls in and drags magnetic field onto the hole. Infall is at ${rel}% of the average.${next && next.peak - k < 16 ? ' The field is close to breaking out.' : ''}`;
}
const NS = 'http://www.w3.org/2000/svg', el = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t != null) e.textContent = t; return e; };
let heads = [], chartOf = null;
function curves() {
    const host = $('bh-curves'), r = run(); if (!r) return; host.textContent = ''; heads = []; chartOf = r.name; const W = Math.max(280, host.clientWidth), P = [46, W - 12], T = r.frames - 1, x = (k) => P[0] + (P[1] - P[0]) * k / T, unit = r.mdotSun / mean(r.curve.mdot), F = INDEX.runs.fast, same = [F.mdotSun / mean(F.curve.mdot) * 1e9 * Math.max(...F.curve.mdot), Math.max(...F.curve.field), Math.max(...F.curve.flux)]; // every run on the first one's scale
    const rows = [['Gas falling in, billionths of a Sun a year', r.curve.mdot.map((v) => v * unit * 1e9), INK.model], ['Magnetic field through the hole’s edge, gauss', r.curve.field, INK.data], ['Radio brightness at 1.3 mm, Jy', r.curve.flux, INK.plain]], h = 74, Ht = rows.length * h + 24, s = el('svg', { width: W, height: Ht, viewBox: `0 0 ${W} ${Ht}`, role: 'img', 'aria-label': 'Three curves over the run: gas falling in, magnetic field on the hole, radio brightness' });
    rows.forEach(([name, v, col], n) => { const top = n * h + 18, bot = top + h - 26, hi = Math.max(same[n], ...v) * 1.08, y = (q) => bot - (bot - top) * q / hi; for (const g of [0, hi / 1.08]) { s.append(el('line', { x1: P[0], x2: P[1], y1: y(g), y2: y(g), stroke: INK.grid })); s.append(el('text', { x: P[0] - 6, y: y(g) + 4, fill: INK.dim, 'font-size': 11, 'text-anchor': 'end' }, fmt(g))); }
        for (const b of r.bursts) if (b.low - b.peak < 0.6 * T) s.append(el('rect', { x: x(b.peak), width: Math.max(2, x(b.low) - x(b.peak)), y: top, height: bot - top, fill: 'rgba(140,205,255,.13)' })); s.append(el('text', { x: P[0], y: top - 6, fill: INK.ink, 'font-size': 12 }, name)); s.append(el('path', { d: v.map((q, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)} ${y(q).toFixed(1)}`).join(''), fill: 'none', stroke: col, 'stroke-width': 1.8, 'stroke-linejoin': 'round' })); });
    for (let m = 0; m * 60 / TG_S <= T * r.every; m += 60) s.append(el('text', { x: x(m * 60 / TG_S / r.every), y: Ht - 6, fill: INK.dim, 'font-size': 11, 'text-anchor': 'middle' }, `${m / 60} h`));
    const head = el('line', { y1: 12, y2: Ht - 20, stroke: '#fff', 'stroke-width': 1.5 }); s.append(head); heads = [head, x]; const tip = document.createElement('div'); tip.className = 'sg-tip'; tip.hidden = true;
    const kOf = (e) => Math.max(0, Math.min(T, (e.clientX - s.getBoundingClientRect().left - P[0]) / (P[1] - P[0]) * T)); s.style.cursor = 'pointer'; s.addEventListener('pointerdown', (e) => { seek(kOf(e) * r.every); });
    s.addEventListener('pointermove', (e) => { const k = Math.round(kOf(e)); tip.hidden = false; tip.textContent = `${clockText(k * r.every * TG_S)}: ${fmt(rows[0][1][k])} billionths, field ${fmt(rows[1][1][k])} gauss, ${fmt(rows[2][1][k])} Jy`; tip.style.left = `${Math.min(W - tip.offsetWidth - 4, Math.max(4, x(k) + 8))}px`; tip.style.top = '20px'; }); s.addEventListener('pointerleave', () => { tip.hidden = true; }); host.append(s, tip);
}

// ── drawing ──────────────────────────────────────────────────────────
function fitCanvas(host, over) { const b = host.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = Math.max(2, b.width), Ht = Math.max(2, b.height), w = Math.round(W * d), h = Math.round(Ht * d); if (over.width !== w || over.height !== h) { over.width = w; over.height = h; } const c = over.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, Ht); return [c, W, Ht, d]; }
function draw() {
    const r = run(); if (!r) return; const [c1, w1, h1, d1] = fitCanvas($('bh-seen'), $('bh-seen-over')), [c2, w2, h2, d2] = fitCanvas($('bh-cut'), $('bh-cut-over'));
    if (seen) { seen.size(w1, h1, d1); const ok = seen.draw({ run: r, t: H.t, axes: axes(), u: EYE, span: H.span, peak: magnetised(r) ? r.peak : INDEX.runs.fast.peak, nu: 230e9, sky: 0.8, stars: [], tone: H.tone, best: H.best }); $('bh-load').hidden = ok; if (ok) overSeen(c1, w1, h1); }
    if (cut) { cut.size(w2, h2, d2); if (cut.draw({ run: r, t: H.t, top: H.top, span: H.cut, guides: H.guides, isco: isco(r.a) })) overCut(c2, w2, h2); }
    const s = $('bh-scrub'); if (document.activeElement !== s || H.playing) s.value = H.t / (r.frames * r.every) * 1000; $('bh-time').textContent = clockText(H.t * TG_S); if (heads.length) { const x = heads[1](Math.min(r.frames - 1, H.t / r.every)); heads[0].setAttribute('x1', x); heads[0].setAttribute('x2', x); }
}
function seek(t) { const r = run(); const T = r.frames * r.every; H.t = ((t % T) + T) % T; for (const b of bits) b.tail.length = 0; feed(); H.dirty = true; words(); }
let said = 0; function words() { said = performance.now(); const t = now(); if ($('bh-now').textContent !== t) $('bh-now').textContent = t; }
function loop(ts) {
    requestAnimationFrame(loop); const dt = Math.min(0.25, (ts - last) / 1000 || 0); last = ts; if (!visible || document.hidden || !run()) return;
    if (H.fly) { const f = H.fly, x = Math.min(1, (ts - f.t0) / f.ms), k = smooth(x); H.inc = f.from.inc + (f.to.inc - f.from.inc) * k; H.az = f.from.az + (f.to.az - f.from.az) * k; H.span = Math.exp(Math.log(f.from.span) + Math.log(f.to.span / f.from.span) * k); H.cut = Math.exp(Math.log(f.from.cut) + Math.log(f.to.cut / f.from.cut) * k); H.dirty = true; if (x >= 1) H.fly = null; }
    if (H.playing) { const r = run(), q0 = frameAt(r, H.t), adv = dt * H.rate / TG_S, t1 = H.t + adv, q1 = frameAt(r, t1); if (r.get(q1.k) && r.get(q1.next)) { const T = r.frames * r.every; H.t = t1 % T; moveBits(adv); H.dirty = true; H.wait = false; } else H.wait = true; if (q1.k !== q0.k || H.wait) feed(); }
    if (!H.dirty) { // standing still: draw the first picture once more, as sharp as it goes
        if (seen && !H.playing && !H.fly && !H.held && !H.sharp && ts - drew > 350) { const f = seen.fine; H.sharp = true; seen.fine = 1; H.best = true; draw(); H.best = false; seen.fine = f; } return; }
    H.dirty = false; H.sharp = false; draw(); if (ts - said > 700) words(); if (gov && H.playing && !seen.soft && drew && gov.tick(ts - drew, ts)) seen.fine = SHARP.findLast((x, k) => k === 0 || gov.has(`${x}`)); drew = ts;
}

// ── controls ─────────────────────────────────────────────────────────
function paint() {
    document.querySelectorAll('[data-bh-rate]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.bhRate === H.rate))); document.querySelectorAll('[data-bh-run]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bhRun === H.name))); document.querySelectorAll('[data-bh-cut]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.bhCut === 'top') === H.top)));
    $('bh-play').textContent = H.playing ? 'Pause' : 'Play'; $('bh-guides').checked = H.guides; $('bh-cut-cap').textContent = H.top ? 'Cut open, seen from above the disc' : 'Cut open, seen from the side';
}
async function useRun(name) { if (!INDEX.runs[name]) return; const had = run(); openRun(name); H.name = name; if (had && had !== run()) H.t = Math.min(H.t, (run().frames - 1) * run().every); bits.length = 0; paint(); feed(); curves(); facts(); H.dirty = true; words(); }
function facts() {
    const r = run(), rh = horizon(r.a), em = mean(r.curve.em); if (!magnetised(r)) { $('bh-facts').textContent = 'Its radio glow comes from electrons circling in a magnetic field, so this gas is dark. Only the cut shows it.'; return; }
    const dim = mean(INDEX.runs.fast.curve.flux) / mean(r.curve.flux);
    $('bh-facts').textContent = `Gas falls in at about ${fmt(r.mdotSun * 1e9)} billionths of a Sun a year. ${em > 0.01 ? `Magnetic power leaves the hole itself${em > 1 ? `, ${fmt(em)} times what the falling gas could give if all its mass became energy. So it comes from the spin` : ', out of its spin'}.` : 'No power leaves the hole itself.'} Its edge is ${fmt(2 * rh * AU_PER_RG * 149.5978707)} million km across. At the last stable orbit gas goes round in ${fmt(orbitMinutes(isco(r.a), r.a))} minutes.${dim > 1.5 ? ` The same gas glows ${fmt(dim, 1)} times fainter in radio here; the picture is brightened to match.` : ''}`;
}
const SHOW = {
    where() { useRun('fast'); H.guides = true; flyTo({ inc: 40, az: H.az, span: 16 }); },
    fall() { useRun(INDEX.runs.nofield ? 'nofield' : 'fast'); H.top = false; seek(0); flyTo({ cut: 44, inc: 62, span: 44 }); },
    spin() { useRun('still' in INDEX.runs ? 'still' : 'fast'); H.top = false; flyTo({ cut: 24, inc: 84, span: 24 }); },
    flare() { useRun('fast'); H.top = true; const b = run().bursts.slice().sort((x, y) => (run().curve.field[y.peak] - run().curve.field[y.low]) - (run().curve.field[x.peak] - run().curve.field[x.low]))[0]; if (b) seek(Math.round(b.peak + 0.2 * (b.low - b.peak)) * run().every); flyTo({ cut: 46, inc: 30, span: 30 }); },
};
function wire() {
    $('bh-play').onclick = () => { H.playing = !H.playing; H.dirty = true; paint(); }; $('bh-guides').onchange = (e) => { H.guides = e.target.checked; H.dirty = true; }; $('bh-scrub').oninput = (e) => { H.playing = false; paint(); seek(e.target.value / 1000 * run().frames * run().every); };
    document.querySelectorAll('[data-bh-rate]').forEach((b) => { b.onclick = () => { H.rate = +b.dataset.bhRate; H.playing = true; paint(); }; }); document.querySelectorAll('[data-bh-run]').forEach((b) => { b.onclick = () => useRun(b.dataset.bhRun); }); document.querySelectorAll('[data-bh-cut]').forEach((b) => { b.onclick = () => { H.top = b.dataset.bhCut === 'top'; bits.length = 0; H.dirty = true; paint(); }; });
    document.querySelectorAll('[data-bh-show]').forEach((b) => { b.onclick = () => { SHOW[b.dataset.bhShow](); H.playing = !still; paint(); document.querySelectorAll('[data-bh-show]').forEach((x) => x.setAttribute('aria-expanded', String(x === b))); document.querySelectorAll('[data-bh-answer]').forEach((x) => { x.hidden = x.dataset.bhAnswer !== b.dataset.bhShow; }); }; });
    const o = $('bh-seen-over'), P = new Map(); let pinch = 0; o.addEventListener('pointerdown', (e) => { o.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); H.fly = null; H.held = true; armed = true; }); const up = (e) => { P.delete(e.pointerId); H.held = P.size > 0; pinch = 0; }; o.addEventListener('pointerup', up); o.addEventListener('pointercancel', up);
    let armed = false; const zoom = (k) => { H.fly = null; H.span = Math.min(80, Math.max(9, H.span * k)); H.dirty = true; };
    o.addEventListener('pointermove', (e) => { const p = P.get(e.pointerId); if (!p) return; if (P.size === 1) { H.az -= (e.clientX - p[0]) * 0.4; H.inc = Math.min(176, Math.max(4, H.inc - (e.clientY - p[1]) * 0.35)); H.dirty = true; } P.set(e.pointerId, [e.clientX, e.clientY]); if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; } });
    o.addEventListener('wheel', (e) => { if (!armed) return; e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false }); o.addEventListener('blur', () => { armed = false; });
    o.addEventListener('keydown', (e) => { const k = { ArrowLeft: ['az', 5], ArrowRight: ['az', -5], ArrowUp: ['inc', 4], ArrowDown: ['inc', -4] }[e.key]; if (k) { H.fly = null; H[k[0]] += k[1]; H.inc = Math.min(176, Math.max(4, H.inc)); H.dirty = true; e.preventDefault(); } else if (e.key === '+' || e.key === '=') zoom(0.88); else if (e.key === '-') zoom(1.14); else if (e.key === ' ') { $('bh-play').click(); e.preventDefault(); } });
    const zc = $('bh-cut-over'); zc.addEventListener('wheel', (e) => { if (document.activeElement !== zc) return; e.preventDefault(); H.cut = Math.min(90, Math.max(6, H.cut * Math.exp(e.deltaY * 0.0012))); H.dirty = true; }, { passive: false }); zc.addEventListener('pointerdown', () => zc.focus()); zc.addEventListener('keydown', (e) => { if (e.key === '+' || e.key === '=') H.cut = Math.max(6, H.cut * 0.88); else if (e.key === '-') H.cut = Math.min(90, H.cut * 1.14); else return; H.dirty = true; });
    new IntersectionObserver((e) => { visible = e.at(-1).isIntersecting; H.dirty = true; }).observe($('bh-top')); new ResizeObserver(() => { H.dirty = true; if (run() && chartOf) curves(); }).observe($('bh-curves')); new ResizeObserver(() => { H.dirty = true; }).observe($('bh-seen'));
}
export async function start() {
    mountOrbitLab($('ol-panel')); wire(); paint();
    try { seen = createSeen($('bh-seen-gl'), { detail: q.get('detail') }); cut = createCut($('bh-cut-gl')); } catch (e) { $('bh-load').textContent = `The simulation could not be drawn (${e.message}).`; }
    if (!seen) $('bh-load').textContent = 'This browser has no WebGL2, so the simulation cannot be drawn. The experiments below still work.'; else gov = createFrameGovernor(SHARP.slice(1).map((x, k) => ({ id: `${x}`, on: seen.soft ? false : k < 2, maxFails: 2 })));
    try { const r = await fetch(new URL('index.json', BASE)); if (!r.ok) throw new Error(`HTTP ${r.status}`); INDEX = await r.json(); } catch (e) { $('bh-load').textContent = `The simulation’s files did not load (${e.message}). Reload to try again.`; return; }
    document.querySelectorAll('[data-bh-run]').forEach((b) => { b.hidden = !INDEX.runs[b.dataset.bhRun]; }); const n = q.get('run'); await useRun(INDEX.runs[n] ? n : 'fast'); if (q.has('m')) seek(+q.get('m')); requestAnimationFrame(loop);
}
start();
window.__hole = { H, seek, useRun, run, get seen() { return seen; }, get cut() { return cut; }, get index() { return INDEX; }, axes, draw, get wait() { return H.wait; }, openRun, now,
    /** One film frame: the moment t (GM/c³), the gas specks moved on by adv. Resolves when its frames are here; dry: moves the specks, draws nothing. */
    film: async (t, adv, o = {}) => { Object.assign(H, o, { playing: false, best: true }); const r = run(), q = frameAt(r, t); await r.want(q.k); await r.want(q.next); H.t = t; moveBits(adv); if (!o.dry) draw(); } };

/**
 * charts.js — SVG charts for the Sagittarius A* page. Numbers in, marks out.
 * Colours are the validated dark slots 1–3; every chart has hover values.
 */
export const C = Object.freeze({ data: '#338ced', model: '#e76624', plain: '#00a888', ink: '#cfd6ea', dim: '#8a93ad', grid: 'rgba(140,155,200,.16)' });
const NS = 'http://www.w3.org/2000/svg';
const el = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t != null) e.textContent = t; return e; };
function frame(host, H, pad) { const W = Math.max(280, host.clientWidth); host.textContent = ''; const s = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img' }); host.append(s); const tip = document.createElement('div'); tip.className = 'sg-tip'; tip.hidden = true; host.append(tip); return { W, H, s, tip, x0: pad[3], x1: W - pad[1], y0: H - pad[2], y1: pad[0] }; }
const text = (s, x, y, t, a = {}) => s.append(el('text', { x, y, fill: C.dim, 'font-size': 11, ...a }, t));
function hover(F, find) { F.s.addEventListener('pointermove', (e) => { const b = F.s.getBoundingClientRect(), q = find(e.clientX - b.left, e.clientY - b.top); F.tip.hidden = !q; if (!q) return; F.tip.textContent = q.t; const w = F.tip.offsetWidth; F.tip.style.left = `${Math.min(F.W - w - 4, Math.max(4, q.x + 10))}px`; F.tip.style.top = `${Math.max(2, q.y - 34)}px`; }); F.s.addEventListener('pointerleave', () => { F.tip.hidden = true; }); }

/** The EHT's amplitudes against baseline length, with the model's band and the plain ring. */
export function amplitudeChart(host, { rows, model, ring }) {
    const F = frame(host, 300, [14, 14, 40, 52]), lx = (u) => F.x0 + (F.x1 - F.x0) * u / 9, L0 = Math.log10(0.01), L1 = Math.log10(4), ly = (a) => F.y0 + (F.y1 - F.y0) * (Math.log10(Math.max(a, 0.01)) - L0) / (L1 - L0);
    F.s.setAttribute('aria-label', 'Signal strength against telescope separation: Event Horizon Telescope data of 7 April 2017, the page’s model, and a plain blurred ring');
    for (const a of [0.01, 0.03, 0.1, 0.3, 1, 3]) { F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: ly(a), y2: ly(a), stroke: C.grid })); text(F.s, F.x0 - 7, ly(a) + 4, a, { 'text-anchor': 'end' }); }
    for (let u = 0; u <= 8; u += 2) text(F.s, lx(u), F.y0 + 16, u, { 'text-anchor': 'middle' });
    text(F.s, (F.x0 + F.x1) / 2, F.H - 6, F.W < 560 ? 'telescope separation, billions of wavelengths' : 'distance between two telescopes, in billions of wavelengths (longer = finer detail)', { 'text-anchor': 'middle' }); text(F.s, 13, (F.y0 + F.y1) / 2, 'signal strength, Jy', { 'text-anchor': 'middle', transform: `rotate(-90 13 ${(F.y0 + F.y1) / 2})` });
    const path = (P, k) => P.map((q, i) => `${i ? 'L' : 'M'}${lx(q.u).toFixed(1)} ${ly(q[k]).toFixed(1)}`).join('');
    if (model) F.s.append(el('path', { d: path(model, 'hi') + path([...model].reverse(), 'lo').replace('M', 'L') + 'Z', fill: C.model, 'fill-opacity': 0.24 }));
    const pts = rows.map((r) => ({ x: lx(Math.hypot(r[4], r[5])), y: ly(r[6]), r })); for (const p of pts) F.s.append(el('circle', { cx: p.x, cy: p.y, r: 2.6, fill: C.data, 'fill-opacity': 0.75 }));
    if (ring) F.s.append(el('path', { d: path(ring, 'mid'), fill: 'none', stroke: C.plain, 'stroke-width': 2, 'stroke-dasharray': '6 4' })); if (model) F.s.append(el('path', { d: path(model, 'mid'), fill: 'none', stroke: C.model, 'stroke-width': 2 }));
    hover(F, (x, y) => { let b = null, d = 196; for (const p of pts) { const q = (p.x - x) ** 2 + (p.y - y) ** 2; if (q < d) { d = q; b = p; } } return b && { x: b.x, y: b.y, t: `${b.r[2]}–${b.r[3]}, ${b.r[1].toFixed(1)} h UT: ${b.r[6]} ± ${b.r[7]} Jy` }; });
}

/** Two stacked light curves on one time axis. t in ms. */
export function lightCurves(host, { t0, t1, radio, nir, flare }) {
    const F = frame(host, 250, [18, 14, 26, 46]), lx = (t) => F.x0 + (F.x1 - F.x0) * (t - t0) / (t1 - t0), hh = (t) => new Date(t).toISOString().slice(11, 16); F.s.setAttribute('aria-label', 'Simulated brightness over the last 12 hours, radio above and infrared below');
    const panel = (top, bot, lo, hi, log, ticks, name, P, col) => { const g = (v) => (log ? Math.log10(v) : v), y = (v) => bot + (top - bot) * (g(Math.min(hi, Math.max(lo, v))) - g(lo)) / (g(hi) - g(lo)); for (const a of ticks) { F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: y(a), y2: y(a), stroke: C.grid })); text(F.s, F.x0 - 6, y(a) + 4, a, { 'text-anchor': 'end' }); } text(F.s, F.x0, top - 6, name, { fill: C.ink }); if (P?.length) F.s.append(el('path', { d: P.map((q, i) => `${i ? 'L' : 'M'}${lx(q[0]).toFixed(1)} ${y(q[1]).toFixed(1)}`).join(''), fill: 'none', stroke: col, 'stroke-width': 1.8, 'stroke-linejoin': 'round' })); return y; };
    const m = (F.y0 + F.y1) / 2; panel(F.y1, m - 14, 1.5, 3.5, false, [2, 3], 'Radio, 1.3 mm (Jy), simulated', radio, C.data); const y = panel(m + 14, F.y0, 0.1, 100, true, [0.1, 1, 10, 100], 'Infrared, 2.2 μm (mJy), simulated', nir, C.model);
    F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: y(flare), y2: y(flare), stroke: C.dim, 'stroke-dasharray': '3 4' })); text(F.s, F.x1, y(flare) - 4, 'flare', { 'text-anchor': 'end' });
    for (let t = Math.ceil(t0 / 7.2e6) * 7.2e6; t <= t1; t += 7.2e6) text(F.s, lx(t), F.H - 8, hh(t), { 'text-anchor': 'middle' });
    const cur = el('line', { y1: F.y1, y2: F.y0, stroke: 'rgba(220,228,250,.4)', visibility: 'hidden' }); F.s.append(cur); const near = (P, t) => P?.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a), P[0]);
    F.s.addEventListener('pointerleave', () => cur.setAttribute('visibility', 'hidden')); hover(F, (x) => { if (x < F.x0 || x > F.x1) return null; const t = t0 + (t1 - t0) * (x - F.x0) / (F.x1 - F.x0), r = near(radio, t), n = near(nir, t); cur.setAttribute('x1', x); cur.setAttribute('x2', x); cur.setAttribute('visibility', 'visible'); return { x, y: 40, t: `${hh(t)} UT: ${r ? `${r[1].toFixed(2)} Jy` : '…'}, ${n ? `${n[1] < 10 ? n[1].toFixed(1) : n[1].toFixed(0)} mJy` : '…'}` }; });
}

/** How far apart two predictions drift. rows [year, μas]; marks: [[year, words]]; line: {v, name}. */
export function gapChart(host, { rows, marks, line, top }) {
    const F = frame(host, 210, [26, 14, 26, 46]), a = rows[0][0], b = rows.at(-1)[0], x = (t) => F.x0 + (F.x1 - F.x0) * (t - a) / (b - a), y = (v) => F.y0 - (F.y0 - F.y1) * Math.min(v, top) / top;
    F.s.setAttribute('aria-label', 'Distance on the sky between the star with and without spin, year by year'); years(F, x, a, b);
    for (let v = 0; v <= top; v += top > 400 ? 200 : top > 200 ? 100 : 50) { F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: y(v), y2: y(v), stroke: C.grid })); text(F.s, F.x0 - 7, y(v) + 4, v, { 'text-anchor': 'end' }); } text(F.s, F.x0 - 40, F.y1 - 12, 'μas', { fill: C.ink });
    passes(F, x, marks); F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: y(line.v), y2: y(line.v), stroke: C.ink, 'stroke-dasharray': '6 4', 'stroke-opacity': 0.7 })); text(F.s, F.x0 + 6, y(line.v) - 5, line.name, { fill: C.ink });
    F.s.append(el('path', { d: rows.map((q, i) => `${i ? 'L' : 'M'}${x(q[0]).toFixed(1)} ${y(q[1]).toFixed(1)}`).join(''), fill: 'none', stroke: C.model, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    hover(F, (px) => { if (px < F.x0 || px > F.x1) return null; const t = a + (b - a) * (px - F.x0) / (F.x1 - F.x0), q = rows.reduce((m, r) => (Math.abs(r[0] - t) < Math.abs(m[0] - t) ? r : m)); return { x: x(q[0]), y: y(q[1]), t: `${q[0].toFixed(1)}: ${q[1] < 1 ? 'less than 1' : Math.round(q[1])} μas apart` }; });
}
/** What would be known of the spin. rows [{year, sigma}], chi the spin set. */
export function knowChart(host, { rows, chi, marks }) {
    const F = frame(host, 210, [26, 14, 26, 46]), a = rows[0].year, b = rows.at(-1).year, x = (t) => F.x0 + (F.x1 - F.x0) * (t - a) / (b - a), y = (v) => F.y0 - (F.y0 - F.y1) * Math.min(1, Math.max(0, v));
    F.s.setAttribute('aria-label', 'Likely range of the spin, year by year'); years(F, x, a, b); for (const v of [0, 0.5, 1]) { F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: y(v), y2: y(v), stroke: C.grid })); text(F.s, F.x0 - 7, y(v) + 4, v, { 'text-anchor': 'end' }); } text(F.s, F.x0 - 40, F.y1 - 12, 'spin', { fill: C.ink });
    const at = (r, k) => `${x(r.year).toFixed(1)} ${y(chi + k * r.sigma).toFixed(1)}`; F.s.append(el('path', { d: `M${rows.map((r) => at(r, 1)).join('L')}L${[...rows].reverse().map((r) => at(r, -1)).join('L')}Z`, fill: C.model, 'fill-opacity': 0.3 })); F.s.append(el('line', { x1: F.x0, x2: F.x1, y1: y(chi), y2: y(chi), stroke: C.model, 'stroke-width': 2 })); passes(F, x, marks);
    hover(F, (px) => { if (px < F.x0 || px > F.x1) return null; const t = a + (b - a) * (px - F.x0) / (F.x1 - F.x0), q = rows.reduce((m, r) => (Math.abs(r.year - t) < Math.abs(m.year - t) ? r : m)); return { x: x(q.year), y: y(chi), t: q.sigma > 1 ? `${q.year.toFixed(1)}: still anything from 0 to 1` : `${q.year.toFixed(1)}: ${chi.toFixed(2)} ± ${q.sigma.toFixed(2)}` }; });
}
function years(F, x, a, b) { for (let t = Math.ceil(a / 5) * 5; t <= b; t += 5) text(F.s, x(t), F.H - 8, t, { 'text-anchor': t === b ? 'end' : 'middle' }); }
function passes(F, x, marks) { for (const [t, name] of marks) { F.s.append(el('line', { x1: x(t), x2: x(t), y1: F.y1, y2: F.y0, stroke: C.ink, 'stroke-opacity': 0.35 })); text(F.s, x(t) + 4, F.y1 + 9, name, { fill: C.dim }); } }

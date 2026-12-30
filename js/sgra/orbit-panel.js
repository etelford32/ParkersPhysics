/**
 * orbit-panel.js — "Throw something in": the experiment panel of sagittarius.html
 * ════════════════════════════════════════════════════════════════════════
 * Looks down on the plane the hole spins in. The motion is orbit-lab.js, exact; this draws it
 * and reads out the clocks. Two ways to watch: riding along (the thing's own clock: it crosses
 * the edge and is gone), and from far away (its light: it slows, reddens and fades at the edge
 * and is carried round by the spin). Both are true.
 */
import { launch, follow, at, outer, isco, lightRing, orbitSpeed, fadeTime } from './orbit-lab.js';
import { TG_S, RG_CM } from './flow.js';
import { C as INK } from './charts.js';

const O = { a: 0.94, r: 12, vphi: 0, vr: 0, light: false, far: false, t: 0, on: false, path: null, drag: null, rate: 6 }, D2 = 2 * Math.PI, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const AU = RG_CM / 1.495978707e13, sg = (x, n = 3) => Number(x).toLocaleString('en-US', { maximumSignificantDigits: n });
export const spell = (tg) => { const s = tg * TG_S; return s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${sg(s / 60, 2)} min` : `${sg(s / 3600, 2)} h`; };
/** How much harder gravity pulls the feet than the head of someone 2 m tall falling feet first, in units of Earth's gravity (2GM/r³ × 2 m). */
export const stretch = (r) => 2 * (2.99792458e10 / RG_CM) ** 2 * 200 / r ** 3 / 980.665;
const PRESETS = {
    drop: () => ({ r: 12, vphi: 0, vr: 0, light: false }), orbit: () => ({ r: Math.max(isco(O.a) * 1.6, 5), vphi: 'orbit', vr: 0, light: false }), close: () => ({ r: isco(O.a) * 0.9, vphi: 'orbit', vr: 0, light: false }),
    against: () => ({ r: Math.max(isco(O.a, -1) * 0.95, 4), vphi: 'against', vr: 0, light: false }), slow: () => ({ r: 12, vphi: 0.22, vr: 0, light: false }), light: () => ({ r: 14, vphi: 0.44, vr: -Math.sqrt(1 - 0.44 ** 2), light: true }),
};
/** The angle something is seen at from far away, where space near the edge is dragged round and round. */
const farAngle = (r, ph, a) => { if (a < 1e-6) return ph; const p = outer(a), m = 2 - p; return ph - a / (p - m) * Math.log(Math.max(r - p, 1e-12) / (r - m)); };
export function mountOrbitLab(host) {
    if (!host) return; const $ = (k) => host.querySelector(`[data-ol="${k}"]`), canvas = $('map'), plot = $('plot'); let W = 1, H = 1, last = 0, seen = true, dirty = true; const SPAN = 34;
    const place = (row) => { const [r, ph] = row; if (O.far) { const f = farAngle(r, ph, O.a) - farAngle(O.path.rows[0][0], O.path.rows[0][1], O.a); return [Math.hypot(r, O.a) * Math.cos(f), Math.hypot(r, O.a) * Math.sin(f)]; } const q = ph + Math.atan2(O.a, r) - Math.atan2(O.a, O.path.rows[0][0]); return [Math.hypot(r, O.a) * Math.cos(q), Math.hypot(r, O.a) * Math.sin(q)]; };
    function go(keep) { const b = launch({ a: O.a, r: O.r, vr: O.vr, vphi: O.vphi, light: O.light }); O.path = b ? follow(b, { tMax: 900, rMax: 60 }) : null; if (!keep) O.t = 0; O.on = !still && !keep; if (still) O.t = 1e9; dirty = true; paint(); }
    const end = () => { const R = O.path.rows; if (!O.far) return R.at(-1)[3]; const f = R.filter((x) => Number.isFinite(x[4]) && x[5] > 1e-4).at(-1); return f ? f[4] : R.at(-1)[2]; };
    const clock = () => (O.far ? 4 : O.light ? 2 : 3);
    function paint() {
        $('spin-v').textContent = sg(O.a, 2) || '0'; $('spin').value = O.a; $('dist').value = O.r; $('dist-v').textContent = `${sg(O.r * AU, 2)} AU`; $('push').value = O.vphi; $('push').disabled = O.light; $('push-v').textContent = O.light ? 'light' : `${Math.abs(Math.round(O.vphi * 100))}% of light speed${O.vphi > 0.005 ? ', with the spin' : O.vphi < -0.005 ? ', against it' : ''}`;
        host.querySelectorAll('[data-ol-far]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.olFar === '1') === O.far))); $('go').textContent = O.on ? 'Start again' : 'Let go';
    }
    function draw() {
        const d = Math.min(2, devicePixelRatio || 1), b = canvas.getBoundingClientRect(); W = b.width; H = b.height; if (W < 2) return; if (canvas.width !== Math.round(W * d)) canvas.width = Math.round(W * d); if (canvas.height !== Math.round(H * d)) canvas.height = Math.round(H * d); const c = canvas.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.fillStyle = '#05060c'; c.fillRect(0, 0, W, H);
        const px = Math.min(W, H) / SPAN, X = (x) => W / 2 + x * px, Y = (y) => H / 2 - y * px, a = O.a, ring = (r, col, dash = []) => { c.strokeStyle = col; c.lineWidth = 1.4; c.setLineDash(dash); c.beginPath(); c.arc(X(0), Y(0), Math.hypot(r, a) * px, 0, D2); c.stroke(); c.setLineDash([]); }, rh = outer(a);
        if (a > 0.01) { c.fillStyle = 'rgba(130,95,215,.2)'; c.beginPath(); c.arc(X(0), Y(0), Math.hypot(2, a) * px, 0, D2); c.fill(); ring(2, 'rgba(180,140,255,.8)'); } ring(isco(a), 'rgba(255,220,130,.75)', [7, 6]); ring(lightRing(a), 'rgba(140,205,255,.6)', [2, 5]);
        c.fillStyle = '#000'; c.beginPath(); c.arc(X(0), Y(0), Math.hypot(rh, a) * px, 0, D2); c.fill(); ring(rh, '#8cdcff');
        if (a > 0.01) { c.strokeStyle = 'rgba(180,140,255,.9)'; c.lineWidth = 2; const R = Math.hypot(rh, a) * px * 0.62, th = 0.6 + (O.t * 0.02) % D2; c.beginPath(); c.arc(X(0), Y(0), R, -th - 1.6, -th, false); c.stroke(); const e = [X(0) + R * Math.cos(-th - 1.6), Y(0) + R * Math.sin(-th - 1.6)]; c.beginPath(); c.arc(e[0], e[1], 3, 0, 7); c.fillStyle = '#b48cff'; c.fill(); }
        if (!O.path) return; const col = O.light ? '#ffe58f' : '#ffb47d', R = O.path.rows, cl = clock(); c.strokeStyle = col; c.globalAlpha = 0.85; c.lineWidth = 2; c.beginPath(); let first = true; for (const row of R) { if (row[cl] > O.t) break; if (O.far && !Number.isFinite(row[4])) break; const p = place(row); if (first) c.moveTo(X(p[0]), Y(p[1])); else c.lineTo(X(p[0]), Y(p[1])); first = false; } c.stroke(); c.globalAlpha = 1;
        const nowRow = at(O.path, Math.min(O.t, end()), cl), p = place(nowRow), fade = O.far && !O.light ? Math.max(0, Math.min(1, nowRow[5] * 1.6)) : 1, gone = !O.far && nowRow[0] < rh;
        if (O.drag) { c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(X(p[0]), Y(p[1])); c.lineTo(O.drag[0], O.drag[1]); c.stroke(); } c.globalAlpha = 0.15 + 0.85 * fade; c.fillStyle = gone ? '#8cdcff' : O.far && !O.light ? `rgb(255,${Math.round(90 + 140 * fade)},${Math.round(40 + 170 * fade)})` : col; c.beginPath(); c.arc(X(p[0]), Y(p[1]), O.light ? 4 : 6, 0, D2); c.fill(); c.globalAlpha = 1;
        read(nowRow); chart(nowRow);
    }
    function read(r) {
        const rh = outer(O.a), P = O.path, inside = r[0] < rh, own = $('own'), far = $('far'), sig = $('sig'), say = $('say');
        own.textContent = O.light ? 'none: light has no clock' : spell(r[3]); far.textContent = inside || !Number.isFinite(r[4]) ? 'never sees this' : spell(r[4]); sig.textContent = O.light ? '' : inside ? 'nothing gets out' : `${sg(100 * r[5], 2)}% of normal speed`; $('dist-now').textContent = inside ? 'inside the hole' : `${sg((r[0] - rh) * AU, 2)} AU above the edge`;
        let t; if (P.fate === 'in' && P.cross) t = O.light ? `The light is caught. It crosses the edge after ${spell(P.cross.t)} and never leaves.` : O.far ? `From far away you never see it cross. Its clock seems to slow down, and its light fades away with every ${spell(fadeTime(O.a))} that passes${O.a > 0.01 ? ', while the spin carries the last glimpse round and round' : ''}.` : `By its own clock it crosses the edge ${spell(P.cross.tau)} after you let go, and feels nothing special there: the pull on a person’s feet and head differs by only ${sg(stretch(rh), 1)} of Earth’s gravity.`;
        else if (P.fate === 'out') t = O.light ? `The light gets away, bent through ${Math.round(Math.abs(bent()) * 180 / Math.PI)}°.` : 'It gets away.'; else { const e = Math.min(...P.rows.map((x) => x[0])), f = Math.max(...P.rows.map((x) => x[0])); t = f - e < 0.05 * f ? `It goes round once in ${spell(D2 / Math.abs((P.rows.at(-1)[1] - P.rows[0][1]) / P.rows.at(-1)[2]))}, and keeps going.` : 'It swings in and out. Each swing starts from a new direction, because the hole’s gravity turns the whole path.'; }
        if (say.textContent !== t) say.textContent = t;
    }
    const bent = () => { const R = O.path.rows, dir = (i) => { const [p, q] = [i, i + 1].map((k) => { const [r, ph] = R[k], f = farAngle(r, ph, O.a); return [r * Math.cos(f), r * Math.sin(f)]; }); return Math.atan2(q[1] - p[1], q[0] - p[0]); }; let s = 0, prev = dir(0); for (let k = 1; k < R.length - 1; k++) { const d = dir(k); s += Math.atan2(Math.sin(d - prev), Math.cos(d - prev)); prev = d; } return s; };
    function chart(now) { // distance against time, on both clocks
        const d = Math.min(2, devicePixelRatio || 1), b = plot.getBoundingClientRect(), w = b.width, h = b.height; if (w < 2) return; plot.width = Math.round(w * d); plot.height = Math.round(h * d); const c = plot.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, w, h); const R = O.path.rows, rh = outer(O.a), fell = O.path.fate === 'in', T = fell ? (O.path.cross?.t ?? 60) * 1.9 : Math.min(R.at(-1)[2], 500), M = Math.max(...R.filter((x) => x[2] <= T).map((x) => x[0]), 4) * 1.05, x = (t) => 40 + (w - 50) * t / T, y = (r) => h - 24 - (h - 40) * r / M;
        c.font = '11px "Segoe UI", system-ui, sans-serif'; c.fillStyle = 'rgba(140,220,255,.13)'; c.fillRect(40, y(rh), w - 50, h - 24 - y(rh)); c.strokeStyle = INK.grid; c.lineWidth = 1; for (const q of [0, 0.5, 1]) { c.beginPath(); c.moveTo(x(q * T), 12); c.lineTo(x(q * T), h - 24); c.stroke(); c.fillStyle = INK.dim; c.textAlign = q === 1 ? 'right' : q ? 'center' : 'left'; c.fillText(spell(q * T), x(q * T), h - 8); } c.textAlign = 'left'; c.fillStyle = '#8cdcff'; c.fillText('inside the hole', 46, Math.min(h - 30, y(rh) + 13)); c.fillStyle = INK.dim; c.fillText('distance', 4, 10);
        for (const [k, col] of O.light ? [[2, '#ffe58f']] : [[4, INK.data], [3, INK.model]]) { c.strokeStyle = col; c.lineWidth = 2; c.beginPath(); let on = false; for (const r of R) { if (!Number.isFinite(r[k]) || r[k] > T) continue; if (on) c.lineTo(x(r[k]), y(r[0])); else c.moveTo(x(r[k]), y(r[0])); on = true; } c.stroke(); const v = k === 4 ? now[4] : now[k]; if (Number.isFinite(v) && v <= T) { c.fillStyle = col; c.beginPath(); c.arc(x(v), y(now[0]), 4, 0, 7); c.fill(); } }
    }
    const set = (o) => { O.light = false; O.vr = 0; Object.assign(O, o); if (o.vphi === 'orbit') O.vphi = orbitSpeed(O.r, O.a, 1); if (o.vphi === 'against') O.vphi = orbitSpeed(O.r, O.a, -1); go(); };
    host.querySelectorAll('[data-ol-do]').forEach((b) => { b.onclick = () => { host.querySelectorAll('[data-ol-do]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); set(PRESETS[b.dataset.olDo]()); }; }); host.querySelectorAll('[data-ol-far]').forEach((b) => { b.onclick = () => { O.far = b.dataset.olFar === '1'; O.t = 0; O.on = !still; if (still) O.t = 1e9; dirty = true; paint(); }; });
    const free = () => host.querySelectorAll('[data-ol-do]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
    $('spin').oninput = (e) => { O.a = +e.target.value; O.r = Math.max(O.r, outer(O.a) * 1.05); free(); go(); }; $('dist').oninput = (e) => { O.r = Math.max(+e.target.value, outer(O.a) * 1.05); free(); go(); }; $('push').oninput = (e) => { O.vphi = +e.target.value; O.vr = 0; free(); go(); }; $('go').onclick = () => go();
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !e.isPrimary) return; const b = canvas.getBoundingClientRect(), px = Math.min(W, H) / SPAN, x = (e.clientX - b.left - W / 2) / px; if (Math.abs(x) < 2) return; canvas.setPointerCapture(e.pointerId); O.on = false; O.t = 0; O.light = false; O.r = Math.min(16, Math.max(outer(O.a) * 1.1, Math.sqrt(Math.max(1, x * x - O.a * O.a)))); O.vr = O.vphi = 0; free(); go(true); O.t = 0; O.drag = [e.clientX - b.left, e.clientY - b.top]; dirty = true; });
    canvas.addEventListener('pointermove', (e) => { if (!O.drag) return; const b = canvas.getBoundingClientRect(), px = Math.min(W, H) / SPAN, x = (e.clientX - b.left - W / 2) / px - Math.hypot(O.r, O.a), y = -(e.clientY - b.top - H / 2) / px, k = Math.min(0.95, Math.hypot(x, y) / 9) / Math.max(1e-6, Math.hypot(x, y)); O.vr = x * k; O.vphi = y * k; O.drag = [e.clientX - b.left, e.clientY - b.top]; go(true); O.t = 0; dirty = true; }); const drop = () => { if (!O.drag) return; O.drag = null; go(); }; canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
    new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; dirty = true; }).observe(host); new ResizeObserver(() => { dirty = true; }).observe(canvas);
    const loop = (ts) => { requestAnimationFrame(loop); const dt = Math.min(0.1, (ts - last) / 1000); last = ts; if (!seen) return; if (O.on && O.path) { O.t += dt * O.rate; if (O.t >= end()) { O.t = end(); O.on = false; } dirty = true; } if (dirty) { dirty = false; draw(); } }; requestAnimationFrame(loop); set(PRESETS.drop());
    window.__orbits = { O, go, set, end };
}

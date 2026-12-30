/**
 * s301-panel.js — "S301: the star that could measure the spin", on sagittarius.html
 * ════════════════════════════════════════════════════════════════════════
 * Draws what s301.js works out and computes no motion of its own. The picture is at true
 * scale and nothing in it is exaggerated: the orbits are drawn after many closest
 * approaches, which is what makes a tenth of a degree a pass visible. Between two passes
 * the drawn orbit is a blend of both (display; the real one turns only near the hole).
 */
import * as K from './s301.js';
import { makeStar, nextPericentre, skyAt, yearOfMs, msOfYear, MAS_PER_AU } from './orbits.js';
import { INC, SPIN_PA } from './model.js';
import { holeAxes } from './camera.js';
import { C as INK, gapChart, knowChart } from './charts.js';

const N = 100, PLAY_S = 14, D = Math.PI / 180, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The direction the page's own simulation spins about, as an arrow [N, E, away]. */
export const PAGE_AXIS = (() => { const h = holeAxes(INC, SPIN_PA)[2]; return [h[1], -h[0], -h[2]]; })();
const WAYS = { with: () => ({ tilt: 0, lean: 90 }), against: () => ({ tilt: 180, lean: 90 }), side: () => ({ tilt: 90, lean: 90 }), page: (row) => K.spinAngles(row, PAGE_AXIS) };
const deg = (x, n = 2) => `${Math.abs(x).toFixed(n)}°`, sg = (x, n) => Number(x.toPrecision(n)).toLocaleString('en-US', { useGrouping: x >= 1e4 });

export function mountS301(host) {
    const $ = (k) => host.querySelector(`[data-s3="${k}"]`), cv = $('map'), S = { chi: 0.94, way: 'with', row: 0, view: 'face', pass: still ? N : 0, play: false, plain: null, spun: null }, plain = [null, null]; let seen = false, begun = false, last = 0, dirty = true, later = 0;
    const row = () => K.ROWS[S.row], angles = () => WAYS[S.way](row()), spin = () => (S.chi > 0 ? K.spinFrom(row(), { chi: S.chi, ...angles() }) : null);
    function work() { S.plain = plain[S.row] ||= K.turning(row(), null, N); const s = spin(); S.spun = s ? K.turning(row(), s, N) : S.plain; dirty = true; paint(); clearTimeout(later); later = setTimeout(charts, 60); }
    const mix = (T, p) => { const k = Math.min(N - 1, Math.floor(p)), f = p - k, a = T[k], b = T[k + 1], m = (u, v) => u.map((x, i) => x + f * (v[i] - x)), one = (u) => { const n = Math.hypot(...u); return u.map((x) => x / n); }; return { far: one(m(a.far, b.far)), up: one(m(a.up, b.up)), turned: a.turned + f * (b.turned - a.turned), tipped: a.tipped + f * (b.tipped - a.tipped), t: a.t + f * (b.t - a.t) }; };
    /** From the orbit's own axes [near, side, up] in AU to the screen, right and up. */
    function lens() {
        if (S.view === 'face') return (p) => [-p[0], -p[1]]; const a = angles();
        if (S.view === 'edge') { const q = S.chi > 0 && Math.sin(a.tilt * D) > 0.02 ? a.lean * D : Math.PI / 2, x = [Math.sin(q), -Math.cos(q)], g = Math.abs(x[0]) > 0.3 && x[0] > 0 ? -1 : 1; return (p) => [g * (p[0] * x[0] + p[1] * x[1]), p[2]]; }
        const A = K.axesOf(row()); return (p) => { const w = [0, 1, 2].map((k) => p[0] * A.near[k] + p[1] * A.side[k] + p[2] * A.up[k]); return [-w[1], w[0]]; };
    }
    /** The part of the plane every orbit up to this pass has covered, so the picture opens out as the orbit swings round. */
    function room(to, a, z) { const box = [0, 0, 0, 0], add = (n) => K.lap(row(), n, 60).forEach((p) => { const q = to(p); box[0] = Math.min(box[0], q[0]); box[1] = Math.max(box[1], q[0]); box[2] = Math.min(box[2], q[1]); box[3] = Math.max(box[3], q[1]); }); add(S.plain[0]); add(a); add(z); for (let q = 5; q < S.pass; q += 5) { add(S.plain[q]); add(S.spun[q]); } return box; }
    function draw() {
        const d = Math.min(2, devicePixelRatio || 1), b = cv.getBoundingClientRect(), W = b.width, H = b.height; if (W < 2) return; if (cv.width !== Math.round(W * d)) cv.width = Math.round(W * d); if (cv.height !== Math.round(H * d)) cv.height = Math.round(H * d);
        const c = cv.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.fillStyle = '#05060c'; c.fillRect(0, 0, W, H); const el = makeStar(row()).el, R = el.a * (1 + el.e), to = lens(), a = mix(S.plain, S.pass), z = mix(S.spun, S.pass), same = S.chi === 0, bx = room(to, a, z), k = Math.min((W - 170) / (bx[1] - bx[0]), (H - 110) / Math.max(1, bx[3] - bx[2])), cx = (bx[0] + bx[1]) / 2, cy = (bx[2] + bx[3]) / 2, X = (q) => W / 2 + (q[0] - cx) * k, Y = (q) => H / 2 - 8 - (q[1] - cy) * k, O = [0, 0];
        const path = (now, col, w, al, dash) => { c.beginPath(); K.lap(row(), now).forEach((p, i) => { const q = to(p); if (i) c.lineTo(X(q), Y(q)); else c.moveTo(X(q), Y(q)); }); c.strokeStyle = col; c.lineWidth = w; c.globalAlpha = al; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; };
        if (S.view !== 'edge') for (let q = 10; q < S.pass; q += 10) { path(S.plain[q], INK.data, 1, 0.28); if (!same) path(S.spun[q], INK.model, 1, 0.28); }
        path(S.plain[0], '#aab3cb', 1, 0.6, [3, 4]); path(a, INK.data, 2, 1); if (!same) path(z, INK.model, 2, 1);
        const lab = [], tag = (s, x, y, col, al = 'left') => { c.font = '600 12px "Segoe UI", system-ui, sans-serif'; const w = c.measureText(s).width; let l = al === 'right' ? x - w : x; l = Math.min(W - w - 6, Math.max(6, l)); y = Math.min(H - 8, Math.max(16, y)); while (lab.some((q) => l < q[0] + q[2] + 6 && l + w + 6 > q[0] && Math.abs(y - q[1]) < 15)) y += 15; lab.push([l, y, w]); c.lineWidth = 3; c.strokeStyle = 'rgba(4,5,12,.9)'; c.strokeText(s, l, y); c.fillStyle = col; c.fillText(s, l, y); };
        const end = (n) => to(n.far.map((v) => v * R)), out = (q) => (q[0] < 0 ? [X(q) - 8, 'right'] : [X(q) + 8, 'left']); c.fillStyle = '#ffb884'; c.beginPath(); c.arc(X(O), Y(O), 3, 0, 7); c.fill(); tag('black hole', X(O) + 9, Y(O) + 18, '#ffb884');
        if (S.view === 'earth') { const f = (p) => [-p[1] / MAS_PER_AU, p[2] / MAS_PER_AU]; c.fillStyle = '#ffd68c'; for (const p of K.POINTS) { const q = f(p); c.beginPath(); c.arc(X(q), Y(q), 2.6, 0, 7); c.fill(); } const w = skyAt(makeStar(row()), yearOfMs(Date.now())), q = [-w.dRA / MAS_PER_AU, w.dDec / MAS_PER_AU]; c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(X(q), Y(q), 6, 0, 7); c.stroke(); tag('where it is today', X(q) + 10, Y(q) - 8, '#fff'); }
        const gap = z.turned - a.turned; if (S.view === 'face' && Math.abs(gap) > 1.2) { const g = [end(a), end(z)].map((q) => Math.atan2(q[1], q[0])), r = R * 0.62 * k, m = g[0] + Math.atan2(Math.sin(g[1] - g[0]), Math.cos(g[1] - g[0])) / 2; c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(X(O), Y(O), r, -g[0], -g[1], Math.sin(g[1] - g[0]) > 0); c.stroke(); tag(deg(gap, 1), X(O) + (r + 12) * Math.cos(m) - 14, Y(O) - (r + 12) * Math.sin(m) + 4, '#fff'); }
        if (S.pass > 0.5 && !same) { const p = end(a), q = end(z), P = out(p), Q = out(q); tag('no spin', P[0], Y(p) + 4, '#7fb6f5', P[1]); tag('with spin', Q[0], Y(q) + 4, '#ff9a5e', Q[1]); }
        const L = [1000, 500, 200, 100].find((v) => v * k < W * 0.3) || 100, bar = L * k; c.strokeStyle = '#e8edfa'; c.lineWidth = 2; c.beginPath(); c.moveTo(14, H - 19); c.lineTo(14, H - 14); c.lineTo(14 + bar, H - 14); c.lineTo(14 + bar, H - 19); c.stroke(); c.font = '12px "Segoe UI", system-ui, sans-serif'; c.fillStyle = '#e8edfa'; c.fillText(`${L} AU`, 14, H - 25); S.shown = { a, z, R, px: (p) => { const q = to(p); return [X(q), Y(q)]; } };
    }
    function paint() {
        const g = angles(), one = S.plain[1], sp = S.spun[1], p = Math.round(S.pass), A = S.plain[p], Z = S.spun[p], dT = Z.turned - A.turned, year = Math.floor(A.t), n = nextPericentre(makeStar(row()), yearOfMs(Date.now()));
        $('chi').value = S.chi; $('chi-v').textContent = S.chi === 0 ? 'none' : `${S.chi.toFixed(2)} of the maximum`; $('pass').value = S.pass; $('pass-v').textContent = p ? `${p} pass${p > 1 ? 'es' : ''}, year ${year}` : 'the orbit today'; $('play').textContent = S.play ? 'Pause' : S.pass >= N ? 'Play again' : 'Play';
        host.querySelectorAll('[data-s3-way]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s3Way === S.way))); host.querySelectorAll('[data-s3-row]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.s3Row === S.row))); host.querySelectorAll('[data-s3-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s3View === S.view))); $('dots').hidden = S.view !== 'earth';
        const add = sp.turned - one.turned; $('grav').textContent = deg(one.turned); $('spin').textContent = Math.abs(add) < 0.0005 ? 'nothing' : Math.abs(add) < 0.003 ? 'almost nothing' : `${add < 0 ? '−' : '+'}${deg(add, 3)}`; $('tip').textContent = sp.tipped < 0.0005 ? 'not at all' : deg(sp.tipped, 3); $('next').textContent = `${new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(msOfYear(n.t))} ± ${Math.max(1, Math.round(n.sigma * 12))} mo`;
        const lead = p === 1 ? `After the next closest approach, in ${year}` : `After ${p} more closest approaches, in the year ${year}`, few = (v) => deg(v, Math.abs(v) < 0.1 ? 3 : Math.abs(v) < 1 ? 2 : 1), whole = (v) => (p < 10 ? deg(v, 1) : `${Math.round(v)}°`), tips = Math.sin(g.tilt * D) > 0.02; let t;
        if (!p) t = S.chi === 0 ? 'The orbit today. Press Play to watch gravity alone turn it.' : 'The orbit today is the same either way, because it was measured after the last closest approach. Press Play to run 870 years.';
        else if (S.chi === 0) t = `${lead}, gravity alone has turned the orbit by ${whole(A.turned)}. Its plane has not tipped at all, and never will.`;
        else if (S.view === 'edge' && tips) t = `${lead}, the spin has tipped the orbit’s plane by ${few(Z.tipped)}. Without spin it would stay flat for ever, so a tipping plane is the clearest mark a spin can leave.`;
        else t = `${lead}, gravity has turned the orbit by ${whole(A.turned)}, and the spin makes that ${few(dT)} ${dT < 0 ? 'less' : 'more'}.${tips ? ` Its plane has also tipped by ${few(Z.tipped)}: look along its edge to see that.` : ' Its plane has not tipped, because the hole spins about the same line as the orbit.'}`;
        if (S.way === 'page' && S.chi > 0) t += ` The gas on this page turns about a line ${Math.round(g.tilt)}° from this orbit’s.`; if ($('say').textContent !== t && !S.play) $('say').textContent = t;
    }
    function charts() {
        const a = K.onward(row(), null), z = K.onward(row(), spin()), rows = []; for (let t = 2026; t <= 2045.001; t += 0.05) rows.push([t, S.chi ? K.apart(a, z, t) : 0]);
        const P = a.el.period, t0 = row().tPeri[0], marks = [1, 2].map((k) => [t0 + k * P, k === 1 ? (host.clientWidth < 560 ? 'closest' : 'closest approach') : 'and again']), top = Math.max(150, Math.ceil(Math.max(...rows.map((r) => r[1])) / 50) * 50);
        gapChart($('gap'), { rows, marks, line: { v: 100, name: 'one night, 100 μas' }, top }); const ys = []; for (let t = 2027; t <= 2045.001; t += 0.25) ys.push(t); knowChart($('know'), { rows: S.known = K.forecast(row(), { chi: S.chi, ...angles() }, ys), chi: S.chi, marks }); S.gap = rows;
    }
    let busy = false; $('chi').oninput = (e) => { S.chi = +e.target.value; if (busy) return; busy = true; requestAnimationFrame(() => { busy = false; work(); }); };
    host.querySelectorAll('[data-s3-way]').forEach((b) => { b.onclick = () => { S.way = b.dataset.s3Way; if (S.way === 'side' && S.view === 'face') S.view = 'edge'; else if (S.way !== 'side' && S.way !== 'page' && S.view === 'edge') S.view = 'face'; S.play = false; work(); }; }); host.querySelectorAll('[data-s3-row]').forEach((b) => { b.onclick = () => { S.row = +b.dataset.s3Row; work(); }; }); host.querySelectorAll('[data-s3-view]').forEach((b) => { b.onclick = () => { S.view = b.dataset.s3View; dirty = true; paint(); }; });
    const run = (on) => { S.play = on; if (on && S.pass >= N) S.pass = 0; if (on) $('say').textContent = 'Each closest approach turns the orbit a little further.'; last = 0; dirty = true; paint(); }; $('play').onclick = () => run(!S.play); $('pass').oninput = (e) => { S.play = false; S.pass = +e.target.value; dirty = true; paint(); };
    new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; dirty = true; if (e.at(-1).intersectionRatio > 0.6 && !begun) { begun = true; if (!still && S.pass === 0) run(true); } }, { threshold: [0, 0.65] }).observe(cv); let w0 = 0; new ResizeObserver(() => { dirty = true; const w = host.clientWidth; if (w0 && w !== w0) { clearTimeout(later); later = setTimeout(charts, 120); } w0 = w; }).observe(cv);
    const loop = (ts) => { requestAnimationFrame(loop); if (!seen) { last = 0; return; } if (S.play) { if (last) { S.pass = Math.min(N, S.pass + Math.min(0.1, (ts - last) / 1000) * N / PLAY_S); if (S.pass >= N) S.play = false; paint(); } last = ts; dirty = true; } if (dirty) { dirty = false; draw(); } };
    work(); requestAnimationFrame(loop); window.__s301 = { S, K, work, run, angles }; return window.__s301;
}

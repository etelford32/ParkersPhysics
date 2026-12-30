/**
 * overlay.js — orbits, names, comparison circles, scale bar and compass over the
 * picture (2D canvas; the stars themselves too when there is no WebGL). Positions come from orbits.js; this only projects
 * and draws. Turning the view (camera.js) uses the stars' real depth.
 */
import { MAS_PER_AU, skyAt, orbitPath } from './orbits.js';
import { edgeAt } from './lens-map.js';
import { RG_MUAS } from './flow.js';
import { HOME, turn, isHome, project as see } from './camera.js';
const D = Math.PI / 180, UAS_AU = MAS_PER_AU * 1000;
export const STAR_COLOURS = Object.freeze({ e: '#a9c8ff', l: '#ffb27a', '': '#c9cede' });
/** Sizes to compare with: orbit radii in AU. */
export const COMPARE = Object.freeze([['Mercury’s orbit', 0.387], ['Earth’s orbit', 1], ['Jupiter’s orbit', 5.2], ['Neptune’s orbit', 30.1]]);

/** (east, north, away) in μas → [x right, y up, toward, enlargement] on screen, or null behind the camera. */
export const project = (e, n, a, view) => see(e, n, a, view.q || HOME, view.u || 0);
const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x)), q = x / p; return (q >= 5 ? 5 : q >= 2 ? 2 : 1) * p; };
export const sizeText = (u) => (u >= 1e6 ? `${+(u / 1e6).toPrecision(3)}″` : u >= 1000 ? `${+(u / 1000).toPrecision(3)} mas` : `${+u.toPrecision(3)} μas`);
export const auText = (au) => (au >= 63241 ? `${(au / 63241).toFixed(2)} light-years` : au >= 100 ? `${Math.round(au).toLocaleString('en-US')} AU` : `${+au.toPrecision(2)} AU`);

/** others: second orbits a star may be on instead; from Earth they look the same, so they are drawn only when the view is turned. */
export function createOverlay(stars, others = []) {
    let paths = null, paths2 = null; const hit = [];
    return {
        hit,
        draw(cx, W, H, v, t) {
            const k = H / v.span, X = (x) => W / 2 + x * k, Y = (y) => H / 2 - y * k, boxes = []; hit.length = 0;
            const free = (x, y, w, h) => !boxes.some((b) => x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]);
            const label = (s, x, y, col, bold) => { cx.font = `${bold ? 600 : 500} 12px "Segoe UI", system-ui, sans-serif`; const w = cx.measureText(s).width; if (x < 4 || x + w > W - 4 || y < 14 || y > H - 6 || !free(x - 3, y - 12, w + 6, 16)) return false; boxes.push([x - 3, y - 12, w + 6, 16]); cx.lineWidth = 3; cx.strokeStyle = 'rgba(4,5,12,.85)'; cx.strokeText(s, x, y); cx.fillStyle = col; cx.fillText(s, x, y); return true; };
            (v.keepOut || []).forEach((b) => boxes.push(b)); cx.lineJoin = 'round';
            // comparison circles: only while they are a sensible size on screen
            if (v.guides) for (const [name, au] of COMPARE) { const r = au * UAS_AU * k; if (r < 14 || r > H * 0.47) continue; cx.setLineDash([2, 5]); cx.lineWidth = 1; cx.strokeStyle = 'rgba(160,178,220,.5)'; cx.beginPath(); cx.arc(W / 2, H / 2, r, 0, 7); cx.stroke(); cx.setLineDash([]); label(`size of ${name}`, W / 2 + r * 0.72 + 5, H / 2 + r * 0.72 + 11, '#a3b0cf'); }
            if (v.span > 1500) label('Sgr A*', W / 2 + 14, H / 2 - 9, '#ffb884', true); // first, so that no star's name takes its place
            if (v.span > 4000 && (v.orbitsW ?? 1) > 0.004) {
                cx.globalAlpha = v.orbitsW ?? 1;
                paths ||= stars.map((s) => orbitPath(s, t, 200)); const at = stars.map((s) => { const q = skyAt(s, t); return { s, q, p: project(q.dRA * 1000, q.dDec * 1000, q.away * UAS_AU, v) }; }).filter((s) => s.p).sort((a, b) => a.p[2] - b.p[2]);
                if (v.orbits) stars.forEach((s, i) => { const on = s.name === v.sel, P = paths[i], pts = []; for (let j = 0; j < P.length; j += 3) pts.push(project(P[j] * 1000, P[j + 1] * 1000, P[j + 2] * UAS_AU, v));
                    // turned, the near side of an orbit is drawn stronger than the far side
                    for (const [lo, hi, al] of v.u ? [[0, 0.85, 0.11], [0.85, 1, 0.19], [1, 1.25, 0.32], [1.25, 99, 0.5]] : [[0, 99, 0.17]]) { cx.beginPath(); for (let j = 1; j < pts.length; j++) { const p = pts[j - 1], q = pts[j]; if (!p || !q || p[3] < lo || p[3] >= hi) continue; cx.moveTo(X(p[0]), Y(p[1])); cx.lineTo(X(q[0]), Y(q[1])); } cx.lineWidth = on ? 1.6 : 1; cx.strokeStyle = on ? `rgba(255,214,140,${v.u ? Math.min(1, 0.35 + 2 * al) : 0.95})` : `rgba(150,170,215,${al})`; cx.stroke(); } });
                if (v.u && v.span < 4e6) { paths2 ||= others.map((s) => orbitPath(s, t, 200)); others.forEach((s, i) => { const P = paths2[i], on = s.name === v.sel; cx.beginPath(); let up = true; for (let j = 0; j < P.length; j += 3) { const p = project(P[j] * 1000, P[j + 1] * 1000, P[j + 2] * UAS_AU, v); if (!p) { up = true; continue; } if (up) cx.moveTo(X(p[0]), Y(p[1])); else cx.lineTo(X(p[0]), Y(p[1])); up = false; } cx.setLineDash([5, 5]); cx.lineWidth = 1; cx.strokeStyle = on ? 'rgba(255,214,140,.75)' : 'rgba(150,170,215,.42)'; if (v.orbits) cx.stroke(); cx.setLineDash([]); const q = skyAt(s, t), p = project(q.dRA * 1000, q.dDec * 1000, q.away * UAS_AU, v); if (p) { const x = X(p[0]), y = Y(p[1]); cx.strokeStyle = '#dfe6f7'; cx.lineWidth = 1.2; cx.beginPath(); cx.arc(x, y, 3.2, 0, 7); cx.stroke(); hit.push({ name: s.name, x, y, r: 3 }); if (label(`${s.name}, or here`, x + 9, y + 4, '#dfe6f7')) { /* named */ } } }); }
                const order = [...at].sort((a, b) => (b.s.name === v.sel) - (a.s.name === v.sel) || !!b.s.row.alt - !!a.s.row.alt || a.s.row.mK - b.s.row.mK);
                for (const { s, p } of at) { const x = X(p[0]), y = Y(p[1]), r = Math.max(1.7, 1.7 + (17.5 - s.row.mK) * 0.62) * Math.min(2.2, Math.max(0.6, p[3])); if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue; if (!v.lit) { const col = STAR_COLOURS[s.row.sp || '']; const g = cx.createRadialGradient(x, y, 0, x, y, r * 3.2); g.addColorStop(0, col); g.addColorStop(0.3, `${col}88`); g.addColorStop(1, `${col}00`); cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, r * 3.2, 0, 7); cx.fill(); cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(x, y, r * 0.62, 0, 7); cx.fill(); } hit.push({ name: s.name, x, y, r }); if (s.name === v.sel) { cx.strokeStyle = '#ffd68c'; cx.lineWidth = 1.5; cx.beginPath(); cx.arc(x, y, r + 6, 0, 7); cx.stroke(); } }
                const cross = [W / 2 - 9, H / 2 - 9, 18, 18]; boxes.push(cross); let n = 0; const far = v.span > 4e6; for (const { s, p } of order) { if ((n > 13 || far) && s.name !== v.sel) { if (far) continue; break; } if (label(s.name, X(p[0]) + 9, Y(p[1]) + 4, s.name === v.sel ? '#ffd68c' : '#dfe6f7', s.name === v.sel)) n++; }
                cx.globalAlpha = 1;
            }
            // the stars whose winds feed the hole
            if (v.span > 1.6e6 && v.names) for (const { name, p } of v.feeders || []) { const x = X(p[0]), y = Y(p[1]); label(name, x + 10, y + 4, '#cfe0ff'); }
            if (v.span > 1500) { cx.strokeStyle = '#ff9a4d'; cx.lineWidth = 1.5; const a = W / 2, b = H / 2; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { cx.beginPath(); cx.moveTo(a + i * 5, b + j * 5); cx.lineTo(a + i * 12, b + j * 12); cx.stroke(); } }
            // the shadow's calculated edge
            if (v.edge && v.span < 1500 && v.map) { const e = v.map.edge, c = Math.cos(v.pa * D), s = Math.sin(v.pa * D); cx.setLineDash([4, 4]); cx.lineWidth = 1.2; cx.strokeStyle = 'rgba(150,215,255,.85)'; cx.beginPath(); for (let j = 0; j <= 180; j++) { const q = j / 180 * 2 * Math.PI, r = edgeAt(e.r, q), al = (e.cx + r * Math.cos(q)) * RG_MUAS, be = (e.cy + r * Math.sin(q)) * RG_MUAS, x = al * c - be * s, y = al * s + be * c; if (j) cx.lineTo(X(x), Y(y)); else cx.moveTo(X(x), Y(y)); } cx.stroke(); cx.setLineDash([]); }
            // the spin axis, when the view is turned and the grid is on
            if (v.axis && v.span < 1500) { const g = RG_MUAS, at = (m) => { const w = turn(v.q, v.axis.map((c) => c * m * g)), k2 = 1 - w[2] * (v.u || 0); return k2 < 0.1 ? null : [X(w[0] / k2), Y(w[1] / k2)]; }; cx.lineWidth = 1.3; cx.setLineDash([3, 4]); cx.strokeStyle = 'rgba(150,205,235,.8)'; for (const s of [-1, 1]) { const a = at(5 * s), b = at(14 * s); if (a && b) { cx.beginPath(); cx.moveTo(...a); cx.lineTo(...b); cx.stroke(); if (s > 0) label('spin axis', b[0] + 6, b[1] + 4, '#a9d4ea'); } } cx.setLineDash([]); }
            // scale bar and compass
            const L = nice(v.span * W / H * 0.24), w = L * k, bx = 16, by = H - (v.bottom || 20); cx.lineWidth = 2; cx.strokeStyle = '#e8edfa'; cx.beginPath(); cx.moveTo(bx, by - 5); cx.lineTo(bx, by); cx.lineTo(bx + w, by); cx.lineTo(bx + w, by - 5); cx.stroke(); boxes.length = 0; label(`${sizeText(L)} = ${auText(L / UAS_AU)}`, bx, by - 10, '#e8edfa');
            let put = null; const nx = W - 46, ny = H - (v.bottom || 20) - 20, ax = (e, n, s, aw = 0) => { const p = see(e, n, aw, v.q || HOME); cx.lineWidth = 1.4; cx.strokeStyle = '#c3cce2'; cx.beginPath(); cx.moveTo(nx, ny); cx.lineTo(nx + p[0] * 24, ny - p[1] * 24); cx.stroke(); cx.fillStyle = '#c3cce2'; cx.font = '600 11px "Segoe UI", system-ui, sans-serif'; const X1 = nx + p[0] * 33, Y1 = ny - p[1] * 33 + 4; if (Math.hypot(p[0], p[1]) > 0.3 && !put?.some((q) => Math.hypot(q[0] - X1, q[1] - Y1) < 20)) { const w1 = cx.measureText(s).width; cx.fillText(s, Math.min(W - 5 - w1, X1 - w1 / 2), Y1); (put ||= []).push([X1, Y1]); } }; if (v.q && !isHome(v.q)) ax(0, 0, 'Earth', -1); ax(0, 1, 'N'); ax(1, 0, 'E');
        },
    };
}

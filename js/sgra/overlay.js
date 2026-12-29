/**
 * overlay.js — stars, orbits, comparison circles, scale bar and compass over
 * the picture (2D canvas). Positions come from orbits.js; this only projects
 * and draws. Turning the view (yaw, pitch) uses the stars' real depth.
 */
import { MAS_PER_AU, skyAt, orbitPath } from './orbits.js';
import { edgeAt } from './lens-map.js';
import { RG_MUAS } from './flow.js';
const D = Math.PI / 180, UAS_AU = MAS_PER_AU * 1000;
export const STAR_COLOURS = Object.freeze({ e: '#a9c8ff', l: '#ffb27a', '': '#c9cede' });
/** Sizes to compare with: orbit radii in AU. */
export const COMPARE = Object.freeze([['Mercury’s orbit', 0.387], ['Earth’s orbit', 1], ['Jupiter’s orbit', 5.2], ['Neptune’s orbit', 30.1]]);

/** (east, north, away) in μas → screen axes (x right, y up), for a view turned by yaw about north then pitch. */
export function project(e, n, a, view) { const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch), x = -e * cy + a * sy, z = e * sy + a * cy; return [x, n * cp - z * sp, z * cp + n * sp]; }
const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x)), q = x / p; return (q >= 5 ? 5 : q >= 2 ? 2 : 1) * p; };
export const sizeText = (u) => (u >= 1e6 ? `${+(u / 1e6).toPrecision(3)}″` : u >= 1000 ? `${+(u / 1000).toPrecision(3)} mas` : `${+u.toPrecision(3)} μas`);
export const auText = (au) => (au >= 63241 ? `${(au / 63241).toFixed(2)} light-years` : au >= 100 ? `${Math.round(au).toLocaleString('en-US')} AU` : `${+au.toPrecision(2)} AU`);

export function createOverlay(stars) {
    let paths = null; const hit = [];
    return {
        hit,
        draw(cx, W, H, v, t) {
            const k = H / v.span, X = (x) => W / 2 + x * k, Y = (y) => H / 2 - y * k, boxes = []; hit.length = 0;
            const free = (x, y, w, h) => !boxes.some((b) => x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]);
            const label = (s, x, y, col, bold) => { cx.font = `${bold ? 600 : 500} 12px "Segoe UI", system-ui, sans-serif`; const w = cx.measureText(s).width; if (x < 4 || x + w > W - 4 || y < 14 || y > H - 6 || !free(x - 3, y - 12, w + 6, 16)) return false; boxes.push([x - 3, y - 12, w + 6, 16]); cx.lineWidth = 3; cx.strokeStyle = 'rgba(4,5,12,.85)'; cx.strokeText(s, x, y); cx.fillStyle = col; cx.fillText(s, x, y); return true; };
            (v.keepOut || []).forEach((b) => boxes.push(b)); cx.lineJoin = 'round';
            // comparison circles: only while they are a sensible size on screen
            if (v.guides) for (const [name, au] of COMPARE) { const r = au * UAS_AU * k; if (r < 14 || r > H * 0.47) continue; cx.setLineDash([2, 5]); cx.lineWidth = 1; cx.strokeStyle = 'rgba(160,178,220,.5)'; cx.beginPath(); cx.arc(W / 2, H / 2, r, 0, 7); cx.stroke(); cx.setLineDash([]); label(`size of ${name}`, W / 2 + r * 0.72 + 5, H / 2 + r * 0.72 + 11, '#a3b0cf'); }
            if (v.span > 4000) {
                paths ||= stars.map((s) => orbitPath(s, t, 200)); const at = stars.map((s) => { const q = skyAt(s, t); return { s, q, p: project(q.dRA * 1000, q.dDec * 1000, q.away * UAS_AU, v) }; });
                if (v.orbits) stars.forEach((s, i) => { const on = s.name === v.sel, P = paths[i]; cx.beginPath(); for (let j = 0; j < P.length; j += 3) { const p = project(P[j] * 1000, P[j + 1] * 1000, P[j + 2] * UAS_AU, v); if (j) cx.lineTo(X(p[0]), Y(p[1])); else cx.moveTo(X(p[0]), Y(p[1])); } cx.lineWidth = on ? 1.6 : 1; cx.strokeStyle = on ? 'rgba(255,214,140,.95)' : 'rgba(150,170,215,.17)'; cx.stroke(); });
                const order = [...at].sort((a, b) => (b.s.name === v.sel) - (a.s.name === v.sel) || a.s.row.mK - b.s.row.mK);
                for (const { s, p } of at) { const x = X(p[0]), y = Y(p[1]), r = Math.max(1.7, 1.7 + (17.5 - s.row.mK) * 0.62); if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue; const col = STAR_COLOURS[s.row.sp || '']; const g = cx.createRadialGradient(x, y, 0, x, y, r * 3.2); g.addColorStop(0, col); g.addColorStop(0.3, `${col}88`); g.addColorStop(1, `${col}00`); cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, r * 3.2, 0, 7); cx.fill(); cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(x, y, r * 0.62, 0, 7); cx.fill(); hit.push({ name: s.name, x, y, r }); if (s.name === v.sel) { cx.strokeStyle = '#ffd68c'; cx.lineWidth = 1.5; cx.beginPath(); cx.arc(x, y, r + 6, 0, 7); cx.stroke(); } }
                const cross = [W / 2 - 9, H / 2 - 9, 18, 18]; boxes.push(cross); let n = 0; for (const { s, p } of order) { if (n > 13 && s.name !== v.sel) break; if (label(s.name, X(p[0]) + 9, Y(p[1]) + 4, s.name === v.sel ? '#ffd68c' : '#dfe6f7', s.name === v.sel)) n++; }
            }
            if (v.span > 1500) { cx.strokeStyle = '#ff9a4d'; cx.lineWidth = 1.5; const a = W / 2, b = H / 2; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { cx.beginPath(); cx.moveTo(a + i * 5, b + j * 5); cx.lineTo(a + i * 12, b + j * 12); cx.stroke(); } { const i = boxes.findIndex((q) => q[2] === 18); if (i >= 0) boxes.splice(i, 1); } label('Sgr A*', a + 14, b - 9, '#ffb884', true); }
            // the shadow's calculated edge
            if (v.edge && v.span < 1500 && v.map) { const e = v.map.edge, c = Math.cos(v.pa * D), s = Math.sin(v.pa * D); cx.setLineDash([4, 4]); cx.lineWidth = 1.2; cx.strokeStyle = 'rgba(150,215,255,.85)'; cx.beginPath(); for (let j = 0; j <= 180; j++) { const q = j / 180 * 2 * Math.PI, r = edgeAt(e.r, q), al = (e.cx + r * Math.cos(q)) * RG_MUAS, be = (e.cy + r * Math.sin(q)) * RG_MUAS, x = al * c - be * s, y = al * s + be * c; if (j) cx.lineTo(X(x), Y(y)); else cx.moveTo(X(x), Y(y)); } cx.stroke(); cx.setLineDash([]); }
            // scale bar and compass
            const L = nice(v.span * W / H * 0.24), w = L * k, bx = 16, by = H - (v.bottom || 20); cx.lineWidth = 2; cx.strokeStyle = '#e8edfa'; cx.beginPath(); cx.moveTo(bx, by - 5); cx.lineTo(bx, by); cx.lineTo(bx + w, by); cx.lineTo(bx + w, by - 5); cx.stroke(); boxes.length = 0; label(`${sizeText(L)} = ${auText(L / UAS_AU)}`, bx, by - 10, '#e8edfa');
            const nx = W - 34, ny = H - (v.bottom || 20) - 6, ax = (e, n, s) => { const p = project(e, n, 0, v); cx.lineWidth = 1.4; cx.strokeStyle = '#c3cce2'; cx.beginPath(); cx.moveTo(nx, ny); cx.lineTo(nx + p[0] * 24, ny - p[1] * 24); cx.stroke(); cx.fillStyle = '#c3cce2'; cx.font = '600 11px "Segoe UI", system-ui, sans-serif'; cx.fillText(s, nx + p[0] * 33 - 4, ny - p[1] * 33 + 4); }; ax(0, 1, 'N'); ax(1, 0, 'E');
        },
    };
}

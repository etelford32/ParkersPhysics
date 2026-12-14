/**
 * mercury/charts.js — the page's charts. DOM + canvas only; every number
 * plotted is handed in by page.js from the kernels.
 *
 * One y axis per chart (two measures ⇒ two stacked panels on ONE x axis,
 * never a second scale). Series colours are the validated dark-mode slots
 * 1–3 (blue #338ced, orange #e76624, aqua #00a888 — all-pairs CVD ≥ 12.8 on
 * #0b0e15) and follow the QUANTITY, never its rank. Every chart has a hover
 * crosshair + tooltip; values are written in text colours.
 */

export const SERIES = Object.freeze({ blue: '#338ced', orange: '#e76624', aqua: '#00a888' });
const INK = '#cfd6ea', MUTED = '#8a93ad', GRID = 'rgba(255,255,255,0.07)', SURF = '#0b0e15';

function setupCanvas(canvas, cssH) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || canvas.parentElement.clientWidth || 600;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(cssH * dpr);
    canvas.style.height = cssH + 'px';
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g, w, h: cssH };
}
const fmt = (v, d = 2) => {
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(d - 1).replace('e+', 'e');
    return v.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : d);
};
export { fmt };

function axes(g, box, { xTicks, yTicks, xLabel, yLabel, xf = (v) => v, yf = (v) => v }) {
    g.font = '11px system-ui, sans-serif'; g.fillStyle = MUTED; g.strokeStyle = GRID; g.lineWidth = 1;
    for (const t of yTicks) {
        const y = yf(t.v); g.beginPath(); g.moveTo(box.x0, y); g.lineTo(box.x1, y); g.stroke();
        g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(t.label, box.x0 - 6, y);
    }
    for (const t of xTicks) {
        const x = xf(t.v); g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(t.label, x, box.y1 + 5);
    }
    if (xLabel) { g.textAlign = 'center'; g.fillText(xLabel, (box.x0 + box.x1) / 2, box.y1 + 20); }
    if (yLabel) { g.save(); g.translate(12, (box.y0 + box.y1) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(yLabel, 0, -6); g.restore(); }
    g.strokeStyle = 'rgba(255,255,255,0.22)'; g.beginPath(); g.moveTo(box.x0, box.y1); g.lineTo(box.x1, box.y1); g.stroke();
}
function line(g, pts, color, { dash = null, width = 2 } = {}) {
    g.save(); g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round';
    if (dash) g.setLineDash(dash);
    g.beginPath(); let on = false;
    for (const [x, y] of pts) { if (!isFinite(y)) { on = false; continue; } if (!on) { g.moveTo(x, y); on = true; } else g.lineTo(x, y); }
    g.stroke(); g.restore();
}
const logTicks = (lo, hi) => {
    const out = []; for (let e = Math.ceil(Math.log10(lo)); e <= Math.floor(Math.log10(hi)); e++) out.push({ v: 10 ** e, label: e >= 0 && e <= 3 ? String(10 ** e) : `1e${e}` });
    return out;
};

/** Attach hover: onMove(xCss) → { x, lines:[text] } or null. */
function hover(canvas, tip, onMove, redraw) {
    const move = (ev) => {
        const r = canvas.getBoundingClientRect();
        const res = onMove(ev.clientX - r.left);
        redraw(res ? res.x : null);
        if (!res) { tip.hidden = true; return; }
        tip.textContent = res.lines.join('\n'); tip.hidden = false;
        tip.style.left = Math.min(window.innerWidth - 290, ev.clientX + 14) + 'px';
        tip.style.top = (ev.clientY + 14) + 'px';
    };
    canvas.onpointermove = move;
    canvas.onpointerleave = () => { tip.hidden = true; redraw(null); };
}

/**
 * Orbit chart: two panels on one true-anomaly axis.
 *   top: sodium radiation push, % of surface gravity
 *   bottom: magnetopause standoff for the current wind (R_M), the surface at 1
 */
export function drawOrbitChart(canvas, tip, data) {
    const H = 300;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const x0 = 54, x1 = w - 14;
        const xf = (nu) => x0 + (x1 - x0) * nu / 360;
        draw.xf = xf; draw.x0 = x0; draw.x1 = x1;
        const p1 = { x0, x1, y0: 22, y1: 128 }, p2 = { x0, x1, y0: 162, y1: 262 };
        const aMax = Math.max(40, ...data.points.map(p => p.pushPct)) * 1.1;
        const yA = (v) => p1.y1 - (p1.y1 - p1.y0) * v / aMax;
        const rLo = Math.min(0.8, ...data.points.map(p => p.Rss)) - 0.05, rHi = Math.max(...data.points.map(p => p.Rss)) + 0.1;
        const yR = (v) => p2.y1 - (p2.y1 - p2.y0) * (v - rLo) / (rHi - rLo);
        const xt = [0, 60, 120, 180, 240, 300, 360].map(v => ({ v, label: v + '°' }));
        axes(g, p1, { xTicks: [], yTicks: [0, 20, 40].filter(v => v < aMax).map(v => ({ v, label: v + '%' })), yf: yA, xf });
        axes(g, p2, { xTicks: xt, yTicks: [1, 1.2, 1.4, 1.6].filter(v => v > rLo && v < rHi).map(v => ({ v, label: v.toFixed(1) })), yf: yR, xf, xLabel: 'True anomaly (0° = perihelion)' });
        g.fillStyle = INK; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        g.fillText('Sunlight push on a sodium atom, % of Mercury’s gravity', x0, 14);
        g.fillText('Magnetopause standoff for this wind (planet radii from the dipole)', x0, 154);
        // Surface line
        g.strokeStyle = 'rgba(255,120,120,0.45)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, yR(1)); g.lineTo(x1, yR(1)); g.stroke(); g.setLineDash([]);
        g.fillStyle = MUTED; g.font = '10px system-ui'; g.fillText('surface', x1 - 44, yR(1) - 4);
        line(g, data.points.map(p => [xf(p.nu), yA(p.pushPct)]), SERIES.orange);
        line(g, data.points.map(p => [xf(p.nu), yR(p.Rss)]), SERIES.blue);
        // Now marker
        const nx = xf(data.nowNu);
        g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1; g.beginPath(); g.moveTo(nx, p1.y0); g.lineTo(nx, p2.y1); g.stroke();
        g.fillStyle = INK; g.font = '10px system-ui'; g.textAlign = 'center'; g.fillText(data.nowLabel, nx, p1.y0 - 2);
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.beginPath(); g.moveTo(hx, p1.y0); g.lineTo(hx, p2.y1); g.stroke(); }
        const here = data.now;
        for (const [y, c] of [[yA(here.pushPct), SERIES.orange], [yR(here.Rss), SERIES.blue]]) {
            g.fillStyle = c; g.beginPath(); g.arc(nx, y, 4, 0, Math.PI * 2); g.fill(); g.strokeStyle = SURF; g.lineWidth = 2; g.stroke();
        }
    };
    const nearest = (px) => {
        const nu = (px - draw.x0) / (draw.x1 - draw.x0) * 360;
        let best = data.points[0];
        for (const p of data.points) if (Math.abs(p.nu - nu) < Math.abs(best.nu - nu)) best = p;
        return best;
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.x0 || px > draw.x1) return null;
        const p = nearest(px);
        return { x: draw.xf(p.nu), lines: [`True anomaly ${p.nu.toFixed(0)}°`, `Distance ${p.rAU.toFixed(3)} AU · radial speed ${p.vr.toFixed(1)} km/s`,
            `Sodium push ${p.pushPct.toFixed(0)}% of g (${p.accel.toFixed(2)} m/s²)`, `Magnetopause ${p.Rss.toFixed(2)} R_M`] };
    }, draw);
}

/** Yield vs ion energy, log–log. Reference-scaled solid, Sigmund theory dashed. */
export function drawYieldChart(canvas, tip, data) {
    const H = 260;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 58, x1: w - 14, y0: 16, y1: H - 42 };
        const [eLo, eHi] = [0.03, 100], [yLo, yHi] = [1e-3, 1];
        const xf = (e) => box.x0 + (box.x1 - box.x0) * Math.log10(e / eLo) / Math.log10(eHi / eLo);
        const yf = (y) => box.y1 - (box.y1 - box.y0) * Math.log10(Math.max(y, yLo) / yLo) / Math.log10(yHi / yLo);
        axes(g, box, { xTicks: logTicks(0.1, eHi).map(t => ({ ...t, label: t.v >= 1 ? t.v + '' : t.v })), yTicks: logTicks(yLo, yHi), xf, yf,
            xLabel: 'Ion energy (keV)', yLabel: 'Atoms per ion' });
        for (const r of data.reference) {
            const c = r.ion === 'H' ? SERIES.blue : SERIES.orange;
            g.strokeStyle = c; g.lineWidth = 6; g.globalAlpha = 0.35; g.beginPath();
            g.moveTo(xf(r.energyKeV), yf(r.yield[0])); g.lineTo(xf(r.energyKeV), yf(r.yield[1])); g.stroke(); g.globalAlpha = 1;
        }
        for (const s of data.series) {
            const c = s.ion === 'H' ? SERIES.blue : SERIES.orange;
            line(g, s.theory.map(([e, y]) => [xf(e), y > 0 ? yf(y) : NaN]), c, { dash: [4, 4], width: 1.5 });
            line(g, s.reference.map(([e, y]) => [xf(e), y > 0 ? yf(y) : NaN]), c);
            const m = s.now;
            g.fillStyle = c; g.beginPath(); g.arc(xf(m.E), yf(m.Y), 5, 0, Math.PI * 2); g.fill(); g.strokeStyle = SURF; g.lineWidth = 2; g.stroke();
        }
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => eLo * Math.pow(eHi / eLo, (px - box.x0) / (box.x1 - box.x0));
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const E = draw.xinv(px);
        const lines = [`Ion energy ${fmt(E, 3)} keV`];
        for (const s of data.series) {
            const y = data.yieldAt(s.ion, E);
            lines.push(`${s.label}: ${fmt(y.reference, 3)} atoms/ion (theory ${fmt(y.theory, 3)})`);
        }
        return { x: px, lines };
    }, draw);
}

/** Launch-energy distributions of sodium: sputtered (Thompson) vs desorbed (1200 K). */
export function drawEnergyChart(canvas, tip, data) {
    const H = 240;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 52, x1: w - 14, y0: 16, y1: H - 42 };
        const [eLo, eHi] = [0.01, 100];
        const xf = (e) => box.x0 + (box.x1 - box.x0) * Math.log10(e / eLo) / Math.log10(eHi / eLo);
        // Plot E·f(E) (per log-energy) so both shapes read on a log axis, each normalised to its peak.
        const yf = (v) => box.y1 - (box.y1 - box.y0) * v;
        axes(g, box, { xTicks: logTicks(eLo, eHi), yTicks: [{ v: 0, label: '0' }, { v: 1, label: 'peak' }], xf, yf, xLabel: 'Launch energy of a sodium atom (eV)' });
        const ex = xf(data.escapeEv);
        g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(ex, box.y0, box.x1 - ex, box.y1 - box.y0);
        g.strokeStyle = 'rgba(255,255,255,0.5)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(ex, box.y0); g.lineTo(ex, box.y1); g.stroke(); g.setLineDash([]);
        g.fillStyle = INK; g.font = '10px system-ui'; g.textAlign = 'left'; g.fillText(`escape ${data.escapeEv.toFixed(2)} eV →`, ex + 4, box.y0 + 10);
        line(g, data.sputter.map(([e, v]) => [xf(e), yf(v)]), SERIES.orange);
        line(g, data.psd.map(([e, v]) => [xf(e), yf(v)]), SERIES.blue);
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => eLo * Math.pow(eHi / eLo, (px - box.x0) / (box.x1 - box.x0));
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const E = draw.xinv(px);
        return { x: px, lines: [`${fmt(E, 3)} eV (${data.speedAt(E).toFixed(2)} km/s)`,
            `Sputtered faster than this: ${(100 * data.aboveSputter(E)).toFixed(1)}%`,
            `Desorbed faster than this: ${fmt(100 * data.abovePsd(E), 2)}%`] };
    }, draw);
}

/** Sodium sputtered per latitude band, north and south on one |latitude| axis. */
export function drawLatitudeChart(canvas, tip, data) {
    const H = 230;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 60, x1: w - 14, y0: 16, y1: H - 42 };
        const xf = (lat) => box.x0 + (box.x1 - box.x0) * lat / 90;
        const yMax = Math.max(1e-30, ...data.N.map(p => p[1]), ...data.S.map(p => p[1])) * 1.1;
        const yf = (v) => box.y1 - (box.y1 - box.y0) * v / yMax;
        const nice = niceStep(yMax);
        const yt = []; for (let v = 0; v <= yMax; v += nice) yt.push({ v, label: fmt(v, 1) });
        axes(g, box, { xTicks: [0, 15, 30, 45, 60, 75, 90].map(v => ({ v, label: v + '°' })), yTicks: yt, xf, yf,
            xLabel: 'Latitude (north or south of the equator)', yLabel: 'Na atoms / s per band' });
        line(g, data.N.map(([l, v]) => [xf(l), yf(v)]), SERIES.blue);
        line(g, data.S.map(([l, v]) => [xf(l), yf(v)]), SERIES.orange);
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => 90 * (px - box.x0) / (box.x1 - box.x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const lat = draw.xinv(px);
        const near = (arr) => arr.reduce((b, p) => Math.abs(p[0] - lat) < Math.abs(b[0] - lat) ? p : b, arr[0]);
        const n = near(data.N), s = near(data.S);
        return { x: px, lines: [`Latitude ${n[0].toFixed(0)}°`, `North: ${fmt(n[1], 2)} Na/s`, `South: ${fmt(s[1], 2)} Na/s`] };
    }, draw);
}
function niceStep(max) {
    const raw = max / 4, e = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / e;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e;
}

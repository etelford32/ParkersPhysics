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
 * Orbit chart: three panels on one true-anomaly axis.
 *   top: sodium radiation push, % of surface gravity
 *   middle: magnetopause standoff for the current wind (R_M), the surface at 1
 *   bottom: the equatorial terminator's ground speed (km/h); below zero the
 *           Sun backs up in Mercury's sky
 */
export function drawOrbitChart(canvas, tip, data) {
    const H = 420;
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
        axes(g, p2, { xTicks: [], yTicks: [1, 1.2, 1.4, 1.6].filter(v => v > rLo && v < rHi).map(v => ({ v, label: v.toFixed(1) })), yf: yR, xf });
        const p3 = { x0, x1, y0: 300, y1: 382 };
        const sLo = -1, sHi = 7;
        const yS = (v) => p3.y1 - (p3.y1 - p3.y0) * (v - sLo) / (sHi - sLo);
        // the Sun-reversal window, shaded
        g.fillStyle = 'rgba(231,102,36,0.10)';
        for (const [a, b] of [[0, data.retroDeg], [360 - data.retroDeg, 360]]) g.fillRect(xf(a), p3.y0, xf(b) - xf(a), p3.y1 - p3.y0);
        axes(g, p3, { xTicks: xt, yTicks: [0, 2, 4, 6].map(v => ({ v, label: String(v) })), yf: yS, xf, xLabel: 'True anomaly (0° = perihelion)' });
        g.strokeStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.moveTo(x0, yS(0)); g.lineTo(x1, yS(0)); g.stroke();
        g.fillStyle = INK; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        g.fillText('Sunlight push on a sodium atom, % of Mercury’s gravity', x0, 14);
        g.fillText('Magnetopause standoff for this wind (planet radii from the dipole)', x0, 154);
        g.fillText('Speed of the terminator over the equator (km/h) — below 0 the Sun goes backwards', x0, 292);
        // Surface line
        g.strokeStyle = 'rgba(255,120,120,0.45)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, yR(1)); g.lineTo(x1, yR(1)); g.stroke(); g.setLineDash([]);
        g.fillStyle = MUTED; g.font = '10px system-ui'; g.fillText('surface', x1 - 44, yR(1) - 4);
        line(g, data.points.map(p => [xf(p.nu), yA(p.pushPct)]), SERIES.orange);
        line(g, data.points.map(p => [xf(p.nu), yR(p.Rss)]), SERIES.blue);
        line(g, data.points.map(p => [xf(p.nu), yS(p.termKmh)]), SERIES.aqua);
        // Now marker
        const nx = xf(data.nowNu);
        g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1; g.beginPath(); g.moveTo(nx, p1.y0); g.lineTo(nx, p3.y1); g.stroke();
        g.fillStyle = INK; g.font = '10px system-ui'; g.textAlign = 'center'; g.fillText(data.nowLabel, nx, p1.y0 - 2);
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.beginPath(); g.moveTo(hx, p1.y0); g.lineTo(hx, p3.y1); g.stroke(); }
        const here = data.now;
        for (const [y, c] of [[yA(here.pushPct), SERIES.orange], [yR(here.Rss), SERIES.blue], [yS(here.termKmh), SERIES.aqua]]) {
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
            `Sodium push ${p.pushPct.toFixed(0)}% of g (${p.accel.toFixed(2)} m/s²)`, `Magnetopause ${p.Rss.toFixed(2)} R_M`,
            `Terminator ${p.termKmh >= 0 ? 'moves' : 'BACKS UP'} at ${Math.abs(p.termKmh).toFixed(2)} km/h`] };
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


// ── Thermal charts ──────────────────────────────────────────────────────────

/**
 * A solar day at one place: surface temperature against Earth days after
 * local midnight, three latitudes, with the instantaneous-equilibrium
 * equator dashed. Sunrise / sunset ticks along the top.
 */
export function drawDayChart(canvas, tip, data) {
    const H = 300;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 52, x1: w - 14, y0: 26, y1: H - 42 };
        const D = data.dayDays, tLo = 50, tHi = 760;
        const xf = (d) => box.x0 + (box.x1 - box.x0) * d / D;
        const yf = (t) => box.y1 - (box.y1 - box.y0) * (t - tLo) / (tHi - tLo);
        // night shading at the equator (Sun's centre below the horizon)
        g.fillStyle = 'rgba(120,140,200,0.06)';
        for (const [a, b] of data.nights) g.fillRect(xf(a), box.y0, xf(b) - xf(a), box.y1 - box.y0);
        axes(g, box, { xTicks: [0, 22, 44, 66, 88, 110, 132, 154, 176].map(v => ({ v, label: String(v) })),
            yTicks: [100, 200, 300, 400, 500, 600, 700].map(v => ({ v, label: v + ' K' })), xf, yf,
            xLabel: 'Earth days after local midnight (one Mercury solar day = 176 Earth days)' });
        const cols = [SERIES.blue, SERIES.orange, SERIES.aqua];
        line(g, data.eq.map(p => [xf(p.d), yf(p.Teq)]), 'rgba(207,214,234,0.55)', { dash: [4, 4], width: 1.5 });
        data.series.forEach((s, k) => line(g, s.pts.map(p => [xf(p.d), yf(p.T)]), cols[k]));
        g.fillStyle = INK; g.font = '10px system-ui'; g.textAlign = 'center';
        for (const ev of data.events) {
            const x = xf(ev.d); g.strokeStyle = ev.kind === 'rise' ? SERIES.blue : SERIES.orange; g.lineWidth = 1.5;
            g.beginPath(); g.moveTo(x, box.y0 - 8); g.lineTo(x, box.y0 + 2); g.stroke();
            g.fillStyle = MUTED; g.fillText(ev.kind === 'rise' ? '↑' : '↓', x, box.y0 - 11);
        }
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => D * (px - box.x0) / (box.x1 - box.x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const d = draw.xinv(px);
        const near = (arr) => arr.reduce((b, p) => Math.abs(p.d - d) < Math.abs(b.d - d) ? p : b, arr[0]);
        const e = near(data.eq);
        const lines = [`Day ${d.toFixed(1)} after local midnight · ${e.rAU.toFixed(3)} AU`];
        data.series.forEach(s => { const p = near(s.pts); lines.push(`${s.label}: ${p.T.toFixed(0)} K`); });
        lines.push(`Equator, no heat storage: ${e.Teq.toFixed(0)} K`);
        return { x: px, lines };
    }, draw);
}

/** Landers at the dawn and dusk terminators: T against Earth days from now. */
export function drawTerminatorChart(canvas, tip, data) {
    const H = 280;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 52, x1: w - 14, y0: 16, y1: H - 42 };
        const t = data.dawn.t, tLo = t[0], tHi = t[t.length - 1];
        const all = [...data.dawn.T, ...data.dusk.T, ...data.dawn.Teq, ...data.dusk.Teq];
        const yLo = 50, yHi = Math.max(250, Math.ceil(Math.max(...all) / 50) * 50 + 20);
        const xf = (d) => box.x0 + (box.x1 - box.x0) * (d - tLo) / (tHi - tLo);
        const yf = (v) => box.y1 - (box.y1 - box.y0) * (v - yLo) / (yHi - yLo);
        const yt = []; for (let v = 100; v < yHi; v += yHi > 450 ? 100 : 50) yt.push({ v, label: v + ' K' });
        const xt = []; for (let v = Math.ceil(tLo); v <= tHi; v += 2) xt.push({ v, label: (v > 0 ? '+' : '') + v });
        axes(g, box, { xTicks: xt, yTicks: yt, xf, yf, xLabel: 'Earth days from the orbit point in use' });
        g.strokeStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.moveTo(xf(0), box.y0); g.lineTo(xf(0), box.y1); g.stroke();
        line(g, t.map((d, k) => [xf(d), yf(data.dawn.Teq[k])]), SERIES.blue, { dash: [4, 4], width: 1.3 });
        line(g, t.map((d, k) => [xf(d), yf(data.dusk.Teq[k])]), SERIES.orange, { dash: [4, 4], width: 1.3 });
        line(g, t.map((d, k) => [xf(d), yf(data.dawn.T[k])]), SERIES.blue);
        line(g, t.map((d, k) => [xf(d), yf(data.dusk.T[k])]), SERIES.orange);
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => tLo + (tHi - tLo) * (px - box.x0) / (box.x1 - box.x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const d = draw.xinv(px);
        let k = 0; data.dawn.t.forEach((v, i) => { if (Math.abs(v - d) < Math.abs(data.dawn.t[k] - d)) k = i; });
        const pct = (u) => `${Math.round(100 * u)}% of the Sun’s disc up`;
        return { x: px, lines: [`${d >= 0 ? '+' : ''}${data.dawn.t[k].toFixed(2)} Earth days (${(data.dawn.t[k] * 24).toFixed(0)} h)`,
            `Dawn lander: ${data.dawn.T[k].toFixed(0)} K (no storage ${data.dawn.Teq[k].toFixed(0)} K) · ${pct(data.dawn.up[k])}`,
            `Dusk lander: ${data.dusk.T[k].toFixed(0)} K (no storage ${data.dusk.Teq[k].toFixed(0)} K) · ${pct(data.dusk.up[k])}`] };
    }, draw);
}

/** Below the ground: depth (down) against temperature, daily range shaded. */
export function drawDepthChart(canvas, tip, data) {
    const H = 280;
    const draw = (hy) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 58, x1: w - 14, y0: 14, y1: H - 42 };
        const zMax = 0.5, tLo = 50, tHi = 760;
        const xf = (t) => box.x0 + (box.x1 - box.x0) * (t - tLo) / (tHi - tLo);
        const yf = (z) => box.y0 + (box.y1 - box.y0) * Math.sqrt(Math.min(z, zMax) / zMax);
        const p = data.profile, z = p.z;
        // daily range band
        g.fillStyle = 'rgba(207,214,234,0.10)'; g.beginPath();
        z.forEach((zz, i) => { if (zz <= zMax) (i ? g.lineTo : g.moveTo).call(g, xf(p.min[i]), yf(zz)); });
        for (let i = z.length - 1; i >= 0; i--) if (z[i] <= zMax) g.lineTo(xf(p.max[i]), yf(z[i]));
        g.closePath(); g.fill();
        const zt = [0, 0.01, 0.05, 0.1, 0.2, 0.3, 0.5].map(v => ({ v, label: v === 0 ? 'surface' : (v * 100) + ' cm' }));
        g.font = '11px system-ui, sans-serif'; g.fillStyle = MUTED; g.strokeStyle = GRID;
        for (const tk of zt) { const y = yf(tk.v); g.beginPath(); g.moveTo(box.x0, y); g.lineTo(box.x1, y); g.stroke(); g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(tk.label, box.x0 - 6, y); }
        for (const v of [100, 200, 300, 400, 500, 600, 700]) { g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(v + ' K', xf(v), box.y1 + 5); }
        g.textAlign = 'center'; g.fillText('Temperature (depth axis stretched near the surface)', (box.x0 + box.x1) / 2, box.y1 + 20);
        const cols = { dawn: SERIES.blue, noon: SERIES.orange, dusk: SERIES.aqua };
        for (const k of ['dawn', 'noon', 'dusk']) line(g, z.map((zz, i) => [xf(p[k][i]), zz <= zMax ? yf(zz) : NaN]), cols[k]);
        line(g, z.map((zz, i) => [xf(p.mean[i]), zz <= zMax ? yf(zz) : NaN]), 'rgba(207,214,234,0.6)', { dash: [3, 3], width: 1.2 });
        if (hy != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(box.x0, hy); g.lineTo(box.x1, hy); g.stroke(); }
        draw.box = box; draw.zinv = (py) => zMax * Math.pow((py - box.y0) / (box.y1 - box.y0), 2);
    };
    draw(null);
    // hover on the depth axis (vertical crosshair is horizontal here)
    canvas.onpointermove = (ev) => {
        const r = canvas.getBoundingClientRect(), py = ev.clientY - r.top;
        if (py < draw.box.y0 || py > draw.box.y1) { tip.hidden = true; draw(null); return; }
        const zq = draw.zinv(py), p = data.profile;
        let i = 0; p.z.forEach((zz, k) => { if (Math.abs(zz - zq) < Math.abs(p.z[i] - zq)) i = k; });
        draw(py);
        tip.textContent = [`Depth ${(p.z[i] * 100).toFixed(1)} cm`, `dawn ${p.dawn[i].toFixed(0)} K · noon ${p.noon[i].toFixed(0)} K · dusk ${p.dusk[i].toFixed(0)} K`,
            `range over the day ${p.min[i].toFixed(0)}–${p.max[i].toFixed(0)} K (mean ${p.mean[i].toFixed(0)} K)`].join('\n');
        tip.hidden = false; tip.style.left = Math.min(window.innerWidth - 290, ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 14) + 'px';
    };
    canvas.onpointerleave = () => { tip.hidden = true; draw(null); };
}

// ── Plasma and radiation charts ─────────────────────────────────────────────

/**
 * Cusp ion energy spectra per log energy (H⁺ blue, He²⁺ orange), each scaled
 * to its peak; dashed: the same weighted by the sputter yield (where the
 * sputtered atoms come from). Thin verticals: the cold-beam energies.
 */
export function drawSpectrumChart(canvas, tip, data) {
    const H = 260;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 44, x1: w - 14, y0: 16, y1: H - 42 };
        const eLo = 0.01, eHi = 50;
        const xf = (e) => box.x0 + (box.x1 - box.x0) * Math.log10(e / eLo) / Math.log10(eHi / eLo);
        const yf = (v) => box.y1 - (box.y1 - box.y0) * v;
        axes(g, box, { xTicks: logTicks(0.01, eHi).map(t => ({ ...t, label: t.v >= 1 ? String(t.v) : String(t.v) })),
            yTicks: [0, 0.5, 1].map(v => ({ v, label: v.toFixed(1) })), xf, yf, xLabel: 'Ion energy at the ground (keV)' });
        for (const s of data.series) {
            const c = s.ion === 'H' ? SERIES.blue : SERIES.orange;
            line(g, s.flux.map(([e, v]) => [xf(e), yf(v)]), c);
            line(g, s.weighted.map(([e, v]) => [xf(e), yf(v)]), c, { dash: [5, 4], width: 1.6 });
            const xb = xf(s.beamKeV); g.strokeStyle = c; g.globalAlpha = 0.6; g.lineWidth = 1; g.setLineDash([2, 3]);
            g.beginPath(); g.moveTo(xb, box.y0); g.lineTo(xb, box.y1); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
        }
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => eLo * Math.pow(eHi / eLo, (px - box.x0) / (box.x1 - box.x0));
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const E = draw.xinv(px);
        const lines = [`Energy ${fmt(E, 3)} keV`];
        for (const s of data.series) {
            const near = (arr) => arr.reduce((b, p) => Math.abs(Math.log(p[0] / E)) < Math.abs(Math.log(b[0] / E)) ? p : b, arr[0]);
            lines.push(`${s.label}: ions ${fmt(near(s.flux)[1], 2)} · sputtering ${fmt(near(s.weighted)[1], 2)} (of peak) · yield ${fmt(s.yieldAt(E), 3)}`);
        }
        return { x: px, lines };
    }, draw);
}

/**
 * The solar spectrum around the Na D2 line (residual intensity) with where
 * Mercury's sodium sees it: the sweep over the orbit shaded, today's point.
 */
export function drawLineProfileChart(canvas, tip, data) {
    const H = 240;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const box = { x0: 50, x1: w - 14, y0: 14, y1: H - 42 };
        const xLo = -1.2, xHi = 1.2;
        const xf = (d) => box.x0 + (box.x1 - box.x0) * (d - xLo) / (xHi - xLo);
        const yf = (v) => box.y1 - (box.y1 - box.y0) * v;
        g.fillStyle = 'rgba(231,102,36,0.12)'; g.fillRect(xf(-data.sweepA), box.y0, xf(data.sweepA) - xf(-data.sweepA), box.y1 - box.y0);
        axes(g, box, { xTicks: [-1, -0.5, 0, 0.5, 1].map(v => ({ v, label: (v > 0 ? '+' : '') + v + ' Å' })),
            yTicks: [0, 0.25, 0.5, 0.75, 1].map(v => ({ v, label: v.toFixed(2) })), xf, yf,
            xLabel: 'Wavelength the sodium atom sees, from the D2 line centre' });
        line(g, data.profile.map(([d, v]) => [xf(d), yf(v)]), SERIES.blue);
        const n = data.now; g.fillStyle = SERIES.orange; g.beginPath(); g.arc(xf(n.dA), yf(n.R), 5, 0, Math.PI * 2); g.fill(); g.strokeStyle = SURF; g.lineWidth = 2; g.stroke();
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, box.y0); g.lineTo(hx, box.y1); g.stroke(); }
        draw.box = box; draw.xinv = (px) => xLo + (xHi - xLo) * (px - box.x0) / (box.x1 - box.x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const d = draw.xinv(px);
        return { x: px, lines: [`${d >= 0 ? '+' : ''}${d.toFixed(2)} Å from line centre = radial speed ${(d / data.aPerKms).toFixed(1)} km/s`, `Sunlight there: ${(100 * data.Rat(d)).toFixed(0)}% of the continuum`] };
    }, draw);
}

// ── Particle paths ──────────────────────────────────────────────────────────

/**
 * Panels of trajectories projected on the noon–midnight (x–z) plane, equal
 * aspect, the planet drawn at true size, Sun to the right.
 * panel: {title, extent:[x0,x1,z0,z1], paths:[{pts:[[x,z]],color,dash,width}], curves:[...]}
 */
export function drawPathsChart(canvas, tip, data) {
    const n = data.panels.length, gap = 14, PANEL_H = 340;
    const cssW = canvas.clientWidth || canvas.parentElement.clientWidth || 600;
    const stacked = cssW < 720;                       // phones: one panel per row
    const H = stacked ? PANEL_H * n : PANEL_H;
    const { g, w } = setupCanvas(canvas, H);
    g.fillStyle = SURF; g.fillRect(0, 0, w, H);
    const pw = stacked ? w - 2 * gap : (w - gap * (n + 1)) / n;
    const boxes = [];
    data.panels.forEach((P, k) => {
        const bx0 = stacked ? gap : gap + k * (pw + gap);
        const oy = stacked ? k * PANEL_H : 0;
        const by0 = oy + 34, bh = PANEL_H - 34 - 30;
        const [ex0, ex1, ez0, ez1] = P.extent;
        const s = Math.min(pw / (ex1 - ex0), bh / (ez1 - ez0));
        const cx = bx0 + pw / 2 - s * (ex0 + ex1) / 2, cz = by0 + bh / 2 + s * (ez0 + ez1) / 2;
        const X = (x) => cx + s * x, Z = (z) => cz - s * z;
        g.save(); g.beginPath(); g.rect(bx0, by0, pw, bh); g.clip();
        g.fillStyle = '#080a10'; g.fillRect(bx0, by0, pw, bh);
        // shadow cylinder
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(bx0, Z(1), X(0) - bx0, Z(-1) - Z(1));
        for (const c of P.curves || []) line(g, c.pts.map(([x, z]) => [X(x), Z(z)]), c.color, { dash: c.dash, width: c.width || 1 });
        // planet: day half lit
        g.fillStyle = '#3b3d45'; g.beginPath(); g.arc(X(0), Z(0), s, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#9a958c'; g.beginPath(); g.arc(X(0), Z(0), s, -Math.PI / 2, Math.PI / 2); g.fill();
        for (const p of P.paths) line(g, p.pts.map(([x, z]) => [X(x), Z(z)]), p.color, { dash: p.dash, width: p.width || 1.4 });
        for (const m of P.marks || []) {
            g.fillStyle = m.color; g.strokeStyle = SURF; g.lineWidth = 2;
            g.beginPath(); g.arc(X(m.x), Z(m.z), 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
            if (m.label) { g.fillStyle = INK; g.font = '10px system-ui'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(m.label, X(m.x) + 8, Z(m.z)); }
        }
        g.restore();
        g.strokeStyle = 'rgba(255,255,255,0.18)'; g.strokeRect(bx0 + 0.5, by0 + 0.5, pw - 1, bh - 1);
        g.fillStyle = INK; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        g.fillText(P.title, bx0, oy + 14);
        g.fillStyle = MUTED; g.font = '10px system-ui'; g.fillText(P.sub || '', bx0, oy + 27);
        const sb = s * (P.scaleRM || 1);
        g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath(); g.moveTo(bx0 + 8, by0 + bh + 12); g.lineTo(bx0 + 8 + sb, by0 + bh + 12); g.stroke();
        g.fillStyle = MUTED; g.fillText(P.scaleLabel || '1 Mercury radius', bx0 + 14 + sb, by0 + bh + 16);
        g.textAlign = 'right'; g.fillText('Sun →', bx0 + pw - 4, by0 + bh + 16);
        boxes.push({ bx0, by0, pw, bh, X, Z, s, P });
    });
    canvas.onpointermove = (ev) => {
        const r = canvas.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top;
        const b = boxes.find(b => px >= b.bx0 && px <= b.bx0 + b.pw && py >= b.by0 && py <= b.by0 + b.bh);
        if (!b || !b.P.hover) { tip.hidden = true; return; }
        const x = (px - b.X(0)) / b.s, z = -(py - b.Z(0)) / b.s;
        tip.textContent = b.P.hover(x, z); tip.hidden = false;
        tip.style.left = Math.min(window.innerWidth - 290, ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 14) + 'px';
    };
    canvas.onpointerleave = () => { tip.hidden = true; };
}

// ── The Sun at one site (shadow.js siteSunDay) ──────────────────────────────

/**
 * One solar day at one place: the Sun's elevation against Earth days, with the terrain's
 * horizon in the Sun's direction drawn as the ground it is. Two panels on ONE time axis — the
 * whole path, and the horizon zoomed (−3° to +12°) where the terrain decides sunrise and sunset.
 * Night (the disc's centre below the terrain) shaded; the moment in use marked.
 */
export function drawSiteSunChart(canvas, tip, data) {
    const H = 360;
    const N = data.steps, D = data.dayDays;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const x0 = 52, x1 = w - 14;
        const xf = (d) => x0 + (x1 - x0) * d / D;
        const eMax = Math.max(15, Math.ceil((data.maxElevationDeg + 5) / 15) * 15);
        const panels = [
            { y0: 22, y1: 176, lo: Math.min(-5, Math.floor(Math.min(...data.hDeg) - 1)), hi: eMax, title: 'The Sun’s path (elevation, °)' },
            { y0: 214, y1: H - 42, lo: -3, hi: 12, title: 'Near the horizon, zoomed (°)' },
        ];
        for (const p of panels) {
            const yf = (v) => p.y1 - (p.y1 - p.y0) * (Math.min(Math.max(v, p.lo), p.hi) - p.lo) / (p.hi - p.lo);
            p.yf = yf;
            // night: the disc's centre below the terrain
            g.fillStyle = 'rgba(120,140,200,0.07)';
            for (let s = 0; s < N; s++) if (data.eDeg[s] <= data.hDeg[s]) g.fillRect(xf(data.days[s]), p.y0, (x1 - x0) / N + 0.5, p.y1 - p.y0);
            const step = p.hi - p.lo > 40 ? 15 : 3, yt = [];
            for (let v = Math.ceil(p.lo / step) * step; v <= p.hi; v += step) yt.push({ v, label: v + '°' });
            axes(g, { x0, x1, y0: p.y0, y1: p.y1 }, { xTicks: p === panels[1] ? [0, 22, 44, 66, 88, 110, 132, 154, 176].map(v => ({ v, label: String(v) })) : [],
                yTicks: yt, xf, yf, xLabel: p === panels[1] ? 'Earth days after a perihelion with the Sun over 0° E (one solar day = 176 Earth days)' : null });
            g.fillStyle = MUTED; g.font = '11px system-ui'; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(p.title, x0, p.y0 - 4);
            // the terrain toward the Sun, drawn as ground
            g.save(); g.beginPath(); g.moveTo(xf(0), p.y1);
            for (let s = 0; s < N; s++) g.lineTo(xf(data.days[s]), yf(data.hDeg[s]));
            g.lineTo(xf(D), p.y1); g.closePath(); g.fillStyle = 'rgba(160,150,135,0.32)'; g.fill(); g.restore();
            line(g, Array.from(data.hDeg, (v, s) => [xf(data.days[s]), yf(v)]), 'rgba(205,195,180,0.85)', { width: 1.2 });
            // the sphere's own horizon (no terrain)
            g.save(); g.strokeStyle = 'rgba(207,214,234,0.45)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x0, yf(0)); g.lineTo(x1, yf(0)); g.stroke(); g.restore();
            // the Sun's centre; broken where it is below its plotted range
            line(g, Array.from(data.eDeg, (v, s) => [xf(data.days[s]), v < p.lo - 0.5 || v > p.hi + 0.5 ? NaN : yf(v)]), SERIES.orange);
            if (data.nowDays != null) { g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xf(data.nowDays), p.y0); g.lineTo(xf(data.nowDays), p.y1); g.stroke(); }
            if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, p.y0); g.lineTo(hx, p.y1); g.stroke(); }
        }
        if (data.nowDays != null) { g.fillStyle = INK; g.font = '10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'bottom'; g.fillText('now', xf(data.nowDays), panels[0].y0 - 4); }
        draw.box = { x0, x1 }; draw.xinv = (px) => D * (px - x0) / (x1 - x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const s = Math.min(N - 1, Math.max(0, Math.round(draw.xinv(px) / D * N)));
        const up = data.eDeg[s] > data.hDeg[s];
        return { x: px, lines: [`Day ${data.days[s].toFixed(1)} of the solar day · Sun over ${data.lonSS[s].toFixed(1)}° E`,
            `Sun’s centre ${data.eDeg[s].toFixed(2)}° high, azimuth ${data.azDeg[s].toFixed(0)}°`,
            `Terrain toward it ${data.hDeg[s].toFixed(2)}° · ${up ? 'Sun up' : 'below the terrain'} (${Math.round(100 * data.visT[s])}% of the disc visible)`,
            `Sunlight on level ground ${Math.round(data.fluxT[s])} W/m² (no terrain: ${Math.round(data.fluxF[s])})`] };
    }, draw);
}

// ── The ground's temperature at one site (slope-thermal.js siteThermal, plan M4) ─

/**
 * One solar day of surface temperature at a site: the site's facet under its horizon against
 * level ground with no terrain (the A/B), on the SAME time axis as drawSiteSunChart.
 */
export function drawSiteTempChart(canvas, tip, data) {
    const H = 260;
    const N = data.steps, D = data.dayDays;
    const lo = Math.floor(Math.min(data.level.min, data.site.min) / 100) * 100;
    const hi = Math.ceil(Math.max(data.level.max, data.site.max) / 100) * 100;
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const x0 = 52, x1 = w - 14, y0 = 22, y1 = H - 42;
        const xf = (d) => x0 + (x1 - x0) * d / D, yf = (v) => y1 - (y1 - y0) * (v - lo) / (hi - lo);
        const yt = []; for (let v = lo; v <= hi; v += 100) yt.push({ v, label: v + ' K' });
        axes(g, { x0, x1, y0, y1 }, { xTicks: [0, 22, 44, 66, 88, 110, 132, 154, 176].map(v => ({ v, label: String(v) })), yTicks: yt, xf, yf,
            xLabel: 'Earth days after a perihelion with the Sun over 0° E (one solar day = 176 Earth days)' });
        g.fillStyle = MUTED; g.font = '11px system-ui'; g.textAlign = 'left'; g.textBaseline = 'bottom';
        g.fillText(`Surface temperature (K) — ${data.facetTxt} facet, modelled`, x0, y0 - 4);
        line(g, Array.from(data.Tlevel, (v, s) => [xf(data.days[s]), yf(v)]), 'rgba(207,214,234,0.6)', { dash: [4, 4], width: 1.4 });
        line(g, Array.from(data.Tsite, (v, s) => [xf(data.days[s]), yf(v)]), SERIES.orange);
        if (data.nowDays != null) { g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xf(data.nowDays), y0); g.lineTo(xf(data.nowDays), y1); g.stroke(); }
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, y0); g.lineTo(hx, y1); g.stroke(); }
        draw.box = { x0, x1 }; draw.xinv = (px) => D * (px - x0) / (x1 - x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const s = Math.min(N - 1, Math.max(0, Math.round(draw.xinv(px) / D * N)));
        return { x: px, lines: [`Day ${data.days[s].toFixed(1)} of the solar day · Sun over ${data.lonSS[s].toFixed(1)}° E`,
            `This facet ${data.Tsite[s].toFixed(0)} K · level ground ${data.Tlevel[s].toFixed(0)} K`,
            `Absorbed ${Math.round(data.Fsite[s])} W/m² (level ground ${Math.round(data.Flevel[s])})`] };
    }, draw);
}

/**
 * One orbit of a spacecraft (plan M6): two panels on ONE time axis (minutes after periapsis).
 *   top: altitude above the 2439.4 km sphere (km)
 *   bottom: the planet's load on a nadir-facing plate — infrared (orange) and reflected
 *           sunlight (aqua), W/m² (modelled)
 * Eclipse (less than half the solar disc visible) is shaded across both panels.
 * data: { tMin[], altKm[], lit[], irWm2[] | null, albWm2[] | null, nowMin, title }
 */
export function drawCraftOrbitChart(canvas, tip, data) {
    const H = 320, N = data.tMin.length, T = data.tMin[N - 1] || 1;
    const altMax = Math.max(...data.altKm) * 1.05;
    const fl = data.irWm2 ? Math.max(1, ...data.irWm2.map((v, i) => Math.max(v || 0, (data.albWm2 && data.albWm2[i]) || 0))) * 1.08 : 1;
    const nice = (v) => { const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const x0 = 58, x1 = w - 14, xf = (m) => x0 + (x1 - x0) * m / T;
        const panels = [
            { y0: 22, y1: 136, hi: nice(altMax), title: 'Altitude (km)' },
            { y0: 176, y1: H - 42, hi: nice(fl), title: data.irWm2 ? 'Planet on a nadir-facing plate (W/m²) — infrared and reflected sunlight, modelled' : 'Planet on a nadir-facing plate — waiting for the ground temperature' },
        ];
        const xt = []; const st = T > 300 ? 60 : T > 120 ? 30 : 15;
        for (let m = 0; m <= T; m += st) xt.push({ v: m, label: String(m) });
        for (const p of panels) {
            p.yf = (v) => p.y1 - (p.y1 - p.y0) * Math.min(Math.max(v, 0), p.hi) / p.hi;
            g.fillStyle = 'rgba(51,140,237,0.16)';
            for (let i = 0; i < N - 1; i++) if (data.lit[i] < 0.5) g.fillRect(xf(data.tMin[i]), p.y0, xf(data.tMin[i + 1]) - xf(data.tMin[i]) + 0.5, p.y1 - p.y0);
            const yt = []; for (let k = 0; k <= 4; k++) yt.push({ v: p.hi * k / 4, label: String(Math.round(p.hi * k / 4)) });
            axes(g, { x0, x1, y0: p.y0, y1: p.y1 }, { xTicks: p === panels[1] ? xt : [], yTicks: yt, xf, yf: p.yf,
                xLabel: p === panels[1] ? 'Minutes after periapsis (blue band: in Mercury\u2019s shadow)' : null });
            g.fillStyle = MUTED; g.font = '11px system-ui'; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(p.title, x0, p.y0 - 4);
        }
        line(g, data.tMin.map((m, i) => [xf(m), panels[0].yf(data.altKm[i])]), INK, { width: 1.6 });
        if (data.irWm2) {
            line(g, data.tMin.map((m, i) => [xf(m), panels[1].yf(data.irWm2[i])]), SERIES.orange);
            line(g, data.tMin.map((m, i) => [xf(m), panels[1].yf(data.albWm2[i])]), SERIES.aqua);
        }
        if (data.nowMin != null) { g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xf(data.nowMin), panels[0].y0); g.lineTo(xf(data.nowMin), panels[1].y1); g.stroke(); }
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, panels[0].y0); g.lineTo(hx, panels[1].y1); g.stroke(); }
        draw.box = { x0, x1 }; draw.xinv = (px) => T * (px - x0) / (x1 - x0);
    };
    draw(null);
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const m = draw.xinv(px); let i = 0; while (i < N - 1 && data.tMin[i + 1] <= m) i++;
        const lines = [`${data.tMin[i].toFixed(0)} min after periapsis · ${data.altKm[i].toFixed(0)} km up`,
                       data.lit[i] >= 1 ? 'In full sunlight' : data.lit[i] <= 0 ? 'In Mercury\u2019s shadow' : `Partial shadow: ${Math.round(data.lit[i] * 100)} % of the Sun's disc`];
        if (data.irWm2) lines.push(`Infrared ${fmt(data.irWm2[i])} W/m² · reflected ${fmt(data.albWm2[i])} W/m² (modelled)`);
        return { x: px, lines };
    }, draw);
    return draw;
}

/**
 * A whole track, one point per orbit (plan M6): three panels on ONE date axis.
 *   eclipse minutes per orbit (blue) · β, the Sun above the orbit plane (orange) · periapsis
 *   altitude (aqua). data: { passes[], nowMs }
 */
export function drawCraftSeasonChart(canvas, tip, data) {
    const H = 380, P = data.passes, N = P.length;
    if (!N) { const { g, w } = setupCanvas(canvas, 60); g.fillStyle = SURF; g.fillRect(0, 0, w, 60); return null; }
    const t0 = P[0].periMs, t1 = P[N - 1].periMs, span = Math.max(1, t1 - t0);
    const eMax = Math.max(10, Math.ceil(Math.max(...P.map(p => p.eclipseMin)) / 10) * 10);
    const pMax = Math.max(...P.map(p => p.periAltKm)), pMin = Math.min(0, ...P.map(p => p.periAltKm));
    const draw = (hx) => {
        const { g, w } = setupCanvas(canvas, H);
        g.fillStyle = SURF; g.fillRect(0, 0, w, H);
        const x0 = 58, x1 = w - 14, xf = (t) => x0 + (x1 - x0) * (t - t0) / span;
        const panels = [
            { y0: 22, y1: 112, lo: 0, hi: eMax, title: 'Eclipse per orbit (min)', ticks: [0, eMax / 2, eMax] },
            { y0: 142, y1: 232, lo: -90, hi: 90, title: 'β — the Sun above the orbit plane (°)', ticks: [-90, -45, 0, 45, 90] },
            { y0: 262, y1: H - 42, lo: pMin, hi: pMax * 1.05 + 1, title: 'Periapsis altitude (km)', ticks: null },
        ];
        const days = span / 86400000;
        const xt = []; const stepD = days > 60 ? 14 : days > 20 ? 7 : 1;
        for (let t = t0; t <= t1; t += stepD * 86400000) xt.push({ v: t, label: new Date(t).toISOString().slice(5, 10) });
        for (const p of panels) {
            p.yf = (v) => p.y1 - (p.y1 - p.y0) * (Math.min(Math.max(v, p.lo), p.hi) - p.lo) / (p.hi - p.lo);
            const tk = p.ticks || [p.lo, (p.lo + p.hi) / 2, p.hi];
            axes(g, { x0, x1, y0: p.y0, y1: p.y1 }, { xTicks: p === panels[2] ? xt : [], yTicks: tk.map(v => ({ v, label: String(Math.round(v)) })), xf, yf: p.yf,
                xLabel: p === panels[2] ? `Date (UTC, ${new Date(t0).getUTCFullYear()}${new Date(t1).getUTCFullYear() !== new Date(t0).getUTCFullYear() ? '–' + new Date(t1).getUTCFullYear() : ''}) — one point per orbit` : null });
            g.fillStyle = MUTED; g.font = '11px system-ui'; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(p.title, x0, p.y0 - 4);
        }
        const dot = (x, y, c) => { g.fillStyle = c; g.fillRect(x - 1, y - 1, 2.2, 2.2); };
        for (const p of P) {
            const x = xf(p.periMs);
            dot(x, panels[0].yf(p.eclipseMin), SERIES.blue);
            dot(x, panels[1].yf(p.betaDeg), SERIES.orange);
            dot(x, panels[2].yf(p.periAltKm), SERIES.aqua);
        }
        if (data.nowMs != null && data.nowMs >= t0 && data.nowMs <= t1) { g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xf(data.nowMs), panels[0].y0); g.lineTo(xf(data.nowMs), panels[2].y1); g.stroke(); }
        if (hx != null) { g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, panels[0].y0); g.lineTo(hx, panels[2].y1); g.stroke(); }
        draw.box = { x0, x1 }; draw.tinv = (px) => t0 + span * (px - x0) / (x1 - x0);
    };
    draw(null);
    const nearest = (t) => { let b = 0; for (let i = 1; i < N; i++) if (Math.abs(P[i].periMs - t) < Math.abs(P[b].periMs - t)) b = i; return P[b]; };
    hover(canvas, tip, (px) => {
        if (px < draw.box.x0 || px > draw.box.x1) return null;
        const p = nearest(draw.tinv(px));
        return { x: px, lines: [`Orbit from ${new Date(p.periMs).toISOString().slice(0, 16).replace('T', ' ')} UTC (click to go there)`,
            `Periapsis ${p.periAltKm.toFixed(0)} km at ${p.periLatDeg.toFixed(1)}°, apoapsis ${p.apoAltKm.toFixed(0)} km, ${p.periodH.toFixed(2)} h`,
            `β ${p.betaDeg.toFixed(1)}° · eclipse ${p.eclipseMin.toFixed(0)} min${p.penumbraMin ? ` (penumbra ${p.penumbraMin.toFixed(1)} min)` : ''}`] };
    }, draw);
    draw.nearest = nearest;
    return draw;
}

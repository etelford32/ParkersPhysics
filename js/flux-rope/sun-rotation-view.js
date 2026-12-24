/**
 * js/flux-rope/sun-rotation-view.js — draws the rotating Sun for the Solar
 * Flux Rope Simulator. A RENDERER: every position comes from
 * sun-rotation-model.js `sunFrame` (orientation, Carrington grid, regions
 * at the simulation instant). No rotation law, no trig on physics here
 * beyond turning model coordinates into pixels.
 *
 * Two surfaces:
 *   · `drawSunDisk`     — the Sun as seen from Earth (inset): limb, the
 *     tilted Carrington grid, today's NOAA regions where they stand at the
 *     scrubbed instant, sized by area (display) and ringed by their CME
 *     odds; a flash where a predicted eruption is launching.
 *   · `helioPainter`    — in the 3-D heliosphere view: a spoke from the Sun
 *     along each region's current direction (the direction a CME launched
 *     NOW would take), and a tag on each predicted rope.
 *
 * Display choices, disclosed on the page: spot size (√area, floored), the
 * spoke length, colours. Regions past the limb are drawn hollow on the far
 * side of the spoke fan and not on the disc.
 */

const TAU = Math.PI * 2;

const C = {
    limb: 'rgba(255, 200, 110, 0.9)',
    disc0: '#ffcf70', disc1: '#e8862a', disc2: '#7a3208',
    grid: 'rgba(60, 20, 0, 0.38)',
    gridPrime: 'rgba(60, 20, 0, 0.75)',
    spot: 'rgba(40, 12, 4, 0.92)',
    odds: 'rgba(255, 92, 184, 0.95)',
    text: 'rgba(226, 232, 245, 0.92)',
    dim: 'rgba(150, 162, 190, 0.8)',
    spoke: 'rgba(255, 190, 110, 0.55)',
    spokeFar: 'rgba(255, 190, 110, 0.2)',
    pred: 'rgba(255, 92, 184, 0.95)',
};

function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return dpr;
}

/** Spot radius in px for an area in millionths (display: √area, floored). */
function spotPx(area, R) {
    return Math.max(R * 0.022, Math.min(R * 0.11, R * 0.006 * Math.sqrt(Math.max(area, 0))));
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} frame   sunFrame(...)
 * @param {object} [opt]   { flashes: [{ latDeg, lonDeg, k (0..1 fading) }], diskPoint }
 */
export function drawSunDisk(canvas, frame, opt = {}) {
    const dpr = fit(canvas);
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!frame) return;
    const R = Math.min(w, h) * 0.40;
    const cx = w / 2, cy = h * 0.47;
    const px = (p) => [cx + p.x * R, cy - p.y * R];

    // Disc (limb-darkened look — display).
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, C.disc0); g.addColorStop(0.75, C.disc1); g.addColorStop(1, C.disc2);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();

    // Carrington grid: meridians (rigid rotation) + parallels, tilted by B0.
    const dp = opt.diskPoint;
    if (dp) {
        ctx.lineWidth = 1 * dpr;
        for (const m of frame.meridians) {
            ctx.strokeStyle = m.carrLonDeg === 0 ? C.gridPrime : C.grid;
            ctx.beginPath();
            let pen = false;
            for (let lat = -90; lat <= 90; lat += 5) {
                const p = dp(lat, m.stonyLonDeg, frame.b0Deg);
                if (!p.visible) { pen = false; continue; }
                const [x, y] = px(p);
                if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        ctx.strokeStyle = C.grid;
        for (const lat of [-60, -30, 0, 30, 60]) {
            ctx.beginPath();
            let pen = false;
            for (let lon = -90; lon <= 90; lon += 5) {
                const p = dp(lat, lon, frame.b0Deg);
                if (!p.visible) { pen = false; continue; }
                const [x, y] = px(p);
                if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
    }

    // Regions at this instant.
    ctx.font = `${9.5 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    for (const r of frame.regions) {
        if (!r.disk.visible) continue;
        const [x, y] = px(r.disk);
        const s = spotPx(r.area, R);
        // Foreshortening toward the limb (a flat patch on a sphere).
        ctx.save();
        ctx.translate(x, y);
        const ang = Math.atan2(-r.disk.y, r.disk.x);
        ctx.rotate(ang);
        ctx.scale(Math.max(0.25, r.disk.z), 1);
        ctx.fillStyle = C.spot;
        ctx.beginPath(); ctx.arc(0, 0, s, 0, TAU); ctx.fill();
        ctx.restore();
        if (r.pCme24 != null && r.pCme24 >= 0.005) {
            ctx.strokeStyle = C.odds;
            ctx.lineWidth = (1 + 3 * Math.min(1, r.pCme24 * 2)) * dpr;
            ctx.beginPath(); ctx.arc(x, y, s + 3 * dpr, 0, TAU); ctx.stroke();
        }
        ctx.fillStyle = 'rgba(20, 6, 0, 0.9)';
        ctx.fillText(String(r.region), Math.min(w - 14 * dpr, Math.max(14 * dpr, x)), y - s - 5 * dpr);
    }

    // Predicted launches flashing.
    for (const f of opt.flashes ?? []) {
        if (!dp) break;
        const p = dp(f.latDeg, f.lonDeg, frame.b0Deg);
        if (!p.visible) continue;
        const [x, y] = px(p);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.9 * f.k})`;
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath(); ctx.arc(x, y, (6 + 26 * (1 - f.k)) * dpr, 0, TAU); ctx.stroke();
    }

    // Limb + compass.
    ctx.strokeStyle = C.limb; ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
    ctx.fillStyle = C.dim;
    ctx.fillText('N', cx, cy - R - 4 * dpr);
    ctx.textAlign = 'left'; ctx.fillText('W', cx + R + 4 * dpr, cy + 3 * dpr);
    ctx.textAlign = 'right'; ctx.fillText('E', cx - R - 4 * dpr, cy + 3 * dpr);
    ctx.textAlign = 'center';
    ctx.fillStyle = C.text;
    ctx.fillText(
        `CR ${frame.carringtonRotation} · L₀ ${frame.l0Deg.toFixed(1)}° · B₀ ${frame.b0Deg >= 0 ? '+' : ''}${frame.b0Deg.toFixed(1)}°`,
        cx, h - 5 * dpr);
}

/**
 * Overlay painter for HeliosphereView.setOverlayPainter. `get()` returns
 * { frame, predicted: [{ index, label, apexAu, dir, launched }] } or null.
 */
export function helioPainter(get, { spokeAu = 0.16 } = {}) {
    return (ctx, { project, dpr }) => {
        const s = get();
        if (!s?.frame) return;
        const o = project([0, 0, 0]);
        ctx.font = `${10 * dpr}px system-ui, sans-serif`;
        ctx.textAlign = 'left';
        for (const r of s.frame.regions) {
            const tip = project(r.dir.map((v) => v * spokeAu));
            if (!o || !tip) continue;
            ctx.strokeStyle = r.earthFacing ? C.spoke : C.spokeFar;
            ctx.lineWidth = (r.pCme24 != null && r.pCme24 >= 0.05 ? 1.8 : 1) * dpr;
            ctx.setLineDash(r.earthFacing ? [] : [3 * dpr, 3 * dpr]);
            ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = r.earthFacing ? C.spoke : C.spokeFar;
            ctx.beginPath(); ctx.arc(tip[0], tip[1], 2.2 * dpr, 0, TAU); ctx.fill();
            if (r.pCme24 != null && r.pCme24 >= 0.05) {
                ctx.fillStyle = C.text;
                ctx.fillText(`AR ${r.region}`, tip[0] + 5 * dpr, tip[1] - 4 * dpr);
            }
        }
        for (const p of s.predicted ?? []) {
            if (!p.launched) continue;
            const at = project(p.dir.map((v) => v * p.apexAu));
            if (!at) continue;
            ctx.strokeStyle = C.pred;
            ctx.lineWidth = 1.4 * dpr;
            ctx.setLineDash([4 * dpr, 3 * dpr]);
            ctx.beginPath(); ctx.arc(at[0], at[1], 9 * dpr, 0, TAU); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = C.pred;
            ctx.fillText(p.label, at[0] + 12 * dpr, at[1] + 4 * dpr);
        }
    };
}

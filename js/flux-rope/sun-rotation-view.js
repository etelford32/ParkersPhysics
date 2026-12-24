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
    grid: 'rgba(70, 24, 0, 0.26)',
    gridPrime: 'rgba(70, 20, 0, 0.7)',
    gridEq: 'rgba(70, 24, 0, 0.42)',
    spot: 'rgba(28, 8, 2, 0.96)',
    pen0: 'rgba(96, 40, 10, 0.92)', pen1: 'rgba(150, 70, 18, 0.75)',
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
    return Math.max(R * 0.020, Math.min(R * 0.085, R * 0.0048 * Math.sqrt(Math.max(area, 0))));
}

/** Greedy label placement: first candidate rect that fits the box and hits nothing placed. */
function placeLabel(placed, cands, wT, hT, box) {
    for (const [x, y] of cands) {
        const r = [x - wT / 2 - 2, y - hT, x + wT / 2 + 2, y + 3];
        if (r[0] < box[0] || r[1] < box[1] || r[2] > box[2] || r[3] > box[3]) continue;
        if (placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
        placed.push(r);
        return [x, y];
    }
    return null;
}

/** One sunspot: penumbra + umbra, flattened toward the limb (a flat patch on a sphere). */
function drawSpot(ctx, x, y, p, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(-p.y, p.x));
    ctx.scale(Math.max(0.22, p.z), 1);
    const pen = ctx.createRadialGradient(0, 0, s * 0.45, 0, 0, s);
    pen.addColorStop(0, C.pen0); pen.addColorStop(0.8, C.pen1); pen.addColorStop(1, 'rgba(120, 50, 10, 0)');
    ctx.fillStyle = pen;
    ctx.beginPath(); ctx.arc(0, 0, s, 0, TAU); ctx.fill();
    ctx.fillStyle = C.spot;
    ctx.beginPath(); ctx.arc(0, 0, s * 0.52, 0, TAU); ctx.fill();
    ctx.restore();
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
    const R = Math.min(w, h - 22 * dpr) * 0.42;
    const cx = w / 2, cy = (h - 16 * dpr) / 2 + 2 * dpr;
    const px = (p) => [cx + p.x * R, cy - p.y * R];
    const dp = opt.diskPoint;

    // Corona glow outside the limb (display).
    const glow = ctx.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.22);
    glow.addColorStop(0, 'rgba(255, 170, 70, 0.34)'); glow.addColorStop(1, 'rgba(255, 150, 60, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, TAU); ctx.fill();

    // Disc with limb darkening I(μ) = 1 − u(1 − μ), redder toward the limb
    // (a display rendering of the standard linear law, u = 0.62).
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    for (let i = 0; i <= 12; i++) {
        const r = Math.min(1, i / 12), mu = Math.sqrt(Math.max(0, 1 - r * r));
        const I = 1 - 0.62 * (1 - mu), red = 1 - mu;
        g.addColorStop(r, `rgb(${Math.round(255 * Math.min(1, I + 0.10))}, ${Math.round(214 * I - 40 * red)}, ${Math.round(120 * I * I - 30 * red < 0 ? 0 : 120 * I * I - 30 * red)})`);
    }
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();

    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();

    // Carrington grid: meridians (rigid rotation) + parallels, tilted by B0.
    if (dp) {
        const line = (pts, style, lw) => {
            ctx.strokeStyle = style; ctx.lineWidth = lw * dpr;
            ctx.beginPath();
            let pen = false;
            for (const p of pts) {
                if (!p.visible) { pen = false; continue; }
                const [x, y] = px(p);
                if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
            }
            ctx.stroke();
        };
        for (const m of frame.meridians) {
            const pts = [];
            for (let lat = -90; lat <= 90; lat += 3) pts.push(dp(lat, m.stonyLonDeg, frame.b0Deg));
            line(pts, m.carrLonDeg === 0 ? C.gridPrime : C.grid, m.carrLonDeg === 0 ? 1.3 : 0.7);
        }
        for (const lat of [-60, -30, 0, 30, 60]) {
            const pts = [];
            for (let lon = -90; lon <= 90; lon += 3) pts.push(dp(lat, lon, frame.b0Deg));
            line(pts, lat === 0 ? C.gridEq : C.grid, lat === 0 ? 1.0 : 0.7);
        }
    }

    // Regions at this instant: bright plage, then a leading + following spot
    // (the pair's tilt and separation are a schematic — display).
    const vis = frame.regions.filter((r) => r.disk.visible);
    for (const r of vis) {
        const [x, y] = px(r.disk);
        const s = spotPx(r.area, R);
        const pl = ctx.createRadialGradient(x, y, 0, x, y, s * 3.4);
        pl.addColorStop(0, `rgba(255, 246, 205, ${0.55 * Math.max(0.3, r.disk.z)})`); pl.addColorStop(1, 'rgba(255, 240, 190, 0)');
        ctx.fillStyle = pl;
        ctx.beginPath(); ctx.arc(x, y, s * 3.4, 0, TAU); ctx.fill();
    }
    for (const r of vis) {
        const s = spotPx(r.area, R);
        if (dp) {
            const sep = 2.2 + 0.16 * Math.sqrt(Math.max(r.area, 0));           // degrees, display
            const tilt = 0.5 * Math.abs(r.latDeg) * Math.PI / 180;             // Joy's-law sense
            const dLon = 0.5 * sep * Math.cos(tilt) / Math.max(0.3, Math.cos(r.latDeg * Math.PI / 180));
            const dLat = 0.5 * sep * Math.sin(tilt) * Math.sign(r.latDeg || 1);
            const lead = dp(r.latDeg - dLat, r.lonDeg + dLon, frame.b0Deg);   // west + equatorward
            const foll = dp(r.latDeg + dLat, r.lonDeg - dLon, frame.b0Deg);
            if (foll.visible) drawSpot(ctx, ...px(foll), foll, s * 0.72);
            if (lead.visible) drawSpot(ctx, ...px(lead), lead, s);
        } else drawSpot(ctx, ...px(r.disk), r.disk, s);
    }
    ctx.restore();

    // CME odds: a gauge ring round each region — the lit arc is its 24 h
    // CME probability.
    for (const r of vis) {
        if (r.pCme24 == null || r.pCme24 < 0.005) continue;
        const [x, y] = px(r.disk);
        const rr = spotPx(r.area, R) * 1.9 + 4 * dpr;
        ctx.lineWidth = 1 * dpr; ctx.strokeStyle = 'rgba(255, 92, 184, 0.28)';
        ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.stroke();
        ctx.lineWidth = 2.4 * dpr; ctx.strokeStyle = C.odds; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(x, y, rr, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, r.pCme24)); ctx.stroke();
        ctx.lineCap = 'butt';
    }

    // Predicted launches flashing.
    for (const f of opt.flashes ?? []) {
        if (!dp) break;
        const p = dp(f.latDeg, f.lonDeg, frame.b0Deg);
        if (!p.visible) continue;
        const [x, y] = px(p);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.5 * f.k})`;
        ctx.beginPath(); ctx.arc(x, y, 5 * dpr, 0, TAU); ctx.fill();
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.9 * f.k})`;
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath(); ctx.arc(x, y, (6 + 26 * (1 - f.k)) * dpr, 0, TAU); ctx.stroke();
    }

    // Limb.
    ctx.strokeStyle = C.limb; ctx.lineWidth = 1 * dpr;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();

    // Region numbers: outlined so they read on the disc and off it; placed
    // where they fit, most CME-likely first; one that fits nowhere is dropped.
    const fs = 9.5 * dpr;
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    const placed = [], box = [1, 1, w - 1, h - 15 * dpr];
    for (const r of [...vis].sort((a, b) => (b.pCme24 ?? 0) - (a.pCme24 ?? 0) || b.area - a.area)) {
        const [x, y] = px(r.disk);
        const rr = spotPx(r.area, R) * 1.9 + 7 * dpr;
        const t = String(r.region), wT = ctx.measureText(t).width;
        const at = placeLabel(placed, [
            [x, y - rr], [x, y + rr + fs], [x + rr + wT / 2, y + fs / 3], [x - rr - wT / 2, y + fs / 3],
            [x + rr * 0.8 + wT / 2, y - rr * 0.6], [x - rr * 0.8 - wT / 2, y - rr * 0.6],
        ], wT, fs, box);
        if (!at) continue;
        ctx.lineWidth = 2.6 * dpr; ctx.strokeStyle = 'rgba(8, 4, 22, 0.85)'; ctx.lineJoin = 'round';
        ctx.strokeText(t, at[0], at[1]);
        ctx.fillStyle = '#fff3dc';
        ctx.fillText(t, at[0], at[1]);
    }

    // Compass + caption.
    ctx.font = `${9 * dpr}px system-ui, sans-serif`;
    ctx.fillStyle = C.dim;
    ctx.fillText('N', cx, cy - R - 5 * dpr);
    ctx.textAlign = 'left'; ctx.fillText('W', Math.min(w - 9 * dpr, cx + R + 4 * dpr), cy + 3 * dpr);
    ctx.textAlign = 'right'; ctx.fillText('E', Math.max(9 * dpr, cx - R - 4 * dpr), cy + 3 * dpr);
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
    return (ctx, { project, dpr, w, h }) => {
        const s = get();
        if (!s?.frame) return;
        const o = project([0, 0, 0]);
        const fs = 10 * dpr;
        ctx.font = `${fs}px system-ui, sans-serif`;
        ctx.textAlign = 'left';
        // Label rectangles already taken: the view's own "Sun" and Earth labels.
        const taken = o ? [[o[0] + 4 * dpr, o[1] - 20 * dpr, o[0] + 40 * dpr, o[1] - 2 * dpr]] : [];
        const box = [2, 2, (w ?? 1e9) - 2, (h ?? 1e9) - 2];
        const e = project([1, 0, 0]);                       // the view's "Earth · L1" label
        if (e) taken.push([e[0] + 4 * dpr, e[1] - 20 * dpr, e[0] + 70 * dpr, e[1] - 2 * dpr]);
        const label = (text, x, y, gap, color) => {
            const wT = ctx.measureText(text).width;
            for (const [lx, ly] of [[x + gap, y - 3 * dpr], [x + gap, y + fs], [x - gap - wT, y - 3 * dpr], [x - gap - wT, y + fs],
                [x - wT / 2, y - gap - 2 * dpr], [x - wT / 2, y + gap + fs]]) {
                const r = [lx - 2, ly - fs, lx + wT + 2, ly + 3];
                if (r[0] < box[0] || r[1] < box[1] || r[2] > box[2] || r[3] > box[3]) continue;
                if (taken.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
                taken.push(r);
                ctx.lineWidth = 2.6 * dpr; ctx.strokeStyle = 'rgba(4, 2, 26, 0.8)'; ctx.lineJoin = 'round';
                ctx.strokeText(text, lx, ly);
                ctx.fillStyle = color;
                ctx.fillText(text, lx, ly);
                return true;
            }
            return false;
        };

        // Predicted ropes first (they are the news): one dashed ring per
        // rope; ropes whose rings coincide on screen share ONE tag.
        const groups = [];
        for (const p of s.predicted ?? []) {
            if (!p.launched) continue;
            const at = project(p.dir.map((v) => v * p.apexAu));
            if (!at) continue;
            ctx.strokeStyle = C.pred;
            ctx.lineWidth = 1.4 * dpr;
            ctx.setLineDash([4 * dpr, 3 * dpr]);
            ctx.beginPath(); ctx.arc(at[0], at[1], 9 * dpr, 0, TAU); ctx.stroke();
            ctx.setLineDash([]);
            const g = groups.find((q) => q.label === p.label && Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) < 26 * dpr);
            if (g) g.n++; else groups.push({ label: p.label, at, n: 1 });
        }
        for (const g of groups) label(g.n > 1 ? `${g.label} ×${g.n}` : g.label, g.at[0], g.at[1], 12 * dpr, C.pred);

        // Region spokes; names for the CME-likely ones, most likely first,
        // each only where it fits.
        const tips = [];
        for (const r of s.frame.regions) {
            const tip = project(r.dir.map((v) => v * spokeAu));
            if (!o || !tip) continue;
            const hot = r.pCme24 != null && r.pCme24 >= 0.05;
            ctx.strokeStyle = r.earthFacing ? C.spoke : C.spokeFar;
            ctx.lineWidth = (hot ? 1.8 : 1) * dpr;
            ctx.setLineDash(r.earthFacing ? [] : [3 * dpr, 3 * dpr]);
            ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = r.earthFacing ? C.spoke : C.spokeFar;
            ctx.beginPath(); ctx.arc(tip[0], tip[1], (hot ? 2.6 : 1.8) * dpr, 0, TAU); ctx.fill();
            if (hot) tips.push({ r, tip });
        }
        tips.sort((a, b) => b.r.pCme24 - a.r.pCme24);
        for (const { r, tip } of tips) label(`AR ${r.region}`, tip[0], tip[1], 5 * dpr, C.text);
    };
}

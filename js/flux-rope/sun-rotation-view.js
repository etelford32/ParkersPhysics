/**
 * js/flux-rope/sun-rotation-view.js — the Sun's annotations in the Solar
 * Flux Rope Simulator's 3-D view. A RENDERER: every position comes from
 * sun-rotation-model.js `sunFrame` (regions at the simulation instant) and
 * the kernel's rope probes. No rotation law and no physics here.
 *
 * The Sun's BODY (photosphere, spots, corona) is drawn by the view's own
 * shader (js/flux-rope/view.js `setSun`); `sunBody` below turns a sunFrame
 * into what that shader takes. `helioPainter` draws, over it: a spoke from
 * each region's place on the surface along its current direction (the
 * direction a CME launched NOW would take), region names, and a tag on
 * each predicted rope.
 *
 * Display choices, disclosed on the page: the Sun's drawn radius, the spot
 * size factor, the leading/following pair's tilt and separation, the spoke
 * length, colours.
 */

const TAU = Math.PI * 2;

const C = {
    text: 'rgba(226, 232, 245, 0.92)',
    spoke: 'rgba(255, 190, 110, 0.55)',
    spokeFar: 'rgba(255, 190, 110, 0.2)',
    pred: 'rgba(255, 92, 184, 0.95)',
};

/** How the Sun's body is drawn (all DISPLAY, printed on the page). */
export const SUN_DISPLAY = Object.freeze({
    radiusAu: 0.04,          // drawn radius; the true one is 0.00465 AU
    trueRadiusAu: 0.00465047,
    spotScale: 2.5,          // spot angular radius × this
    maxRegions: 8,
});

/**
 * A sunFrame → what HeliosphereView.setSun takes. The region's angular
 * radius is its catalogued area (millionths of the hemisphere) as a disc,
 * × SUN_DISPLAY.spotScale; the leading spot sits west and equatorward of
 * the following one (Joy's-law sense — a schematic pair).
 * @param {object} frame      sunFrame(...)
 * @param {(lat:number, lon:number)=>number[]} dirOf   sun-rotation-model helioDirection
 * @param {Array<{region:number,k:number}>} [flashes]  launching now (k 1 → 0)
 */
export function sunBody(frame, dirOf, flashes = []) {
    if (!frame) return null;
    const DEG = Math.PI / 180;
    const regs = [...frame.regions]
        .sort((a, b) => (b.pCme24 ?? 0) - (a.pCme24 ?? 0) || (b.area ?? 0) - (a.area ?? 0))
        .slice(0, SUN_DISPLAY.maxRegions)
        .map((r) => {
            const area = Math.max(r.area ?? 0, 10);
            const sizeRad = Math.min(0.2, Math.max(0.03, SUN_DISPLAY.spotScale * Math.sqrt(2e-6 * area)));
            const sep = 1.5 * sizeRad / DEG;                                     // degrees
            const tilt = 0.5 * Math.abs(r.latDeg) * DEG;
            const dLon = 0.5 * sep * Math.cos(tilt) / Math.max(0.3, Math.cos(r.latDeg * DEG));
            const dLat = 0.5 * sep * Math.sin(tilt) * Math.sign(r.latDeg || 1);
            const fl = flashes.find((f) => f.region === r.region);
            return {
                region: r.region,
                lead: dirOf(r.latDeg - dLat, r.lonDeg + dLon),
                foll: dirOf(r.latDeg + dLat, r.lonDeg - dLon),
                sizeRad,
                heat: Math.min(1, 2 * (r.pCme24 ?? 0)),
                flash: fl ? fl.k : 0,
            };
        });
    return { radiusAu: SUN_DISPLAY.radiusAu, l0Rad: frame.l0Deg * DEG, regions: regs };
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
        const R0 = s.sunRadiusAu ?? 0;
        // A region on the far side of the drawn Sun (seen from the camera)
        // is hidden by it: its spoke starts at the limb instead.
        const cam = s.camPos ?? null;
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
            const tip = project(r.dir.map((v) => v * (R0 + spokeAu)));
            const foot = R0 > 0 ? project(r.dir.map((v) => v * R0 * 1.02)) : o;
            if (!o || !tip || !foot) continue;
            const behind = cam && R0 > 0 && (r.dir[0] * cam[0] + r.dir[1] * cam[1] + r.dir[2] * cam[2]) < R0;
            const hot = r.pCme24 != null && r.pCme24 >= 0.05;
            ctx.strokeStyle = r.earthFacing ? C.spoke : C.spokeFar;
            ctx.lineWidth = (hot ? 1.8 : 1) * dpr;
            ctx.setLineDash(r.earthFacing ? [] : [3 * dpr, 3 * dpr]);
            ctx.globalAlpha = behind ? 0.35 : 1;
            ctx.beginPath(); ctx.moveTo(foot[0], foot[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = r.earthFacing ? C.spoke : C.spokeFar;
            ctx.beginPath(); ctx.arc(tip[0], tip[1], (hot ? 2.6 : 1.8) * dpr, 0, TAU); ctx.fill();
            ctx.globalAlpha = 1;
            if (hot) tips.push({ r, tip });
        }
        tips.sort((a, b) => b.r.pCme24 - a.r.pCme24);
        for (const { r, tip } of tips) label(`AR ${r.region}`, tip[0], tip[1], 5 * dpr, C.text);
    };
}

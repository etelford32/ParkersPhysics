/**
 * flux-rope/charts.js — in situ chart panels for the Flux Rope Simulator.
 *
 * Canvas-2D, DPI-aware, zero deps. Two panels:
 *   drawBzChart      — the money plot: forecast Bz(t) at L1 as an ensemble
 *                      percentile fan (5–95 + 25–75), median + deterministic
 *                      lines, observed overlay (hindcast presets), storm
 *                      thresholds, launch-relative or UTC axis, scrub cursor.
 *   drawArrivalHist  — ensemble arrival-time distribution.
 *
 * Pure rendering: callers pass plain arrays; nothing here touches the
 * kernel or the network.
 */

const COL = {
    grid: 'rgba(120, 140, 175, 0.14)',
    axis: 'rgba(160, 175, 205, 0.75)',
    zero: 'rgba(190, 205, 230, 0.4)',
    fanOuter: 'rgba(70, 160, 235, 0.16)',
    fanInner: 'rgba(70, 160, 235, 0.30)',
    median: '#4fc3f7',
    det: '#e8eefc',
    obs: '#ffb454',
    aux: '#7fe6c3',
    auxObs: 'rgba(127, 230, 195, 0.8)',
    thresh: 'rgba(255, 110, 90, 0.55)',
    cursor: 'rgba(255, 255, 255, 0.65)',
    text: '#aab6cf',
    noise: 'rgba(190, 205, 230, 0.10)',
    noiseEdge: 'rgba(190, 205, 230, 0.28)',
};

function setupCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h, dpr };
}

function niceStep(range, target) {
    const raw = range / target;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 5, 10]) if (raw <= m * mag) return m * mag;
    return 10 * mag;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} o
 *   tH: number[] hours after launch (shared grid)
 *   det: Float32Array|null      deterministic Bz
 *   fan: {p5,p25,p50,p75,p95,hitFrac}|null
 *   obs: {tH:number[], bz:number[]}|null
 *   launchMs: number|null       UTC axis labels if given
 *   cursorH: number|null        scrub-time cursor
 */
export function drawBzChart(canvas, o) {
    const { ctx, w, h, dpr } = setupCanvas(canvas);
    const padL = 46 * dpr, padR = 12 * dpr, padT = 14 * dpr, padB = 26 * dpr;
    const iw = w - padL - padR, ih = h - padT - padB;
    const t0 = o.tH[0], t1 = o.tH[o.tH.length - 1];

    // y-range over everything visible.
    let lo = -5, hi = 5;
    const eat = (v) => { if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
    if (o.det) o.det.forEach(eat);
    if (o.fan) { o.fan.p5.forEach(eat); o.fan.p95.forEach(eat); }
    if (o.obs) o.obs.bz.forEach(eat);
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;

    const X = (tH) => padL + (tH - t0) / (t1 - t0) * iw;
    const Y = (bz) => padT + (hi - bz) / (hi - lo) * ih;

    // Grid + y labels.
    ctx.font = `${10 * dpr}px system-ui, sans-serif`;
    ctx.fillStyle = COL.text;
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = dpr;
    const yStep = niceStep(hi - lo, 6);
    for (let v = Math.ceil(lo / yStep) * yStep; v <= hi; v += yStep) {
        ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(w - padR, Y(v)); ctx.stroke();
        ctx.fillText(`${v.toFixed(0)}`, 8 * dpr, Y(v) + 3 * dpr);
    }
    ctx.fillText('nT', 8 * dpr, padT - 2 * dpr);

    // x ticks: 12 h cadence (UTC labels when launchMs is known).
    const hStep = niceStep(t1 - t0, 8) >= 12 ? Math.ceil(niceStep(t1 - t0, 8) / 12) * 12 : niceStep(t1 - t0, 8);
    for (let tH = Math.ceil(t0 / hStep) * hStep; tH <= t1; tH += hStep) {
        const x = X(tH);
        ctx.strokeStyle = COL.grid;
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, h - padB); ctx.stroke();
        let label;
        if (o.launchMs) {
            const d = new Date(o.launchMs + tH * 3600_000);
            label = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
        } else {
            label = `+${tH.toFixed(0)}h`;
        }
        ctx.fillStyle = COL.text;
        ctx.fillText(label, x - 18 * dpr, h - 8 * dpr);
    }

    // Measured-background band (±σ around zero, js/flux-rope-noise.js):
    // the honesty layer under the fan — the engine predicts 0 nT outside
    // ropes, and excursions INSIDE this band are indistinguishable from
    // the ambient IMF the model deliberately does not carry.
    if (Number.isFinite(o.noise?.sigmaNt) && o.noise.sigmaNt > 0) {
        const s = o.noise.sigmaNt;
        ctx.fillStyle = COL.noise;
        ctx.fillRect(padL, Y(s), iw, Y(-s) - Y(s));
        ctx.strokeStyle = COL.noiseEdge;
        ctx.lineWidth = dpr;
        ctx.setLineDash([2 * dpr, 5 * dpr]);
        for (const v of [s, -s]) {
            ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(w - padR, Y(v)); ctx.stroke();
        }
        ctx.setLineDash([]);
    }

    // Zero line + storm thresholds.
    ctx.strokeStyle = COL.zero;
    ctx.beginPath(); ctx.moveTo(padL, Y(0)); ctx.lineTo(w - padR, Y(0)); ctx.stroke();
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.strokeStyle = COL.thresh;
    for (const thr of [-10, -20]) {
        if (thr > lo) {
            ctx.beginPath(); ctx.moveTo(padL, Y(thr)); ctx.lineTo(w - padR, Y(thr)); ctx.stroke();
            ctx.fillStyle = COL.thresh;
            ctx.fillText(`${thr} nT`, w - padR - 34 * dpr, Y(thr) - 3 * dpr);
        }
    }
    ctx.setLineDash([]);

    // Percentile fan — only where the hit fraction supports it (spec §7).
    if (o.fan) {
        const band = (loArr, hiArr, fill) => {
            ctx.fillStyle = fill;
            let run = null;
            const flush = () => {
                if (!run || run.length < 2) { run = null; return; }
                ctx.beginPath();
                run.forEach(([i], k) => {
                    const x = X(o.tH[i]), y = Y(hiArr[i]);
                    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                });
                for (let k = run.length - 1; k >= 0; k--) {
                    ctx.lineTo(X(o.tH[run[k][0]]), Y(loArr[run[k][0]]));
                }
                ctx.closePath(); ctx.fill();
                run = null;
            };
            for (let i = 0; i < o.tH.length; i++) {
                if (o.fan.hitFrac[i] > 0.05) (run = run || []).push([i]);
                else flush();
            }
            flush();
        };
        band(o.fan.p5, o.fan.p95, COL.fanOuter);
        band(o.fan.p25, o.fan.p75, COL.fanInner);
        // Median.
        ctx.strokeStyle = COL.median;
        ctx.lineWidth = 1.6 * dpr;
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < o.tH.length; i++) {
            if (o.fan.hitFrac[i] > 0.05) {
                const x = X(o.tH[i]), y = Y(o.fan.p50[i]);
                if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
            } else pen = false;
        }
        ctx.stroke();
    }

    // Deterministic run.
    if (o.det) {
        ctx.strokeStyle = COL.det;
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        for (let i = 0; i < o.tH.length; i++) {
            const y = Y(o.det[i]);
            if (i === 0) ctx.moveTo(X(o.tH[i]), y); else ctx.lineTo(X(o.tH[i]), y);
        }
        ctx.stroke();
    }

    // Predicted-at-auxiliary-observer trace (STEREO-A) — dashed teal on the
    // shared timeline: the flank signature the filter conditions on.
    if (o.aux) {
        ctx.strokeStyle = COL.aux;
        ctx.lineWidth = 1.2 * dpr;
        ctx.setLineDash([6 * dpr, 4 * dpr]);
        ctx.beginPath();
        for (let i = 0; i < o.tH.length; i++) {
            const y = Y(o.aux[i]);
            if (i === 0) ctx.moveTo(X(o.tH[i]), y); else ctx.lineTo(X(o.tH[i]), y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
    }
    if (o.auxObs) {
        ctx.strokeStyle = COL.auxObs;
        ctx.lineWidth = 1.1 * dpr;
        ctx.setLineDash([2 * dpr, 3 * dpr]);
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < o.auxObs.tH.length; i++) {
            const v = o.auxObs.bz[i];
            if (!Number.isFinite(v) || o.auxObs.tH[i] < t0 || o.auxObs.tH[i] > t1) { pen = false; continue; }
            const x = X(o.auxObs.tH[i]), y = Y(v);
            if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
    }

    // Observed overlay.
    if (o.obs) {
        ctx.strokeStyle = COL.obs;
        ctx.lineWidth = 1.3 * dpr;
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < o.obs.tH.length; i++) {
            const v = o.obs.bz[i];
            if (!Number.isFinite(v) || o.obs.tH[i] < t0 || o.obs.tH[i] > t1) { pen = false; continue; }
            const x = X(o.obs.tH[i]), y = Y(v);
            if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }

    // Scrub cursor.
    if (Number.isFinite(o.cursorH) && o.cursorH >= t0 && o.cursorH <= t1) {
        ctx.strokeStyle = COL.cursor;
        ctx.lineWidth = dpr;
        ctx.setLineDash([3 * dpr, 3 * dpr]);
        ctx.beginPath(); ctx.moveTo(X(o.cursorH), padT); ctx.lineTo(X(o.cursorH), h - padB); ctx.stroke();
        ctx.setLineDash([]);
    }

    // Legend.
    const legend = [];
    if (o.fan) legend.push([COL.median, 'ensemble median ± 50/90%']);
    if (o.det) legend.push([COL.det, 'deterministic fit']);
    if (o.obs) legend.push([COL.obs, o.obsLabel || 'observed (OMNI)']);
    if (o.aux) legend.push([COL.aux, 'predicted at STEREO-A']);
    if (o.auxObs) legend.push([COL.auxObs, o.auxObsLabel || 'STEREO-A observed']);
    if (Number.isFinite(o.noise?.sigmaNt) && o.noise.sigmaNt > 0) {
        legend.push([COL.noiseEdge,
            o.noise.label || `background ±${o.noise.sigmaNt.toFixed(1)} nT (measured)`]);
    }
    let lx = padL + 8 * dpr;
    ctx.font = `${10 * dpr}px system-ui, sans-serif`;
    for (const [col, label] of legend) {
        ctx.fillStyle = col;
        ctx.fillRect(lx, padT + 4 * dpr, 14 * dpr, 3 * dpr);
        lx += 18 * dpr;
        ctx.fillStyle = COL.text;
        ctx.fillText(label, lx, padT + 8 * dpr);
        lx += ctx.measureText(label).width + 16 * dpr;
    }
}

/**
 * Arrival-time histogram (1 h bins over the hit members).
 * @param {object} o { arrivalH: Float32Array, launchMs: number|null,
 *                     detArrivalH: number|null }
 */
export function drawArrivalHist(canvas, o) {
    const { ctx, w, h, dpr } = setupCanvas(canvas);
    const arr = Array.from(o.arrivalH).filter(Number.isFinite);
    ctx.font = `${10 * dpr}px system-ui, sans-serif`;
    if (!arr.length) {
        ctx.fillStyle = COL.text;
        ctx.fillText('no arrivals in ensemble', 12 * dpr, h / 2);
        return;
    }
    arr.sort((a, b) => a - b);
    const lo = Math.floor(arr[0]) - 1, hi = Math.ceil(arr[arr.length - 1]) + 1;
    const bins = new Map();
    for (const a of arr) {
        const b = Math.floor(a);
        bins.set(b, (bins.get(b) || 0) + 1);
    }
    const peak = Math.max(...bins.values());
    const padL = 8 * dpr, padB = 18 * dpr, padT = 14 * dpr;
    const X = (tH) => padL + (tH - lo) / (hi - lo) * (w - 2 * padL);
    ctx.fillStyle = 'rgba(70, 160, 235, 0.55)';
    for (const [b, c] of bins) {
        const bh = (c / peak) * (h - padT - padB);
        ctx.fillRect(X(b), h - padB - bh, Math.max(X(b + 1) - X(b) - dpr, dpr), bh);
    }
    // Median marker.
    const med = arr[arr.length >> 1];
    ctx.strokeStyle = COL.median;
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath(); ctx.moveTo(X(med), padT); ctx.lineTo(X(med), h - padB); ctx.stroke();
    if (Number.isFinite(o.detArrivalH)) {
        ctx.strokeStyle = COL.det;
        ctx.setLineDash([3 * dpr, 3 * dpr]);
        ctx.beginPath(); ctx.moveTo(X(o.detArrivalH), padT); ctx.lineTo(X(o.detArrivalH), h - padB); ctx.stroke();
        ctx.setLineDash([]);
    }
    ctx.fillStyle = COL.text;
    const fmt = (tH) => {
        if (!o.launchMs) return `+${tH.toFixed(0)}h`;
        const d = new Date(o.launchMs + tH * 3600_000);
        return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
    };
    ctx.fillText(fmt(lo + 1), padL, h - 5 * dpr);
    const endLabel = fmt(hi - 1);
    ctx.fillText(endLabel, w - padL - ctx.measureText(endLabel).width, h - 5 * dpr);
    ctx.fillStyle = COL.median;
    ctx.fillText(`median arrival ${fmt(med)} (P${Math.round(100 * arr.length / o.arrivalH.length)} hit)`, padL, padT - 3 * dpr);
}

/** Per-rope accents for the train map — matches the view's overlay palette
 *  (cyan, violet, amber, green, rose, periwinkle) so a rope keeps its color
 *  across the 3D stage and this chart. */
const TRAIN_STROKES = ['#aaebff', '#c792ea', '#ffb454', '#7fe6c3', '#ff8aa8', '#9ebaff'];
const SQUEEZE = 'rgba(255, 120, 60, 1)';

/**
 * drawTrainMap — WHERE the interactions happen: heliocentric distance vs
 * time for the whole train. Each rope is a nose→tail ribbon around its apex
 * line (all from kernel probes, computed by the caller); the §16 rear
 * squeeze glows on the LEADER's tail edge with intensity ∝ rear_c(t); a
 * marker flags the first nose-to-tail touch of each pair (the §19 contact
 * geometry). Pure rendering — the caller passes plain arrays.
 *
 *   o = { tH,                        // sample times [h], shared grid
 *         ropes: [{ apexAu, noseAu, tailAu }],   // NaN = pre-launch
 *         squeezes: [{ leader, follower, rearC }], // rearC aligned with tH
 *         contacts: [{ tH, rAu, leader, follower }],
 *         l1Au, cursorH, launchMs? }
 *
 * MANY ROPES (2026-12-13, js/flux-rope-train-health.js), all optional and
 * additive — without them the chart is unchanged:
 *         passes:  [{ tH, rAu, leader, follower }]  — the follower's apex is
 *                  level with its leader's: OUTSIDE the model (✕);
 *         merges:  [{ tH, rAu, leader, follower }]  — §19 ε = 0: one body (●);
 *         validUntilH: [h | null] per rope — after it the ribbon is HATCHED
 *                  and the apex dashed (the rope's trust horizon);
 *         colors:  per-rope strokes (default TRAIN_STROKES, the 3D stage's);
 *         numbers: true → each rope's number at its launch;
 *         rMaxAu:  fixed top of the distance axis (default: fit the noses).
 * Labels never overlap: pass labels are placed first, then contacts; a
 * label that would collide is dropped and its marker stays (with many
 * ropes the markers carry the story and the health list names them).
 */
function hatchPattern(ctx, color, dpr) {
    const n = Math.max(4, Math.round(6 * dpr));
    const c = (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(n, n) : Object.assign(document.createElement('canvas'), { width: n, height: n });
    const g = c.getContext('2d');
    g.strokeStyle = color; g.globalAlpha = 0.55; g.lineWidth = Math.max(1, dpr);
    g.beginPath(); g.moveTo(0, n); g.lineTo(n, 0); g.stroke();
    return ctx.createPattern(c, 'repeat');
}

export function drawTrainMap(canvas, o) {
    const { ctx, w, h, dpr } = setupCanvas(canvas);
    ctx.font = `${10 * dpr}px system-ui, sans-serif`;
    if (!o.ropes?.length || !o.tH?.length) {
        ctx.fillStyle = COL.text;
        ctx.fillText('no ropes in flight', 12 * dpr, h / 2);
        return;
    }
    const t0 = o.tH[0], t1 = o.tH[o.tH.length - 1];
    let rMax = 1.15;
    for (const r of o.ropes) for (const v of r.noseAu) if (Number.isFinite(v)) rMax = Math.max(rMax, v);
    rMax = Number.isFinite(o.rMaxAu) ? o.rMaxAu : Math.min(rMax * 1.04, 2.2);
    const padL = 34 * dpr, padR = 8 * dpr, padT = 16 * dpr, padB = 18 * dpr;
    const X = (tH) => padL + (tH - t0) / (t1 - t0) * (w - padL - padR);
    const Y = (au) => h - padB - (au / rMax) * (h - padT - padB);

    // AU grid + the L1 line.
    ctx.fillStyle = COL.text;
    for (let au = 0.25; au < rMax; au += 0.25) {
        ctx.strokeStyle = COL.grid;
        ctx.lineWidth = dpr;
        ctx.beginPath(); ctx.moveTo(padL, Y(au)); ctx.lineTo(w - padR, Y(au)); ctx.stroke();
        ctx.fillText(au.toFixed(2), 4 * dpr, Y(au) + 3 * dpr);
    }
    ctx.strokeStyle = 'rgba(79, 195, 247, 0.55)';
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.beginPath(); ctx.moveTo(padL, Y(o.l1Au ?? 0.99)); ctx.lineTo(w - padR, Y(o.l1Au ?? 0.99)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(79, 195, 247, 0.8)';
    ctx.fillText('L1', w - padR - 14 * dpr, Y(o.l1Au ?? 0.99) - 4 * dpr);

    const path = (arr, close = false) => {
        let pen = false;
        for (let i = 0; i < o.tH.length; i++) {
            const v = arr[i];
            if (!Number.isFinite(v)) { pen = false; continue; }
            const x = X(o.tH[i]), y = Y(v);
            if (!pen) { if (!close) ctx.moveTo(x, y); else ctx.lineTo(x, y); pen = true; }
            else ctx.lineTo(x, y);
        }
    };

    // Ropes leave the AU range late in a long grid — clip to the plot area.
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, w - padL - padR, h - padT - padB);
    ctx.clip();

    // Nose→tail ribbons + apex lines, one accent per rope. Past a rope's
    // trust horizon (validUntilH) the ribbon is hatched and the apex dashed.
    const strokes = o.colors || TRAIN_STROKES;
    o.ropes.forEach((r, i) => {
        const c = strokes[i % strokes.length];
        const until = o.validUntilH?.[i];
        const cut = Number.isFinite(until) ? until : Infinity;
        const ribbon = (from, to) => {
            const js = [];
            for (let j = 0; j < o.tH.length; j++) {
                if (o.tH[j] < from || o.tH[j] > to) continue;
                if (Number.isFinite(r.noseAu[j]) && Number.isFinite(r.tailAu[j])) js.push(j);
            }
            if (js.length < 2) return false;
            ctx.beginPath();
            js.forEach((j, n) => (n ? ctx.lineTo : ctx.moveTo).call(ctx, X(o.tH[j]), Y(r.noseAu[j])));
            for (let n = js.length - 1; n >= 0; n--) ctx.lineTo(X(o.tH[js[n]]), Y(r.tailAu[js[n]]));
            ctx.closePath();
            return true;
        };
        if (ribbon(-Infinity, cut)) { ctx.fillStyle = c + '1f'; ctx.fill(); }   // ~12% alpha ribbon
        if (cut < Infinity && ribbon(cut, Infinity)) { ctx.fillStyle = hatchPattern(ctx, c, dpr); ctx.fill(); }
        ctx.strokeStyle = c;
        ctx.lineWidth = 1.5 * dpr;
        if (cut === Infinity) { ctx.beginPath(); path(r.apexAu); ctx.stroke(); }
        else {
            const seg = (from, to) => {
                ctx.beginPath();
                let pen = false;
                for (let j = 0; j < o.tH.length; j++) {
                    const v = r.apexAu[j];
                    if (o.tH[j] < from || o.tH[j] > to || !Number.isFinite(v)) { pen = false; continue; }
                    (pen ? ctx.lineTo : ctx.moveTo).call(ctx, X(o.tH[j]), Y(v)); pen = true;
                }
                ctx.stroke();
            };
            seg(-Infinity, cut + 1e-9);
            ctx.setLineDash([5 * dpr, 4 * dpr]); seg(cut - 0.5, Infinity); ctx.setLineDash([]);
        }
    });

    // §16 squeeze: the follower compresses its LEADER's rear — glow the
    // leader's tail edge where rear_c > 0, alpha ∝ intensity.
    for (const sq of o.squeezes || []) {
        const tail = o.ropes[sq.leader]?.tailAu;
        if (!tail) continue;
        ctx.lineWidth = 3 * dpr;
        for (let i = 1; i < o.tH.length; i++) {
            const rc = Math.max(sq.rearC[i - 1] || 0, sq.rearC[i] || 0);
            if (rc <= 0 || !Number.isFinite(tail[i - 1]) || !Number.isFinite(tail[i])) continue;
            ctx.strokeStyle = SQUEEZE.replace(', 1)', `, ${Math.min(0.9, 0.25 + rc).toFixed(2)})`);
            ctx.beginPath();
            ctx.moveTo(X(o.tH[i - 1]), Y(tail[i - 1]));
            ctx.lineTo(X(o.tH[i]), Y(tail[i]));
            ctx.stroke();
        }
    }

    // Event labels share one collision list: passes first, then contacts.
    const placed = [];
    const label = (txt, x, y, color) => {
        const tw = ctx.measureText(txt).width, th = 11 * dpr;
        const lx = Math.max(padL + 2 * dpr, Math.min(x, w - padR - tw));
        const box = [lx - 2 * dpr, y - th, lx + tw + 2 * dpr, y + 2 * dpr];
        if (placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) return;
        placed.push(box);
        ctx.fillStyle = color; ctx.fillText(txt, lx, y);
    };
    // Pass-throughs (outside the model) and §19 merges.
    for (const p of o.passes || []) {
        const x = X(p.tH), y = Y(p.rAu), a = 4.5 * dpr;
        ctx.strokeStyle = '#ffb36b'; ctx.lineWidth = 1.8 * dpr;
        ctx.beginPath(); ctx.moveTo(x - a, y - a); ctx.lineTo(x + a, y + a); ctx.moveTo(x + a, y - a); ctx.lineTo(x - a, y + a); ctx.stroke();
        const lbl = `R${p.follower + 1} through R${p.leader + 1}`;
        label(lbl, x - ctx.measureText(lbl).width - 7 * dpr, y - 6 * dpr, '#ffb36b');
    }
    for (const m of o.merges || []) {
        const x = X(m.tH), y = Y(m.rAu);
        ctx.fillStyle = '#e4e9f5';
        ctx.beginPath(); ctx.arc(x, y, 3.5 * dpr, 0, 2 * Math.PI); ctx.fill();
        label(`R${m.follower + 1}+R${m.leader + 1} merge`, x + 7 * dpr, y + 12 * dpr, '#e4e9f5');
    }
    // First nose-to-tail touch per pair (the §19 contact geometry).
    for (const c of o.contacts || []) {
        const x = X(c.tH), y = Y(c.rAu);
        ctx.fillStyle = '#ffd27f';
        ctx.beginPath(); ctx.arc(x, y, 3.5 * dpr, 0, 2 * Math.PI); ctx.fill();
        ctx.strokeStyle = 'rgba(255, 210, 127, 0.5)';
        ctx.lineWidth = dpr;
        ctx.beginPath(); ctx.arc(x, y, 7 * dpr, 0, 2 * Math.PI); ctx.stroke();
        label(`R${c.follower + 1}→R${c.leader + 1} contact +${c.tH.toFixed(0)}h`, x + 9 * dpr, y - 6 * dpr, '#ffd27f');
    }
    ctx.restore();

    // Rope numbers at each launch (identity never by colour alone).
    if (o.numbers) {
        ctx.save();
        ctx.font = `600 ${10 * dpr}px system-ui, sans-serif`;
        o.ropes.forEach((r, i) => {
            const j = r.apexAu.findIndex(Number.isFinite);
            if (j < 0) return;
            ctx.fillStyle = strokes[i % strokes.length];
            const lbl = String(i + 1);
            ctx.fillText(lbl, X(o.tH[j]) - ctx.measureText(lbl).width - 3 * dpr, Math.min(h - padB - 3 * dpr, Y(r.apexAu[j]) + 3 * dpr));
        });
        ctx.restore();
    }

    // Now-line cursor + time axis.
    if (Number.isFinite(o.cursorH) && o.cursorH >= t0 && o.cursorH <= t1) {
        ctx.strokeStyle = COL.cursor;
        ctx.lineWidth = dpr;
        ctx.beginPath(); ctx.moveTo(X(o.cursorH), padT); ctx.lineTo(X(o.cursorH), h - padB); ctx.stroke();
    }
    ctx.fillStyle = COL.text;
    const fmt = (tH) => {
        if (!o.launchMs) return `+${tH.toFixed(0)}h`;
        const d = new Date(o.launchMs + tH * 3600_000);
        return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
    };
    ctx.fillText(fmt(t0), padL, h - 5 * dpr);
    const end = fmt(t1);
    ctx.fillText(end, w - padR - ctx.measureText(end).width, h - 5 * dpr);
    ctx.fillStyle = COL.text;
    ctx.fillText('heliocentric distance [AU] · ribbons nose→tail · tail glow = §16 rear squeeze', padL, padT - 4 * dpr);
}

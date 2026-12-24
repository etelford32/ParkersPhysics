/**
 * flux-rope/kink-view.js — the kink-instability visuals of the Flux Rope
 * Simulator and the Solar Flux Rope Simulator (FLUX_ROPE_PHYSICS_SPEC.md §22).
 *
 * A RENDERER: it draws numbers the PURE kernels computed and derives none.
 *   – the eigenfunction ξ(r), its wavenumber k̃ and the twist q come from
 *     js/flux-rope-stability.js `kinkShape` (an exact eigenfunction of
 *     js/flux-rope-instability.js at the rope's own q);
 *   – the amplitude comes from `kinkAmplitude` (1 % seed × e^N, the same
 *     assumption as the 4.6 e-fold line);
 *   – the growth track is `assessRope(...).track`, the map is `kinkGrowth`
 *     handed in as a function.
 *
 * THE GEOMETRY IS FIRST ORDER AND SAYS SO. To first order in the amplitude
 * ε the flux surface of radius r₀ moves radially by ε ξ(r₀) cos(θ + k z),
 * which for the m = 1 kink is the circle SHIFTED by ε ξ(r₀) toward the
 * angle −k z: the axis becomes a helix of radius ε ξ(0) and wavelength
 * 2πR/|k̃|, inner surfaces follow it, and — the free-boundary result this
 * page makes visible — the rope's OUTER boundary barely moves (ξ(R) is a
 * few per cent of ξ(0) for Gold–Hoyle). The tangential part of the
 * displacement slides points along each surface and does not change its
 * shape at first order, so ξ_r alone draws the deformed rope. Field lines
 * are the unperturbed Gold–Hoyle lines (dθ/dz = q, uniform twist) carried
 * by the same displacement.
 *
 * THE HIGHER MODES (m = 2 elliptical, m = 3 triangular) are drawn by the
 * same rule in its general form: the surface of radius r₀ moves RADIALLY by
 * ε ξ(r₀) cos(mθ + kz). For m ≥ 2, ξ ~ r^(m−1): the axis stays put, and —
 * MEASURED, like the kink — the mode is INTERNAL too: ξ peaks on one flux
 * surface inside the rope (r ≈ 0.2–0.56 R, moving inward as the twist
 * grows) and the outer boundary moves < 1 % of that. So the picture is that
 * inner surface (shaded amber) squeezed into a twisting ellipse (m = 2) or
 * pinched into three lobes (m = 3), with its CRESTS (cos = 1) as amber
 * lines, inside a boundary that barely moves. m = 1 keeps the
 * shifted-circle form (equal to first order, exact for a circle).
 *
 * DISPLAY CHOICES (each printed by the page beside the picture): a straight
 * segment of the rope two kink wavelengths long, lengths in units of the
 * rope radius R; an optional, PRINTED amplitude multiplier, because the
 * true linear amplitude of every rope we can score is ≤ 3 % of R.
 */

const TAU = Math.PI * 2;

// Rope colours on the map — the validated dark-surface categorical slots
// 2, 3, 7 (orange, aqua, violet: all-pairs CVD ΔE ≥ 12.8 on #0f1626). Past
// three ropes fold to a neutral.
export const ROPE_COLORS = ['#e76624', '#00a888', '#9887ef'];
export const ROPE_OTHER = '#8b94ad';
const INK = '#cdd5e4', INK_DIM = '#68718a', GRID_INK = 'rgba(139,148,173,0.18)';
const AXIS_COL = '#f2a600';

function setup(canvas) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
}

/** ξ at radius r (linear on the eigenmode's uniform samples). */
function xiAt(shape, r) {
    const R = shape.r, X = shape.xi, n = R.length;
    if (r <= R[0]) return X[0];
    if (r >= R[n - 1]) return X[n - 1];
    const f = (r - R[0]) / (R[n - 1] - R[0]) * (n - 1);
    const i = Math.min(n - 2, Math.floor(f)), w = f - i;
    return X[i] * (1 - w) + X[i + 1] * w;
}

// ── 1. The tube ──────────────────────────────────────────────────────────

/**
 * Draw a straight segment of the rope with its kink.
 * opts: { shape, eps (display amplitude, fraction of R, applied to ξ/ξmax),
 *         yaw (rad, turn about the rope axis), pitch (rad), note }
 * shape null ⇒ a straight, labelled "no kink" tube (Lundquist, τ ≤ 1).
 */
export function drawKinkTube(canvas, { shape, q = 1, eps = 0, yaw = 0.6, pitch = 0.42 } = {}) {
    const { ctx, w, h } = setup(canvas);
    const k = shape ? shape.k : 0;
    const m = shape?.m ?? 1;
    const lam = shape ? shape.wavelengthR : 8;
    const Lz = Math.min(18, 2 * lam);                       // two wavelengths
    const scale = Math.min((w - 24) / Lz, (h - 30) / 3.4);  // px per R
    const cx = w / 2, cy = h / 2 - 4;
    const cy_ = Math.cos(yaw), sy_ = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const proj = (x, y, z) => {
        const xr = x * cy_ - y * sy_, yr = x * sy_ + y * cy_;
        return {
            X: cx + (z - Lz / 2) * scale,
            Y: cy - (yr * cp + xr * sp) * scale,
            depth: xr * cp - yr * sp,                  // + toward the viewer
        };
    };
    const shift = (r0, z) => {
        if (!shape || m !== 1) return [0, 0];
        const a = eps * xiAt(shape, r0);
        return [a * Math.cos(-k * z), a * Math.sin(-k * z)];
    };
    // The point at (r₀, θ, z) of the deformed rope: for m = 1 the circle
    // shifted; for m ≥ 2 the radius r₀ + ε ξ(r₀) cos(mθ + kz).
    const at = (r0, th, z) => {
        if (m === 1 || !shape) { const s = shift(r0, z); return [r0 * Math.cos(th) + s[0], r0 * Math.sin(th) + s[1]]; }
        const rr = r0 + eps * xiAt(shape, r0) * Math.cos(m * th + k * z);
        return [rr * Math.cos(th), rr * Math.sin(th)];
    };
    // Where an m ≥ 2 mode lives: the radius of its largest ξ.
    let rPeak = 1;
    if (shape && m !== 1) {
        let im = 0;
        shape.xi.forEach((v, i) => { if (Math.abs(v) > Math.abs(shape.xi[im])) im = i; });
        rPeak = shape.r[im];
    }
    const light = (() => { const v = [0.55, 0.65, 0.52]; const n = Math.hypot(...v); return v.map((c) => c / n); })();

    // Boundary surface r = 1 as shaded quads, painter-sorted.
    const NT = 36, NZ = Math.max(48, Math.round(Lz * 6));
    const quads = [];
    const shells = shape && m !== 1 ? [1, rPeak] : [1];
    for (const rs of shells) for (let iz = 0; iz < NZ; iz++) {
        const z0 = Lz * iz / NZ, z1 = Lz * (iz + 1) / NZ;
        for (let it = 0; it < NT; it++) {
            const t0 = TAU * it / NT, t1 = TAU * (it + 1) / NT;
            const pts = [[t0, z0], [t1, z0], [t1, z1], [t0, z1]].map(([t, z]) => proj(...at(rs, t, z), z));
            const tm = 0.5 * (t0 + t1);
            // Normal in view space (radial, rotated like the points).
            const nx = Math.cos(tm), ny = Math.sin(tm);
            const xr = nx * cy_ - ny * sy_, yr = nx * sy_ + ny * cy_;
            const nv = [0, yr * cp + xr * sp, xr * cp - yr * sp];
            const lam_ = Math.max(0, nv[1] * light[1] + nv[2] * light[2] + nv[0] * light[0]);
            quads.push({ pts, depth: pts.reduce((s, p) => s + p.depth, 0) / 4, lam: lam_, front: nv[2] > 0, inner: rs !== 1 });
        }
    }
    quads.sort((a, b) => a.depth - b.depth);

    // Field lines, split into the half behind the axis and the half in front.
    const lines = [];
    const surfaces = [0.45, 0.8, 1.0];
    for (const r0 of surfaces) {
        const nLines = r0 < 0.6 ? 3 : 5;
        for (let j = 0; j < nLines; j++) {
            const th0 = TAU * j / nLines + r0 * 1.3;
            const seg = [];
            const NZL = NZ * 2;
            for (let i = 0; i <= NZL; i++) {
                const z = Lz * i / NZL, th = th0 + q * z;
                seg.push(proj(...at(r0, th, z), z));
            }
            lines.push({ r0, seg });
        }
    }
    const strokeLines = (front) => {
        for (const L of lines) {
            const alpha = L.r0 >= 1 ? 0.85 : 0.55;
            ctx.lineWidth = L.r0 >= 1 ? 1.4 : 1.1;
            for (let i = 1; i < L.seg.length; i++) {
                const a = L.seg[i - 1], b = L.seg[i];
                const isFront = (a.depth + b.depth) > 0;
                if (isFront !== front) continue;
                ctx.strokeStyle = front ? `rgba(170,235,255,${alpha})` : `rgba(120,150,190,${alpha * 0.35})`;
                ctx.beginPath(); ctx.moveTo(a.X, a.Y); ctx.lineTo(b.X, b.Y); ctx.stroke();
            }
        }
    };

    // Unperturbed axis for reference.
    const a0 = proj(0, 0, 0), a1 = proj(0, 0, Lz);
    ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(139,148,173,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(a0.X, a0.Y); ctx.lineTo(a1.X, a1.Y); ctx.stroke(); ctx.setLineDash([]);

    strokeLines(false);
    for (const qd of quads) {
        const c = 0.25 + 0.75 * qd.lam;
        ctx.fillStyle = qd.inner
            ? `rgba(${Math.round(150 + 90 * c)},${Math.round(95 + 60 * c)},${Math.round(10 + 20 * c)},${qd.front ? 0.30 : 0.12})`
            : qd.front
                ? `rgba(${Math.round(40 + 60 * c)},${Math.round(90 + 90 * c)},${Math.round(140 + 100 * c)},0.20)`
                : `rgba(30,50,90,0.16)`;
        ctx.beginPath();
        ctx.moveTo(qd.pts[0].X, qd.pts[0].Y);
        for (let i = 1; i < 4; i++) ctx.lineTo(qd.pts[i].X, qd.pts[i].Y);
        ctx.closePath(); ctx.fill();
    }
    if (m === 1 || !shape) {
        // The kinked axis — the helix of radius ε ξ(0).
        ctx.strokeStyle = AXIS_COL; ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i <= NZ * 2; i++) {
            const z = Lz * i / (NZ * 2), s = shift(0, z), p = proj(s[0], s[1], z);
            if (i === 0) ctx.moveTo(p.X, p.Y); else ctx.lineTo(p.X, p.Y);
        }
        ctx.stroke();
    } else {
        // The m crests of the surface where the mode lives (r = rPeak):
        // θ = −(kz)/m + 2πj/m, where it stands out by ε ξ. Back halves faint.
        const NZC = NZ * 2;
        for (let j = 0; j < m; j++) {
            for (let i = 1; i <= NZC; i++) {
                const za = Lz * (i - 1) / NZC, zb = Lz * i / NZC;
                const ta = (-k * za + TAU * j) / m, tb = (-k * zb + TAU * j) / m;
                const a = proj(...at(rPeak, ta, za), za), b = proj(...at(rPeak, tb, zb), zb);
                const front = a.depth + b.depth > 0;
                ctx.strokeStyle = front ? AXIS_COL : 'rgba(242,166,0,0.28)';
                ctx.lineWidth = front ? 2.2 : 1.2;
                ctx.beginPath(); ctx.moveTo(a.X, a.Y); ctx.lineTo(b.X, b.Y); ctx.stroke();
            }
        }
        // The axis stays straight for m ≥ 2 (ξ(0) = 0).
        ctx.strokeStyle = 'rgba(242,166,0,0.6)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(a0.X, a0.Y); ctx.lineTo(a1.X, a1.Y); ctx.stroke();
    }
    strokeLines(true);

    // Wavelength ruler under the tube.
    if (shape) {
        const yR = h - 12, xA = cx - Lz / 2 * scale, xB = xA + lam * scale;
        ctx.strokeStyle = INK_DIM; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(xA, yR - 4); ctx.lineTo(xA, yR + 4); ctx.moveTo(xA, yR); ctx.lineTo(xB, yR);
        ctx.moveTo(xB, yR - 4); ctx.lineTo(xB, yR + 4); ctx.stroke();
        ctx.fillStyle = INK_DIM; ctx.font = '10px system-ui, sans-serif'; ctx.textBaseline = 'middle';
        ctx.fillText(`one ${m === 1 ? 'kink' : `m = ${m}`} wavelength = ${lam.toFixed(1)} R`, xB + 6, yR);
    } else {
        ctx.fillStyle = INK_DIM; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('no unstable mode here — this rope cannot host one', cx, h - 12);
        ctx.textAlign = 'left';
    }
    return { Lz, scale, rPeak };
}

// ── 2. The cross-section and the eigenfunction ────────────────────────────

/**
 * Left: nested flux surfaces r₀ = 0.1 … 1 at z = 0, each shifted by ε ξ(r₀)
 * (dashed: unperturbed boundary). Right: ξ(r)/ξ(0), the mode itself.
 */
export function drawCrossSection(canvas, { shape, eps = 0 } = {}) {
    const { ctx, w, h } = setup(canvas);
    const m = shape?.m ?? 1;
    const half = Math.min(h, w * 0.45);
    const cx = half / 2 + 6, cy = h / 2, R = half / 2 - 12;
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(139,148,173,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    for (let i = 10; i >= 1; i--) {
        const r0 = i / 10, s = shape ? eps * xiAt(shape, r0) : 0;
        ctx.strokeStyle = `rgba(170,235,255,${0.25 + 0.5 * (1 - r0)})`;
        ctx.lineWidth = i === 10 ? 1.6 : 1;
        ctx.beginPath();
        if (m === 1) ctx.arc(cx + s * R, cy, r0 * R, 0, TAU);
        else {
            // r = r₀ + ε ξ(r₀) cos(mθ): an ellipse (m = 2), a trefoil (m = 3).
            for (let j = 0; j <= 96; j++) {
                const th = TAU * j / 96, rr = (r0 + s * Math.cos(m * th)) * R;
                const X = cx + rr * Math.cos(th), Y = cy - rr * Math.sin(th);
                if (j) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
            }
        }
        ctx.stroke();
    }
    if (shape && m !== 1) {
        let im = 0;
        shape.xi.forEach((v, i) => { if (Math.abs(v) > Math.abs(shape.xi[im])) im = i; });
        const r0 = shape.r[im], s = eps * shape.xi[im];
        ctx.strokeStyle = AXIS_COL; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let j = 0; j <= 96; j++) {
            const th = TAU * j / 96, rr = (r0 + s * Math.cos(m * th)) * R;
            const X = cx + rr * Math.cos(th), Y = cy - rr * Math.sin(th);
            if (j) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
        }
        ctx.stroke();
    }
    const s0 = shape && m === 1 ? eps * xiAt(shape, 0) : 0;
    ctx.fillStyle = AXIS_COL; ctx.beginPath(); ctx.arc(cx + s0 * R, cy, 3.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = INK_DIM; ctx.beginPath(); ctx.arc(cx, cy, 2, 0, TAU); ctx.stroke();
    ctx.fillStyle = INK_DIM; ctx.font = '10px system-ui, sans-serif';
    ctx.fillText('cross-section', 6, 12);

    // ξ(r) profile.
    const x0 = half + 34, x1 = w - 10, y0 = 14, y1 = h - 26;
    ctx.strokeStyle = GRID_INK; ctx.lineWidth = 1;
    for (const v of [0, 0.5, 1]) {
        const y = y1 - v * (y1 - y0);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
        ctx.fillStyle = INK_DIM; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(v.toFixed(1), x0 - 4, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of [0, 0.5, 1]) ctx.fillText(v.toFixed(1), x0 + v * (x1 - x0), y1 + 4);
    ctx.fillText('r / R', (x0 + x1) / 2, y1 + 14);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(m === 1 ? 'ξ(r) / ξ(0) — the mode' : `ξ(r) / max ξ — the m = ${m} mode`, x0, 10);
    if (shape) {
        ctx.strokeStyle = AXIS_COL; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < shape.r.length; i++) {
            const X = x0 + shape.r[i] * (x1 - x0), Y = y1 - Math.max(-0.1, shape.xi[i]) * (y1 - y0);
            if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
        }
        ctx.stroke();
        const xe = shape.xi[shape.xi.length - 1];
        ctx.fillStyle = INK; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'right';
        ctx.fillText(`edge ${(100 * Math.abs(xe)).toFixed(xe !== 0 && Math.abs(xe) < 0.01 ? 1 : 0)} %`, x1, y1 - Math.max(0, xe) * (y1 - y0) - 6);
        ctx.textAlign = 'left';
    }
}

// ── 3. The growth track ──────────────────────────────────────────────────

/**
 * Two small multiples on one time axis (hours since the rope's launch):
 * top the kink's e-folds N(t) with the nonlinear line, bottom the twist
 * q(t) = 2τσ/d. One y scale each — never a dual axis.
 * opts: { track, nowH, nonlinear, hoverH }
 */
export function drawGrowthTrack(canvas, {
    track, nowH = null, nonlinear = Math.log(100), hoverH = null, mode = 1, series = null,
} = {}) {
    const { ctx, w, h } = setup(canvas);
    // `series` (several ropes on ONE train-time axis): [{ track, color,
    // offsetH (launch, h after the epoch), active, label }]. Without it the
    // single `track` is drawn against hours since its own launch.
    const S = series?.length ? series : (track?.length ? [{ track, color: AXIS_COL, offsetH: 0, active: true }] : []);
    if (!S.length) return null;
    const nKey = mode === 1 ? 'N' : `N${mode}`;
    const tEnd = Math.max(...S.map((r) => r.offsetH + r.track[r.track.length - 1].t / 3600));
    const all = (key) => S.flatMap((r) => r.track.map((st) => st[key] ?? 0));
    const x0 = 34, x1 = w - 8;
    const mName = mode === 1 ? 'kink' : mode === 2 ? 'm = 2 (elliptical)' : 'm = 3 (triangular)';
    const panels = [
        { key: nKey, label: `${mName} e-folds N`, top: 14, bot: h * 0.5 - 6,
          max: Math.max(nonlinear * 1.15, ...all(nKey)), fmt: (v) => v.toFixed(1) },
        { key: 'q', label: 'twist q = 2τσ/d', top: h * 0.5 + 12, bot: h - 22,
          max: Math.max(1, ...all('q')) * 1.1, fmt: (v) => v.toFixed(1) },
    ];
    const X = (hh) => x0 + Math.min(1, hh / tEnd) * (x1 - x0);
    ctx.font = '10px system-ui, sans-serif';
    for (const P of panels) {
        const Y = (v) => P.bot - v / P.max * (P.bot - P.top);
        ctx.strokeStyle = GRID_INK; ctx.lineWidth = 1;
        for (const v of [0, P.max / 2, P.max]) {
            ctx.beginPath(); ctx.moveTo(x0, Y(v)); ctx.lineTo(x1, Y(v)); ctx.stroke();
            ctx.fillStyle = INK_DIM; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
            ctx.fillText(P.fmt(v), x0 - 4, Y(v));
        }
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = INK_DIM;
        ctx.fillText(P.label, x0, P.top - 3);
        if (P.key === nKey) {
            ctx.setLineDash([5, 4]); ctx.strokeStyle = '#ffb36b'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x0, Y(nonlinear)); ctx.lineTo(x1, Y(nonlinear)); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = '#ffb36b'; ctx.textAlign = 'right';
            ctx.fillText(`nonlinear: 1 % seed → full radius (${nonlinear.toFixed(1)})`, x1, Y(nonlinear) - 4);
            ctx.textAlign = 'left';
        }
        // Inactive ropes first, thinner; the active rope on top.
        for (const r of [...S].sort((a, b) => (a.active ? 1 : 0) - (b.active ? 1 : 0))) {
            ctx.strokeStyle = S.length === 1 ? (P.key === 'q' ? '#9dc8f7' : AXIS_COL) : r.color;
            ctx.lineWidth = r.active ? 2.4 : 1.3;
            ctx.globalAlpha = r.active || S.length === 1 ? 1 : 0.8;
            ctx.beginPath();
            r.track.forEach((st, i) => {
                const xx = X(r.offsetH + st.t / 3600), yy = Y(st[P.key] ?? 0);
                if (i) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy);
            });
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
    }
    ctx.fillStyle = INK_DIM; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = 0; i <= 4; i++) {
        ctx.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
        ctx.fillText(`${(tEnd * i / 4).toFixed(0)} h`, X(tEnd * i / 4), h - 14);
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const mark = (hh, col, dash) => {
        if (hh == null || !(hh >= 0)) return;
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(X(hh), 10); ctx.lineTo(X(hh), h - 20); ctx.stroke(); ctx.setLineDash([]);
    };
    mark(nowH, 'rgba(79,195,247,0.9)', []);
    mark(hoverH, 'rgba(205,213,228,0.6)', [2, 3]);
    return { x0, x1, tEnd };
}

// ── 3b. Which mode, which rope ───────────────────────────────────────────

/**
 * The mode spectrum of every rope: three small multiples (m = 1 kink,
 * m = 2 elliptical, m = 3 triangular) on ONE shared e-fold scale, one bar
 * per rope in its colour. A rope flying in a train draws its TRAIN value as
 * the bar and its value flown ALONE as a hollow tick — the difference is
 * what the other ropes did to it (spec §16 wake + squeeze). The dashed line
 * is the nonlinear line. Returns the layout for hover.
 * opts: { ropes: [{ label, color, train: [N1,N2,N3] | null, alone: [N1,N2,N3] }],
 *         nonlinear, selected (m highlighted) }
 */
export function drawModeSpectrum(canvas, { ropes = [], nonlinear = Math.log(100), selected = 1 } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!ropes.length) return null;
    const vals = ropes.flatMap((r) => [...(r.train || []), ...(r.alone || [])]).filter(Number.isFinite);
    const vMax = Math.max(nonlinear * 1.15, ...vals);
    const top = 30, bot = h - 18, gap = 14;
    const colW = (w - 12 - 2 * gap) / 3;
    const names = ['m = 1 kink', 'm = 2 elliptical', 'm = 3 triangular'];
    ctx.font = '10px system-ui, sans-serif';
    const cols = [];
    for (let c = 0; c < 3; c++) {
        const cx0 = 6 + c * (colW + gap), cx1 = cx0 + colW;
        const X = (v) => cx0 + Math.min(1, Math.max(0, v) / vMax) * (cx1 - cx0);
        cols.push({ x0: cx0, x1: cx1 });
        if (c + 1 === selected) {
            ctx.fillStyle = 'rgba(242,166,0,0.07)'; ctx.fillRect(cx0 - 4, 4, colW + 8, h - 8);
        }
        ctx.fillStyle = c + 1 === selected ? AXIS_COL : INK;
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(names[c], cx0, 6);
        ctx.strokeStyle = GRID_INK; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx0, top - 4); ctx.lineTo(cx0, bot); ctx.stroke();
        ctx.setLineDash([4, 3]); ctx.strokeStyle = '#ffb36b';
        ctx.beginPath(); ctx.moveTo(X(nonlinear), top - 6); ctx.lineTo(X(nonlinear), bot); ctx.stroke(); ctx.setLineDash([]);
        const rowH = Math.min(22, (bot - top) / ropes.length);
        ropes.forEach((r, i) => {
            const y = top + i * rowH, bh = Math.max(5, rowH * 0.55);
            const vT = r.train?.[c], vA = r.alone?.[c];
            const v = Number.isFinite(vT) ? vT : vA;
            ctx.fillStyle = r.color;
            if (Number.isFinite(v)) ctx.fillRect(cx0, y, Math.max(1, X(v) - cx0), bh);
            if (Number.isFinite(vT) && Number.isFinite(vA)) {
                ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(X(vA), y - 2); ctx.lineTo(X(vA), y + bh + 2); ctx.stroke();
            }
            ctx.fillStyle = INK_DIM; ctx.textBaseline = 'middle';
            if (Number.isFinite(v)) ctx.fillText(v.toFixed(2), Math.min(cx1 - 24, X(v) + 4), y + bh / 2);
        });
        ctx.fillStyle = INK_DIM; ctx.textBaseline = 'top';
        ctx.fillText('0', cx0, bot + 3);
        ctx.textAlign = 'right'; ctx.fillText(`${vMax.toFixed(1)} e-folds`, cx1, bot + 3);
    }
    return { cols, top, bot, vMax };
}

// ── 4. The stability map ─────────────────────────────────────────────────

/**
 * The kink growth √λ̃ (per Alfvén time R/v_A) over twist q and length 1/τ,
 * from the baked table (handed in as `growthAt(q, tau)`), on a dark-surface
 * sequential blue ramp (near zero recedes into the surface). Each rope is
 * drawn as its transit path q₀ → q₁ at its own τ, plus its ensemble
 * members' (q at 1 AU, τ) as dots — ≤ 3 ropes in colour, the rest neutral.
 * opts: { growthAt, ropes: [{ label, q0, q1, tau, members: [[q, tau], …] }] }
 */
const QMIN = 0.3, QMAX = 4.6, GMIN = -3.2, GMAX = -0.55;
const BLUES = ['#0f1626', '#0e3d7e', '#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'];
function rampAt(f) {
    const x = Math.max(0, Math.min(1, f)) * (BLUES.length - 1);
    const i = Math.min(BLUES.length - 2, Math.floor(x)), w = x - i;
    const a = BLUES[i], b = BLUES[i + 1];
    const c = (s, o) => parseInt(s.slice(o, o + 2), 16);
    return [1, 3, 5].map((o) => Math.round(c(a, o) * (1 - w) + c(b, o) * w));
}
export function mapLayout(w, h) {
    return { x0: 34, x1: w - 64, y0: 8, y1: h - 30 };
}
export function drawStabilityMap(canvas, { growthAt, ropes = [] } = {}) {
    const { ctx, w, h } = setup(canvas);
    const L = mapLayout(w, h);
    const X = (q) => L.x0 + (q - QMIN) / (QMAX - QMIN) * (L.x1 - L.x0);
    const Y = (it) => L.y0 + it * (L.y1 - L.y0);            // 1/τ: 0 (top, long) → 1
    const nx = Math.max(2, Math.round((L.x1 - L.x0) / 3)), ny = Math.max(2, Math.round((L.y1 - L.y0) / 3));
    const img = ctx.createImageData(nx, ny);
    for (let j = 0; j < ny; j++) {
        const it = (j + 0.5) / ny, tau = it > 0 ? 1 / it : 1e9;
        for (let i = 0; i < nx; i++) {
            const q = QMIN + (i + 0.5) / nx * (QMAX - QMIN);
            const g = growthAt(q, tau);
            const f = g > 0 ? (Math.log10(g) - GMIN) / (GMAX - GMIN) : 0;
            const [r, gg, b] = rampAt(f);
            const o = 4 * (j * nx + i);
            img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
        }
    }
    const off = document.createElement('canvas'); off.width = nx; off.height = ny;
    off.getContext('2d').putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, L.x0, L.y0, L.x1 - L.x0, L.y1 - L.y0);
    // q > 4 is HELD by the rope layer — hatched, not extrapolated.
    ctx.save(); ctx.beginPath(); ctx.rect(X(4), L.y0, L.x1 - X(4), L.y1 - L.y0); ctx.clip();
    ctx.strokeStyle = 'rgba(15,22,38,0.55)'; ctx.lineWidth = 1;
    for (let d = -h; d < w; d += 6) { ctx.beginPath(); ctx.moveTo(X(4) + d, L.y1); ctx.lineTo(X(4) + d + (L.y1 - L.y0), L.y0); ctx.stroke(); }
    ctx.restore();
    // Axes.
    ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = INK_DIM;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const q of [0.5, 1, 2, 3, 4]) ctx.fillText(q.toString(), X(q), L.y1 + 3);
    ctx.fillText('twist q = T·R (radians across the radius)', (L.x0 + L.x1) / 2, L.y1 + 15);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const [lab, it] of [['∞', 0], ['4', 0.25], ['2', 0.5], ['1.3', 0.75], ['1', 1]]) ctx.fillText(lab, L.x0 - 4, Y(it));
    ctx.save(); ctx.translate(9, (L.y0 + L.y1) / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center';
    ctx.fillText('turns τ', 0, 0); ctx.restore();
    // Colour key.
    const kx = L.x1 + 12, kw = 10;
    for (let j = 0; j < L.y1 - L.y0; j++) {
        const [r, g, b] = rampAt(1 - j / (L.y1 - L.y0));
        ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.fillRect(kx, L.y0 + j, kw, 1);
    }
    ctx.fillStyle = INK_DIM; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const e of [-3, -2, -1]) {
        const f = (e - GMIN) / (GMAX - GMIN);
        ctx.fillText(`1e${e}`, kx + kw + 3, L.y1 - f * (L.y1 - L.y0));
    }
    ctx.textBaseline = 'top'; ctx.fillText('growth', kx - 2, L.y1 + 3); ctx.fillText('/ t_A', kx - 2, L.y1 + 14);
    // Ropes: members (dots, 2 px surface ring) then the path arrow, labelled.
    ropes.forEach((rp, i) => {
        const col = i < ROPE_COLORS.length ? ROPE_COLORS[i] : ROPE_OTHER;
        const itOf = (tau) => Math.min(1, 1 / Math.max(1, tau));
        for (const [q, tau] of rp.members || []) {
            if (!(q > 0)) continue;
            const px = X(Math.min(QMAX, Math.max(QMIN, q))), py = Y(itOf(tau));
            ctx.fillStyle = col; ctx.globalAlpha = 0.55;
            ctx.beginPath(); ctx.arc(px, py, 2.2, 0, TAU); ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (rp.q0 > 0 && rp.q1 > 0) {
            const py = Y(itOf(rp.tau)), xa = X(Math.max(QMIN, rp.q0)), xb = X(Math.min(QMAX, rp.q1));
            // The path in INK over a 2 px surface ring, so it reads on top
            // of its own members' dots (which carry the rope's colour).
            ctx.strokeStyle = '#0f1626'; ctx.lineWidth = 6;
            ctx.beginPath(); ctx.moveTo(xa, py); ctx.lineTo(xb, py); ctx.stroke();
            ctx.strokeStyle = INK; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(xa, py); ctx.lineTo(xb, py); ctx.stroke();
            ctx.fillStyle = INK; ctx.strokeStyle = '#0f1626'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(xb + 7, py); ctx.lineTo(xb - 2, py - 5.5); ctx.lineTo(xb - 2, py + 5.5); ctx.closePath(); ctx.stroke(); ctx.fill();
            ctx.fillStyle = col; ctx.beginPath(); ctx.arc(xa, py, 3.5, 0, TAU); ctx.stroke(); ctx.fill();
            // Alternate above / below so ropes at similar τ do not collide.
            ctx.fillStyle = INK; ctx.textAlign = 'left';
            ctx.textBaseline = i % 2 ? 'top' : 'bottom';
            ctx.fillText(rp.label, Math.min(xa, L.x1 - 60), i % 2 ? py + 8 : py - 7);
        }
    });
    return L;
}

/** The map's inverse, for hover: pixel → (q, τ) or null outside the plot. */
export function mapPick(canvas, px, py) {
    const L = mapLayout(canvas.clientWidth, canvas.clientHeight);
    if (px < L.x0 || px > L.x1 || py < L.y0 || py > L.y1) return null;
    const q = QMIN + (px - L.x0) / (L.x1 - L.x0) * (QMAX - QMIN);
    const it = (py - L.y0) / (L.y1 - L.y0);
    return { q, tau: it > 0 ? 1 / it : Infinity, held: q > 4 };
}

// ── 5. The modes in detail ───────────────────────────────────────────────
//
// Three views of WHY a mode grows as it does, each a renderer over numbers
// js/flux-rope-stability.js computed (dispersionCurve, modeProfiles, the
// assessTrain tracks). The selected mode is drawn in the axis amber; the
// other two in neutral ink, told apart by dash and by a direct label — no
// extra hues, so the rope colours keep their meaning.
const MODE_DASH = { 1: [], 2: [6, 3], 3: [2, 3] };
const modeInk = (m, sel) => (m === sel ? AXIS_COL : 'rgba(205,213,228,0.62)');

/**
 * Growth against wavelength for m = 1, 2, 3 at the rope's own twist:
 * √λ̃ (per Alfvén time) over |k̃| = 2πR/λ. The band left of q/τ (waves
 * longer than the rope) is shaded — those do not fit and never grow; each
 * curve's fastest wave that FITS is the dot (what the e-folds integrate).
 * opts: { curves: [curve|null ×3], selected, pending }
 */
export function drawDispersion(canvas, { curves = [], selected = 1, pending = false } = {}) {
    const { ctx, w, h } = setup(canvas);
    const C = curves.filter((c) => c?.points?.length);
    const x0 = 44, x1 = w - 10, y0 = 16, y1 = h - 28;
    ctx.font = '10px system-ui, sans-serif';
    if (!C.length) {
        ctx.fillStyle = INK_DIM;
        ctx.fillText(pending ? 'solving the eigenvalue problem for m = 1, 2, 3…' : 'no unstable mode at this twist', x0, h / 2);
        return null;
    }
    const kMax = Math.max(...C.map((c) => Math.max(...c.points.filter((p) => p.growth > 0).map((p) => -p.k), 0) * 1.08), 0.5);
    const gMax = Math.max(...C.map((c) => Math.max(...c.points.map((p) => p.growth))), 1e-6) * 1.12;
    const X = (k) => x0 + Math.min(1, k / kMax) * (x1 - x0);
    const Y = (g) => y1 - g / gMax * (y1 - y0);
    const kCut = C[0].kCut;
    ctx.fillStyle = 'rgba(139,148,173,0.10)';
    ctx.fillRect(x0, y0, X(kCut) - x0, y1 - y0);
    ctx.strokeStyle = GRID_INK; ctx.lineWidth = 1;
    for (const v of [0, 0.5, 1]) {
        ctx.beginPath(); ctx.moveTo(x0, Y(v * gMax / 1.12)); ctx.lineTo(x1, Y(v * gMax / 1.12)); ctx.stroke();
        ctx.fillStyle = INK_DIM; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText((v * gMax / 1.12).toFixed(3), x0 - 4, Y(v * gMax / 1.12));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const kStep = kMax > 8 ? 4 : kMax > 4 ? 2 : kMax > 1.6 ? 1 : 0.5;
    for (let k = 0; k <= kMax; k += kStep) ctx.fillText(String(+k.toFixed(1)), X(k), y1 + 3);
    ctx.fillText('|k|·R = 2πR / wavelength', (x0 + x1) / 2, y1 + 14);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK_DIM;
    ctx.fillText('growth rate, per Alfvén time R/v_A', x0, 10);
    if (X(kCut) - x0 > 46) {
        ctx.save(); ctx.fillStyle = INK_DIM; ctx.textAlign = 'center';
        ctx.fillText('longer than', (x0 + X(kCut)) / 2, y0 + 12);
        ctx.fillText('the rope', (x0 + X(kCut)) / 2, y0 + 24);
        ctx.restore();
    }
    ctx.setLineDash([2, 3]); ctx.strokeStyle = 'rgba(205,213,228,0.4)';
    ctx.beginPath(); ctx.moveTo(X(kCut), y0); ctx.lineTo(X(kCut), y1); ctx.stroke(); ctx.setLineDash([]);
    const order = [...C].sort((a, b) => (a.m === selected) - (b.m === selected));
    for (const c of order) {
        const sel = c.m === selected;
        ctx.strokeStyle = modeInk(c.m, selected); ctx.lineWidth = sel ? 2.2 : 1.3;
        ctx.setLineDash(MODE_DASH[c.m]);
        ctx.beginPath();
        let pen = false;
        for (const p of [...c.points].sort((a, b) => b.k - a.k)) {
            const xx = X(-p.k), yy = Y(p.growth);
            if (-p.k > kMax) break;
            pen ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); pen = true;
        }
        ctx.stroke(); ctx.setLineDash([]);
        if (c.best.growth > 0) {
            ctx.fillStyle = modeInk(c.m, selected);
            ctx.beginPath(); ctx.arc(X(-c.best.k), Y(c.best.growth), sel ? 4 : 3, 0, TAU); ctx.fill();
            ctx.font = sel ? '600 10px system-ui, sans-serif' : '10px system-ui, sans-serif';
            const lx = Math.min(X(-c.best.k) + 6, x1 - 40);
            ctx.fillText(`m = ${c.m}`, lx, Math.max(y0 + 8, Y(c.best.growth) - 5));
            ctx.font = '10px system-ui, sans-serif';
        }
    }
    return { x0, x1, kMax };
}

/**
 * Where each mode lives across the rope: ξ(r)/max|ξ| for m = 1, 2, 3 at
 * the rope's own twist, each peak marked with its radius, and the edge
 * share printed — a mode that reaches the boundary would move the rope's
 * surface; these do not.
 * opts: { profiles: modeProfiles(…), selected }
 */
export function drawModeProfiles(canvas, { profiles = [], selected = 1 } = {}) {
    const { ctx, w, h } = setup(canvas);
    const P = profiles.filter((p) => p?.shape);
    const x0 = 34, x1 = w * 0.62, y0 = 16, y1 = h - 26;
    const X = (r) => x0 + r * (x1 - x0), Y = (v) => y1 - v * (y1 - y0);
    ctx.font = '10px system-ui, sans-serif';
    ctx.strokeStyle = GRID_INK; ctx.lineWidth = 1;
    for (const v of [0, 0.5, 1]) {
        ctx.beginPath(); ctx.moveTo(x0, Y(v)); ctx.lineTo(x1, Y(v)); ctx.stroke();
        ctx.fillStyle = INK_DIM; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(v.toFixed(1), x0 - 4, Y(v));
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of [0, 0.5, 1]) ctx.fillText(v.toFixed(1), X(v), y1 + 3);
    ctx.fillText('r / R  (axis → edge)', (x0 + x1) / 2, y1 + 13);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = INK_DIM;
    ctx.fillText('ξ(r) / max |ξ| — how far each flux surface moves', x0, 10);
    if (!P.length) { ctx.fillText('no unstable mode at this twist', x0, h / 2); return; }
    for (const p of [...P].sort((a, b) => (a.m === selected) - (b.m === selected))) {
        const sel = p.m === selected, sh = p.shape;
        const peak = Math.max(...sh.xi.map(Math.abs)) || 1;
        ctx.strokeStyle = modeInk(p.m, selected); ctx.lineWidth = sel ? 2.2 : 1.3; ctx.setLineDash(MODE_DASH[p.m]);
        ctx.beginPath();
        sh.r.forEach((r, i) => { const yy = Y(Math.max(-0.1, sh.xi[i] / peak)); i ? ctx.lineTo(X(r), yy) : ctx.moveTo(X(r), yy); });
        ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = modeInk(p.m, selected);
        ctx.beginPath(); ctx.arc(X(p.rPeak), Y(1), sel ? 4 : 3, 0, TAU); ctx.fill();
    }
    // Table to the right: peak radius, edge share, wavelength.
    let ly = y0 + 6;
    const tx = x1 + 16;
    ctx.fillStyle = INK_DIM; ctx.fillText('peak at · edge moves · wavelength', tx, ly); ly += 17;
    for (const p of P) {
        const sel = p.m === selected;
        ctx.fillStyle = modeInk(p.m, selected);
        ctx.font = sel ? '600 11px system-ui, sans-serif' : '11px system-ui, sans-serif';
        ctx.fillText(`m = ${p.m}`, tx, ly);
        ctx.fillStyle = sel ? INK : INK_DIM;
        const edge = p.edge < 0.001 ? '< 0.1 %' : `${(100 * p.edge).toFixed(1)} %`;
        ctx.fillText(`${p.rPeak < 0.005 ? 'axis' : `${p.rPeak.toFixed(2)} R`} · ${edge} · ${p.shape.wavelengthR.toFixed(1)} R`, tx + 40, ly);
        ly += 17;
    }
    ctx.font = '10px system-ui, sans-serif';
}

/**
 * Every rope's e-folds of each mode over the train's clock: three small
 * multiples (m = 1, 2, 3) on ONE e-fold scale, solid = flown in the train,
 * dashed = the same rope flown alone. The gap between the two is what the
 * other ropes did to it.
 * opts: { series: [{ color, offsetH, train, alone, active, label }], nonlinear, nowH, selected }
 */
export function drawModeTracks(canvas, { series = [], nonlinear = Math.log(100), nowH = null, selected = 1 } = {}) {
    const { ctx, w, h } = setup(canvas);
    const S = series.filter((s) => s.train?.length);
    ctx.font = '10px system-ui, sans-serif';
    if (!S.length) return null;
    const keys = { 1: 'N', 2: 'N2', 3: 'N3' };
    const end = (s) => s.offsetH + Math.max(s.train[s.train.length - 1].t, s.alone?.length ? s.alone[s.alone.length - 1].t : 0) / 3600;
    const tEnd = Math.max(...S.map(end));
    let nMax = 0;
    for (const s of S) for (const tr of [s.train, s.alone || []]) for (const st of tr) for (const m of [1, 2, 3]) nMax = Math.max(nMax, st[keys[m]] ?? 0);
    nMax = Math.max(nMax * 1.1, 0.5);
    const gap = 10, pw = (w - 34 - 2 * gap) / 3, top = 16, bot = h - 22;
    const Y = (v) => bot - v / nMax * (bot - top);
    const out = [];
    for (const m of [1, 2, 3]) {
        const px0 = 34 + (m - 1) * (pw + gap), px1 = px0 + pw;
        const X = (hh) => px0 + Math.min(1, hh / tEnd) * (px1 - px0);
        out.push({ m, px0, px1 });
        ctx.strokeStyle = GRID_INK; ctx.lineWidth = 1;
        for (const v of [0, nMax / 2 / 1.1, nMax / 1.1]) {
            ctx.beginPath(); ctx.moveTo(px0, Y(v)); ctx.lineTo(px1, Y(v)); ctx.stroke();
            if (m === 1) { ctx.fillStyle = INK_DIM; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(v.toFixed(2), px0 - 4, Y(v)); }
        }
        if (nonlinear <= nMax) {
            ctx.setLineDash([5, 4]); ctx.strokeStyle = '#ffb36b';
            ctx.beginPath(); ctx.moveTo(px0, Y(nonlinear)); ctx.lineTo(px1, Y(nonlinear)); ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = m === selected ? AXIS_COL : INK_DIM;
        ctx.font = m === selected ? '600 10px system-ui, sans-serif' : '10px system-ui, sans-serif';
        ctx.fillText(`m = ${m} ${m === 1 ? 'kink' : m === 2 ? 'elliptical' : 'triangular'}`, px0, 10);
        ctx.font = '10px system-ui, sans-serif';
        for (const s of [...S].sort((a, b) => (a.active ? 1 : 0) - (b.active ? 1 : 0))) {
            for (const [tr, dash] of [[s.alone, [4, 3]], [s.train, []]]) {
                if (!tr?.length) continue;
                ctx.strokeStyle = s.color; ctx.lineWidth = s.active ? 2 : 1.2; ctx.globalAlpha = s.active ? 1 : 0.8;
                ctx.setLineDash(dash);
                ctx.beginPath();
                tr.forEach((st, i) => { const xx = X(s.offsetH + st.t / 3600), yy = Y(st[keys[m]] ?? 0); i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); });
                ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
            }
        }
        if (nowH != null && nowH >= 0 && nowH <= tEnd) {
            ctx.strokeStyle = 'rgba(79,195,247,0.8)';
            ctx.beginPath(); ctx.moveTo(X(nowH), top); ctx.lineTo(X(nowH), bot); ctx.stroke();
        }
        ctx.fillStyle = INK_DIM; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText('0 h', px0, bot + 4);
        ctx.textAlign = 'right'; ctx.fillText(`${tEnd.toFixed(0)} h`, px1, bot + 4);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    return { panels: out, tEnd, nMax };
}

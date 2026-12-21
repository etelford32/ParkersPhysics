/**
 * orbit-bands-page.js — renders orbit-bands.html.  Computes NO physics: every
 * number is js/orbit-bands.js (over the ONE density engine and the ONE band
 * table); the counts are /api/orbit-bands/occupancy.
 *
 * Drivers: the live NOAA indices through the engine's own `fetchLiveIndices`;
 * when they do not answer the page falls back to the engine's nominal point
 * and SAYS it is assumed, never a silent default.
 */
import * as B from './orbit-bands.js';
import { fetchLiveIndices } from './upper-atmosphere-engine.js';
import { hexCss } from './upper-atmosphere-ops-bands.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Chart colours: the validated dark categorical slots 1–3 (lifetime curves)
// and 4 + 7 (the two populations), checked on this page's panel #0a0e1e.
const CURVE_COLORS = { min: '#338ced', now: '#e76624', max: '#00a888' };
const POP_COLORS = { active: '#d28e05', debris: '#9887ef' };
const X_FROM = 120, X_TO = 2000;            // shared altitude axis (km)
const SECONDS_PER_YEAR = 365.25 * 86400;

const S = {
    live: null,           // { f107Sfu, ap, kp, source } | null
    liveState: 'loading', // 'loading' | 'live' | 'down'
    driverId: 'now',
    b: B.REF_BALLISTIC_KG_M2,
    occ: null, occState: 'loading',
    selBand: null,
};

function nowDriver() {
    if (S.live) return { id: 'now', name: 'Now (NOAA)', f107: S.live.f107Sfu, ap: S.live.ap, live: true };
    return { ...B.NOMINAL, id: 'now', name: 'Nominal (live indices unavailable)', assumed: true };
}
function drivers() {
    return [nowDriver(), ...B.namedDrivers().filter((d) => !d.storm)];
}
function currentDriver() {
    return drivers().find((d) => d.id === S.driverId) ?? nowDriver();
}

// ── number formatting ───────────────────────────────────────────────────────
function sci(x, digits = 2) {
    if (!Number.isFinite(x) || x <= 0) return '—';
    const e = Math.floor(Math.log10(x));
    const m = x / 10 ** e;
    return `${m.toFixed(digits - 1)}×10<sup>${e}</sup>`;
}
function rate(kmPerDay) {
    if (!Number.isFinite(kmPerDay)) return '—';
    if (kmPerDay >= 1) return `${kmPerDay.toFixed(kmPerDay < 10 ? 1 : 0)} km/day`;
    const m = kmPerDay * 1000;
    if (m >= 1) return `${m.toFixed(m < 10 ? 1 : 0)} m/day`;
    const mm = m * 1000;
    return mm >= 1 ? `${mm.toFixed(0)} mm/day` : '< 1 mm/day';
}
function lifetimeText(row) {
    if (row.underOneOrbit) return 'under one orbit';
    const lo = row.loUnderOneOrbit ? '< 1 orbit' : row.lo.lifetime.text, hi = row.hi.lifetime.text;
    return lo === hi ? lo : `${lo} → ${hi}`;
}
const fmtCount = (n) => Number.isFinite(n) ? n.toLocaleString('en-US') : '—';

// ── hero + controls ─────────────────────────────────────────────────────────
function renderHero() {
    const d = nowDriver();
    const feed = $('ob-feed');
    if (S.liveState === 'loading') feed.textContent = 'Reading today’s solar and geomagnetic indices from NOAA…';
    else if (S.live) {
        feed.className = '';
        feed.textContent = `Driven by NOAA's latest indices: F10.7 ${d.f107.toFixed(0)} sfu, Ap ${d.ap.toFixed(0)}`
            + (Number.isFinite(S.live.kp) ? ` (Kp ${S.live.kp.toFixed(1)})` : '') + '.';
    } else {
        feed.className = 'ob-bad';
        feed.textContent = `NOAA's indices did not answer, so “Now” is the model's nominal point (F10.7 ${B.NOMINAL.f107}, Ap ${B.NOMINAL.ap}) — assumed, not measured.`;
    }
    const sel = $('ob-driver');
    sel.innerHTML = drivers().map((x) => `<option value="${x.id}"${x.id === S.driverId ? ' selected' : ''}>${esc(x.name)} — F10.7 ${x.f107.toFixed(0)}, Ap ${x.ap.toFixed(0)}</option>`).join('');
    const bsel = $('ob-ballistic');
    if (!bsel.options.length) {
        bsel.innerHTML = B.BALLISTIC_PRESETS.map((p) => `<option value="${p.b}"${p.b === S.b ? ' selected' : ''}>${esc(p.label)} — ${p.b} kg/m²</option>`).join('');
    }
}

// ── the ladder ──────────────────────────────────────────────────────────────
function occRow(popId, bandId) {
    const p = S.occ?.populations?.find((x) => x.id === popId);
    if (!p || !p.answered) return null;
    return p.bands.find((b) => b.id === bandId) ?? null;
}

function renderLadder() {
    const d = currentDriver();
    const rows = B.ladder(d, S.b);
    $('ob-ladder-sub').innerHTML = `${esc(d.name)}${d.assumed ? ' <span class="ob-warn">(assumed)</span>' : ''} · ballistic coefficient ${S.b} kg/m² · `
        + 'density, drag and decay at each band\'s reference altitude; lifetime from the band\'s bottom to its top edge.';
    const occOk = S.occ && S.occ.freshness !== 'expired';
    $('ob-ladder-body').innerHTML = rows.slice().reverse().map((r) => {
        const a = occRow('active', r.band.id), db = occRow('debris', r.band.id);
        const sel = S.selBand === r.band.id ? ' ob-sel' : '';
        return `<tr class="ob-row${sel}" data-band="${r.band.id}" tabindex="0">
            <td><span class="ob-sw" style="background:${hexCss(r.band.colorHex)}"></span><span class="ob-name">${esc(r.band.name)}</span>
                <span class="ob-fam">${r.band.minKm}–${r.band.maxKm} km · ${esc(r.band.examples.join(' · '))}</span></td>
            <td class="num">${sci(r.mid.rhoKgM3)}</td>
            <td class="num">${r.mid.scaleHeightKm.toFixed(0)} km</td>
            <td class="num">${sci(r.mid.decelMS2)}</td>
            <td class="num">${r.underOneOrbit ? '—' : rate(r.decayKmPerDay)}</td>
            <td class="num ob-life">${esc(lifetimeText(r))}</td>
            <td class="num">${occOk ? (a ? `${fmtCount(a.resident)} <span class="ob-dim">/ ${fmtCount(a.crossing)}</span>` : '—') : '…'}</td>
            <td class="num">${occOk ? (db ? `${fmtCount(db.resident)} <span class="ob-dim">/ ${fmtCount(db.crossing)}</span>` : '—') : '…'}</td>
        </tr>`;
    }).join('');
    renderDetail();
}

function renderDetail() {
    const box = $('ob-detail');
    const band = B.OPS_BANDS.find((b) => b.id === S.selBand) ?? B.OPS_BANDS.find((b) => b.id === 'station');
    const d = currentDriver();
    const r = B.bandRow(band, { f107: d.f107, ap: d.ap, ballisticKgM2: S.b });
    const cyc = B.driverResponse(band, B.SOLAR_CYCLE.min, B.SOLAR_CYCLE.max, S.b);
    const g = B.namedDrivers().find((x) => x.id === 'gannon-may-2024');
    const gx = g ? B.driverResponse(band, B.stormBase(g), g, S.b).rhoRatio : null;
    const a = occRow('active', band.id), db = occRow('debris', band.id);
    const occLine = a || db
        ? `${a ? `${fmtCount(a.resident)} active satellites live here, ${fmtCount(a.crossing - a.resident)} more pass through` : ''}${a && db ? '; ' : ''}${db ? `${fmtCount(db.resident)} debris fragments live here, ${fmtCount(db.crossing - db.resident)} more pass through` : ''}`
        : (S.occState === 'loading' ? 'counting…' : 'catalogue unavailable');
    box.innerHTML = `<h3><span class="ob-sw" style="background:${hexCss(band.colorHex)}"></span>${esc(band.name)} · ${band.minKm}–${band.maxKm} km</h3>
        <p>${esc(band.ops)}</p>
        <dl>
            <dt>Orbital speed / period</dt><dd>${r.mid.vKmS.toFixed(2)} km/s · ${r.mid.periodMin.toFixed(1)} min at ${band.refKm} km</dd>
            <dt>Air temperature</dt><dd>${r.mid.T.toFixed(0)} K</dd>
            <dt>Height lost per orbit</dt><dd>${r.underOneOrbit ? '—' : (r.mid.decayPerOrbitM >= 1 ? `${r.mid.decayPerOrbitM.toFixed(1)} m` : `${(r.mid.decayPerOrbitM * 1000).toFixed(r.mid.decayPerOrbitM < 0.01 ? 2 : 0)} mm`)}</dd>
            <dt>Solar minimum → maximum</dt><dd>density ×${cyc.rhoRatio.toFixed(cyc.rhoRatio < 10 ? 1 : 0)} · lifetime ×${cyc.lifetimeRatio.toFixed(2)}</dd>
            ${gx != null ? `<dt>A Gannon-class storm</dt><dd>loses height ×${gx < 10 ? gx.toFixed(1) : gx.toFixed(0)} faster while it lasts (an upper bound — see the storm table)</dd>` : ''}
            <dt>Who is here</dt><dd>${occLine}</dd>
        </dl>
        <p class="ob-dim ob-hint">Pick another band in the table above to see it here.</p>`;
}

// ── storms ──────────────────────────────────────────────────────────────────
function renderStorms() {
    const storms = B.namedDrivers().filter((d) => d.storm);
    $('ob-storm-head').innerHTML = '<th>Band</th>' + storms.map((s) =>
        `<th class="num">${esc(s.name)}<span class="ob-fam">${esc(s.date ?? '')} · F10.7 ${s.f107}, Ap ${s.ap}</span></th>`).join('');
    $('ob-storm-body').innerHTML = B.OPS_BANDS.slice().reverse().map((band) => {
        const cells = storms.map((s) => {
            const r = B.driverResponse(band, B.stormBase(s), s, S.b);
            const x = r.rhoRatio;
            const cls = x >= 3 ? 'ob-x3' : x >= 1.5 ? 'ob-x15' : '';
            return `<td class="num ${cls}">×${x < 10 ? x.toFixed(2) : x.toFixed(0)}</td>`;
        }).join('');
        return `<tr><td><span class="ob-sw" style="background:${hexCss(band.colorHex)}"></span>${esc(band.name)}</td>${cells}</tr>`;
    }).join('');
}

// ── charts (one shared altitude axis) ───────────────────────────────────────
function setupCanvas(cv, cssH) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth || cv.parentElement.clientWidth;
    cv.style.height = `${cssH}px`;
    cv.width = Math.round(w * dpr); cv.height = Math.round(cssH * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h: cssH };
}
const PAD = { l: 58, r: 14, t: 22, b: 30 };
function xOf(w, km) { return PAD.l + (km - X_FROM) / (X_TO - X_FROM) * (w - PAD.l - PAD.r); }
function kmOf(w, x) { return X_FROM + (x - PAD.l) / (w - PAD.l - PAD.r) * (X_TO - X_FROM); }

function drawBands(ctx, w, h, { labels }) {
    for (const b of B.OPS_BANDS) {
        const x0 = xOf(w, Math.max(X_FROM, b.minKm)), x1 = xOf(w, Math.min(X_TO, b.maxKm));
        if (x1 <= PAD.l) continue;
        ctx.fillStyle = hexCss(b.colorHex) + '14';
        ctx.fillRect(x0, PAD.t, x1 - x0, h - PAD.t - PAD.b);
        ctx.fillStyle = hexCss(b.colorHex) + '55';
        ctx.fillRect(x0, PAD.t, 1, h - PAD.t - PAD.b);
        if (labels && x1 - x0 > 34) {
            ctx.fillStyle = '#8a93ad'; ctx.font = '600 9px system-ui'; ctx.textAlign = 'center';
            ctx.fillText(b.short, (x0 + x1) / 2, PAD.t - 7);
        }
    }
}
function drawXAxis(ctx, w, h) {
    ctx.fillStyle = '#8a93ad'; ctx.font = '10px system-ui'; ctx.textAlign = 'center';
    const step = w < 520 ? 400 : 200;     // phones: every other tick, or the labels collide
    for (let km = step; km <= X_TO; km += step) ctx.fillText(String(km), xOf(w, km), h - PAD.b + 14);
    ctx.fillText('altitude (km)', xOf(w, (X_FROM + X_TO) / 2), h - 3);
}

let lifeCurves = null;
function computeCurves() {
    const now = nowDriver();
    const opts = { fromKm: X_FROM + 30, toKm: X_TO, n: 189, ballisticKgM2: S.b };
    lifeCurves = {
        min: { label: 'Solar minimum', pts: B.lifetimeCurve(B.SOLAR_CYCLE.min, opts) },
        now: { label: now.live ? 'Now' : 'Nominal (assumed)', pts: B.lifetimeCurve(now, opts) },
        max: { label: 'Solar maximum', pts: B.lifetimeCurve(B.SOLAR_CYCLE.max, opts) },
    };
}
const Y_MIN_S = 3600, Y_MAX_S = 1e5 * SECONDS_PER_YEAR;
function yLife(h, s) {
    // Not clamped: the curve is CLIPPED to the plot, so a lifetime past the
    // top is drawn as leaving the chart, never as a flat line at the edge.
    const t = (Math.log10(Math.max(1, s)) - Math.log10(Y_MIN_S)) / (Math.log10(Y_MAX_S) - Math.log10(Y_MIN_S));
    return h - PAD.b - t * (h - PAD.t - PAD.b);
}
const LIFE_TICKS = [[3600, '1 h'], [86400, '1 d'], [30 * 86400, '1 mo'], [SECONDS_PER_YEAR, '1 yr'],
    [10 * SECONDS_PER_YEAR, '10 yr'], [100 * SECONDS_PER_YEAR, '100 yr'], [1e3 * SECONDS_PER_YEAR, '1000 yr'], [1e4 * SECONDS_PER_YEAR, '10⁴ yr']];

function drawLife(hoverKm = null) {
    const cv = $('ob-life-canvas');
    const { ctx, w, h } = setupCanvas(cv, 300);
    ctx.clearRect(0, 0, w, h);
    drawBands(ctx, w, h, { labels: true });
    ctx.font = '10px system-ui'; ctx.textAlign = 'right';
    for (const [s, lab] of LIFE_TICKS) {
        const y = yLife(h, s);
        ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke();
        ctx.fillStyle = '#8a93ad'; ctx.fillText(lab, PAD.l - 6, y + 3);
    }
    // The 25-year guideline and the 5-year rule, as reference lines.
    for (const [yrs, lab] of [[5, '5-yr rule'], [25, '25-yr guideline']]) {
        const y = yLife(h, yrs * SECONDS_PER_YEAR);
        ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = '#aab3cb'; ctx.textAlign = 'left'; ctx.fillText(lab, w - PAD.r - 92, y - 4);
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(PAD.l, PAD.t, w - PAD.l - PAD.r, h - PAD.t - PAD.b); ctx.clip();
    for (const key of ['min', 'max', 'now']) {
        const c = lifeCurves[key];
        ctx.strokeStyle = CURVE_COLORS[key]; ctx.lineWidth = 2; ctx.beginPath();
        let started = false;
        for (const p of c.pts) {
            if (!Number.isFinite(p.lifetimeS)) { started = false; continue; }
            const x = xOf(w, p.altKm), y = yLife(h, p.lifetimeS);
            if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
        }
        ctx.stroke();
    }
    ctx.restore();
    ctx.lineWidth = 1;
    drawXAxis(ctx, w, h);
    if (hoverKm != null) crosshair(ctx, w, h, hoverKm);
}

function drawOcc(hoverKm = null) {
    const cv = $('ob-occ-canvas');
    const { ctx, w, h } = setupCanvas(cv, 220);
    ctx.clearRect(0, 0, w, h);
    drawBands(ctx, w, h, { labels: false });
    const note = $('ob-occ-note');
    const pops = (S.occ?.populations ?? []).filter((p) => p.answered);
    if (!pops.length) {
        ctx.fillStyle = S.occState === 'loading' ? '#8a93ad' : '#ff9d8a'; ctx.font = '12px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(S.occState === 'loading' ? 'Loading the catalogue…' : 'Catalogue unavailable — no counts drawn.', w / 2, h / 2);
        drawXAxis(ctx, w, h);
        return;
    }
    const hist = S.occ.histogram;
    const n = Math.round((hist.toKm - hist.fromKm) / hist.binKm);
    const tot = new Array(n).fill(0);
    for (const p of pops) p.hist.counts.forEach((c, i) => { tot[i] += c; });
    const maxC = Math.max(1, ...tot);
    // √ scale: the constellation spike is ~50× everything else; disclosed in the note.
    const yC = (c) => h - PAD.b - Math.sqrt(c / maxC) * (h - PAD.t - PAD.b);
    ctx.font = '10px system-ui'; ctx.textAlign = 'right';
    for (const t of niceSqrtTicks(maxC)) {
        const y = yC(t);
        ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke();
        ctx.fillStyle = '#8a93ad'; ctx.fillText(fmtCount(t), PAD.l - 6, y + 3);
    }
    const base = new Array(n).fill(0);
    for (const p of pops) {
        ctx.fillStyle = POP_COLORS[p.id];
        p.hist.counts.forEach((c, i) => {
            if (!c) return;
            const lo = hist.fromKm + i * hist.binKm;
            if (lo + hist.binKm <= X_FROM || lo >= X_TO) return;
            const x0 = xOf(w, lo), x1 = xOf(w, lo + hist.binKm);
            const y0 = yC(base[i]), y1 = yC(base[i] + c);
            ctx.fillRect(x0, y1, Math.max(1, x1 - x0 - 1), y0 - y1);
            base[i] += c;
        });
    }
    drawXAxis(ctx, w, h);
    if (hoverKm != null) crosshair(ctx, w, h, hoverKm);
    const ecc = pops.map((p) => `${fmtCount(p.eccentric)} ${p.id === 'debris' ? 'debris fragments' : 'active satellites'}`).join(' and ');
    note.textContent = `Near-circular orbits by mean altitude, in ${hist.binKm} km bins; height is the square root of the count, so the constellation shells do not flatten everything else. `
        + `Not binned: ${ecc} on orbits whose perigee and apogee differ by ${hist.nearCircularSpreadKm} km or more — they are in the table's “passing through” counts.`;
}
function niceSqrtTicks(maxC) {
    const out = [];
    for (const t of [100, 1000, 3000, 10000]) if (t <= maxC) out.push(t);
    return out;
}
function crosshair(ctx, w, h, km) {
    const x = xOf(w, km);
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, h - PAD.b); ctx.stroke();
}

function drawCharts(hoverKm = null) { drawLife(hoverKm); drawOcc(hoverKm); }

function tipAt(km) {
    const band = B.OPS_BANDS.find((b) => km >= b.minKm && km < b.maxKm);
    const lines = [`${km.toFixed(0)} km${band ? ` · ${band.name}` : ''}`];
    for (const key of ['min', 'now', 'max']) {
        const pts = lifeCurves[key].pts;
        let best = pts[0];
        for (const p of pts) if (Math.abs(p.altKm - km) < Math.abs(best.altKm - km)) best = p;
        lines.push(`${lifeCurves[key].label}: ${B.lifetimeLabel(best.lifetimeS).text}`);
    }
    const hist = S.occ?.histogram;
    if (hist) {
        const i = Math.floor((km - hist.fromKm) / hist.binKm);
        for (const p of (S.occ.populations ?? []).filter((x) => x.answered)) {
            lines.push(`${p.id === 'active' ? 'Active' : 'Debris'} near-circular, ${hist.fromKm + i * hist.binKm}–${hist.fromKm + (i + 1) * hist.binKm} km: ${fmtCount(p.hist.counts[i] ?? 0)}`);
        }
    }
    return lines.join('\n');
}

function wireHover() {
    const tip = $('ob-tip');
    for (const id of ['ob-life-canvas', 'ob-occ-canvas']) {
        const cv = $(id);
        cv.addEventListener('pointermove', (e) => {
            const r = cv.getBoundingClientRect();
            const km = kmOf(r.width, e.clientX - r.left);
            if (km < X_FROM || km > X_TO) { tip.hidden = true; drawCharts(); return; }
            drawCharts(km);
            tip.textContent = tipAt(km); tip.hidden = false;
            const tx = Math.min(window.innerWidth - 300, e.clientX + 14);
            tip.style.left = `${tx}px`; tip.style.top = `${e.clientY + 14}px`;
        });
        cv.addEventListener('pointerleave', () => { tip.hidden = true; drawCharts(); });
    }
}

function renderLegend() {
    $('ob-life-legend').innerHTML = ['min', 'now', 'max'].map((k) =>
        `<span><i style="background:${CURVE_COLORS[k]}"></i>${esc(lifeCurves[k].label)}</span>`).join('')
        + '<span class="ob-dim">dashed: the 5-year and 25-year deorbit rules</span>';
    const pops = S.occ?.populations ?? [];
    $('ob-occ-legend').innerHTML = pops.map((p) =>
        `<span><i style="background:${POP_COLORS[p.id]}"></i>${esc(p.label)}${p.answered ? ` · ${fmtCount(p.total)}` : ' · unavailable'}${p.answered && !p.complete ? ' (partial)' : ''}</span>`).join('');
    const occFeed = $('ob-occ-feed');
    if (S.occState === 'loading') occFeed.textContent = 'Counting the catalogue…';
    else if (!S.occ || S.occ.freshness === 'expired') { occFeed.className = 'ob-sub ob-bad'; occFeed.textContent = 'The catalogue did not answer — no counts are shown.'; }
    else {
        occFeed.className = 'ob-sub';
        occFeed.textContent = `${S.occ.source}, counted ${new Date(S.occ.updated).toUTCString().slice(5, 22)} UTC`
            + (S.occ.freshness === 'stale' ? ` — partial: ${S.occ.reasons.join(', ')}` : '') + '.';
    }
}

function renderAll() {
    renderHero();
    computeCurves();
    renderLadder();
    renderStorms();
    renderLegend();
    drawCharts();
}

// ── boot ────────────────────────────────────────────────────────────────────
function wire() {
    $('ob-driver').addEventListener('change', (e) => { S.driverId = e.target.value; renderLadder(); });
    $('ob-ballistic').addEventListener('change', (e) => { S.b = Number(e.target.value); renderAll(); });
    $('ob-ladder-body').addEventListener('click', (e) => {
        const tr = e.target.closest('tr.ob-row'); if (!tr) return;
        S.selBand = tr.dataset.band; renderLadder();
    });
    $('ob-ladder-body').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const tr = e.target.closest('tr.ob-row'); if (!tr) return;
        e.preventDefault(); S.selBand = tr.dataset.band; renderLadder();
    });
    let t = null;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => drawCharts(), 120); });
    wireHover();
}

async function boot() {
    wire();
    renderAll();
    const [live, occ] = await Promise.allSettled([
        fetchLiveIndices({ timeoutMs: 5000 }),
        fetch('/api/orbit-bands/occupancy').then((r) => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))),
    ]);
    S.live = live.status === 'fulfilled' ? live.value : null;
    S.liveState = S.live ? 'live' : 'down';
    S.occ = occ.status === 'fulfilled' ? occ.value : null;
    S.occState = S.occ && S.occ.freshness !== 'expired' ? 'ready' : 'down';
    renderAll();
    window.__orbitBands.state.ready = true;
}

window.__orbitBands = { state: S, render: renderAll };
boot();

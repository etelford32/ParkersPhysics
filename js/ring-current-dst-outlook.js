/**
 * js/ring-current-dst-outlook.js — the 1–7 day Dst outlook panel on
 * ring-current.html. A RENDERER: every number is js/dst-outlook.js `forecast`
 * on the baked fit (data/ring-current/dst-outlook.json) and the live hourly
 * Dst from /api/ring-current/dst-hourly. It computes no statistics of its own.
 *
 * What it must keep saying, each a rule of the kernel:
 *   • the scores are out-of-sample on our 131-day archive, against BOTH
 *     persistence and climatology — and past ~2 days the margin over
 *     climatology is small (that is the honest size of the skill);
 *   • it cannot see a CME or stream that has not arrived — the CME-driven
 *     track (js/ring-current-outlook.js, event 'rc-cme-dst-track') is drawn
 *     BESIDE it in violet, unscored here, never blended;
 *   • a dead history feed shows NO forecast and says so.
 * Fail-quiet: any throw leaves a one-line notice, never a broken page.
 * Styles are rdo- namespaced. Hook: window.__rcDstOutlook.
 */
import { hourlySeries, attachWind, forecast, OUTLOOK_DEFAULTS, HOUR } from './dst-outlook.js';

const CSS = `
.rdo-panel { background:rgba(13,16,38,.72); border:1px solid rgba(90,110,160,.25); border-radius:12px;
  padding:13px 15px; margin-top:12px; color:#cdd5e4; }
.rdo-title { display:flex; align-items:center; gap:8px; font-size:.76rem; letter-spacing:.08em;
  text-transform:uppercase; color:#8b94ad; margin-bottom:8px; }
.rdo-pip { width:8px; height:8px; border-radius:50%; background:#4fc3f7; box-shadow:0 0 8px #4fc3f7; }
.rdo-grid { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
.rdo-stat { background:rgba(5,8,26,.6); border:1px solid rgba(90,110,160,.25); border-radius:10px;
  padding:6px 10px; min-width:96px; flex:1 1 96px; }
.rdo-stat .v { font-size:.98rem; font-weight:700; color:#4fc3f7; }
.rdo-stat .v.warn { color:#ffb454; } .rdo-stat .v.bad { color:#ff6e6e; }
.rdo-stat .b { font-size:.62rem; color:#8b94ad; }
.rdo-stat .k { font-size:.6rem; color:#8b94ad; letter-spacing:.05em; text-transform:uppercase; margin-top:1px; }
.rdo-chart { width:100%; height:190px; display:block; }
.rdo-legend { display:flex; flex-wrap:wrap; gap:10px; font-size:.64rem; color:#8b94ad; margin:4px 0 8px; }
.rdo-legend i { display:inline-block; width:14px; height:3px; margin-right:4px; vertical-align:middle; border-radius:2px; }
.rdo-skill { width:100%; border-collapse:collapse; font-size:.66rem; }
.rdo-skill th, .rdo-skill td { padding:3px 5px; text-align:right; border-bottom:1px solid rgba(90,110,160,.15); }
.rdo-skill th:first-child, .rdo-skill td:first-child { text-align:left; }
.rdo-skill th { color:#8b94ad; font-weight:600; }
.rdo-v { display:inline-block; padding:0 5px; border-radius:6px; font-size:.58rem; margin-left:3px; }
.rdo-v.ahead { background:rgba(79,195,247,.18); color:#7fd6ff; }
.rdo-v.level { background:rgba(139,148,173,.18); color:#aab2c8; }
.rdo-v.behind { background:rgba(255,110,110,.18); color:#ff9a9a; }
.rdo-foot { margin-top:8px; font-size:.64rem; color:#68718a; line-height:1.45; }
.rdo-foot details summary { cursor:pointer; color:#8b94ad; }
.rdo-msg { font-size:.72rem; color:#8b94ad; }
`;

const C = { obs: '#e8ecf5', med: '#4fc3f7', band: 'rgba(79,195,247,.18)', clim: '#8b94ad', storm: '#ff6e6e', cme: '#c792ea', grid: 'rgba(139,148,173,.18)' };
const TABLE_LEADS = [1, 6, 24, 48, 72, 168];
const MODEL_LABEL = { relax: 'decay', recur: 'decay + 27-d', wind: 'measured wind' };
const fmtUtc = (t) => new Date(t).toISOString().slice(5, 16).replace('T', ' ');
const fmtLead = (h) => (h < 24 ? `${h} h` : `${h / 24} d`);
const sign = (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
const cls = (v) => (v <= -100 ? 'bad' : v <= -50 ? 'warn' : '');

/** Load the bake + history and run the kernel. Pure of DOM; exported for the gate. */
/** A forecast anchored longer ago than this is refused: its window would be mostly the past. */
export const MAX_ANCHOR_AGE_H = 24;

export async function loadOutlook({ fetchImpl = fetch, nowMs = Date.now() } = {}) {
    const [bakeRes, histRes] = await Promise.allSettled([
        fetchImpl('data/ring-current/dst-outlook.json').then((r) => { if (!r.ok) throw new Error(`bake HTTP ${r.status}`); return r.json(); }),
        fetchImpl('/api/ring-current/dst-hourly?days=30').then((r) => { if (!r.ok) throw new Error(`history HTTP ${r.status}`); return r.json(); }),
    ]);
    if (bakeRes.status !== 'fulfilled') return { ok: false, why: 'the baked fit did not load' };
    const bake = bakeRes.value;
    if (histRes.status !== 'fulfilled') return { ok: false, why: 'the Dst history feed is down', bake };
    const hist = histRes.value;
    const pairs = (hist?.data?.hours ?? []).map(([h, v]) => [Date.parse(`${h}:00:00Z`), v]);
    if (!pairs.length) return { ok: false, why: `no Dst history in the feed${hist?.reasons ? ` (${hist.reasons.join(', ')})` : ''}`, bake };
    // Hourly L1 wind from the same feed; a missing value stays NaN, never 0.
    const num = (x) => (x == null ? NaN : Number(x));
    const wind = (hist?.data?.wind ?? []).map(([h, vbs, sqp, v]) => [Date.parse(`${h}:00:00Z`), num(vbs), num(sqp), num(v)]);
    const series = attachWind(hourlySeries(pairs), wind);
    const fc = forecast(bake, series);
    if (!fc.ok) return { ok: false, why: fc.why === 'short_history' ? 'not enough recent Dst to anchor the forecast' : fc.why, bake };
    const ageH = (nowMs - fc.anchorMs) / HOUR;
    if (ageH > MAX_ANCHOR_AGE_H) return { ok: false, why: `the newest Dst in the feed is ${Math.round(ageH)} h old (more than ${MAX_ANCHOR_AGE_H} h)`, bake };
    return { ok: true, bake, series, fc, freshness: hist.freshness, reasons: hist.reasons ?? [] };
}

function drawChart(canvas, st, cme) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 320, h = canvas.clientHeight || 190;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const { fc, series, bake } = st;
    const t0 = fc.anchorMs - 72 * HOUR, t1 = fc.anchorMs + 168 * HOUR;
    const obs = [];
    for (let i = 0; i < series.d.length; i++) { const t = series.t0 + i * HOUR; if (t >= t0 && Number.isFinite(series.d[i])) obs.push([t, series.d[i]]); }
    const pts = fc.points.filter((p) => p.shown);
    const cmeIn = (cme?.track ?? []).filter((p) => p.t >= t0 && p.t <= t1 && Number.isFinite(p.dst));
    let lo = Math.min(-60, ...obs.map((p) => p[1]), ...pts.map((p) => p.p10), ...cmeIn.map((p) => p.dst));
    let hi = Math.max(20, ...obs.map((p) => p[1]), ...pts.map((p) => p.p90));
    lo = Math.floor(lo / 20) * 20; hi = Math.ceil(hi / 20) * 20;
    const L = 34, R = 16, T = 6, B = 18;
    const x = (t) => L + (t - t0) / (t1 - t0) * (w - L - R);
    const y = (v) => T + (hi - v) / (hi - lo) * (h - T - B);
    g.font = '10px system-ui, sans-serif'; g.fillStyle = '#68718a'; g.strokeStyle = C.grid; g.lineWidth = 1;
    for (let v = lo; v <= hi; v += 20) { g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - R, y(v)); g.stroke(); g.fillText(String(v), 2, y(v) + 3); }
    for (let d = -3; d <= 7; d++) {
        const t = fc.anchorMs + d * 24 * HOUR; g.beginPath(); g.moveTo(x(t), T); g.lineTo(x(t), h - B); g.stroke();
        g.fillText(d === 0 ? 'now' : `${d > 0 ? '+' : ''}${d}d`, x(t) - 8, h - 5);
    }
    const hline = (v, col, dash) => { g.save(); g.setLineDash(dash); g.strokeStyle = col; g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - R, y(v)); g.stroke(); g.restore(); };
    hline(-50, 'rgba(255,110,110,.55)', [2, 3]);
    hline(fc.climatology, C.clim, [5, 4]);
    if (pts.length) {
        g.fillStyle = C.band; g.beginPath();
        g.moveTo(x(fc.anchorMs), y(fc.dst0));
        for (const p of pts) g.lineTo(x(p.t), y(p.p90));
        for (let i = pts.length - 1; i >= 0; i--) g.lineTo(x(pts[i].t), y(pts[i].p10));
        g.closePath(); g.fill();
    }
    const line = (arr, col, width) => {
        if (arr.length < 2) return; g.strokeStyle = col; g.lineWidth = width; g.beginPath();
        let prev = null;
        for (const [t, v] of arr) { if (prev != null && t - prev > 2 * HOUR) g.moveTo(x(t), y(v)); else g.lineTo(x(t), y(v)); if (prev == null) g.moveTo(x(t), y(v)); prev = t; }
        g.stroke();
    };
    line(obs, C.obs, 1.6);
    line([[fc.anchorMs, fc.dst0], ...pts.map((p) => [p.t, p.median])], C.med, 2);
    if (cmeIn.length) line(cmeIn.map((p) => [p.t, p.dst]), C.cme, 1.6);
    void bake;
}

function render(host, st) {
    const { fc, bake } = st;
    const at = (L) => fc.points.find((p) => p.lead_h === L);
    const tile = (L, label) => {
        const p = at(L);
        if (!p?.shown) return `<div class="rdo-stat"><div class="v">—</div><div class="k">${label}</div><div class="b">withheld: behind a reference</div></div>`;
        return `<div class="rdo-stat" data-lead="${L}"><div class="v ${cls(p.median)}">${Math.round(p.median)} nT</div>
            <div class="b">80 %: ${Math.round(p.p10)} to ${Math.round(p.p90)}</div><div class="k">${label}</div></div>`;
    };
    const pMax = Math.max(...fc.points.filter((p) => p.shown).map((p) => p.p_storm));
    const ageH = Math.round((Date.now() - fc.anchorMs) / HOUR);
    const rows = TABLE_LEADS.map((L) => {
        const r = bake.leads.find((x) => x.lead_h === L);
        if (!r) return '';
        const sk = (s) => `${sign(s.skill)}<span class="rdo-v ${s.verdict}">${s.verdict}</span>`;
        return `<tr><td>${fmtLead(L)}</td><td>${MODEL_LABEL[r.model] ?? r.model}</td>
            <td>${r.all.vs_persistence.rmse.toFixed(1)}</td>
            <td>${sk(r.all.vs_persistence)}</td><td>${sk(r.all.vs_climatology)}</td>
            <td>${r.disturbed.vs_climatology.skill.toFixed(2)}</td></tr>`;
    }).join('');
    const fell = fc.points.some((p) => p.fell_back);
    const fellWind = fc.points.some((p) => p.fell_back && bake.leads.some((x) => x.model === 'wind' && x.lead_h >= p.lead_h));
    const windTo = Math.max(0, ...bake.leads.filter((x) => x.model === 'wind').map((x) => x.lead_h));
    const recurFrom = Math.min(...bake.leads.filter((x) => x.model === 'recur').map((x) => x.lead_h));
    host.innerHTML = `
      <div class="rdo-panel" data-state="ok">
        <div class="rdo-title"><span class="rdo-pip"></span>Dst outlook · next 7 days</div>
        <div class="rdo-grid">
          <div class="rdo-stat"><div class="v ${cls(fc.dst0)}">${Math.round(fc.dst0)} nT</div>
            <div class="b">${fmtUtc(fc.anchorMs)} UTC${ageH > 1 ? ` · ${ageH} h old` : ''}</div><div class="k">last observed</div></div>
          ${tile(24, 'in 1 day')}${tile(72, 'in 3 days')}${tile(168, 'in 7 days')}
          <div class="rdo-stat"><div class="v ${pMax >= 0.2 ? 'warn' : ''}">${Math.round(pMax * 100)} %</div>
            <div class="b">highest hourly chance</div><div class="k">Dst ≤ −50 nT</div></div>
        </div>
        <canvas class="rdo-chart" aria-label="Observed Dst over the last 3 days and the 7-day outlook with its 80 % band"></canvas>
        <div class="rdo-legend">
          <span><i style="background:${C.obs}"></i>observed</span>
          <span><i style="background:${C.med}"></i>outlook (median)</span>
          <span><i style="background:${C.band};height:8px"></i>80 % band</span>
          <span><i style="background:${C.clim}"></i>typical level ${fc.climatology.toFixed(0)} nT</span>
          <span><i style="background:${C.storm}"></i>−50 nT storm line</span>
          <span class="rdo-cme-key" hidden><i style="background:${C.cme}"></i>CME-driven track (flux-rope, unscored here)</span>
        </div>
        <table class="rdo-skill">
          <thead><tr><th>lead</th><th>model</th><th>RMSE nT</th><th>skill vs persistence</th><th>vs typical level</th><th>storm hours vs typical</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="rdo-foot">
          Forecast from what has already been measured. Out to ${fmtLead(windTo)} it uses the L1 solar wind that has
          already passed (the southward-field coupling VBs, the dynamic pressure and the speed over the last 2 days, and
          one solar rotation earlier) with Dst's own recent history; it never assumes a future wind. From ${fmtLead(recurFrom)} on
          it uses Dst's decay toward the typical level plus Dst one solar rotation (27.3 d) earlier. Each term is used only at leads where it was
          measured to help (the 27-day term at 21, 25, 30 or 34 days does not). Skill is out-of-sample on
          ${Math.round(bake.archive.hours / 24)} days of our own archive, scored against persistence (Dst stays put) and against
          the typical level; ahead/behind only when the 95 % interval clears zero.
          ${fellWind ? '<b>The recent L1 wind has a gap, so the near-term hours of this run use Dst alone.</b> ' : ''}
          ${fell && !fellWind ? '<b>Recent Dst history is too short for the 27-day term, so this run uses decay only.</b> ' : ''}
          ${st.freshness === 'stale' ? '<b>The latest Dst is more than 6 h old.</b> ' : ''}
          <details><summary>What it cannot do</summary>${bake.limits.map((s) => `<div>• ${s}</div>`).join('')}</details>
        </div>
      </div>`;
    const canvas = host.querySelector('canvas');
    const redraw = () => {
        const cme = window.__rcCmeDstTrack;
        host.querySelector('.rdo-cme-key').hidden = !(cme?.track?.length);
        drawChart(canvas, st, cme);
    };
    redraw();
    return redraw;
}

export async function mountDstOutlook(hostId) {
    const host = document.getElementById(hostId);
    if (!host) return;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    host.innerHTML = '<div class="rdo-panel" data-state="loading"><div class="rdo-title"><span class="rdo-pip"></span>Dst outlook · next 7 days</div><div class="rdo-msg">Loading…</div></div>';
    let st;
    try { st = await loadOutlook(); } catch (e) { st = { ok: false, why: String(e?.message ?? e) }; }
    window.__rcDstOutlook = st;
    if (!st.ok) {
        host.innerHTML = `<div class="rdo-panel" data-state="down"><div class="rdo-title"><span class="rdo-pip" style="background:#68718a;box-shadow:none"></span>Dst outlook · next 7 days</div>
            <div class="rdo-msg">No outlook right now: ${st.why}. Nothing is drawn in its place.</div></div>`;
        return;
    }
    try {
        const redraw = render(host, st);
        window.addEventListener('rc-cme-dst-track', redraw);
        window.addEventListener('resize', redraw);
    } catch (e) {
        host.innerHTML = `<div class="rdo-panel" data-state="down"><div class="rdo-msg">Dst outlook failed to draw: ${String(e?.message ?? e)}</div></div>`;
    }
}

export { OUTLOOK_DEFAULTS };

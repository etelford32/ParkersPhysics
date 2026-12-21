/**
 * station-traffic-page.js — renders js/station-traffic.js for
 * station-traffic.html.  Computes NO orbital arithmetic of its own: positions
 * come from the site's ONE propagator (satellite-tracker.js `propagate`, the
 * SGP4 WASM once loaded) and every status, range, phase and ETA from the
 * kernel.  The phasing chart's stretched x axis is the only display choice,
 * and the chart says so.
 *
 * ONE PROPAGATOR PER SESSION: `propagate` silently uses the Kepler + J2
 * fallback until the WASM arrives, so the page waits for the WASM to settle
 * before computing anything (the Climate Lab rule) and prints which path ran.
 */
import * as T from './station-traffic.js';
import { propagate, whenWasmSettled, isWasmLoaded } from './satellite-tracker.js';

const FEED_URL = '/api/celestrak/tle?group=stations';
const TICK_MS = 5000;
const REFETCH_MS = 30 * 60e3;
const TRACK_HOURS = 48;

const STATUS_COLOR = {
    'at-station':  '#6fd3a5',
    'approaching': '#6aa8ff',
    'departing':   '#f0b060',
    'reentering':  '#ff7a7a',
    'phasing':     '#b9a6f0',
    'elsewhere':   '#8a93ad',
};

const S = {
    records: null, fetchedAt: null, feedError: null,
    snap: null, propagator: null,
    phaseStation: 'iss',
    sel: null,          // { norad, station }
    track: null, trackKey: null, trackAt: 0,
    ready: false,
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function positionAt(rec, ms) {
    const p = propagate(rec, (ms - rec.epoch_ms) / 60000);
    return p && Number.isFinite(p.x) ? [p.x, p.y, p.z] : null;
}

async function loadFeed() {
    try {
        const res = await fetch(FEED_URL, { cache: 'no-cache' });
        const body = await res.json().catch(() => null);
        const sats = body?.satellites;
        if (!res.ok || !Array.isArray(sats) || !sats.length) {
            throw new Error(body?.error?.message || body?.message || `HTTP ${res.status}`);
        }
        S.records = sats.filter((r) => Number.isFinite(r.epoch_ms) || Number.isFinite(Date.parse(r.epoch)))
            .map((r) => (Number.isFinite(r.epoch_ms) ? r : { ...r, epoch_ms: Date.parse(r.epoch) }));
        S.fetchedAt = Date.now();
        S.feedError = null;
    } catch (err) {
        S.feedError = String(err?.message || err);
        if (!S.records) S.records = null;    // keep the last good set if there was one
    }
}

function compute() {
    if (!S.records) { S.snap = null; return; }
    S.snap = T.trafficSnapshot(S.records, Date.now(), positionAt);
}

// ── hero ──────────────────────────────────────────────────────────────────────
function renderHero() {
    const feed = $('st-feed');
    if (!S.records) {
        feed.textContent = `Element sets unavailable${S.feedError ? ` (${S.feedError})` : ''} — nothing is drawn rather than a guess.`;
        feed.classList.add('st-bad');
        $('st-stats').innerHTML = '';
        return;
    }
    feed.classList.toggle('st-bad', !!S.feedError);
    const ages = S.records.map((r) => (Date.now() - r.epoch_ms) / 86400000).filter(Number.isFinite).sort((a, b) => a - b);
    const median = ages.length ? ages[Math.floor(ages.length / 2)] : NaN;
    feed.textContent = `CelesTrak stations group · ${S.records.length} objects · median element age ${median.toFixed(1)} d · `
        + `propagator ${S.propagator === 'sgp4-wasm' ? 'SGP4 (WASM)' : 'simplified Kepler + J2 (SGP4 WASM did not load — positions to ~10 km)'}`
        + (S.feedError ? ` · last refresh failed (${S.feedError}); showing the previous set` : '');
    const all = S.snap.stations.flatMap((s) => s.visitors.filter((v) => v.family));
    const count = (st, status) => S.snap.stations.find((s) => s.id === st)?.visitors.filter((v) => v.family && v.status === status).length ?? 0;
    const stat = (n, label) => `<span class="st-stat"><b>${n}</b>${esc(label)}</span>`;
    $('st-stats').innerHTML = [
        stat(count('iss', 'at-station'), 'vehicles at the ISS'),
        stat(count('css', 'at-station'), 'at Tiangong'),
        stat(all.filter((v) => v.status === 'approaching').length, 'approaching'),
        stat(all.filter((v) => v.status === 'departing').length, 'departing'),
        stat(S.snap.elsewhere.length, 'flying free'),
    ].join('');
}

// ── station tables ──────────────────────────────────────────────────────────
function chip(status) {
    return `<span class="st-chip" style="color:${STATUS_COLOR[status]}" title="${esc(T.STATUS[status].note)}">${esc(T.STATUS[status].label)}</span>`;
}

function motionCell(v) {
    if (v.status === 'approaching') return `ETA ${T.formatEta(v.etaDays)} <span class="st-fam">coasting</span>`;
    if (v.status === 'at-station') {
        const ms = v.rangeRateKmS * 1000;
        return Math.abs(ms) < 0.05 ? '0.0 m/s' : `${ms > 0 ? '+' : '−'}${Math.abs(ms).toFixed(1)} m/s`;
    }
    const r = v.rangeRateKmS;
    return `${r >= 0 ? 'opening' : 'closing'} ${Math.abs(r).toFixed(2)} km/s`;
}

/** Signed fixed-point that never prints "-0.000" for a value that rounds to zero. */
function signedFixed(x, d) {
    const t = x.toFixed(d);
    if (Number(t) === 0) return (0).toFixed(d);
    return (x > 0 ? '+' : '') + t;
}

function rowHtml(v, stationId) {
    const sel = S.sel && S.sel.norad === v.norad ? ' st-sel' : '';
    const fam = v.family ? `${esc(v.family.label)} · ${esc(v.family.role)} · ${esc(v.family.operator)}` : 'unidentified object';
    const warn = [];
    if (v.stale) warn.push(`elements ${v.ageDays.toFixed(1)} d old — position unreliable`);
    else if (v.status === 'at-station' && v.olderThanStation) warn.push('set older than the station’s');
    const note = v.sharedElements ? '<span class="st-fam st-shared">catalogue gives it the station’s own element set</span>' : '';
    return `<tr class="st-row${sel}" data-norad="${v.norad}" data-station="${stationId}" tabindex="0">
        <td><span class="st-name">${esc(v.name)}</span><span class="st-fam">${fam}</span>${note}${warn.map((w) => `<span class="st-warn">${esc(w)}</span>`).join('')}</td>
        <td>${chip(v.status)}</td>
        <td class="num">${T.formatRange(v.rangeKm)}</td>
        <td class="num">${signedFixed(v.phaseDeg, v.rangeKm < 100 ? 3 : 1)}°</td>
        <td class="num">${signedFixed(v.dOrbitHeightKm, 1)} km</td>
        <td class="num">${motionCell(v)}</td>
        <td class="num">${v.ageDays.toFixed(1)} d</td>
    </tr>`;
}

function renderStation(st) {
    const host = $(`st-${st.id}`);
    if (!host) return;
    if (!st.rec) {
        host.innerHTML = `<h2>${esc(st.name)}</h2><div class="st-empty">The station's own element set is not in the feed, so nothing can be placed relative to it.</div>`;
        return;
    }
    const head = `<h2>${esc(st.name)}</h2>
        <div class="st-sub">Mean orbit height ${st.orbitHeightKm.toFixed(0)} km above the equatorial radius · inclination ${st.rec.inclination.toFixed(2)}° ·
            element set ${st.ageDays.toFixed(1)} d old${st.modules.length ? ` · ${st.modules.length} module set${st.modules.length > 1 ? 's' : ''} in the feed` : ''}</div>`;
    const rows = st.visitors;
    if (!rows.length) { host.innerHTML = head + '<div class="st-empty">No recognised vehicle is in this station\'s orbital plane.</div>'; return; }
    host.innerHTML = head + `<div class="st-scroll"><table class="st-table">
        <thead><tr><th>Vehicle</th><th>Status</th><th class="num">Range</th><th class="num" title="Angle along the station's orbit, + = ahead">Phase</th>
        <th class="num" title="Mean orbit height minus the station's">Δ height</th><th class="num">Motion</th><th class="num" title="Age of the element set">Elements</th></tr></thead>
        <tbody>${rows.map((v) => rowHtml(v, st.id)).join('')}</tbody></table></div>`;
}

function renderElsewhere() {
    const host = $('st-elsewhere-body');
    const rows = S.snap?.elsewhere ?? [];
    if (!rows.length) { host.innerHTML = '<div class="st-empty">None right now.</div>'; return; }
    host.innerHTML = `<div class="st-scroll"><table class="st-table"><thead><tr><th>Vehicle</th><th class="num">Perigee</th><th class="num">Apogee</th>
        <th class="num">Plane vs nearest station</th><th class="num">Elements</th></tr></thead><tbody>${rows.map((v) => `<tr>
        <td><span class="st-name">${esc(v.name)}</span><span class="st-fam">${esc(v.family.label)} · ${esc(v.family.role)}</span></td>
        <td class="num">${v.perigeeKm ?? '—'} km</td><td class="num">${v.apogeeKm ?? '—'} km</td>
        <td class="num">${v.planeDeg.toFixed(1)}°</td><td class="num">${v.ageDays.toFixed(1)} d</td></tr>`).join('')}</tbody></table></div>`;
}

// ── canvas helpers ─────────────────────────────────────────────────────────────
function fitCanvas(cv) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(280, cv.clientWidth);
    const h = Number(cv.getAttribute('height')) || 300;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        cv.style.height = `${h}px`;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
}

// The phasing chart's x axis: asinh(along/SCALE).  Display only.
const ALONG_SCALE_KM = 10;
const sx = (km) => Math.asinh(km / ALONG_SCALE_KM);

let phaseDots = [];
function renderPhase() {
    const cv = $('st-phase-canvas');
    const { ctx, w, h } = fitCanvas(cv);
    const st = S.snap?.stations.find((s) => s.id === S.phaseStation);
    phaseDots = [];
    const pad = { l: 52, r: 14, t: 12, b: 30 };
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    ctx.font = '11px system-ui, sans-serif';
    if (!st?.rec) {
        ctx.fillStyle = '#8a93ad'; ctx.fillText('No station element set — nothing to place.', pad.l, pad.t + 20); return;
    }
    const aKm = T.semiMajorAxisKm(st.rec.mean_motion);
    const halfOrbit = Math.PI * aKm;
    const xMax = sx(halfOrbit);
    const rows = st.visitors.filter((v) => v.status !== 'reentering' || v.planeDeg <= T.CLASSIFY.planeTolDeg);
    const yMaxRaw = Math.max(20, ...rows.map((v) => Math.abs(v.dOrbitHeightKm) * 1.15));
    const yMax = Math.min(600, yMaxRaw);
    const X = (km) => pad.l + pw / 2 + (sx(km) / xMax) * (pw / 2);
    const Y = (dh) => pad.t + ph / 2 - (Math.max(-yMax, Math.min(yMax, dh)) / yMax) * (ph / 2);

    // grid
    ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.fillStyle = '#8a93ad'; ctx.lineWidth = 1;
    const ticks = [0, 10, 100, 1000, 10000].flatMap((k) => (k ? [k, -k] : [0])).filter((k) => Math.abs(k) <= halfOrbit);
    for (const k of ticks) {
        const x = X(k);
        ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + ph); ctx.stroke();
        const lbl = k === 0 ? '0' : `${k > 0 ? '+' : '−'}${Math.abs(k) >= 1000 ? `${Math.abs(k) / 1000}k` : Math.abs(k)}`;
        ctx.textAlign = 'center'; ctx.fillText(lbl, x, h - 12);
    }
    ctx.textAlign = 'center'; ctx.fillText('km along the orbit  (behind ←  → ahead)', pad.l + pw / 2, h - 1);
    const yStep = yMax > 200 ? 100 : yMax > 60 ? 25 : 10;
    ctx.textAlign = 'right';
    for (let v = -Math.floor(yMax / yStep) * yStep; v <= yMax; v += yStep) {
        const y = Y(v);
        ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
        ctx.fillText(`${v > 0 ? '+' : ''}${v}`, pad.l - 6, y + 4);
    }
    ctx.save(); ctx.translate(12, pad.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center';
    ctx.fillText('Δ orbit height, km', 0, 0); ctx.restore();

    // the station
    ctx.fillStyle = '#f3f5ff';
    ctx.beginPath(); ctx.arc(X(0), Y(0), 6, 0, 2 * Math.PI); ctx.fill();
    ctx.textAlign = 'left'; ctx.fillText(st.label, X(0) + 9, Y(0) - 8);

    const periodDays = 1 / st.rec.mean_motion;
    const labelled = [{ x0: X(0) + 6, x1: X(0) + 12 + ctx.measureText(st.label).width, y0: Y(0) - 20, y1: Y(0) - 4 }];
    for (const v of rows) {
        const along = (v.phaseDeg * Math.PI / 180) * aKm;
        const along1 = along + (v.phaseRateDegDay * periodDays * Math.PI / 180) * aKm;
        const x = X(along), y = Y(v.dOrbitHeightKm), x1 = X(along1);
        const col = STATUS_COLOR[v.status];
        ctx.strokeStyle = col; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x1, y); ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x, y, S.sel?.norad === v.norad ? 6 : 4.5, 0, 2 * Math.PI); ctx.fill();
        if (S.sel?.norad === v.norad) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
        phaseDots.push({ x, y, v });
        if (v.family) {
            // Measured boxes, tried below then above; a label that fits
            // nowhere is left to the hover tip rather than overprinted.
            const tw = ctx.measureText(v.name).width;
            const lx = Math.max(pad.l, Math.min(x - tw / 2, w - pad.r - tw));
            for (const ly of [y + 17, y - 9]) {
                const box = { x0: lx - 3, x1: lx + tw + 3, y0: ly - 11, y1: ly + 3 };
                if (labelled.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
                ctx.fillStyle = '#cfd6ea'; ctx.textAlign = 'left';
                ctx.fillText(v.name, lx, ly);
                labelled.push(box);
                break;
            }
        }
    }
    $('st-phase-legend').innerHTML = Object.entries(T.STATUS).filter(([k]) => k !== 'elsewhere')
        .map(([k, s]) => `<span><i style="background:${STATUS_COLOR[k]}"></i>${esc(s.label)}</span>`).join('');
}

function renderPhaseTabs() {
    const host = $('st-phase-tabs');
    host.innerHTML = T.STATIONS.map((s) => `<button type="button" data-st="${s.id}" aria-pressed="${s.id === S.phaseStation}">${esc(s.label)}</button>`).join('');
}

// ── range chart ──────────────────────────────────────────────────────────────
function selectedRow() {
    if (!S.sel || !S.snap) return null;
    const st = S.snap.stations.find((s) => s.id === S.sel.station);
    const v = st?.visitors.find((x) => x.norad === S.sel.norad);
    return v && st ? { st, v } : null;
}

function updateTrack(force = false) {
    const pick = selectedRow();
    if (!pick) { S.track = null; S.trackKey = null; return; }
    const key = `${pick.st.id}:${pick.v.norad}`;
    if (!force && key === S.trackKey && Date.now() - S.trackAt < 5 * 60e3) return;
    S.track = T.rangeTrack(positionAt, pick.st.rec, pick.v.rec, Date.now(), TRACK_HOURS, 2);
    S.trackKey = key; S.trackAt = Date.now();
}

function renderRange() {
    const cv = $('st-range-canvas');
    const { ctx, w, h } = fitCanvas(cv);
    const pick = selectedRow();
    ctx.font = '11px system-ui, sans-serif';
    if (!pick || !S.track) {
        $('st-range-title').textContent = 'Range to the station — next 48 hours';
        ctx.fillStyle = '#8a93ad'; ctx.fillText('Pick a vehicle in either station table.', 14, 30); return;
    }
    $('st-range-title').textContent = `${pick.v.name} → ${pick.st.label}: range, next ${TRACK_HOURS} hours (coasting)`;
    const pad = { l: 58, r: 14, t: 12, b: 28 };
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    const pts = S.track.points.filter((p) => p.rangeKm != null);
    if (!pts.length) { ctx.fillStyle = '#8a93ad'; ctx.fillText('Propagation failed for this pair.', 14, 30); return; }
    const t0 = S.track.points[0].t, t1 = S.track.points[S.track.points.length - 1].t;
    const lo = Math.max(0.01, Math.min(...pts.map((p) => p.rangeKm)) * 0.7);
    const hi = Math.max(lo * 10, Math.max(...pts.map((p) => p.rangeKm)) * 1.3);
    const L0 = Math.log10(lo), L1 = Math.log10(hi);
    const X = (t) => pad.l + ((t - t0) / (t1 - t0)) * pw;
    const Y = (r) => pad.t + ph - ((Math.log10(Math.max(lo, r)) - L0) / (L1 - L0)) * ph;
    ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.fillStyle = '#8a93ad'; ctx.textAlign = 'right';
    for (let e = Math.ceil(L0); e <= L1; e++) {
        const y = Y(10 ** e);
        ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
        ctx.fillText(T.formatRange(10 ** e), pad.l - 6, y + 4);
    }
    ctx.textAlign = 'center';
    for (let hr = 0; hr <= TRACK_HOURS; hr += 6) {
        const x = X(t0 + hr * 3600e3);
        ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + ph); ctx.stroke();
        ctx.fillText(`+${hr} h`, x, h - 10);
    }
    // the "at the station" threshold
    const yT = Y(T.CLASSIFY.atStationKm);
    if (yT > pad.t && yT < pad.t + ph) {
        ctx.setLineDash([4, 4]); ctx.strokeStyle = STATUS_COLOR['at-station'];
        ctx.beginPath(); ctx.moveTo(pad.l, yT); ctx.lineTo(pad.l + pw, yT); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = STATUS_COLOR['at-station']; ctx.textAlign = 'left';
        ctx.fillText(`"at the station" (${T.CLASSIFY.atStationKm} km)`, pad.l + 4, yT - 4);
    }
    ctx.strokeStyle = STATUS_COLOR[pick.v.status]; ctx.lineWidth = 1.6;
    ctx.beginPath();
    let pen = false;
    for (const p of S.track.points) {
        if (p.rangeKm == null) { pen = false; continue; }
        const x = X(p.t), y = Y(p.rangeKm);
        if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        pen = true;
    }
    ctx.stroke();
    const c = S.track.closest;
    const sub = $('st-range-sub');
    if (c) {
        ctx.fillStyle = '#f3f5ff';
        ctx.beginPath(); ctx.arc(X(c.t), Y(c.rangeKm), 4, 0, 2 * Math.PI); ctx.fill();
        const when = new Date(c.t).toISOString().slice(0, 16).replace('T', ' ');
        const lead = c.edge === 'start' ? `Range only grows from now: closest is <b>${T.formatRange(c.rangeKm)}</b>, now.`
            : c.edge === 'end' ? `Still closing at the end of the window: <b>${T.formatRange(c.rangeKm)}</b> at ${when} UTC.`
            : `Closest coasting approach <b>${T.formatRange(c.rangeKm)}</b> at ${when} UTC.`;
        sub.innerHTML = `${lead} SGP4 on both element sets
            <b>with no engine burns</b>: a rendezvous is a planned sequence of burns, so for an approaching vehicle this is where it
            would drift, not where it will go.`;
    }
}

// ── loop ─────────────────────────────────────────────────────────────────────
function render() {
    renderHero();
    if (!S.snap) {
        for (const s of T.STATIONS) {
            const host = $(`st-${s.id}`);
            if (host) host.innerHTML = `<h2>${esc(s.name)}</h2><div class="st-empty">No element sets — nothing is placed.</div>`;
        }
        $('st-elsewhere-body').innerHTML = '';
        renderPhase(); renderRange();
        return;
    }
    for (const st of S.snap.stations) renderStation(st);
    renderElsewhere();
    updateTrack();
    renderPhase();
    renderRange();
    const un = S.snap.unrecognised;
    $('st-unrec').textContent = un.length ? ` Right now: ${un.join(', ')}.` : '';
}

function tick() { compute(); render(); }

function wire() {
    for (const el of document.querySelectorAll('[data-k]')) el.textContent = String(T.CLASSIFY[el.dataset.k]);
    renderPhaseTabs();
    $('st-phase-tabs').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-st]');
        if (!b) return;
        S.phaseStation = b.dataset.st; renderPhaseTabs(); renderPhase();
    });
    const choose = (tr) => {
        S.sel = { norad: Number(tr.dataset.norad), station: tr.dataset.station };
        S.phaseStation = tr.dataset.station; renderPhaseTabs();
        updateTrack(true); render();
    };
    document.addEventListener('click', (e) => { const tr = e.target.closest('tr.st-row'); if (tr) choose(tr); });
    document.addEventListener('keydown', (e) => {
        const tr = e.target.closest?.('tr.st-row');
        if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(tr); }
    });
    const cv = $('st-phase-canvas'), tip = $('st-tip');
    cv.addEventListener('pointermove', (e) => {
        const r = cv.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        let best = null, bd = 14;
        for (const d of phaseDots) { const dd = Math.hypot(d.x - x, d.y - y); if (dd < bd) { bd = dd; best = d; } }
        if (!best) { tip.hidden = true; return; }
        const v = best.v;
        tip.textContent = `${v.name}\n${T.STATUS[v.status].label} · ${T.formatRange(v.rangeKm)}\nphase ${v.phaseDeg.toFixed(2)}° · Δh ${v.dOrbitHeightKm.toFixed(1)} km`
            + (v.status === 'approaching' ? `\ncoasting ETA ${T.formatEta(v.etaDays)}` : '');
        tip.hidden = false;
        tip.style.left = `${Math.min(window.innerWidth - 290, e.clientX + 14)}px`;
        tip.style.top = `${e.clientY + 14}px`;
    });
    cv.addEventListener('pointerleave', () => { tip.hidden = true; });
    cv.addEventListener('pointerup', (e) => {
        const r = cv.getBoundingClientRect();
        const hit = phaseDots.find((d) => Math.hypot(d.x - (e.clientX - r.left), d.y - (e.clientY - r.top)) < 14);
        if (hit) { S.sel = { norad: hit.v.norad, station: S.phaseStation }; updateTrack(true); render(); }
    });
    window.addEventListener('resize', () => { renderPhase(); renderRange(); });
}

async function boot() {
    wire();
    const [_, wasm] = await Promise.all([loadFeed(), whenWasmSettled().catch(() => null)]);
    S.propagator = isWasmLoaded() ? 'sgp4-wasm' : 'kepler-j2';
    // Default selection: the first approaching vehicle, else the first at the ISS.
    compute();
    const first = S.snap?.stations.flatMap((s) => s.visitors.filter((v) => v.family).map((v) => ({ v, s })))
        .sort((a, b) => (a.v.status === 'approaching' ? -1 : 0) - (b.v.status === 'approaching' ? -1 : 0))[0];
    if (first) { S.sel = { norad: first.v.norad, station: first.s.id }; S.phaseStation = first.s.id; renderPhaseTabs(); }
    render();
    S.ready = true;
    setInterval(tick, TICK_MS);
    setInterval(async () => { await loadFeed(); tick(); }, REFETCH_MS);
}

window.__stationTraffic = {
    get state() { return S; },
    select(norad, station) { S.sel = { norad, station }; S.phaseStation = station; renderPhaseTabs(); updateTrack(true); render(); },
    tick,
};

boot();

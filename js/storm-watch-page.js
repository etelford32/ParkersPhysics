/**
 * storm-watch-page.js — storm-watch.html, the full-page Storm Watch
 *
 * A RENDERER. It owns no physics and no wording of its own:
 *   feed       js/storm-feed.js        (the same StormFeed EarthView runs)
 *   tracks     js/storm-forecast.js    (extrapolateStormTrack / interpolateTrackAtHour —
 *                                       the same projection the globe's cones draw)
 *   claims     js/storm-watch-model.js (ranking, labels, and the feed-health
 *                                       sentences the EarthView modal prints too)
 *
 * The map is a 2D equirectangular canvas over the self-hosted Blue Marble
 * (assets/earth/day-2k.webp), centred on the storms so a Pacific typhoon is
 * not split by the date line. Cones are ONE path per storm filled once, so
 * overlapping error ellipses do not stack into a darker blob.
 *
 * Projected positions are hours after EACH STORM'S OWN latest fix — never
 * after the page's wall clock — so the readout says so and the detail table
 * prints each row's valid time from that fix.
 *
 * Test hook: window.__stormWatch = { detail, ranked, selectedId, hour, select(id), setHour(h) }.
 */

import { StormFeed } from './storm-feed.js';
import { extrapolateStormTrack, interpolateTrackAtHour, FORECAST_HORIZONS_H }
    from './storm-forecast.js';
import { escapeHtml, rankStorms, stormFacts, feedSummary, basinCoverage,
         saffirSimpsonRows, projectView, worldView, fitView, mapCentreLon,
         errorRadiusDeg, wrapLon }
    from './storm-watch-model.js';

const MAX_H = FORECAST_HORIZONS_H[FORECAST_HORIZONS_H.length - 1];   // 120
const PLAY_MS = 9000;          // 0 → 120 h
const CONE_STEP_H = 3;
const PICK_PX = 16;

const $ = (id) => document.getElementById(id);
const el = {
    pulse: $('sw-pulse'), feedText: $('sw-feed-text'), refresh: $('sw-refresh'),
    health: $('sw-health'), canvas: $('sw-map'), wrap: $('sw-map-wrap'),
    tip: $('sw-map-tip'), mapEmpty: $('sw-map-empty'), mapSub: $('sw-map-sub'),
    viewBtns: document.querySelectorAll('#sw-view [data-view]'),
    play: $('sw-play'), range: $('sw-range'), readout: $('sw-scrub-readout'), chips: $('sw-chips'),
    list: $('sw-list'), empty: $('sw-empty'), count: $('sw-count'), foot: $('sw-foot'),
    basins: document.querySelector('#sw-basins tbody'), detail: $('sw-detail'),
    ss: document.querySelector('#sw-ss tbody'),
};

const S = {
    detail: null,
    ranked: [],
    tracks: new Map(),       // id → extrapolateStormTrack result (or null)
    selectedId: new URLSearchParams(location.search).get('storm'),
    hour: 0,
    centre: 0,
    view: worldView(0),
    viewMode: 'fit',         // 'fit' the storms (default) | 'world'
    playing: null,
    markers: [],             // [{ id, x, y }] in CSS px, for picking
};

// ── formatting ────────────────────────────────────────────────────────────

function utc(ms) {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    const D = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()];
    const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
    return `${D} ${String(d.getUTCDate()).padStart(2, '0')} ${M} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}
function clock(ms) {
    return Number.isFinite(ms)
        ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
}
function latLon(lat, lon) {
    const L = wrapLon(lon, 0);
    return `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(L).toFixed(1)}° ${L >= 0 ? 'E' : 'W'}`;
}
/** The instant a storm's projection starts: its own fix, else the feed's fetch time. */
function fixMs(s) {
    const t = Date.parse(s?.lastUpdate);
    return Number.isFinite(t) ? t : (S.detail?.updatedMs ?? null);
}
function posAt(s, hour) {
    const track = S.tracks.get(s.id);
    if (!track || hour <= 0) return { lat: +s.lat, lon: +s.lon, errorNm: 0, projected: false };
    const p = interpolateTrackAtHour({ storm: s, track, hour });
    return p ? { ...p, projected: true } : { lat: +s.lat, lon: +s.lon, errorNm: 0, projected: false };
}

// ── feed → state ──────────────────────────────────────────────────────────

function onUpdate(ev) {
    S.detail = ev.detail;
    S.ranked = rankStorms(S.detail?.storms ?? []);
    S.tracks = new Map(S.ranked.map(s => [s.id, extrapolateStormTrack(s)]));
    S.centre = mapCentreLon(S.ranked);
    S.fit = fitView(fitPoints());
    if (S.selectedId && !S.ranked.some(s => s.id === S.selectedId)) S.selectedId = null;
    if (S.detail?.status !== 'connecting') el.refresh.disabled = false;
    renderAll();
}

/** Every point the fitted view must hold: positions, track points ± their cone. */
function fitPoints() {
    const pts = [];
    for (const s of S.ranked) {
        pts.push({ lat: +s.lat, lon: +s.lon });
        for (const p of S.tracks.get(s.id)?.points ?? []) {
            const { dLat, dLon } = errorRadiusDeg(p.errorNm, p.lat);
            pts.push({ lat: p.lat + dLat, lon: p.lon + dLon }, { lat: p.lat - dLat, lon: p.lon - dLon });
        }
    }
    return pts;
}

function currentView() {
    return S.viewMode === 'world' || !S.ranked.length ? worldView(S.centre) : S.fit;
}

function renderAll() {
    renderFeed();
    renderList();
    renderBasins();
    renderDetail();
    drawMap();
    publish();
}

function renderFeed() {
    const d = S.detail;
    const sum = feedSummary(d);
    el.pulse.dataset.status = sum.status;
    const when = Number.isFinite(d?.updatedMs) ? ` · data from ${clock(d.updatedMs)}` : '';
    el.feedText.textContent =
          sum.status === 'connecting' ? 'Contacting storm feeds…'
        : sum.status === 'live'       ? `Live${when}`
        : sum.status === 'partial'    ? `Partial coverage${when}`
        : sum.status === 'stale'      ? `Feeds down — last known${when}`
        :                               'Feeds unreachable';
    if (sum.health) {
        el.health.hidden = false;
        el.health.dataset.kind = sum.health.kind;
        const lk = sum.health.lastKnownMs != null
            ? ` Showing last known positions from ${clock(sum.health.lastKnownMs)}.` : '';
        el.health.innerHTML = `<b>${escapeHtml(sum.health.title)}</b> ${escapeHtml(sum.health.text)}${escapeHtml(lk)}`;
    } else {
        el.health.hidden = true;
        el.health.textContent = '';
    }
    el.count.textContent = sum.countLabel;
    el.foot.textContent = sum.status === 'connecting'
        ? 'Source: NOAA NHC + NASA EONET · connecting…'
        : Number.isFinite(d?.updatedMs)
            ? `Source: NOAA NHC + NASA EONET · updated ${clock(d.updatedMs)}${d.stale || sum.feedDown ? ' (no new data since)' : ''}`
            : 'Source: NOAA NHC + NASA EONET · no data received';
}

function renderList() {
    const sum = feedSummary(S.detail);
    if (!S.ranked.length) {
        el.list.innerHTML = '';
        el.empty.hidden = false;
        el.empty.textContent = sum.empty;
        el.mapEmpty.hidden = false;
        el.mapEmpty.textContent = sum.empty;
        return;
    }
    el.empty.hidden = true;
    el.mapEmpty.hidden = true;
    el.list.innerHTML = S.ranked.map(s => {
        const f = stormFacts(s);
        const press = f.pressure != null ? ` · ${f.pressure} hPa` : '';
        return `<button type="button" class="sw-card" data-id="${escapeHtml(f.id)}"
                    aria-pressed="${f.id === S.selectedId}" title="${escapeHtml(f.label)} — select to see its track">
            <div class="sw-card-r1">
                <span class="sw-badge" style="background:${f.tint}">${escapeHtml(f.code)}</span>
                <span class="sw-name">${escapeHtml(f.name)}</span>
                <span class="sw-cat">${f.category ? `Cat ${f.category}` : ''}</span>
            </div>
            <div class="sw-card-r2">${f.kt != null ? `${Math.round(f.kt)} kt · ${f.mph} mph` : 'wind unknown'}${press}</div>
            <div class="sw-bar"><i style="width:${(f.barFrac * 100).toFixed(0)}%"></i></div>
            <div class="sw-card-r3">
                <span>${escapeHtml(f.basin)} · ${escapeHtml(f.position)}</span>
                <span>${f.motionKt != null
                    ? `<span class="sw-arrow" style="transform:rotate(${f.arrowDeg}deg)">↑</span> ${f.motionDir} ${f.motionKt} kt`
                    : 'stationary'}</span>
            </div>
            <div class="sw-at" data-at="${escapeHtml(f.id)}"></div>
        </button>`;
    }).join('');
    applyScrubText();
}

function renderBasins() {
    el.basins.innerHTML = basinCoverage(S.detail).map(r => {
        const state = r.ok == null ? '<span class="sw-unk">…</span>'
            : r.ok ? `<span class="sw-ok">${r.count}</span>`
            : `<span class="sw-bad">unknown</span>${r.lastKnown ? ` <span class="sw-unk">(${r.lastKnown} last known)</span>` : ''}`;
        return `<tr data-basin="${r.basin}"><td>${escapeHtml(r.label)}</td>
            <td>${escapeHtml(r.sourceLabel)} ${r.ok === false ? '<span class="sw-bad">· down</span>' : ''}</td>
            <td class="num">${state}</td></tr>`;
    }).join('');
}

function renderDetail() {
    const s = S.ranked.find(x => x.id === S.selectedId);
    if (!s) { el.detail.hidden = true; el.detail.innerHTML = ''; return; }
    const f = stormFacts(s);
    const t0 = fixMs(s);
    const track = S.tracks.get(s.id);
    const rows = [{ hour: 0, lat: +s.lat, lon: +s.lon, errorNm: 0 }, ...(track?.points ?? [])];
    const nowRow = rows.reduce((best, r) => Math.abs(r.hour - S.hour) < Math.abs(best.hour - S.hour) ? r : best, rows[0]);
    const official = s.source === 'nhc'
        ? `<a class="sw-btn" href="https://www.nhc.noaa.gov/" target="_blank" rel="noopener">NHC official advisory ↗</a>`
        : `<a class="sw-btn" href="https://www.metoc.navy.mil/jtwc/jtwc.html" target="_blank" rel="noopener">JTWC official warning ↗</a>`;
    el.detail.hidden = false;
    el.detail.innerHTML = `
        <h2>Selected storm</h2>
        <div id="sw-detail-grid">
            <div>
                <h3><span class="sw-badge" style="background:${f.tint}">${escapeHtml(f.code)}</span>${escapeHtml(f.name)}</h3>
                <dl class="sw-facts">
                    <dt>Type</dt><dd>${escapeHtml(f.label)}${f.category ? ` · Saffir–Simpson Cat ${f.category}` : ''}</dd>
                    <dt>Sustained wind</dt><dd>${f.kt != null ? `${Math.round(f.kt)} kt · ${f.mph} mph · ${f.kmh} km/h` : 'not reported'}</dd>
                    <dt>Central pressure</dt><dd>${f.pressure != null ? `${f.pressure} hPa` : 'not reported by this source'}</dd>
                    <dt>Position</dt><dd>${escapeHtml(f.position)}</dd>
                    <dt>Basin</dt><dd>${escapeHtml(f.basin)}</dd>
                    <dt>Motion</dt><dd>${f.motionKt != null ? `toward ${f.motionDir} (${Math.round(s.movementDir)}°) at ${f.motionKt} kt` : 'stationary / unknown — no track projected'}</dd>
                    <dt>Latest fix</dt><dd>${f.lastUpdate != null ? utc(f.lastUpdate) : '—'}</dd>
                    <dt>Source</dt><dd>${escapeHtml(f.source)}</dd>
                </dl>
                <div class="sw-actions">
                    <a class="sw-btn" href="earth.html?at=${(+s.lat).toFixed(2)},${(+s.lon).toFixed(2)},3500">Show on the EarthView globe →</a>
                    ${official}
                </div>
            </div>
            <div>
                ${track ? `
                <table class="sw-table" id="sw-track-table">
                    <thead><tr><th>Ahead</th><th>Valid (UTC)</th><th>Projected centre</th><th class="num">Cone ±</th></tr></thead>
                    <tbody>${rows.map(r => `
                        <tr data-hour="${r.hour}" data-current="${r === nowRow}">
                            <td>${r.hour === 0 ? 'fix' : `+${r.hour} h`}</td>
                            <td>${Number.isFinite(t0) ? utc(t0 + r.hour * 3600e3) : '—'}</td>
                            <td>${latLon(r.lat, r.lon)}</td>
                            <td class="num">${r.hour === 0 ? '—' : `${Math.round(r.errorNm)} NM`}</td>
                        </tr>`).join('')}
                    </tbody>
                </table>
                <p class="sw-fine">Kinematic projection from the latest fix${track.recurvatureApplied ? ', with poleward recurvature' : ''}
                    — not the official forecast. Cone radii are NHC's average track errors.</p>`
                : '<p class="sw-fine">No motion vector was reported for this storm, so no track is projected.</p>'}
            </div>
        </div>`;
}

function applyScrubText() {
    const h = S.hour;
    el.readout.textContent = h === 0 ? 'now (latest fix)' : `+${h} h after each storm's latest fix`;
    el.mapSub.textContent = h === 0 ? 'positions at latest fix' : `projected +${h} h`;
    for (const c of el.chips.querySelectorAll('.sw-chip')) c.setAttribute('aria-pressed', String(+c.dataset.hour === h));
    for (const node of el.list.querySelectorAll('.sw-at')) {
        const s = S.ranked.find(x => x.id === node.dataset.at);
        if (!s || h === 0) { node.textContent = ''; continue; }
        const p = posAt(s, h);
        node.textContent = p.projected
            ? `+${h} h → ${latLon(p.lat, p.lon)} ±${Math.round(p.errorNm)} NM`
            : `+${h} h → no motion reported`;
    }
    const table = document.getElementById('sw-track-table');
    if (table) {
        const rs = [...table.querySelectorAll('tbody tr')];
        let best = rs[0];
        for (const r of rs) if (Math.abs(+r.dataset.hour - h) < Math.abs(+best.dataset.hour - h)) best = r;
        for (const r of rs) r.dataset.current = String(r === best);
    }
}

// ── map ───────────────────────────────────────────────────────────────────

const base = new Image();
base.decoding = 'async';
base.onload = () => drawMap();
base.src = 'assets/earth/day-2k.webp';

function drawMap() {
    const cv = el.canvas;
    const r = el.wrap.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const v = S.view = currentView();
    const pxPerDeg = w / v.spanLon;
    const xOfLon = (L) => (L - v.cLon) * pxPerDeg + w / 2;        // UNWRAPPED longitude
    const yOfLat = (lat) => (v.cLat - lat) * pxPerDeg + h / 2;   // 2:1 map ⇒ same px/deg

    // Base map: the image spans −180…180°, 90…−90°. Tiled ±360° to cover the wrap.
    if (base.complete && base.naturalWidth) {
        const iw = 360 * pxPerDeg, ih = 180 * pxPerDeg, y0 = yOfLat(90);
        const k0 = Math.floor((v.cLon - v.spanLon / 2 + 180) / 360);
        for (let k = k0 - 1; k <= k0 + 1; k++) {
            const x0 = xOfLon(-180 + 360 * k);
            if (x0 > w || x0 + iw < 0) continue;
            g.drawImage(base, x0, y0, iw, ih);
        }
        g.fillStyle = 'rgba(3,6,16,.40)';
        g.fillRect(0, 0, w, h);
    } else {
        g.fillStyle = '#071427'; g.fillRect(0, 0, w, h);
    }

    // Graticule (10° zoomed in, 30° at world scale) + the tropics
    const step = v.spanLon > 150 ? 30 : 10;
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(180,200,240,.12)';
    g.beginPath();
    for (let lat = -80; lat <= 80; lat += step) { const y = yOfLat(lat); g.moveTo(0, y); g.lineTo(w, y); }
    const lonA = Math.ceil((v.cLon - v.spanLon / 2) / step) * step;
    for (let L = lonA; L <= v.cLon + v.spanLon / 2; L += step) { const x = xOfLon(L); g.moveTo(x, 0); g.lineTo(x, h); }
    g.stroke();
    g.setLineDash([3, 5]);
    g.strokeStyle = 'rgba(255,190,120,.22)';
    g.beginPath();
    for (const lat of [23.44, -23.44]) { const y = yOfLat(lat); g.moveTo(0, y); g.lineTo(w, y); }
    g.stroke();
    g.setLineDash([]);
    if (step === 10) {   // degree labels when zoomed, so a fitted map can still be read
        g.font = '10px system-ui, sans-serif'; g.fillStyle = 'rgba(200,210,235,.55)'; g.textBaseline = 'top';
        for (let L = lonA; L <= v.cLon + v.spanLon / 2; L += step * 2) {
            const W = wrapLon(L, 0); g.fillText(`${Math.abs(W)}°${W === 0 || Math.abs(W) === 180 ? '' : W > 0 ? 'E' : 'W'}`, xOfLon(L) + 3, 3);
        }
        g.textBaseline = 'alphabetic';
        for (let lat = -80; lat <= 80; lat += step * 2) {
            g.fillText(`${Math.abs(lat)}°${lat === 0 ? '' : lat > 0 ? 'N' : 'S'}`, 3, yOfLat(lat) - 3);
        }
    }
    const c = v;

    S.markers = [];
    const sel = S.selectedId;
    // Draw unselected first so the selected storm sits on top.
    const order = [...S.ranked].sort((a, b) => (a.id === sel) - (b.id === sel));
    for (const s of order) drawStorm(g, s, w, h, c, s.id === sel, !!sel && s.id !== sel);
}

function segmentsOK(a, b, w) { return Math.abs(a.x - b.x) < w / 2; }

function drawStorm(g, s, w, h, c, selected, dimmed) {
    const f = stormFacts(s);
    const track = S.tracks.get(s.id);
    const alpha = dimmed ? 0.45 : 1;

    if (track) {
        // Cone: one path of error ellipses every CONE_STEP_H, filled ONCE.
        g.beginPath();
        for (let hr = CONE_STEP_H; hr <= MAX_H; hr += CONE_STEP_H) {
            const p = interpolateTrackAtHour({ storm: s, track, hour: hr });
            if (!p || !(p.errorNm > 0)) continue;
            const { dLat, dLon } = errorRadiusDeg(p.errorNm, p.lat);
            const q = projectView(p.lat, p.lon, w, h, c);
            const rx = dLon * (w / c.spanLon), ry = dLat * (w / c.spanLon);
            g.moveTo(q.x + rx, q.y);
            g.ellipse(q.x, q.y, rx, ry, 0, 0, Math.PI * 2);
        }
        g.fillStyle = selected ? 'rgba(255,150,70,.26)' : `rgba(255,170,90,${0.13 * alpha})`;
        g.fill('nonzero');

        // Centre line
        const pts = [{ lat: +s.lat, lon: +s.lon }, ...track.points].map(p => projectView(p.lat, p.lon, w, h, c));
        g.setLineDash([5, 4]);
        g.lineWidth = selected ? 2 : 1.3;
        g.strokeStyle = selected ? 'rgba(255,214,170,.95)' : `rgba(255,200,150,${0.7 * alpha})`;
        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
            if (segmentsOK(pts[i - 1], pts[i], w)) g.lineTo(pts[i].x, pts[i].y);
            else g.moveTo(pts[i].x, pts[i].y);
        }
        g.stroke();
        g.setLineDash([]);
        // Day ticks
        g.fillStyle = `rgba(255,220,190,${0.85 * alpha})`;
        for (const p of track.points) {
            if (p.hour % 24) continue;
            const q = projectView(p.lat, p.lon, w, h, c);
            g.beginPath(); g.arc(q.x, q.y, 2, 0, Math.PI * 2); g.fill();
        }
    }

    // Now position: tinted disc sized by intensity
    const q0 = projectView(+s.lat, +s.lon, w, h, c);
    const rad = 5 + 6 * f.barFrac;
    g.globalAlpha = alpha;
    g.beginPath(); g.arc(q0.x, q0.y, rad + (selected ? 4 : 2), 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,.5)'; g.fill();
    g.beginPath(); g.arc(q0.x, q0.y, rad, 0, Math.PI * 2);
    g.fillStyle = f.tint; g.fill();
    g.lineWidth = selected ? 2.5 : 1.5; g.strokeStyle = '#fff'; g.stroke();
    S.markers.push({ id: s.id, x: q0.x, y: q0.y });

    // Scrubbed position: hollow ring
    if (S.hour > 0 && track) {
        const p = posAt(s, S.hour);
        const q = projectView(p.lat, p.lon, w, h, c);
        g.beginPath(); g.arc(q.x, q.y, rad * 0.8, 0, Math.PI * 2);
        g.lineWidth = 2.5; g.strokeStyle = f.tint; g.stroke();
        g.lineWidth = 1; g.strokeStyle = '#fff'; g.stroke();
        S.markers.push({ id: s.id, x: q.x, y: q.y });
    }

    // Label
    g.font = `${selected ? 700 : 600} 12px system-ui, sans-serif`;
    g.textBaseline = 'middle';
    const label = f.name.replace(/\b\w/g, m => m.toUpperCase()) + (f.category ? ` · Cat ${f.category}` : '');
    const lx = Math.min(w - g.measureText(label).width - 4, q0.x + rad + 6);
    g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(label, lx, q0.y - rad - 4);
    g.fillStyle = selected ? '#fff3e6' : '#ffe2c8'; g.fillText(label, lx, q0.y - rad - 4);
    g.globalAlpha = 1;
}

function pick(ev) {
    const r = el.canvas.getBoundingClientRect();
    const x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = null, bd = PICK_PX;
    for (const m of S.markers) {
        const d = Math.hypot(m.x - x, m.y - y);
        if (d < bd) { bd = d; best = m; }
    }
    return { m: best, x, y };
}

// ── interaction ───────────────────────────────────────────────────────────

function select(id, { scroll = false } = {}) {
    S.selectedId = id && S.ranked.some(s => s.id === id) ? id : null;
    const u = new URL(location.href);
    if (S.selectedId) u.searchParams.set('storm', S.selectedId); else u.searchParams.delete('storm');
    history.replaceState(null, '', u);
    for (const c of el.list.querySelectorAll('.sw-card')) c.setAttribute('aria-pressed', String(c.dataset.id === S.selectedId));
    renderDetail();
    applyScrubText();
    drawMap();
    publish();
    if (scroll && S.selectedId) el.detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function setHour(h) {
    S.hour = Math.max(0, Math.min(MAX_H, Math.round(+h || 0)));
    el.range.value = String(S.hour);
    applyScrubText();
    drawMap();
    publish();
}

function stopPlay() {
    if (S.playing) cancelAnimationFrame(S.playing.raf);
    S.playing = null;
    el.play.textContent = '▶'; el.play.setAttribute('aria-label', 'Play');
}
function startPlay() {
    const from = S.hour >= MAX_H ? 0 : S.hour;
    const t0 = performance.now() - (from / MAX_H) * PLAY_MS;
    el.play.textContent = '❚❚'; el.play.setAttribute('aria-label', 'Pause');
    const step = (t) => {
        const hr = Math.min(MAX_H, ((t - t0) / PLAY_MS) * MAX_H);
        setHour(hr);
        if (hr >= MAX_H) { stopPlay(); return; }
        S.playing = { raf: requestAnimationFrame(step) };
    };
    S.playing = { raf: requestAnimationFrame(step) };
}

function setViewMode(mode) {
    S.viewMode = mode === 'world' ? 'world' : 'fit';
    for (const b of el.viewBtns) b.setAttribute('aria-pressed', String(b.dataset.view === S.viewMode));
    drawMap(); publish();
}
for (const b of el.viewBtns) b.addEventListener('click', () => setViewMode(b.dataset.view));

el.play.addEventListener('click', () => (S.playing ? stopPlay() : startPlay()));
el.range.addEventListener('input', () => { stopPlay(); setHour(el.range.value); });
el.chips.addEventListener('click', (ev) => {
    const b = ev.target.closest('.sw-chip'); if (!b) return;
    stopPlay(); setHour(+b.dataset.hour);
});
el.list.addEventListener('click', (ev) => {
    const card = ev.target.closest('.sw-card'); if (!card) return;
    select(card.dataset.id === S.selectedId ? null : card.dataset.id, { scroll: true });
});
el.canvas.addEventListener('pointermove', (ev) => {
    const { m, x, y } = pick(ev);
    el.canvas.style.cursor = m ? 'pointer' : 'crosshair';
    if (!m) { el.tip.hidden = true; return; }
    const s = S.ranked.find(z => z.id === m.id);
    const f = stormFacts(s);
    el.tip.textContent = `${f.label} ${f.name.replace(/\b\w/g, c => c.toUpperCase())} · ${f.kt != null ? `${Math.round(f.kt)} kt` : '—'}`;
    el.tip.hidden = false;
    const tw = el.tip.offsetWidth;
    el.tip.style.left = `${Math.max(4, Math.min(el.wrap.clientWidth - tw - 4, x + 12))}px`;
    el.tip.style.top = `${Math.max(4, y - 30)}px`;
});
el.canvas.addEventListener('pointerleave', () => { el.tip.hidden = true; });
el.canvas.addEventListener('click', (ev) => {
    const { m } = pick(ev);
    select(m ? m.id : null, { scroll: !!m });
});

new ResizeObserver(() => drawMap()).observe(el.wrap);

// Saffir–Simpson legend (from the model's cut-offs — never retyped)
el.ss.innerHTML = saffirSimpsonRows().map(r =>
    `<tr><td>Category ${r.category}</td><td class="num">${r.upperKt != null ? `${r.kt}–${r.upperKt}` : `${r.kt}+`}</td>`
    + `<td class="num">${r.mph}${r.upperKt != null ? '' : '+'}</td></tr>`).join('');

function publish() {
    window.__stormWatch = {
        detail: S.detail, ranked: S.ranked, selectedId: S.selectedId, hour: S.hour,
        markers: S.markers, view: S.view, viewMode: S.viewMode, select, setHour, setViewMode,
    };
}

// ── boot ──────────────────────────────────────────────────────────────────

window.addEventListener('storm-update', onUpdate);
const feed = new StormFeed().start();
el.refresh.addEventListener('click', () => {
    el.refresh.disabled = true;
    feed.refresh().finally(() => { el.refresh.disabled = false; });
});
renderAll();

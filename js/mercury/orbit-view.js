/**
 * orbit-view.js — the page's "In orbit" section (plan M6). Draws js/mercury/spacecraft.js's
 * numbers on the baked Horizons tracks and computes no physics of its own: a ground-track
 * map on MESSENGER's own brightness map (the albedo the globe wears), the readouts at one
 * instant, one orbit's altitude and planet load, and the whole track's eclipse seasons.
 *
 * The planet's infrared comes from the page's ground temperature (`tempAt`, the heat-flow
 * field once the worker has it); until then the load panel says it is waiting.
 * A map tap (pointerup within 6 px / 700 ms on event.timeStamp) offers the point as the site.
 */
import * as SC from './spacecraft.js';
import { subsolarPoint, mercuryState, SOLAR_CONSTANT_1AU } from './orbit.js';
import { drawCraftOrbitChart, drawCraftSeasonChart, SERIES } from './charts.js';

const DEG = Math.PI / 180;
const PROFILE_MAX = 140;                        // samples per orbit for the load panel
const FLUX_RES = { nPsi: 28, nPhi: 56 };        // ≤ 0.3 % of the full-resolution integral (gate)
const fmtUtc = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

export function mountCraft({ base, badge, gunzip, tip, tempAt, onPick, onTrack, onLayer }) {
    const $ = (id) => document.getElementById(id);
    const st = { index: null, id: null, track: null, passes: null, t: null, cache: new Map(), img: null,
                 error: null, loading: false, playing: false, profileKey: null, profile: null, fluxPending: false };
    const status = $('mc-craft-status');

    async function load() {
        if (st.loading || st.index) return;
        st.loading = true; status.textContent = 'Loading the spacecraft trajectories…';
        try {
            st.index = await (await fetch(base + 'orbits.json')).json();
            buildPicker();
            const img = new Image(); img.src = base + 'albedo-10ppd.jpg';
            img.onload = () => { st.img = img; drawMap(); };
            const now = Date.now();
            const mpo = st.index.tracks.find(t => t.id === 'mpo');
            await choose(mpo ? 'mpo' : st.index.tracks[0].id, now);
        } catch (err) {
            st.error = String(err.message || err);
            status.textContent = `The trajectories could not be loaded (${st.error}).`;
        }
        st.loading = false;
    }

    async function getTrack(id) {
        if (st.cache.has(id)) return st.cache.get(id);
        const t = st.index.tracks.find(x => x.id === id);
        const r = await fetch(base + t.file); if (!r.ok) throw new Error(`${t.file}: HTTP ${r.status}`);
        const track = SC.unpackTrack({ t0Jd: t.t0Jd, stepS: st.index.stepS, n: t.n }, await gunzip(await r.arrayBuffer()));
        const [a, b] = SC.trackSpanMs(track);
        const passes = SC.orbitPasses(track, a, b, { stepS: 60 }).passes;
        const v = { meta: t, track, span: [a, b], passes };
        st.cache.set(id, v);
        return v;
    }

    function buildPicker() {
        const box = $('mc-craft-pick'); box.innerHTML = '';
        for (const t of st.index.tracks) {
            const b = document.createElement('button');
            b.dataset.craft = t.id; b.textContent = t.label; b.setAttribute('aria-pressed', 'false');
            b.addEventListener('click', () => choose(t.id));
            box.appendChild(b);
        }
    }

    async function choose(id, want = null) {
        status.textContent = 'Loading the trajectory…';
        const v = await getTrack(id);
        st.id = id; st.track = v.track; st.passes = v.passes; st.span = v.span; st.meta = v.meta;
        for (const b of document.querySelectorAll('[data-craft]')) b.setAttribute('aria-pressed', String(b.dataset.craft === id));
        const sl = $('mc-craft-time');
        sl.min = String(v.span[0]); sl.max = String(v.span[1]); sl.step = '60000';
        const now = Date.now();
        const nowIn = now >= v.span[0] && now <= v.span[1];
        $('mc-craft-now').disabled = !nowIn;
        const t = want != null && want >= v.span[0] && want <= v.span[1] ? want : (v.passes[0]?.periMs ?? v.span[0]);
        st.profileKey = null;
        setTime(t);
        drawSeason();
        renderStatus();
    }

    function renderStatus() {
        const m = st.meta, idx = st.index;
        status.innerHTML = `${m.label}: JPL Horizons trajectory (${m.command}), Horizons solution revised ${m.horizonsRevised}, baked ${idx.fetched} at a 5-minute step and interpolated between (≤ 0.32 km, measured against Horizons' 1-minute rows) ${badge(m.id === 'mpo' ? 'modelled' : 'measured')}. ${m.note} Span ${fmtUtc(st.span[0])} → ${fmtUtc(st.span[1])}; ${st.passes.length} orbits.`;
    }

    function setTime(t) {
        st.t = Math.min(st.span[1], Math.max(st.span[0], t));
        $('mc-craft-time').value = String(st.t);
        $('mc-craft-when').textContent = fmtUtc(st.t);
        renderReadout();
        drawMap();
        drawProfile();
        if (st.season) st.season.now(st.t);
    }

    function current() {
        const jd = SC.jdTdbFromMs(st.t);
        const s = SC.stateAtJd(st.track, jd);
        if (!s) return null;
        const sun = SC.sunFromMercuryKm(st.t);
        return { jd, s, sun, bp: SC.bodyPoint(s.r, jd), el: SC.elements(s.r, s.v), lit: SC.illumination(s.r, sun),
                 beta: SC.betaDeg(s.r, s.v, sun), pass: SC.passAt(st.passes, st.t) };
    }

    function flux(c) {
        const T = tempAt && tempAt(st.t);
        if (!T) return null;
        const sunBody = SC.toBody(c.sun, c.jd);
        return SC.planetFlux(c.bp.body, sunBody, T.at, FLUX_RES);
    }

    function renderReadout() {
        const c = current(); if (!c) return;
        const dl = $('mc-kv-craft');
        const rows = [];
        const posKind = st.meta.id === 'mpo' ? 'modelled' : 'measured';
        rows.push(['Altitude', `${c.bp.altKm.toFixed(1)} km`, posKind, 'above the 2439.4 km sphere']);
        rows.push(['Over', `${c.bp.latDeg.toFixed(2)}°, ${c.bp.lonEastDeg.toFixed(2)}° E`, 'derived', 'the point straight below, planetocentric']);
        rows.push(['Speed', `${Math.hypot(...c.s.v).toFixed(3)} km/s`, posKind, '']);
        rows.push(['Sunlight on the spacecraft', c.lit >= 1 ? 'full Sun' : c.lit <= 0 ? 'in Mercury\u2019s shadow' : `${Math.round(c.lit * 100)} % of the Sun's disc`, 'derived', `${Math.round(c.lit * SOLAR_CONSTANT_1AU / (mercuryState(st.t).rAU ** 2))} W/m² of direct sunlight`]);
        rows.push(['β (Sun above the orbit plane)', `${c.beta.toFixed(1)}°`, 'derived', 'eclipses only happen when |β| is small enough']);
        if (c.el.periAltKm != null) rows.push(['Orbit (osculating)', `${c.el.periAltKm.toFixed(0)} × ${c.el.apoAltKm.toFixed(0)} km, ${c.el.periodH.toFixed(3)} h, i ${c.el.iDeg.toFixed(1)}°`, 'derived', `periapsis over ${c.el.periLatDeg.toFixed(1)}° latitude; two-body elements about Mercury's equator`]);
        if (c.pass) rows.push(['This orbit', `${c.pass.eclipseMin.toFixed(0)} min in shadow`, 'derived', c.pass.penumbraMin ? `${c.pass.penumbraMin.toFixed(1)} min of it partial` : 'no eclipse']);
        const f = flux(c);
        if (f) rows.push(['Planet on a nadir-facing plate', `${f.irWm2.toFixed(0)} W/m² infrared + ${f.albedoWm2.toFixed(0)} W/m² reflected`, 'modelled', `${tempAt(st.t).label}; view factor ${(f.viewFactor).toFixed(3)}`]);
        else rows.push(['Planet on a nadir-facing plate', 'waiting for the ground temperature', 'modelled', '']);
        dl.innerHTML = rows.map(([k, v, kind, note]) => `<dt>${k}${note ? `<small>${note}</small>` : ''}</dt><dd>${v} ${badge(kind)}</dd>`).join('');
    }

    // ── the ground-track map ──────────────────────────────────────────────────────────
    const map = $('mc-craft-map');
    function mapXY(lat, lon, w, h) { return [((lon + 540) % 360) / 360 * w, (90 - lat) / 180 * h]; }
    function drawMap() {
        if (!st.track || !map) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = map.clientWidth || 720, h = Math.round(w / 2);
        map.width = Math.round(w * dpr); map.height = Math.round(h * dpr); map.style.height = h + 'px';
        const g = map.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = '#0b0e15'; g.fillRect(0, 0, w, h);
        if (st.img) g.drawImage(st.img, 0, 0, w, h);
        // night side at this instant (the page's IAU subsolar point; the disc's half-light terminator)
        const ss = subsolarPoint(st.t);
        const s = [Math.cos(ss.latDeg * DEG) * Math.cos(ss.lonEastDeg * DEG), Math.cos(ss.latDeg * DEG) * Math.sin(ss.lonEastDeg * DEG), Math.sin(ss.latDeg * DEG)];
        const nx = 360, ny = 180;
        if (!st.mask) { st.mask = document.createElement('canvas'); st.mask.width = nx; st.mask.height = ny; }
        const mg = st.mask.getContext('2d'), id = mg.createImageData(nx, ny);
        for (let j = 0; j < ny; j++) {
            const lat = (90 - (j + 0.5) * 180 / ny) * DEG, cl = Math.cos(lat), sl = Math.sin(lat);
            for (let i = 0; i < nx; i++) {
                const lon = (-180 + (i + 0.5) * 360 / nx) * DEG;
                const cz = cl * Math.cos(lon) * s[0] + cl * Math.sin(lon) * s[1] + sl * s[2];
                const k = 4 * (j * nx + i);
                id.data[k] = 4; id.data[k + 1] = 8; id.data[k + 2] = 24;
                id.data[k + 3] = Math.round(140 * Math.min(1, Math.max(0, 0.5 - cz * 30)));   // ~2° soft edge
            }
        }
        mg.putImageData(id, 0, 0);
        g.imageSmoothingEnabled = true; g.drawImage(st.mask, 0, 0, w, h);
        // graticule
        g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1;
        for (let lon = -150; lon < 180; lon += 30) { const [x] = mapXY(0, lon, w, h); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
        for (let lat = -60; lat <= 60; lat += 30) { const [, y] = mapXY(lat, 0, w, h); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
        // ground track: one orbit before to one after, coloured by sunlight; the past dimmer
        const P = SC.passAt(st.passes, st.t);
        const period = (P ? P.periodH : 2) * 3.6e6;
        const t0 = st.t - period, t1 = st.t + period;
        let sun = SC.sunFromMercuryKm(st.t);
        const step = Math.max(20000, period / 400);
        let prev = null;
        const trk = { pts: [], lit: [], past: [] };
        for (let t = t0; t <= t1; t += step) {
            const jd = SC.jdTdbFromMs(t), s1 = SC.stateAtJd(st.track, jd);
            if (!s1) { prev = null; continue; }
            const bp = SC.bodyPoint(s1.r, jd), lit = SC.illumination(s1.r, sun);
            trk.pts.push(bp.body); trk.lit.push(lit); trk.past.push(t < st.t);
            const [x, y] = mapXY(bp.latDeg, bp.lonEastDeg, w, h);
            if (prev && Math.abs(x - prev[0]) < w / 2) {
                g.strokeStyle = lit >= 0.5 ? SERIES.orange : SERIES.blue;
                g.globalAlpha = t < st.t ? 0.45 : 1;
                g.lineWidth = bp.altKm < 2000 ? 2.4 : 1.4;
                g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(x, y); g.stroke();
            }
            prev = [x, y];
        }
        g.globalAlpha = 1;
        // the spacecraft and the horizon it sees (the visible cap's edge)
        const c = current();
        if (onTrack) onTrack(c ? { ...trk, marker: c.bp.body } : null);
        if (c) {
            const [x, y] = mapXY(c.bp.latDeg, c.bp.lonEastDeg, w, h);
            const capDeg = Math.acos(SC.R_KM / (SC.R_KM + c.bp.altKm)) / DEG;
            g.strokeStyle = 'rgba(255,255,255,0.55)'; g.setLineDash([3, 3]); g.lineWidth = 1; g.beginPath();
            let px = null;
            for (let k = 0; k <= 180; k++) {
                const az = k * 2 * DEG, la = c.bp.latDeg * DEG, lo = c.bp.lonEastDeg * DEG, d = capDeg * DEG;
                const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(az));
                const lon2 = lo + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
                const [qx, qy] = mapXY(lat2 / DEG, ((lon2 / DEG) % 360 + 540) % 360 - 180, w, h);
                if (px == null || Math.abs(qx - px) > w / 2) g.moveTo(qx, qy); else g.lineTo(qx, qy);
                px = qx;
            }
            g.stroke(); g.setLineDash([]);
            g.fillStyle = '#fff'; g.strokeStyle = '#0b0e15'; g.lineWidth = 2;
            g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill(); g.stroke();
        }
        if (P) {
            const jd = SC.jdTdbFromMs(P.periMs), sp = SC.stateAtJd(st.track, jd);
            if (sp) { const bp = SC.bodyPoint(sp.r, jd); const [x, y] = mapXY(bp.latDeg, bp.lonEastDeg, w, h);
                g.fillStyle = SERIES.aqua; g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y + 4); g.lineTo(x - 5, y + 4); g.closePath(); g.fill(); }
        }
    }
    let down = null;
    map?.addEventListener('pointerdown', (ev) => { down = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp }; });
    map?.addEventListener('pointerup', (ev) => {
        if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 6 || ev.timeStamp - down.t > 700) { down = null; return; }
        down = null;
        const r = map.getBoundingClientRect();
        const lon = (ev.clientX - r.left) / r.width * 360 - 180, lat = 90 - (ev.clientY - r.top) / r.height * 180;
        if (onPick) onPick(lat, lon);
    });

    // ── one orbit ────────────────────────────────────────────────────────────────────
    function drawProfile() {
        const P = SC.passAt(st.passes, st.t);
        const cv = $('mc-craft-orbit'); if (!cv) return;
        if (!P) { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); return; }
        const T = tempAt && tempAt(P.periMs);
        const key = `${st.id}:${P.periMs}:${T ? T.label : '-'}`;
        if (st.profileKey !== key) {
            const dur = P.periodH * 3.6e6, n = Math.min(PROFILE_MAX, Math.max(40, Math.round(dur / 60000)));
            const tMin = [], altKm = [], lit = [], ir = T ? [] : null, alb = T ? [] : null;
            const sun = SC.sunFromMercuryKm(P.periMs);
            for (let k = 0; k <= n; k++) {
                const t = P.periMs + dur * k / n, jd = SC.jdTdbFromMs(t), s = SC.stateAtJd(st.track, jd);
                if (!s) break;
                const bp = SC.bodyPoint(s.r, jd);
                tMin.push(dur * k / n / 60000); altKm.push(bp.altKm); lit.push(SC.illumination(s.r, sun));
                if (T) { const f = SC.planetFlux(bp.body, SC.toBody(sun, jd), T.at, FLUX_RES); ir.push(f.irWm2); alb.push(f.albedoWm2); }
            }
            st.profile = { tMin, altKm, lit, irWm2: ir, albWm2: alb };
            st.profileKey = key;
        }
        drawCraftOrbitChart(cv, tip, { ...st.profile, nowMin: (st.t - P.periMs) / 60000 });
    }

    function drawSeason() {
        const cv = $('mc-craft-season'); if (!cv) return;
        const draw = drawCraftSeasonChart(cv, tip, { passes: st.passes, nowMs: st.t });
        st.season = draw && { now: (t) => { draw.nowMs = t; drawCraftSeasonChart(cv, tip, { passes: st.passes, nowMs: t }); } };
        cv.onclick = (ev) => {
            if (!draw || !draw.box) return;
            const r = cv.getBoundingClientRect(), px = ev.clientX - r.left;
            if (px < draw.box.x0 || px > draw.box.x1) return;
            setTime(draw.nearest(draw.tinv(px)).periMs);
        };
    }

    // ── controls ─────────────────────────────────────────────────────────────────────
    let raf = 0;
    $('mc-craft-time')?.addEventListener('input', (e) => { if (st.track) setTime(Number(e.target.value)); });
    $('mc-craft-3d')?.addEventListener('change', (e) => { if (onLayer) onLayer(e.target.checked); });
    $('mc-craft-now')?.addEventListener('click', () => { if (st.track) setTime(Date.now()); });
    $('mc-craft-play')?.addEventListener('click', (e) => {
        if (!st.track) return;
        st.playing = !st.playing; e.currentTarget.setAttribute('aria-pressed', String(st.playing));
        e.currentTarget.textContent = st.playing ? '❚❚ Pause' : '▶ Play';
        let last = performance.now();
        const tick = (now) => {
            if (!st.playing) return;
            const P = SC.passAt(st.passes, st.t);
            const rate = (P ? P.periodH * 3.6e6 : 7.2e6) / 20000;        // one orbit in 20 s
            setTime(st.t + (now - last) * rate); last = now;
            if (st.t >= st.span[1]) { st.playing = false; e.currentTarget.setAttribute('aria-pressed', 'false'); e.currentTarget.textContent = '▶ Play'; return; }
            raf = requestAnimationFrame(tick);
        };
        if (st.playing) raf = requestAnimationFrame(tick); else cancelAnimationFrame(raf);
    });
    window.addEventListener('resize', () => { if (st.track) { drawMap(); drawProfile(); drawSeason(); } });

    const sec = $('mc-craft-sec');
    if (sec && 'IntersectionObserver' in window) {
        const io = new IntersectionObserver((es) => { if (es.some(e => e.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: '600px' });
        io.observe(sec);
    } else load();

    return {
        load, choose, setTime,
        refresh() { if (st.track) { st.profileKey = null; renderReadout(); drawProfile(); } },
        get state() { return { id: st.id, t: st.t, span: st.span, passes: st.passes ? st.passes.length : 0, loaded: !!st.track,
                               profileFlux: !!(st.profile && st.profile.irWm2), error: st.error }; },
        current,
    };
}

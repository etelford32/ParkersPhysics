/**
 * ship-view.js — sea-floor.html's "The ship instrument" panel (SEA_FLOOR_EARTH_PLAN.md S4).
 * A RENDERER: the soundings are a real NCEI cruise baked by scripts/build-seafloor-multibeam.py; every
 * number is js/seafloor/swath.js's (decode, residuals, replay, ray tracing, absorption, the swath
 * model). It computes no physics of its own.
 */
import { decodeMultibeam, residuals, replayIndex, pingAt, fanNear, paintedAreaKm2, sonarKHz, rayFan, straightRayError,
    swathModel, columnAbsorption, SOURCES } from './swath.js';
import { DEPTH_RAMP } from './page-model.js';

const BASE = 'data/seafloor/';
const D2R = Math.PI / 180, CELL_M = 6371008.8 * D2R / 240;
const BG = [16, 22, 34];
const REPLAY_S = 40;   // wall seconds for a whole survey at 1×

async function gunzip(buf) {
    const u8 = new Uint8Array(buf);
    if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export function mountShip({ $, esc, fmt, column }) {
    const S = { index: null, cache: new Map(), id: null, seq: 0, failed: false, mb: null, rp: null, img: null, painted: 0, frac: 0, playing: false, last: 0, model: null };
    const ready = fetch(BASE + 'multibeam-index.json').then((r) => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
        .then((i) => { S.index = i; renderWorld(); }, (e) => { S.failed = true; $('sf-ship-world').textContent = 'The ship soundings could not be loaded, so nothing is shown here. Nothing is substituted.'; console.warn('ship:', e.message); });

    $('sf-ship-play').addEventListener('click', () => { if (!S.mb) return; if (S.frac >= 1) setFrac(0); S.playing = !S.playing; S.last = 0; syncPlay(); if (S.playing) requestAnimationFrame(tick); });
    $('sf-ship-t').addEventListener('input', (e) => { S.playing = false; syncPlay(); setFrac(+e.target.value / 1000); });

    function renderWorld() {
        const s = S.index.sites, files = s.reduce((a, r) => a + r.files.filter((f) => f.accepted).length, 0);
        const beams = s.reduce((a, r) => a + r.beams_good, 0);
        $('sf-ship-world').innerHTML = `Real soundings from ${s.length} research cruises in NOAA's multibeam archive: <b>${files.toLocaleString('en-US')} swath files</b> and <b>${(beams / 1e6).toFixed(1)} million</b> good beams. `
            + `Every file was decoded by us and checked against MB-System's own summary of it (beam counts exactly, depth limits, both swath edges of every ping), or it was refused.`;
    }
    function syncPlay() { $('sf-ship-play').textContent = S.playing ? 'Pause' : 'Replay the survey'; $('sf-ship-play').setAttribute('aria-pressed', S.playing); }

    async function show(id) {
        const seq = ++S.seq; S.id = id; S.playing = false; syncPlay();
        await ready;
        if (seq !== S.seq || S.failed) return;
        const meta = id && S.index.sites.find((s) => s.id === id);
        $('sf-ship-panel').dataset.state = meta ? 'site' : 'none';
        if (!meta) {
            S.mb = null;
            const skip = id && S.index.skipped.find((s) => s.id === id);
            $('sf-ship-sub').textContent = 'no cruise decoded here';
            $('sf-ship-site').innerHTML = skip ? `No ship file for this site: ${esc(skip.reason)}.` : 'Real ship soundings are baked for the named sites. Pick one in the table or on the globe.';
            for (const c of ['sf-ship-map', 'sf-ship-track']) { const cv = $(c); cv.width = 1; cv.height = 1; delete cv.dataset.drawn; }
            $('sf-ship-fan').innerHTML = ''; $('sf-ship-swath').innerHTML = ''; $('sf-ship-read').innerHTML = ''; $('sf-ship-res').innerHTML = '';
            return;
        }
        let mb = S.cache.get(id);
        if (!mb) {
            try { mb = decodeMultibeam(meta, await gunzip(await (await fetch(BASE + meta.file)).arrayBuffer())); S.cache.set(id, mb); }
            catch (e) { if (seq === S.seq) $('sf-ship-site').textContent = 'This site\'s ship soundings could not be loaded.'; return; }
        }
        if (seq !== S.seq) return;
        S.mb = mb; S.rp = replayIndex(mb); S.model = null;
        const k = sonarKHz(meta);
        $('sf-ship-sub').textContent = `${meta.cruise} · R/V ${meta.ship} · ${meta.start ? meta.start.slice(0, 4) : ''}${k ? ` · ${k.name.toUpperCase()} at ${k.kHz} kHz` : ''}`;
        // the canvas is the survey's own bounding box (plus a margin), not the whole site window
        let i0 = mb.nx, i1 = 0, j0 = mb.ny, j1 = 0;
        for (let k = 0; k < mb.cells.n; k++) { const I = mb.cells.idx[k] % mb.nx, J = Math.floor(mb.cells.idx[k] / mb.nx); if (I < i0) i0 = I; if (I > i1) i1 = I; if (J < j0) j0 = J; if (J > j1) j1 = J; }
        const pad = Math.max(12, Math.round(0.04 * Math.max(i1 - i0, j1 - j0)));
        i0 = Math.max(0, i0 - pad); j0 = Math.max(0, j0 - pad); i1 = Math.min(mb.nx - 1, i1 + pad); j1 = Math.min(mb.ny - 1, j1 + pad);
        S.box = { i0, j0, w: i1 - i0 + 1, h: j1 - j0 + 1 };
        // colour: the page's depth ramp stretched over THIS survey's 2–98 % depth range (a deep survey
        // otherwise reads as one blue); the key says so
        const ds = Array.from(mb.cells.depth).sort((a, b) => a - b);
        S.lo = ds[Math.floor(0.02 * (ds.length - 1))]; S.hi = Math.max(S.lo + 50, ds[Math.floor(0.98 * (ds.length - 1))]);
        $('sf-ship-key').innerHTML = `<span class="sf-ramp">${fmt.m(S.lo)} <canvas id="sf-ship-ramp" width="140" height="8"></canvas> ${fmt.m(S.hi)} deep</span><span><small>colour stretched over this survey; white line = the ship's track, gold = its swath now</small></span>`;
        { const rc = $('sf-ship-ramp').getContext('2d'); for (let x = 0; x < 140; x++) { const c = ramp(x / 139); rc.fillStyle = `rgb(${c})`; rc.fillRect(x, 0, 1, 8); } }
        const base = $('sf-ship-map'), over = $('sf-ship-track');
        base.width = over.width = S.box.w; base.height = over.height = S.box.h;
        S.img = base.getContext('2d').createImageData(S.box.w, S.box.h); S.painted = 0; clearImg();
        renderResiduals(meta, mb); renderSwath(meta, mb, k);
        setFrac(1);
        base.dataset.drawn = '1';
        window.__seaFloorShip = { id, cells: mb.cells.n, pings: mb.pings.n, residual: residuals(mb), model: S.model };
    }

    function ramp(t) {
        const R = DEPTH_RAMP, x = Math.max(0, Math.min(1, t)) * (R.length - 1), i = Math.min(R.length - 2, Math.floor(x)), f = x - i, a = R[i], b = R[i + 1];
        const ca = a[1], cb = b[1];
        return [0, 1, 2].map((q) => Math.round(ca[q] + (cb[q] - ca[q]) * f));
    }
    function clearImg() { const d = S.img.data; for (let p = 0; p < d.length; p += 4) { d[p] = BG[0]; d[p + 1] = BG[1]; d[p + 2] = BG[2]; d[p + 3] = 255; } }

    function setFrac(f) {
        const mb = S.mb; if (!mb) return;
        S.frac = Math.max(0, Math.min(1, f)); $('sf-ship-t').value = Math.round(S.frac * 1000);
        const p = pingAt(mb, S.frac), upto = S.frac >= 1 ? mb.cells.n : S.rp.paintedBy(p.ord);
        if (upto < S.painted) { clearImg(); S.painted = 0; }
        const d = S.img.data, C = mb.cells, order = S.rp.order;
        for (let q = S.painted; q < upto; q++) {
            const k = order[q], c = ramp((C.depth[k] - S.lo) / (S.hi - S.lo)), I = C.idx[k] % mb.nx - S.box.i0, J = Math.floor(C.idx[k] / mb.nx) - S.box.j0, o = 4 * (J * S.box.w + I);
            d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2];
        }
        S.painted = upto;
        $('sf-ship-map').getContext('2d').putImageData(S.img, 0, 0);
        drawTrack(p); renderPing(p, upto);
    }

    function px(lat, lon) { const mb = S.mb; return [((lon - mb.west) % 360 + 360) % 360 * 240 - S.box.i0, (mb.north - lat) * 240 - S.box.j0]; }
    function drawTrack(p) {
        const mb = S.mb, cv = $('sf-ship-track'), g = cv.getContext('2d'), P = mb.pings;
        g.clearRect(0, 0, cv.width, cv.height);
        const lw = Math.max(1.5, S.box.w / 500);
        g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = lw; g.beginPath();
        let prev = null;
        for (let i = 0; i <= p.i; i++) {
            const [x, y] = px(P.lat[i] / 1e6, P.lon[i] / 1e6);
            if (prev && Math.hypot(x - prev[0], y - prev[1]) > 60) g.moveTo(x, y); else if (!prev) g.moveTo(x, y); else g.lineTo(x, y);
            prev = [x, y];
        }
        g.stroke();
        // the swath at this ping: from the port edge to the starboard edge, across the heading
        const [x0, y0] = px(p.lat, p.lon), h = p.heading * D2R, mLon = CELL_M * Math.cos(p.lat * D2R);
        const edge = (a) => [x0 + a * Math.cos(h) / mLon, y0 + a * Math.sin(h) / CELL_M];
        const [ax, ay] = edge(p.port.across), [bx, by] = edge(p.stbd.across);
        g.strokeStyle = '#ffd166'; g.lineWidth = 2 * lw; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x0, y0, 3 * lw, 0, 2 * Math.PI); g.fill();
    }

    function renderPing(p, upto) {
        const mb = S.mb, meta = mb.meta, hrs = p.t / 3600;
        const width = Math.abs(p.stbd.across - p.port.across);
        $('sf-ship-read').innerHTML = `<b>${hrs < 1 ? Math.round(p.t / 60) + ' min' : hrs.toFixed(1) + ' h'}</b> into the survey · depth below the ship <b>${fmt.m(p.nadir)}</b> · swath <b>${(width / 1000).toFixed(1)} km</b> wide `
            + `(${(width / Math.max(p.nadir, 1)).toFixed(1)}× the depth) · <b>${upto.toLocaleString('en-US')}</b> of ${mb.cells.n.toLocaleString('en-US')} cells mapped, ${Math.round(paintedAreaKm2(mb, upto, S.rp.order)).toLocaleString('en-US')} km²`;
        renderFan(p);
    }

    function renderFan(p) {
        const mb = S.mb, f = fanNear(mb, p.ord), col = column();
        if (!f || !f.pts.length) { $('sf-ship-fan').innerHTML = ''; return; }
        const W = 560, H = 230, m = 34;
        const xs = f.pts.map((q) => q[0]), zs = f.pts.map((q) => q[1]);
        const outer = Math.min(70, Math.atan2(Math.max(...xs.map(Math.abs)), p.nadir) / D2R);
        const floor = Math.min(p.nadir, col ? col.levels[col.levels.length - 1].z : 0);
        const towed = /MR1/i.test(mb.meta.sonar || '');
        const fan = !towed && col && floor > 200 ? rayFan(col, floor, [-outer, -outer / 2, 0, outer / 2, outer], 30) : null;
        const reach = fan ? Math.max(...fan.flatMap((r) => [...r.pts.map((q) => Math.abs(q[0])), r.straight ? Math.abs(r.straight[0]) : 0])) : 0;
        const xmax = Math.max(1000, reach, ...xs.map(Math.abs)) * 1.08, zmax = Math.max(floor, ...zs) * 1.08;
        const X = (x) => m + (x + xmax) / (2 * xmax) * (W - 2 * m), Y = (z) => 12 + z / zmax * (H - 12 - m);
        let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="One real ping: its beams across the sea floor, with traced and straight rays">`;
        svg += `<line x1="${m}" y1="12" x2="${W - m}" y2="12" stroke="var(--sf-line)"/><text x="${W / 2}" y="${H - 6}" text-anchor="middle" class="sf-ax">across track (km): port ← → starboard</text>`;
        for (const t of [-1, -0.5, 0, 0.5, 1]) svg += `<text x="${X(t * xmax / 1.08)}" y="${H - m + 14}" text-anchor="middle" class="sf-ax">${(t * xmax / 1.08 / 1000).toFixed(1)}</text>`;
        svg += `<text x="4" y="${Y(zmax / 1.08)}" class="sf-ax">${(zmax / 1.08 / 1000).toFixed(1)} km</text>`;
        let note = `<small>Ping ${f.ord.toLocaleString('en-US')} of the survey, the stored ping nearest this moment${f.ord !== p.ord ? ` (${Math.abs(f.ord - p.ord)} pings ${f.ord > p.ord ? 'later' : 'earlier'})` : ''}.</small> `;
        if (fan) {
            for (const r of fan) {
                svg += `<polyline fill="none" stroke="var(--sf-s1)" stroke-width="1" opacity="0.8" points="${r.pts.map(([x, z]) => `${X(x).toFixed(1)},${Y(z).toFixed(1)}`).join(' ')}"/>`;
                if (r.straight) svg += `<circle cx="${X(r.straight[0]).toFixed(1)}" cy="${Y(r.straight[1]).toFixed(1)}" r="3.2" fill="none" stroke="var(--sf-s2)" stroke-width="1.4"/>`;
            }
            const e = straightRayError(col, outer, floor);
            if (e) note += `At the outer beam (${outer.toFixed(0)}°) to a ${fmt.m(floor)} floor, ignoring the sound-speed profile would map the sea floor <b>${Math.abs(e.dz).toFixed(0)} m too ${e.dz > 0 ? 'deep' : 'shallow'}</b> and ${Math.abs(e.dx).toFixed(0)} m too far ${e.dx > 0 ? 'out' : 'in'}.`;
        } else if (towed) note += 'This sonar (HAWAII MR1) was towed below the surface, so rays traced from the surface do not describe it; the beams are its own.';
        else note += 'No temperature cast near this site, so the rays cannot be traced here (the beams are still the ship\'s own).';
        svg += f.pts.map(([x, z]) => `<circle cx="${X(x).toFixed(1)}" cy="${Y(z).toFixed(1)}" r="1.8" fill="var(--sf-s4)"/>`).join('');
        svg += '</svg>';
        $('sf-ship-fan').innerHTML = svg;
        $('sf-ship-fan-note').innerHTML = note;
    }

    function renderResiduals(meta, mb) {
        const R = residuals(mb), s = (g) => g.n ? `${g.median > 0 ? '+' : ''}${g.median.toFixed(0)} m ± ${g.mad.toFixed(0)} m on ${g.n.toLocaleString('en-US')} cells` : 'no cells';
        $('sf-ship-res').innerHTML = `<b>The ship against the grid</b> (ship depth minus SRTM15+ on the same 15″ cell; ± is the robust spread):<br>`
            + `cells SRTM15+ credits to <b>this cruise</b>: ${s(R.credited)} <small>(the grid is built from these soundings, so this is the gridding's own error)</small><br>`
            + `cells credited to <b>another survey</b>: ${s(R.otherSource)} <small>(two ships, one sea floor)</small><br>`
            + `cells SRTM15+ marks <b>predicted</b> (no sounding of its own): ${s(R.predicted)} <small>(this cruise did map them; the grid agrees on average because it spreads nearby soundings into such cells, but it scatters more than on the cells it credits)</small>`;
    }

    function renderSwath(meta, mb, k) {
        const col = column(), host = $('sf-ship-swath');
        $('sf-ship-swath-keys').innerHTML = '';
        if (/MR1/i.test(meta.sonar || '')) { host.innerHTML = ''; $('sf-ship-swath-note').innerHTML = 'This cruise used HAWAII MR1, a sonar TOWED below the surface, so its swath width cannot be compared with a hull-mounted model.'; return; }
        if (!k || !col) { $('sf-ship-swath-keys').innerHTML = ''; host.innerHTML = ''; $('sf-ship-swath-note').innerHTML = !k ? 'The archive does not name this cruise\'s sonar, so its frequency is unknown.' : 'No temperature cast near this site, so the absorption along the path is unknown.'; return; }
        const deep = col.levels[col.levels.length - 1].z;
        const alpha = (d) => columnAbsorption(col, k.kHz, Math.min(d, deep));
        const m = swathModel(mb, alpha), c = swathModel(mb, () => 0);
        S.model = m && m.fit !== null ? { kHz: k.kHz, fom: m.fom, testRmsDeg: m.testRmsDeg, controlRmsDeg: c && c.testRmsDeg, limitDeg: m.limitDeg } : null;
        $('sf-ship-swath-keys').innerHTML = '';
        if (!m || !m.bins) { host.innerHTML = ''; $('sf-ship-swath-note').innerHTML = m ? `The swath stayed at the operator's angle limit (about ${m.limitDeg.toFixed(0)}°) over the whole depth range here: the sonar never ran out of range.` : 'Too few pings to measure the swath here.'; return; }
        const W = 420, H = 210, L = 40, B = 30;
        const ds = m.bins.map((b) => b.depth), d0 = Math.min(...ds), d1 = Math.max(...ds);
        const X = (d) => L + (d - d0) / Math.max(1, d1 - d0) * (W - L - 12), Y = (a) => 10 + (1 - a / 80) * (H - 10 - B);
        let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Outer beam angle against depth: measured and modelled">`;
        for (const a of [0, 20, 40, 60, 80]) svg += `<line x1="${L}" x2="${W - 12}" y1="${Y(a)}" y2="${Y(a)}" stroke="var(--sf-line)" opacity="0.5"/><text x="${L - 4}" y="${Y(a) + 4}" text-anchor="end" class="sf-ax">${a}°</text>`;
        svg += `<text x="${L}" y="${H - 6}" class="sf-ax">${(d0 / 1000).toFixed(1)} km</text><text x="${W - 12}" y="${H - 6}" text-anchor="end" class="sf-ax">${(d1 / 1000).toFixed(1)} km deep</text>`;
        svg += `<line x1="${X(m.cutDepthM)}" x2="${X(m.cutDepthM)}" y1="10" y2="${H - B}" stroke="var(--sf-line)" stroke-dasharray="3 3"/><text x="${X(m.cutDepthM) + 4}" y="20" class="sf-ax">fitted ← → predicted</text>`;
        const line = (bins, key, dash, color) => `<polyline fill="none" stroke="${color}" stroke-width="2" ${dash ? 'stroke-dasharray="5 4"' : ''} points="${bins.map((b) => `${X(b.depth).toFixed(1)},${Y(b[key]).toFixed(1)}`).join(' ')}"/>`;
        svg += line(m.bins, 'predictedDeg', false, 'var(--sf-s1)');
        if (c && c.bins) svg += line(c.bins, 'predictedDeg', true, 'var(--sf-s3)');
        svg += m.bins.map((b) => `<circle cx="${X(b.depth).toFixed(1)}" cy="${Y(b.measuredDeg).toFixed(1)}" r="3.5" fill="var(--sf-s2)"/>`).join('');
        host.innerHTML = svg + '</svg>';
        const better = c && c.testRmsDeg > m.testRmsDeg + 0.5 ? 'better than' : c && m.testRmsDeg > c.testRmsDeg + 0.5 ? 'worse than' : 'no better than';
        $('sf-ship-swath-keys').innerHTML = `<span><i class="sf-swatch" style="background:var(--sf-s2)"></i>measured (median outer beam)</span> <span><i class="sf-swatch" style="background:var(--sf-s1)"></i>model: spreading + absorption at ${k.kHz} kHz</span> <span><i class="sf-swatch" style="background:var(--sf-s3)"></i>spreading only</span>`;
        const verdict = m.testRmsDeg < 3 && better === 'better than' ? '<b>Here the range limit shows</b>: the model, fitted on the shallow half, predicts the deep half'
            : '<b>The simple range model does not explain this cruise</b>: fitted on the shallow half, it predicts the deep half';
        $('sf-ship-swath-note').innerHTML = `${verdict} to <b>${m.testRmsDeg.toFixed(1)}°</b> rms, ${better} spreading alone (${c ? c.testRmsDeg.toFixed(1) : '—'}°). The widest angle the operator allowed here is about ${m.limitDeg.toFixed(0)}°, and how wide a swath is also depends on settings the archive does not record. `
            + `<small>The model is Lambert backscatter with no echo straight down (nadir), so it falls to zero where real sonars still see the bright nadir return. Absorption is Francois &amp; Garrison (1982) along this site's own temperature cast; ${SOURCES.francoisGarrison.verified ? '' : 'its coefficients are written from memory and unchecked'}.</small>`;
    }

    function tick(ts) {
        if (!S.playing || !S.mb) return;
        if (S.last) setFrac(S.frac + (ts - S.last) / 1000 / REPLAY_S);
        S.last = ts;
        if (S.frac >= 1) { S.playing = false; syncPlay(); return; }
        requestAnimationFrame(tick);
    }
    return { show, ready, refreshColumn: () => { if (S.mb) { renderSwath(S.mb.meta, S.mb, sonarKHz(S.mb.meta)); setFrac(S.frac); } } };
}

/**
 * landing-view.js — the page's "Where could a lander go?" section (plan M6, second slice).
 * Draws js/mercury/landing.js's screen and computes nothing of its own: the 1° screening map
 * over MESSENGER's brightness map, the reader's limits, the ranked candidate sites, and the
 * hand-off of any cell or site to "The Sun at one place", which adds the terrain horizon and
 * the slope's own temperature.
 *
 * The screen itself runs in the worker (`run(req)` → landing.js landingRun); it waits for
 * MESSENGER's heights AND the heat-flow field, and if the field failed it screens without the
 * temperature test and says so.
 */
import * as L from './landing.js';

const COLORS = Object.freeze({
    pass: [63, 182, 168],   // teal
    slope: [224, 160, 48],  // amber
    heat: [224, 90, 79],    // red
    light: [91, 141, 239],  // blue
    several: [150, 150, 160],
});
const LIMITS = [
    // id, criteria key, label, min, max, step, format
    ['mc-ld-slope', 'maxSlopeDeg', 'Steepest slope', 0.5, 10, 0.5, (v) => `${v.toFixed(1)}°`],
    ['mc-ld-safe', 'minSafeShare', 'Share of the cell under it', 0.5, 1, 0.01, (v) => `${Math.round(v * 100)} %`],
    ['mc-ld-peak', 'maxPeakK', 'Hottest ground', 400, 720, 10, (v) => `${v} K`],
    ['mc-ld-lo', 'lightLoDeg', 'Landing Sun from', 0, 45, 1, (v) => `${v}°`],
    ['mc-ld-hi', 'lightHiDeg', 'to', 5, 60, 1, (v) => `${v}°`],
    ['mc-ld-days', 'minLightDays', 'for at least', 0, 60, 1, (v) => `${v} d`],
];

export function mountLanding({ run, badge, tip, onPick }) {
    const $ = (id) => document.getElementById(id);
    const st = { dem: false, field: undefined, criteria: { ...L.DEFAULT_CRITERIA }, res: null, summary: null,
                 img: null, mode: 'pass', busy: false, pending: false, sentField: false, error: null, runs: 0 };
    const map = $('mc-ld-map'), statusEl = $('mc-ld-status');
    // MESSENGER's brightness map is fetched only once its heights have loaded (`setDem`): with
    // ?surface=stat, or a failed DEM, the page asks for no MESSENGER file at all (browser gate).
    const loadImage = () => { if (st.imgAsked) return; st.imgAsked = true;
        const img = new Image(); img.src = 'data/mercury/albedo-10ppd.jpg'; img.onload = () => { st.img = img; draw(); }; };

    // limits
    for (const [id, key, , , , , fmt] of LIMITS) {
        const el = $(id), out = $(id + '-o'); if (!el) continue;
        el.value = st.criteria[key]; if (out) out.textContent = fmt(Number(el.value));
        el.addEventListener('input', () => {
            st.criteria[key] = Number(el.value);
            if (key === 'lightLoDeg' && st.criteria.lightHiDeg <= st.criteria.lightLoDeg) { st.criteria.lightHiDeg = st.criteria.lightLoDeg + 1; $('mc-ld-hi').value = st.criteria.lightHiDeg; $('mc-ld-hi-o').textContent = `${st.criteria.lightHiDeg}°`; }
            if (key === 'lightHiDeg' && st.criteria.lightHiDeg <= st.criteria.lightLoDeg) { st.criteria.lightLoDeg = st.criteria.lightHiDeg - 1; $('mc-ld-lo').value = st.criteria.lightLoDeg; $('mc-ld-lo-o').textContent = `${st.criteria.lightLoDeg}°`; }
            if (out) out.textContent = fmt(st.criteria[key]);
            schedule();
        });
    }
    $('mc-ld-reset')?.addEventListener('click', () => {
        st.criteria = { ...L.DEFAULT_CRITERIA };
        for (const [id, key, , , , , fmt] of LIMITS) { const el = $(id); if (el) { el.value = st.criteria[key]; $(id + '-o').textContent = fmt(st.criteria[key]); } }
        schedule();
    });
    for (const b of document.querySelectorAll('[data-ld-mode]')) b.addEventListener('click', () => {
        st.mode = b.dataset.ldMode;
        for (const o of document.querySelectorAll('[data-ld-mode]')) o.setAttribute('aria-pressed', String(o === b));
        draw();
    });

    let timer = null;
    function schedule() { clearTimeout(timer); timer = setTimeout(go, 120); }
    async function go() {
        timer = null;
        if (!st.dem || st.field === undefined) { statusEl.textContent = !st.dem ? 'Waiting for MESSENGER\'s heights…' : 'Waiting for the heat-flow field…'; return; }
        if (st.busy) { st.pending = true; return; }
        st.busy = true;
        const req = { criteria: { ...st.criteria } };
        if (!st.sentField) { req.field = st.field; st.sentField = true; }
        try {
            const r = await run(req);
            st.res = r; if (r.summary) st.summary = r.summary; st.runs++; st.error = null;
        } catch (err) { st.error = String(err.message || err); st.sentField = false; }
        st.busy = false;
        render();
        if (st.pending) { st.pending = false; go(); }
    }

    function render() {
        if (st.error) { statusEl.textContent = `The screen could not run (${st.error}).`; return; }
        const r = st.res; if (!r) return;
        const pct = 100 * r.passArea / r.totalArea;
        statusEl.textContent = `${pct.toFixed(1)} % of Mercury passes every limit (${(r.passArea / 1e6).toFixed(2)} million km² in ${r.regionCount.toLocaleString('en-US')} separate patches, the largest ${(r.largestRegionKm2 / 1e6).toFixed(2)} million km²)`
            + (r.heatTested ? '' : ' — the hottest-ground limit is NOT applied: the heat-flow field did not load')
            + ` · screened in ${r.ms} ms.`;
        renderSites();
        draw();
    }

    function renderSites() {
        const box = $('mc-ld-sites'); if (!box) return;
        const r = st.res;
        if (!r.sites.length) { box.innerHTML = '<p class="mc-body">No cell passes these limits.</p>'; return; }
        const fmtLon = (x) => `${Math.abs(x).toFixed(1)}° ${x < 0 ? 'W' : 'E'}`, fmtLat = (x) => `${Math.abs(x).toFixed(1)}° ${x < 0 ? 'S' : 'N'}`;
        const rows = r.sites.map((s) => `<tr><td>${s.rank}</td><td>${fmtLat(s.latDeg)} ${fmtLon(s.lonDeg)}</td>`
            + `<td>${s.slopeMedDeg.toFixed(2)}°</td><td>${Math.round(s.reliefM).toLocaleString('en-US')} m</td>`
            + `<td>${s.peakK == null ? '—' : Math.round(s.peakK) + ' K'}</td><td>${s.coldK == null ? '—' : Math.round(s.coldK) + ' K'}</td>`
            + `<td>${s.lightDays.toFixed(1)} d</td><td><button type="button" class="mc-btn" data-ld-site="${s.latDeg},${s.lonDeg}" data-ld-rank="${s.rank}">Open</button></td></tr>`).join('');
        box.innerHTML = `<table class="mc-ld-table"><thead><tr><th>#</th><th>Cell centre</th><th>Median slope ${badge('derived')}</th>`
            + `<th>Relief in cell ${badge('measured')}</th><th>Hottest ${badge('modelled')}</th><th>Coldest ${badge('modelled')}</th>`
            + `<th>Landing light ${badge('derived')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
        for (const b of box.querySelectorAll('[data-ld-site]')) b.addEventListener('click', () => {
            const [la, lo] = b.dataset.ldSite.split(',').map(Number);
            onPick(la, lo, `Landing screen candidate ${b.dataset.ldRank}`);
        });
    }

    // the map
    const mapXY = (lat, lon, w, h) => [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];
    let off = null;
    function draw() {
        if (!map) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = map.clientWidth || 720, h = Math.round(w / 2);
        map.width = Math.round(w * dpr); map.height = Math.round(h * dpr); map.style.height = h + 'px';
        const g = map.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = '#0b0e15'; g.fillRect(0, 0, w, h);
        if (st.img) g.drawImage(st.img, 0, 0, w, h);
        const r = st.res;
        if (r) {
            const { nx, ny } = L.GRID;
            if (!off) { off = document.createElement('canvas'); off.width = nx; off.height = ny; }
            const og = off.getContext('2d'), id = og.createImageData(nx, ny);
            for (let c = 0; c < nx * ny; c++) {
                const k = 4 * c, f = r.fails[c];
                let col = null, a = 0;
                if (st.mode === 'pass') { if (!f) { col = COLORS.pass; a = 150; } else { col = [4, 6, 14]; a = 150; } }
                else if (f) { col = f === 1 ? COLORS.slope : f === 2 ? COLORS.heat : f === 4 ? COLORS.light : COLORS.several; a = 150; }
                if (col) { id.data[k] = col[0]; id.data[k + 1] = col[1]; id.data[k + 2] = col[2]; id.data[k + 3] = a; }
            }
            og.putImageData(id, 0, 0);
            g.imageSmoothingEnabled = false; g.drawImage(off, 0, 0, w, h);
            // sites
            g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
            for (const s of r.sites) {
                const [x, y] = mapXY(s.latDeg, s.lonDeg, w, h);
                g.beginPath(); g.arc(x, y, 8, 0, 2 * Math.PI); g.fillStyle = 'rgba(6,9,20,.9)'; g.fill();
                g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke();
                g.fillStyle = '#fff'; g.fillText(String(s.rank), x, y + 0.5);
            }
        }
        g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1;
        for (let lon = -150; lon < 180; lon += 30) { const [x] = mapXY(0, lon, w, h); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
        for (let lat = -60; lat <= 60; lat += 30) { const [, y] = mapXY(lat, 0, w, h); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    }
    window.addEventListener('resize', () => draw());

    // hover / tap
    const cellOf = (ev) => {
        const b = map.getBoundingClientRect();
        const lon = -180 + 360 * (ev.clientX - b.left) / b.width, lat = 90 - 180 * (ev.clientY - b.top) / b.height;
        return { lat: Math.max(-89.99, Math.min(89.99, lat)), lon: Math.max(-180, Math.min(179.99, lon)) };
    };
    function report(lat, lon) {
        if (!st.res || !st.summary) return null;
        return L.cellReport(st.summary, st.res, lat, lon);
    }
    function reportHtml(c) {
        const why = [];
        if (c.fails & 1) why.push('too steep'); if (c.fails & 2) why.push('too hot'); if (c.fails & 4) why.push('too little landing light');
        const ll = `${Math.abs(c.latDeg).toFixed(1)}° ${c.latDeg < 0 ? 'S' : 'N'}, ${Math.abs(c.lonDeg).toFixed(1)}° ${c.lonDeg < 0 ? 'W' : 'E'}`;
        return `<b>${ll}</b> · ${c.pass ? 'passes' : 'fails: ' + why.join(', ')}<br>`
            + `slope under the limit on ${Math.round(c.safeShare * 100)} % of the cell (median ${c.slopeMedDeg.toFixed(2)}°) · relief ${Math.round(c.reliefM)} m<br>`
            + (c.peakK != null ? `level ground ${Math.round(c.coldK)}–${Math.round(c.peakK)} K · ` : '')
            + `landing light ${c.lightDays.toFixed(1)} d per solar day<br><i>tap to open it in "The Sun at one place"</i>`;
    }
    let down = null;
    map?.addEventListener('pointermove', (ev) => {
        const p = cellOf(ev), c = report(p.lat, p.lon);
        if (!c || !tip) return;
        tip.innerHTML = reportHtml(c); tip.style.display = 'block';
        tip.style.left = (ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 14) + 'px';
    });
    map?.addEventListener('pointerleave', () => { if (tip) tip.style.display = 'none'; });
    map?.addEventListener('pointerdown', (ev) => { down = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp }; });
    map?.addEventListener('pointerup', (ev) => {
        if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 6 || ev.timeStamp - down.t > 700) { down = null; return; }
        down = null;
        const p = cellOf(ev);
        if (tip) tip.style.display = 'none';
        onPick(Math.round(p.lat * 100) / 100, Math.round(p.lon * 100) / 100, 'Picked on the landing screen');
    });

    return {
        setDem() { st.dem = true; loadImage(); schedule(); },
        setField(field) { st.field = field; st.sentField = false; schedule(); },
        state: () => ({ criteria: { ...st.criteria }, res: st.res, runs: st.runs, busy: st.busy || st.pending || timer != null, error: st.error, mode: st.mode }),
        report, set(criteria) { Object.assign(st.criteria, criteria); for (const [id, key, , , , , fmt] of LIMITS) { const el = $(id); if (el) { el.value = st.criteria[key]; $(id + '-o').textContent = fmt(st.criteria[key]); } } schedule(); },
    };
}

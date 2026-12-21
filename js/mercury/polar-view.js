/**
 * polar-view.js — the page's two polar maps (plan M5). Draws js/mercury/polar.js's baked maps and
 * reads them back under the pointer; computes no physics (the bake did: scripts/build-mercury-polar.mjs).
 *
 * Each map is the polar stereographic 1 km grid poleward of 80°, drawn pixel for pixel (855²),
 * with a graticule from the projection's own forward function. Three bases — MESSENGER's polar
 * basemap, the sunlit share of the solar day, the heights — and two overlays: permanent shadow
 * (OUR sweep of the Sun over the DEM) and where the DEM is a planar interpolation (no measured
 * relief, so no shadow claim). A tap (pointerup within 6 px / 700 ms) picks the cell as the site.
 */
import * as P from './polar.js';

const DEG = Math.PI / 180;
export const POLAR_COLORS = Object.freeze({ psr: [64, 170, 255], interp: [235, 80, 120] });

/** Sunlit share → an amber ramp (dark brown at 0 → pale gold at 0.6+), the share's own scale. */
function sunRamp(f) {
    const t = Math.min(1, f / 0.6);
    return [Math.round(30 + 225 * t), Math.round(18 + 190 * t ** 1.1), Math.round(8 + 120 * t ** 1.6)];
}
/** Heights: a grey ramp over the pole's own range. */
function heightRamp(z, lo, hi) { const t = Math.min(1, Math.max(0, (z - lo) / (hi - lo))); const g = Math.round(25 + 220 * t); return [g, g, Math.round(g * 0.96 + 6)]; }

export function mountPolar({ base, badge, gunzip, onPick, onLoaded }) {
    const $ = (id) => document.getElementById(id);
    const st = { meta: null, maps: {}, mode: 'image', psr: true, interp: true, error: null, loading: false, hover: null };
    const status = $('mc-poles-status');

    async function load() {
        if (st.loading || st.meta) return;
        st.loading = true; status.textContent = 'Loading the polar maps…';
        try {
            const meta = await (await fetch(base + 'polar.json')).json();
            for (const name of ['north', 'south']) {
                const pm = meta.poles[name];
                const r = await fetch(base + pm.file); if (!r.ok) throw new Error(`${pm.file}: HTTP ${r.status}`);
                st.maps[name] = { pm, Mp: P.decodePolar(pm, await gunzip(await r.arrayBuffer())) };
            }
            st.meta = meta;
            draw(); renderStats(); renderStatus();
            if (onLoaded) onLoaded();
        } catch (err) {
            st.error = String(err.message || err);
            status.textContent = `The polar maps could not be loaded (${st.error}).`;
        }
        st.loading = false;
    }

    function renderStatus() {
        const d = st.meta.poles;
        status.innerHTML = `Polar stereographic, 1 km cells poleward of 80°. Heights: north MESSENGER laser altimetry (MLA, 250 m, averaged to 1 km) ${badge('measured')}, south USGS DEM v2 ${badge('measured')} · permanent shadow and sunlit share: our sweep of the Sun over those heights through the 176-day solar day ${badge('derived')} · imagery: MESSENGER's 250 m polar basemap ${badge('measured')}. North permanent-shadow cells image at a median ${d.north.checks.darkness.psrMedianDn} DN against ${d.north.checks.darkness.allMedianDn} overall (${Math.round(100 * d.north.checks.darkness.psrImagedDarkShare)} % at ≤ 10 DN); south ${d.south.checks.darkness.psrMedianDn} against ${d.south.checks.darkness.allMedianDn} (${Math.round(100 * d.south.checks.darkness.psrImagedDarkShare)} %).`;
    }

    function renderStats() {
        const rows = [];
        const km = (v) => `${Math.round(v).toLocaleString('en-US')} km²`;
        for (const name of ['north', 'south']) {
            const s = st.maps[name].pm.stats;
            const b80 = s.find(b => b.latDeg === 80), b85 = s.find(b => b.latDeg === 85);
            rows.push([`${name === 'north' ? 'North' : 'South'}: permanent shadow poleward of 80°`, `${km(b80.psrKm2)} (${b80.psrPct.toFixed(2)} %)`, 'derived', `poleward of 85°: ${km(b85.psrKm2)} (${b85.psrPct.toFixed(2)} %)`]);
            rows.push([`${name === 'north' ? 'North' : 'South'}: mean sunlit share poleward of 80°`, `${(100 * b80.sunlitMean).toFixed(1)} % of the solar day`, 'derived', 'level ground, the disc\'s visible share']);
            if (b80.interpKm2 > 1) rows.push([`${name === 'north' ? 'North' : 'South'}: DEM interpolated (no measured relief)`, km(b80.interpKm2), 'measured', 'planar facets in the DEM; no shadow is claimed there']);
            const tr = st.maps[name].pm.checks.traps;
            if (tr) {
                const [lo, hi] = tr.bands;
                rows.push([`${name === 'north' ? 'North' : 'South'}: published cold traps found`, `${Math.round(100 * hi.recall)} % of their area at 84–90°, ${Math.round(100 * lo.recall)} % at 80–84°`, 'derived',
                    `our shadow within 1.5 r + 2 km of each of ${lo.n + hi.n} traps (Deutsch 2016 / Chabot 2018, as reprinted) against its area`]);
            }
        }
        $('mc-kv-poles').innerHTML = rows.map(([k, v, kind, note]) => `<dt>${k}${note ? `<small>${note}</small>` : ''}</dt><dd>${v} ${badge(kind)}</dd>`).join('');
    }

    function draw() {
        for (const name of ['north', 'south']) {
            const cv = $(name === 'north' ? 'mc-pole-n' : 'mc-pole-s'); if (!cv || !st.maps[name]) continue;
            const { Mp, pm } = st.maps[name], n = Mp.n;
            cv.width = n; cv.height = n;
            const ctx = cv.getContext('2d'), img = ctx.createImageData(n, n), d = img.data;
            const [lo, hi] = pm.elevRangeM;
            for (let k = 0; k < n * n; k++) {
                const o = 4 * k;
                if (Mp.elev[k] === P.ELEV_NONE) { d[o + 3] = 0; continue; }
                let c;
                if (st.mode === 'sun') c = Mp.sunlit[k] === 0 ? [10, 8, 6] : sunRamp(Mp.sunlit[k] / P.SUNLIT_SCALE);
                else if (st.mode === 'height') c = heightRamp(Mp.elev[k], lo, hi);
                else { const g = Mp.image[k]; c = [g, g, g]; }
                const interp = (Mp.flags[k] & 1) === 1;
                if (st.interp && interp && ((k % n) + Math.floor(k / n)) % 6 < 2) c = POLAR_COLORS.interp;
                else if (st.psr && Mp.sunlit[k] === 0) c = POLAR_COLORS.psr;
                d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
            }
            ctx.putImageData(img, 0, 0);
            graticule(ctx, Mp);
        }
    }

    function graticule(ctx, Mp) {
        const toPx = (la, lo) => { const [x, y] = P.stereoForward(Mp.pole, la, lo, Mp.R); return [x / Mp.cell + Mp.half, Mp.half - y / Mp.cell]; };
        ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1.2; ctx.fillStyle = 'rgba(235,240,250,0.85)';
        ctx.font = '600 17px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (const a of [82, 84, 86, 88]) {
            ctx.beginPath();
            for (let lo = -180; lo <= 180; lo += 2) { const [x, y] = toPx(Mp.pole * a, lo); lo === -180 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
            ctx.stroke();
        }
        for (let lo = -150; lo <= 180; lo += 30) {
            const [x0, y0] = toPx(Mp.pole * 88, lo), [x1, y1] = toPx(Mp.pole * 80.15, lo);
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
        for (const lo of [0, 90, 180, -90]) {
            const [x, y] = toPx(Mp.pole * 80.9, lo);
            ctx.fillText(lo === 0 ? '0°' : lo === 180 ? '180°' : `${Math.abs(lo)}° ${lo > 0 ? 'E' : 'W'}`, x, y);
        }
        for (const a of [84, 88]) { const [x, y] = toPx(Mp.pole * a, 45); ctx.fillText(`${a}°`, x, y); }
        ctx.restore();
    }

    function cellAt(cv, name, ev) {
        const m = st.maps[name]; if (!m) return null;
        const r = cv.getBoundingClientRect();
        const i = Math.floor((ev.clientX - r.left) / r.width * m.Mp.n), j = Math.floor((ev.clientY - r.top) / r.height * m.Mp.n);
        return P.mapCellIJ(m.Mp, i, j);
    }
    function readout(c, name) {
        const out = $('mc-poles-read');
        if (!c) { out.textContent = 'Point at either map to read a cell.'; return; }
        const lat = `${Math.abs(c.lat).toFixed(2)}° ${c.lat >= 0 ? 'N' : 'S'}`, lon = `${Math.abs(c.lon).toFixed(2)}° ${c.lon >= 0 ? 'E' : 'W'}`;
        const sun = c.interpolated ? `DEM interpolated here — no shadow claimed ${badge('measured')}`
            : c.psr ? `<b>permanently dark</b> — no part of the Sun ever above its horizon ${badge('derived')}`
                : `sunlit <b>${(100 * c.frac).toFixed(1)} %</b> of the solar day ${badge('derived')}`;
        out.innerHTML = `${name === 'north' ? 'North' : 'South'} · <b>${lat}, ${lon}</b> · ${c.elevM >= 0 ? '+' : '−'}${Math.abs(c.elevM).toLocaleString('en-US')} m ${badge('measured')} · ${sun}${c.image ? ` · image ${c.image} DN` : ''} <span class="mc-muted">— tap to make it the site</span>`;
    }

    for (const name of ['north', 'south']) {
        const cv = $(name === 'north' ? 'mc-pole-n' : 'mc-pole-s'); if (!cv) continue;
        cv.addEventListener('pointermove', (ev) => { st.hover = cellAt(cv, name, ev); readout(st.hover, name); });
        cv.addEventListener('pointerleave', () => readout(null));
        let down = null;
        cv.addEventListener('pointerdown', (ev) => { down = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp }; });
        cv.addEventListener('pointerup', (ev) => {
            if (!down) return;
            const tap = Math.hypot(ev.clientX - down.x, ev.clientY - down.y) <= 6 && ev.timeStamp - down.t <= 700; down = null;
            if (!tap) return;
            const c = cellAt(cv, name, ev); if (c && onPick) onPick(c.lat, c.lon);
        });
    }
    for (const b of document.querySelectorAll('[data-polar-mode]')) {
        b.addEventListener('click', () => {
            st.mode = b.dataset.polarMode;
            for (const o of document.querySelectorAll('[data-polar-mode]')) o.setAttribute('aria-pressed', String(o === b));
            draw();
        });
    }
    $('mc-poles-psr')?.addEventListener('change', (e) => { st.psr = e.target.checked; draw(); });
    $('mc-poles-interp')?.addEventListener('change', (e) => { st.interp = e.target.checked; draw(); });

    const sec = $('mc-poles-sec');
    if (sec && 'IntersectionObserver' in window) {
        const io = new IntersectionObserver((es) => { if (es.some(e => e.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: '600px' });
        io.observe(sec);
    } else load();

    return {
        load,
        state: () => ({ loaded: !!st.meta, error: st.error, mode: st.mode, psr: st.psr, interp: st.interp }),
        /** The polar map's cell at (lat, lon), or null (not loaded / not within 80° of a pole). */
        cellAt(lat, lon) {
            const m = st.maps[lat >= 0 ? 'north' : 'south']; if (!m) return null;
            const c = P.mapCellAt(m.Mp, lat, lon); return c && { ...c, pole: lat >= 0 ? 'north' : 'south' };
        },
        meta: () => st.meta,
    };
}
